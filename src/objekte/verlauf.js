// Der eigene Bewegungs- und Aktionsverlauf (Vertrag Etappe 3, 5.9). Kein gewoehnliches Objekt: ein Segment je Verbindung,
// angehaengt wird nur, gelesen nur vom Spieler selbst und vom Team, geloescht nur als Ganzes.
//   verlauf_segmente  Kopf je Segment (mit den Eintraegen, die der Server selbst erzeugt: verbinden, trennen, Schalter)
//   verlauf_teile     die Buendel des Clients, je eines gzip-gepackt
// Je Buendel werden zwei Zeilen geschrieben. Ueber die Grenzen hinaus weichen die aeltesten abgeschlossenen Segmente.
import { Fehler, koordinate, dimension, zeile } from "./typen.js";
import { istMitglied, istTeam } from "./rechte.js";
import { neueId, alsAkteur, SYSTEM } from "./objekte.js";

export const VERLAUF = {
  buendel: { eintraege: 200, bytes: 16 * 1024 },
  segment: { bytes: 256 * 1024, dauer: 24 * 3600000, eintraege: 100 },   // eintraege: die servereigenen
  spieler: { bytes: 4 * 1024 * 1024, segmente: 500 },
  karte: { bytes: 128 * 1024 * 1024 },
  stunde: { bewegen: 240, block: 2000, sonst: 500 },
  bewegenAbstand: 10000,
  eimer: { platz: 3, alle: 25000 },          // normal ein Buendel je 30 s
};
const VOM_CLIENT = ["bewegen", "block_setzen", "block_entfernen", "aktion", "luecke"];
const SEITE = 60000, STUNDE = 3600000;
const BLOCK = /^[a-z0-9_.-]{1,40}:[a-z0-9_./-]{1,80}$/;

const strom = async (bytes, art) => new Uint8Array(await new Response(new Response(bytes).body.pipeThrough(new art("gzip"))).arrayBuffer());
const packen = (text) => strom(new TextEncoder().encode(text), CompressionStream);
const entpacken = async (bytes) => JSON.parse(new TextDecoder().decode(await strom(bytes, DecompressionStream)));
const iso = (ms) => new Date(ms).toISOString();

export class Verlauf {
  constructor(ablage, karte, weltGibt, jetzt = () => Date.now()) {
    Object.assign(this, { ablage, karte, weltGibt, jetzt });
    this.sql = ablage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS verlauf_segmente (id TEXT PRIMARY KEY, uuid TEXT NOT NULL, start INTEGER NOT NULL, offen INTEGER NOT NULL, bytes INTEGER NOT NULL, daten TEXT NOT NULL) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS verlauf_teile (segment TEXT NOT NULL, n INTEGER NOT NULL, daten BLOB NOT NULL, PRIMARY KEY (segment, n)) WITHOUT ROWID");
    this.sql.exec("CREATE INDEX IF NOT EXISTS verlauf_spieler ON verlauf_segmente (uuid, start)");
    this.summen = null;                      // uuid -> Bytes, einmal gezaehlt
  }

  belegt() {
    if (!this.summen) {
      this.summen = new Map();
      for (const z of this.sql.exec("SELECT uuid, SUM(bytes) AS n FROM verlauf_segmente GROUP BY uuid")) this.summen.set(z.uuid, z.n);
    }
    return this.summen;
  }
  dazu(uuid, bytes) {
    this.belegt().set(uuid, Math.max(0, (this.belegt().get(uuid) || 0) + bytes));
  }

  laden(id) {
    const z = typeof id === "string" && this.sql.exec("SELECT daten FROM verlauf_segmente WHERE id = ?", id).toArray()[0];
    return z ? JSON.parse(z.daten) : null;
  }
  sichern(s) {
    this.sql.exec("INSERT INTO verlauf_segmente VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET offen = excluded.offen, bytes = excluded.bytes, daten = excluded.daten",
      s.id, s.uuid, s.start, s.zustand === "offen" ? 1 : 0, s.bytes, JSON.stringify(s));
    this.ablage.geschrieben++;
  }

