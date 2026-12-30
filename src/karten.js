// Registry der Karten: welche Karten es ueberhaupt gibt, mit Anzeigenamen und Art. Ein eigenes Durable Object
// (Klasse "Karten", Binding REG), SQLite-Storage. Karteneintraege in KARTEN (wrangler.jsonc) bleiben die deploy-zeitliche
// Vorgabe; was hier angelegt oder umbenannt wird, kommt ohne neuen Deploy dazu. Karten sind dauerhaft: Es gibt kein Loeschen.
//
//   GET  /alle                    nur fuer den Worker selbst: alle Eintraege mit Art
//   GET  /karten                  oeffentlich: {"karten":[{"id","name"}]} (worker.js reicht das durch)
//   POST /karten/verwalten        nur mit SCHLUESSEL_BETREIBER (prueft worker.js vorher), Befehle unten in verwalten()
//   GET  /fassungen               nur fuer die Karten selbst: {"erlaubt":"original"|"alle"}, welche Mod senden darf (original.js)
//
// worker.js fragt diese Liste bei Bedarf ueber karten()/kartenNamen() und haelt sie pro Isolate 60 s.
import { DurableObject } from "cloudflare:workers";
import { antwort } from "./verwaltung.js";

const ID = /^[a-z0-9]{1,24}$/;
const ARTEN = ["zertifikat", "offen"];
const NAME_MAX = 60;

// Der Anzeigename aus einem Namen ableiten: Kleinbuchstaben, Umlaute ausgeschrieben, alles andere weg.
function ableiten(name) {
  let t = name.toLowerCase();
  for (const [a, b] of [["ä", "ae"], ["ö", "oe"], ["ü", "ue"], ["ß", "ss"]]) t = t.split(a).join(b);
  t = t.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "");
  return t.slice(0, 24) || "karte";
}

