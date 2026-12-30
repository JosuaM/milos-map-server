// Wie alt ist der Stand je Chunk? Je Chunk (16 x 16 Bloecke) die Stunde, in der ihn zuletzt jemand mit der Mod gesehen hat: beim
// Abgleich (passt noch, oder ganz neu geschickt) und bei jeder angenommenen Aenderung. Zeigt nur die Verwaltungsseite ("alter").
// Wer es war, steht hier nicht.
//
// Gespeichert wird eine Zeile je 32 x 32 Chunks (1024 x u16 Stunden seit STUNDE0, 0 = nie). Geschrieben wird nur, was sich geaendert
// hat, und hoechstens einmal je GRENZEN.buendelMs (2 Minuten): Jede Zeile zaehlt gegen die Schreibgrenze des Gratis-Tarifs.
export const STUNDE0 = Date.UTC(2026, 0, 1) / 3600000;
// Sind alle Zeilen belegt, weicht der Anteil "weicht": die Gegenden, in denen am laengsten niemand war.
export const GRENZEN = { regionen: 12000, weicht: 0.05, buendelMs: 120000 };

export class Alter {
  constructor(karte) {
    this.sql = karte.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS chunkalter (name TEXT PRIMARY KEY, daten BLOB NOT NULL) WITHOUT ROWID");
    this.regionen = new Map();  // "dim/rx_rz" -> Uint16Array(1024)
    this.neu = new Set();       // Namen, die noch nicht geschrieben sind
    this.seit = 0;              // seit wann der aelteste davon wartet
    this.anzahl = null;
  }

  // anlegen: false zum Nachsehen, dann null fuer eine Gegend, die noch niemand gesehen hat.
  region(name, anlegen = true) {
    let daten = this.regionen.get(name);
    if (daten) return daten;
    const zeile = this.sql.exec("SELECT daten FROM chunkalter WHERE name = ?", name).toArray()[0];
    if (zeile) daten = new Uint16Array(zeile.daten);
    else if (!anlegen) return null;
    else {
      this.anzahl ??= this.sql.exec("SELECT COUNT(*) AS n FROM chunkalter").one().n;
      if (this.anzahl >= GRENZEN.regionen) this.platzMachen();
      if (this.anzahl >= GRENZEN.regionen) return null;
      this.anzahl++;
      daten = new Uint16Array(1024);
    }
    if (this.regionen.size > 512) for (const n of this.regionen.keys()) if (!this.neu.has(n)) this.regionen.delete(n);
    this.regionen.set(name, daten);
    return daten;
  }

  // Je Gegend die juengste Stunde, in der jemand dort war: Name -> Stunde.
  juengste() {
    const aus = new Map(), max = (d) => { let m = 0; for (let i = 0; i < d.length; i++) if (d[i] > m) m = d[i]; return m; };
    for (const z of this.sql.exec("SELECT name, daten FROM chunkalter")) aus.set(z.name, max(new Uint16Array(z.daten)));
    for (const [name, daten] of this.regionen) aus.set(name, max(daten));
    return aus;
  }

  platzMachen() {
    const alle = [...this.juengste()].filter(([name]) => !this.neu.has(name)).sort((a, b) => a[1] - b[1]);
    for (const [name] of alle.slice(0, Math.ceil(GRENZEN.regionen * GRENZEN.weicht))) {
      this.sql.exec("DELETE FROM chunkalter WHERE name = ?", name);
      this.regionen.delete(name);
      this.anzahl--;
    }
  }

  setzen(dim, cx, cz, jetzt) {
    const name = `${dim}/${cx >> 5}_${cz >> 5}`, daten = this.region(name);
    if (!daten) return;
    const i = (cz & 31) * 32 + (cx & 31), stunde = Math.floor(jetzt / 3600000) - STUNDE0;
    if (daten[i] === stunde) return;
    daten[i] = stunde;
    if (!this.neu.size) this.seit = jetzt;
    this.neu.add(name);
  }

  // War dieser Chunk schon einmal gemeinsam zu sehen? Ist das Gedaechtnis fast voll, wurde vielleicht schon etwas vergessen: Dann gilt
  // er als gesehen, und es wird nichts Altes importiert. (platzMachen gibt weniger frei, als hier Abstand ist.)
  gesehen(dim, cx, cz) {
    const name = `${dim}/${cx >> 5}_${cz >> 5}`;
    let daten = this.regionen.get(name);
    if (!daten) {
      const zeile = this.sql.exec("SELECT daten FROM chunkalter WHERE name = ?", name).toArray()[0];
      if (zeile) daten = new Uint16Array(zeile.daten);
      else {
        this.anzahl ??= this.sql.exec("SELECT COUNT(*) AS n FROM chunkalter").one().n;
        return this.anzahl >= GRENZEN.regionen * (1 - 2 * GRENZEN.weicht);
      }
    }
    return daten[(cz & 31) * 32 + (cx & 31)] !== 0;
  }

  // Hat jemand diesen Chunk in einer spaeteren Stunde gesehen als zu diesem Zeitpunkt?
  neuerAls(dim, cx, cz, zeit) {
    const daten = this.region(`${dim}/${cx >> 5}_${cz >> 5}`, false);
    return !!daten && daten[(cz & 31) * 32 + (cx & 31)] > Math.floor(zeit / 3600000) - STUNDE0;
  }

  // Die juengste Stunde, in der jemand in dieser Kachel (16 x 16 Chunks) war; 0 = nie.
  zuletzt(dim, tx, tz) {
    const daten = this.region(`${dim}/${tx >> 1}_${tz >> 1}`, false);
    if (!daten) return 0;
    let max = 0;
    for (let cz = (tz & 1) * 16, ende = cz + 16; cz < ende; cz++) for (let cx = (tx & 1) * 16; cx < (tx & 1) * 16 + 16; cx++) max = Math.max(max, daten[cz * 32 + cx]);
    return max;
  }

  // Ein Import alter Daten: ab jetzt gilt der Chunk als gesehen, aber als der aelteste denkbare Stand.
  merkenAlt(dim, cx, cz, jetzt) {
    const name = `${dim}/${cx >> 5}_${cz >> 5}`, daten = this.region(name);
    const i = (cz & 31) * 32 + (cx & 31);
    if (!daten || daten[i]) return;
    daten[i] = 1;
    if (!this.neu.size) this.seit = jetzt;
    this.neu.add(name);
  }

  faellig(jetzt = Date.now()) {
    return this.neu.size > 0 && jetzt - this.seit >= GRENZEN.buendelMs;
  }

  // In einer Transaktion.
  speichern() {
    for (const name of this.neu) this.sql.exec("INSERT OR REPLACE INTO chunkalter VALUES (?, ?)", name, this.regionen.get(name).buffer);
    this.neu.clear();
  }

  // Alle Zeilen einer Dimension: { "rx_rz": base64 der 2048 Bytes }.
  lesen(dim) {
    const aus = {}, ab = dim.length + 1;
    const base64 = (daten) => btoa(String.fromCharCode(...new Uint8Array(daten)));
    for (const z of this.sql.exec("SELECT name, daten FROM chunkalter WHERE name >= ? AND name < ?", dim + "/", dim + "0")) aus[z.name.slice(ab)] = base64(z.daten);
    for (const [name, daten] of this.regionen) if (name.startsWith(dim + "/")) aus[name.slice(ab)] = base64(daten.buffer);
    return aus;
  }

  leeren() {
    this.sql.exec("DELETE FROM chunkalter");
    this.regionen.clear();
    this.neu.clear();
    this.anzahl = 0;
  }
}
