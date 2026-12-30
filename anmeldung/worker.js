// Server der Inselkarte (Cloudflare Worker): Discord-Login, eigene Marker-Namen, Dorfplan/Schlossplan und Aufgaben-Marker.
// Einrichtung: siehe ANLEITUNG.md. Geheimnisse stehen nur in den Worker-Einstellungen, nie in dieser Datei.
// Variablen: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SESSION_SECRET, SITE_URL (volle Adresse von map.html),
// Angemeldet wird nur mit Discord. Die Rollen Admin, Mod und Supporter auf dem Discord-Server (stab) oeffnen die Verwaltung:
//            STAB_ROLLEN (freiwillig, "admin=<Rollen-ID>,mod=<ID>,support=<ID>"), GITHUB_TOKEN (Secret, darf nur dieses Repo
//            lesen und schreiben; ohne ihn kann die Verwaltung keine Dateien speichern), GITHUB_REPO
// Fuer die geschuetzte Karte (Kartenserver, server-karte), alles freiwillig:
//            TICKET_SECRET (dasselbe wie im Kartenserver; ohne gibt es keine Tickets), DISCORD_GUILD_ID (ID des Discord-Servers:
//            dann bekommen alle Mitglieder des Servers ein Ticket, sonst nur wer in members.json steht),
//            TICKET_KARTEN (Vorgabe "s26"), AUFGABEN_UMGEZOGEN="1" (Aufgaben sind im Kartenserver: hier nur noch lesen)
//            WEITERE_SEITEN (weitere Adressen der Webseite, mit Komma getrennt; sonst keine)
// Speicher:  KV-Namensraum mit der Bindung NAMES (Namen, Plaene, Aufgaben, Bilder, Bearbeiter-Liste)
import { summen } from "./werte.js";

const MARKER_FILES = [["markers.js"]];
const SESSION_DAYS = 30;
const TICKET_MS = 15 * 60000;      // laenger nimmt der Kartenserver keines an
const GILDE_MS = 7 * 864e5;        // so lange gilt der beim Anmelden gesehene Discord-Server
const GEHEIM_MIN = 32;             // kuerzer (oder nicht gesetzt) zaehlt SESSION_SECRET nicht
const STAB_MS = 12 * 36e5;         // so lange gilt die beim Anmelden gesehene Discord-Rolle, danach neu anmelden
// Die Rollen der Insel (dieselben wie in s26map/members_sync.py), hoechste zuerst.
const STAB_INSEL = "";
const ROLLE_MITGLIED = "";
const ROLLE_DEV = "";
// Fuer alle, die (noch) nicht als Mitglied eingetragen sind. 
const KEIN_MITGLIED = "Du bist nicht als Mitglied eingetragen. Wende dich an den Betreiber dieser Karte.";
// Die CastCrafter-Statistik ist oeffentlich. Geholt wird nur fuer die Person, die ihr eigenes Konto ansieht, und selten.
const CASTCRAFTER = "";
const CC_MERKEN_S = 1800;
// Die Verwaltung am eigenen Rechner (admin.bat) darf sich auch anmelden.
const LOKAL = ["http://localhost:8124", "http://127.0.0.1:8124"];
const enc = new TextEncoder();

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hmacKey = (secret) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

// Ohne ordentliches SESSION_SECRET gibt es weder eine Anmeldung noch eine gueltige Sitzung.
const geheimGut = (secret) => typeof secret === "string" && secret.length >= GEHEIM_MIN;

async function sign(data, secret) {
  const body = b64(enc.encode(JSON.stringify(data)));
  return body + "." + b64(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)));
}
async function verify(token, secret) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac || !geheimGut(secret)) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), unb64(mac), enc.encode(body)))) return null;
    const data = JSON.parse(new TextDecoder().decode(unb64(body)));
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
}

