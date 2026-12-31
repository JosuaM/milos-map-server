// Fertige Kopien der oeffentlichen Karte in R2: Ist die Datenbank des Durable Objects nicht erreichbar (Tagesgrenze, Stoerung),
// liefert die Weiche (weiche.js) daraus, die Karte bleibt raeumlich. Live laeuft wie immer ueber die Leitung.
//
//   gemeinschaft/<karte>/kopie/stand.json          Begruessung der Leitung (Kachelstaende), fuer GET /<karte>/stand
//   gemeinschaft/<karte>/kopie/saeulen.json        welche 3D-Gegenden es gibt
//   gemeinschaft/<karte>/kopie/s/<dim>/<rx>_<rz>   eine 3D-Gegend, genau wie GET /<karte>/saeulen/<dim>/<rx>_<rz> ohne Ausweis
//   gemeinschaft/<karte>/kopie/geschichte.json     die waehlbaren Zeitpunkte
//   gemeinschaft/<karte>/kopie/zeit/<t>.json       woraus ein Zeitpunkt besteht; wird nie wieder aus der Datenbank geholt
//
// Nur was jeder sehen darf, nur bei Karten ohne Anmeldepflicht. Aendert der Betreiber etwas (Zuruecknehmen, Ausblenden, Gebiete),
// gehen alle Kopien weg und entstehen neu. Kosten: nie. Jeder Schreibaufruf zaehlt ins Budget der Karte (einbau.js).
import { nurAngemeldet } from "./zusehen.js";
import { pausiert } from "./hoehlen.js";

// alleMs: fruehestens so oft. jeWecken: Aufrufe zu R2 sind je Wecken begrenzt. amTag/bytes: eigener Deckel unter dem der Karte.
export const KOPIE = { alleMs: 600000, jeWecken: 8, amTag: 1000, bytes: 100 * 1024 * 1024 };

export const kopieSchluessel = (karte, pfad) => `gemeinschaft/${karte}/kopie/${pfad}`;