  // Die Huelle, die Clients sehen.
  objekt(s) {
    const spieler = { art: "minecraft", id: s.uuid, name: s.name };
    return {
      id: s.id, typ: "trace", rev: s.rev, karte: this.karte, welt: s.welt, dimension: null, ort: null,
      erstelltVon: spieler, erstelltAm: iso(s.start), geaendertVon: spieler, geaendertAm: iso(s.kontakt), sichtbarkeit: "geschuetzt",
      aufbewahrung: { art: "kontingent" },
      daten: { spieler, sitzung: s.id, startAm: iso(s.start), endeAm: s.ende ? iso(s.ende) : null, zustand: s.zustand,
        positionsmodus: s.positionen ? "an" : "aus", zaehler: { ...s.zaehler, bytes: s.bytes }, schema: 1 },
    };
  }

  neuesSegment(wer, welt, positionen, clientBis = 0) {
    const jetzt = this.jetzt();
    return { id: neueId("trace", jetzt), uuid: wer.uuid, name: wer.name, start: jetzt, kontakt: jetzt, ende: null, zustand: "offen", positionen,
      welt, rev: 1, bytes: 0, teile: 0, folge: 0, clientBis, bewegt: null, stunde: { nr: 0, bewegen: 0, block: 0, sonst: 0 }, eimer: { platz: VERLAUF.eimer.platz, zeit: jetzt },
      zaehler: { verbinden: 0, trennen: 0, bewegen: 0, block: 0, aktion: 0, positionsmodus: 0, luecken: 0 }, eigene: [] };
  }
  // Ein Eintrag, den der Server selbst schreibt.
  vermerken(s, typ, extra = {}) {
    s.zaehler[typ]++;
    if (s.eigene.length < VERLAUF.segment.eintraege) s.eigene.push({ folge: ++s.folge, typ, zeit: iso(this.jetzt()), sicherheit: "sicher", welt: s.welt, ...extra });
  }

  // Verbindung steht: ein neues Segment. offene: Segmente, die gerade an einer anderen lebenden Verbindung haengen.
  verbinden(wer, welt, positionen, offene = []) {
    const ereignisse = [];
    for (const z of this.sql.exec("SELECT daten FROM verlauf_segmente WHERE uuid = ? AND offen = 1", wer.uuid).toArray()) {
      const alt = JSON.parse(z.daten);
      // Unsauber getrennt: Es endet beim letzten bekannten Kontakt.
      if (!offene.includes(alt.id)) ereignisse.push(this.schliessen(alt, "abgebrochen", alt.kontakt));
    }
    const s = this.neuesSegment(wer, welt, positionen);
    this.vermerken(s, "verbinden");
    this.sichern(s);
    ereignisse.push({ vorher: null, nachher: this.objekt(s) });
    this.verdraengen(wer.uuid, s.id, ereignisse);
    return { segment: s.id, ereignisse };
  }
  schliessen(s, zustand, ende) {
    const vorher = this.objekt(s);
    Object.assign(s, { zustand, ende, rev: s.rev + 1 });
    this.sichern(s);
    return { vorher, nachher: this.objekt(s) };
  }
  trennen(segment) {
    const s = this.laden(segment);
    if (!s || s.zustand !== "offen") return [];
    s.kontakt = this.jetzt();
    this.vermerken(s, "trennen");
    return [this.schliessen(s, "abgeschlossen", s.kontakt)];
  }
  schalter(segment, positionen) {
    const s = this.laden(segment);
    if (!s || s.zustand !== "offen" || s.positionen === positionen) return;
    s.positionen = positionen;
    s.kontakt = this.jetzt();
    this.vermerken(s, "positionsmodus", { details: positionen ? "an" : "aus" });
    this.sichern(s);
  }

