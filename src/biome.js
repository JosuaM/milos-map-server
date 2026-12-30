// Biome je Gegend (512 x 512 Bloecke): ein Byte je 4 x 4 Bloecke (Nummer in der Namensliste der Karte + 1, 0 = unbekannt).
// Die Mod meldet je Chunk einmal seine 16 Werte, so wie ihr Spiel sie ohnehin kennt:
//
//   -> {"biome":{"d":"overworld","n":["minecraft:plains",...],"c":[[cx,cz,"0000000011111111"],...]}}   Zeichen: Nummer in n (Basis 36)
//
// Lesen:  GET /<karte>/biome                     -> {"n":[Namen],"r":{Dimension:{"rx_rz":Stand}}}
//         GET /<karte>/biome/<dim>/<rx>_<rz>     -> {"c":"<base64 von 16384 Bytes, Zeile fuer Zeile>"}
// Ohne Ausweis eines Mitglieds nur, was ganz in einem Gebiet liegt (wie die oeffentliche Kartenschicht); Sperrzonen nie.
export const GRENZEN = {
  chunks: 400,       // je Nachricht
  namenJeTeil: 36,
  namen: 250,        // je Karte
  stoss: 20,         // Nachrichten je UUID sofort ...
  jeSekunde: 1,      // ... danach so viele je Sekunde
  regionen: 6000,    // Zeilen je Karte (16 KB je Zeile); sind sie voll, kommen keine neuen Gegenden dazu
};
const DIMS = new Set(["overworld", "nether", "end"]);
const NAME = /^[a-z0-9_.-]{1,40}:[a-z0-9_/.-]{1,60}$/;
const SEITE = 128;
const ort = (n) => Number.isInteger(n) && Math.abs(n) <= 2000000;

export class Biome {
  constructor(karte) {
    this.sql = karte.sql;
    this.pakete = karte.pakete;
    this.sql.exec("CREATE TABLE IF NOT EXISTS biome (name TEXT PRIMARY KEY, v INTEGER NOT NULL, daten BLOB NOT NULL) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS biome_namen (nr INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)");
    this.regionen = new Map(); // "dim/rx_rz" -> { v, daten }
    this.neu = new Set();
    this.tempo = new Map();
    this.anzahl = null;
    this._namen = null;
  }

  namen() {
    this._namen ??= this.sql.exec("SELECT name FROM biome_namen ORDER BY nr").toArray().map((z) => z.name);
    return this._namen;
  }

  nummer(name) {
    const namen = this.namen();
    let i = namen.indexOf(name);
    if (i < 0) {
      if (namen.length >= GRENZEN.namen) return 0;
      i = namen.push(name) - 1;
      this.sql.exec("INSERT INTO biome_namen VALUES (?, ?)", i, name);
    }
    return i + 1;
  }

  region(name, anlegen) {
    let r = this.regionen.get(name);
    if (r) return r;
    let da = this.pakete.holen("b:" + name), v = 0;
    if (da) v = this.pakete.merkmal("b:" + name);
    else if (da === undefined) {
      const zeile = this.sql.exec("SELECT v, daten FROM biome WHERE name = ?", name).toArray()[0];
      if (zeile) { da = new Uint8Array(zeile.daten); v = zeile.v; }
    }
    if (da) r = { v, daten: da };
    else if (!anlegen) return null;
    else {
      this.anzahl ??= this.staende().size;
      if (this.anzahl >= GRENZEN.regionen) return null;
      this.anzahl++;
      r = { v: 0, daten: new Uint8Array(SEITE * SEITE) };
    }
    if (this.regionen.size > 256) for (const n of this.regionen.keys()) if (!this.neu.has(n)) this.regionen.delete(n);
    this.regionen.set(name, r);
    return r;
  }

  darf(uuid, jetzt) {
    let t = this.tempo.get(uuid);
    if (!t) this.tempo.set(uuid, (t = { zeit: jetzt, frei: GRENZEN.stoss }));
    t.frei = Math.min(GRENZEN.stoss, t.frei + ((jetzt - t.zeit) / 1000) * GRENZEN.jeSekunde);
    t.zeit = jetzt;
    if (t.frei < 1) return false;
    t.frei -= 1;
    return true;
  }

