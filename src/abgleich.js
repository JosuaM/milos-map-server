// Abgleich: Stimmt, was ein Spieler gerade sieht, noch mit der Karte ueberein? Je Chunk (16 x 16 Bloecke) merkt sich der Server eine
// Pruefzahl des Standes, der zuletzt ganz angekommen ist. Die Mod rechnet dieselbe Zahl aus dem, was sie geladen hat, fragt hier nach
// und schickt nur Chunks, die abweichen. Die Bloecke selbst kommen wie immer als Teile, hier gehen nur die Zahlen hin und her.
//
//   -> {"pruefen":{"d":"overworld","c":[[cx,cz,"<16 hex>","<16 hex oder leer>"], ...]}}     die dritte Zahl: so ist der Chunk jetzt,
//   <- {"abgleich":{"fehlt":[[cx,cz],...],"warte":[[cx,cz],...]}}                           die vierte: so war er beim letzten Abgleich
//      fehlt: bitte ganz schicken. warte: schickt gerade schon ein anderer. Was in keiner Liste steht, passt.
//      Steht beim Server noch die vierte Zahl, war die Karte bis eben aktuell und hat die Aenderungen seither live bekommen: passt.
//      Sagt die ok-Antwort "abgleichAlter":true, darf eine fuenfte Zahl folgen: So viele Sekunden ist das Bild der Mod alt. War seither
//      (in einer spaeteren Stunde, alter.js) schon jemand anders dort, wird es nicht verlangt: Es wuerde Neueres ueberschreiben.
//   <- {"abgleich":{"spaeter":true}}                                                         zu viele Fragen, gleich noch einmal
//   -> {"fertig":{"d":"overworld","c":[[cx,cz,"<16 hex>"], ...]}}                            ganz geschickt, ab jetzt gilt diese Zahl
//
// Gespeichert wird eine Zeile je 32 x 32 Chunks, gebuendelt mit dem Schreiben der Teile.
export const GRENZEN = {
  chunks: 200,            // je Nachricht (die Mod hat bis zu 160 gleichzeitig unterwegs)
  stoss: 10,              // Fragen je UUID sofort ...
  jeSekunde: 1,           // ... danach so viele je Sekunde
  fertigStoss: 40,        // "fertig" zaehlt fuer sich: Faellt eines weg, haelt die Mod den Chunk fuer gemeldet, der Server nicht
  fertigJeSekunde: 5,
  regionen: 8000,         // Zeilen je Karte (8 KB je Zeile), je 512 x 512 Bloecke. Sind sie voll, weicht ...
  weicht: 0.05,           // ... dieser Anteil: die Gegenden, in denen am laengsten niemand war
  vergebenMs: 30000,      // so lange wartet der Server auf den, dem er einen Chunk zugeteilt hat
};
import { chunkDarin, zielDim } from "./welten.js";

const DIMS = new Set(["overworld", "nether", "end"]);
const LEER = "0".repeat(16);
const zahl = (h) => typeof h === "string" && /^[0-9a-f]{16}$/.test(h) && h !== LEER;
const ort = (n) => Number.isInteger(n) && Math.abs(n) <= 2000000;

export class Abgleich {
  constructor(karte) {
    this.k = karte;
    this.sql = karte.sql;
    this.pakete = karte.pakete;      // neue Staende; die Tabelle unten hat nur noch die von frueher
    this.sql.exec("CREATE TABLE IF NOT EXISTS abgleich (name TEXT PRIMARY KEY, daten BLOB NOT NULL) WITHOUT ROWID");
    this.regionen = new Map();    // "dim/rx_rz" -> Uint8Array(8192)
    this.neu = new Set();         // Namen, die noch nicht geschrieben sind
    this.vergeben = new Map();    // "dim/cx_cz" -> { uuid, h, bis }
    this.tempo = new Map();       // "art UUID" -> { zeit, frei }
    this.anzahl = null;
  }

