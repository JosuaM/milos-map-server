// Blocksaeulen: die echten Bloecke unter der Oberflaeche, fuer die raeumliche Karte (Waende, Fenster, Ueberhaenge, Raeume, Hoehlen).
// Die Kacheln (einbau.js) kennen je Stelle nur, was von oben zu sehen ist. Hier steht je Chunk jeder Block mit freier Seite, in zwei
// Arten: "a" (aussen: was unter freiem Himmel zu sehen ist) und "i" (innen: Raeume und Hoehlen). Innen gibt es nur fuer Mitglieder;
// wer keines ist, bekommt es vom Server nie, auch keinen Hinweis darauf.
//
//   Mod:    -> {"saeulen":{"d":"overworld","c":[[cx,cz,"<base64 aussen>","<base64 innen>"],...]}}   "" = nichts zu melden (bleibt, wie es war)
//   Lesen:  GET /<karte>/saeulen                  -> {"r":{Dimension:{"rx_rz":[Stand aussen, Stand innen]}}}   (Gegend = 8 x 8 Chunks)
//           GET /<karte>/saeulen/<dim>/<rx>_<rz>  -> je Chunk [Stelle u8 = (cz & 7) * 8 + (cx & 7)][Art u8: 0 aussen, 1 innen][Laenge u32][gzip]
//   Neues:  <- {"saeulen":{Dimension:{"rx_rz":[a, i]}}} an Zusehende (nur a) und Mitglieder
//
// Ein Chunk, ausgepackt (little-endian; dieselbe Form in der Mod core/Pillars.java und auf der Webseite s26map/saeulen.js):
//   u8 Fassung (1), u16 Bloecke, je [u8 Laenge, Name, u8 Flags, 3 x u8 Farbe, u8 Quader, je Quader 6 x u8 (x0 y0 z0 x1 y1 z1 in Sechzehnteln)]
//   u16 Farbtoene, je 3 x u8; dann 256 Saeulen in der Reihenfolge (x & 15) << 4 | (z & 15), je
//   u8 Stuecke, je [i16 oberster Block, u8 Bloecke - 1, u16 Block, u8 freie Seiten, u16 Farbton + 1 (0 = keiner)], von oben nach unten.
//
// Eine Gegend ist je Art eine Zeile: Geschrieben wird gebuendelt, gezaehlt und begrenzt wie alles hier (Gratis-Tarif).
import { lesenBis, verbinden } from "./bytes.js";

export const GRENZEN = {
  chunks: 64,                     // je Nachricht
  gepackt: 24 * 1024,             // ein Chunk, eine Art
  entpackt: 512 * 1024,
  bloecke: 1024, toene: 4096, stuecke: 120, alle: 24000,
  stoss: 12, jeSekunde: 1,        // Nachrichten je UUID
  zeilenAmTag: 30000,             // geschriebene Zeilen (30.12.2026: ein grosser Import darf den Rest nicht verdraengen); Cloudflare erlaubt 100.000 am Tag fuer alles zusammen
  bytes: 512 * 1024 * 1024,       // je Karte; ist es voll, geht zuerst, was am laengsten keiner gemeldet hat, innen vor aussen
  merken: 48,                     // Gegenden im Arbeitsspeicher
};
const DIMS = new Set(["overworld", "nether", "end"]);
const NAME = /^[a-z0-9_.-]{1,40}:[a-z0-9_/.-]{1,80}$/;
const ort = (n) => Number.isInteger(n) && Math.abs(n) <= 2000000;
const dec = new TextDecoder();
export const ARTEN = ["a", "i"];