  // Ein Eintrag des Clients, geprueft. null: verwerfen (und als Luecke zaehlen).
  pruefen(e, jetzt) {
    try {
      if (!e || !VOM_CLIENT.includes(e.typ)) return null;
      const clientZeit = e.clientZeit === undefined ? jetzt : Date.parse(e.clientZeit);
      if (!(clientZeit > jetzt - STUNDE && clientZeit < jetzt + 60000)) return null;
      const aus = { typ: e.typ, zeit: iso(jetzt), clientZeit: iso(clientZeit), sicherheit: e.sicherheit === "unsicher" ? "unsicher" : "sicher" };
      const details = zeile(e.details, 120);
      if (details) aus.details = details;
      if (e.typ === "luecke") return aus;
      if (e.welt !== null && e.welt !== undefined && !(Number.isSafeInteger(e.welt) && this.weltGibt(e.welt))) return null;
      Object.assign(aus, { welt: e.welt ?? null, dimension: dimension(e.dimension), x: koordinate(e.x), z: koordinate(e.z) });
      if (e.y !== undefined && e.y !== null) aus.y = koordinate(e.y);
      if (e.typ === "block_setzen" || e.typ === "block_entfernen") {
        if (typeof e.block !== "string" || !BLOCK.test(e.block)) return null;
        aus.block = e.block;
      } else if (e.typ === "aktion") {
        if (!details) return null;
        if (typeof e.block === "string" && BLOCK.test(e.block)) aus.block = e.block;
      }
      return aus;
    } catch {
      return null;
    }
  }

  // aktion "fortschreiben": daten { folge: Nummer des ersten Eintrags beim Client, eintraege: [...], ende? }
  async mutieren(a, m, ereignisse) {
    if (m.aktion === "loeschen") return this.loeschen(a, m, ereignisse);
    if (m.aktion !== "fortschreiben") throw new Fehler("kein_recht");
    if (!istMitglied(a) || a.spiel !== true || !a.segment) throw new Fehler("kein_recht");
    const daten = m.daten || {};
    const liste = daten.eintraege, folge = daten.folge;
    if (!Array.isArray(liste) || !Number.isSafeInteger(folge) || folge < 1) throw new Fehler("ungueltig");
    if (liste.length > VERLAUF.buendel.eintraege || JSON.stringify(liste).length > VERLAUF.buendel.bytes) throw new Fehler("limit", "Buendel zu gross");
    const jetzt = this.jetzt();
    let s = this.laden(a.segment);
    if (!s || s.uuid !== a.uuid) throw new Fehler("nicht_gefunden", "Segment");
    s.eimer.platz = Math.min(VERLAUF.eimer.platz, s.eimer.platz + (jetzt - s.eimer.zeit) / VERLAUF.eimer.alle);
    s.eimer.zeit = jetzt;
    if (s.eimer.platz < 1 && daten.ende !== true) throw new Fehler("rate", "hoechstens ein Buendel je 30 Sekunden");
    s.eimer.platz = Math.max(0, s.eimer.platz - 1);
    // Zu alt, zu gross oder schon zu: ein neues Segment, die Zaehlung des Clients laeuft weiter.
    if (s.zustand !== "offen" || jetzt - s.start >= VERLAUF.segment.dauer || s.bytes >= VERLAUF.segment.bytes) {
      if (s.zustand === "offen") ereignisse.push(this.schliessen(s, "abgeschlossen", s.kontakt));
      const neu = this.neuesSegment({ uuid: s.uuid, name: s.name }, s.welt, s.positionen, s.clientBis);
      Object.assign(neu, { eimer: s.eimer, stunde: s.stunde, bewegt: s.bewegt });
      s = neu;
      ereignisse.push({ vorher: null, nachher: this.objekt(s) });
    }
    const nr = Math.floor(jetzt / STUNDE);
    if (s.stunde.nr !== nr) s.stunde = { nr, bewegen: 0, block: 0, sonst: 0 };
    if (folge > s.clientBis + 1) s.zaehler.luecken += folge - s.clientBis - 1;
    const aus = [];
    let verloren = 0;
    liste.forEach((roh, i) => {
      if (folge + i <= s.clientBis) return;                           // schon angenommen (erneut gesendet)
      const e = this.pruefen(roh, jetzt);
      if (!e) return void verloren++;
      if (e.typ === "bewegen") {
        if (!s.positionen) return;                                    // Schalter aus: wird nicht gespeichert
        const ort = `${e.welt} ${e.dimension}`, zeit = Date.parse(e.clientZeit);
        if (s.bewegt && s.bewegt.ort === ort && zeit - s.bewegt.zeit < VERLAUF.bewegenAbstand) return;
        if (s.stunde.bewegen >= VERLAUF.stunde.bewegen) return void verloren++;
        s.stunde.bewegen++;
        s.zaehler.bewegen++;
        s.bewegt = { ort, zeit };
      } else if (e.typ === "block_setzen" || e.typ === "block_entfernen") {
        if (s.stunde.block >= VERLAUF.stunde.block) return void verloren++;
        s.stunde.block++;
        s.zaehler.block++;
      } else if (e.typ === "aktion") {
        if (s.stunde.sonst >= VERLAUF.stunde.sonst) return void verloren++;
        s.stunde.sonst++;
        s.zaehler.aktion++;
      }
      aus.push({ folge: ++s.folge, ...e });
    });
    if (verloren) {
      s.zaehler.luecken += verloren;
      aus.push({ folge: ++s.folge, typ: "luecke", zeit: iso(jetzt), sicherheit: "sicher", details: `${verloren} verworfen` });
    }
    s.clientBis = Math.max(s.clientBis, folge + liste.length - 1);
    s.kontakt = jetzt;
    if (aus.length) {
      const gepackt = await packen(JSON.stringify(aus));
      s.teile++;
      this.sql.exec("INSERT INTO verlauf_teile VALUES (?, ?, ?)", s.id, s.teile, gepackt);
      this.ablage.geschrieben++;
      s.bytes += gepackt.length;
      this.belegt();
      this.dazu(s.uuid, gepackt.length);
    }
    this.sichern(s);
    this.verdraengen(s.uuid, s.id, ereignisse);
    return { segment: s.id, bis: s.clientBis };
  }

