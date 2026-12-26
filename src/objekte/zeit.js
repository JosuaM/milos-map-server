// Die Spielzeit je Welt und Dimension (Vertrag Etappe 3, 5.8). Ein Client behauptet nur, der Server waehlt aus:
// Eine Meldung nahe an der Hochrechnung wird uebernommen, ein Sprung (Schlaf, Befehl, Neustart) erst, wenn ihn eine zweite
// Meldung bestaetigt. Gespeichert wird hoechstens alle 5 Minuten und bei Spruengen, sonst waeren es Tausende Zeilen am Tag.
import { Fehler } from "./typen.js";
import { alsAkteur, fuer } from "./objekte.js";

const TAG = 24000, JE_MS = 20 / 1000;
const NAH = 200;                       // so weit (Ticks) darf eine Meldung von der Hochrechnung abweichen
const SPRUNG_FRIST = 30000;            // so lange wartet ein Sprung auf Bestaetigung
const ALT = 600000;                    // danach gilt jede Meldung wieder
const ABSTAND = 5000, SPEICHERN = 300000, VERTEILEN = 60000;

const abstand = (a, b) => Math.min((a - b + TAG) % TAG, (b - a + TAG) % TAG);
const hoch = (ticks, seit, jetzt) => Math.round(ticks + (jetzt - seit) * JE_MS) % TAG;

export class Zeit {
  constructor(ablage, karte, jetzt = () => Date.now()) {
    Object.assign(this, { ablage, karte, jetzt });
    this.gemeldet = new Map();         // uuid -> Zeitpunkt der letzten Meldung
    this.stand = new Map();            // id -> { verteilt, gespeichert, sprung, quellen: Map(uuid -> Zeit) }
  }

  melden(a, welt, dim, ticks, ereignisse) {
    const jetzt = this.jetzt();
    if (jetzt - (this.gemeldet.get(a.uuid) || 0) < ABSTAND) throw new Fehler("rate");
    this.gemeldet.set(a.uuid, jetzt);
    const id = `time_${welt}_${dim}`;
    const alt = this.ablage.holen("time", id);
    let s = this.stand.get(id);
    if (!s) {
      s = { verteilt: alt ? { ticks: alt.daten.ticks, am: alt.daten.gemeldetAm } : null, gespeichert: alt?.daten.gemeldetAm || 0, sprung: null, quellen: new Map() };
      this.stand.set(id, s);
    }
    let sprung = false;
    if (alt && jetzt - alt.daten.gemeldetAm < ALT && abstand(ticks, hoch(alt.daten.ticks, alt.daten.gemeldetAm, jetzt)) > NAH) {
      const k = s.sprung;
      const bestaetigt = k && jetzt - k.am <= SPRUNG_FRIST && abstand(ticks, hoch(k.ticks, k.am, jetzt)) <= NAH && (k.uuid !== a.uuid || jetzt - k.am >= ABSTAND);
      if (!bestaetigt) {
        s.sprung = { ticks, am: jetzt, uuid: a.uuid };
        return { uebernommen: false };
      }
      sprung = true;
    }
    s.sprung = null;
    s.quellen.set(a.uuid, jetzt);
    for (const [wer, wann] of s.quellen) if (jetzt - wann > VERTEILEN) s.quellen.delete(wer);
    const zeit = new Date(jetzt).toISOString(), wer = alsAkteur(a);
    const o = {
      id, typ: "time", rev: (alt?.rev || 0) + 1, karte: this.karte, welt, dimension: dim, ort: null,
      erstelltVon: alt?.erstelltVon || wer, erstelltAm: alt?.erstelltAm || zeit, geaendertVon: wer, geaendertAm: zeit,
      sichtbarkeit: "oeffentlich", war: "oeffentlich", aenderung: 0,
      daten: { welt, dimension: dim, ticks, gemeldetVon: wer, gemeldetAm: jetzt, vertrauen: Math.min(1, s.quellen.size / 3), quellen: s.quellen.size },
    };
    if (!alt || sprung || jetzt - s.gespeichert >= SPEICHERN) {
      s.gespeichert = jetzt;
      this.ablage.festhalten(o);
    } else this.ablage.merken(o);
    const v = s.verteilt;
    if (!v || sprung || jetzt - v.am >= VERTEILEN || abstand(ticks, hoch(v.ticks, v.am, jetzt)) > NAH / 2) {
      s.verteilt = { ticks, am: jetzt };
      ereignisse.push({ vorher: alt, nachher: o });
    }
    return { uebernommen: true, objekt: fuer(a, o) };
  }
}
