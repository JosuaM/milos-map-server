// Uebernahme der Altbestaende (Vertrag Etappe 3, 11). Nur der Betreiber, immer erst als Trockenlauf (trocken fehlt oder true):
// Er sagt, was entstaende und was nicht geht, und schreibt nichts. Ein zweiter echter Lauf erzeugt nichts doppelt, und
// Geloeschtes kommt nicht wieder (jede uebernommene Sache hat eine feste ID aus ihrer Herkunft).
//
//   {"was":"migration","teil":"sperrzonen"}                      die alten "ausblenden"-Gebiete werden zu Sperrzonen
//   {"was":"migration","teil":"wegpunkte","daten":{welt, sets:[{kennung,name,sichtbarkeit,marker:[{datei,id,title,...}]}]}}
//   {"was":"migration","teil":"aufgaben","daten":{welt, aufgaben:{dorf:[],schloss:[]}, bilder:{id:"data:image/...;base64,..."}}}
//
// Die Daten fuer Wegpunkte und Aufgaben liest migration.mjs vom Rechner des Betreibers und schickt sie mit.
import { felderPruefen, zeile, absatz, GRENZEN, SICHTEN, koordinate } from "./objekte/typen.js";
import { bildArt } from "./blobs.js";
import { DIMS, zielDim } from "./welten.js";
import { hex } from "./bytes.js";
import { pausiert } from "./hoehlen.js";

const wer = { art: "migration", name: "Migration" };
const ungueltig = (hinweis) => ({ status: 400, daten: { fehler: "ungueltig", hinweis } });
const pruefsumme = async (liste) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(liste)))).slice(0, 16);
const teilId = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 40);

// Das uebernommene Set der Webseite heisst anfangs wie die Karte ("S26"): Diesen Namen ersetzt der aus der Vorgabe. Wer
// das Set selbst umbenannt hat, behaelt seinen Namen.
export function setUmbenennen(kanal, karte, name) {
  const set = kanal.ablage.holen("waypoint_set", `waypoint_set_alt_${teilId(karte)}`);
  if (!set || !name || set.daten.name === name || set.daten.name !== karte.toUpperCase()) return;
  const ereignisse = [];
  kanal.objekte.speichern({ ...set, rev: set.rev + 1, geaendertVon: wer, geaendertAm: new Date().toISOString(), daten: { ...set.daten, name } }, "aendern", wer, ereignisse, set);
  kanal.verteilen(ereignisse);
}

// Ein uebernommenes Objekt anlegen, wenn es seine ID noch nie gab.
function anlegen(kanal, o, zeit, ereignisse) {
  if (kanal.ablage.holen(o.typ, o.id)) return false;
  const jetzt = new Date().toISOString();
  kanal.objekte.speichern({ rev: 1, karte: kanal.name, welt: null, dimension: null, ort: null, erstelltVon: wer, erstelltAm: zeit || jetzt, geaendertVon: wer, geaendertAm: jetzt, ...o }, "migration", wer, ereignisse);
  return true;
}

export async function migrieren(k, m, karte) {
  const trocken = m.trocken !== false;
  const kanal = k.kanal;
  await kanal.listeHolen();
  const ereignisse = [];
  let bericht;
  if (m.teil === "sperrzonen") bericht = sperrzonen(k, karte, trocken, ereignisse);
  else if (m.teil === "wegpunkte") bericht = await wegpunkte(k, m.daten, trocken, ereignisse);
  else if (m.teil === "aufgaben") bericht = await aufgaben(k, m.daten, trocken, ereignisse);
  else return ungueltig("teil");
  if (bericht.status) return bericht;
  kanal.verteilen(ereignisse);
  return { daten: { migration: { teil: m.teil, trocken, ...bericht } } };
}

