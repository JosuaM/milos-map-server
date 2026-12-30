// Wo die Spieler gerade sind. Methoden der Klasse Karte (worker.js).
import { DIMS, darin, zielDim } from "../welten.js";
import { GRENZEN, json } from "../grundlagen.js";
import { gesperrt } from "../zonen.js";

export const ortMethoden = {
  // Wo ein Spieler gerade steht. Gemerkt nur an seiner Verbindung (Arbeitsspeicher, nie geschrieben): Sie zu, Ort weg.
  // Ausserhalb der Gebiete zaehlt ein Ort nur mit Protokoll 4, und dann nur fuer Angemeldete (Kanal "mitglieder": Mod und
  // Webseite hinter der Discord-Anmeldung), nie fuer Zusehende. Alte Mods werden dort weiter gar nicht gemerkt.
  // Zurueck: false, wenn die Meldung kaputt ist.
  ort(ws, a, m, welt) {
    let ort = null, nurMitglieder = false;
    if (m !== null) {
      const { d, x, z } = m;
      // x und z duerfen gebrochen sein (exakte Spielerposition, nicht nur der Block).
      if (!DIMS.includes(d) || ![x, z].every((n) => Number.isFinite(n) && Math.abs(n) <= 30000000)) return false;
      const offen = !welt || darin(welt, d, x, z);
      if (offen || a.p >= 4) {
        nurMitglieder = !offen;
        ort = [welt ? zielDim(welt, d) : d, x, z];
        if (m.afk === true) ort.push(true);
      }
    }
    const jetzt = Date.now();
    // Abschalten geht immer, sonst bremst das Tempo.
    if (ort) {
      let t = this.ortTempo.get(a.uuid);
      if (!t) this.ortTempo.set(a.uuid, (t = { zeit: jetzt, frei: GRENZEN.ortStoss }));
      t.frei = Math.min(GRENZEN.ortStoss, t.frei + ((jetzt - t.zeit) / 1000) * GRENZEN.ortJeSekunde);
      t.zeit = jetzt;
      if (t.frei < 1) return true;
      t.frei -= 1;
    } else if (!a.ort) {
      // Auch "aus" wird gemerkt: eine neue Verbindung ohne Ort schlaegt eine aeltere mit.
      ws.serializeAttachment({ ...a, ortZeit: jetzt });
      return true;
    }
    ws.serializeAttachment({ ...a, ort, ortZeit: jetzt, nurMitglieder });
    // Zusehende erfahren nur etwas, wenn sich fuer sie etwas aendern kann: Sonst verriete schon die Nachricht, dass sich
    // jemand ausserhalb bewegt.
    this.orteMelden((!!ort && !nurMitglieder) || (!!a.ort && !a.nurMitglieder));
    return true;
  },

  // Alle, die ihren Ort zeigen: [Name, Dimension, x, z]. Hat ein Spieler mehrere Verbindungen (eine alte haengt noch),
  // gilt die mit dem juengsten Ort: Sonst bliebe eine veraltete Position ewig stehen. mitglieder: auch die ausserhalb der Gebiete.
  orte(mitglieder = false, alter) {
    const beste = new Map();
    for (const ws of this.ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.weg || a.uuid === undefined || this.verw.gesperrt(a.uuid)) continue;
      const zeit = a.ortZeit || 0, b = beste.get(a.uuid);
      if (!b || zeit >= b[0]) beste.set(a.uuid, [zeit, a]);
    }
    const aus = [], zonen = this.kanal.zonen();
    for (const [, [, a]] of beste) {
      // Positionen in Sperrzonen und in ausgeblendeten Gebieten sieht niemand.
      if (!a.ort || (a.nurMitglieder && !mitglieder) || this.verw.verborgen(...a.ort) || gesperrt(zonen, a.ort[0], Math.floor(a.ort[1]), Math.floor(a.ort[2]))) continue;
      aus.push([a.name, ...a.ort]);
      alter?.push(Math.max(0, Date.now() - (a.ortZeit || 0)));
    }
    return aus;
  },

  // Die Nachricht dazu: alter[i] = vor wie vielen ms orte[i] gemeldet wurde (zum Zwischenrechnen; alte Leser uebergehen es).
  ortePaket(mitglieder) {
    const alter = [], orte = this.orte(mitglieder, alter);
    return { orte, alter };
  },

  // Sagt Mods mit Protokoll 4, wie oft sie ihren Ort melden sollen: schnell nur, solange jemand anderes ihn sehen will.
  // ohne: eine Verbindung, die gerade geht.
  taktMelden(ohne) {
    const offen = (art) => this.ctx.getWebSockets(art).filter((ws) => ws !== ohne).map((ws) => [ws, ws.deserializeAttachment()]);
    const senden = offen("senden").filter(([, a]) => !a.weg);
    const neue = senden.filter(([, a]) => a.schritt === 2 && a.p >= 4 && a.positionen);
    if (!neue.length) return;
    const zuseher = this.ctx.getWebSockets("zusehen").some((ws) => ws !== ohne);
    const mitglieder = offen("mitglieder").map(([, a]) => a).filter((a) => a.schritt === 2 && !a.weg && a.orte !== false);
    const spieler = new Set(senden.filter(([, a]) => a.ort).map(([, a]) => a.uuid)).size;
    const schnell = Math.min(GRENZEN.ortTaktMaxMs, Math.max(GRENZEN.ortTaktMs, spieler * GRENZEN.ortTaktJeSpielerMs));
    for (const [ws, a] of neue) {
      // Der eigene Kanal der Mod zaehlt nicht: Sie kennt ihren Ort selbst.
      const sieht = (zuseher && !a.nurMitglieder) || mitglieder.some((m) => !(m.spiel && m.uuid === a.uuid));
      const takt = sieht ? schnell : GRENZEN.ortTaktRuheMs;
      if (takt === a.takt) continue;
      ws.serializeAttachment({ ...a, takt });
      json(ws, { ortTakt: takt });
    }
  },

  // Die Liste an alle, gesammelt: hoechstens einmal je GRENZEN.orteAbstandMs. oeffentlich: auch Zusehende betrifft es.
  orteMelden(oeffentlich = true) {
    this.orteOeffentlich ||= oeffentlich;
    if (this.orteUhr) return;
    this.orteUhr = setTimeout(() => {
      this.orteUhr = 0;
      this.orteZuletzt = Date.now();
      const zusehen = this.orteOeffentlich ? this.zuseher() : [];
      this.orteOeffentlich = false;
      const senden = (ws, paket) => { try { ws.send(paket); this.mess.orte++; } catch {} };
      if (zusehen.length) {
        const paket = JSON.stringify(this.ortePaket());
        for (const ws of zusehen) senden(ws, paket);
      }
      const mitglieder = this.ctx.getWebSockets("mitglieder").filter((ws) => {
        const a = ws.deserializeAttachment();
        return a.orte !== false && this.kanal.gueltig(ws, a);
      });
      // Wo jemand ausserhalb der Gebiete steht, erfahren nur eingetragene Mitglieder.
      const voll = mitglieder.filter((ws) => this.vollDarf(ws.deserializeAttachment()));
      if (voll.length) {
        const paket = JSON.stringify(this.ortePaket(true));
        for (const ws of voll) senden(ws, paket);
      }
      if (voll.length < mitglieder.length) {
        const paket = JSON.stringify(this.ortePaket());
        for (const ws of mitglieder) if (!voll.includes(ws)) senden(ws, paket);
      }
      this.taktMelden();
    }, Math.max(0, this.orteZuletzt + GRENZEN.orteAbstandMs - Date.now()));
  },

  // Die Welt einer Verbindung: null = diese Karte nimmt alles an, undefined = die Welt gibt es so nicht mehr.
  weltVon(a) {
    const liste = this.verw.gebiete(a.karte);
    if (!liste) return null;
    return liste.find((w) => w.id === a.welt);
  },
};
