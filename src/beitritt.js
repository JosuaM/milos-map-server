// Mitglieder einer Karte fuer den automatischen Beitritt. Wer in dieser Liste steht, darf sich von der Mod eine eigene
// Verbindungszeile ausstellen lassen. Die Liste liegt serverseitig in MITGLIEDER (wrangler.jsonc), entweder direkt:
//
//   {"<karte>":{"uuids":["<32 hex oder mit Bindestrichen>"],"namen":["Spielername"]}}
//
// oder als oeffentlich lesbare JSON-Datei:
//
//   {"<karte>":{"quelle":"https://example.com/members.json"}}
//
// Die Datei kann eine Liste sein oder {"members":[...]} bzw. {"mitglieder":[...]}. Eintraege koennen "uuid", "mc" oder "name"
// tragen. Die UUID ist der verbindliche Abgleich. Der Name allein nimmt niemanden neu auf (istMitglied unten): Eintraege
// ohne UUID helfen nur noch denen, die schon einmal aufgenommen wurden.
// Nennt ein Eintrag Discord-ID ("id" oder "discord") UND UUID, verbindet er ausserdem die Webanmeldung mit dem Spieler
// (kanal.js, Etappe 3); "username" ist dann der Discord-Name fuer die Weiterleitung ungelesener Nachrichten.

import { abdruck, jsonBis } from "./bytes.js";

const FRISCH_MS = 5 * 60_000;
const ALT_MS = 24 * 3_600_000;
const PAUSE_MS = 60000, PAUSE_OHNE_MS = 15000;   // nach einem Fehler: mit einer alten Liste, ganz ohne
const GROESSE = 256 * 1024;
const cache = new Map();          // Quelle -> { zeit, liste, fehler }

export const uuidNormal = (text) => String(text ?? "").replace(/-/g, "").toLowerCase();
const uuidGut = (text) => /^[0-9a-f]{32}$/.test(text);
const nameGut = (text) => /^[A-Za-z0-9_]{1,16}$/.test(text);
const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

function konfiguration(env, karte) {
  try {
    const cfg = JSON.parse(env.MITGLIEDER || "{}")[karte];
    return cfg && typeof cfg === "object" ? cfg : null;
  } catch {
    return null;
  }
}

export function mitgliederKonfiguriert(env, karte) {
  const cfg = konfiguration(env, karte);
  return !!(cfg && (typeof cfg.quelle === "string" || Array.isArray(cfg.uuids) || Array.isArray(cfg.namen) || Array.isArray(cfg.members) || Array.isArray(cfg.mitglieder)));
}

function aufnehmen(eingang, liste) {
  const eintraege = Array.isArray(eingang) ? eingang : Array.isArray(eingang?.members) ? eingang.members : Array.isArray(eingang?.mitglieder) ? eingang.mitglieder : null;
  if (!eintraege) return null;
  // nurName: Namen aus Eintraegen ohne UUID. Nur bei ihnen kann der Name ueberhaupt etwas belegen (istMitglied).
  const uuids = new Set(), namen = new Set(), nurName = new Set(), discord = new Map(), personen = new Map();
  // stab: Eintraege mit der Gruppe admin, mod oder support. "unsicher" (UUID nur aus dem Anzeigenamen geraten) zaehlt nicht.
  const stab = new Set();
  // ids: alle Discord-IDs der Liste, auch von Eintraegen ohne UUID (sie duerfen die ganze Karte sehen).
  const ids = new Set(), discordNamen = new Map(), rollen = new Map();
  for (const e of eintraege) {
    if (typeof e === "string") {
      const uuid = uuidNormal(e);
      if (uuidGut(uuid)) uuids.add(uuid);
      else if (nameGut(e)) { namen.add(e.toLowerCase()); nurName.add(e.toLowerCase()); }
      continue;
    }
    if (!e || typeof e !== "object" || e.aktiv === false || e.active === false) continue;
    const uuid = uuidNormal(e.uuid), nummer = String(e.discord ?? e.id ?? "");
    if (/^\d{17,20}$/.test(nummer)) {
      ids.add(nummer);
      discordNamen.set(nummer, text(e.username, 40) || text(e.name, 40));
    }
    if (uuidGut(uuid)) {
      uuids.add(uuid);
      const person = { name: text(e.mc, 16) || text(e.name, 32), discordName: text(e.username, 40) };
      personen.set(uuid, person);
      const sichtbare = new Map([["admin", "Admin"], ["mod", "Moderator"], ["support", "Support"], ["dev", "Entwicklung"], ["member", "Mitglied"]]);
      const gruppen = Array.isArray(e.rollen) ? e.rollen : [e.group];
      rollen.set(uuid, [...sichtbare].filter(([g]) => gruppen.includes(g)).map(([, name]) => name));
      if (["admin", "mod", "support"].includes(e.group) && !e.unsicher) stab.add(uuid);
      if (/^\d{17,20}$/.test(nummer)) discord.set(nummer, uuid);
    }
    for (const feld of [e.mc, e.name]) {
      if (!nameGut(feld)) continue;
      namen.add(String(feld).toLowerCase());
      if (!uuidGut(uuid)) nurName.add(String(feld).toLowerCase());
    }
  }
  return { uuids, namen, nurName, discord, personen, ids, stab, discordNamen, rollen };
}

