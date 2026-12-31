// Zeitstrahl (EINBAU.<karte>.zeitstrahl): Stunde fuer Stunde zurueck, und es wird nur gespeichert, was sich geaendert hat.
//
//   gemeinschaft/<karte>/zeit/<e>/s/<dim>/<x>_<z>/<Stunde>   die in dieser Stunde GEAENDERTEN Spalten einer Kachel
//   gemeinschaft/<karte>/zeit/<e>/w/<dim>/<x>_<z>/<Stand>    Grundstand: Kopie einer Kachel, einmal je Woche
//
// Beide im Format der Kacheln (einbau.js), hintereinander gelegt ergeben sie den Stand: Grundstand der Woche, dann die Stunden.
// Ein Grundstand nennt alle Kacheln, kopiert aber nur die seit dem letzten geaenderten. Er bleibt, solange Platz ist.
// Wird der Speicher knapp, gehen zuerst die Stunden der aeltesten Woche (alle zusammen, sonst waeren spaetere Stunden falsch),
// erst danach die aeltesten Grundstaende. Die Liste der Kacheln, wer und wie gross steht nur in der SQLite.
import { gliederBauen, gliederLesen, Voll } from "./einbau.js";
import { verbinden } from "./bytes.js";
import { ablegen, kopie, PACKEN } from "./packung.js";

// kacheln: je Wecken; im selben Wecken baut auch der Einbau, und die Aufrufe zu R2 sind je Wecken begrenzt.
// pauseMs: nach einem Fehler.
export const ZEIT = { bytes: 1024 * 1024 * 1024, kacheln: 6, pauseMs: 60000 };
const STUNDE = 3600000, TAG = 86400000;
export const stempel = (ms) => new Date(ms).toISOString().replace(/[:.]/g, "-");
const zeitVon = (s) => Date.parse(s.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, "T$1:$2:$3.$4Z"));
const datum = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const woche = (ms) => Math.floor((ms / TAG + 3) / 7);   // Montag 00:00 UTC beginnt eine neue
const stundenEnde = (ms) => (Math.floor(ms / STUNDE) + 1) * STUNDE;

const gleich = (a, b) => a.grund === b.grund && a.w.every((v, i) => v === b.w[i]);

export class Zeitstrahl {
  constructor(einbau) {
    this.b = einbau;
    this.sql = einbau.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS zeit_neu (dim TEXT, name TEXT, bis INTEGER, zeit INTEGER NOT NULL, daten BLOB NOT NULL, wer TEXT NOT NULL, PRIMARY KEY (dim, name, bis)) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS zeit_stunde (dim TEXT, name TEXT, ms INTEGER, bytes INTEGER NOT NULL, wer TEXT NOT NULL, PRIMARY KEY (dim, name, ms)) WITHOUT ROWID");
    this.sql.exec("CREATE INDEX IF NOT EXISTS zeit_stunde_ms ON zeit_stunde (ms)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS zeit_kopie (dim TEXT, name TEXT, v INTEGER, bytes INTEGER NOT NULL, wer TEXT NOT NULL, PRIMARY KEY (dim, name, v)) WITHOUT ROWID");
    // fertig 0: der Grundstand entsteht gerade.
    this.sql.exec("CREATE TABLE IF NOT EXISTS zeit_woche (zeit INTEGER PRIMARY KEY, fertig INTEGER NOT NULL, dims TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS zeit_pause (id INTEGER PRIMARY KEY, bis INTEGER NOT NULL, fehler TEXT NOT NULL)");
    this._liste = null;
    this._bytes = null;
  }

  // Nach einem Fehler oder an einer Grenze eine Weile nichts tun. Der Grund bleibt lesbar (speicher()).
  pause(bis, fehler) { this.sql.exec("INSERT OR REPLACE INTO zeit_pause VALUES (1, ?, ?)", bis, String(fehler?.message || fehler).slice(0, 200)); }
  pauseBis() { return this.sql.exec("SELECT bis FROM zeit_pause WHERE id = 1").toArray()[0]?.bis || 0; }

