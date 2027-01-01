// Die Objektarten: Grenzen und Pruefung der Eingaben (Vertrag Etappe 3, Abschnitte 4, 5, 9). Reine Funktionen, keine Rechte.
import { DIMS } from "../welten.js";

export const TYPEN = ["waypoint_set", "waypoint", "task", "death", "notice", "event", "inbox", "drawing", "time", "trace", "zone", "board", "foto", "area", "behaelter", "gegenstand"];
// Teilen (teilen.js): Behaelter an ihrer Stelle und Gegenstaende mit eigenem Namen. Eigener Weg und eigenes Tagesbudget.
export const TEILEN = ["behaelter", "gegenstand"];
export const LINIENARTEN = ["voll", "gestrichelt", "gepunktet", "schraffiert"];
export const SICHTEN = ["oeffentlich", "geschuetzt", "teamintern"];

export const GRENZEN = {
  waypoint_set: { karte: 100, welt: 30, tage: 3 },
  waypoint: { karte: 2000, set: 300, bytes: 4096, fotos: 8, bilder: 8 },
  task: { karte: 1000, bereich: 400, bytes: 12 * 1024, material: 60, bilder: 8, plaetze: 20 },
  death: { karte: 500, spieler: 25 },
  notice: { karte: 100, tage: { system: 30, event: 7, discord: 7 } },
  event: { karte: 100, aktiv: 10, bytes: 4096 },
  inbox: { karte: 10000, spieler: 500, text: 500, textHart: 2000, jeStunde: 3, stumm: 50 },
  drawing: { karte: 1000, ersteller: 150, punkte: 2000, bytes: 16 * 1024 },
  zone: { aktiv: 200 },
  area: { karte: 1000, ersteller: 60, ringe: 24, punkte: 1500, bytes: 20 * 1024, linie: 500 },
  blob: { bytes: 700 * 1024, mindestens: 100 },
  board: { karte: 200, leiter: 10, mitglieder: 50 },
  foto: { karte: 2000, jeTag: 20, jeMonat: 200 },
  mitglieder: 20,
  // Ringe je Spieler und je Karte: Ist er voll, geht zuerst Abgebautes, dann das Aelteste (teilen.js).
  behaelter: { karte: 3000, spieler: 200, stapel: 54, anzahl: 6400, bytes: 12 * 1024 },
  gegenstand: { karte: 1000, spieler: 50 },
};

export class Fehler extends Error {
  constructor(code, hinweis = "") {
    super(hinweis || code);
    this.code = code;
  }
}
const falsch = (hinweis) => { throw new Fehler("ungueltig", hinweis); };

// Einzeilig: keine Steuer- und Richtungszeichen, Leerraum zusammengezogen. Zu lang wird abgewiesen, nicht abgeschnitten.
export function zeile(v, max, pflicht = false, was = "Text") {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") falsch(was);
  const aus = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  if (aus.length > max) falsch(was + " zu lang");
  if (pflicht && !aus) falsch(was + " fehlt");
  return aus;
}
export function absatz(v, max, pflicht = false, was = "Text") {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") falsch(was);
  const aus = v.replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (aus.length > max) falsch(was + " zu lang");
  if (pflicht && !aus) falsch(was + " fehlt");
  return aus;
}