// Liest "window.NAME = <JSON>;" aus einer Datendatei der Webseite
function readVar(text, name) {
  const m = new RegExp("window\\." + name + "\\s*=\\s*([\\s\\S]*?);\\s*(?:window\\.|$)").exec(text);
  return m ? JSON.parse(m[1]) : null;
}
async function siteFile(env, file) {
  const r = await fetch(new URL(file, env.SITE_URL).href, { cf: { cacheTtl: 60 } });
  if (!r.ok) throw new Error("Datei fehlt: " + file);
  return r.text();
}
async function allMarkers(env) {
  const out = [];
  for (const [file] of MARKER_FILES) {
    const text = await siteFile(env, file);
    out.push(...JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)));
  }
  return out;
}
// Die volle Mitgliederliste mit Discord (s26map/members_sync.py laedt sie hoch). Oeffentlich steht in members.json statt
// der Discord-Kennung nur die Ersatzkennung; hier findet das Paar wieder zusammen.
async function privatListe(env) {
  return (await env.NAMES?.get("mitglieder", "json"))?.members || [];
}
// Unter welchen Kennungen steht diese Discord-ID in den oeffentlichen Dateien?
const ersatzIds = (privat, id) => (privat?.kennung ? [privat.kennung, String(id)] : [String(id)]);
// Zwei Geheimnisse vergleichen, ohne ueber die Laufzeit etwas zu verraten.
function gleich(a, b) {
  if (!b || b.length < 32 || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Wer ist das auf der Insel? Discord-ID -> Mitglied (members.json) -> Minecraft-Name (Zuordnung aus der Verwaltung)
async function rights(env, id) {
  const members = JSON.parse(await siteFile(env, "members.json")).members || [];
  const mapFile = await siteFile(env, "members_map.js");
  const privat = (await privatListe(env)).find((m) => m.id === String(id));
  const ids = ersatzIds(privat, id);
  // Die volle Liste kennt auch Namen, die oeffentlich fehlen; ohne sie gilt die oeffentliche.
  const mem = privat || members.find((m) => ids.includes(m.id));
  const nomc = (readVar(mapFile, "S26_MEMBER_NOMC") || []).some((x) => ids.includes(x));
  // members.json traegt den heutigen Namen (auch nach einer Umbenennung) und in "eintrag", wofuer er ermittelt wurde.
  const zuordnung = String(ids.map((k) => (readVar(mapFile, "S26_MEMBER_MAP") || {})[k]).find(Boolean) || "").trim();
  const gilt = !zuordnung || [mem?.mc, mem?.eintrag].some((n) => String(n || "").toLowerCase() === zuordnung.toLowerCase());
  const mc = !mem || nomc || mem.nomc ? "" : String((gilt ? mem.mc : zuordnung) || "").trim();
  const namen = [mc, gilt ? mem?.eintrag : ""].map((n) => String(n || "").trim().toLowerCase()).filter(Boolean);
  const markers = await allMarkers(env);
  const own = markers.filter((m) => mc && String(m.user || "").split(",").some((u) => namen.includes(u.trim().toLowerCase())));
  const uuid = mem?.uuid && String(mem.mc || "").toLowerCase() === mc.toLowerCase() ? mem.uuid : "";
  // "aktiv": false setzt members_sync.py: auf dem Discord, aber ohne Clan-Tag.
  return { member: !!mem && mem.aktiv !== false, mc, uuid, all: !!mem && ["admin", "mod", "support"].includes(mem.group), markers, own: own.map((m) => m.id), eigene: own };
}

// derselbe Anzeigename wie auf der Karte (mapstyle.js): Titel, sonst "<Name>'s Insel"
function shownName(m) {
  const t = String(m.title || "").trim();
  const u = String(m.user || "").split(",").map((x) => x.trim()).filter(Boolean);
  return t || (u.length ? u.join(" & ") + "'s Insel" : "");
}

// ---------- Anmeldung von mehreren Adressen ----------
// Die Karte ist unter SITE_URL und unter eigener Adresse erreichbar. Nur diese Adressen duerfen den Server aus dem
// Browser ansprechen, und nur dorthin geht es nach der Anmeldung zurueck (nie an eine Adresse aus der Anfrage).
function seiten(env) {
  const haupt = new URL(env.SITE_URL);
  const insel = false;
  const weitere = env.WEITERE_SEITEN ?? "";
  return [haupt.origin, ...String(weitere).split(",").map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin), ...(insel ? LOKAL : [])];
}
// Wohin zurueck auf dieser Adresse: eine Seite neben map.html ("dorf.html") oder der Rahmen ("/s26", "/map/").
const ZURUECK = /^(?:[\w.-]{1,40}\.html|\/admin\/admin(?:\.html)?|\/[Tt]eam|\/(?:(?:seiten|stats|mod|s26map)\/(?:[\w-][\w.-]{0,40})?|[a-z0-9][a-z0-9-]{0,30}\/?|index\.html)?)$/;
function rueckweg(env, seite, back) {
  const basis = new URL(env.SITE_URL);
  const ziel = new URL(seiten(env).includes(seite) ? seite + basis.pathname : basis);
  return ZURUECK.test(back) ? new URL(back, ziel).href : ziel.href;
}

// ---------- Plaene (Dorf, Schloss), Aufgaben, Bilder, Bearbeiter ----------
const PLANS = { dorf: { file: "dorf.js", variable: "S26_DORF", ansicht: { mitte: [6490, -17950], zoom: 2 } },
                schloss: { file: "schloss.js", variable: "S26_SCHLOSS", ansicht: { mitte: [7214, -18048], zoom: 2 } } };
const TYPEN = new Set(["haus", "feld", "grundstueck", "platz", "strasse", "waypoint"]);
const ZUSTAENDE = new Set(["fertig", "umbau", "abriss", "anfrage", "imbau"]);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_OBJEKTE = 3000, MAX_AUFGABEN = 400, MAX_BILD = 700 * 1024;

class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (message, status = 400) => { throw new Fail(status, message); };
const line = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const text = (v, max) => String(v ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const isInt = (v) => Number.isInteger(v) && Math.abs(v) < 100000;
const isNum = (v, max) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < max;

async function readJson(request, max = 1500000) {
  const raw = await request.text();
  if (raw.length > max) fail("Die Anfrage ist zu groß.", 413);
  let daten;
  try { daten = JSON.parse(raw || "{}"); } catch { return fail("Ungültige Daten."); }
  // Immer ein Objekt: "null" oder eine Zahl liefen sonst als Serverfehler (500) auf.
  return daten && typeof daten === "object" ? daten : fail("Ungültige Daten.");
}

function checkObjekt(o) {
  if (!o || typeof o !== "object" || !TYPEN.has(o.typ)) fail("Unbekannter Objekttyp.");
  if (!ID_RE.test(String(o.id))) fail("Ungültige Objekt-ID.");
  const pts = o.punkte, mind = { strasse: 2, waypoint: 1 }[o.typ] || 3, maxi = o.typ === "waypoint" ? 1 : 5000;
  if (!Array.isArray(pts) || pts.length < mind || pts.length > maxi || !pts.every((p) => Array.isArray(p) && p.length === 2 && isInt(p[0]) && isInt(p[1]))) fail("Ungültige Punkte bei " + o.id + ".");
  const c = { id: o.id, typ: o.typ };
  for (const k of ["name", "besitzer"]) { const v = line(o[k], 80); if (v) c[k] = v; }
  if (c.besitzer && /^\d{5,25}$/.test(String(o.besitzerId || ""))) c.besitzerId = String(o.besitzerId);
  if (["haus", "feld", "grundstueck"].includes(o.typ)) {
    c.zustand = ZUSTAENDE.has(o.zustand) ? o.zustand : "fertig";
    if ((o.typ === "haus" || o.typ === "grundstueck") && ["fertig", "wenig", "mittel", "viel"].includes(o.einrichtung)) c.einrichtung = o.einrichtung;
    if (c.zustand === "imbau") {
      const b = line(o.bearbeiter, 80); if (b) c.bearbeiter = b;
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(o.bearbeiterSeit || ""))) c.bearbeiterSeit = o.bearbeiterSeit;
    }
  }
  if (o.typ === "strasse") {
    c.breite = Math.max(1, Math.min(60, Math.round(Number(o.breite) || 3)));
    const g = o.griffe;
    if (g != null) {
      if (!Array.isArray(g) || g.length !== pts.length || !g.every((h) => h === null || (Array.isArray(h) && (h.length === 2 || h.length === 4) && h.every((v) => isNum(v, 1000))))) fail("Ungültige Kurven bei " + o.id + ".");
      if (g.some((h) => h)) c.griffe = g;
    }
  }
  const n = line(o.notiz, 400); if (n) c.notiz = n;
  c.punkte = pts.map((p) => [p[0], p[1]]);
  return c;
}