// Jedes alte Gebiet bekommt anhand von Dimension und Koordinaten seine Welt. Ist das nicht eindeutig, bleibt es, wie es ist.
function sperrzonen(k, karte, trocken, ereignisse) {
  const verw = k.verw, v = verw.v;
  if (v.auftraege.length) return ungueltig("Erst die offenen Loeschauftraege zu Ende fuehren (\"weiter\").");
  const welten = verw.gebiete(karte);
  const neu = [], unklar = [];
  // Pausierte Gebiete bleiben, wie sie sind: Eine Sperrzone wuerde auch das Vorhandene verbergen.
  for (const g of v.gebiete.filter((x) => !pausiert(x))) {
    let welt = null, dim = g.dim;
    if (welten) {
      // Welche Welten haben unter diesem Namen eine Dimension? Bei mehreren zaehlt, in wessen Gebiete das Rechteck reicht.
      let passend = welten.flatMap((w) => DIMS.filter((d) => zielDim(w, d) === g.dim).map((d) => ({ w, d })));
      if (passend.length > 1) passend = passend.filter(({ w, d }) => w.gebiete.some((a) => a.dim === d && a.x1 <= g.x2 && a.x2 >= g.x1 && a.z1 <= g.z2 && a.z2 >= g.z1));
      if (passend.length !== 1) { unklar.push({ alt: g.id, name: g.name, dim: g.dim }); continue; }
      [welt, dim] = [passend[0].w.id, passend[0].d];
    } else if (!DIMS.includes(dim)) { unklar.push({ alt: g.id, name: g.name, dim: g.dim }); continue; }
    neu.push({ alt: g.id, name: g.name, welt, dimension: dim, x1: g.x1, z1: g.z1, x2: g.x2, z2: g.z2 });
  }
  if (!trocken) {
    const fertig = new Set();
    for (const z of neu) {
      anlegen(k.kanal, {
        id: `zone_alt_${z.alt}`, typ: "zone", welt: z.welt, dimension: z.dimension, sichtbarkeit: "geschuetzt",
        ort: { x: Math.floor((z.x1 + z.x2) / 2), y: null, z: Math.floor((z.z1 + z.z2) / 2) },
        daten: { zweck: "sperre", modus: "einfrieren", name: z.name, x1: z.x1, z1: z.z1, x2: z.x2, z2: z.z2, hoehe: null, aktiv: true, alt: z.alt },
      }, null, ereignisse);
      fertig.add(z.alt);
    }
    // Die alten Eintraege bleiben als Sicherung liegen, wirken aber nicht mehr.
    v.gebieteSicherung = [...(v.gebieteSicherung || []), ...v.gebiete.filter((g) => fertig.has(g.id))];
    v.gebiete = v.gebiete.filter((g) => !fertig.has(g.id));
    verw.speichern();
  }
  return { zonen: neu, unklar };
}

async function wegpunkte(k, daten, trocken, ereignisse) {
  const kanal = k.kanal, welten = kanal.welten();
  const welt = daten?.welt ?? null;
  if (welten ? !welten.some((w) => w.id === welt) : welt !== null) return ungueltig("welt");
  if (!Array.isArray(daten.sets) || daten.sets.length > 30) return ungueltig("sets");
  const sets = [], punkte = [], fehler = [];
  for (const s of daten.sets) {
    const kennung = teilId(s?.kennung);
    if (!kennung || !SICHTEN.includes(s.sichtbarkeit) || !Array.isArray(s.marker)) return ungueltig("set");
    const set = { id: `waypoint_set_alt_${kennung}`, typ: "waypoint_set", welt, sichtbarkeit: s.sichtbarkeit, daten: { name: zeile(s.name, 60, true, "Name"), herkunft: "migration" } };
    sets.push(set);
    for (const p of s.marker) {
      const id = `wp_alt_${teilId(p?.datei)}_${teilId(p?.id)}`;
      // Nach dem Umzug in admin.html angelegte Marker stehen mit der Nummer des Servers in den Dateien: nicht verdoppeln.
      if (kanal.ablage.holen("waypoint", String(p?.id))) continue;
      try {
        // coordX/coordZ sind die Weltkoordinaten; x/y sind nur Bildpunkte der Webkarte. Eine Hoehe gibt es nicht.
        const felder = felderPruefen("waypoint", {
          set: set.id, titel: p.title, positionen: { overworld: { x: koordinate(p.coordX), z: koordinate(p.coordZ) } },
          ...(p.description ? { beschreibung: p.description } : {}), ...(p.color ? { farbe: p.color } : {}), ...(p.icon ? { icon: p.icon } : {}),
          ...(p.user ? { mitglieder: p.user } : {}), ...(p.photos?.length ? { fotos: p.photos.map((f) => f?.src) } : {}),
        }, true);
        if (punkte.some((x) => x.id === id)) throw new Error("ID doppelt");
        punkte.push({ id, typ: "waypoint", welt, dimension: "overworld", sichtbarkeit: s.sichtbarkeit, ort: { x: p.coordX, y: null, z: p.coordZ }, daten: { ...felder, kopplung: "gekoppelt" } });
      } catch (e) {
        fehler.push({ id, grund: e.message });
      }
    }
  }
  const da = (o) => !!kanal.ablage.holen(o.typ, o.id);
  const bericht = {
    sets: sets.map((s) => ({ name: s.daten.name, sichtbarkeit: s.sichtbarkeit, punkte: punkte.filter((p) => p.daten.set === s.id).length })),
    punkte: punkte.length, neu: punkte.filter((p) => !da(p)).length, schonDa: punkte.filter(da).length, fehler,
    pruefsumme: await pruefsumme(punkte.map((p) => [p.id, p.daten.titel, p.ort.x, p.ort.z])),
  };
  if (!trocken) {
    if (fehler.length) return ungueltig("Erst die Fehler aus dem Trockenlauf klaeren.");
    if (punkte.some((p) => punkte.filter((x) => x.daten.set === p.daten.set).length > GRENZEN.waypoint.set)) return ungueltig("zu viele Punkte in einem Set");
    for (const o of [...sets, ...punkte]) anlegen(kanal, o, null, ereignisse);
  }
  return bericht;
}

