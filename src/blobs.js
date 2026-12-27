// Bilder zu Aufgaben (Vertrag Etappe 3, 8.7). In R2 unter blobs/<karte>/<id>, die Angaben dazu in der SQLite der Karte.
// Hochladen nur mit einer einmaligen Freigabe, die ueber eine angemeldete Objektverbindung geholt wird; lesen darf, wer
// ein Objekt lesen darf, das auf das Bild zeigt (ist eines davon oeffentlich, jeder).
import { Fehler, GRENZEN } from "./objekte/typen.js";
import { neueId } from "./objekte/objekte.js";
import { sieht, istTeam } from "./objekte/rechte.js";
import { ausstellen, pruefen } from "./ticket.js";
import { hex } from "./bytes.js";

export const BILDER = { jeMonat: 3000, jeTag: 200, verwaistMs: 30 * 86400000 };
const ARTEN = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  "image/webp": (b) => [0x52, 0x49, 0x46, 0x46].every((x, i) => b[i] === x) && [0x57, 0x45, 0x42, 0x50].every((x, i) => b[8 + i] === x),
};
export const bildArt = (bytes) => Object.keys(ARTEN).find((art) => bytes.length >= GRENZEN.blob.mindestens && ARTEN[art](bytes)) || null;

export class Blobs {
  // teile: { sql, ablage, r2(), karte, budget() -> Bytes, secret(), jetzt? }
  constructor(teile) {
    Object.assign(this, teile);
    this.jetzt ??= () => Date.now();
    this.sql.exec("CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, uploader TEXT NOT NULL, bytes INTEGER NOT NULL, zeit INTEGER NOT NULL, nonce TEXT NOT NULL, daten TEXT NOT NULL) WITHOUT ROWID");
  }

