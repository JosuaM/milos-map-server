// Wie alt ist der Stand je Chunk? Je Chunk (16 x 16 Bloecke) die Stunde, in der ihn zuletzt jemand mit der Mod gesehen hat: beim
// Abgleich (passt noch, oder ganz neu geschickt) und bei jeder angenommenen Aenderung. Zeigt nur die Verwaltungsseite ("alter").
// Wer es war, steht hier nicht.
//
// Gespeichert wird eine Zeile je 32 x 32 Chunks (1024 x u16 Stunden seit STUNDE0, 0 = nie). Geschrieben wird nur, was sich geaendert
// hat, und hoechstens einmal je GRENZEN.buendelMs (2 Minuten): Jede Zeile zaehlt gegen die Schreibgrenze des Gratis-Tarifs.
export const STUNDE0 = Date.UTC(2026, 0, 1) / 3600000;
// Sind alle Zeilen belegt, weicht der Anteil "weicht": die Gegenden, in denen am laengsten niemand war.
export const GRENZEN = { regionen: 12000, weicht: 0.05, buendelMs: 120000 };
// Zwei Werte sind keine Stunden: 1 = aus einem Import alter Daten (Xaero) und seither von niemandem gesehen; 2 = vom Team
// entfernt, kein Import bringt es zurueck (gesehen wird es wie jeder andere Chunk wieder).
export const ALT = 1, ENTFERNT = 2;

export class Alter {
  constructor(karte) {
    this.sql = karte.sql;
    this.pakete = karte.pakete;
    this.sql.exec("CREATE TABLE IF NOT EXISTS chunkalter (name TEXT PRIMARY KEY, daten BLOB NOT NULL) WITHOUT ROWID");
    this.regionen = new Map();  // "dim/rx_rz" -> Uint16Array(1024)
    this.neu = new Set();       // Namen, die noch nicht geschrieben sind
    this.leer = new Set();      // Gegenden, die noch niemand gesehen hat: nicht bei jeder Spalte neu in der Datenbank suchen
    this.seit = 0;              // seit wann der aelteste davon wartet
    this.anzahl = null;
  }

  // anlegen: false zum Nachsehen, dann null fuer eine Gegend, die noch niemand gesehen hat.
  region(name, anlegen = true) {
    let daten = this.regionen.get(name);
    if (daten) return daten;
    if (!anlegen && this.leer.has(name)) return null;
    const da = this.laden(name);
    if (da) daten = da;
    else if (!anlegen) {
      if (this.leer.size > 4096) this.leer.clear();
      this.leer.add(name);
      return null;
    } else {
      this.anzahl ??= this.namen().size;
      if (this.anzahl >= GRENZEN.regionen) this.platzMachen();
      if (this.anzahl >= GRENZEN.regionen) return null;
      this.anzahl++;
      daten = new Uint16Array(1024);
      this.leer.delete(name);
    }
    if (this.regionen.size > 512) for (const n of this.regionen.keys()) if (!this.neu.has(n)) this.regionen.delete(n);
    this.regionen.set(name, daten);
    return daten;
  }

  // Die gespeicherte Zeile einer Gegend (aus den Paketen, sonst aus der Tabelle von frueher) oder null.
  laden(name) {
    let da = this.pakete.holen("a:" + name);
    if (da === undefined) {
      const zeile = this.sql.exec("SELECT daten FROM chunkalter WHERE name = ?", name).toArray()[0];
      da = zeile ? new Uint8Array(zeile.daten) : null;
    }
    return da && new Uint16Array(da.slice().buffer);
  }

  namen() {
    const aus = new Set(this.sql.exec("SELECT name FROM chunkalter").toArray().map((z) => z.name));
    for (const [name, e] of this.pakete.eintraege("a:")) if (e) aus.add(name); else aus.delete(name);
    return aus;
  }

  // Je Gegend die juengste Stunde, in der jemand dort war: Name -> Stunde.
  juengste() {
    const aus = new Map(), max = (d) => { let m = 0; for (let i = 0; i < d.length; i++) if (d[i] > m) m = d[i]; return m; };
    for (const z of this.sql.exec("SELECT name, daten FROM chunkalter")) aus.set(z.name, max(new Uint16Array(z.daten)));
    for (const [name, e] of this.pakete.eintraege("a:")) if (e) aus.set(name, e.merkmal); else aus.delete(name);
    for (const [name, daten] of this.regionen) aus.set(name, max(daten));
    return aus;
  }

