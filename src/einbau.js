// Baut die gesammelten Aenderungsteile dauerhaft ein, ohne dass irgendwo ein Rechner laufen muss.
//
// Je Datendatei der Karte (256 x 256 Bloecke) entsteht in R2 eine Kachel unter
//     gemeinschaft/<karte>/<e>/<dim>/<x>_<z>/<Stand>
// Stand = Nummer des letzten Teils, das darin steckt. Eine Kachel wird nie ueberschrieben, ein neuer Stand ist ein neuer Name.
// Inhalt: hintereinander Glieder, je [Laenge u32][gzip]. Ein Glied sind die Spalten eines Spielers aus einem Einbau:
//     "S26E", Laenge des Kopfes u32, Kopf {"tex": [[Nummer, Flags, "#rrggbb", Blockname]] (vor Mod 0.7.0 stattdessen [Nummer, Flags, PNG base64]), "k": Spalten}, dann
//     Stellen (k x u16, (z & 255) * 256 + (x & 255)), Grund (k x u32), Nummern (3k x u16), Hoehen (3k x i16), Farben (3k x u32).
// Spaetere Glieder liegen ueber frueheren, die frueheren bleiben stehen (der alte Stand). Wer ein Glied gemeldet hat, steht nur
// in der SQLite (kacheln.wer, je Glied [UUID, Zeit]), nie in der Kachel.
// Grund = Pruefzahl der Spalte in der Grundkarte beim Einbauen. Die Webseite zeigt eine Spalte nur, solange die Grundkarte dort
// noch so aussieht: Hat Milo die Spalte seither neu eingebaut, gilt Milo. So ueberschreibt keiner den anderen.
//
// Kosten: nie. Jeder schreibende Aufruf an R2 wird vorher gezaehlt, an der Grenze bleibt alles in der SQLite liegen.
// Wird der Speicher knapp, faellt Altes weg (platz): erst aufgehobene Staende, dann vorherige, zuletzt die am laengsten
// unveraenderten Kacheln. Der Einbau bleibt nie dauerhaft stehen.
// Frei sind 10 GB und 1 Million Schreibaufrufe im Monat; darueber kostet es Geld. Verplant sind hoechstens 8 GB:
//   Karte oeffentlich 1,9 (GESAMT.bytes), geschuetzt 2,3 (ERKUNDUNG), Zeitstrahl 1,1, Checkpoints 0,5, Bilder 0,1, Milo hd/ und
//   archiv/ 2 (heute 1,05). Schreibaufrufe: hier hoechstens 535.000, Milo 450.000 (discord-bewerbung/dienst/src/r2.rs).
import { filtern } from "./verwaltung.js";
import { istHoehle, ohneHoehle, trifft, imBereich } from "./hoehlen.js";
import { GRENZEN as ALTER } from "./alter.js";
import { auspacken, hex, packen, verbinden } from "./bytes.js";
import { Zeitstrahl, ZEIT } from "./zeitstrahl.js";
import { ablegen, kopie, lesen, packKopf, PACKEN } from "./packung.js";
const ALTER_MS = ALTER.buendelMs;

export const R2_GRENZEN = {
  zertifikat: { monat: 360000, tag: 12000, bytes: 600 * 1024 * 1024 },
  offen: { monat: 6000, tag: 600, bytes: 30 * 1024 * 1024 },
};
// Alle Karten zusammen duerfen nicht mehr als das: Mit jeder weiteren Karte wird der Anteil der einzelnen kleiner (bis drei Karten
// aendert sich nichts). So bleibt auch mit vielen Karten alles in der Freistufe. geschichte: die Checkpoints aller Karten.
export const GESAMT = { monat: 420000, tag: 14000, bytes: 1800 * 1024 * 1024, geschichte: 512 * 1024 * 1024 };
// Einmal die Woche: Dateien in R2, die in keiner Tabelle mehr stehen (abgebrochene Einbauten), gehen weg. Nur, was aelter als ein Tag
// ist. seiten: Listen zu je 1000 Dateien je Wecken, der Rest kommt beim naechsten.
export const FEGEN = { alleMs: 7 * 86400000, jungMs: 86400000, seiten: 10 };
const SCHRITT = {
  teilBytes: 2 * 1024 * 1024,     // so viel (gepackt) wird hoechstens auf einmal eingebaut ...
  spalten: 100000,                // ... und so viele verschiedene Spalten (je etwa 200 Bytes im Arbeitsspeicher, das Durable Object hat 128 MB)
  kacheln: 6,                     // je Wecken; im Gratis-Tarif sind 50 Aufrufe nach draussen und zu R2 je Wecken erlaubt
  kompaktBytes: 768 * 1024,       // ab dieser Groesse oder ...
  kompaktGlieder: 150,            // ... so vielen Gliedern wird eine Kachel zusammengefasst, die alte Fassung bleibt liegen
  knapp: 0.85,                    // ab diesem Anteil der Speichergrenze wird immer zusammengefasst und nichts Altes aufgehoben
  luft: 0.02,                     // ist es voll, wird gleich dieser Anteil mehr frei gemacht
};
// Checkpoints der Geschichte: Kacheln je Wecken (zwei Aufrufe je Kachel, daneben laeuft der Einbau), Pause nach einem Fehler, und
// wie viele hoechstens bleiben.
const HISTORIE = { kacheln: 10, pauseMs: 3600000, anzahl: 100, bytes: 512 * 1024 * 1024 };
const WIEDER = { fehler: 5 * 60000, voll: 6 * 3600000 };
const AUFHEBEN_MS = 24 * 3600000; // so lange wartet eine Spalte, deren Kachel sich nicht bauen laesst

const enc = new TextEncoder(), dec = new TextDecoder();
export class Voll extends Error {}


// Pruefzahl einer Spalte: Texturen und Hoehen der drei Ebenen. Die Farbe zaehlt nicht. Dieselbe Rechnung steht in s26map/blockkacheln.js.
export function grundzahl(i0, i1, i2, h0, h1, h2) {
  let x = 0x811c9dc5;
  for (const v of [i0, i0 ? h0 & 0xffff : 0, i1, i1 ? h1 & 0xffff : 0, i2, i2 ? h2 & 0xffff : 0]) x = Math.imul(x ^ v, 0x01000193);
  return x >>> 0;
}
const LEER = grundzahl(0, 0, 0, 0, 0, 0);

const schluessel = (karte, e, dim, name, v, wurzel = "gemeinschaft") => `${wurzel}/${karte}/${e}/${dim}/${name}/${v}`;

// Fuer eine zweite Schicht derselben Karte: dieselben Abfragen auf Tabellen mit dem Praefix "g_".
export const zweiteSchicht = (sql) => ({ exec: (befehl, ...werte) => sql.exec(befehl.replace(/\b(karten_historie_meta|karten_historie|teile|kacheln|alt|einbau|meta)\b/g, "g_$1"), ...werte) });

// Oeffentliche Kacheln kommen beim zweiten Mal aus dem Zwischenspeicher von Cloudflare, nah beim Besucher und ohne Lesezugriff auf R2.
// Nur eine Stunde lang: Was die Verwaltung loescht, soll auch dort bald weg sein. Karten nur fuer Angemeldete kommen nie hierher.
const KACHELWEG = /^\/[a-z0-9]{1,24}\/((geschichte\/[0-9TZ-]+\/)?kachel|zeit)\//;
export async function ausZwischenspeicher(request, url, ctx, holen) {
  const lager = globalThis.caches?.default;
  if (!lager || !ctx || request.method !== "GET" || !KACHELWEG.test(url.pathname)) return holen();
  const adresse = url.origin + url.pathname, da = await lager.match(adresse).catch(() => null);
  if (da) {
    const kopf = new Headers(da.headers);
    kopf.set("Cache-Control", "public, max-age=31536000, immutable");
    return new Response(da.body, { status: 200, headers: kopf });
  }
  const neu = await holen();
  if (neu?.status !== 200) return neu;
  const kopf = new Headers(neu.headers);
  kopf.set("Cache-Control", "public, max-age=3600");
  const [hin, ablage] = neu.body.tee();
  ctx.waitUntil(lager.put(adresse, new Response(ablage, { headers: kopf })).catch(() => {}));
  return new Response(hin, { status: 200, headers: neu.headers });
}

