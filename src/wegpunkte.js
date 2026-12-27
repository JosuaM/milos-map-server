// Die Wegpunkte der Webseite als oeffentliches Set (Name: "name" der Vorgabe) auf dem Kartenserver. WEGPUNKTE in wrangler.jsonc nennt je Karte
// die Adresse der Marker-Dateien, ihre Namen, die Welt und einen Stand. Der Server holt sie einmal je Stand selbst (kein
// Schluessel noetig) und geht dabei denselben Weg wie die Migration: feste Kennungen aus Datei und Nummer, deshalb entsteht
// auch bei Wiederholung nichts doppelt, und Geloeschtes kommt nicht wieder. Wer neue Marker-Dateien uebernehmen will,
// zaehlt "stand" hoch. "gebiete" benennt Gebiete um, die auf dem Server gespeichert sind (alter Name -> neuer Name).
import { migrieren, setUmbenennen } from "./migration.js";

const PAUSE_MS = 60000;

export function wegpunkteVorgabe(env, karte) {
  try {
    const v = JSON.parse(env.WEGPUNKTE || "{}")[karte];
    return v && typeof v.basis === "string" && Array.isArray(v.dateien) && v.stand ? v : null;
  } catch {
    return null;
  }
}

// "window.NAME = [ ... ];" -> die Liste
async function datei(basis, name) {
  const r = await fetch(new URL(name + ".js", basis), { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${name}.js: ${r.status}`);
  const text = await r.text();
  const liste = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
  return liste.map((p) => ({ datei: name, ...p }));
}

function umbenennen(verw, namen) {
  let anders = false;
  for (const welt of verw.v.welten || []) {
    for (const g of welt.gebiete || []) {
      if (Object.hasOwn(namen, g.name)) { g.name = namen[g.name]; anders = true; }
    }
  }
  if (anders) verw.speichern();
}

// k: das Durable Object der Karte. Laeuft ausserhalb der Reihe an und reiht sich nur zum Schreiben ein.
export async function wegpunkteAbgleichen(k, karte) {
  const vorgabe = wegpunkteVorgabe(k.env, karte), verw = k.verw;
  if (!vorgabe || verw.v.wegpunkteStand === vorgabe.stand || Date.now() < (k.wegpunktePause || 0)) return null;
  k.wegpunktePause = Date.now() + PAUSE_MS;
  const marker = (await Promise.all(vorgabe.dateien.map((name) => datei(vorgabe.basis, name)))).flat();
  return k.reihe(async () => {
    if (verw.v.wegpunkteStand === vorgabe.stand) return null;
    if (vorgabe.gebiete) umbenennen(verw, vorgabe.gebiete);
    const daten = { welt: vorgabe.welt ?? null, sets: [{ kennung: karte, name: vorgabe.name || karte.toUpperCase(), sichtbarkeit: "oeffentlich", marker }] };
    const r = await migrieren(k, { teil: "wegpunkte", trocken: false, daten }, karte);
    if (r.status) throw new Error("Wegpunkte: " + r.daten.hinweis);
    setUmbenennen(k.kanal, karte, vorgabe.name);
    verw.v.wegpunkteStand = vorgabe.stand;
    verw.speichern();
    console.log("Wegpunkte uebernommen:", JSON.stringify(r.daten.migration));
    return r.daten.migration;
  });
}