  platzMachen() {
    const alle = [...this.juengste()].filter(([name]) => !this.neu.has(name)).sort((a, b) => a[1] - b[1]);
    for (const [name] of alle.slice(0, Math.ceil(GRENZEN.regionen * GRENZEN.weicht))) {
      this.sql.exec("DELETE FROM chunkalter WHERE name = ?", name);
      this.pakete.entfernen("a:" + name);
      this.regionen.delete(name);
      this.anzahl--;
    }
    this.pakete.festschreiben();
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
    // Gefragt wird je Spalte eines Imports: Die Gegend muss im Arbeitsspeicher bleiben, sonst liest jede Spalte eine Zeile.
    const daten = this.region(`${dim}/${cx >> 5}_${cz >> 5}`, false);
    if (!daten) {
      this.anzahl ??= this.namen().size;
      return this.anzahl >= GRENZEN.regionen * (1 - 2 * GRENZEN.weicht);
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
    daten[i] = ALT;
    if (!this.neu.size) this.seit = jetzt;
    this.neu.add(name);
  }

  wert(dim, cx, cz) {
    const daten = this.region(`${dim}/${cx >> 5}_${cz >> 5}`, false);
    return daten ? daten[(cz & 31) * 32 + (cx & 31)] : 0;
  }

  // Jeden gemerkten Chunk im Rechteck (Chunk-Koordinaten, Ecken eingeschlossen). neu(cx, cz, wert) darf einen anderen Wert
  // zurueckgeben (danach speichern()). Liest die Namen aller Gegenden: nur fuer die Verwaltung.
  je(dim, cx1, cz1, cx2, cz2, neu, jetzt = Date.now()) {
    const namen = this.namen();
    for (const name of this.neu) namen.add(name);
    for (const name of namen) {
      if (!name.startsWith(dim + "/")) continue;
      const [rx, rz] = name.slice(dim.length + 1).split("_").map(Number);
      if (rx * 32 > cx2 || rx * 32 + 31 < cx1 || rz * 32 > cz2 || rz * 32 + 31 < cz1) continue;
      const daten = this.region(name, false);
      if (!daten) continue;
      for (let i = 0; i < 1024; i++) {
        const cx = rx * 32 + (i & 31), cz = rz * 32 + (i >> 5);
        if (!daten[i] || cx < cx1 || cx > cx2 || cz < cz1 || cz > cz2) continue;
        const wert = neu(cx, cz, daten[i]);
        if (wert === undefined || wert === daten[i]) continue;
        daten[i] = wert;
        if (!this.neu.size) this.seit = jetzt;
        this.neu.add(name);
        this.regionen.set(name, daten);
      }
    }
  }

  faellig(jetzt = Date.now()) {
    return this.neu.size > 0 && jetzt - this.seit >= GRENZEN.buendelMs;
  }

  // In einer Transaktion.
  speichern() {
    for (const name of this.neu) {
      const daten = this.regionen.get(name);
      this.pakete.merken("a:" + name, daten, daten.reduce((a, b) => (b > a ? b : a), 0));
    }
    this.neu.clear();
    this.pakete.festschreiben();
  }

  // Alle Zeilen einer Dimension: { "rx_rz": base64 der 2048 Bytes }.
  lesen(dim) {
    const aus = {}, ab = dim.length + 1;
    const base64 = (daten) => btoa(String.fromCharCode(...new Uint8Array(daten)));
    for (const z of this.sql.exec("SELECT name, daten FROM chunkalter WHERE name >= ? AND name < ?", dim + "/", dim + "0")) aus[z.name.slice(ab)] = base64(z.daten);
    for (const [name, e] of this.pakete.eintraege("a:" + dim + "/")) if (e) aus[name] = base64(this.laden(dim + "/" + name).buffer); else delete aus[name];
    for (const [name, daten] of this.regionen) if (name.startsWith(dim + "/")) aus[name.slice(ab)] = base64(daten.buffer);
    return aus;
  }

  leeren() {
    for (const name of this.namen()) this.pakete.entfernen("a:" + name);
    this.sql.exec("DELETE FROM chunkalter");
    this.pakete.festschreiben();
    this.regionen.clear();
    this.leer.clear();
    this.neu.clear();
    this.anzahl = 0;
  }
}