  get deckel() { return this.b.art?.zeitstrahlBytes || ZEIT.bytes; }

  schluessel(art, dim, name, x) { return `gemeinschaft/${this.b.karte}/zeit/${this.b.k.m.e}/${art}/${dim}/${name}/${x}`; }

  belegt() {
    return (this._bytes ??= this.sql.exec("SELECT COALESCE((SELECT SUM(bytes) FROM zeit_stunde), 0) + COALESCE((SELECT SUM(bytes) FROM zeit_kopie), 0) AS n").one().n);
  }

  // Beim Einbauen: Nur die Spalten merken, die anders sind als im bisherigen Stand der Kachel (alt: deren Bytes).
  async merken(dim, name, bis, spalten, alt, wer, texturen, jetzt = Date.now()) {
    // Vor dem ersten Grundstand gibt es nichts, worauf eine Stunde aufbauen koennte.
    if (!this.sql.exec("SELECT 1 FROM zeit_woche LIMIT 1").toArray().length) return;
    const vorher = alt.length ? await gliederLesen(alt, wer, new Map()) : new Map();
    const anders = new Map([...spalten].filter(([i, s]) => !vorher.has(i) || !gleich(vorher.get(i), s)));
    if (!anders.size) return;
    const neu = await gliederBauen(anders, texturen);
    this.sql.exec("INSERT OR REPLACE INTO zeit_neu VALUES (?, ?, ?, ?, ?, ?)", dim, name, bis, jetzt, neu.bytes.slice().buffer, JSON.stringify(neu.wer));
  }

  laufende() { return this.sql.exec("SELECT zeit, dims FROM zeit_woche WHERE fertig = 0").toArray()[0]; }
  letzteWoche() { return this.sql.exec("SELECT zeit, fertig FROM zeit_woche WHERE fertig > 0 ORDER BY zeit DESC LIMIT 1").toArray()[0]; }

  // Ist ein neuer Grundstand dran? Nur, wenn sich seit dem letzten ueberhaupt etwas geaendert hat.
  wocheDran(jetzt) {
    const l = this.letzteWoche();
    if (!l) return this.sql.exec("SELECT 1 FROM kacheln WHERE v > 0 LIMIT 1").toArray().length > 0;
    return woche(jetzt) > woche(l.zeit) && (this.sql.exec("SELECT 1 FROM zeit_stunde WHERE ms > ? LIMIT 1", l.zeit).toArray().length > 0
      || this.sql.exec("SELECT 1 FROM zeit_neu LIMIT 1").toArray().length > 0);
  }

  // Wann es wieder etwas zu tun gibt (ms), 0: nichts.
  faellig(jetzt = Date.now()) {
    if (this.laufende() || this.wocheDran(jetzt)) return 1;
    const { n } = this.sql.exec("SELECT MIN(zeit) AS n FROM zeit_neu").one();
    return n ? stundenEnde(n) : 0;
  }

  async schritt(jetzt) {
    const g = this.b.grenzen, heute = new Date(jetzt).toISOString(), s = this.b.s;
    if (!g || (s.tag === heute.slice(0, 10) && s.heute > g.tag / 2) || (s.monat === heute.slice(0, 7) && s.schreiben > g.monat / 2)) throw new Voll("Schreibgrenze der Geschichte");
    const { n } = this.sql.exec("SELECT MIN(zeit) AS n FROM zeit_neu").one();
    if (n && stundenEnde(n) <= jetzt) return this.stunde(stundenEnde(n));
    if (this.laufende() || this.wocheDran(jetzt)) return this.wochenSchritt(jetzt);
  }