async function loadPlan(env, p) {
  const kv = await env.NAMES.get("plan:" + p, "json");
  if (kv && Array.isArray(kv.objekte)) return kv;
  // noch nie online bearbeitet: Stand der Webseite (dorf.js / schloss.js) als Ausgangspunkt
  const P = PLANS[p];
  try {
    const d = readVar(await siteFile(env, P.file), P.variable);
    if (d && Array.isArray(d.objekte)) return { version: 1, ansicht: d.ansicht || P.ansicht, objekte: d.objekte, rev: 0 };
  } catch {}
  return { version: 1, ansicht: P.ansicht, objekte: [], rev: 0 };
}

function checkAufgabe(t, neu) {
  if (!t || typeof t !== "object") fail("Ungültige Aufgabe.");
  const c = {};
  if (neu || "titel" in t) { c.titel = line(t.titel, 80); if (!c.titel) fail("Bitte einen Titel eingeben."); }
  if ("beschreibung" in t) c.beschreibung = text(t.beschreibung, 2000);
  if (neu || "x" in t || "z" in t) { if (!isInt(t.x) || !isInt(t.z)) fail("Ungültige Position."); c.x = t.x; c.z = t.z; }
  if ("erledigt" in t) c.erledigt = t.erledigt === true;
  if ("material" in t) {
    if (!Array.isArray(t.material) || t.material.length > 60) fail("Höchstens 60 Materialien.");
    c.material = t.material.map((m) => ({ text: line(m && m.text, 80), anzahl: line(m && m.anzahl, 20), done: !!(m && m.done) })).filter((m) => m.text);
  }
  if ("bilder" in t) {
    if (!Array.isArray(t.bilder) || t.bilder.length > 8 || !t.bilder.every((b) => ID_RE.test(String(b)))) fail("Höchstens 8 Bilder.");
    c.bilder = [...new Set(t.bilder.map(String))];
  }
  return c;
}
async function loadAufgaben(env, p) {
  const kv = await env.NAMES.get("tasks:" + p, "json");
  if (kv) return kv;
  // noch nie online geaendert: Aufgaben aus der Datei der Webseite (wie beim Plan), sonst waeren sie weg
  try {
    const d = readVar(await siteFile(env, PLANS[p].file), PLANS[p].variable);
    if (d && Array.isArray(d.aufgaben)) return d.aufgaben;
  } catch {}
  return [];
}

async function imageType(buf) {
  const b = new Uint8Array(buf.slice(0, 12));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
}

// Die Verwaltungsrolle aus Discord ("admin", "mod", "support" oder ""). Zuerst zaehlt die Mitgliederliste, die der
// Discord-Bot pflegt (gilt sofort, auch bei alter Anmeldung), sonst der Blick beim Anmelden, solange er frisch genug ist.
async function stabVon(env, session) {
  try {
    const ids = ersatzIds((await privatListe(env)).find((x) => x.id === String(session.id)), session.id);
    const m = (JSON.parse(await siteFile(env, "members.json")).members || []).find((x) => ids.includes(x.id));
    if (m && ["admin", "mod", "support"].includes(m.group)) return m.group;
  } catch {}
  return session.stab && session.stabAt > Date.now() - STAB_MS ? session.stab : "";
}
function stabAus(env, rollen) {
  const meine = new Set(rollen || []);
  for (const teil of String(env.STAB_ROLLEN || STAB_INSEL).split(",")) {
    const [name, id] = teil.split("=").map((x) => x.trim());
    if (/^(admin|mod|support)$/.test(name) && meine.has(id)) return name;
  }
  return "";
}