  schluessel(id) {
    return `blobs/${this.karte}/${id}`;
  }
  holen(id) {
    const z = typeof id === "string" && this.sql.exec("SELECT uploader, bytes, zeit, daten FROM blobs WHERE id = ?", id).toArray()[0];
    return z ? { id, uploader: z.uploader, bytes: z.bytes, zeit: z.zeit, ...JSON.parse(z.daten) } : null;
  }
  belegt() {
    return this.sql.exec("SELECT COALESCE(SUM(bytes), 0) AS n FROM blobs").toArray()[0].n;
  }
  // Passt noch eines? Speicher der Karte und Schreibaufrufe je Monat und Tag.
  platz(bytes) {
    const budget = this.budget();
    if (!budget || !this.r2()) throw new Fehler("nicht_verfuegbar", "keine Bildablage");
    if (this.belegt() + bytes > budget) throw new Fehler("limit", "Bildspeicher voll");
    const jetzt = new Date(this.jetzt());
    const seit = (t) => this.sql.exec("SELECT COUNT(*) AS n FROM blobs WHERE zeit >= ?", t).toArray()[0].n;
    if (seit(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), jetzt.getUTCDate())) >= BILDER.jeTag || seit(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), 1)) >= BILDER.jeMonat) {
      throw new Fehler("limit", "zu viele Bilder");
    }
  }

  async anbieten(a, daten) {
    const { zweck, mime, bytes, sha256 } = daten || {};
    if (!["task", "foto"].includes(zweck) || (zweck === "foto" && mime !== "image/jpeg") || !Object.hasOwn(ARTEN, mime) || !Number.isInteger(bytes) || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new Fehler("ungueltig");
    if (bytes < GRENZEN.blob.mindestens || bytes > GRENZEN.blob.bytes) throw new Fehler("limit", "Bildgroesse");
    await this.aufraeumen();                 // vor der Platzpruefung: Ein voller Speicher bliebe sonst voll
    this.platz(bytes);
    if (zweck === "foto") this.fotoGrenze(a.uuid);
    const felder = { ...(zweck === "foto" ? { zweck } : {}), wer: a.uuid || a.discord || "betreiber", mime, bytes, sha: sha256, nonce: hex(crypto.getRandomValues(new Uint8Array(12))) };
    return { uploadToken: await ausstellen("upload", this.karte, felder, this.secret(), this.jetzt()) };
  }

  // Fotos darf jedes Mitglied hochladen, deshalb eine eigene Grenze je Person.
  fotoGrenze(uuid) {
    const jetzt = new Date(this.jetzt());
    const seit = (t) => this.sql.exec(`SELECT COUNT(*) AS n FROM blobs WHERE uploader = ? AND zeit >= ? AND daten LIKE '%"zweck":"foto"%'`, uuid, t).toArray()[0].n;
    if (seit(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), jetzt.getUTCDate())) >= GRENZEN.foto.jeTag || seit(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), 1)) >= GRENZEN.foto.jeMonat) {
      throw new Fehler("limit", "zu viele Fotos");
    }
  }
  // Ein eigenes, hochgeladenes Foto, das noch an keinem Marker haengt.
  fotoFrei(a, id) {
    const b = this.holen(id);
    return !!b && b.zweck === "foto" && b.uploader === a.uuid && !this.ablage.lebende("foto").some((f) => f.daten.blob === id);
  }

  // Legt ein geprueftes Bild ab. inhalt ist schon vollstaendig gelesen.
  async ablegen(inhalt, mime, uploader, nonce = "", id = neueId("blob", this.jetzt()), zweck = "") {
    this.platz(inhalt.length);
    const sha256 = hex(await crypto.subtle.digest("SHA-256", inhalt));
    await this.r2().put(this.schluessel(id), inhalt);
    this.sql.exec("INSERT OR REPLACE INTO blobs VALUES (?, ?, ?, ?, ?, ?)", id, uploader, inhalt.length, this.jetzt(), nonce, JSON.stringify({ mime, sha256, ...(zweck ? { zweck } : {}) }));
    this.ablage.geschrieben++;
    return { id, mime, bytes: inhalt.length, sha256 };
  }

  // POST /<karte>/blobs. Zurueck: { status, daten }.
  async hochladen(token, mime, koerper) {
    const t = await pruefen(token, this.secret(), "upload", this.karte, this.jetzt());
    if (!t) return { status: 401, daten: { ok: false, fehler: "kein_recht" } };
    try {
      if (mime !== t.mime || !koerper || koerper.length !== t.bytes) throw new Fehler("ungueltig", "Groesse oder Art");
      if (bildArt(koerper) !== t.mime) throw new Fehler("ungueltig", "kein Bild dieser Art");
      if (hex(await crypto.subtle.digest("SHA-256", koerper)) !== t.sha) throw new Fehler("ungueltig", "Pruefsumme");
      if (this.sql.exec("SELECT 1 FROM blobs WHERE nonce = ?", t.nonce).toArray().length) throw new Fehler("abgelaufen", "Freigabe schon benutzt");
      await this.aufraeumen();
      return { status: 200, daten: { ok: true, blob: await this.ablegen(koerper, mime, t.wer, t.nonce, undefined, t.zweck) } };
    } catch (e) {
      if (!(e instanceof Fehler)) throw e;
      return { status: e.code === "nicht_verfuegbar" ? 503 : 400, daten: { ok: false, fehler: e.code, hinweis: e.message } };
    }
  }

  // Alle Aufgaben, die auf dieses Bild zeigen.
  referenzen(id) {
    return [...["task", "waypoint"].flatMap((typ) => [...this.ablage.lebende(typ)].filter((o) => o.daten.bilder?.includes(id))), ...[...this.ablage.lebende("foto")].filter((f) => f.daten.blob === id)];
  }
  darfAnhaengen(a, id) {
    const b = this.holen(id);
    return !!b && (istTeam(a) || b.uploader === (a.uuid || a.discord));
  }
  // Zurueck: null (nicht lesbar), "oeffentlich" oder "privat".
  lesbar(a, id) {
    const b = this.holen(id);
    if (!b) return null;
    const aufgaben = this.referenzen(id);
    if (aufgaben.some((t) => t.sichtbarkeit === "oeffentlich")) return "oeffentlich";
    if (!a) return null;
    if (aufgaben.some((t) => sieht(a, t)) || istTeam(a) || b.uploader === (a.uuid || a.discord)) return "privat";
    return null;
  }

  // Die Bilder eines Spielers, die dieser Leser sehen darf, neueste zuerst.
  vonSpieler(a, uuid, hoechstens = 12) {
    const gleich = (x) => String(x || "").replace(/-/g, "").toLowerCase();
    const aus = [];
    for (const b of this.sql.exec("SELECT id, uploader FROM blobs ORDER BY zeit DESC").toArray()) {
      if (gleich(b.uploader) === gleich(uuid) && this.lesbar(a, b.id)) aus.push(b.id);
      if (aus.length >= hoechstens) break;
    }
    return aus;
  }

  async antwort(a, id) {
    const art = this.lesbar(a, id);
    const objekt = art && await this.r2()?.get(this.schluessel(id));
    // Fehlt das Recht, sieht es aus wie "gibt es nicht".
    if (!objekt) return new Response("Nicht gefunden", { status: 404, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
    return new Response(objekt.body, {
      headers: {
        "Content-Type": this.holen(id).mime,
        "Cache-Control": art === "oeffentlich" ? "public, max-age=300" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
    });
  }

  // Systemaufraeumen: Bilder, auf die seit 30 Tagen nichts zeigt. Laeuft beim Hochladen mit.
  async aufraeumen() {
    const alt = this.sql.exec("SELECT id FROM blobs WHERE zeit < ?", this.jetzt() - BILDER.verwaistMs).toArray();
    if (!alt.length) return;
    const benutzt = new Set([...["task", "waypoint"].flatMap((typ) => [...this.ablage.lebende(typ)].flatMap((o) => o.daten.bilder || [])), ...[...this.ablage.lebende("foto")].map((f) => f.daten.blob)]);
    const weg = alt.map((z) => z.id).filter((id) => !benutzt.has(id)).slice(0, 20);
    if (!weg.length) return;
    await this.r2().delete(weg.map((id) => this.schluessel(id)));
    for (const id of weg) this.sql.exec("DELETE FROM blobs WHERE id = ?", id);
  }

  async leeren() {
    const alle = this.sql.exec("SELECT id FROM blobs").toArray().map((z) => this.schluessel(z.id));
    if (alle.length) await this.r2()?.delete(alle);
    this.sql.exec("DELETE FROM blobs");
  }
}
