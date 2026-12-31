// Die naechtliche Kopie des Betreibers (Home, server/dell/kartensicherung) und die Regel dazu: Verlangt die Karte eine
// Sicherung (SICHERUNG="pflicht"), wirft der Server Altes erst weg, wenn es nachweislich kopiert ist. Ohne die Einstellung
// (Betreiber ohne Zweitrechner) bleibt alles wie bisher.
//
//   GET  /<karte>/sicherung                      -> { marke: { e, nr, ge, gnr, zeit }, tabellen: [Namen] }
//   GET  /<karte>/sicherung?tabelle=<t>&ab=<n>   -> { zeilen: [...], weiter: n | null }   (Bytes als {"b64": "..."})
//   POST /<karte>/sicherung  { marke }           -> { ok: true }
// Alles mit "Authorization: Bearer <SICHERUNG_SCHLUESSEL>". Die Marke holt man VOR dem Kopieren und bestaetigt sie erst, wenn
// Kacheln (R2) und Tabellen vollstaendig da sind.
//
// Was bis zur Marke gilt: eingebaute Kacheln mit Stand bis nr (bzw. gnr in der geschuetzten Schicht), Zeitstrahl, Geschichte
// und Blocksaeulen bis zeit. Vorherige Fassungen derselben Kachel sind nie ein Verlust und bleiben davon unberuehrt.
import { antwort } from "./verwaltung.js";
import { bearerStimmt, kleineAnfrage } from "./grundlagen.js";

const SEITE = 1.5 * 1024 * 1024, ZEILEN = 500;
// Nicht kopieren: das Geheimnis der Bild-Ausweise. Alles andere braucht man zum Wiederherstellen.
const GEHEIM = new Set(["geheim"]);

export class Sicherung {
  constructor(karte) {
    this.karte = karte;
    this.sql = karte.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS sicherung (id INTEGER PRIMARY KEY, e INTEGER NOT NULL, nr INTEGER NOT NULL, ge INTEGER NOT NULL, gnr INTEGER NOT NULL, zeit INTEGER NOT NULL)");
    this.marke = this.sql.exec("SELECT e, nr, ge, gnr, zeit FROM sicherung WHERE id = 1").toArray()[0] || null;
  }

  get pflicht() { return this.karte.env.SICHERUNG === "pflicht"; }

  // Ist dieser Stand einer Kachel schon kopiert? geschuetzt: die zweite Schicht.
  kachel(geschuetzt, e, v) {
    if (!this.pflicht) return true;
    const m = this.marke;
    return !!m && (geschuetzt ? m.ge === e && v <= m.gnr : m.e === e && v <= m.nr);
  }

  // Ist, was zu diesem Zeitpunkt da war, schon kopiert?
  bis(zeit) {
    return !this.pflicht || (!!this.marke && zeit <= this.marke.zeit);
  }

  stand() { return { pflicht: this.pflicht, zeit: this.marke?.zeit || 0 }; }

  tabellen() {
    return this.sql.exec("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").toArray()
      .filter((t) => !t.name.startsWith("sqlite_") && !t.name.startsWith("_cf_") && !GEHEIM.has(t.name));
  }

  zeilen(name, ab) {
    const t = this.tabellen().find((x) => x.name === name);
    if (!t) return null;
    // Ohne rowid bleibt nur die Stelle; das sind die kleinen Tabellen.
    const ohne = /WITHOUT ROWID/i.test(t.sql || "");
    const cursor = ohne
      ? this.sql.exec(`SELECT * FROM "${name}" LIMIT ${ZEILEN} OFFSET ?`, ab)
      : this.sql.exec(`SELECT rowid AS _r, * FROM "${name}" WHERE rowid > ? ORDER BY rowid LIMIT ${ZEILEN}`, ab);
    const zeilen = [];
    let bytes = 0, weiter = ab, voll = false;
    for (const z of cursor) {
      for (const [k, v] of Object.entries(z)) {
        if (v instanceof ArrayBuffer || v instanceof Uint8Array) {
          z[k] = { b64: Buffer.from(v).toString("base64") };
          bytes += z[k].b64.length;
        } else if (typeof v === "string") bytes += v.length;
      }
      weiter = ohne ? weiter + 1 : z._r;
      delete z._r;
      zeilen.push(z);
      if (bytes >= SEITE) { voll = true; break; }
    }
    return { zeilen, weiter: voll || zeilen.length === ZEILEN ? weiter : null };
  }

  bestaetigen(m) {
    const zahl = (n) => Number.isSafeInteger(n) && n >= 0;
    if (!m || ![m.e, m.nr, m.ge, m.gnr, m.zeit].every(zahl) || m.zeit > Date.now() + 60000) return false;
    this.marke = { e: m.e, nr: m.nr, ge: m.ge, gnr: m.gnr, zeit: m.zeit };
    this.sql.exec("INSERT OR REPLACE INTO sicherung VALUES (1, ?, ?, ?, ?, ?)", m.e, m.nr, m.ge, m.gnr, m.zeit);
    return true;
  }

  async anfrage(request, url) {
    if (!(await bearerStimmt(request, this.karte.env.SICHERUNG_SCHLUESSEL))) return antwort({ fehler: "kein Zugang" }, 401);
    if (request.method === "POST") {
      const daten = await kleineAnfrage(request, 512);
      return this.bestaetigen(daten?.marke) ? antwort({ ok: true }) : antwort({ fehler: "ungueltig" }, 400);
    }
    if (request.method !== "GET") return antwort({ fehler: "nicht_gefunden" }, 404);
    const tabelle = url.searchParams.get("tabelle");
    if (tabelle === null) {
      // Erst alles aus dem Arbeitsspeicher schreiben, dann gilt die Marke fuer das, was jetzt in den Tabellen steht.
      const k = this.karte;
      await k.reihe(() => k.schreiben(true));
      return antwort({ marke: { e: k.m.e, nr: k.m.nr, ge: k.gm.e, gnr: k.gm.nr, zeit: Date.now() }, tabellen: this.tabellen().map((t) => t.name) });
    }
    const ab = Number(url.searchParams.get("ab") || 0);
    const seite = Number.isSafeInteger(ab) && ab >= 0 ? this.zeilen(tabelle, ab) : null;
    return seite ? antwort(seite) : antwort({ fehler: "nicht_gefunden" }, 404);
  }
}
