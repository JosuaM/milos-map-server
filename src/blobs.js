// Bilder zu Aufgaben (Vertrag Etappe 3, 8.7). In R2 unter blobs/<karte>/<id>, die Angaben dazu in der SQLite der Karte.
// JPEG und PNG werden beim Hochladen zu WebP (Cloudflare Images, Bindung IMAGES); ohne sie bleibt das Original.
// Hochladen nur mit einer einmaligen Freigabe, die ueber eine angemeldete Objektverbindung geholt wird; lesen darf, wer
// ein Objekt lesen darf, das auf das Bild zeigt (ist eines davon oeffentlich, jeder).
import { Fehler, GRENZEN } from "./objekte/typen.js";
import { neueId } from "./objekte/objekte.js";
import { sieht, istTeam } from "./objekte/rechte.js";
import { ausstellen, pruefen } from "./ticket.js";
import { hex } from "./bytes.js";

export const BILDER = { jeMonat: 3000, jeTag: 200, verwaistMs: 30 * 86400000, guete: 80, jeNachholen: 3 };
const ARTEN = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  "image/webp": (b) => [0x52, 0x49, 0x46, 0x46].every((x, i) => b[i] === x) && [0x57, 0x45, 0x42, 0x50].every((x, i) => b[8 + i] === x),
};
export const bildArt = (bytes) => Object.keys(ARTEN).find((art) => bytes.length >= GRENZEN.blob.mindestens && ARTEN[art](bytes)) || null;

export class Blobs {
  // teile: { sql, ablage, r2(), karte, budget() -> Bytes, secret(), bilder?() -> IMAGES, jetzt? }
  constructor(teile) {
    Object.assign(this, teile);
    this.jetzt ??= () => Date.now();
    this.unterwegs = new Set();              // Freigaben, deren Bild gerade abgelegt wird: Zwischen Pruefen und Eintragen liegt R2
    this.sql.exec("CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, uploader TEXT NOT NULL, bytes INTEGER NOT NULL, zeit INTEGER NOT NULL, nonce TEXT NOT NULL, daten TEXT NOT NULL) WITHOUT ROWID");
  }

  schluessel(id) {
    return `blobs/${this.karte}/${id}`;
  }
  holen(id) {
    const z = typeof id === "string" && this.sql.exec("SELECT uploader, bytes, zeit, daten FROM blobs WHERE id = ?", id).toArray()[0];
    const d = z && JSON.parse(z.daten);
    return d && !d.weg ? { id, uploader: z.uploader, bytes: z.bytes, zeit: z.zeit, ...d } : null;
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

  // Macht aus JPEG oder PNG ein WebP. Geht es nicht (keine Bindung, Kontingent verbraucht) oder wird es nicht kleiner,
  // bleibt das Original: Ein Hochladen scheitert daran nie. fest: Auch spaeter lohnt es nicht.
  async kleiner(inhalt, mime) {
    const images = this.bilder?.();
    if (mime === "image/webp" || !images) return { inhalt, mime };
    try {
      const r = await images.input(new Blob([inhalt]).stream()).output({ format: "image/webp", quality: BILDER.guete });
      const aus = new Uint8Array(await r.response().arrayBuffer());
      if (bildArt(aus) !== "image/webp") return { inhalt, mime };
      return aus.length < inhalt.length ? { inhalt: aus, mime: "image/webp" } : { inhalt, mime, fest: true };
    } catch (e) {
      console.error("WebP:", e?.message || e);
      return { inhalt, mime };
    }
  }

  // Aeltere JPEG- und PNG-Bilder (von vor der Umwandlung, oder als sie nicht ging) nachholen, ein paar je Aufruf.
  async nachholen() {
    if (!this.bilder?.() || !this.r2()) return;
    const alte = this.sql.exec(`SELECT id, daten FROM blobs WHERE bytes > 0 AND (daten LIKE '%"mime":"image/jpeg"%' OR daten LIKE '%"mime":"image/png"%') AND daten NOT LIKE '%"fest":true%' LIMIT ?`, BILDER.jeNachholen).toArray();
    for (const z of alte) {
      const objekt = await this.r2().get(this.schluessel(z.id));
      if (!objekt) continue;
      const d = JSON.parse(z.daten);
      const k = await this.kleiner(new Uint8Array(await objekt.arrayBuffer()), d.mime);
      if (k.mime === d.mime && !k.fest) return;                // geht gerade nicht: beim naechsten Mal
      if (k.mime !== d.mime) await this.r2().put(this.schluessel(z.id), k.inhalt);
      // Inzwischen verworfen? Dann darf das Bild nicht wieder auftauchen.
      if (!this.holen(z.id)) { await this.r2().delete(this.schluessel(z.id)); continue; }
      const neu = k.mime === d.mime ? { ...d, fest: true } : { ...d, mime: k.mime, sha256: hex(await crypto.subtle.digest("SHA-256", k.inhalt)) };
      this.sql.exec("UPDATE blobs SET bytes = ?, daten = ? WHERE id = ?", k.inhalt.length, JSON.stringify(neu), z.id);
    }
  }

  // Ein abgelehntes oder geloeschtes Foto: die Datei sofort weg, wenn nichts anderes darauf zeigt. Die Zeile bleibt
  // ohne Groesse stehen (Grenzen je Tag und benutzte Freigaben), das Aufraeumen nimmt sie spaeter mit.
  async verwerfen(id) {
    const b = this.holen(id);
    if (!b || this.referenzen(id).length) return;
    await this.r2()?.delete(this.schluessel(id));
    const z = this.sql.exec("SELECT daten FROM blobs WHERE id = ?", id).toArray()[0];
    this.sql.exec("UPDATE blobs SET bytes = 0, daten = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(z.daten), weg: true }), id);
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
      if (this.unterwegs.has(t.nonce) || this.sql.exec("SELECT 1 FROM blobs WHERE nonce = ?", t.nonce).toArray().length) throw new Fehler("abgelaufen", "Freigabe schon benutzt");
      this.unterwegs.add(t.nonce);
      let blob;
      try {
        const k = await this.kleiner(koerper, t.mime);
        await this.aufraeumen();
        blob = await this.ablegen(k.inhalt, k.mime, t.wer, t.nonce, undefined, t.zweck);
      } finally {
        this.unterwegs.delete(t.nonce);
      }
      await this.nachholen().catch((e) => console.error("WebP nachholen:", e?.message || e));
      return { status: 200, daten: { ok: true, blob } };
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
    // Ein freigegebenes Foto zeigt die Webseite jedem, auf der Karte und in der Galerie.
    if (aufgaben.some((t) => t.sichtbarkeit === "oeffentlich" || (t.typ === "foto" && t.daten.zustand === "frei"))) return "oeffentlich";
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
        // Ein Bild aendert sich unter seiner Kennung nicht: Ein Tag im Browser spart Aufrufe (Gratis-Grenze).
        "Cache-Control": art === "oeffentlich" ? "public, max-age=86400" : "private, no-store",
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
    for (let i = 0; i < alle.length; i += 1000) await this.r2()?.delete(alle.slice(i, i + 1000));   // mehr nimmt R2 nicht auf einmal
    this.sql.exec("DELETE FROM blobs");
  }
}
