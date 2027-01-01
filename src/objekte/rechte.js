// Wer darf was lesen und schreiben (Vertrag Etappe 3, Abschnitte 2.3, 3 und 6). Reine Funktionen: Der Server ist die Wahrheit,
// und genau hier steht sie. Die Tabelle dazu steht in OBJEKTE.md.
//
import { artGruppe } from "./typen.js";

// Ein Akteur: { rolle: "besitzer"|"team"|"mitglied"|"webleser"|"oeffentlich"|"dienst", helfer, uuid, discord, name, spiel }
//   spiel: die Verbindung kommt aus der Mod (senden oder Kanaltoken). Beobachtungen (Tod, Zeit, Verlauf) nur dann.
// Ein Objekt: { typ, sichtbarkeit, erstelltVon, daten }. Geloeschte behalten dieselben Felder zum Filtern.

export const istTeam = (a) => a.rolle === "team" || a.rolle === "besitzer";
export const istMitglied = (a) => istTeam(a) || a.rolle === "mitglied";
// Die ganze Karte (geschuetzte Schicht, geschuetzte Objekte, Orte ausserhalb der Gebiete): nur eingetragene Mitglieder.
// voll: angemeldet mit Discord und in der Mitgliederliste, aber ohne Minecraft-Verknuepfung (nur lesen).
export const darfVoll = (a) => istMitglied(a) || a.voll === true;
export const istHelfer = (a) => istTeam(a) || (a.rolle === "mitglied" && a.helfer === true);

// Die einzigen Arten, die es ueberhaupt oeffentlich gibt.
export const OEFFENTLICH = ["waypoint_set", "waypoint", "task", "notice", "time", "area"];
// Auch geschuetzt nur fuer Mitglieder, nie fuer reine Webleser.
const NUR_MITGLIEDER = ["inbox", "trace", "zone"];

export const abgelaufen = (o, jetzt = Date.now()) => (o.typ === "notice" || o.typ === "waypoint_set") && !!o.daten?.bis && Date.parse(o.daten.bis) <= jetzt;

const beteiligt = (a, o) => !!a.uuid && (o.daten.sender?.id === a.uuid || o.daten.empfaenger?.id === a.uuid);
// Behaelter: wer ihn hingestellt und wer ihn zuletzt gemeldet hat. Gegenstand: wem er gehoert und wer ihn traegt.
export const beteiligtAmTeilen = (a, o) => !!a.uuid
  && (o.daten.besitzer?.id === a.uuid || (o.typ === "behaelter" ? o.daten.zuletzt?.id : o.daten.traeger?.id) === a.uuid);

export const imBoard = (a, b) => !!b && !b.geloescht && !!a.uuid && istMitglied(a) && (b.daten.leiter?.id === a.uuid || !!b.daten.mitglieder?.some((m) => m.id === a.uuid));
export const leitet = (a, b) => istTeam(a) || (!!a.uuid && b.daten.leiter?.id === a.uuid);
// Wer an einer Aufgabe arbeitet (aeltere Aufgaben kennen nur den einen).
export const uebernehmer = (daten) => daten.uebernommen ?? (daten.uebernommenVon ? [{ id: daten.uebernommenVon.id, name: daten.uebernommenVon.name }] : []);
export const platzFrei = (daten) => { const n = daten.plaetze ?? 1; return n === 0 || uebernehmer(daten).length < n; };

// Sieht der Akteur dieses Objekt in seiner normalen Ansicht? moderation: die ausdrueckliche Teamsicht auf fremde Postfaecher
// und Verlaeufe (wird protokolliert).
export function sieht(a, o, { moderation = false, jetzt = Date.now(), board = null } = {}) {
  if (a.rolle === "dienst" || abgelaufen(o, jetzt)) return false;
  // Geteilte Behaelter und Gegenstaende: nur die Beteiligten (auch nicht das Team, der Inhalt ist ihre Sache).
  if (o.typ === "behaelter" || o.typ === "gegenstand") return istMitglied(a) && beteiligtAmTeilen(a, o);
  // Gruppen, ihre Zeichnungen und Gebiete: nur wer drin ist, und das Team. board(id) liefert die Gruppe; ohne ihn bleibt es zu.
  if (o.typ === "board") return istTeam(a) || imBoard(a, o);
  if ((o.typ === "drawing" || o.typ === "area") && o.daten.board) return istTeam(a) || (!!board && imBoard(a, board(o.daten.board)));
  // Ein Foto vor der Pruefung: nur das Team und wer es gemacht hat.
  if (o.typ === "foto" && o.daten.zustand !== "frei") return istTeam(a) || (istMitglied(a) && !!a.uuid && o.erstelltVon?.id === a.uuid);
  if (o.typ === "inbox") {
    if (moderation && istTeam(a)) return true;
    if (!istMitglied(a) || !beteiligt(a, o) || o.daten.globalGeloeschtAm) return false;
    if (o.daten.sender?.id === a.uuid && o.daten.verborgenSenderAm) return false;
    if (o.daten.empfaenger?.id === a.uuid && o.daten.verborgenEmpfaengerAm) return false;
    return true;
  }
  if (o.typ === "trace") return istMitglied(a) && (o.daten.spieler?.id === a.uuid || (moderation && istTeam(a)));
  if (istTeam(a)) return true;
  if (o.sichtbarkeit === "oeffentlich" && OEFFENTLICH.includes(o.typ)) return true;
  if (o.sichtbarkeit !== "geschuetzt") return false;
  if (a.rolle === "mitglied") return true;
  return a.rolle === "webleser" && a.voll === true && !NUR_MITGLIEDER.includes(o.typ);
}