  // false = kaputt, Verbindung zu. Zu schnell Geschicktes faellt still weg.
  nachricht(uuid, m, ziel, erlaubt, jetzt = Date.now()) {
    const { d, n, c } = m || {};
    if (!DIMS.has(d) || !Array.isArray(n) || !n.length || n.length > GRENZEN.namenJeTeil || !Array.isArray(c) || !c.length || c.length > GRENZEN.chunks) return false;
    if (!n.every((x) => typeof x === "string" && NAME.test(x))) return false;
    for (const e of c) if (!Array.isArray(e) || e.length !== 3 || !ort(e[0]) || !ort(e[1]) || typeof e[2] !== "string" || !/^[0-9a-z]{16}$/.test(e[2])) return false;
    if (!this.darf(uuid, jetzt)) return true;
    const nummern = n.map((x) => this.nummer(x)), dim = ziel(d);
    for (const [cx, cz, werte] of c) {
      if (!erlaubt(d, cx, cz)) continue;
      const name = `${dim}/${cx >> 5}_${cz >> 5}`, r = this.region(name, true);
      if (!r) continue;
      let anders = false;
      for (let i = 0; i < 16; i++) {
        const nr = nummern[parseInt(werte[i], 36)];
        if (!nr) continue;
        const at = ((cz & 31) * 4 + (i >> 2)) * SEITE + (cx & 31) * 4 + (i & 3);
        if (r.daten[at] !== nr) { r.daten[at] = nr; anders = true; }
      }
      // Bei jeder Aenderung: Wer zwischen zwei Aenderungen liest, bekaeme sonst die zweite nie (derselbe Stand).
      if (anders) { r.v++; this.neu.add(name); }
    }
    return true;
  }

  // In einer Transaktion.
  speichern() {
    for (const name of this.neu) {
      const r = this.regionen.get(name);
      this.pakete.merken("b:" + name, r.daten, r.v);
      this._staende?.set(name, r.v);
    }
    this.neu.clear();
    this.pakete.festschreiben();
  }

  // sichtbar(dim, x, z): darf der Fragende den Chunk mit dieser Ecke sehen? mitglied: dann alle Gegenden.
  // Name -> Stand aller gespeicherten Gegenden. Nur einmal je Wecken gelesen: Sonst kostet jeder Besucher so viele gelesene
  // Zeilen, wie es Gegenden gibt.
  staende() {
    if (!this._staende) {
      this._staende = new Map(this.sql.exec("SELECT name, v FROM biome").toArray().map((z) => [z.name, z.v]));
      for (const [name, e] of this.pakete.eintraege("b:")) if (e) this._staende.set(name, e.merkmal); else this._staende.delete(name);
    }
    return this._staende;
  }

  uebersicht(sichtbar) {
    const r = {};
    const dazu = (name, v) => {
      const [dim, ab] = name.split("/");
      const [rx, rz] = ab.split("_").map(Number);
      if (sichtbar(dim, rx, rz)) (r[dim] ??= {})[ab] = v;
    };
    for (const [name, v] of this.staende()) if (!this.neu.has(name)) dazu(name, v);
    for (const [name, x] of this.regionen) if (this.neu.has(name)) dazu(name, x.v);
    return { n: this.namen(), r };
  }

  kachel(dim, rx, rz, sichtbar) {
    const r = this.region(`${dim}/${rx}_${rz}`, false);
    if (!r) return null;
    const daten = r.daten.slice();
    for (let cz = 0; cz < 32; cz++) {
      for (let cx = 0; cx < 32; cx++) {
        if (sichtbar(dim, rx * 512 + cx * 16, rz * 512 + cz * 16)) continue;
        for (let z = 0; z < 4; z++) daten.fill(0, (cz * 4 + z) * SEITE + cx * 4, (cz * 4 + z) * SEITE + cx * 4 + 4);
      }
    }
    let text = "";
    for (let i = 0; i < daten.length; i += 4096) text += String.fromCharCode(...daten.subarray(i, i + 4096));
    return { c: btoa(text) };
  }

  leeren() {
    for (const name of this.staende().keys()) this.pakete.entfernen("b:" + name);
    this._staende = null;
    this.sql.exec("DELETE FROM biome");
    this.pakete.festschreiben();
    this.sql.exec("DELETE FROM biome_namen");
    this.regionen.clear();
    this.neu.clear();
    this._namen = null;
    this.anzahl = 0;
  }
}