// GET /<karte>/kachel/<dim>/<x>_<z>/<e>-<Stand>: genau ein Lesezugriff auf R2. Zurueck: null, wenn es keine Kachel-Adresse ist.
export async function kachelAntwort(request, url, env, karten) {
  const h = /^\/([a-z0-9]{1,24})\/geschichte\/([0-9TZ-]+)\/kachel\/([a-z_]{1,32})\/(-?\d{1,7}_-?\d{1,7})$/.exec(url.pathname);
  if (h && request.method === "GET") {
    const objekt = env.KACHELN && Object.hasOwn(karten, h[1]) ? await env.KACHELN.get(`gemeinschaft/${h[1]}/geschichte/${h[2]}/kachel/${h[3]}/${h[4]}`) : null;
    if (!objekt) return new Response("Nicht gefunden", { status: 404, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
    return new Response(objekt.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*", ...packKopf(objekt) } });
  }
  // Zeitstrahl (zeitstrahl.js): GET /<karte>/zeit/<e>/(s|w)/<dim>/<x>_<z>/<Stunde oder Stand>
  const z = /^\/([a-z0-9]{1,24})\/zeit\/(\d{1,10})\/([sw])\/([a-z_]{1,32})\/(-?\d{1,7}_-?\d{1,7})\/([0-9TZ-]{1,32})$/.exec(url.pathname);
  if (z && request.method === "GET") {
    const objekt = env.KACHELN && Object.hasOwn(karten, z[1]) ? await env.KACHELN.get(`gemeinschaft/${z[1]}/zeit/${z[2]}/${z[3]}/${z[4]}/${z[5]}/${z[6]}`) : null;
    if (!objekt) return new Response("Nicht gefunden", { status: 404, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
    return new Response(objekt.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*", ...packKopf(objekt) } });
  }
  const t = /^\/([a-z0-9]{1,24})\/kachel\/([a-z_]{1,32})\/(-?\d{1,7}_-?\d{1,7})\/(\d{1,10})-(\d{1,10})$/.exec(url.pathname);
  if (!t || request.method !== "GET") return null;
  const objekt = env.KACHELN && Object.hasOwn(karten, t[1]) ? await env.KACHELN.get(schluessel(t[1], t[4], t[2], t[3], t[5])) : null;
  if (!objekt) return new Response("Nicht gefunden", { status: 404, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  return new Response(objekt.body, {
    headers: { "Content-Type": "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*", ...packKopf(objekt) },
  });
}

// Die Teile aus einer Sammelzeile nach kacheln: "dim/x_z" -> Map Stelle -> Spalte, hoechstens bis SCHRITT.spalten verschiedene.
// paket: { spalten: Zahl bisher, bis: Nummer des letzten gelesenen Teils }. false: Das Paket ist voll, hier geht es spaeter weiter.
async function zeileLesen(daten, kacheln, texturen, paket) {
  const bytes = new Uint8Array(daten), sicht = new DataView(daten);
  let o = 0;
  while (o < bytes.length) {
    if (paket.spalten >= SCHRITT.spalten) return false;
    const zeit = sicht.getFloat64(o + 4, true), uuid = hex(bytes.subarray(o + 12, o + 28));
    const p = o + 29 + bytes[o + 28];
    const laenge = sicht.getUint32(p, true);
    const roh = await auspacken(bytes.subarray(p + 4, p + 4 + laenge));
    const r = new DataView(roh.buffer, roh.byteOffset);
    const kopfLaenge = r.getUint32(4, true);
    const kopf = JSON.parse(dec.decode(roh.subarray(8, 8 + kopfLaenge)));
    for (const t of kopf.tex) texturen.set(t[0], t);
    let q = 8 + kopfLaenge;
    for (const [dim, k] of Object.entries(kopf.n)) {
      let name = "", spalten = null;
      for (let j = 0; j < k; j++) {
        const x = r.getInt32(q + 4 * j, true), z = r.getInt32(q + 4 * (k + j), true);
        const hier = `${dim}/${x >> 8}_${z >> 8}`;
        if (hier !== name) {
          name = hier;
          spalten = kacheln.get(name);
          if (!spalten) kacheln.set(name, (spalten = new Map()));
        }
        const w = new Array(9);
        for (let e = 0; e < 3; e++) {
          w[e] = r.getUint16(q + 8 * k + 2 * (e * k + j), true);
          w[3 + e] = r.getInt16(q + 14 * k + 2 * (e * k + j), true);
          w[6 + e] = r.getUint32(q + 20 * k + 4 * (e * k + j), true);
        }
        const stelle = (z & 255) * 256 + (x & 255);
        if (!spalten.has(stelle)) paket.spalten++;
        spalten.set(stelle, { uuid, zeit, w });
      }
      q += 32 * k;
    }
    paket.bis = sicht.getUint32(o, true);
    o = p + 4 + laenge;
  }
  return true;
}

// Spalten (Stelle -> {uuid, zeit, w, grund}) zu Gliedern, eines je Spieler.
export async function gliederBauen(spalten, texturen) {
  const je = new Map();
  for (const [stelle, s] of spalten) {
    let g = je.get(s.uuid);
    if (!g) je.set(s.uuid, (g = { zeit: 0, liste: [] }));
    g.zeit = Math.max(g.zeit, s.zeit);
    g.liste.push([stelle, s]);
  }
  const stuecke = [], wer = [];
  for (const [uuid, g] of [...je].sort((a, b) => a[1].zeit - b[1].zeit)) {
    const k = g.liste.length, nummern = new Set();
    const koerper = new Uint8Array(30 * k), b = new DataView(koerper.buffer);
    g.liste.forEach(([stelle, s], j) => {
      b.setUint16(2 * j, stelle, true);
      b.setUint32(2 * k + 4 * j, s.grund, true);
      for (let e = 0; e < 3; e++) {
        nummern.add(s.w[e]);
        b.setUint16(6 * k + 2 * (e * k + j), s.w[e], true);
        b.setInt16(12 * k + 2 * (e * k + j), s.w[3 + e], true);
        b.setUint32(18 * k + 4 * (e * k + j), s.w[6 + e], true);
      }
    });
    const tex = [...nummern].map((n) => texturen.get(n)).filter(Boolean);
    const kopf = enc.encode(JSON.stringify({ tex, k }));
    const vorn = new Uint8Array(8);
    vorn.set([0x53, 0x32, 0x36, 0x45]);
    new DataView(vorn.buffer).setUint32(4, kopf.length, true);
    const glied = await packen(verbinden([vorn, kopf, koerper]));
    const laenge = new Uint8Array(4);
    new DataView(laenge.buffer).setUint32(0, glied.length, true);
    stuecke.push(laenge, glied);
    wer.push([uuid, g.zeit]);
  }
  return { bytes: verbinden(stuecke), wer };
}

// Eine Kachel wieder in Spalten zerlegen (zum Zusammenfassen). wer: je Glied [UUID, Zeit]. Mit passt(UUID, Stelle) bleiben
// Spalten weg (false) oder verlieren nur die Boeden in diesen Hoehen (Liste [von, bis]), und zwar bevor spaetere Glieder ueber fruehere gelegt werden.
export async function gliederLesen(bytes, wer, texturen, passt = null) {
  const spalten = new Map();
  let o = 0;
  for (let nr = 0; o < bytes.length; nr++) {
    const laenge = new DataView(bytes.buffer, bytes.byteOffset + o).getUint32(0, true);
    const roh = await auspacken(bytes.subarray(o + 4, o + 4 + laenge));
    const r = new DataView(roh.buffer, roh.byteOffset);
    const kopfLaenge = r.getUint32(4, true);
    const kopf = JSON.parse(dec.decode(roh.subarray(8, 8 + kopfLaenge)));
    for (const t of kopf.tex) if (!texturen.has(t[0])) texturen.set(t[0], t);
    const k = kopf.k, q = 8 + kopfLaenge;
    for (let j = 0; j < k; j++) {
      const w = new Array(9);
      for (let e = 0; e < 3; e++) {
        w[e] = r.getUint16(q + 6 * k + 2 * (e * k + j), true);
        w[3 + e] = r.getInt16(q + 12 * k + 2 * (e * k + j), true);
        w[6 + e] = r.getUint32(q + 18 * k + 4 * (e * k + j), true);
      }
      const bleibt = passt ? passt(wer[nr][0], r.getUint16(q + 2 * j, true)) : true;
      if (!bleibt) continue;
      if (bleibt !== true) for (let e = 0; e < 3; e++) if (w[e] && imBereich(bleibt, w[3 + e])) w[e] = w[3 + e] = w[6 + e] = 0;
      spalten.set(r.getUint16(q + 2 * j, true), { uuid: wer[nr][0], zeit: wer[nr][1], w, grund: r.getUint32(q + 2 * k + 4 * j, true) });
    }
    o += 4 + laenge;
  }
  return spalten;
}

export class Einbau {
  // opt: die geschuetzte Schicht (worker.js). wurzel: Praefix in R2; grenzen(): eigene Budgets; ohneHistorie;
  // zuletztGesehen(dim, name): was bei vollem Speicher zuerst geht; melden(nachricht): wer den neuen Stand erfaehrt.
  constructor(karte, opt = {}) {
    this.k = karte;
    this.opt = opt;
    this.sql = karte.sql;
    this.kette = Promise.resolve();
    this.fehl = { bis: 0, kacheln: new Set(), grund: "" };   // was sich im laufenden Paket nicht bauen liess
    this.rundeBis = 0;    // bis hierher wird ohne Pause weitergebaut, was danach kommt, wartet wieder
    this.summe = null;    // belegter Speicher in R2, siehe belegt()
    // zu_id, bis: der laufende Einbau (Sammelzeilen bis zu_id, Teile bis Nummer bis). b: bis hierher ist alles eingebaut.
    this.sql.exec("CREATE TABLE IF NOT EXISTS einbau (id INTEGER PRIMARY KEY, name TEXT NOT NULL, faellig INTEGER NOT NULL, zu_id INTEGER NOT NULL, bis INTEGER NOT NULL, b INTEGER NOT NULL, monat TEXT NOT NULL, schreiben INTEGER NOT NULL, tag TEXT NOT NULL, heute INTEGER NOT NULL)");
    // art: die Kartenart ("zertifikat"/"offen") aus KARTEN oder der Registry, fuer die Grenzen unten. Bleibt im Schlaf erhalten.
    if (!this.sql.exec("PRAGMA table_info(einbau)").toArray().some((c) => c.name === "art")) this.sql.exec("ALTER TABLE einbau ADD COLUMN art TEXT NOT NULL DEFAULT ''");
    // karten: wie viele Karten es gibt (fuer GESAMT). gefegt, fegeAb: wann zuletzt aufgeraeumt wurde und wo es weitergeht.
    for (const [name, art] of [["karten", "INTEGER NOT NULL DEFAULT 0"], ["gefegt", "INTEGER NOT NULL DEFAULT 0"], ["fegeAb", "TEXT NOT NULL DEFAULT ''"]]) {
      if (!this.sql.exec("PRAGMA table_info(einbau)").toArray().some((c) => c.name === name)) this.sql.exec(`ALTER TABLE einbau ADD COLUMN ${name} ${art}`);
    }
    // neu* gilt erst, wenn der ganze Einbau durch ist. vorher bleibt einen Stand lang liegen, fuer Seiten, die ihn gerade laden.
    this.sql.exec("CREATE TABLE IF NOT EXISTS kacheln (dim TEXT, name TEXT, v INTEGER NOT NULL, bytes INTEGER NOT NULL, wer TEXT NOT NULL, vorher INTEGER NOT NULL, vorherBytes INTEGER NOT NULL, neu INTEGER NOT NULL, neuBytes INTEGER NOT NULL, neuWer TEXT NOT NULL, neuKompakt INTEGER NOT NULL, PRIMARY KEY (dim, name)) WITHOUT ROWID");
    // Fassungen von vor dem Zusammenfassen: der aufgehobene alte Stand.
    this.sql.exec("CREATE TABLE IF NOT EXISTS alt (dim TEXT, name TEXT, v INTEGER, bytes INTEGER NOT NULL, wer TEXT NOT NULL, PRIMARY KEY (dim, name, v)) WITHOUT ROWID");
    // Gemeinsame Checkpoints fuer Karten ohne das getrennte S26-Archiv.
    this.sql.exec("CREATE TABLE IF NOT EXISTS karten_historie (stempel TEXT PRIMARY KEY, datum TEXT NOT NULL, dims TEXT NOT NULL) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS karten_historie_meta (id INTEGER PRIMARY KEY, geaendert INTEGER NOT NULL, letzter INTEGER NOT NULL)");
    const spalten = (t) => this.sql.exec(`PRAGMA table_info(${t})`).toArray().map((c) => c.name);
    if (!this.opt.ohneHistorie) {
      if (!spalten("karten_historie").includes("bytes")) this.sql.exec("ALTER TABLE karten_historie ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0");
      if (!spalten("karten_historie_meta").includes("warten")) this.sql.exec("ALTER TABLE karten_historie_meta ADD COLUMN warten INTEGER NOT NULL DEFAULT 0");
      this.sql.exec("CREATE TABLE IF NOT EXISTS karten_historie_lauf (id INTEGER PRIMARY KEY, stempel TEXT NOT NULL, zeit INTEGER NOT NULL, e INTEGER NOT NULL, dims TEXT NOT NULL, bytes INTEGER NOT NULL)");
    }
    this.sql.exec("INSERT OR IGNORE INTO karten_historie_meta (id, geaendert, letzter) VALUES (1, 0, 0)");
    this.s = this.sql.exec("SELECT * FROM einbau WHERE id = 1").toArray()[0];
    if (!this.s) {
      this.sql.exec("INSERT INTO einbau (id, name, faellig, zu_id, bis, b, monat, schreiben, tag, heute) VALUES (1, '', 0, 0, 0, 0, '', 0, '', 0)");
      this.s = this.sql.exec("SELECT * FROM einbau WHERE id = 1").one();
    }
  }

  get env() { return this.k.env; }

  // R2 ueber diese Huelle: Sie zaehlt die Zugriffe fuer die Messlatte (Home, docs/karten-zukunft), sonst nichts.
  get r2() {
    if (!this._r2 && this.env.KACHELN) {
      const b = this.env.KACHELN, mess = this.k.mess;
      this._r2 = {
        get: (...a) => { if (mess) mess.r2.lesen++; return b.get(...a); },
        put: (...a) => { if (mess) mess.r2.schreiben++; return b.put(...a); },
        delete: (...a) => { if (mess) mess.r2.loeschen++; return b.delete(...a); },
        list: (...a) => { if (mess) mess.r2.liste++; return b.list(...a); },
      };
    }
    return this._r2;
  }

  // Der Name der Karte kommt mit der ersten Verbindung und muss den Schlaf ueberleben.
  heisst(name, art = "", karten = 0) {
    if (name === this.s.name && (!art || art === this.s.art) && (!karten || karten === this.s.karten)) return;
    this.s.name = name;
    this.s.art = art || this.s.art;
    this.s.karten = karten || this.s.karten;
    this.sql.exec("UPDATE einbau SET name = ?, art = ?, karten = ? WHERE id = 1", this.s.name, this.s.art, this.s.karten);
  }

  // Wie lange vor dem Einbauen gesammelt wird. Ist heute schon viel geschrieben, laenger: Zu sehen ist es trotzdem sofort,
  // die Teile kommen ueber die Leitung. So reichen die Schreibaufrufe auch bei sehr vielen Spielern ueber den Tag.
  get takt() {
    const g = this.grenzen, heute = this.s.tag === new Date().toISOString().slice(0, 10) ? this.s.heute : 0;
    return this.art.ms * (heute > g.tag / 2 ? 6 : heute > g.tag / 4 ? 3 : 1);
  }

  // Der Anteil dieser Karte an einer gemeinsamen Grenze.
  anteil(eigen, gesamt) { return Math.min(eigen, Math.floor(gesamt / Math.max(1, this.s.karten))); }

  get karte() { return this.s.name; }

  get art() {
    const e = this.env;
    if (!e.KACHELN || !this.karte) return null;
    // Karten der Registry (src/karten.js) haben keinen Eintrag in EINBAU: Sie bekommen den Standard ohne Grundkarte.
    return JSON.parse(e.EINBAU || "{}")[this.karte] || { ms: 600000 };
  }

  schluessel(e, dim, name, v) {
    return schluessel(this.karte, e, dim, name, v, this.opt.wurzel);
  }

  get grenzen() {
    if (this.opt.grenzen) return this.opt.grenzen(this.karte);
    // Erst der beim letzten Kontakt gemerkte Wert (deckt Registry-Karten ab), dann KARTEN, sonst die strengere Test-Art.
    const art = this.s.art || JSON.parse(this.env.KARTEN || "{}")[this.karte] || "zertifikat";
    // R2_TEST gibt es nur lokal in .dev.vars und gilt nur fuer die Testkarte, um das Vollwerden nachzustellen.
    return art === "offen" && this.env.R2_TEST ? { ...R2_GRENZEN.offen, ...JSON.parse(this.env.R2_TEST) }
      : Object.fromEntries(Object.entries(R2_GRENZEN[art]).map(([was, n]) => [was, this.anteil(n, GESAMT[was])]));
  }

  gruss() {
    // Die Tabelle nur nach einer Aenderung lesen: Jeder Besucher braucht das, und gelesene Zeilen zaehlen (5 Mio. am Tag).
    this.staende ??= new Map(this.sql.exec("SELECT dim, name, v FROM kacheln WHERE v > 0").toArray().map((z) => [`${z.dim}/${z.name}`, z]));
    const k = {}, offen = this.k.verw.offeneKacheln();
    for (const [key, z] of this.staende) if (!offen.has(key)) (k[z.dim] ??= {})[z.name] = z.v;
    return { e: this.k.m.e, r: this.k.verw.v.r, b: this.s.b, k };
  }

  // Stunde fuer Stunde zurueck (zeitstrahl.js), nur wo EINBAU es sagt, nur die oeffentliche Schicht.
  get zeit() {
    if (this.opt.ohneHistorie || !this.art?.zeitstrahl) return null;
    return (this._zeit ??= new Zeitstrahl(this));
  }

  historieIntervall() {
    if (this.karte === "s26" || this.opt.ohneHistorie) return 0; // S26 hat sein eigenes Archiv.
    return this.art?.historie === "stunde" ? 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  }

  historieFaellig() {
    const z = this.zeit;
    if (z) {
      const wann = z.faellig();
      return wann ? Math.max(wann, z.pauseBis()) : 0;
    }
    const intervall = this.historieIntervall();
    if (!intervall) return 0;
    // Gefragt wird bei jedem Teil (wecker): gemerkt bis zur naechsten Aenderung, sonst kostet es Millionen gelesene Zeilen.
    this.historie ??= {
      ...this.sql.exec("SELECT geaendert, letzter, warten FROM karten_historie_meta WHERE id = 1").one(),
      lauf: this.sql.exec("SELECT 1 FROM karten_historie_lauf").toArray().length > 0,
    };
    const m = this.historie;
    if (m.lauf) return Math.max(1, m.warten);
    if (!m.geaendert || m.geaendert <= m.letzter) return 0;
    return Math.max(m.warten, (m.letzter || m.geaendert) + intervall);
  }

  // Ein Checkpoint kopiert alle Kacheln. Das geht in Schritten ueber mehrere Wecken: Je Wecken sind nur 50 Aufrufe erlaubt, und
  // was schon kopiert ist, merkt sich karten_historie_lauf. Scheitert ein Schritt, geht es erst nach einer Stunde weiter.
  async geschichteFaellig(jetzt = Date.now()) {
    const faellig = this.historieFaellig();
    // Solange die Verwaltung noch etwas loescht, entsteht keine Kopie davon.
    if (!faellig || jetzt < faellig || !this.env.KACHELN || this.k.verw.teileOffen() || this.k.verw.offeneKacheln().size) return;
    try {
      await this.geschichteSchritt(jetzt);
    } catch (fehler) {
      console.error("Geschichte:", fehler);
      if (this.zeit) return this.zeit.pause(jetzt + (fehler instanceof Voll ? WIEDER.voll : ZEIT.pauseMs), fehler);
      this.sql.exec("UPDATE karten_historie_meta SET warten = ? WHERE id = 1", jetzt + (fehler instanceof Voll ? WIEDER.voll : HISTORIE.pauseMs));
      this.historie = null;
    }
  }

  async geschichteSchritt(jetzt) {
    if (this.zeit) return this.zeit.schritt(jetzt);
    const karte = this.karte, e = this.k.m.e;
    let lauf = this.sql.exec("SELECT stempel, zeit, e, dims, bytes FROM karten_historie_lauf WHERE id = 1").toArray()[0];
    if (lauf && lauf.e !== e) lauf = null;                     // inzwischen geleert
    lauf ??= { stempel: new Date(jetzt).toISOString().replace(/[:.]/g, "-"), zeit: jetzt, e, dims: "{}", bytes: 0 };
    const dims = JSON.parse(lauf.dims);
    // Die Geschichte bekommt hoechstens die Haelfte der Schreibaufrufe: Der Einbau der Karte selbst geht vor.
    const g = this.grenzen, heute = new Date(jetzt).toISOString();
    if (!g || (this.s.tag === heute.slice(0, 10) && this.s.heute > g.tag / 2) || (this.s.monat === heute.slice(0, 7) && this.s.schreiben > g.monat / 2)) throw new Voll("Schreibgrenze der Geschichte");
    const offen = this.sql.exec("SELECT dim, name, v FROM kacheln WHERE v > 0 ORDER BY dim, name").toArray().filter((z) => dims[z.dim]?.t[z.name] === undefined);
    const jetztDran = offen.slice(0, HISTORIE.kacheln);
    let geschafft = 0, gepackt = 0;
    for (const z of jetztDran) {
      if (gepackt >= PACKEN.jeAufruf) break;
      geschafft++;
      const objekt = await this.r2.get(this.schluessel(e, z.dim, z.name, z.v));
      // 0: Die Kachel wurde eben ersetzt, der naechste Checkpoint hat sie wieder.
      const da = (dims[z.dim] ??= { t: {}, u: {} }).t;
      da[z.name] = 0;
      if (!objekt) continue;
      const inhalt = await kopie(objekt, this.env);
      gepackt += inhalt.roh;
      this.zaehlen(0);
      await this.r2.put(`gemeinschaft/${karte}/geschichte/${lauf.stempel}/kachel/${z.dim}/${z.name}`, inhalt.bytes, inhalt.angaben);
      da[z.name] = 1;
      lauf.bytes += inhalt.bytes.length;
    }
    if (this.k.m.e !== e) return;
    if (offen.length > geschafft) {
      this.sql.exec("INSERT OR REPLACE INTO karten_historie_lauf VALUES (1, ?, ?, ?, ?, ?)", lauf.stempel, lauf.zeit, e, JSON.stringify(dims), lauf.bytes);
      this.historie = null;
      return;
    }
    for (const [dim, d] of Object.entries(dims)) {
      for (const n of Object.keys(d.t)) if (!d.t[n]) delete d.t[n];
      if (!Object.keys(d.t).length) delete dims[dim];
    }
    const datum = new Date(lauf.zeit).toISOString().slice(0, 16).replace("T", " ");
    if (Object.keys(dims).length) {
      this.zaehlen(0);
      await this.r2.put(`gemeinschaft/${karte}/geschichte/${lauf.stempel}/index.json`, JSON.stringify({ stempel: lauf.stempel, datum, dims }), { httpMetadata: { contentType: "application/json" } });
    }
    this.k.ctx.storage.transactionSync(() => {
      if (Object.keys(dims).length) this.sql.exec("INSERT OR REPLACE INTO karten_historie (stempel, datum, dims, bytes) VALUES (?, ?, ?, ?)", lauf.stempel, datum, JSON.stringify(dims), lauf.bytes);
      this.sql.exec("DELETE FROM karten_historie_lauf");
      this.sql.exec("UPDATE karten_historie_meta SET letzter = ?, warten = 0 WHERE id = 1", lauf.zeit);
    });
    this.historie = null;
    // Nur die neuesten Checkpoints behalten, nach Anzahl und nach Groesse.
    let summe = 0;
    const weg = this.sql.exec("SELECT stempel, bytes, datum FROM karten_historie ORDER BY stempel DESC").toArray()
      .filter((z, i) => (summe += z.bytes) > this.anteil(HISTORIE.bytes, GESAMT.geschichte) && i > 0 || i >= HISTORIE.anzahl)
      .filter((z) => this.k.sicherung?.bis(Date.parse(z.datum.replace(" ", "T") + "Z")) !== false);
    for (const { stempel } of weg.slice(-2)) {
      let cursor;
      do {
        const seite = await this.r2.list({ prefix: `gemeinschaft/${karte}/geschichte/${stempel}/`, limit: 1000, cursor });
        if (seite.objects.length) await this.r2.delete(seite.objects.map((o) => o.key));
        cursor = seite.truncated ? seite.cursor : undefined;
      } while (cursor);
      this.sql.exec("DELETE FROM karten_historie WHERE stempel = ?", stempel);
    }
  }

  // Raeumt Dateien weg, die keiner mehr kennt: Bricht ein Einbau nach dem Schreiben ab, bleibt seine Datei sonst fuer immer liegen.
  async fegen(jetzt = Date.now()) {
    const s = this.s;
    if (!this.env.KACHELN || !this.karte || s.zu_id || this.k.verw.teileOffen() || jetzt - s.gefegt < FEGEN.alleMs) return 0;
    const e = this.k.m.e, wurzel = `${this.opt.wurzel || "gemeinschaft"}/${this.karte}/${e}/`, bekannt = new Set();
    for (const z of this.sql.exec("SELECT dim, name, v, vorher, neu FROM kacheln").toArray()) for (const v of [z.v, z.vorher, z.neu]) if (v) bekannt.add(this.schluessel(e, z.dim, z.name, v));
    for (const z of this.sql.exec("SELECT dim, name, v FROM alt").toArray()) bekannt.add(this.schluessel(e, z.dim, z.name, z.v));
    let ab = s.fegeAb.startsWith(wurzel) ? s.fegeAb : "", n = 0, fertig = !bekannt.size;   // leere Tabelle: lieber nichts anfassen
    for (let i = 0; i < FEGEN.seiten && !fertig; i++) {
      this.zaehlen(0);
      const seite = await this.r2.list({ prefix: wurzel, limit: 1000, ...(ab ? { startAfter: ab } : {}) });
      const weg = seite.objects.filter((o) => !bekannt.has(o.key) && o.uploaded && jetzt - o.uploaded.getTime() > FEGEN.jungMs).map((o) => o.key);
      if (weg.length) await this.r2.delete(weg);
      n += weg.length;
      fertig = !seite.truncated || !seite.objects.length;
      if (!fertig) ab = seite.objects.at(-1).key;
    }
    s.fegeAb = fertig ? "" : ab;
    if (fertig) s.gefegt = jetzt;
    this.sql.exec("UPDATE einbau SET gefegt = ?, fegeAb = ? WHERE id = 1", s.gefegt, s.fegeAb);
    if (n) console.log(`Aufgeraeumt: ${n} vergessene Datei(en) unter ${wurzel}`);
    return n;
  }

  // Was die Verwaltung aus einer Kachel nimmt, darf auch in der Geschichte nicht mehr stehen: Die Kopien dieser Kachel gehen ganz.
  async geschichteOhne(dim, name) {
    await this.zeit?.ohne(dim, name);
    if (!this.historieIntervall()) return;
    const weg = [], tun = [];
    for (const [tabelle, spalte] of [["karten_historie", "stempel"], ["karten_historie_lauf", "id"]]) {
      for (const z of this.sql.exec(`SELECT ${spalte} AS wo, stempel, dims FROM ${tabelle}`).toArray()) {
        const dims = JSON.parse(z.dims);
        if (dims[dim]?.t[name] === undefined) continue;
        weg.push(`gemeinschaft/${this.karte}/geschichte/${z.stempel}/kachel/${dim}/${name}`);
        delete dims[dim].t[name];
        if (!Object.keys(dims[dim].t).length) delete dims[dim];
        tun.push([`UPDATE ${tabelle} SET dims = ? WHERE ${spalte} = ?`, JSON.stringify(dims), z.wo]);
      }
    }
    if (!weg.length) return;
    await this.r2.delete(weg);                                 // Loeschen kostet bei R2 nichts
    this.k.ctx.storage.transactionSync(() => { for (const [befehl, ...werte] of tun) this.sql.exec(befehl, ...werte); });
  }

  faellig(zeit) {
    this.s.faellig = zeit;
    this.sql.exec("UPDATE einbau SET faellig = ? WHERE id = 1", zeit);
  }

  // Es liegt etwas in der SQLite: Sorgt dafuer, dass es irgendwann eingebaut wird.
  async vormerken() {
    if (!this.art || this.s.faellig) return;
    this.faellig(Date.now() + this.art.ms);
    await this.wecker();
  }

  // Es sammelt sich viel an: nicht die volle Zeit warten. Ein Warten an einer Grenze (laenger als art.ms) bleibt.
  draengt() {
    const jetzt = Date.now(), f = this.s.faellig;
    if (this.art && f > jetzt + 30000 && f <= jetzt + this.art.ms) this.faellig(jetzt + 30000);
  }

  async wecker() {
    const k = this.k;
    if (this.art && !this.s.faellig && (k.puffer.length || this.sql.exec("SELECT 1 FROM teile LIMIT 1").toArray().length)) this.faellig(Date.now() + this.takt);
    // protokollNeu haelt den Wecker wach, damit das Protokoll nicht mit dem Objekt einschlaeft (speichern.js).
    let zeit = Math.min(k.puffer.length || k.abgleich.neu.size || k.biome?.neu.size || k.saeulen?.neu.size || k.verw.protokollNeu ? Date.now() + k.buendelMs : Infinity, k.verw.weckzeit());
    // Das Alter je Chunk darf laenger warten (alter.js).
    if (k.alter.neu.size) zeit = Math.min(zeit, Math.max(Date.now() + k.buendelMs, k.alter.seit + ALTER_MS));
    if (this.art && this.s.faellig) zeit = Math.min(zeit, this.s.faellig);
    const historie = this.historieFaellig();
    if (historie) zeit = Math.min(zeit, Math.max(Date.now() + 15000, historie));
    const kopie = k.kopie?.faellig();
    if (kopie) zeit = Math.min(zeit, Math.max(Date.now() + 15000, kopie));
    if (zeit === Infinity) return;
    const gestellt = await k.ctx.storage.getAlarm();
    if (gestellt === null || gestellt > zeit) {
      k.verbrauch?.weckerGestellt();
      await k.ctx.storage.setAlarm(zeit);
    }
  }

  wennFaellig() {
    if (!this.art || !this.s.faellig || this.s.faellig > Date.now()) return;
    return this.nacheinander(() => this.schritt());
  }

  nacheinander(was) {
    const lauf = this.kette.then(was).finally(() => this.zaehlerSichern());
    this.kette = lauf.catch(() => {});
    return lauf;
  }

  // Nur fuer die Testkarte: alles gleich einbauen.
  async sofort() {
    if (!this.art) return { fehler: "kein Einbau" };
    for (let i = 0; i < 40; i++) {
      this.k.schreiben();
      const grund = await this.nacheinander(() => this.schritt());
      if (grund) return { fehler: grund, b: this.s.b };
      if (!this.s.zu_id && !this.k.puffer.length && !this.sql.exec("SELECT 1 FROM teile LIMIT 1").toArray().length) break;
    }
    return { eingebaut: this.s.b };
  }

  // Belegter Speicher aller Fassungen. Einmal je Wecken gezaehlt und mitgefuehrt, sonst liest jedes Schreiben alle Zeilen.
  belegt() {
    return (this.summe ??= this.sql.exec("SELECT COALESCE(SUM(bytes + vorherBytes + neuBytes), 0) + (SELECT COALESCE(SUM(bytes), 0) FROM alt) AS n FROM kacheln").one().n);
  }

  // Sorgt dafuer, dass noch so viele Bytes in R2 passen: erst die aeltesten aufgehobenen Staende weg, dann die vorherigen,
  // zuletzt die am laengsten unveraenderten Kacheln (dort gilt wieder die Grundkarte, bis jemand mit Mod vorbeikommt).
  // nicht: Kacheln ("dim/x_z"), die gar nicht angefasst werden. behalten: Kacheln, die nicht ganz wegfallen duerfen.
  // frei: Bytes, die mit diesem Schreiben ohnehin frei werden.
  async platz(bytes, { nicht = new Set(), behalten = new Set(), frei = 0 } = {}) {
    const g = this.grenzen;
    if (!g || this.belegt() - frei + bytes <= g.bytes) return;
    let zuviel = this.belegt() - frei + bytes - g.bytes + g.bytes * SCHRITT.luft;
    const e = this.k.m.e, weg = [], tun = [], vergessen = [];
    const durch = (abfrage, je) => {
      if (zuviel <= 0) return;
      const zeilen = this.sql.exec(abfrage).toArray();
      // Die geschuetzte Schicht raeumt zuerst, was lange niemand mehr gesehen hat.
      if (this.opt.zuletztGesehen && abfrage.includes("neu = 0 ORDER BY v")) {
        const gesehen = new Map(zeilen.map((z) => [z, this.opt.zuletztGesehen(z.dim, z.name)]));
        zeilen.sort((a, b) => gesehen.get(a) - gesehen.get(b) || a.v - b.v);
      }
      for (const z of zeilen) {
        if (zuviel <= 0) return;
        if (!nicht.has(`${z.dim}/${z.name}`)) je(z);
      }
    };
    const nimm = (z, v, n) => { weg.push(this.schluessel(e, z.dim, z.name, v)); zuviel -= n; };
    durch("SELECT dim, name, v, bytes FROM alt ORDER BY v", (z) => {
      nimm(z, z.v, z.bytes);
      tun.push(["DELETE FROM alt WHERE dim = ? AND name = ? AND v = ?", z.dim, z.name, z.v]);
    });
    durch("SELECT dim, name, vorher, vorherBytes FROM kacheln WHERE vorher > 0 ORDER BY vorher", (z) => {
      nimm(z, z.vorher, z.vorherBytes);
      tun.push(["UPDATE kacheln SET vorher = 0, vorherBytes = 0 WHERE dim = ? AND name = ?", z.dim, z.name]);
    });
    // Die am laengsten unveraenderten Kacheln sind echte Daten: Verlangt die Karte eine Sicherung, nur kopierte (sicherung.js).
    // Aufgehobene und vorherige Fassungen oben sind nie ein Verlust, der Inhalt steckt in der aktuellen Kachel.
    const geschuetzt = this.opt.wurzel === "geschuetzt";
    durch("SELECT dim, name, v, bytes FROM kacheln WHERE v > 0 AND neu = 0 ORDER BY v", (z) => {
      if (behalten.has(`${z.dim}/${z.name}`) || this.k.sicherung?.kachel(geschuetzt, e, z.v) === false) return;
      nimm(z, z.v, z.bytes);
      tun.push(["DELETE FROM kacheln WHERE dim = ? AND name = ?", z.dim, z.name]);
      vergessen.push(z);
    });
    if (weg.length) {
      for (let i = 0; i < weg.length; i += 1000) await this.r2.delete(weg.slice(i, i + 1000));   // Loeschen kostet bei R2 nichts
      this.k.ctx.storage.transactionSync(() => {
        for (const [befehl, ...werte] of tun) this.sql.exec(befehl, ...werte);
        for (const z of vergessen) this.k.abgleich.vergessenKachel(z.dim, ...z.name.split("_").map(Number));
        this.k.abgleich.speichern();
      });
      this.summe = null;
      this.staende = null;
      if (vergessen.length) console.warn(`Speicher knapp: ${vergessen.length} alte Kachel(n) entfernt`);
    }
    if (this.belegt() - frei + bytes > g.bytes) throw new Voll(this.k.sicherung?.pflicht ? "Speichergrenze (ohne Sicherung wird nichts geloescht)" : "Speichergrenze");
  }

  // Zaehlt EINEN schreibenden Aufruf, bevor er losgeht. Zaehlt eher zu viel als zu wenig.
  zaehlen(bytes) {
    const s = this.s, g = this.grenzen, jetzt = new Date().toISOString();
    if (s.monat !== jetzt.slice(0, 7)) { s.monat = jetzt.slice(0, 7); s.schreiben = 0; }
    if (s.tag !== jetzt.slice(0, 10)) { s.tag = jetzt.slice(0, 10); s.heute = 0; }
    if (!g || s.schreiben >= g.monat || s.heute >= g.tag) throw new Voll("Schreibgrenze");
    if (this.summe !== null) this.summe += bytes;
    s.schreiben++;
    s.heute++;
    this.zaehlerNeu = true;
  }

  // Eine Zeile je Schritt statt je Aufruf (speichern.js ruft das nach dem Wecken). Schlaeft das Objekt vorher ein, fehlen
  // hoechstens die Aufrufe dieses Schritts.
  zaehlerSichern() {
    if (!this.zaehlerNeu) return;
    this.zaehlerNeu = false;
    const s = this.s;
    this.sql.exec("UPDATE einbau SET monat = ?, schreiben = ?, tag = ?, heute = ? WHERE id = 1", s.monat, s.schreiben, s.tag, s.heute);
  }

  // Die Datendatei der Grundkarte, nur gelesen. null: Dort gibt es noch keine, oder die Karte hat keine (Registry-Karten).
  async grundkarte(dim, name) {
    if (!this.art.basis || istHoehle(dim)) return null;   // unter der Erde gibt es keine Grundkarte
    // Liegt die Grundkarte im selben Speicher (die Webseite reicht hd/daten/ von dort weiter), geht es ohne Umweg ueber die Webseite.
    const hier = this.art.basis.endsWith("/kacheln/hd/daten") ? await this.r2?.get(`hd/daten/${dim}/${name}.bin`) : null;
    if (hier) return this.grundkarteLesen(await auspacken(await hier.arrayBuffer()), dim, name);
    const antwort = await fetch(`${this.art.basis}/${dim}/${name}.bin?r=${Date.now()}`, { headers: { "User-Agent": "gemeinschaftskarte" }, signal: AbortSignal.timeout(15000) });
    if (antwort.status === 404) return null;
    if (!antwort.ok || (antwort.headers.get("Content-Type") || "").startsWith("text/")) throw new Error(`Grundkarte ${dim}/${name}: ${antwort.status}`);
    return this.grundkarteLesen(await auspacken(await antwort.arrayBuffer()), dim, name);
  }

  grundkarteLesen(roh, dim, name) {
    if (roh.length !== 8 * 3 * 65536) throw new Error(`Grundkarte ${dim}/${name}: ${roh.length} Bytes`);
    return new DataView(roh.buffer, roh.byteOffset);
  }

  // Ein Schritt: hoechstens SCHRITT.kacheln Kacheln. Zurueck: "" oder warum es gerade nicht (ganz) geht.
  async schritt() {
    const art = this.art, k = this.k, s = this.s, e = k.m.e;
    if (!art) return "";
    if (k.verw.teileOffen()) { this.faellig(Date.now() + 60000); return "Verwaltung laeuft"; }
    k.schreiben();
    try {
      // Das Paket: die aeltesten Teile, begrenzt nach Groesse und verschiedenen Spalten. Ein laufendes (zu_id) wird genauso
      // wieder gelesen; endet es jetzt woanders (ein Stand von vor diesen Grenzen), zaehlt nichts Halbes mehr.
      const kacheln = new Map(), texturen = new Map(), paket = { spalten: 0, bis: 0 };
      let zu = 0, summe = 0;
      for (const z of this.sql.exec("SELECT id, length(daten) AS n FROM teile WHERE id <= ? ORDER BY id", s.zu_id || Number.MAX_SAFE_INTEGER).toArray()) {
        if (zu && !s.zu_id && summe + z.n > SCHRITT.teilBytes) break;
        const alles = await zeileLesen(this.sql.exec("SELECT daten FROM teile WHERE id = ?", z.id).one().daten, kacheln, texturen, paket);
        zu = z.id;
        summe += z.n;
        if (!alles) break;
      }
      if (zu !== s.zu_id || paket.bis !== s.bis) {
        // Halb Fertiges gibt es nur, wenn ein Paket offen war; sonst bliebe es bei einem Lesen aller Kacheln je Paket.
        if (s.zu_id) {
          this.sql.exec("UPDATE kacheln SET neu = 0, neuBytes = 0, neuWer = '', neuKompakt = 0 WHERE neu > 0 AND neu != ?", paket.bis);
          this.summe = null;
        }
        this.sql.exec("UPDATE einbau SET zu_id = ?, bis = ? WHERE id = 1", zu, paket.bis);
        s.zu_id = zu;
        s.bis = paket.bis;
      }
      if (!zu) { this.faellig(0); return ""; }
      if (!this.rundeBis) this.rundeBis = k.m.nr;
      if (this.fehl.bis !== s.bis) this.fehl = { bis: s.bis, kacheln: new Set(), grund: "" };

      // Nur die Kacheln dieses Pakets lesen: Jede gelesene Zeile zaehlt gegen 5 Millionen am Tag.
      const stand = new Map();
      for (const key of kacheln.keys()) {
        const z = this.zeile(key);
        if (z) stand.set(key, z);
      }
      const offen = [...kacheln.keys()].filter((key) => stand.get(key)?.neu !== s.bis && !this.fehl.kacheln.has(key));
      const behalten = new Set(kacheln.keys());
      // Packen kostet Rechenzeit (packung.js): ist das Mass fuer dieses Wecken erreicht, geht es im naechsten weiter.
      let dran = 0;
      this.gepackt = 0;
      for (const key of offen.slice(0, SCHRITT.kacheln)) {
        if (this.gepackt >= PACKEN.jeAufruf) break;
        dran++;
        try {
          await this.kachelBauen(key, stand.get(key), kacheln.get(key), texturen, behalten, e);
        } catch (fehler) {
          if (fehler instanceof Voll) throw fehler;
          // Eine kaputte oder unerreichbare Kachel haelt die anderen nicht auf: ihre Spalten bleiben liegen.
          console.error("Einbau", key, fehler);
          this.summe = null;                      // vielleicht gezaehlt, aber nicht geschrieben
          this.fehl.kacheln.add(key);
          this.fehl.grund = String((fehler && fehler.message) || fehler);
        }
        if (k.m.e !== e) return "";               // inzwischen geleert
      }
      if (offen.length > dran) { this.faellig(Date.now() + 1000); return ""; }
      return await this.abschliessen(e, kacheln);
    } catch (fehler) {
      const voll = fehler instanceof Voll;
      console.error("Einbau:", fehler);
      this.summe = null;
      this.rundeBis = 0;
      this.faellig(Date.now() + (voll ? WIEDER.voll : WIEDER.fehler));
      return String((fehler && fehler.message) || fehler);
    }
  }

  zeile(key) {
    const [dim, name] = key.split("/");
    return this.sql.exec("SELECT * FROM kacheln WHERE dim = ? AND name = ?", dim, name).toArray()[0];
  }

  // Die neuen Spalten einer Kachel an ihren Stand in R2 anhaengen. Gueltig wird er erst mit abschliessen().
  async kachelBauen(key, da, spalten, texturen, behalten, e) {
    const s = this.s, [dim, name] = key.split("/");
    const [grund, objekt] = await Promise.all([this.grundkarte(dim, name), da?.v ? this.r2.get(this.schluessel(e, dim, name, da.v)) : null]);
    for (const [i, sp] of spalten) {
      sp.grund = grund ? grundzahl(grund.getUint16(2 * i, true), grund.getUint16(2 * (65536 + i), true), grund.getUint16(2 * (131072 + i), true),
        grund.getInt16(2 * (196608 + i), true), grund.getInt16(2 * (262144 + i), true), grund.getInt16(2 * (327680 + i), true)) : LEER;
    }
    let alt = objekt ? await lesen(objekt, true) : new Uint8Array(0);
    let wer = da?.v && objekt ? JSON.parse(da.wer) : [];
    const bisher = alt, bisherWer = wer;
    let neu = await gliederBauen(spalten, texturen), kompakt = 0;
    const g = this.grenzen, knapp = !!g && this.belegt() > g.bytes * SCHRITT.knapp;
    if (alt.length && (knapp || alt.length + neu.bytes.length > SCHRITT.kompaktBytes || wer.length + neu.wer.length > SCHRITT.kompaktGlieder)) {
      const alles = await gliederLesen(alt, wer, texturen);
      for (const [i, sp] of spalten) { alles.delete(i); alles.set(i, sp); }
      neu = await gliederBauen(alles, texturen);
      alt = new Uint8Array(0);
      wer = [];
      kompakt = knapp ? 2 : 1;                    // 2: die alte Fassung nicht aufheben
    }
    const inhalt = verbinden([alt, neu.bytes]);
    if (this.k.m.e !== e) return;
    const ablage = ablegen(inhalt, this.env, true);
    this.gepackt = (this.gepackt || 0) + ablage.roh;
    await this.platz(ablage.bytes.length, { behalten });
    this.zaehlen(ablage.bytes.length);
    await this.r2.put(this.schluessel(e, dim, name, s.bis), ablage.bytes, ablage.angaben);
    if (this.k.mess) this.k.mess.einbauKacheln++;
    // Der Zeitstrahl darf den Einbau nie aufhalten.
    try { await this.zeit?.merken(dim, name, s.bis, spalten, bisher, bisherWer, texturen); } catch (fehler) { console.error("Zeitstrahl", key, fehler); }
    this.sql.exec(`INSERT INTO kacheln VALUES (?1, ?2, 0, 0, '[]', 0, 0, ?3, ?4, ?5, ?6)
      ON CONFLICT DO UPDATE SET neu = ?3, neuBytes = ?4, neuWer = ?5, neuKompakt = ?6`, dim, name, s.bis, ablage.bytes.length, JSON.stringify(wer.concat(neu.wer)), kompakt);
  }

  // Alles geschrieben: in einem Zug gueltig machen und die eingebauten Teile loeschen. Was zu einer Kachel gehoert, die sich
  // nicht bauen liess, bleibt an seiner Stelle liegen (bis zu AUFHEBEN_MS alt), in der Reihenfolge von vorher.
  async abschliessen(e, kacheln) {
    const k = this.k, s = this.s, art = this.art, bis = s.bis;
    const zurueck = this.fehl.kacheln, grund = this.fehl.grund, verloren = new Set(), ablauf = Date.now() - AUFHEBEN_MS;
    const faelltWeg = zurueck.size ? (uuid, dim, x, z, zeit) => {
      const key = `${dim}/${x >> 8}_${z >> 8}`;
      if (!zurueck.has(key)) return true;
      if (zeit >= ablauf) return false;
      verloren.add(key);
      return true;
    } : null;
    const zeilen = [];
    let raus = 0, erste = 0;
    for (const { id } of this.sql.exec("SELECT id FROM teile WHERE id <= ? ORDER BY id", s.zu_id).toArray()) {
      const r = await filtern(this.sql.exec("SELECT daten FROM teile WHERE id = ?", id).one().daten, faelltWeg, bis);
      raus += r.raus;
      erste ||= r.erste;
      if (r.anders) zeilen.push([id, r.daten]);
    }
    if (k.m.e !== e) return "";
    // Zusehende behalten alle Teile nach b: Was liegen bleibt, steckt noch in keiner Kachel.
    const b = erste ? Math.min(bis, erste - 1) : bis;
    const geaendert = {}, weg = [], neueStaende = [];
    let mehr = 0;
    k.schreiben();
    k.ctx.storage.transactionSync(() => {
      const offen = k.verw.offeneKacheln();
      for (const key of kacheln.keys()) {
        const z = this.zeile(key);
        if (z?.neu !== bis) continue;
        neueStaende.push([key, { dim: z.dim, name: z.name, v: z.neu }]);
        if (!offen.has(`${z.dim}/${z.name}`)) (geaendert[z.dim] ??= {})[z.name] = z.neu;
        if (z.vorher) weg.push(this.schluessel(e, z.dim, z.name, z.vorher));
        const aufheben = z.neuKompakt === 1 && z.v, verwerfen = z.neuKompakt === 2 && z.v;
        if (aufheben) this.sql.exec("INSERT OR REPLACE INTO alt VALUES (?, ?, ?, ?, ?)", z.dim, z.name, z.v, z.bytes, z.wer);
        if (verwerfen) weg.push(this.schluessel(e, z.dim, z.name, z.v));
        const davor = !aufheben && !verwerfen;
        // Was jetzt wegfaellt: der vorherige Stand, und der bisherige, wenn er nicht aufgehoben wird.
        mehr -= z.vorherBytes + (verwerfen ? z.bytes : 0);
        this.sql.exec("UPDATE kacheln SET v = neu, bytes = neuBytes, wer = neuWer, vorher = ?, vorherBytes = ?, neu = 0, neuBytes = 0, neuWer = '', neuKompakt = 0 WHERE dim = ? AND name = ?",
          davor ? z.v : 0, davor ? z.bytes : 0, z.dim, z.name);
      }
      for (const [id, daten] of zeilen) {
        if (daten.length) this.sql.exec("UPDATE teile SET daten = ? WHERE id = ?", daten.buffer, id);
        else this.sql.exec("DELETE FROM teile WHERE id = ?", id);
      }
      for (const key of verloren) {
        const [dim, name] = key.split("/");
        k.abgleich.vergessenKachel(dim, ...name.split("_").map(Number));
      }
      k.abgleich.speichern();
      k.m.bytes = Math.max(0, k.m.bytes - raus);
      this.sql.exec("UPDATE meta SET bytes = ? WHERE id = 1", k.m.bytes);
      this.sql.exec("UPDATE einbau SET zu_id = 0, bis = 0, b = ? WHERE id = 1", b);
    });
    for (const [key, z] of neueStaende) this.staende?.set(key, z);
    s.b = b;
    s.zu_id = 0;
    s.bis = 0;
    if (this.summe !== null) this.summe += mehr;
    this.fehl = { bis: 0, kacheln: new Set(), grund: "" };
    if (Object.values(geaendert).some((k) => Object.keys(k).length)) {
      // Der erste Checkpoint zaehlt ab der ersten Aenderung: Sonst schoebe ihn jede weitere vor sich her.
      this.sql.exec("UPDATE karten_historie_meta SET geaendert = ?1, letzter = CASE WHEN letzter = 0 THEN ?1 - 1 ELSE letzter END WHERE id = 1", Date.now());
      this.historie = null;
    }
    // Laeuft gerade ein Auftrag der Verwaltung, kann in diesen Kacheln stehen, was weg soll: nichts nennen, danach laden alle neu.
    if (!k.verw.teileOffen()) this.nennen(geaendert);
    if (weg.length) await this.r2.delete(weg);   // Loeschen kostet bei R2 nichts
    const liegt = (ab) => this.sql.exec("SELECT 1 FROM teile WHERE bis > ? LIMIT 1", ab).toArray().length > 0;
    // Ohne Pause weiter nur, was beim Beginn schon dalag. Was seither dazukam, sammelt sich wieder art.ms lang: Sonst wuerde bei
    // Dauerbetrieb alle paar Sekunden dieselbe Kachel neu geschrieben und das Tageskontingent waere bald aufgebraucht.
    if (bis < this.rundeBis && kacheln.size > zurueck.size && liegt(bis)) this.faellig(Date.now() + 1000);
    else {
      this.rundeBis = 0;
      this.faellig(liegt(0) ? Date.now() + (zurueck.size ? WIEDER.fehler : art.ms) : 0);
    }
    return zurueck.size ? `${zurueck.size} Kachel(n) zurueckgestellt: ${grund}` : "";
  }

  // Neue Staende an alle, die zusehen.
  nennen(geaendert) {
    const k = this.k, nachricht = { e: k.m.e, r: k.verw.v.r, b: this.s.b, k: geaendert };
    if (this.opt.melden) this.opt.melden(nachricht);
    else for (const ws of k.zuseher()) { try { ws.send(JSON.stringify(nachricht)); } catch {} }
  }

  // Fuer die Verwaltung: Welche Kacheln ("dim/x_z") ein Auftrag anfassen muss. Ein halb fertiger Einbau faengt danach von vorn an.
  betroffen(auftrag, nur = null) {
    if (!this.env.KACHELN || !this.karte) return [];
    const g = auftrag.gebiet || auftrag.altdaten, treffer = new Set();
    const passt = (z, ...wer) => {
      if (!g) return wer.some((w) => w && w.includes(`"${auftrag.uuid}"`));
      const [tx, tz] = z.name.split("_").map(Number);
      return ohneHoehle(z.dim) === g.dim && !!trifft(g, z.dim) && tx * 256 <= g.x2 && tx * 256 + 255 >= g.x1 && tz * 256 <= g.z2 && tz * 256 + 255 >= g.z1
        && (!nur || nur(z.dim, tx, tz));
    };
    for (const z of this.sql.exec("SELECT dim, name, wer, neuWer FROM kacheln").toArray()) if (passt(z, z.wer, z.neuWer)) treffer.add(`${z.dim}/${z.name}`);
    for (const z of this.sql.exec("SELECT dim, name, wer FROM alt").toArray()) if (passt(z, z.wer)) treffer.add(`${z.dim}/${z.name}`);
    // Loeschzone "karte": Alte Staende bleiben, also auch ihre Kacheln unberuehrt.
    const alte = auftrag.gebiet?.modus !== "karte";
    for (const z of (alte && this.zeit?.eintraege()) || []) if (passt(z, z.wer)) treffer.add(`${z.dim}/${z.name}`);
    // Kacheln, die es nur noch in der Geschichte gibt.
    if (g && alte && this.historieIntervall()) {
      for (const z of this.sql.exec("SELECT dims FROM karten_historie UNION ALL SELECT dims FROM karten_historie_lauf").toArray()) {
        for (const [dim, d] of Object.entries(JSON.parse(z.dims))) for (const name of Object.keys(d.t)) if (passt({ dim, name })) treffer.add(`${dim}/${name}`);
      }
    }
    this.k.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE kacheln SET neu = 0, neuBytes = 0, neuWer = '', neuKompakt = 0 WHERE neu > 0");
      this.sql.exec("UPDATE einbau SET zu_id = 0, bis = 0 WHERE id = 1");
    });
    Object.assign(this.s, { zu_id: 0, bis: 0 });
    return [...treffer];
  }

  // Fuer die Verwaltung: Eine Kachel ohne die Spalten, fuer die weg(UUID, dim, x, z) gilt, als neuen Stand schreiben. Alle
  // anderen Fassungen dieser Kachel werden geloescht, auch die aufgehobenen. Ist fuers Schreiben kein Platz mehr, verschwindet bei
  // einem Gebiet lieber die ganze Kachel, beim Zuruecknehmen wartet der Auftrag.
  async kachelSaeubern(kachel, weg, gebiet, geschichte = true) {
    const [dim, name] = kachel.split("/"), [tx, tz] = name.split("_").map(Number);
    const e = this.k.m.e, R2 = this.r2;
    const da = this.sql.exec("SELECT * FROM kacheln WHERE dim = ? AND name = ?", dim, name).toArray()[0];
    const fassungen = this.sql.exec("SELECT v, wer, bytes FROM alt WHERE dim = ? AND name = ? ORDER BY v", dim, name).toArray();
    // Was diese Kachel heute belegt, wird mit dem neuen Stand frei.
    const frei = fassungen.reduce((n, f) => n + f.bytes, 0) + (da ? da.bytes + da.vorherBytes + da.neuBytes : 0);
    if (da?.v) fassungen.push({ v: da.v, wer: da.wer });
    const spalten = new Map(), texturen = new Map();
    const passt = (uuid, stelle) => {
      const t = weg(uuid, dim, tx * 256 + (stelle & 255), tz * 256 + (stelle >> 8));
      return t === true ? false : t || true;
    };
    for (const f of fassungen) {
      const objekt = await R2.get(this.schluessel(e, dim, name, f.v));
      if (!objekt) continue;
      for (const [i, sp] of await gliederLesen(await lesen(objekt), JSON.parse(f.wer), texturen, passt)) { spalten.delete(i); spalten.set(i, sp); }
    }
    let v = 0, neu = null;
    if (spalten.size) {
      neu = await gliederBauen(spalten, texturen);
      try {
        await this.platz(neu.bytes.length, { nicht: new Set([kachel]), frei });
        this.zaehlen(neu.bytes.length);
        v = ++this.k.m.nr;
        this.sql.exec("UPDATE meta SET nr = ? WHERE id = 1", v);
        await R2.put(this.schluessel(e, dim, name, v), neu.bytes);
      } catch (fehler) {
        if (!(fehler instanceof Voll) || !gebiet) throw fehler;
        v = 0;
      }
    }
    this.k.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM alt WHERE dim = ? AND name = ?", dim, name);
      this.sql.exec("DELETE FROM kacheln WHERE dim = ? AND name = ?", dim, name);
      if (v) this.sql.exec("INSERT INTO kacheln VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, '', 0)", dim, name, v, neu.bytes.length, JSON.stringify(neu.wer));
    });
    this.summe = null;
    this.staende = null;
    const bleibt = v ? this.schluessel(e, dim, name, v) : "";
    const loeschen = new Set();
    for (const alt of [...fassungen.map((f) => f.v), da?.vorher, da?.neu]) if (alt) loeschen.add(this.schluessel(e, dim, name, alt));
    try {
      this.zaehlen(0);
      const liste = await R2.list({ prefix: this.schluessel(e, dim, name, "") });
      for (const o of liste.objects) loeschen.add(o.key);
    } catch (fehler) {
      if (!(fehler instanceof Voll)) throw fehler;
    }
    loeschen.delete(bleibt);
    if (loeschen.size) await R2.delete([...loeschen]);
    if (geschichte) await this.geschichteOhne(dim, name);
    return v;
  }

  // Nur fuer die Testkarte: alle Kacheln weg. Die Zaehler bleiben, sie gelten fuer den Monat.
  leeren() {
    return this.nacheinander(async () => {
      const e = this.k.m.e, weg = [];
      for (const z of this.sql.exec("SELECT dim, name, v, vorher, neu FROM kacheln").toArray()) {
        for (const v of new Set([z.v, z.vorher, z.neu])) if (v) weg.push(this.schluessel(e, z.dim, z.name, v));
      }
      for (const z of this.sql.exec("SELECT dim, name, v FROM alt").toArray()) weg.push(this.schluessel(e, z.dim, z.name, z.v));
      if (this.env.KACHELN) for (let i = 0; i < weg.length; i += 1000) await this.r2.delete(weg.slice(i, i + 1000));
      this.staende = null;
      await this.zeit?.leeren();
      this.sql.exec("DELETE FROM kacheln");
      this.sql.exec("DELETE FROM alt");
      this.sql.exec("UPDATE einbau SET faellig = 0, zu_id = 0, bis = 0, b = 0 WHERE id = 1");
      Object.assign(this.s, { faellig: 0, zu_id: 0, bis: 0, b: 0 });
      Object.assign(this, { rundeBis: 0, summe: null, fehl: { bis: 0, kacheln: new Set(), grund: "" } });
    });
  }
}
