// Wer darf was lesen und schreiben (Vertrag Etappe 3, Abschnitte 2.3, 3 und 6). Reine Funktionen: Der Server ist die Wahrheit,
// und genau hier steht sie. Die Tabelle dazu steht in OBJEKTE.md.
//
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
export const OEFFENTLICH = ["waypoint_set", "waypoint", "task", "notice", "time"];
// Auch geschuetzt nur fuer Mitglieder, nie fuer reine Webleser.
const NUR_MITGLIEDER = ["inbox", "trace", "zone"];

export const abgelaufen = (o, jetzt = Date.now()) => (o.typ === "notice" || o.typ === "waypoint_set") && !!o.daten?.bis && Date.parse(o.daten.bis) <= jetzt;

const beteiligt = (a, o) => !!a.uuid && (o.daten.sender?.id === a.uuid || o.daten.empfaenger?.id === a.uuid);

// Sieht der Akteur dieses Objekt in seiner normalen Ansicht? moderation: die ausdrueckliche Teamsicht auf fremde Postfaecher
// und Verlaeufe (wird protokolliert).
export function sieht(a, o, { moderation = false, jetzt = Date.now() } = {}) {
  if (a.rolle === "dienst" || abgelaufen(o, jetzt)) return false;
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

// Darf der Akteur diese Aktion ausfuehren? o: das vorhandene Objekt (ausser beim Anlegen), daten: die Eingabe.
export function darf(a, aktion, typ, o = null, daten = null) {
  // Oeffentliche, Webleser und Dienste schreiben nie; Dienste haben ihren eigenen, engen Eingang (dienst.js).
  if (!istMitglied(a)) return false;
  const eigen = !!o && !!a.uuid && o.erstelltVon?.art === "minecraft" && o.erstelltVon.id === a.uuid;
  switch (typ) {
    case "waypoint_set":
    case "waypoint":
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
        case "uebernehmen": return o.daten.status === "offen" || o.daten.uebernommenVon?.id === a.uuid;
        case "freigeben": return o.daten.uebernommenVon?.id === a.uuid || istTeam(a);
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
  for (const feld of ["uebernommenVon", "erledigtVon", "spieler", "sender", "empfaenger", "quelle", "gestartetVon", "beendetVon", "globalGeloeschtVon"]) {
    if (aus.daten[feld]) aus.daten[feld] = wer(aus.daten[feld]);
  }
  return aus;
}