  // Die Aenderungen einer abgelaufenen Stunde: je Kachel eine Datei.
  async stunde(ende) {
    const e = this.b.k.m.e;
    const offen = this.sql.exec("SELECT DISTINCT dim, name FROM zeit_neu WHERE zeit < ? LIMIT ?", ende, ZEIT.kacheln).toArray();
    for (const { dim, name } of offen) {
      const zeilen = this.sql.exec("SELECT bis, daten, wer FROM zeit_neu WHERE dim = ? AND name = ? AND zeit < ? ORDER BY bis", dim, name, ende).toArray();
      let bytes = verbinden(zeilen.map((z) => new Uint8Array(z.daten)));
      let wer = zeilen.flatMap((z) => JSON.parse(z.wer));
      if (zeilen.length > 1) {                    // mehrmals geaendert: nur der letzte Stand jeder Spalte
        const texturen = new Map();
        ({ bytes, wer } = await gliederBauen(await gliederLesen(bytes, wer, texturen), texturen));
      }
      const klein = ablegen(bytes, this.b.env);
      await this.platz(klein.bytes.length);
      this.b.zaehlen(0);
      await this.b.r2.put(this.schluessel("s", dim, name, stempel(ende)), klein.bytes, klein.angaben);
      if (this.b.k.m.e !== e) return;
      this.b.k.ctx.storage.transactionSync(() => {
        this.sql.exec("INSERT OR REPLACE INTO zeit_stunde VALUES (?, ?, ?, ?, ?)", dim, name, ende, klein.bytes.length, JSON.stringify(wer));
        for (const z of zeilen) this.sql.exec("DELETE FROM zeit_neu WHERE dim = ? AND name = ? AND bis = ?", dim, name, z.bis);
      });
      this._bytes = null;
      this._liste = null;
    }
  }

  // Der Grundstand: in Schritten ueber mehrere Wecken, unveraenderte Kacheln werden nur genannt.
  async wochenSchritt(jetzt) {
    let lauf = this.laufende();
    if (!lauf) {
      lauf = { zeit: jetzt, dims: "{}" };
      this.sql.exec("INSERT INTO zeit_woche VALUES (?, 0, '{}')", jetzt);
    }
    const e = this.b.k.m.e, dims = JSON.parse(lauf.dims);
    let kopiert = 0, gepackt = 0, offen = false;
    for (const z of this.sql.exec("SELECT dim, name, v FROM kacheln WHERE v > 0 ORDER BY dim, name").toArray()) {
      if (dims[z.dim]?.[z.name] !== undefined) continue;
      const da = this.sql.exec("SELECT 1 FROM zeit_kopie WHERE dim = ? AND name = ? AND v = ?", z.dim, z.name, z.v).toArray().length;
      if (!da) {
        if (kopiert >= ZEIT.kacheln || gepackt >= PACKEN.jeAufruf) { offen = true; break; }
        kopiert++;
        const objekt = await this.b.r2.get(this.b.schluessel(e, z.dim, z.name, z.v));
        if (!objekt) { (dims[z.dim] ??= {})[z.name] = 0; continue; }   // eben ersetzt: die Stunden haben die Aenderung
        const inhalt = await kopie(objekt, this.b.env);
        gepackt += inhalt.roh;
        const zeile = this.sql.exec("SELECT wer FROM kacheln WHERE dim = ? AND name = ?", z.dim, z.name).toArray()[0];
        await this.platz(inhalt.bytes.length);
        this.b.zaehlen(0);
        await this.b.r2.put(this.schluessel("w", z.dim, z.name, z.v), inhalt.bytes, inhalt.angaben);
        if (this.b.k.m.e !== e) return;
        this.sql.exec("INSERT OR REPLACE INTO zeit_kopie VALUES (?, ?, ?, ?, ?)", z.dim, z.name, z.v, inhalt.bytes.length, zeile?.wer || "[]");
        this._bytes = null;
      }
      (dims[z.dim] ??= {})[z.name] = z.v;
    }
    this.sql.exec("UPDATE zeit_woche SET dims = ?, fertig = ? WHERE zeit = ?", JSON.stringify(dims), offen ? 0 : jetzt, lauf.zeit);
    this._liste = null;
  }

