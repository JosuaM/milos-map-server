// Spielersuche und Clan-Liste (Home, docs/karten-zukunft/anforderungen.md §24.3):
//   GET /<karte>/spielersuche?q=<3 bis 16 Zeichen>  -> {"treffer":[{name,uuid,clan:{tag,farbe}|null,insel,gespielt,link}],"quelle":"ok"|"nicht_erreichbar","weitersuchen"?}
//   GET /<karte>/clans                              -> {"clans":[{tag,name,farbe}],"quelle":"ok"|"nicht_erreichbar"}
// Gefragt wird nur die oeffentliche Schnittstelle, die SPIELERQUELLE je Karte nennt ("api", sonst gar nichts), nur auf eine
// Suche hin, mit Zwischenspeicher und Bremse. Von dort kommen nur Name, UUID, Clan-Tag und Farbe weiter (keine Spielzeiten).
// Lehnt die Quelle ab (403, 429), wird sie eine Stunde lang nicht mehr gefragt: keine Sperren umgehen.
// "insel" kommt nur aus einer oeffentlich lesbaren Mitgliederliste (MITGLIEDER mit "quelle"), nie aus der Verwaltung der Karte.
import { oeffentlicheMitglieder, uuidNormal } from "./beitritt.js";
import { jsonBis } from "./bytes.js";
import { abfragequelle, spielerquelle } from "./spielerquelle.js";

const SUCHE_MS = 10 * 60_000;          // eine Suche so lange nicht erneut fragen
const CLANS_FRISCH_MS = 6 * 3_600_000; // Clan-Liste so lange gilt als frisch
const CLANS_ALT_S = 7 * 86_400;        // und so lange als Ersatz, wenn die Quelle fehlt
const TREFFER = 20, CLAN_SEITEN = 20, JE_SEITE = 100, ANTWORT_MAX = 512 * 1024;
const NACHFRAGEN = 3;
const OHNE_FARBE = "#aaaaaa";          // das Grau des Spiels, fuer Clans ohne eigene Farbe
const NAME = /^[.*]?[A-Za-z0-9_]{1,16}$/;

const speicher = new Map();            // Schluessel -> { bis, wert } (je Isolate; dazu der Cache von Cloudflare)
const eimer = new Map();               // Absender-IP -> { seit, n }
let abrufe = { seit: 0, n: 0 }, pauseBis = 0;

export function zuruecksetzen() { speicher.clear(); eimer.clear(); abrufe = { seit: 0, n: 0 }; pauseBis = 0; }

const KOPF = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" };
const antwort = (daten, status = 200, sekunden = 0) =>
  new Response(JSON.stringify(daten), { status, headers: { ...KOPF, "Cache-Control": sekunden ? `public, max-age=${sekunden}` : "no-store" } });

function zuOft(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "?", jetzt = Date.now();
  if (eimer.size > 2000) eimer.clear();
  let e = eimer.get(ip);
  if (!e || jetzt - e.seit >= 60_000) eimer.set(ip, (e = { seit: jetzt, n: 0 }));
  return ++e.n > 30;
}

// Ein Abruf der Quelle, oder null. Hoechstens 60 je Minute und Isolate, egal wie viele fragen.
async function abrufen(basis, weg, eingabe) {
  const jetzt = Date.now();
  if (jetzt < pauseBis) return null;
  if (jetzt - abrufe.seit >= 60_000) abrufe = { seit: jetzt, n: 0 };
  if (++abrufe.n > 60) return null;
  try {
    const url = `${basis.replace(/\/$/, "")}/${weg}?input=${encodeURIComponent(JSON.stringify({ json: eingabe }))}`;
    const a = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "Karten-Server (Spielersuche)" }, signal: AbortSignal.timeout(5000) });
    if (a.status === 403 || a.status === 429) { pauseBis = jetzt + 3_600_000; return null; }
    if (!a.ok) throw new Error("Status " + a.status);
    const daten = (await jsonBis(a, ANTWORT_MAX))?.result?.data?.json;
    if (!Array.isArray(daten?.items)) throw new Error("unbekanntes Format");
    return daten;
  } catch {
    pauseBis = jetzt + 60_000;
    return null;
  }
}

// Zwischenspeicher: im Isolate, und wenn es ihn gibt im Cache von Cloudflare (ueberlebt das Isolate).
async function gemerkt(ursprung, schluessel) {
  const hier = speicher.get(schluessel);
  if (hier && Date.now() < hier.bis) return hier.wert;
  try {
    const a = await globalThis.caches?.default.match(new Request(`${ursprung}/_zwischen/${schluessel}`));
    return a ? await a.json() : null;
  } catch { return null; }
}

async function merken(ursprung, schluessel, wert, sekunden) {
  if (speicher.size >= 300) speicher.delete(speicher.keys().next().value);
  speicher.set(schluessel, { bis: Date.now() + sekunden * 1000, wert });
  try {
    await globalThis.caches?.default.put(new Request(`${ursprung}/_zwischen/${schluessel}`),
      new Response(JSON.stringify(wert), { headers: { "Cache-Control": `max-age=${sekunden}` } }));
  } catch {}
}

const sauber = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f§]/g, "").trim().slice(0, max) : "");
const farbe = (n) => (Number.isInteger(n) && n >= 0 && n <= 0xffffff ? "#" + n.toString(16).padStart(6, "0") : OHNE_FARBE);
const uuidLang = (v) => {
  const u = uuidNormal(v);
  return /^[0-9a-f]{32}$/.test(u) ? `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}` : null;
};
const clanAus = (c) => {
  const tag = sauber(c?.tag, 8);
  return tag ? { tag, farbe: farbe(c.clanTagForegroundColor) } : null;
};

