// Teilen ueber die Karte: Behaelter an ihrer Stelle und Gegenstaende mit eigenem Namen (OBJEKTE.md, "Teilen"). Beides kommt
// nur aus der Mod und ohne "rev": Wer meldet, muss den Eintrag nicht lesen duerfen. Sehen duerfen ihn nur die Beteiligten
// (rechte.js). Sparsam: Ein unveraenderter Stand und eine Meldung zu etwas Unbekanntem schreiben nichts.
//   behaelter   {"aktion":"anlegen"}  hingestellt: Der Absender wird Besitzer.
//               {"aktion":"melden"}   geoeffnet, geaendert oder abgebaut ("weg"): nur bei bekannter Stelle, Besitzer bleibt.
//   gegenstand  {"aktion":"anlegen"}  eigener benannter Gegenstand: Wer ihn zuerst meldet, ist der Besitzer.
//               {"aktion":"melden"}   gesehen (getragen oder hingelegt): nur, wenn es ihn schon gibt.
//               {"aktion":"bekannt"}  <- welche es gibt (nur Block-/Item-Kennung und Name)
import { GRENZEN, Fehler, koordinate, dimension, uuid, zeile, groesse } from "./typen.js";
import { darf, istMitglied } from "./rechte.js";
import { fuer, alsAkteur } from "./objekte.js";

const falsch = (hinweis) => { throw new Fehler("ungueltig", hinweis); };
const KENNUNG = /^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,100}$/;
const kennung = (v, was) => (typeof v === "string" && KENNUNG.test(v) ? v : falsch(was));
const hoehe = (v) => (Number.isInteger(v) && Math.abs(v) <= 4096 ? v : falsch("Hoehe"));
const nur = (daten, felder) => {
  if (!daten || typeof daten !== "object" || Array.isArray(daten)) falsch("daten");
  for (const k of Object.keys(daten)) if (!felder.includes(k)) falsch("unbekanntes Feld " + k);
};

function inhalt(v) {
  if (!Array.isArray(v) || v.length > GRENZEN.behaelter.stapel) falsch("Inhalt");
  return v.map((s) => {
    const name = zeile(s?.name, 100, false, "Name");
    if (!Number.isInteger(s?.anzahl) || s.anzahl < 1 || s.anzahl > GRENZEN.behaelter.anzahl) falsch("Anzahl");
    return { id: kennung(s.id, "Inhalt"), ...(name ? { name } : {}), anzahl: s.anzahl };
  });
}

// Eine Stelle {dim, x, y, z}; "dimension" gilt wie "dim".
const stelle = (d) => ({ dim: dimension(d?.dim ?? d?.dimension), x: koordinate(d?.x), y: hoehe(d?.y), z: koordinate(d?.z) });

// In einer Sperrzone wird nichts angenommen, wie ueberall sonst.
const gesperrt = (objekte, welt, s) => objekte.ablage.lebende("zone").some((z) => z.daten.aktiv && z.welt === welt && z.dimension === s.dim
  && s.x >= z.daten.x1 && s.x <= z.daten.x2 && s.z >= z.daten.z1 && s.z <= z.daten.z2);

// Der Ring: Ist das Kontingent des Spielers oder der Karte voll, geht zuerst Abgebautes, dann das am laengsten Unveraenderte.
function platzSchaffen(objekte, typ, besitzer, ereignisse) {
  const alle = objekte.ablage.lebende(typ);
  const aelteste = (liste, max) => [...liste]
    .sort((x, y) => (y.daten.weg === true) - (x.daten.weg === true) || x.geaendertAm.localeCompare(y.geaendertAm) || x.aenderung - y.aenderung)
    .slice(0, Math.max(0, liste.length - max + 1));
  const eigene = aelteste(alle.filter((o) => o.daten.besitzer.id === besitzer), GRENZEN[typ].spieler);
  const rest = alle.filter((o) => !eigene.includes(o));
  for (const o of [...eigene, ...aelteste(rest, GRENZEN[typ].karte)]) objekte.entfernen(o, { art: "system", name: "Server" }, ereignisse, "Mengengrenze");
}

// Neu anlegen oder den vorhandenen Eintrag (auch einen geloeschten) fortschreiben, unter derselben festen Nummer.
function schreiben(objekte, a, typ, id, alt, daten, welt, wo, ereignisse) {
  const zeit = new Date(objekte.jetzt()).toISOString(), wer = alsAkteur(a);
  const da = alt && !alt.geloescht ? alt : null;
  const o = {
    id, typ, rev: (alt?.rev || 0) + 1, karte: objekte.karte, welt, dimension: wo?.dim ?? null, ort: wo ? { x: wo.x, y: wo.y, z: wo.z } : null,
    erstelltVon: da?.erstelltVon || wer, erstelltAm: da?.erstelltAm || zeit, geaendertVon: wer, geaendertAm: zeit,
    sichtbarkeit: "geschuetzt", daten, ...(alt?.war ? { war: alt.war } : {}),
  };
  objekte.speichern(o, da ? "aendern" : "anlegen", wer, ereignisse, da);
  return o;
}

const antwort = (objekte, a, o) => ({ rev: o.rev, objekt: objekte.sieht(a, o) ? fuer(a, o) : null });
const gleich = (x, y) => JSON.stringify(x) === JSON.stringify(y);