  // Sorgt dafuer, dass noch so viele Bytes unter den Deckel passen.
  async platz(bytes) {
    while (this.belegt() + bytes > this.deckel) {
      const wochen = this.sql.exec("SELECT zeit, fertig, dims FROM zeit_woche ORDER BY zeit").toArray();
      const aelteste = this.sql.exec("SELECT MIN(ms) AS n FROM zeit_stunde").one().n;
      // Die Stunden der aeltesten Woche, die schon abgeschlossen ist (es gibt einen neueren Grundstand).
      const grenze = wochen.find((w) => w.fertig && w.zeit > aelteste)?.zeit;
      const weg = [], gesichert = (ms) => this.b.k.sicherung?.bis(ms) !== false;
      if (aelteste && grenze) {
        if (!gesichert(grenze)) throw new Voll("Zeitstrahl voll, Sicherung fehlt");
        for (const z of this.sql.exec("SELECT dim, name, ms FROM zeit_stunde WHERE ms <= ?", grenze).toArray()) weg.push(this.schluessel("s", z.dim, z.name, stempel(z.ms)));
        await this.loeschen(weg);
        this.sql.exec("DELETE FROM zeit_stunde WHERE ms <= ?", grenze);
      } else {
        // Keine alten Stunden mehr: der aelteste Grundstand, der neueste fertige bleibt immer.
        const fertige = wochen.filter((w) => w.fertig);
        if (fertige.length < 2) throw new Voll("Zeitstrahl voll");
        const [alt, ...rest] = fertige, gebraucht = new Set();
        if (!gesichert(alt.zeit)) throw new Voll("Zeitstrahl voll, Sicherung fehlt");
        for (const w of [...rest, ...wochen.filter((w) => !w.fertig)]) for (const [dim, d] of Object.entries(JSON.parse(w.dims))) for (const [name, v] of Object.entries(d)) gebraucht.add(`${dim}/${name}/${v}`);
        const frei = this.sql.exec("SELECT dim, name, v FROM zeit_kopie").toArray().filter((z) => !gebraucht.has(`${z.dim}/${z.name}/${z.v}`));
        await this.loeschen(frei.map((z) => this.schluessel("w", z.dim, z.name, z.v)));
        for (const z of frei) this.sql.exec("DELETE FROM zeit_kopie WHERE dim = ? AND name = ? AND v = ?", z.dim, z.name, z.v);
        this.sql.exec("DELETE FROM zeit_woche WHERE zeit = ?", alt.zeit);
      }
      this._bytes = null;
      this._liste = null;
    }
  }

  async loeschen(namen) {
    for (let i = 0; i < namen.length; i += 1000) await this.b.r2.delete(namen.slice(i, i + 1000));   // kostet bei R2 nichts
  }

  // Die waehlbaren Staende: jeder Grundstand und danach jede Stunde, in der sich etwas geaendert hat.
  liste() {
    if (this._liste) return this._liste;
    const wochen = this.sql.exec("SELECT zeit, fertig FROM zeit_woche WHERE fertig > 0 ORDER BY zeit").toArray();
    const stunden = wochen.length ? this.sql.exec("SELECT DISTINCT ms FROM zeit_stunde WHERE ms > ? ORDER BY ms", wochen[0].fertig).toArray().map((z) => z.ms) : [];
    // Stunden, die noch nicht ganz geschrieben sind, fehlen.
    const { n } = this.sql.exec("SELECT MIN(zeit) AS n FROM zeit_neu").one();
    const alle = [...new Set([...wochen.map((w) => w.fertig), ...stunden.filter((ms) => !n || ms < stundenEnde(n))])].sort((a, b) => a - b);
    return (this._liste = alle.map((ms) => ({ stempel: stempel(ms), datum: datum(ms) })));
  }

