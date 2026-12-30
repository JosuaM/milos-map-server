// Wer darf senden, verwalten und Berichte lesen: Plaetze, Schluessel, Rollen. Methoden der Klasse Karte (worker.js).
import { zu, GRENZEN, betreiberStimmt, bearerStimmt, gleich } from "../grundlagen.js";
import { abdruck, lesenBis } from "../bytes.js";
import { antwort } from "../verwaltung.js";

export const zugangMethoden = {
  // Wer sich nicht rechtzeitig ausweist, macht Platz; ohne Ausweis gibt es ueberhaupt nur wenige Plaetze. So kann niemand
  // ohne Schluessel die Spieler aussperren.
  platzFuerSender() {
    const weg = (ws, a) => { ws.serializeAttachment({ ...a, weg: true }); zu(ws, 4004, "zu langsam"); };
    const ohneAusweis = [];
    let belegt = 0;
    for (const ws of this.ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.weg) continue;
      if (a.schritt < 2) {
        if (Date.now() - a.seit > GRENZEN.anmeldenMs) { weg(ws, a); continue; }
        ohneAusweis.push([ws, a]);
      }
      belegt++;
    }
    if (ohneAusweis.length && (ohneAusweis.length >= GRENZEN.unangemeldet || belegt >= GRENZEN.sender)) {
      weg(...ohneAusweis.reduce((x, y) => (x[1].seit <= y[1].seit ? x : y)));
      belegt--;
    }
    return belegt < GRENZEN.sender;
  },

  // Hat der Betreiber einen neuen Schluessel erzeugt, gilt nur noch der (gespeichert ist sein Abdruck), sonst das Secret.
  // Daneben gibt es persoenliche Zugaenge aus dem automatischen Beitritt; auch von ihnen liegt nur der Abdruck vor.
  async schluesselZugang(karte, hat) {
    if (typeof hat !== "string" || hat.length > 512) return null;
    return this.verw.zugangZu(await abdruck(hat));
  },

  // Verwaltung: der Betreiber, oder Besitzer und Team per Web-Ticket bzw. Kanaltoken (Rechte: verwaltung.js).
  async verwalten(request, karte) {
    // Gross darf nur die Migration der Aufgaben sein (sie bringt die Bilder mit), und die gibt es nur fuer den Betreiber.
    if (await betreiberStimmt(request, this.env)) return this.verw.anfrage(request, karte, null, await lesenBis(request, 24 * 1024 * 1024));
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    const wer = await this.kanal.ausweisZu(token);
    if (!wer) return antwort({ fehler: "falscher Schluessel" }, 401);
    // Ohne Rolle gar nichts lesen: Angemeldet ist jeder auf dem Discord-Server. Rolle: Besitzer und Team der Karte, oder
    // die Discord-Rollen Admin, Mod und Supporter (stab, steht im Ticket der Webanmeldung).
    await this.kanal.listeHolen();
    if (!this.verw.rolleVon(wer)) return antwort({ fehler: "kein Recht" }, 403);
    return this.verw.anfrage(request, karte, wer, await lesenBis(request, 65536));
  },

  // Fehlerberichte: Home (eigener Leseschluessel), der Betreiber, oder Owner und Team per Ticket bzw. Kanaltoken.
  async darfBerichteLesen(request, hat) {
    if (await bearerStimmt(request, this.env.SCHLUESSEL_FEHLERABHOLUNG) || await bearerStimmt(request, this.env.SCHLUESSEL_BETREIBER)) return true;
    const wer = await this.kanal.ausweisZu(hat);
    // Nur der Besitzer: Fehlerberichte gehen an den, der die Mod repariert, nicht an das Team.
    return !!wer && this.kanal.akteur(wer).rolle === "besitzer";
  },

  async schluesselStimmt(karte, hat) {
    if (typeof hat !== "string" || hat.length > 512) return false;
    const hash = await abdruck(hat);
    const zugang = this.verw.zugangZu(hash);
    if (zugang) return !this.verw.gesperrt(zugang);
    const neuer = this.verw.v.schluessel;
    // Je Karte ein eigenes Secret, sonst der gemeinsame Mitgliederschluessel fuer alle Karten.
    const soll = this.env["SCHLUESSEL_" + karte.toUpperCase()] || this.env.SCHLUESSEL_MEMBERS;
    return neuer ? gleich(hash, neuer) : !!soll && soll.length >= 32 && gleich(hat, soll);
  },
};