// Ist das ein ganzer, heiler Chunk? Alles, was die Seite spaeter liest, wird hier geprueft.
export function heil(b) {
  try {
    const s = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let o = 0;
    if (s.getUint8(o++) !== 1) return false;
    const bloecke = s.getUint16(o, true);
    o += 2;
    if (bloecke > GRENZEN.bloecke) return false;
    for (let i = 0; i < bloecke; i++) {
      const n = s.getUint8(o++);
      if (!NAME.test(dec.decode(b.subarray(o, o + n)))) return false;
      o += n + 4;
      const quader = s.getUint8(o++);
      if (quader > 8) return false;
      for (let q = 0; q < quader; q++, o += 6) {
        for (let k = 0; k < 3; k++) if (s.getUint8(o + k) >= s.getUint8(o + k + 3) || s.getUint8(o + k + 3) > 24) return false;
      }
    }
    const toene = s.getUint16(o, true);
    o += 2 + 3 * toene;
    if (toene > GRENZEN.toene) return false;
    let alle = 0;
    for (let i = 0; i < 256; i++) {
      const n = s.getUint8(o++);
      if (n > GRENZEN.stuecke || (alle += n) > GRENZEN.alle) return false;
      let ueber = 32767;
      for (let j = 0; j < n; j++, o += 8) {
        const oben = s.getInt16(o, true), tief = oben - s.getUint8(o + 2);
        if (oben >= ueber || tief < -2048 || oben > 2047 || s.getUint16(o + 3, true) >= bloecke || s.getUint8(o + 5) > 63 || s.getUint16(o + 6, true) > toene) return false;
        ueber = tief;
      }
    }
    return o === b.length;
  } catch {
    return false;
  }
}

// Hoechstens bis zur Grenze ausgepackt: Aus wenigen Bytes koennten sonst viele Megabyte werden. null: zu gross.
const auspacken = (bytes, max) => lesenBis(new Response(new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"))), max);
const vonBase64 = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));
const vonHex = (uuid) => Uint8Array.from(uuid.match(/../g), (h) => parseInt(h, 16));
const alsHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const gleich = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Eine Zeile: je Chunk [Stelle u8][UUID 16][Laenge u32][gzip].
function lesen(daten) {
  const b = new Uint8Array(daten), s = new DataView(b.buffer, b.byteOffset, b.byteLength), chunks = new Map();
  for (let o = 0; o < b.length;) {
    const n = s.getUint32(o + 17, true);
    chunks.set(b[o], { uuid: alsHex(b.subarray(o + 1, o + 17)), daten: b.slice(o + 21, o + 21 + n) });
    o += 21 + n;
  }
  return chunks;
}
function schreiben(chunks) {
  const stuecke = [];
  for (const [stelle, c] of chunks) {
    const kopf = new Uint8Array(21);
    kopf[0] = stelle;
    kopf.set(vonHex(c.uuid), 1);
    new DataView(kopf.buffer).setUint32(17, c.daten.length, true);
    stuecke.push(kopf, c.daten);
  }
  return verbinden(stuecke);
}