  region(dim, cx, cz, anlegen) {
    const name = `${dim}/${cx >> 5}_${cz >> 5}`;
    let daten = this.regionen.get(name);
    if (!daten) {
      let da = this.pakete.holen("g:" + name);
      if (da === undefined) {
        const zeile = this.sql.exec("SELECT daten FROM abgleich WHERE name = ?", name).toArray()[0];
        da = zeile ? new Uint8Array(zeile.daten) : null;
      }
      if (da) daten = da;
      else if (!anlegen) return null;
      else {
        this.anzahl ??= this.namen().size;
        if (this.anzahl >= GRENZEN.regionen) this.platzMachen();
        if (this.anzahl >= GRENZEN.regionen) return null;
        this.anzahl++;
        daten = new Uint8Array(8192);
      }
      if (this.regionen.size > 512) for (const n of this.regionen.keys()) if (!this.neu.has(n)) this.regionen.delete(n);
      this.regionen.set(name, daten);
    }
    return { name, daten, ab: 8 * ((cz & 31) * 32 + (cx & 31)) };
  }

  // Voll: die Gegenden vergessen, in denen am laengsten niemand mit der Mod war. Die Karte selbst bleibt, wie sie ist; kommt dort
  // wieder jemand vorbei, wird die Gegend einmal neu gemeldet. Ohne das bliebe jede neue Gegend fuer immer "fehlt" und jede Mod
  // schickte sie bei jedem Besuch von vorn.
  // Alle gespeicherten Gegenden: die von frueher und die in den Paketen.
  namen() {
    const aus = new Set(this.sql.exec("SELECT name FROM abgleich").toArray().map((z) => z.name));
    for (const [name, e] of this.pakete.eintraege("g:")) if (e) aus.add(name); else aus.delete(name);
    return aus;
  }

  entfernen(name) {
    this.sql.exec("DELETE FROM abgleich WHERE name = ?", name);
    this.pakete.entfernen("g:" + name);
  }

  platzMachen() {
    const zuletzt = this.k.alter.juengste();
    const alle = [...this.namen()].filter((n) => !this.neu.has(n));
    alle.sort((a, b) => (zuletzt.get(a) || 0) - (zuletzt.get(b) || 0));
    for (const name of alle.slice(0, Math.ceil(GRENZEN.regionen * GRENZEN.weicht))) {
      this.entfernen(name);
      this.regionen.delete(name);
      this.anzahl--;
    }
    this.pakete.festschreiben();
  }

  lesen(dim, cx, cz) {
    const r = this.region(dim, cx, cz, false);
    if (!r) return LEER;
    let h = "";
    for (let i = 0; i < 8; i++) h += r.daten[r.ab + i].toString(16).padStart(2, "0");
    return h;
  }

  setzen(dim, cx, cz, h) {
    const r = this.region(dim, cx, cz, true);
    if (!r) return;
    for (let i = 0; i < 8; i++) r.daten[r.ab + i] = parseInt(h.substr(2 * i, 2), 16);
    this.neu.add(r.name);
  }

  darf(uuid, art, jetzt) {
    const [stoss, je] = art === "fertig" ? [GRENZEN.fertigStoss, GRENZEN.fertigJeSekunde] : [GRENZEN.stoss, GRENZEN.jeSekunde];
    let t = this.tempo.get(`${art} ${uuid}`);
    if (!t) this.tempo.set(`${art} ${uuid}`, (t = { zeit: jetzt, frei: stoss }));
    t.frei = Math.min(stoss, t.frei + ((jetzt - t.zeit) / 1000) * je);
    t.zeit = jetzt;
    if (t.frei < 1) return false;
    t.frei -= 1;
    return true;
  }