export function teilen(objekte, a, m, ereignisse) {
  const typ = m.typ, aktion = m.aktion, d = m.daten ?? {};
  if (aktion === "bekannt") {
    if (typ !== "gegenstand") falsch("Aktion");
    if (!istMitglied(a)) throw new Fehler("kein_recht");
    const welt = objekte.welt(d.welt ?? a.welt, true);
    return { bekannt: objekte.ablage.lebende("gegenstand").filter((o) => o.welt === welt).map((o) => ({ item: o.daten.item, name: o.daten.name })) };
  }
  if (!darf(a, aktion, typ, null, d)) throw new Fehler("kein_recht");
  return (typ === "behaelter" ? behaelter : gegenstand)(objekte, a, aktion, d, ereignisse);
}

function behaelter(objekte, a, aktion, d, ereignisse) {
  nur(d, ["welt", "dim", "dimension", "x", "y", "z", "block", "name", "inhalt", "weg"]);
  const welt = objekte.welt(d.welt ?? a.welt, true), wo = stelle(d);
  // Was fehlt, bleibt beim Melden, wie es war.
  const neu = {
    ...(d.block !== undefined ? { block: kennung(d.block, "Block") } : {}),
    ...(d.name !== undefined ? { name: zeile(d.name, 100, false, "Name") } : {}),
    ...(d.inhalt !== undefined ? { inhalt: inhalt(d.inhalt) } : {}),
  };
  if (d.weg !== undefined && typeof d.weg !== "boolean") falsch("weg");
  // Wer oeffnet, sieht Block und Inhalt: ohne beides gibt es keine Meldung (sonst liesse sich ein Behaelter blind abfragen).
  if (aktion === "melden" && d.weg !== true && (neu.block === undefined || neu.inhalt === undefined)) falsch("block und inhalt fehlen");
  const id = `behaelter_${welt ?? 0}_${wo.dim}_${wo.x}_${wo.y}_${wo.z}`;
  const alt = objekte.ablage.holen("behaelter", id), da = alt && !alt.geloescht ? alt : null;
  if (gesperrt(objekte, welt, wo)) return { verworfen: true };
  const ich = { id: a.uuid, name: a.name };
  const zuletzt = { ...ich, zeit: new Date(objekte.jetzt()).toISOString() };
  let daten;
  if (aktion === "anlegen") {
    if (!neu.block) falsch("Block fehlt");
    const stand = { block: neu.block, name: neu.name ?? "", inhalt: neu.inhalt ?? [] };
    const eigener = da?.daten.besitzer.id === a.uuid;
    if (eigener && !da.daten.weg && gleich(stand, { block: da.daten.block, name: da.daten.name, inhalt: da.daten.inhalt })) return { unveraendert: true, ...antwort(objekte, a, da) };
    if (!eigener) platzSchaffen(objekte, "behaelter", a.uuid, ereignisse);
    daten = { ...wo, ...stand, besitzer: ich, zuletzt, weg: false, ...(da && !eigener ? { vorbesitzer: da.daten.besitzer.id } : {}) };
  } else {
    // Unbekannte oder abgebaute Stelle: nichts schreiben.
    if (!da || da.daten.weg) return { verworfen: true };
    const bisher = { block: da.daten.block, name: da.daten.name, inhalt: da.daten.inhalt, weg: da.daten.weg };
    const stand = { ...bisher, ...neu, weg: d.weg === true };
    if (gleich(stand, bisher)) return { unveraendert: true, ...(objekte.sieht(a, da) ? antwort(objekte, a, da) : {}) };
    daten = { ...da.daten, ...stand, zuletzt };
  }
  if (groesse(daten) > GRENZEN.behaelter.bytes) throw new Fehler("limit", "Behaelter zu gross");
  return antwort(objekte, a, schreiben(objekte, a, "behaelter", id, alt, daten, welt, wo, ereignisse));
}

function gegenstand(objekte, a, aktion, d, ereignisse) {
  nur(d, ["welt", "schluessel", "item", "name", "ort", "traeger"]);
  const welt = objekte.welt(d.welt ?? a.welt, true);
  // Ohne eigenen Namen wird nichts verfolgt.
  const item = kennung(d.item, "Item"), name = zeile(d.name, 100, true, "Name");
  const schluessel = `${item}|${name}`;
  const wo = d.ort ? stelle(d.ort) : null;
  if (wo && d.traeger) falsch("entweder traeger oder ort");
  // traeger ohne Angaben (oder true): der Absender selbst.
  const wer = !wo && d.traeger?.id ? { id: uuid(d.traeger.id), name: zeile(d.traeger.name, 32, false, "Name") } : { id: a.uuid, name: a.name };
  const id = `gegenstand_${welt ?? 0}_${schluessel}`;
  const alt = objekte.ablage.holen("gegenstand", id), da = alt && !alt.geloescht ? alt : null;
  if (wo && gesperrt(objekte, welt, wo)) return { verworfen: true };
  if (!da && aktion !== "anlegen") return { verworfen: true };
  if (da && (wo ? gleich(da.daten.ort, wo) : da.daten.traeger?.id === wer.id)) return { unveraendert: true, ...(objekte.sieht(a, da) ? antwort(objekte, a, da) : {}) };
  if (!da) platzSchaffen(objekte, "gegenstand", a.uuid, ereignisse);
  const daten = {
    schluessel, item, name, besitzer: da?.daten.besitzer || { id: a.uuid, name: a.name },
    ...(wo ? { ort: wo } : { traeger: wer }), zeit: new Date(objekte.jetzt()).toISOString(),
  };
  return antwort(objekte, a, schreiben(objekte, a, "gegenstand", id, alt, daten, welt, wo, ereignisse));
}