// Die Rollen, die auf dem Konto angezeigt werden. Discord nennt beim Anmelden nur Nummern: weitere Namen kommen aus
// INSEL_ROLLEN ("Neuling=<Rollen-ID>,Verbündeter=<ID>").
function rollenNamen(env, rollen, member) {
  const meine = new Set(rollen || []), namen = [];
  const stab = stabAus(env, rollen);
  if (stab) namen.push({ admin: "Admin", mod: "Mod", support: "Supporter" }[stab]);
  if (meine.has(ROLLE_DEV)) namen.push("Dev");
  if (member || meine.has(ROLLE_MITGLIED)) namen.push("Mitglied");
  for (const teil of String(env.INSEL_ROLLEN || "").split(",")) {
    const [name, id] = teil.split("=").map((x) => String(x || "").trim());
    if (name && meine.has(id)) namen.push(name);
  }
  return namen;
}
// Alle Rollen mit Namen und Beschreibung: dafuer braucht der Server einen Bot des Discord-Servers (Secret DISCORD_BOT_TOKEN).
// Ping-Rollen bleiben weg. Eigene Texte: Variable ROLLEN_TEXTE = {"Rollenname":"Text"}, weitere Ping-Rollen: ROLLEN_VERSTECKT = "Name,Name".
const PING = /ping|^survival[ -]?server[ -]?\d*$|^cc[ -]?events?([ -]?info)?$/i;
const ROLLEN_TEXTE = {
  Admin: "Leitet den Discord-Server und die Webseite.",
  Mod: "Kümmert sich um Ordnung auf dem Discord.",
  Supporter: "Hilft bei Fragen und Problemen.",
  Dev: "Entwickelt Webseite, Karte und Mod.",
  Mitglied: "Gehört zur Insel.",
  Neuling: "Neu bei der Insel.",
  "Verbündeter": "Befreundet mit der Insel, aber nicht Mitglied.",
  Veteran: "Schon lange bei der Insel dabei.",
};
const AUSZEICHNUNG = /of the year|botty|\boty\b|award/i;
function rollenText(env, name) {
  let eigene = {};
  try { eigene = JSON.parse(env.ROLLEN_TEXTE || "{}"); } catch {}
  return eigene[name] || ROLLEN_TEXTE[name] || (AUSZEICHNUNG.test(name) ? "Auszeichnung aus der Award-Show der Insel." : "Rolle auf dem Insel-Discord.");
}
async function discordBot(env, pfad, sekunden) {
  const merk = globalThis.caches?.default, schluessel = new Request("https://discord.merker.invalid/" + pfad);
  const alt = merk && (await merk.match(schluessel));
  if (alt) return alt.json();
  const r = await fetch("https://discord.com/api/v10/" + pfad, { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "User-Agent": "insel-konto" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("Discord " + r.status);
  const d = await r.json();
  if (merk) await merk.put(schluessel, new Response(JSON.stringify(d), { headers: { "Cache-Control": "max-age=" + sekunden } }));
  return d;
}
// null: kein Bot eingerichtet oder Discord antwortet nicht - dann gelten die Namen aus der Anmeldung.
async function alleRollen(env, id) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) return null;
  try {
    const g = encodeURIComponent(env.DISCORD_GUILD_ID);
    const [rollen, person] = await Promise.all([discordBot(env, `guilds/${g}/roles`, 600), discordBot(env, `guilds/${g}/members/${encodeURIComponent(id)}`, 120)]);
    const meine = new Set(person.roles || []), versteckt = new Set(String(env.ROLLEN_VERSTECKT || "").split(",").map((x) => x.trim().toLowerCase()));
    return rollen
      .filter((r) => meine.has(r.id) && r.id !== env.DISCORD_GUILD_ID && !r.tags?.bot_id && !PING.test(r.name) && !versteckt.has(r.name.toLowerCase()))
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ name: r.name, text: rollenText(env, r.name), farbe: htmlFarbe(r.color || 0) === "#000000" ? "" : htmlFarbe(r.color || 0) }));
  } catch (e) {
    console.warn(e?.message);
    return null;
  }
}
// Nur diese Rollen merkt sich die Sitzung.
const gemerkteRollen = (env, rollen) => {
  const wichtig = new Set([ROLLE_MITGLIED, ROLLE_DEV, ...String(env.STAB_ROLLEN || STAB_INSEL).split(","), ...String(env.INSEL_ROLLEN || "").split(",")].map((t) => String(t).split("=").pop().trim()));
  return (rollen || []).filter((r) => wichtig.has(r));
};

async function ccFrage(weg, eingabe) {
  const url = `${CASTCRAFTER}/api/trpc/${weg}?input=${encodeURIComponent(JSON.stringify({ json: eingabe }))}`;
  const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "insel-konto (Cache, selten)" }, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Fail(502, "Die CastCrafter-Statistik antwortet gerade nicht.");
  return (await r.json())?.result?.data?.json ?? null;
}

const htmlFarbe = (n) => (Number.isInteger(n) && n >= 0 && n <= 0xffffff ? "#" + n.toString(16).padStart(6, "0") : "");
const groesste = (o) => Object.entries(o || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => [id.replace(/^minecraft:/, ""), n]);

// Die Spielerstatistik von CastCrafter, grob zusammengefasst und eine halbe Stunde gemerkt.
async function castcrafter(uuid) {
  const merk = globalThis.caches?.default, schluessel = new Request("https://cc.merker.invalid/2/" + uuid);
  const alt = merk && (await merk.match(schluessel));
  if (alt) return alt.json();
  const [info, gesehen, hoch] = await Promise.all(["players.info", "players.lastSeen", "players.highlights"].map((w) => ccFrage(w, { uuid })));
  const link = `${CASTCRAFTER}/statistics/player/${uuid}`;
  let aus = { bekannt: false, link };
  if (info || gesehen) {
    const server = (info?.servers || []).find((s) => s?.name === "survival") || (info?.servers || [])[0];
    aus = {
      bekannt: true, link,
      name: info?.name || "",
      server: server?.label || "",
      clan: info?.clan ? { name: info.clan.name, tag: info.clan.tag, farbe: htmlFarbe(info.clan.clanTagForegroundColor), grund: htmlFarbe(info.clan.clanTagBackgroundColor) } : null,
      seit: hoch?.firstSeen || null,
      zuletzt: gesehen?.lastSeen || null,
      online: !!gesehen?.online,
      abgemeldet: !!gesehen?.optedOut,
    };
    // Wer dort seine Statistik abbestellt hat, dessen Zahlen holt auch diese Seite nicht.
    if (!aus.abgemeldet) {
      const stats = (await ccFrage("players.statistics", { uuid, serverName: "survival" }))?.statistics?.stats;
      if (stats) Object.assign(aus, { werte: summen(stats), top: { abgebaut: groesste(stats["minecraft:mined"]), erlegt: groesste(stats["minecraft:killed"]) }, skills: stats["surf:skills"] || {} });
    }
  }
  if (merk) await merk.put(schluessel, new Response(JSON.stringify(aus), { headers: { "Cache-Control": "max-age=" + CC_MERKEN_S } }));
  return aus;
}

// Rolle: owner (OWNER_IDS und das Team: Discord-Rolle Admin, Mod, Supporter), editor (freigeschaltet) oder "" (nur ansehen)
async function roleOf(env, id, session) {
  if (String(env.OWNER_IDS || "").split(/[\s,]+/).filter(Boolean).includes(id) || await stabVon(env, session)) return "owner";
  const ed = (await env.NAMES.get("editors", "json")) || {};
  return ed[id] ? "editor" : "";
}

// ---------- Dateien der Verwaltung auf GitHub ----------
// Der Schluessel (GITHUB_TOKEN) bleibt hier. Geschrieben werden nur die Datendateien der Karte, Fotos und die Wallpaper-Liste, und in
// den Datendateien steht nur "window.NAME = <JSON>;": So kommt ueber die Verwaltung kein Programmcode auf die Webseite.
const DATEN = /^s26map\/((markers|areas)(_lule|_vyt3xx|_lotterkiwi)?|members_map|dorf|schloss)\.js$/;
const FOTO = /^s26map\/fotos\/[A-Za-z0-9_-]{1,60}\.(webp|jpg)$/;