async function holen(quelle, manuell = false) {
  const jetzt = Date.now(), alt = cache.get(quelle);
  if (alt?.liste && jetzt - alt.zeit < (manuell ? 15_000 : FRISCH_MS)) return alt.liste;
  // Nach einem Fehler nicht bei jeder Nachricht neu fragen (bis zu 8 s je Versuch). Und waehrend einer fragt, nehmen die anderen die alte Liste.
  if (alt?.pause > jetzt) return alt.liste && jetzt - alt.zeit < ALT_MS ? alt.liste : null;
  if (alt?.liste && jetzt - alt.zeit < ALT_MS) cache.set(quelle, { ...alt, pause: jetzt + PAUSE_MS });
  try {
    const url = new URL(quelle);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return alt?.liste || null;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Status " + response.status);
    const liste = aufnehmen(await jsonBis(response, GROESSE));
    if (!liste) throw new Error("keine Mitgliederliste");
    cache.set(quelle, { zeit: jetzt, liste });
    return liste;
  } catch (fehler) {
    // Ein kurzer Ausfall der Webseite sperrt niemanden aus, der schon in der zuletzt gelesenen Liste stand.
    if (alt?.liste && jetzt - alt.zeit < ALT_MS) {
      cache.set(quelle, { ...alt, pause: Date.now() + PAUSE_MS, fehler: String(fehler && fehler.message || fehler) });
      return alt.liste;
    }
    cache.set(quelle, { zeit: jetzt, pause: Date.now() + PAUSE_OHNE_MS, fehler: String(fehler && fehler.message || fehler) });
    return null;
  }
}

/** Die Mitgliederliste der Karte, oder null, wenn sie nicht feststeht. */
export async function mitglieder(env, karte, manuell = false) {
  const cfg = konfiguration(env, karte);
  if (!cfg) return null;
  const eintraege = [];
  for (const feld of [cfg.uuids, cfg.namen, cfg.members, cfg.mitglieder]) if (Array.isArray(feld)) eintraege.push(...feld);
  const direkt = eintraege.length ? aufnehmen(eintraege) : null;
  if (direkt) return direkt;
  return typeof cfg.quelle === "string" && cfg.quelle.length <= 300 ? holen(cfg.quelle, manuell) : null;
}

/** Nur eine oeffentlich lesbare Liste ("quelle"): Direkt eingetragene Mitglieder bleiben privat (spielersuche.js). */
export async function oeffentlicheMitglieder(env, karte) {
  const quelle = konfiguration(env, karte)?.quelle;
  return typeof quelle === "string" && quelle.length <= 300 ? holen(quelle) : null;
}

// Nur die UUID ist von Mojang belegt, den Namen meldet der Client selbst: Er allein oeffnet nichts, sonst kaeme jedes
// Konto mit dem (oeffentlichen) Namen eines Mitglieds herein. Er gilt nur noch fuer die, die schonAufgenommen nennt.
// Mojang fragen kann der Server nicht (aus Cloudflare gesperrt, 403).
export async function istMitglied(env, karte, uuid, name, schonAufgenommen) {
  const liste = await mitglieder(env, karte);
  if (!liste) return false;
  const u = uuidNormal(uuid);
  return liste.uuids.has(u) || (liste.nurName.has(String(name ?? "").toLowerCase()) && !!schonAufgenommen?.(u));
}

/** Oeffentliche, nicht ruecklesbare Kurzform der Mitglieder. Damit kann die Mod vorher leise pruefen, ob sie selbst gemeint ist. */
export async function fingerabdruecke(liste) {
  const aus = new Set();
  for (const uuid of liste?.uuids || []) aus.add("u:" + await abdruck(uuid));
  for (const name of liste?.namen || []) aus.add("n:" + await abdruck(name));
  return [...aus];
}