export class Karten extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS karten (id TEXT PRIMARY KEY, name TEXT NOT NULL, art TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS einstellungen (name TEXT PRIMARY KEY, wert TEXT NOT NULL)");
  }

  // Welche Mod senden darf: die Wahl des Betreibers, sonst FASSUNG_VORGABE (wrangler.jsonc), sonst nur das Original.
  erlaubt() {
    const gewaehlt = this.sql.exec("SELECT wert FROM einstellungen WHERE name = 'fassungen'").toArray()[0]?.wert;
    return gewaehlt || (this.env.FASSUNG_VORGABE === "alle" ? "alle" : "original");
  }

  // env.KARTEN (deploy-zeitlich) plus die Eintraege hier. Der Name kommt aus der Registry (sonst die ID selbst),
  // die Art aus KARTEN, wenn die Karte dort steht, sonst aus dem Eintrag hier.
  async alle() {
    const eigene = JSON.parse(this.env.KARTEN || "{}");
    const aus = new Map(Object.entries(eigene).map(([id, art]) => [id, { id, name: id, art }]));
    for (const z of this.sql.exec("SELECT id, name, art FROM karten").toArray()) {
      aus.set(z.id, { id: z.id, name: z.name, art: Object.hasOwn(eigene, z.id) ? eigene[z.id] : z.art });
    }
    // KARTENNAMEN: fester Anzeigename je Karte; die Mod beschriftet damit ihren Knopf.
    for (const [id, name] of Object.entries(JSON.parse(this.env.KARTENNAMEN || "{}"))) if (aus.has(id)) aus.get(id).name = name;
    return [...aus.values()];
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/alle") return antwort({ karten: await this.alle() });
    if (request.method === "GET" && url.pathname === "/fassungen") return antwort({ erlaubt: this.erlaubt() });
    if (request.method === "GET" && url.pathname === "/karten") {
      return antwort({ karten: (await this.alle()).map(({ id, name }) => ({ id, name })) });
    }
    if (request.method === "POST" && url.pathname === "/karten/verwalten") return this.verwalten(request);
    return new Response("Nicht gefunden", { status: 404 });
  }

  async verwalten(request) {
    let m = null;
    const text = await request.text();
    if (text.length <= 65536) try { m = JSON.parse(text); } catch {}
    if (!m || typeof m !== "object") return antwort({ fehler: "ungueltig" }, 400);

    switch (m.was) {
      case "anlegen": {
        const name = String(m.name ?? "").trim().slice(0, NAME_MAX);
        const art = m.art ?? "zertifikat";
        if (!name || !ARTEN.includes(art)) return antwort({ fehler: "ungueltig" }, 400);
        const alle = await this.alle();
        const basis = ableiten(name);
        // Schon vorhanden und gleichnamig: denselben Eintrag zurueckgeben (die Probe darf ihn mehrfach aufrufen).
        const da = alle.find((k) => k.id === basis);
        if (da && da.name === name) return antwort({ karte: da });
        let id = basis, n = 2;
        const belegt = new Set(alle.map((k) => k.id));
        belegt.add("karten");                    // reservierter Pfadname, darf nie eine ID sein
        while (belegt.has(id)) id = `${basis.slice(0, 24 - String(n).length)}${n++}`;
        this.sql.exec("INSERT INTO karten VALUES (?, ?, ?)", id, name, art);
        return antwort({ karte: { id, name, art } });
      }
      case "umbenennen": {
        const id = String(m.id ?? ""), name = String(m.name ?? "").trim().slice(0, NAME_MAX);
        if (!ID.test(id) || id === "karten" || !name) return antwort({ fehler: "ungueltig" }, 400);
        const eigene = JSON.parse(this.env.KARTEN || "{}");
        const alt = this.sql.exec("SELECT art FROM karten WHERE id = ?", id).toArray()[0];
        if (!Object.hasOwn(eigene, id) && !alt) return antwort({ fehler: "gibt es nicht" }, 404);
        const art = Object.hasOwn(eigene, id) ? eigene[id] : alt.art;
        this.sql.exec("INSERT OR REPLACE INTO karten VALUES (?, ?, ?)", id, name, art);
        return antwort({ karte: { id, name, art } });
      }
      case "liste": {
        // Weltenzahl und letzter Bau haengen an der Karte selbst (Karte-DO, Pfad /<id>/karte, nur intern erreichbar).
        const karten = await Promise.all((await this.alle()).map(async (k) => {
          let welten = null, zuletzt = 0;
          try {
            const a = await this.env.RAUM.get(this.env.RAUM.idFromName(k.id), { locationHint: "weur" }).fetch(`https://karte/${k.id}/karte`);
            if (a.ok) ({ welten, zuletzt } = await a.json());
          } catch {}
          return { ...k, welten, zuletzt };
        }));
        return antwort({ karten });
      }
      // {"was":"fassungen"} liest, mit "erlaubt":"original"|"alle" stellt um. Gilt ab der naechsten Verbindung.
      case "fassungen": {
        if (m.erlaubt !== undefined) {
          if (!["original", "alle"].includes(m.erlaubt)) return antwort({ fehler: "ungueltig" }, 400);
          this.sql.exec("INSERT OR REPLACE INTO einstellungen VALUES ('fassungen', ?)", m.erlaubt);
        }
        return antwort({ erlaubt: this.erlaubt(), pruefbar: !!this.env.ORIGINALE });
      }
      default:
        return antwort({ fehler: "ungueltig" }, 400);
    }
  }
}

// Was der Worker ueber die Registry weiss. Pro Isolate hoechstens eine Registry-Abfrage je 60 s, damit nicht jede
// Kachelanfrage ein DO weckt. Fiel die Abfrage aus, gilt 60 s lang nur KARTEN aus der Umgebung.
let zwischenspeicher = { zeit: 0, env: null, eintraege: null };
export function kartenCacheLeeren() { zwischenspeicher.eintraege = null; }

async function eintraege(env) {
  if (zwischenspeicher.env === env && zwischenspeicher.eintraege && Date.now() - zwischenspeicher.zeit < 60000) {
    return zwischenspeicher.eintraege;
  }
  let liste = null;
  try {
    const a = await env.REG.get(env.REG.idFromName("karten"), { locationHint: "weur" }).fetch("https://karten/alle");
    if (a.ok) liste = (await a.json()).karten;
  } catch {}
  if (!Array.isArray(liste)) {
    liste = Object.entries(JSON.parse(env.KARTEN || "{}")).map(([id, art]) => ({ id, name: id, art }));
  }
  zwischenspeicher = { zeit: Date.now(), env, eintraege: liste };
  return liste;
}

// { id: art } wie bisher KARTEN, jetzt mit den Registry-Karten dabei.
export async function karten(env) {
  return Object.fromEntries((await eintraege(env)).map((k) => [k.id, k.art]));
}

// { id: Anzeigename } fuer /<karte>/info und alles, was einen Namen zeigen will.
export async function kartenNamen(env) {
  return Object.fromEntries((await eintraege(env)).map((k) => [k.id, k.name]));
}