const wahl = (v, erlaubt, was) => (erlaubt.includes(v) ? v : falsch(was));
export const koordinate = (v) => (Number.isInteger(v) && Math.abs(v) <= 30000000 ? v : falsch("Koordinate"));
const hoehe = (v) => (v === undefined || v === null ? null : Number.isInteger(v) && Math.abs(v) <= 4096 ? v : falsch("Hoehe"));
export const dimension = (v) => wahl(v, DIMS, "Dimension");
export const uuid = (v) => {
  const aus = String(v ?? "").replace(/-/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(aus) ? aus : falsch("UUID");
};
export const ort = (o) => {
  if (!o || typeof o !== "object") falsch("Ort");
  return { x: koordinate(o.x), y: hoehe(o.y), z: koordinate(o.z) };
};
const kennung = (v, was = "ID") => (typeof v === "string" && /^[a-z0-9_-]{1,80}$/i.test(v) ? v : falsch(was));
const farbe = (v) => (v === undefined || v === null || v === "" ? undefined : typeof v === "string" && /^#[0-9a-fA-F]{6}$|^[a-z]{1,20}$/.test(v) ? v : falsch("Farbe"));
const nurBekannte = (daten, felder) => {
  for (const k of Object.keys(daten)) if (!felder.includes(k)) falsch("unbekanntes Feld " + k);
};

// Die Huellenfelder, die ein Client beim Anlegen oder Aendern in "daten" mitgeben darf.
export const HUELLE = ["welt", "dimension", "ort", "sichtbarkeit"];

// Leute an einem Gebiet oder Wegpunkt: UUID und Anzeigename, hoechstens GRENZEN.mitglieder, jeder einmal.
const personen = (v) => {
  if (!Array.isArray(v) || v.length > GRENZEN.mitglieder) falsch("Mitglieder");
  const aus = new Map();
  for (const p of v) {
    const id = uuid(p?.id);
    const rolle = p.rolle === undefined ? undefined : wahl(p.rolle, ["besitzer", "mitglied"], "Rolle");
    aus.set(id, { id, name: zeile(p?.name, 32, true, "Name"), ...(rolle ? { rolle } : {}) });
  }
  return [...aus.values()];
};
const material = (v) => {
  if (!Array.isArray(v) || v.length > GRENZEN.task.material) falsch("Material");
  return v.map((m) => ({ text: zeile(m?.text, 80, true, "Material"), anzahl: zeile(m?.anzahl, 20, false, "Anzahl"), done: m?.done === true }));
};
const bilder = (v) => {
  if (!Array.isArray(v) || v.length > GRENZEN.task.bilder) falsch("Bilder");
  return [...new Set(v.map((b) => kennung(b, "Bild")))];
};
// Fotos eines Wegpunkts: Pfade der Webseite (s26map/fotos/, dort legt admin.html sie ab), nie fremde Adressen.
const fotos = (v) => {
  if (!Array.isArray(v) || v.length > GRENZEN.waypoint.fotos) falsch("Fotos");
  return [...new Set(v.map((f) => (typeof f === "string" && /^fotos\/[A-Za-z0-9][A-Za-z0-9._-]{0,90}\.(webp|jpe?g|png)$/.test(f) ? f : falsch("Foto"))))];
};
// Plan eines Orts: ein Bild der Webseite, Pfad relativ zu s26map/.
const plan = (v) => (v === null || v === "" ? "" : typeof v === "string" && v.length <= 120 && !v.includes("..") && /^[A-Za-z0-9_-][A-Za-z0-9._/-]*\.(webp|jpe?g|png)$/.test(v) ? v : falsch("Plan"));
const positionen = (v) => {
  if (!v || typeof v !== "object") falsch("Positionen");
  nurBekannte(v, DIMS);
  const aus = {};
  for (const dim of DIMS) {
    const p = v[dim];
    if (p === undefined || p === null) continue;
    const y = hoehe(p.y);
    aus[dim] = { x: koordinate(p.x), z: koordinate(p.z), ...(y === null ? {} : { y }) };
  }
  if (!Object.keys(aus).length) falsch("Positionen");
  return aus;
};

// Die Arten eines Gebiets (Feld "art", ohne Angabe "flaeche"). Freie Flaeche und Dorfplan-Flaechen haben "ringe", Strasse und
// Wegpunkt eine "linie" aus Blockmitten; eine Projektflaeche ("projekt") bestimmt, was Besucher sehen (welten.js).
// Haus, Grundstueck, Feld und Platz gibt es auch als freie Flaeche (nur die Form); zum Dorfplan gehoert, was ein "plan" hat.
export const PLAN_FLAECHEN = ["haus", "grundstueck", "feld", "platz"];
export const PLAN_LINIEN = ["strasse", "waypoint"];
export const PLAN_ARTEN = [...PLAN_FLAECHEN, ...PLAN_LINIEN];
export const AREA_ARTEN = ["flaeche", ...PLAN_ARTEN, "projekt"];
// Wer darf was: freie Flaechen jedes Mitglied, Dorfplan Team und Helfer, Projektflaechen nur das Team (rechte.js).
export const artGruppe = (art, plan) => (art === "projekt" ? "projekt" : plan || PLAN_LINIEN.includes(art) ? "plan" : "flaeche");
export const ZUSTAENDE = ["fertig", "umbau", "abriss", "anfrage", "imbau"];
const EINRICHTUNGEN = ["fertig", "wenig", "mittel", "viel"];

// Die Ecken einer Strasse oder ein Wegpunkt des Plans (Blockmitten) und die Kurvengriffe dazu.
function linie(v) {
  if (!Array.isArray(v) || !v.length || v.length > GRENZEN.area.linie) falsch("Linie");
  return v.map((p) => (Array.isArray(p) && p.length === 2 ? [koordinate(p[0]), koordinate(p[1])] : falsch("Linie")));
}
function griffe(v) {
  if (v === null) return null;
  const zahl = (n) => Number.isFinite(n) && Math.abs(n) < 1000;
  if (!Array.isArray(v) || v.length > GRENZEN.area.linie || !v.every((h) => h === null || (Array.isArray(h) && (h.length === 2 || h.length === 4) && h.every(zahl)))) falsch("Kurven");
  return v;
}

// Je Art die Felder in "daten". pruefe(wert, pflicht) liefert den sauberen Wert.
const FELDER = {
  waypoint_set: {
    name: (v) => zeile(v, 60, true, "Name"),
    ordnung: (v) => (Number.isInteger(v) && Math.abs(v) < 100000 ? v : falsch("Ordnung")),
    beschreibung: (v) => absatz(v, 500),
    herkunft: (v) => wahl(v, ["migration", "system"], "Herkunft"),
    // Farbe aller Punkte und Gebiete des Sets, die keine eigene haben.
    farbe,
    // Aussehen der Gebiete des Sets.
    linienart: (v) => wahl(v, LINIENARTEN, "Linienart"),
    staerke: (v) => (Number.isInteger(v) && v >= 1 && v <= 6 ? v : falsch("Staerke")),
    // Ablauf (ISO-Zeitpunkt, hoechstens 3 Tage voraus): danach verschwindet das Set samt Punkten. null = dauerhaft.
    bis: (v) => (v === null ? null : typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : falsch("bis")),
  },
  waypoint: {
    set: (v) => kennung(v, "Set"),
    titel: (v) => zeile(v, 80, true, "Titel"),
    beschreibung: (v) => absatz(v, 1000),
    icon: (v) => (typeof v === "string" && /^[a-z0-9_-]{1,40}$/.test(v) ? v : falsch("Icon")),
    farbe,
    positionen,
    fotos,
    kopplung: (v) => wahl(v, ["gekoppelt", "entkoppelt"], "Kopplung"),
    // Liste [{id, name}]. Aeltere Mods, die Webseite und die Uebernahme schreiben Namen mit Komma als Text: beides bleibt gueltig.
    mitglieder: (v) => (Array.isArray(v) ? personen(v) : zeile(v, 200)),
    bilder: (v) => bilder(v),
    ortsart: (v) => (v === null ? null : wahl(v, ["dorf", "schloss"], "Ortsart")),
    kurztext: (v) => zeile(v, 300),
    plan,
  },
  task: {
    titel: (v) => zeile(v, 80, true, "Titel"),
    beschreibung: (v) => absatz(v, 2000),
    material,
    bilder,
    bereich: (v) => wahl(v, ["karte", "dorf", "schloss", "event"], "Bereich"),
    event: (v) => (v === null ? null : kennung(v, "Event")),
    kategorie: (v) => (v === null ? null : wahl(v, ["ressourcen", "bauen", "erkunden", "farm"], "Kategorie")),
    icon: (v) => (v === null ? null : typeof v === "string" && /^[a-z0-9_-]{1,40}$/.test(v) ? v : falsch("Icon")),
    bauart: (v) => (v === null ? null : wahl(v, ["frei", "vorlage", "schematic"], "Bauart")),
    vorlage: (v) => (v === null ? null : zeile(v, 80, false, "Vorlage")),
    notizen: (v) => (v === null ? null : absatz(v, 500, false, "Notizen")),
    plaetze: (v) => (Number.isInteger(v) && v >= 0 && v <= GRENZEN.task.plaetze ? v : falsch("Plaetze")),
  },
  death: {
    x: koordinate, y: (v) => (hoehe(v) ?? falsch("Hoehe")), z: koordinate,
    clientZeit: (v) => (Number.isFinite(v) && v > 0 ? v : falsch("Zeit")),
    ereignis: (v) => zeile(v, 120),
    event: (v) => (v === null ? null : kennung(v, "Event")),
  },
  notice: {
    titel: (v) => zeile(v, 80, true, "Titel"),
    text: (v) => absatz(v, 1000),
    art: (v) => wahl(v, ["system", "event", "discord"], "Art"),
    bis: (v) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : falsch("bis")),
    event: (v) => (v === null ? null : kennung(v, "Event")),
    aktion: (v) => wahl(v, ["aufgaben_oeffnen", "karte_oeffnen"], "Aktion"),
  },
  event: {
    name: (v) => zeile(v, 60, true, "Name"),
    bereich: (v) => zeile(v, 200),
    zustand: (v) => wahl(v, ["beendet"], "Zustand"),
  },
  inbox: {
    empfaenger: uuid,
    text: (v) => absatz(v, GRENZEN.inbox.textHart, true),
  },
  drawing: {
    set: (v) => (v == null || v === "" ? "" : kennung(v, "Set")),
    form: (v) => wahl(v, ["freihand", "linie", "rechteck"], "Form"),
    farbe: (v) => farbe(v) ?? falsch("Farbe"),
    breite: (v) => (Number.isInteger(v) && v >= 1 && v <= 32 ? v : falsch("Breite")),
    punkte: (v) => punkte(v),
    zustand: (v) => wahl(v, ["offen", "fertig"], "Zustand"),
    board: (v) => kennung(v, "Gruppe"),
  },
  board: {
    name: (v) => zeile(v, 40, true, "Name"),
  },
  foto: {
    set: (v) => (v == null || v === "" ? "" : kennung(v, "Set")),
    blob: (v) => kennung(v, "Bild"),
    richtung: (v) => (Number.isFinite(v) && v >= 0 && v < 360 ? Math.round(v) % 360 : falsch("Richtung")),
    neigung: (v) => (Number.isFinite(v) && v >= -90 && v <= 90 ? Math.round(v) : falsch("Neigung")),
    aufgenommen: (v) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : falsch("aufgenommen")),
    // "wartet": die Verwaltung zieht ein Foto zurueck (nur sie darf Fotos aendern, rechte.js).
    zustand: (v) => wahl(v, ["frei", "wartet"], "Zustand"),
    // Die Entscheidung des Teams fuer die oeffentliche Galerie der Insel (galerie.js). Fehlt das Feld, steht sie noch aus.
    galerie: (v) => (typeof v === "boolean" ? v : falsch("galerie")),
  },
  // Ein Gebiet: Ringe aus Blockecken. Ein Block gehoert dazu, wenn seine Mitte darin liegt (gerade/ungerade: Loecher sind Ringe).
  area: {
    art: (v) => wahl(v, AREA_ARTEN, "Art"),
    name: (v) => zeile(v, 60, false, "Name"),
    // null oder "": keine eigene Farbe.
    farbe: (v) => farbe(v) ?? "",
    // Das Set (waypoint_set), zu dem das Gebiet gehoert: seine Kategorie. "" = keins.
    set: (v) => (v === null || v === "" ? "" : kennung(v, "Set")),
    mitglieder: personen,
    ringe: (v) => ringe(v),
    board: (v) => kennung(v, "Gruppe"),
    zugewiesen: (v) => (v === null ? null : uuid(v)),
    // Dorfplan (dorf.html): Plan, Strassenverlauf und was zu Haeusern und Grundstuecken dazugehoert.
    plan: (v) => wahl(v, ["dorf", "schloss"], "Plan"),
    linie,
    griffe,
    breite: (v) => (Number.isInteger(v) && v >= 1 && v <= 60 ? v : falsch("Breite")),
    zustand: (v) => (v === null || v === "" ? "" : wahl(v, ZUSTAENDE, "Zustand")),
    einrichtung: (v) => (v === null || v === "" ? "" : wahl(v, EINRICHTUNGEN, "Einrichtung")),
    besitzer: (v) => zeile(v, 80, false, "Besitzer"),
    notiz: (v) => zeile(v, 400, false, "Notiz"),
    bearbeiter: (v) => zeile(v, 80, false, "Bearbeiter"),
    bearbeiterSeit: (v) => (v === null || v === "" ? "" : typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : falsch("bearbeiterSeit")),
    // Projektflaeche: der Name des Gebiets aus WELTEN, das sie ersetzt. herkunft: woher die Uebernahme (migration.mjs) es hat.
    gebiet: (v) => zeile(v, 60, false, "Gebiet"),
    herkunft: (v) => zeile(v, 80, false, "Herkunft"),
  },
  zone: {
    zweck: (v) => wahl(v, ["sperre"], "Zweck"),
    modus: (v) => wahl(v, ["einfrieren"], "Modus"),
    name: (v) => zeile(v, 60),
    x1: koordinate, z1: koordinate, x2: koordinate, z2: koordinate,
    hoehe: (v) => {
      if (v === null) return null;
      const von = hoehe(v?.von), bis = hoehe(v?.bis);
      return von !== null && bis !== null && von <= bis ? { von, bis } : falsch("Hoehe");
    },
    aktiv: (v) => (typeof v === "boolean" ? v : falsch("aktiv")),
    oberflaeche: (v) => (typeof v === "boolean" ? v : falsch("oberflaeche")),
  },
};