export class Kopie {
  constructor(karte, jetzt = () => Date.now()) {
    this.k = karte;
    this.jetzt = jetzt;
    this.sql = karte.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS kopie (id INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    this._s = null;
  }

  // was: Stand beim letzten vollstaendigen Durchgang. recht: was sichtbar ist. r: Gegend -> [Stand, Bytes]. z: kopierte Zeitpunkte.
  get s() {
    return (this._s ??= JSON.parse(this.sql.exec("SELECT daten FROM kopie WHERE id = 1").toArray()[0]?.daten
      || '{"was":"","recht":"","zeit":0,"r":{},"z":{},"tag":"","heute":0}'));
  }

  get karte() {
    const b = this.k.einbau;
    return b.art && !nurAngemeldet(this.k.env, b.karte) ? b.karte : null;
  }

  recht(karte) {
    return JSON.stringify([this.k.m.e, this.k.verw.v.r, this.k.verw.welten(karte), this.k.verw.v.gebiete.filter((g) => !pausiert(g)), this.k.kanal.zonen()]);
  }

  was() {
    const k = this.k, zeit = k.einbau.zeit?.liste();
    return `${k.m.e}.${k.verw.v.r}.${k.einbau.s.b}.${k.saeulen.s.v}.${zeit?.length ? zeit.at(-1).stempel : ""}`;
  }

  // Wann es wieder etwas zu kopieren gibt (ms), 0: nichts.
  faellig() {
    if (!this.karte || this.was() === this.s.was) return 0;
    return Math.max(1, this.s.zeit + KOPIE.alleMs);
  }

  async lauf() {
    try {
      await this.durchgang();
    } catch (fehler) {
      // Nicht alle paar Sekunden dagegenlaufen: erst nach dem Takt wieder.
      this.s.zeit = this.jetzt();
      this.speichern();
      throw fehler;
    }
  }

  async durchgang() {
    const karte = this.karte;
    if (!karte) return;
    const s = this.s, r2 = this.k.einbau.r2, recht = this.recht(karte);
    if (recht !== s.recht) {
      // Erst weg damit, ohne auf den Takt zu warten: Ausgeblendetes darf nicht liegen bleiben. Loeschen kostet nichts.
      const namen = [...Object.keys(s.r).map((n) => `s/${n}`), ...Object.keys(s.z).map((t) => `zeit/${t}.json`)];
      if (namen.length) namen.push("stand.json", "saeulen.json", "geschichte.json");
      for (let i = 0; i < namen.length; i += 1000) await r2.delete(namen.slice(i, i + 1000).map((n) => kopieSchluessel(karte, n)));
      Object.assign(s, { recht, was: "", zeit: 0, r: {}, z: {} });
      this.speichern();
    }
    const was = this.was(), jetzt = this.jetzt();
    if (was === s.was || jetzt < s.zeit + KOPIE.alleMs) return;
    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (s.tag !== tag) Object.assign(s, { tag, heute: 0 });
    let rufe = 0, voll = false;
    const ablegen = async (pfad, inhalt, typ) => {
      if (s.heute >= KOPIE.amTag) return false;
      try { this.k.einbau.zaehlen(0); } catch { return false; }
      s.heute++;
      rufe++;
      await r2.put(kopieSchluessel(karte, pfad), inhalt, typ ? { httpMetadata: { contentType: typ } } : undefined);
      return true;
    };

    // Die 3D-Gegenden, deren oeffentliche Seite neu ist.
    const anfrage = (pfad) => [new Request(`https://kopie/${karte}/${pfad}`), new URL(`https://kopie/${karte}/${pfad}`), karte];
    const ueber = await (await this.k.saeulenLesen(...anfrage("saeulen"))).json();
    let summe = Object.values(s.r).reduce((n, e) => n + e[1], 0), offen = false;
    const da = new Set();
    for (const [dim, gegenden] of Object.entries(ueber.r)) {
      for (const [ab, [stand]] of Object.entries(gegenden)) {
        const name = `${dim}/${ab}`;
        da.add(name);
        if (s.r[name]?.[0] === stand) continue;
        if (rufe >= KOPIE.jeWecken) { offen = true; continue; }
        const antwort = await this.k.saeulenLesen(...anfrage(`saeulen/${name}`));
        if (antwort.status !== 200) continue;
        const bytes = new Uint8Array(await antwort.arrayBuffer());
        if (summe - (s.r[name]?.[1] || 0) + bytes.length > KOPIE.bytes) continue;
        if (!(await ablegen(`s/${name}`, bytes))) { voll = true; break; }
        summe += bytes.length - (s.r[name]?.[1] || 0);
        s.r[name] = [stand, bytes.length];
      }
      if (voll) break;
    }
    for (const name of Object.keys(s.r)) {
      if (da.has(name)) continue;
      await r2.delete(kopieSchluessel(karte, `s/${name}`));
      delete s.r[name];
    }

    // Jeder Zeitpunkt der Zeitleiste einmal, die neuesten zuerst.
    const zeit = this.k.einbau.zeit, punkte = zeit?.liste() || [];
    for (const { stempel } of [...punkte].reverse()) {
      if (voll || s.z[stempel]) continue;
      if (rufe >= KOPIE.jeWecken) { offen = true; break; }
      const inhalt = zeit.stand(stempel);
      if (inhalt && !(await ablegen(`zeit/${stempel}.json`, JSON.stringify(inhalt), "application/json"))) { voll = true; break; }
      s.z[stempel] = 1;
    }

    if (!offen && !voll) {
      const versionen = this.sql.exec("SELECT stempel, datum, dims FROM karten_historie ORDER BY stempel").toArray()
        .map((z) => ({ stempel: z.stempel, datum: z.datum, dims: JSON.parse(z.dims) }));
      voll = !(await ablegen("stand.json", JSON.stringify(this.k.einbau.gruss()), "application/json")
        && await ablegen("saeulen.json", JSON.stringify(ueber), "application/json")
        && await ablegen("geschichte.json", JSON.stringify({ versionen, ...(zeit ? { stunden: punkte } : {}) }), "application/json"));
      if (!voll) s.was = was;
    }
    // Weiter beim naechsten Wecken; sonst (fertig oder Budget aufgebraucht) erst wieder nach dem Takt.
    if (!offen || voll) s.zeit = jetzt;
    this.speichern();
  }

  speichern() {
    this.sql.exec("INSERT OR REPLACE INTO kopie VALUES (1, ?)", JSON.stringify(this.s));
  }
}