const vonDataUrl = (text) => {
  const t = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(text || "");
  if (!t) return null;
  try { return Uint8Array.from(atob(t[1]), (c) => c.charCodeAt(0)); } catch { return null; }
};

async function aufgaben(k, daten, trocken, ereignisse) {
  const kanal = k.kanal, welten = kanal.welten();
  const welt = daten?.welt ?? null;
  if (welten ? !welten.some((w) => w.id === welt) : welt !== null) return ungueltig("welt");
  if (!daten.aufgaben || typeof daten.aufgaben !== "object") return ungueltig("aufgaben");
  const liste = [], bilder = new Map(), fehler = [];
  let bytes = 0;
  for (const bereich of ["dorf", "schloss"]) {
    for (const alt of daten.aufgaben[bereich] || []) {
      const id = `task_alt_${bereich}_${teilId(alt?.id)}`;
      try {
        const anhaenge = [];
        for (const bild of (alt.bilder || []).slice(0, GRENZEN.task.bilder)) {
          const blob = `blob_alt_${teilId(bild)}`;
          if (!bilder.has(blob) && !kanal.blobs.holen(blob)) {
            const inhalt = vonDataUrl(daten.bilder?.[bild]);
            const art = inhalt && bildArt(inhalt);
            if (!art || inhalt.length > GRENZEN.blob.bytes) throw new Error(`Bild ${bild} fehlt, ist kaputt oder zu gross`);
            bilder.set(blob, { inhalt, art });
            bytes += inhalt.length;
          }
          anhaenge.push(blob);
        }
        const material = (alt.material || []).map((x) => (typeof x === "string" ? { text: x, anzahl: "" } : { text: x.text, anzahl: String(x.anzahl ?? x.menge ?? ""), done: x.done === true }));
        const felder = felderPruefen("task", { titel: alt.titel, beschreibung: alt.beschreibung || "", material, bereich }, true);
        const discord = /^\d{5,20}$/.test(alt.by || "");
        const erstellt = Number.isFinite(alt.at) ? new Date(alt.at).toISOString() : null;
        const von = discord ? { art: "discord", id: alt.by, name: zeile(String(alt.byName || "").slice(0, 40), 40) } : { art: "migration", name: zeile(String(alt.byName || "").slice(0, 40), 40) };
        liste.push({
          erstellt,
          o: {
            id, typ: "task", welt, dimension: "overworld", ort: { x: koordinate(Math.round(alt.x)), y: null, z: koordinate(Math.round(alt.z)) },
            sichtbarkeit: "oeffentlich", erstelltVon: von,
            daten: { ...felder, beschreibung: absatz(felder.beschreibung, 2000), bilder: anhaenge, herkunft: "migration", status: alt.erledigt ? "erledigt" : "offen",
              uebernommenVon: null, uebernommenAm: null, erledigtVon: alt.erledigt ? wer : null, erledigtAm: alt.erledigt && Number.isFinite(alt.upd) ? new Date(alt.upd).toISOString() : null },
          },
        });
      } catch (e) {
        fehler.push({ id, grund: e.message });
      }
    }
  }
  const neu = liste.filter(({ o }) => !kanal.ablage.holen("task", o.id));
  const bericht = {
    aufgaben: liste.length, neu: neu.length, schonDa: liste.length - neu.length, bilder: bilder.size, bildBytes: bytes, fehler,
    pruefsumme: await pruefsumme(liste.map(({ o }) => [o.id, o.daten.titel, o.ort.x, o.ort.z, o.daten.status, o.daten.bilder.length])),
  };
  if (!trocken) {
    if (fehler.length) return ungueltig("Erst die Fehler aus dem Trockenlauf klaeren.");
    for (const [id, { inhalt, art }] of bilder) await kanal.blobs.ablegen(inhalt, art, "migration", "", id);
    for (const { o, erstellt } of neu) anlegen(kanal, o, erstellt, ereignisse);
  }
  return bericht;
}