// Kopfkommentare: Ein "//"-Kommentar endet in JavaScript auch an \r, U+2028 und U+2029. Darum gehoeren die nicht in die
// Zeile, sonst stuende hinter ihnen Programmcode, den die Pruefung fuer Kommentar haelt.
export function nurDaten(text) {
  const rumpf = String(text).replace(/^(\s*\/\/[^\n\r\u2028\u2029]*\r?\n)+/, "").trim();
  const teile = rumpf.split(/;\s*(?=window\.[A-Z0-9_]+ = )/);
  return teile.length > 0 && teile.every((teil) => {
    const m = /^window\.[A-Z0-9_]+ = ([\s\S]*?);?$/.exec(teil);
    if (!m) return false;
    try { JSON.parse(m[1]); return true; } catch { return false; }
  });
}

const WALLPAPER = "assets/wallpaper.js";   // Hintergrundbilder der Startseite (Verwaltung, Reiter Galerie)

export function nurWallpaper(text) {
  const m = /^(?:\s*\/\/[^\n\r\u2028\u2029]*\r?\n)*\s*window\.INSEL_WALLPAPER = (\[[\s\S]*?\]);\s*$/.exec(String(text));
  if (!m) return false;
  try {
    const bilder = JSON.parse(m[1]);
    return bilder.length > 0 && bilder.length <= 500 && bilder.every((p) => typeof p === "string" && /^[^/\\:"<>][^\\:"<>]{0,150}\.(webp|png|jpg)$/.test(p) && !p.includes(".."));
  } catch { return false; }
}