  entfernen(s, ereignisse) {
    this.belegt();
    this.sql.exec("DELETE FROM verlauf_teile WHERE segment = ?", s.id);
    this.sql.exec("DELETE FROM verlauf_segmente WHERE id = ?", s.id);
    this.ablage.geschrieben += 1 + s.teile;
    this.dazu(s.uuid, -s.bytes);
    ereignisse.push({ vorher: this.objekt(s), nachher: { ...this.objekt(s), rev: s.rev + 1, geloescht: true } });
  }

  // Zuerst die aeltesten abgeschlossenen Segmente des Spielers, bei vollem Gesamtbudget die der Karte. Offene bleiben.
  verdraengen(uuid, offen, ereignisse) {
    const aeltestes = (wo, ...werte) => {
      const z = this.sql.exec(`SELECT daten FROM verlauf_segmente WHERE offen = 0 AND id != ? ${wo} ORDER BY start LIMIT 1`, offen, ...werte).toArray()[0];
      return z && JSON.parse(z.daten);
    };
    const weg = (s) => {
      this.ablage.audit("verlauf.verdraengt", SYSTEM, { id: s.id, spieler: s.uuid }, this.jetzt());
      this.entfernen(s, ereignisse);
    };
    const anzahl = () => this.sql.exec("SELECT COUNT(*) AS n FROM verlauf_segmente WHERE uuid = ?", uuid).toArray()[0].n;
    let zahl = anzahl();
    while ((this.belegt().get(uuid) || 0) > VERLAUF.spieler.bytes || zahl > VERLAUF.spieler.segmente) {
      const s = aeltestes("AND uuid = ?", uuid);
      if (!s) break;
      weg(s);
      zahl--;
    }
    while ([...this.belegt().values()].reduce((x, y) => x + y, 0) > VERLAUF.karte.bytes) {
      const s = aeltestes("");
      if (!s) break;
      weg(s);
    }
  }