export function punkte(v, mindestens = 0) {
  if (!Array.isArray(v) || v.length > GRENZEN.drawing.punkte || v.length < mindestens) falsch("Punkte");
  return v.map((p) => (Array.isArray(p) && p.length === 2 ? [koordinate(p[0]), koordinate(p[1])] : falsch("Punkte")));
}

export function ringe(v) {
  if (!Array.isArray(v) || !v.length || v.length > GRENZEN.area.ringe) falsch("Ringe");
  let zahl = 0;
  return v.map((r) => {
    if (!Array.isArray(r) || r.length < 3 || (zahl += r.length) > GRENZEN.area.punkte) falsch("Ringe");
    return r.map((p) => (Array.isArray(p) && p.length === 2 ? [koordinate(p[0]), koordinate(p[1])] : falsch("Punkte")));
  });
}

const PFLICHT = {
  waypoint_set: ["name"],
  waypoint: ["set", "titel", "positionen"],
  task: ["titel"],
  death: ["x", "y", "z"],
  notice: ["titel", "art", "bis"],
  event: ["name"],
  inbox: ["empfaenger", "text"],
  drawing: ["form", "farbe", "breite", "punkte"],
  zone: ["x1", "z1", "x2", "z2"],
  board: ["name"],
  area: [],   // je nach "art" verschieden (objekte.js, gebietRichten)
  foto: ["blob", "richtung", "neigung", "aufgenommen"],
};
// Nach dem Anlegen nicht mehr aenderbar.
const FEST = { waypoint: ["set"], inbox: ["empfaenger", "text"], notice: ["art"], drawing: ["board"], area: ["board", "plan", "gebiet", "herkunft"], foto: ["blob", "richtung", "neigung", "aufgenommen"] };