  speicher() {
    const pause = this.sql.exec("SELECT bis, fehler FROM zeit_pause WHERE id = 1").toArray()[0];
    return {
      // Warum es gerade nicht weitergeht: pauseBis (ms) nach einer Grenze oder einem Fehler, dazu die Schreibaufrufe von heute.
      ...(pause && pause.bis > Date.now() ? { pauseBis: pause.bis } : {}), ...(pause ? { fehler: pause.fehler } : {}), aufrufeHeute: this.b.s.heute,
      bytes: this.belegt(), deckel: this.deckel,
      stunden: this.sql.exec("SELECT COUNT(DISTINCT ms) AS n FROM zeit_stunde").one().n,
      wochen: this.sql.exec("SELECT COUNT(*) AS n FROM zeit_woche WHERE fertig > 0").one().n,
    };
  }

  // Woraus der Stand zu dieser Zeit besteht: je Kachel [Stand im Grundstand oder 0, Stunde, Stunde, ...].
  stand(name) {
    const t = zeitVon(name);
    const w = Number.isFinite(t) && this.sql.exec("SELECT zeit, dims FROM zeit_woche WHERE fertig > 0 AND fertig <= ? ORDER BY zeit DESC LIMIT 1", t).toArray()[0];
    if (!w) return null;
    const dims = {};
    for (const [dim, d] of Object.entries(JSON.parse(w.dims))) for (const [kachel, v] of Object.entries(d)) if (v) (dims[dim] ??= {})[kachel] = [v];
    for (const z of this.sql.exec("SELECT dim, name, ms FROM zeit_stunde WHERE ms > ? AND ms <= ? ORDER BY ms", w.zeit, t).toArray()) {
      ((dims[z.dim] ??= {})[z.name] ??= [0]).push(stempel(z.ms));
    }
    return { stempel: name, datum: datum(t), e: this.b.k.m.e, dims };
  }

  // Fuer die Verwaltung: wo etwas steht, als { dim, name, wer }.
  eintraege() {
    return this.sql.exec("SELECT dim, name, wer FROM zeit_stunde UNION ALL SELECT dim, name, wer FROM zeit_kopie UNION ALL SELECT dim, name, wer FROM zeit_neu").toArray();
  }

  // Was die Verwaltung aus einer Kachel nimmt, darf in keinem alten Stand bleiben: Diese Kachel geht ganz aus dem Zeitstrahl.
  async ohne(dim, name) {
    const weg = [
      ...this.sql.exec("SELECT ms FROM zeit_stunde WHERE dim = ? AND name = ?", dim, name).toArray().map((z) => this.schluessel("s", dim, name, stempel(z.ms))),
      ...this.sql.exec("SELECT v FROM zeit_kopie WHERE dim = ? AND name = ?", dim, name).toArray().map((z) => this.schluessel("w", dim, name, z.v)),
    ];
    await this.loeschen(weg);
    this.b.k.ctx.storage.transactionSync(() => {
      for (const t of ["zeit_neu", "zeit_stunde", "zeit_kopie"]) this.sql.exec(`DELETE FROM ${t} WHERE dim = ? AND name = ?`, dim, name);
      for (const w of this.sql.exec("SELECT zeit, dims FROM zeit_woche").toArray()) {
        const dims = JSON.parse(w.dims);
        if (dims[dim]?.[name] === undefined) continue;
        delete dims[dim][name];
        this.sql.exec("UPDATE zeit_woche SET dims = ? WHERE zeit = ?", JSON.stringify(dims), w.zeit);
      }
    });
    this._bytes = null;
    this._liste = null;
  }

  // Karte geleert: alles weg (vor dem Wechsel der Kennung aufrufen).
  async leeren() {
    await this.loeschen([
      ...this.sql.exec("SELECT dim, name, ms FROM zeit_stunde").toArray().map((z) => this.schluessel("s", z.dim, z.name, stempel(z.ms))),
      ...this.sql.exec("SELECT dim, name, v FROM zeit_kopie").toArray().map((z) => this.schluessel("w", z.dim, z.name, z.v)),
    ]);
    for (const t of ["zeit_neu", "zeit_stunde", "zeit_kopie", "zeit_woche"]) this.sql.exec(`DELETE FROM ${t}`);
    this._bytes = null;
    this._liste = null;
  }
}