async function github(env, pfad, methode, koerper) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${pfad}`, {
    method: methode || "GET",
    headers: { Authorization: "Bearer " + env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "insel-konto" },
    body: koerper ? JSON.stringify(koerper) : undefined,
  });
  if (!r.ok) fail(r.status === 401 || r.status === 403 || r.status === 404 ? "Der GitHub-Schlüssel des Servers gilt nicht (mehr)." : `GitHub antwortet mit ${r.status}.`, 502);
  return r.json();
}
const kopf = async (env) => (await github(env, "/git/ref/heads/main")).object.sha;
// Kennungen je Datei: die aus s26map/ unter ihrem Namen, die Wallpaper-Liste unter ihrem Pfad.
async function kennungen(env, commit) {
  const [karte, wp] = await Promise.all([github(env, `/contents/s26map?ref=${commit}`), github(env, `/contents/${WALLPAPER}?ref=${commit}`)]);
  return { ...Object.fromEntries(karte.filter((d) => DATEN.test("s26map/" + d.name)).map((d) => [d.name, d.sha])), [WALLPAPER]: wp.sha };
}

async function speichern(env, b, wer) {
  const dateien = Object.entries(b.dateien || {});
  if (!dateien.length || dateien.length > 40) fail("Ungültige Daten.");
  for (const [pfad, d] of dateien) {
    const gut = DATEN.test(pfad) ? typeof d?.text === "string" && d.text.length < 2e6 && nurDaten(d.text)
      : pfad === WALLPAPER ? typeof d?.text === "string" && d.text.length < 1e5 && nurWallpaper(d.text)
      : FOTO.test(pfad) && typeof d?.b64 === "string" && d.b64.length <= 8e6 && /^[A-Za-z0-9+/=]+$/.test(d.b64);
    if (!gut) fail("Diese Datei darf die Verwaltung nicht schreiben: " + line(pfad, 80));
  }
  const alt = await kopf(env), jetzt = await kennungen(env, alt), basis = b.basis || {};
  for (const [pfad] of dateien) {
    const name = pfad.replace(/^s26map\//, "");
    if (basis[name] && jetzt[name] !== basis[name]) fail("Inzwischen hat jemand anderes dieselbe Karte geändert. Bitte die Seite neu laden und die Änderung noch einmal machen.", 409);
  }
  const baum = [];
  for (const [path, d] of dateien) {
    const blob = await github(env, "/git/blobs", "POST", d.b64 ? { content: d.b64, encoding: "base64" } : { content: d.text, encoding: "utf-8" });
    baum.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const eltern = await github(env, `/git/commits/${alt}`);
  const neuerBaum = await github(env, "/git/trees", "POST", { base_tree: eltern.tree.sha, tree: baum });
  const commit = await github(env, "/git/commits", "POST", { message: `${line(b.message, 120) || "Marker aktualisiert"} (online, ${wer})`, tree: neuerBaum.sha, parents: [alt] });
  await github(env, "/git/refs/heads/main", "PATCH", { sha: commit.sha, force: false });
  return kennungen(env, commit.sha);
}

const cookie = (request, name) => (request.headers.get("Cookie") || "").split(/;\s*/).find((c) => c.startsWith(name + "="))?.slice(name.length + 1) || "";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const erlaubt = seiten(env), origin = request.headers.get("Origin");
    const cors = {
      "Access-Control-Allow-Origin": erlaubt.includes(origin) ? origin : erlaubt[0],
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, PUT, POST, PATCH, DELETE, OPTIONS",
      "Vary": "Origin"
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors } });
    const redirectUri = url.origin + "/callback";
    try {
      if (request.method === "OPTIONS") return new Response(null, { headers: cors });

      if ((url.pathname === "/login" || url.pathname === "/callback") && !(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && geheimGut(env.SESSION_SECRET))) {
        return new Response("Die Discord-Anmeldung ist noch nicht eingerichtet.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
      }

      if (url.pathname === "/login") {
        const state = crypto.randomUUID();
        const back = ZURUECK.test(url.searchParams.get("r") || "") ? url.searchParams.get("r") : "";
        const seite = erlaubt.includes(url.searchParams.get("o")) ? url.searchParams.get("o") : "";
        const q = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", scope: env.DISCORD_GUILD_ID ? "identify guilds.members.read" : "identify", state });
        const h = new Headers({ Location: "https://discord.com/oauth2/authorize?" + q });
        h.append("Set-Cookie", `state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
        h.append("Set-Cookie", `back=${back}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
        h.append("Set-Cookie", `seite=${seite}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
        return new Response(null, { status: 302, headers: h });
      }

      if (url.pathname === "/callback") {
        const code = url.searchParams.get("code"), state = url.searchParams.get("state");
        if (!code || !state || state !== cookie(request, "state")) return new Response("Anmeldung abgebrochen. Bitte auf der Karte neu anmelden.", { status: 400 });
        const t = await fetch("https://discord.com/api/oauth2/token", {
          method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: redirectUri })
        });
        if (!t.ok) return new Response("Discord hat die Anmeldung abgelehnt.", { status: 502 });
        const zugang = { headers: { Authorization: "Bearer " + (await t.json()).access_token } };
        const u = await fetch("https://discord.com/api/users/@me", zugang);
        if (!u.ok) return new Response("Discord ist nicht erreichbar.", { status: 502 });
        const user = await u.json();
        // Ist er auf dem Discord-Server? Nur dann antwortet Discord mit 200. Gemerkt wird nur der Zeitpunkt, nicht der Zugang.
        const dort = env.DISCORD_GUILD_ID ? await fetch(`https://discord.com/api/users/@me/guilds/${encodeURIComponent(env.DISCORD_GUILD_ID)}/member`, zugang) : null;
        const aufDemServer = !!dort?.ok;
        const person = aufDemServer ? await dort.json().catch(() => ({})) : {};
        const stab = aufDemServer ? stabAus(env, person.roles) : "";
        const profil = {
          ...(user.username ? { u: String(user.username).slice(0, 40) } : {}),
          ...(/^(a_)?[0-9a-f]{32}$/.test(user.avatar || "") ? { av: user.avatar } : {}),
          ...(aufDemServer ? { nick: String(person.nick || "").slice(0, 40) || undefined, seit: person.joined_at || undefined, rollen: gemerkteRollen(env, person.roles) } : {}),
        };
        const token = await sign({ id: user.id, name: user.global_name || user.username, ...profil, exp: Date.now() + SESSION_DAYS * 864e5, ...(aufDemServer ? { gilde: Date.now() } : {}), ...(stab ? { stab, stabAt: Date.now() } : {}) }, env.SESSION_SECRET);
        const h = new Headers({ Location: rueckweg(env, cookie(request, "seite"), cookie(request, "back")) + "#login=" + token });
        h.append("Set-Cookie", "state=; Path=/; HttpOnly; Secure; Max-Age=0");
        h.append("Set-Cookie", "back=; Path=/; HttpOnly; Secure; Max-Age=0");
        h.append("Set-Cookie", "seite=; Path=/; HttpOnly; Secure; Max-Age=0");
        return new Response(null, { status: 302, headers: h });
      }

      const names = async () => (await env.NAMES.get("names", "json")) || {};
      if (url.pathname === "/names" && request.method === "GET") {
        const all = await names();
        // Eine verschobene Lage gilt nur, solange der Marker in der Verwaltung noch an seiner alten Stelle steht.
        const verschoben = Object.values(all).some((n) => n.pos) ? new Map((await allMarkers(env)).map((m) => [m.id, m])) : null;
        return json(Object.fromEntries(Object.entries(all).map(([id, n]) => {
          const m = verschoben?.get(id);
          const pos = n.pos && m && m.coordX === n.pos.ox && m.coordZ === n.pos.oz ? { x: n.pos.x, z: n.pos.z } : null;
          return [id, { ...(n.name ? { name: n.name, orig: n.orig } : {}), ...(pos || {}) }];
        })));
      }

      // Plan + Aufgaben ansehen: fuer alle offen
      let m = /^\/plan\/(dorf|schloss)$/.exec(url.pathname);
      if (m && request.method === "GET") {
        const plan = await loadPlan(env, m[1]);
        return json({ plan, aufgaben: await loadAufgaben(env, m[1]) });
      }
      m = /^\/img\/([\w-]{1,40})$/.exec(url.pathname);
      if (m && request.method === "GET") {
        const r = await env.NAMES.getWithMetadata(m[1].startsWith("img_") ? m[1] : "img_" + m[1], "arrayBuffer");
        if (!r.value) return json({ error: "Bild nicht gefunden." }, 404);
        return new Response(r.value, { headers: { "Content-Type": (r.metadata && r.metadata.type) || "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", ...cors } });
      }

      // Volle Mitgliederliste: hinein kommt sie vom Abgleich (MITGLIEDER_SCHLUESSEL), heraus nur an Karten- und Stats-Server,
      // deren Adresse das zweite Geheimnis (MITGLIEDER_LESEN) traegt.
      if (url.pathname === "/intern/mitglieder" && request.method === "PUT") {
        if (!gleich((request.headers.get("Authorization") || "").replace(/^Bearer /, ""), env.MITGLIEDER_SCHLUESSEL || "")) return json({ error: "Nicht erlaubt." }, 403);
        const b = await readJson(request, 300000);
        if (!Array.isArray(b?.members) || b.members.length < 5 || b.members.length > 2000 || !b.members.every((m) => /^\d{5,20}$/.test(m?.id) && /^m[0-9a-f]{16}$/.test(m?.kennung))) return json({ error: "Ungültige Liste." }, 400);
        const neu = JSON.stringify({ members: b.members });
        if ((await env.NAMES.get("mitglieder")) !== neu) await env.NAMES.put("mitglieder", neu);
        return json({ ok: true });
      }
      if (url.pathname.startsWith("/intern/mitglieder/") && request.method === "GET") {
        if (!gleich(url.pathname.slice("/intern/mitglieder/".length), env.MITGLIEDER_LESEN || "")) return json({ error: "Nicht gefunden." }, 404);
        const members = await privatListe(env);
        return members.length ? json({ members }) : json({ error: "Noch keine Liste." }, 503);
      }

      const session = await verify((request.headers.get("Authorization") || "").replace(/^Bearer /, ""), env.SESSION_SECRET);
      // Sitzungen aus der frueheren Passwort-Anmeldung gelten nicht mehr.
      if (!session || session.pw) return json({ error: "Bitte neu anmelden." }, 401);

      if (url.pathname === "/me") {
        const r = await rights(env, session.id);
        const all = await names();
        return json({
          id: session.id, name: session.name, role: await roleOf(env, session.id, session), stab: await stabVon(env, session), member: r.member, mc: r.mc, all: r.all, markers: r.own,
          uuid: r.uuid,
          discord: { name: session.nick || session.name, benutzer: session.u || "", bild: session.av ? `https://cdn.discordapp.com/avatars/${session.id}/${session.av}.png?size=64` : "", seit: session.seit || null, dabei: !!session.gilde },
          rollen: (await alleRollen(env, session.id)) || rollenNamen(env, session.rollen, r.member).map((name) => ({ name, text: rollenText(env, name) })),
          eigene: r.eigene.map((m) => {
            const n = all[m.id], pos = n?.pos && n.pos.ox === m.coordX && n.pos.oz === m.coordZ ? n.pos : null;
            return { id: m.id, titel: n?.name && n.orig === shownName(m) ? n.name : shownName(m), x: pos ? pos.x : m.coordX, z: pos ? pos.z : m.coordZ };
          }),
        });
      }

      // Discord-Namen und -Kennungen zu den Ersatzkennungen: nur fuer eingetragene Mitglieder und das Team.
      if (url.pathname === "/mitglieder" && request.method === "GET") {
        if (!(await rights(env, session.id)).member && !(await stabVon(env, session))) return json({ error: KEIN_MITGLIED }, 403);
        return json(Object.fromEntries((await privatListe(env)).map((m) => [m.kennung, { discordId: m.id, name: m.name || "", username: m.username || "" }])));
      }

      // Die eigene CastCrafter-Statistik: nur fuer den Minecraft-Namen, der zu diesem Discord-Konto eingetragen ist.
      if (url.pathname === "/castcrafter" && request.method === "GET") {
        const r = await rights(env, session.id);
        if (!r.uuid) return json({ error: "Zu deinem Konto ist noch kein Minecraft-Name eingetragen." }, 404);
        return json(await castcrafter(r.uuid));
      }

      // Die Verbindungszeile der Karten-Mod: nur fuer eingetragene Mitglieder, nie im Quelltext der Webseite.
      if (url.pathname === "/mod-zeile" && request.method === "GET") {
        if (!(await rights(env, session.id)).member) return json({ error: KEIN_MITGLIED }, 403);
        if (!env.MOD_ZEILE) return json({ error: "Der Schlüssel ist noch nicht hinterlegt." }, 503);
        return json({ zeile: env.MOD_ZEILE });
      }

      // Verwaltung (admin/): Stand der Datendateien und Speichern, nur mit Discord-Rolle Admin, Mod oder Supporter.
      if (url.pathname.startsWith("/admin/")) {
        if (!(await stabVon(env, session))) return json({ error: "Dafür braucht dein Discord-Konto die Rolle Mod, Supporter oder Admin. Sonst bitte neu anmelden." }, 403);
        if (url.pathname === "/admin/stand" && request.method === "GET") {
          if (!env.GITHUB_TOKEN) return json({ bereit: false, kennungen: {} });
          return json({ bereit: true, kennungen: await kennungen(env, await kopf(env)) });
        }
        if (url.pathname === "/admin/speichern" && request.method === "POST") {
          if (!env.GITHUB_TOKEN) return json({ error: "Auf dem Server fehlt noch der GitHub-Schlüssel (GITHUB_TOKEN). Marker werden trotzdem gespeichert, Dateien nicht." }, 503);
          return json({ ok: true, kennungen: await speichern(env, await readJson(request, 20e6), line(session.name, 40)) });
        }
        return json({ error: "Unbekannte Adresse." }, 404);
      }

      // Kurzlebiger Identitaetsnachweis fuer den Kartenserver. Er sagt nur, wer das ist; welche Rechte das sind, entscheidet der.
      if (url.pathname === "/karten-ticket" && request.method === "GET") {
        const karte = url.searchParams.get("karte") || "s26";
        if (!env.TICKET_SECRET || env.TICKET_SECRET.length < 32) return json({ error: "Nicht eingerichtet." }, 503);
        // Die Verwaltung (stab) darf jede Karte des Kartenservers, alle anderen nur die eingetragenen.
        const stab = await stabVon(env, session);
        if (!/^[a-z0-9]{1,24}$/.test(karte) || (!stab && !String(env.TICKET_KARTEN || "s26").split(/[\s,]+/).includes(karte))) return json({ error: "Unbekannte Karte." }, 404);
        if (!/^\d{5,20}$/.test(String(session.id))) return json({ error: "Dafür bitte mit Discord anmelden." }, 403);
        const aufDemServer = !!env.DISCORD_GUILD_ID && session.gilde > Date.now() - GILDE_MS;
        if (!aufDemServer && !(await rights(env, session.id)).member) {
          return json({ error: env.DISCORD_GUILD_ID ? "Bitte neu anmelden: nur für Mitglieder des Discord-Servers." : "Nur für Mitglieder." }, 403);
        }
        const jetzt = Date.now();
        const ticket = await sign({ t: "karte", karte, discord: String(session.id), name: String(session.name || "").slice(0, 40), ...(stab ? { stab } : {}), iss: url.host, iat: jetzt, exp: jetzt + TICKET_MS }, env.TICKET_SECRET);
        return json({ ticket, bis: new Date(jetzt + TICKET_MS).toISOString() });
      }

      const match = /^\/names\/([\w-]{1,40})$/.exec(url.pathname);
      if (match && request.method === "PUT") {
        const r = await rights(env, session.id);
        const marker = r.markers.find((m) => m.id === match[1]);
        if (!marker) return json({ error: "Diesen Marker gibt es nicht." }, 404);
        if (!r.all && !r.own.includes(marker.id)) return json({ error: "Das ist nicht dein Marker." }, 403);
        const body = await readJson(request, 2000);
        const all = await names();
        const eintrag = { ...all[marker.id] };
        if ("name" in body) {
          const name = String(body.name ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim();
          if (name.length > 40) return json({ error: "Höchstens 40 Zeichen." }, 400);
          if (name && name !== shownName(marker)) Object.assign(eintrag, { name, orig: shownName(marker) });
          else { delete eintrag.name; delete eintrag.orig; }   // leer = wieder der urspruengliche Name
        }
        if ("x" in body || "z" in body) {
          const x = Math.round(Number(body.x)), z = Math.round(Number(body.z));
          if (!isNum(x, 30000000) || !isNum(z, 30000000) || body.x === "" || body.z === "" || body.x === null || body.z === null) return json({ error: "Ungültige Position." }, 400);
          if (x === marker.coordX && z === marker.coordZ) delete eintrag.pos;
          else eintrag.pos = { x, z, ox: marker.coordX, oz: marker.coordZ };
        }
        if (eintrag.name || eintrag.pos) all[marker.id] = { ...eintrag, by: session.id, at: new Date().toISOString() };
        else delete all[marker.id];
        await env.NAMES.put("names", JSON.stringify(all));
        return json({ ok: true });
      }
      // ---------- ab hier: nur freigeschaltete Bearbeiter (Besitzer immer) ----------
      const role = await roleOf(env, session.id, session);
      const isOwner = role === "owner";

      if (url.pathname === "/editors") {
        if (!isOwner) return json({ error: "Nur Besitzer." }, 403);
        return json(await env.NAMES.get("editors", "json") || {});
      }
      m = /^\/editors\/(\d{5,25})$/.exec(url.pathname);
      if (m) {
        if (!isOwner) return json({ error: "Nur Besitzer." }, 403);
        const ed = (await env.NAMES.get("editors", "json")) || {};
        if (request.method === "PUT") {
          const b = await readJson(request, 2000);
          ed[m[1]] = { name: line(b.name, 60), by: session.id, at: new Date().toISOString() };
        } else if (request.method === "DELETE") delete ed[m[1]];
        else return json({ error: "Unbekannte Adresse." }, 404);
        await env.NAMES.put("editors", JSON.stringify(ed));
        return json({ ok: true, editors: ed });
      }

      if (!role && url.pathname !== "/") {
        if (/^\/(plan|tasks|img)/.test(url.pathname) && request.method !== "GET") return json({ error: "Dafür fehlt dir die Freigabe." }, 403);
      }

      m = /^\/plan\/(dorf|schloss)\/ops$/.exec(url.pathname);
      if (m && request.method === "POST") {
        const body = await readJson(request);
        const plan = await loadPlan(env, m[1]);
        const byId = new Map(plan.objekte.map((o) => [o.id, o]));
        if (Array.isArray(body.upsert)) body.upsert.slice(0, 500).forEach((o) => { const c = checkObjekt(o); byId.set(c.id, c); });
        if (Array.isArray(body.remove)) body.remove.slice(0, 500).forEach((id) => byId.delete(String(id)));
        if (byId.size > MAX_OBJEKTE) fail("Zu viele Objekte.");
        const a = body.ansicht;
        if (a && Array.isArray(a.mitte) && a.mitte.length === 2 && isInt(a.mitte[0]) && isInt(a.mitte[1]) && isNum(a.zoom, 10)) plan.ansicht = { mitte: a.mitte, zoom: a.zoom };
        plan.objekte = [...byId.values()];
        plan.rev = (plan.rev || 0) + 1;
        await env.NAMES.put("plan:" + m[1], JSON.stringify(plan));
        return json({ ok: true, plan });
      }

      // Nach der Umstellung gibt es nur noch eine Wahrheit: Aufgaben und ihre Bilder aendert man im Kartenserver.
      if (env.AUFGABEN_UMGEZOGEN === "1" && /^\/(tasks|img)(\/|$)/.test(url.pathname) && request.method !== "GET") {
        return json({ error: "Die Aufgaben sind auf den Kartenserver umgezogen." }, 410);
      }

      m = /^\/tasks\/(dorf|schloss)(?:\/([\w-]{1,40}))?$/.exec(url.pathname);
      if (m) {
        const list = await loadAufgaben(env, m[1]);
        const save = () => env.NAMES.put("tasks:" + m[1], JSON.stringify(list));
        if (!m[2] && request.method === "POST") {
          if (list.length >= MAX_AUFGABEN) fail("Zu viele Aufgaben.");
          const t = { id: "t_" + crypto.randomUUID().slice(0, 12), ...checkAufgabe(await readJson(request, 100000), true), by: session.id, byName: session.name, at: new Date().toISOString() };
          t.beschreibung ||= ""; t.material ||= []; t.bilder ||= []; t.erledigt = !!t.erledigt;
          list.push(t); await save();
          return json({ ok: true, aufgabe: t });
        }
        const t = list.find((x) => x.id === m[2]);
        if (!t) return json({ error: "Aufgabe nicht gefunden." }, 404);
        if (t.by !== session.id && !isOwner) return json({ error: "Das ist nicht deine Aufgabe." }, 403);
        if (request.method === "PATCH") {
          const old = t.bilder || [];
          Object.assign(t, checkAufgabe(await readJson(request, 100000), false), { upd: new Date().toISOString() });
          await Promise.all(old.filter((i) => !t.bilder.includes(i)).map((i) => env.NAMES.delete("img_" + i)));
          await save();
          return json({ ok: true, aufgabe: t });
        }
        if (request.method === "DELETE") {
          list.splice(list.indexOf(t), 1);
          await Promise.all((t.bilder || []).map((i) => env.NAMES.delete("img_" + i)));
          await save();
          return json({ ok: true });
        }
      }

      if (url.pathname === "/img" && request.method === "POST") {
        const buf = await request.arrayBuffer();
        if (buf.byteLength > MAX_BILD || buf.byteLength < 100) fail("Das Bild ist zu groß (höchstens 700 KB).", 413);
        const type = await imageType(buf);
        if (!type) fail("Nur JPEG-, PNG- oder WebP-Bilder.");
        const id = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
        await env.NAMES.put("img_" + id, buf, { metadata: { type, by: session.id } });
        return json({ ok: true, id });
      }

      return json({ error: "Unbekannte Adresse." }, 404);
    } catch (e) {
      if (e instanceof Fail) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Fehler auf dem Server." }, 500);
    }
  }
};