  // Eine Nachricht eines angemeldeten Spielers. Zurueck: undefined = keine Abgleich-Nachricht, null = keine Antwort, sonst die Antwort.
  // false = kaputt, Verbindung zu.
  nachricht(uuid, m, welt = null, erlaubt = (d, cx, cz) => !welt || chunkDarin(welt, d, cx, cz), jetzt = Date.now()) {
    const art = m.pruefen ? "pruefen" : m.fertig ? "fertig" : null;
    if (!art) return undefined;
    const { d, c } = m[art], breite = art === "pruefen" ? 4 : 3;
    if (!DIMS.has(d) || !Array.isArray(c) || !c.length || c.length > GRENZEN.chunks) return false;
    for (const e of c) {
      if (!Array.isArray(e) || (e.length !== breite && !(breite === 4 && e.length === 5)) || !ort(e[0]) || !ort(e[1]) || !zahl(e[2])) return false;
      if (breite === 4 && e[3] !== "" && !zahl(e[3])) return false;
      if (e.length === 5 && !(Number.isInteger(e[4]) && e[4] >= 0)) return false;
    }
    if (!this.darf(uuid, art, jetzt)) return art === "pruefen" ? { abgleich: { spaeter: true } } : null;
    if (this.vergeben.size > 20000) this.vergeben.clear();
    const fehlt = [], warte = [], dim = welt ? zielDim(welt, d) : d;
    for (const [cx, cz, h, war, alt] of c) {
      // Ausserhalb der Gebiete (und in Sperrzonen) wird nichts verlangt und nichts gemerkt.
      if (!erlaubt(d, cx, cz)) continue;
      const wo = `${dim}/${cx}_${cz}`;
      if (art === "fertig") {
        this.setzen(dim, cx, cz, h);
        this.k.alter.setzen(dim, cx, cz, jetzt);
        this.vergeben.delete(wo);
        continue;
      }
      const gilt = this.lesen(dim, cx, cz);
      if (gilt === h) { this.k.alter.setzen(dim, cx, cz, jetzt); continue; }
      if (war && gilt === war) { this.setzen(dim, cx, cz, h); this.k.alter.setzen(dim, cx, cz, jetzt); continue; }
      if (alt && gilt !== LEER && this.k.alter.neuerAls(dim, cx, cz, jetzt - alt * 1000)) continue;
      const bei = this.vergeben.get(wo);
      if (bei && bei.uuid !== uuid && bei.h === h && bei.bis > jetzt) { warte.push([cx, cz]); continue; }
      this.vergeben.set(wo, { uuid, h, bis: jetzt + GRENZEN.vergebenMs });
      fehlt.push([cx, cz]);
    }
    return art === "pruefen" ? { abgleich: { fehlt, warte } } : null;
  }

  // Eine Kachel (256 x 256 Bloecke = 16 x 16 Chunks, immer innerhalb einer Zeile) ist nicht mehr gespeichert: Ihre Chunks
  // werden beim naechsten Besuch wieder verlangt.
  vergessenKachel(dim, tx, tz) {
    for (let cz = tz * 16; cz < tz * 16 + 16; cz++) {
      for (let cx = tx * 16; cx < tx * 16 + 16; cx++) {
        const r = this.region(dim, cx, cz, false);
        if (!r) return;
        r.daten.fill(0, r.ab, r.ab + 8);
        this.neu.add(r.name);
        this.vergeben.delete(`${dim}/${cx}_${cz}`);
      }
    }
  }

  // In der Transaktion des gebuendelten Schreibens.
  speichern() {
    for (const name of this.neu) this.pakete.merken("g:" + name, this.regionen.get(name));
    this.neu.clear();
    this.pakete.festschreiben();
  }

  // Es wurde etwas geloescht oder wieder gezeigt: Was der Server zu wissen glaubte, gilt nicht mehr.
  vergessen() {
    for (const name of this.namen()) this.pakete.entfernen("g:" + name);
    this.sql.exec("DELETE FROM abgleich");
    this.pakete.festschreiben();
    this.regionen.clear();
    this.neu.clear();
    this.vergeben.clear();
    this.anzahl = 0;
  }
}