// Prueft die Fachfelder. neu: Anlegen (Pflichtfelder), sonst Aendern (nur die genannten Felder). Zurueck: die sauberen Felder.
export function felderPruefen(typ, daten, neu) {
  const felder = FELDER[typ];
  if (!felder) falsch("Objektart");
  if (!daten || typeof daten !== "object" || Array.isArray(daten)) falsch("daten");
  const aus = {};
  for (const [name, wert] of Object.entries(daten)) {
    if (HUELLE.includes(name)) continue;
    if (!Object.hasOwn(felder, name)) falsch("unbekanntes Feld " + name);
    if (!neu && FEST[typ]?.includes(name)) falsch(name + " ist fest");
    const sauber = felder[name](wert);
    if (sauber !== undefined) aus[name] = sauber;
  }
  if (neu) for (const name of PFLICHT[typ] || []) if (aus[name] === undefined) falsch(name + " fehlt");
  return aus;
}

// Wegpunkte: Oberwelt und Nether gekoppelt heisst, gespeichert ist nur eine der beiden Seiten; die andere wird gerechnet.
export function kopplungPruefen(daten) {
  if ((daten.kopplung || "gekoppelt") === "gekoppelt" && daten.positionen.overworld && daten.positionen.nether) falsch("gekoppelt: nur eine der beiden Seiten");
}

export const groesse = (daten) => new TextEncoder().encode(JSON.stringify(daten)).length;

// Freihandpunkte liegen als Schritte gespeichert (x0, z0, dx, dz, ...), das haelt ein Objekt klein.
export function packenPunkte(liste) {
  const aus = [];
  let px = 0, pz = 0;
  for (const [x, z] of liste) {
    aus.push(x - px, z - pz);
    px = x;
    pz = z;
  }
  return aus;
}
export function entpackenPunkte(schritte) {
  const aus = [];
  let x = 0, z = 0;
  for (let i = 0; i + 1 < schritte.length; i += 2) aus.push([(x += schritte[i]), (z += schritte[i + 1])]);
  return aus;
}