// Alte Namenslisten verleihen keine Rechte. Entscheidend ist die UUID in der gespeicherten Liste.
function darfMitbearbeiten(a, o, daten) {
  const leute = o?.daten.mitglieder;
  if (!a.uuid || !Array.isArray(leute) || !leute.some((p) => p.id === a.uuid)) return false;
  if (daten?.sichtbarkeit !== undefined && daten.sichtbarkeit !== o.sichtbarkeit) return false;
  if (daten?.set !== undefined && daten.set !== o.daten.set) return false;
  if (daten?.zugewiesen !== undefined || daten?.besitzer !== undefined) return false;
  if (daten?.mitglieder === undefined) return true;
  return Array.isArray(daten.mitglieder) && daten.mitglieder.length === leute.length &&
    leute.every((p, i) => {
      const neu = daten.mitglieder[i];
      return neu?.id === p.id && neu.name === p.name && (neu.rolle ?? "mitglied") === (p.rolle ?? "mitglied");
    });
}

// Darf der Akteur diese Aktion ausfuehren? o: das vorhandene Objekt (ausser beim Anlegen), daten: die Eingabe.
export function darf(a, aktion, typ, o = null, daten = null) {
  // Oeffentliche, Webleser und Dienste schreiben nie; Dienste haben ihren eigenen, engen Eingang (dienst.js). Einzige Ausnahme:
  // wer fuer den Dorfplan freigeschaltet ist (Ticket "planer"), pflegt dessen Eintraege, auch ohne Minecraft-Verknuepfung.
  // Art und Plan eines Gebiets: beim Anlegen aus der Eingabe, sonst vom vorhandenen Objekt.
  const gebiet = typ === "area" ? artGruppe((o ? o.daten : daten)?.art, (o ? o.daten : daten)?.plan) : null;
  const planer = a.planer === true && gebiet === "plan";
  if (!istMitglied(a) && !planer) return false;
  const eigen = !!o && !!a.uuid && o.erstelltVon?.art === "minecraft" && o.erstelltVon.id === a.uuid;
  switch (typ) {
    case "waypoint":
      return istTeam(a) ? ["anlegen", "aendern", "loeschen"].includes(aktion) :
        aktion === "aendern" && darfMitbearbeiten(a, o, daten);
    case "waypoint_set":
    case "event":
    case "zone":
    case "notice":
      return ["anlegen", "aendern", "loeschen"].includes(aktion) && istTeam(a);
    case "task":
      switch (aktion) {
        case "anlegen":
        case "aendern":
          // Oeffentlich und teamintern vergibt nur das Team: Helfer arbeiten im geschuetzten Bereich und am Inhalt.
          return istHelfer(a) && (istTeam(a) || daten?.sichtbarkeit === undefined || daten.sichtbarkeit === (o?.sichtbarkeit ?? "geschuetzt"));
        case "uebernehmen": return o.daten.status === "offen" || uebernehmer(o.daten).some((p) => p.id === a.uuid) || (o.daten.status !== "erledigt" && platzFrei(o.daten));
        case "freigeben": return uebernehmer(o.daten).some((p) => p.id === a.uuid) || istTeam(a);
        case "abhaken": return true;
        case "loeschen": return istTeam(a);
        default: return false;
      }
    case "death":
      if (aktion === "anlegen") return a.spiel === true;
      // Hilferuf nach dem Tod: nur der eigene, nur aus dem Spiel.
      if (aktion === "hilfe") return a.spiel === true && o.daten.spieler?.id === a.uuid;
      return aktion === "loeschen" && (istTeam(a) || o.daten.spieler?.id === a.uuid);
    case "inbox":
      if (aktion === "anlegen") return true;
      if (aktion === "gelesen") return o.daten.empfaenger?.id === a.uuid;
      if (aktion === "ausblenden") return beteiligt(a, o);
      return aktion === "loeschen" && istTeam(a);
    case "drawing":
      if (aktion === "anlegen") return true;
      if (aktion === "aendern" || aktion === "fortschreiben") return eigen;
      return aktion === "loeschen" && (eigen || istTeam(a));
    case "board":
      if (aktion === "anlegen") return !!a.uuid;
      return ["einladen", "ausladen", "loeschen"].includes(aktion) && leitet(a, o);
    // Gebiete legt jedes Mitglied an. Alte Zuweisungen berechtigen weiterhin nur zur Formaenderung.
    // Dorfplan-Objekte pflegen Team und Helfer, Projektflaechen nur das Team (loeschen nur der Betreiber).
    case "area": {
      const gruppe = gebiet;
      if (gruppe === "projekt") return ["anlegen", "aendern"].includes(aktion) ? istTeam(a) : aktion === "loeschen" && a.betreiber === true;
      const pflegt = gruppe === "plan" ? istHelfer(a) || planer : !!a.uuid && (aktion === "anlegen" || eigen);
      if (aktion === "anlegen") return istTeam(a) || (pflegt && !daten?.zugewiesen);
      if (aktion === "loeschen") return istTeam(a) || pflegt;
      if (aktion !== "aendern") return false;
      if (istTeam(a)) return true;
      if (gruppe === "flaeche" && !eigen && darfMitbearbeiten(a, o, daten)) return true;
      if (daten?.zugewiesen !== undefined) return false;
      if (pflegt) return true;
      return !!a.uuid && o.daten.zugewiesen?.id === a.uuid && Object.keys(daten || {}).every((k) => k === "ringe");
    }
    case "foto":
      if (aktion === "anlegen") return !!a.uuid;
      if (aktion === "aendern") return istTeam(a) || (eigen && Object.keys(daten || {}).every((k) => k === "set"));
      return aktion === "loeschen" && (istTeam(a) || eigen);
    // Beobachtungen aus der Mod. Wegnehmen (nicht mehr verfolgen) darf nur der Besitzer.
    case "behaelter":
    case "gegenstand":
      if (aktion === "anlegen" || aktion === "melden") return a.spiel === true && !!a.uuid;
      return aktion === "loeschen" && !!a.uuid && o.daten.besitzer?.id === a.uuid;
    case "time":
      return aktion === "anlegen" && a.spiel === true;
    case "trace":
      if (aktion === "fortschreiben") return a.spiel === true;
      return aktion === "loeschen" && istTeam(a);
    default:
      return false;
  }
}