async function spielerFragen(basis, ursprung, q) {
  const schluessel = `suche/${encodeURIComponent(basis)}/${q.toLowerCase()}`;
  const alt = await gemerkt(ursprung, schluessel);
  if (alt) return alt;
  const daten = await abrufen(basis, "players.search", { query: q, limit: TREFFER });
  if (!daten) return null;
  const spieler = daten.items.slice(0, TREFFER)
    .map((p) => ({ name: typeof p?.name === "string" && NAME.test(p.name) ? p.name : "", uuid: uuidLang(p?.uuid), clan: clanAus(p?.clan) }))
    .filter((p) => p.name);
  const wert = { spieler };
  await merken(ursprung, schluessel, wert, SUCHE_MS / 1000);
  return wert;
}

async function suchen(env, karte, url, request) {
  const q = url.searchParams.get("q") || "";
  if (q.length < 3 || !NAME.test(q)) return antwort({ fehler: "eingabe" }, 400);
  if (zuOft(request)) return antwort({ treffer: [], quelle: "nicht_erreichbar", fehler: "zu_oft" }, 429);
  const basis = abfragequelle(env, karte);
  const [fremd, liste] = await Promise.all([basis ? spielerFragen(basis, url.origin, q) : null, oeffentlicheMitglieder(env, karte)]);
  const profil = spielerquelle(env, karte)?.profil;
  const klein = q.toLowerCase();
  const insel = liste?.personen || new Map();
  const treffer = [], gesehen = new Set();
  for (const p of fremd?.spieler || []) {
    const u = uuidNormal(p.uuid);
    if (u) gesehen.add(u);
    treffer.push({ name: p.name, uuid: p.uuid, clan: p.clan, insel: insel.has(u), gespielt: true,
      link: profil && p.uuid ? profil.replace("{uuid}", p.uuid) : null });
  }
  // Eigene Mitglieder, die nicht unter den ersten Treffern der Quelle sind. Bis zu drei werden einzeln nachgefragt, damit
  // ihr Clan-Tag nicht fehlt. Findet sich nichts, bleibt offen, ob sie dort gespielt haben.
  const fehlen = [...insel].filter(([u, person]) => !gesehen.has(u) && NAME.test(person.name) && person.name.toLowerCase().includes(klein));
  const einzeln = await Promise.all(fehlen.map(async ([u, person], i) =>
    (fremd && i < NACHFRAGEN ? (await spielerFragen(basis, url.origin, person.name))?.spieler.find((p) => uuidNormal(p.uuid) === u) : null)));
  fehlen.forEach(([u, person], i) => {
    const p = einzeln[i], uuid = uuidLang(u);
    treffer.push(p
      ? { name: p.name, uuid, clan: p.clan, insel: true, gespielt: true, link: profil ? profil.replace("{uuid}", uuid) : null }
      : { name: person.name, uuid, clan: null, insel: true, gespielt: null, link: basis ? `https://namemc.com/profile/${uuid}` : null });
  });
  const rang = (t) => (t.name.toLowerCase() === klein ? 0 : t.insel ? 1 : t.name.toLowerCase().startsWith(klein) ? 2 : 3);
  treffer.sort((a, b) => rang(a) - rang(b) || a.name.localeCompare(b.name));
  const ok = !basis || !!fremd;
  const daten = { treffer: treffer.slice(0, TREFFER), quelle: ok ? "ok" : "nicht_erreichbar" };
  // Wer dort nie gespielt hat, steht nur in oeffentlichen Listen: dorthin nur ein Link.
  if (basis && !treffer.some((t) => t.name.toLowerCase() === klein)) daten.weitersuchen = `https://namemc.com/search?q=${encodeURIComponent(q)}`;
  return antwort(daten, 200, ok ? 120 : 0);
}

async function clans(env, karte, url, request) {
  if (zuOft(request)) return antwort({ clans: [], quelle: "nicht_erreichbar", fehler: "zu_oft" }, 429);
  const basis = abfragequelle(env, karte);
  if (!basis) return antwort({ clans: [], quelle: "ok" }, 200, 3600);
  const schluessel = `clans/${encodeURIComponent(basis)}`;
  const alt = await gemerkt(url.origin, schluessel);
  if (alt && Date.now() - alt.zeit < CLANS_FRISCH_MS) return antwort({ clans: alt.clans, quelle: "ok" }, 200, 3600);
  const liste = [];
  let vollstaendig = false;
  for (let page = 1; page <= CLAN_SEITEN; page++) {
    const daten = await abrufen(basis, "clans.search", { query: "", page, limit: JE_SEITE });
    if (!daten) break;
    for (const c of daten.items.slice(0, JE_SEITE)) {
      const tag = sauber(c?.tag, 8);
      if (tag) liste.push({ tag, name: sauber(c.name, 40), farbe: farbe(c.clanTagForegroundColor) });
    }
    if (!daten.pagination?.hasMore || page === CLAN_SEITEN) { vollstaendig = true; break; }
  }
  if (!vollstaendig) return antwort({ clans: alt?.clans || [], quelle: "nicht_erreichbar" });
  await merken(url.origin, schluessel, { zeit: Date.now(), clans: liste }, CLANS_ALT_S);
  return antwort({ clans: liste, quelle: "ok" }, 200, 3600);
}

export function spielerWege(env, karte, was, url, request) {
  return was === "clans" ? clans(env, karte, url, request) : suchen(env, karte, url, request);
}