  loeschen(a, m, ereignisse) {
    const s = this.laden(m.objektId);
    if (!s || (!istTeam(a) && s.uuid !== a.uuid)) throw new Fehler("nicht_gefunden");
    if (!istTeam(a)) throw new Fehler("kein_recht");
    if (m.rev !== s.rev) throw new Fehler("konflikt");
    this.ablage.audit("trace.loeschen", alsAkteur(a), { id: s.id, spieler: s.uuid }, this.jetzt());
    this.entfernen(s, ereignisse);
    // Laeuft die Aufzeichnung noch, bleibt ihr leerer Kopf unter derselben Kennung: Die Verbindung haengt an ihr, ohne ihn
    // kaeme bis zum naechsten Verbinden nichts mehr an.
    if (s.zustand === "offen") {
      const leer = this.neuesSegment({ uuid: s.uuid, name: s.name }, s.welt, s.positionen, s.clientBis);
      Object.assign(leer, { id: s.id, rev: s.rev + 2, eimer: s.eimer, stunde: s.stunde });
      this.sichern(leer);
      ereignisse.push({ vorher: null, nachher: this.objekt(leer) });
    }
    return { rev: s.rev + 1, objekt: null };
  }

  // Ohne objektId: die Koepfe der Segmente (neueste zuerst, filter.nach = Startzeit des letzten). Mit objektId: dazu die
  // Eintraege ab filter.nach (Folgenummer). Fremde nur fuers Team mit filter.moderation.
  async lesen(a, m) {
    if (!istMitglied(a)) throw new Fehler("kein_recht");
    const filter = m.filter || {};
    const moderation = filter.moderation === true && istTeam(a);
    if (m.objektId !== undefined) {
      const s = this.laden(m.objektId);
      if (!s || (s.uuid !== a.uuid && !moderation)) throw new Fehler("nicht_gefunden");
      if (s.uuid !== a.uuid) this.ablage.einsicht(alsAkteur(a), "verlauf", [{ id: s.uuid, name: s.name }], this.jetzt());
      const nach = Number.isSafeInteger(filter.nach) ? filter.nach : 0;
      let alle = [...s.eigene];
      for (const z of this.sql.exec("SELECT daten FROM verlauf_teile WHERE segment = ? ORDER BY n", s.id).toArray()) alle.push(...(await entpacken(z.daten)));
      alle = alle.filter((e) => e.folge > nach).sort((x, y) => x.folge - y.folge);
      let menge = 0, n = 0;
      while (n < alle.length && menge < SEITE) menge += JSON.stringify(alle[n++]).length;
      return { rev: s.rev, objekt: this.objekt(s), eintraege: alle.slice(0, n), ...(n < alle.length ? { weiter: alle[n - 1].folge } : {}) };
    }
    const spieler = moderation ? (typeof filter.spieler === "string" ? filter.spieler : null) : a.uuid;
    const nach = Number.isSafeInteger(filter.nach) ? filter.nach : Number.MAX_SAFE_INTEGER;
    const zeilen = spieler
      ? this.sql.exec("SELECT daten FROM verlauf_segmente WHERE uuid = ? AND start < ? ORDER BY start DESC LIMIT 51", spieler, nach).toArray()
      : this.sql.exec("SELECT daten FROM verlauf_segmente WHERE start < ? ORDER BY start DESC LIMIT 51", nach).toArray();
    const liste = zeilen.slice(0, 50).map((z) => JSON.parse(z.daten));
    if (moderation && spieler !== a.uuid) this.ablage.einsicht(alsAkteur(a), "verlauf", spieler ? [{ id: spieler.slice(0, 32), name: liste[0]?.name || "" }] : "alle", this.jetzt());
    return { objekte: liste.map((s) => this.objekt(s)), geloescht: [], neuLaden: false, ...(zeilen.length > 50 ? { weiter: liste.at(-1).start } : {}) };
  }

  leeren() {
    this.sql.exec("DELETE FROM verlauf_teile");
    this.sql.exec("DELETE FROM verlauf_segmente");
    this.summen = null;
  }
}