// Was ein Akteur von einem sichtbaren Objekt zu sehen bekommt: Oeffentlich nur Anzeigenamen, ohne Team keine Discord-IDs.
export function gekuerzt(a, o) {
  if (istTeam(a)) return o;
  const oeffentlich = a.rolle === "oeffentlich" || !darfVoll(a);
  const wer = (akteur) => {
    if (!akteur) return akteur;
    if (oeffentlich) return { name: akteur.name };
    return akteur.art === "discord" ? { art: "discord", name: akteur.name } : akteur;
  };
  const aus = { ...o, erstelltVon: wer(o.erstelltVon), geaendertVon: wer(o.geaendertVon), daten: { ...o.daten } };
  if (oeffentlich) {
    delete aus.geaendertVon;
    delete aus.daten.event;
  }
  // Wer die Zeit gemeldet hat und wie sicher sie ist, geht hoechstens das Team an.
  if (o.typ === "time") for (const feld of ["gemeldetVon", "vertrauen", "quellen"]) delete aus.daten[feld];
  if (o.typ === "time") delete aus.erstelltVon;
  // Uebernommen hat auch, wer nur ueber Discord angemeldet ist (Verwaltung): dessen Kennung geht nur das Team an.
  if (aus.daten.uebernommen) aus.daten.uebernommen = aus.daten.uebernommen.map((p) => (!oeffentlich && /^[0-9a-f]{32}$/.test(p.id) ? p : { name: p.name }));
  // Die UUIDs der Leute an einem Gebiet oder Wegpunkt sehen Besucher nicht, nur die Namen.
  if (oeffentlich && (o.typ === "area" || o.typ === "waypoint") && Array.isArray(aus.daten.mitglieder)) aus.daten.mitglieder = aus.daten.mitglieder.map(({ name }) => ({ name }));
  for (const feld of ["uebernommenVon", "erledigtVon", "spieler", "sender", "empfaenger", "quelle", "gestartetVon", "beendetVon", "globalGeloeschtVon", "zugewiesen"]) {
    if (aus.daten[feld]) aus.daten[feld] = wer(aus.daten[feld]);
  }
  return aus;
}
