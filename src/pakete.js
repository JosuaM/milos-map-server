// Viele Eintraege in wenigen Zeilen. Cloudflare zaehlt im Gratis-Tarif jede geschriebene Zeile (100.000 am Tag), nicht ihre
// Groesse (bis 2 MB). Eine Zeile je Gegend kostete deshalb umso mehr, je mehr Spieler verteilt unterwegs sind. Hier kommt
// alles, was in einem Zug geschrieben wird, in eine gemeinsame Zeile (ein "Paket"): Die Zahl der Zeilen haengt dann fast nur
// noch daran, wie oft geschrieben wird, nicht daran, wie viele spielen.
//
// Eine Zeile: id, kopf = [[Schluessel, Laenge, Merkmal], ...] (Laenge -1: entfernt), daten = die Eintraege hintereinander.
// Spaeteres gilt vor Frueherem. Ist ein Paket zur Haelfte ueberholt oder gibt es viele kleine, wird neu gepackt.
export const PAKET = {
  bytes: 1536 * 1024,      // so gross wird eine Zeile hoechstens (Cloudflare erlaubt 2 MB)
  eintraege: 4000,         // und so viele Eintraege hat sie hoechstens (der Kopf zaehlt mit)
  klein: 256 * 1024,       // darunter gilt ein Paket als klein ...
  kleine: 16,              // ... und mehr als so viele werden zusammengelegt
};

export class Pakete {
  constructor(sql) {
    this.sql = sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS pakete (id INTEGER PRIMARY KEY, kopf TEXT NOT NULL, daten BLOB NOT NULL)");
    this.wartend = new Map();   // Schluessel -> { daten: Uint8Array | null (entfernt), merkmal }
    this._i = null;
  }

  // Das Verzeichnis, einmal je Wecken aus den Koepfen gelesen.
  get i() {
    if (!this._i) {
      this._i = { da: new Map(), weg: new Map(), pakete: new Map(), naechste: 1 };
      for (const z of this.sql.exec("SELECT id, kopf FROM pakete ORDER BY id").toArray()) this.eintragen(z.id, JSON.parse(z.kopf));
    }
    return this._i;
  }

  eintragen(id, kopf) {
    const i = this._i, paket = { gesamt: 0, lebend: 0 };
    i.pakete.set(id, paket);
    i.naechste = Math.max(i.naechste, id + 1);
    let ab = 0;
    for (const [schluessel, n, merkmal] of kopf) {
      this.austragen(schluessel);
      if (n < 0) { i.weg.set(schluessel, id); continue; }
      i.da.set(schluessel, { id, ab, n, merkmal });
      paket.gesamt += n;
      paket.lebend += n;
      ab += n;
    }
  }

  austragen(schluessel) {
    const e = this._i.da.get(schluessel);
    if (e) this._i.pakete.get(e.id).lebend -= e.n;
    this._i.da.delete(schluessel);
    this._i.weg.delete(schluessel);
  }

  // undefined: hier unbekannt (vielleicht noch in der alten Tabelle), null: entfernt, sonst die Bytes (eine eigene Kopie).
  holen(schluessel) {
    const w = this.wartend.get(schluessel);
    if (w) return w.daten && w.daten.slice();
    const e = this.i.da.get(schluessel);
    if (!e) return this.i.weg.has(schluessel) ? null : undefined;
    const z = this.sql.exec("SELECT substr(daten, ?, ?) AS d FROM pakete WHERE id = ?", e.ab + 1, e.n, e.id).one();
    return new Uint8Array(z.d).slice();
  }

  merkmal(schluessel) {
    return (this.wartend.get(schluessel) || this.i.da.get(schluessel))?.merkmal;
  }

  // Alles, was mit "praefix" beginnt: Name ohne Praefix -> { merkmal }, oder null fuer Entferntes.
  eintraege(praefix) {
    const aus = new Map(), dazu = (s, wert) => { if (s.startsWith(praefix)) aus.set(s.slice(praefix.length), wert); };
    for (const [s, e] of this.i.da) dazu(s, { merkmal: e.merkmal });
    for (const s of this.i.weg.keys()) dazu(s, null);
    for (const [s, w] of this.wartend) dazu(s, w.daten && { merkmal: w.merkmal });
    return aus;
  }

  merken(schluessel, daten, merkmal = 0) {
    this.wartend.set(schluessel, { daten: daten && new Uint8Array(daten.buffer, daten.byteOffset, daten.byteLength).slice(), merkmal });
  }

  entfernen(schluessel) {
    this.wartend.set(schluessel, { daten: null, merkmal: 0 });
  }

  festschreiben() {
    if (!this.wartend.size) return;
    this.i;
    try {
      this.packen([...this.wartend]);
      this.wartend.clear();
      this.aufraeumen();
    } catch (e) {
      this._i = null;       // die Transaktion nimmt alles zurueck: neu lesen
      throw e;
    }
  }

  packen(liste) {
    for (let von = 0; von < liste.length;) {
      const kopf = [], stuecke = [];
      let n = 0;
      while (von < liste.length && kopf.length < PAKET.eintraege) {
        const [schluessel, w] = liste[von], laenge = w.daten ? w.daten.length : -1;
        if (kopf.length && n + Math.max(0, laenge) > PAKET.bytes) break;
        kopf.push([schluessel, laenge, w.merkmal]);
        if (w.daten) { stuecke.push(w.daten); n += laenge; }
        von++;
      }
      const daten = new Uint8Array(n);
      stuecke.reduce((ab, s) => { daten.set(s, ab); return ab + s.length; }, 0);
      const id = this.i.naechste;
      this.sql.exec("INSERT INTO pakete (id, kopf, daten) VALUES (?, ?, ?)", id, JSON.stringify(kopf), daten.buffer);
      this.eintragen(id, kopf);
    }
  }

  aufraeumen() {
    const i = this.i, weg = new Set(), klein = [];
    for (const [id, p] of i.pakete) {
      if (p.gesamt && p.lebend * 2 < p.gesamt) weg.add(id);
      else if (p.gesamt < PAKET.klein) klein.push(id);
    }
    if (klein.length > PAKET.kleine) for (const id of klein) weg.add(id);
    if (!weg.size) return;
    const bleibt = Math.min(Infinity, ...[...i.pakete.keys()].filter((id) => !weg.has(id)));
    const neu = [];
    for (const id of [...weg].sort((a, b) => a - b)) {
      const z = this.sql.exec("SELECT kopf, daten FROM pakete WHERE id = ?", id).one();
      const daten = new Uint8Array(z.daten);
      let ab = 0;
      for (const [schluessel, n, merkmal] of JSON.parse(z.kopf)) {
        if (n < 0) {
          // Entferntes muss vermerkt bleiben, solange ein aelteres Paket den alten Eintrag noch enthalten kann.
          if (i.weg.get(schluessel) === id && bleibt < id) neu.push([schluessel, { daten: null, merkmal: 0 }]);
          if (i.weg.get(schluessel) === id) i.weg.delete(schluessel);
          continue;
        }
        const e = i.da.get(schluessel);
        if (e && e.id === id && e.ab === ab) {
          neu.push([schluessel, { daten: daten.slice(ab, ab + n), merkmal }]);
          i.da.delete(schluessel);
        }
        ab += n;
      }
      this.sql.exec("DELETE FROM pakete WHERE id = ?", id);
      i.pakete.delete(id);
    }
    this.packen(neu);
  }
}