export class Saeulen {
  constructor(karte, jetzt = () => Date.now()) {
    this.sql = karte.sql;
    this.jetzt = jetzt;
    this.sql.exec("CREATE TABLE IF NOT EXISTS saeulen (name TEXT PRIMARY KEY, v INTEGER NOT NULL, bytes INTEGER NOT NULL, zeit INTEGER NOT NULL, daten BLOB NOT NULL) WITHOUT ROWID");
    // Die Staende stehen fuer sich: Die grossen Zeilen werden fuer die Uebersicht nie gelesen.
    this.sql.exec("CREATE TABLE IF NOT EXISTS saeulen_stand (id INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    this.regionen = new Map();    // "dim/rx_rz/art" -> Map Stelle -> { uuid, daten }
    this.neu = new Set();
    this.offenBytes = 0;          // neu gemeldet, noch nicht geschrieben
    this.tempo = new Map();
    this._s = null;
  }

  // { v: hoechster Stand, tag, zeilen, r: { "dim/rx_rz/art": [Stand, Bytes, Zeit] } }
  get s() {
    if (!this._s) {
      const z = this.sql.exec("SELECT daten FROM saeulen_stand WHERE id = 1").toArray()[0];
      this._s = z ? JSON.parse(z.daten) : { v: 0, tag: "", zeilen: 0 };
      this._s.r = {};
      for (const e of this.sql.exec("SELECT name, v, bytes, zeit FROM saeulen").toArray()) this._s.r[e.name] = [e.v, e.bytes, e.zeit];
    }
    return this._s;
  }

  region(name, anlegen) {
    let r = this.regionen.get(name);
    if (r) { this.regionen.delete(name); this.regionen.set(name, r); return r; }
    const zeile = this.s.r[name] && this.sql.exec("SELECT daten FROM saeulen WHERE name = ?", name).toArray()[0];
    if (!zeile && !anlegen) return null;
    r = zeile ? lesen(zeile.daten) : new Map();
    if (this.regionen.size >= GRENZEN.merken) for (const n of this.regionen.keys()) if (!this.neu.has(n)) { this.regionen.delete(n); break; }
    this.regionen.set(name, r);
    return r;
  }

  darf(uuid) {
    const jetzt = this.jetzt();
    let t = this.tempo.get(uuid);
    if (!t) this.tempo.set(uuid, (t = { zeit: jetzt, frei: GRENZEN.stoss }));
    t.frei = Math.min(GRENZEN.stoss, t.frei + ((jetzt - t.zeit) / 1000) * GRENZEN.jeSekunde);
    t.zeit = jetzt;
    if (t.frei < 1) return false;
    t.frei -= 1;
    return true;
  }

  // Ist heute noch etwas frei? Der Rest bleibt der flachen Karte.
  frei() {
    const tag = new Date(this.jetzt()).toISOString().slice(0, 10);
    if (this.s.tag !== tag) { this.s.tag = tag; this.s.zeilen = 0; }
    return this.s.zeilen + this.neu.size < GRENZEN.zeilenAmTag;
  }

  // false = kaputt, Verbindung zu. { spaeter: Sekunden } = zu schnell oder Tagesgrenze: nichts angenommen, spaeter noch einmal.
  // Nicht Erlaubtes faellt still weg.
  // ziel(d): Name der Dimension auf dem Server. erlaubt(art, d, cx, cz): darf der Chunk in dieser Art hinein?
  async nachricht(uuid, m, ziel, erlaubt) {
    const { d, c } = m || {};
    if (!DIMS.has(d) || !Array.isArray(c) || !c.length || c.length > GRENZEN.chunks) return false;
    for (const e of c) if (!Array.isArray(e) || e.length !== 4 || !ort(e[0]) || !ort(e[1]) || typeof e[2] !== "string" || typeof e[3] !== "string") return false;
    if (!this.darf(uuid)) return { spaeter: 10 };
    if (!this.frei()) return { spaeter: 3600 };
    const dim = ziel(d);
    for (const [cx, cz, ...arten] of c) {
      for (let art = 0; art < 2; art++) {
        if (!arten[art] || !erlaubt(ARTEN[art], d, cx, cz)) continue;
        let daten, roh;
        try {
          if (arten[art].length > GRENZEN.gepackt * 1.4) return false;
          daten = vonBase64(arten[art]);
          roh = await auspacken(daten, GRENZEN.entpackt);
        } catch { return false; }
        if (daten.length > GRENZEN.gepackt || !roh || !heil(roh)) return false;
        const name = `${dim}/${cx >> 3}_${cz >> 3}/${ARTEN[art]}`, r = this.region(name, true), stelle = (cz & 7) * 8 + (cx & 7), da = r.get(stelle);
        if (da && gleich(da.daten, daten)) continue;
        r.set(stelle, { uuid, daten });
        this.neu.add(name);
        this.offenBytes += daten.length;
      }
    }
    return true;
  }

  // In einer Transaktion. Zurueck: die neuen Staende { alle, aussen }, je { dim: { "rx_rz": [a, i] } }, oder null.
  // aussen nennt nur Gegenden, deren Aussenseite sich geaendert hat, und innen immer 0.
  speichern() {
    if (!this.neu.size) return null;
    const s = this.s, geaendert = new Set(this.neu);
    for (const name of this.neu) {
      const r = this.regionen.get(name);
      s.zeilen++;
      if (!r.size) {
        this.sql.exec("DELETE FROM saeulen WHERE name = ?", name);
        delete s.r[name];
        s.v++;
        continue;
      }
      const daten = schreiben(r);
      s.r[name] = [++s.v, daten.length, this.jetzt()];
      this.sql.exec("INSERT OR REPLACE INTO saeulen VALUES (?, ?, ?, ?, ?)", name, s.v, daten.length, s.r[name][2], daten.buffer);
    }
    this.neu.clear();
    this.offenBytes = 0;
    for (const name of this.platz()) geaendert.add(name);
    s.zeilen++;
    this.sql.exec("INSERT OR REPLACE INTO saeulen_stand VALUES (1, ?)", JSON.stringify({ v: s.v, tag: s.tag, zeilen: s.zeilen }));
    const alle = {}, aussen = {};
    for (const name of geaendert) {
      const [dim, ab, art] = name.split("/"), stand = this.stand(`${dim}/${ab}`);
      (alle[dim] ??= {})[ab] = stand;
      if (art === "a") (aussen[dim] ??= {})[ab] = [stand[0], 0];
    }
    return { alle, aussen };
  }

  stand(gegend) { return ARTEN.map((art) => this.s.r[`${gegend}/${art}`]?.[0] || 0); }

  // Ist der Speicher voll: das am laengsten nicht Gemeldete weg, innen vor aussen.
  platz() {
    const s = this.s, weg = [];
    let summe = Object.values(s.r).reduce((n, e) => n + e[1], 0);
    if (summe <= GRENZEN.bytes) return weg;
    for (const [name, [, bytes]] of Object.entries(s.r).sort((x, y) => (x[0].endsWith("a") - y[0].endsWith("a")) || x[1][2] - y[1][2])) {
      if (summe <= GRENZEN.bytes * 0.98) break;
      this.sql.exec("DELETE FROM saeulen WHERE name = ?", name);
      this.regionen.delete(name);
      delete s.r[name];
      s.zeilen++;
      summe -= bytes;
      weg.push(name);
    }
    return weg;
  }

  // sichtbar(dim, x1, z1, x2, z2): liegt etwas davon im Blick des Fragenden? Ohne mitglied steht der Stand innen immer auf 0.
  uebersicht(sichtbar, mitglied) {
    const r = {};
    for (const name of Object.keys(this.s.r)) {
      const [dim, ab, art] = name.split("/"), [rx, rz] = ab.split("_").map(Number);
      if ((art === "i" && !mitglied) || !sichtbar(dim, rx * 128, rz * 128, rx * 128 + 127, rz * 128 + 127)) continue;
      const [a, i] = this.stand(`${dim}/${ab}`);
      (r[dim] ??= {})[ab] = [a, mitglied ? i : 0];
    }
    return { r };
  }

  // sichtbar(art, dim, x, z): darf der Fragende den Chunk mit dieser Ecke in dieser Art sehen? null: nichts da.
  gegend(dim, rx, rz, sichtbar) {
    const stuecke = [];
    let da = false;
    ARTEN.forEach((art, nr) => {
      const r = this.region(`${dim}/${rx}_${rz}/${art}`, false);
      if (!r) return;
      for (const [stelle, c] of r) {
        if (!sichtbar(art, dim, rx * 128 + (stelle & 7) * 16, rz * 128 + (stelle >> 3) * 16)) continue;
        da = true;
        const kopf = new Uint8Array(6);
        kopf[0] = stelle;
        kopf[1] = nr;
        new DataView(kopf.buffer).setUint32(2, c.daten.length, true);
        stuecke.push(kopf, c.daten);
      }
    });
    return da ? verbinden(stuecke) : null;
  }

  // Zuruecknehmen (uuid) und Ausblenden (gebiet): Betroffene Chunks verschwinden sofort und ganz.
  loeschen({ uuid, gebiet }) {
    for (const name of new Set([...Object.keys(this.s.r), ...this.neu])) {
      const [dim, ab, art] = name.split("/"), [rx, rz] = ab.split("_").map(Number);
      if (gebiet) {
        if (dim !== gebiet.dim || (art === "a" && gebiet.oberflaeche === false)) continue;
        if (rx * 128 > gebiet.x2 || rx * 128 + 127 < gebiet.x1 || rz * 128 > gebiet.z2 || rz * 128 + 127 < gebiet.z1) continue;
      }
      const r = this.region(name, false);
      if (!r) continue;
      for (const [stelle, c] of r) {
        const x = rx * 128 + (stelle & 7) * 16, z = rz * 128 + (stelle >> 3) * 16;
        if (gebiet ? x > gebiet.x2 || x + 15 < gebiet.x1 || z > gebiet.z2 || z + 15 < gebiet.z1 : c.uuid !== uuid) continue;
        r.delete(stelle);
        this.neu.add(name);
      }
      if (this.neu.size > GRENZEN.merken / 2) this.speichern();   // nie alles auf einmal im Arbeitsspeicher
    }
    this.speichern();
  }

  leeren() {
    this.sql.exec("DELETE FROM saeulen");
    this.sql.exec("DELETE FROM saeulen_stand");
    this.regionen.clear();
    this.neu.clear();
    this._s = null;
  }
}
