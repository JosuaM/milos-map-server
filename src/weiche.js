// Die HTTP-Wege des Workers: was ohne Durable Object geht, sonst weiter an die Karte.
import { pruefen } from "./ticket.js";
import { STAB } from "./kanal.js";
import { antwort, KOPFZEILEN } from "./verwaltung.js";
import { kartenNamen, kartenCacheLeeren, karten } from "./karten.js";
import { mitgliederKonfiguriert } from "./beitritt.js";
import { sicherungDateien } from "./sicherung-dateien.js";
import { PROTOKOLL, betreiberStimmt, PRIVATKOPF, bearerStimmt, berichtAntwort, privat } from "./grundlagen.js";
import { leseweg, nurAngemeldet, ausweisAus } from "./zusehen.js";
import { ausZwischenspeicher, kachelAntwort } from "./einbau.js";
import { spielerWege } from "./spielersuche.js";
import { mitKopie, kopieAntwort } from "./ersatz.js";
import { ausliefern, packProbe } from "./packung.js";

// Webticket aus dem Team (Discord-Rolle Admin, Mod, Supporter) der Hauptkarte: darf die Kartenliste verwalten wie der Betreiber.
export async function adminTicket(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const t = await pruefen(token, [env.TICKET_SECRET, env.TICKET_SECRET_ALT], "karte", "s26");
  return STAB.includes(t?.stab);
}

// Das oeffentliche Verzeichnis, das die Mod aus dem eigenen Projektverzeichnis findet. Es nennt nur Serveradressen und IPs,
// keine Schluessel: Den persoenlichen Schluessel holt sich ein Mitglied erst nach seinem Klick ueber /<karte>/beitritt.
export let verzeichnisCache = { bis: 0, zeichen: "", daten: null };

export async function entdeckenVerzeichnis(env, kmap, frisch = false) {
  const zeichen = JSON.stringify(kmap), jetzt = Date.now();
  if (!frisch && verzeichnisCache.daten && verzeichnisCache.zeichen === zeichen && jetzt < verzeichnisCache.bis) {
    return antwort(verzeichnisCache.daten);
  }
  const namen = await kartenNamen(env);
  const gefunden = await Promise.all(Object.keys(kmap).filter((id) => mitgliederKonfiguriert(env, id)).map(async (id) => {
    try {
      const raum = env.RAUM.get(env.RAUM.idFromName(id), { locationHint: "weur" });
      const response = await raum.fetch(new Request(`https://verzeichnis/${id}/entdecken`));
      if (!response.ok) return null;
      const daten = await response.json();
      const server = [...new Set((daten.welten || []).flatMap((w) => w.server || []))];
      const ips = [...new Set((daten.welten || []).flatMap((w) => w.ips || []))];
      if (!server.length && !ips.length) return null;
      return { id, name: namen[id] || id, server, ips, mitglieder: daten.mitglieder || [], ...(daten.spielerquelle ? { spielerquelle: daten.spielerquelle } : {}) };
    } catch (fehler) {
      console.error("Entdecken:", id, fehler);
      return null;
    }
  }));
  const daten = { ab: PROTOKOLL.ab, bis: PROTOKOLL.bis, karten: gefunden.filter(Boolean) };
  // Ein leerer Stand kann auch ein noch kalter Mitgliederabruf sein: ihn nur kurz vorhalten.
  verzeichnisCache = { bis: jetzt + (daten.karten.length ? 60_000 : 5_000), zeichen, daten };
  return antwort(daten);
}

export default {
  // Gepackte alte Staende (packung.js) erst ganz zum Schluss passend zum Leser machen.
  async fetch(request, env, ctx) {
    const a = await weiter(request, env, ctx);
    return ausliefern(request, a);
  },
};

async function weiter(request, env, ctx) {
    const url = new URL(request.url);
    // Probe, ob Packen und Ausliefern in dieser Umgebung stimmen: ein kleines festes Stueck, ohne Datenbank und Speicher.
    if (url.pathname === "/packprobe" && request.method === "GET") return packProbe(env);
    // Die Registry der Karten (src/karten.js): oeffentlich die Liste, die Verwaltung nur mit Betreiber-Schluessel.
    if (url.pathname === "/karten" || url.pathname === "/karten/verwalten") {
      const reg = env.REG.get(env.REG.idFromName("karten"), { locationHint: "weur" });
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      if (url.pathname === "/karten") {
        if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
        return reg.fetch(request);
      }
      if (request.method !== "POST") return antwort({ fehler: "nur POST" }, 405);
      if (!(await betreiberStimmt(request, env)) && !(await adminTicket(request, env))) return antwort({ fehler: "falscher Schluessel" }, 401);
      const a = await reg.fetch(request);
      kartenCacheLeeren();
      return a;
    }
    const kmap = await karten(env);
    if (url.pathname === "/entdecken") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return entdeckenVerzeichnis(env, kmap, request.headers.get("Cache-Control") === "no-cache");
    }
    // Die Begruessung der Leitung als fertige Kopie, fuer Seiten, bei denen die Leitung nicht zustande kommt.
    const stand = /^\/([a-z0-9]{1,24})\/stand$/.exec(url.pathname);
    if (stand && Object.hasOwn(kmap, stand[1]) && request.method === "GET") {
      return (!nurAngemeldet(env, stand[1]) && await kopieAntwort(env, stand[1], "stand.json")) || antwort({ fehler: "nicht_gefunden" }, 404);
    }
    // Karte nur fuer Angemeldete (zusehen.js): Ihre Lesewege prueft das Durable Object.
    const lese = leseweg(url.pathname);
    if (lese && Object.hasOwn(kmap, lese[0]) && nurAngemeldet(env, lese[0])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      const a = await env.RAUM.get(env.RAUM.idFromName(lese[0]), { locationHint: "weur" }).fetch(request);
      if (a.status === 101) return a;
      const kopf = new Headers(a.headers);   // nie in einen gemeinsamen Zwischenspeicher
      kopf.set("Cache-Control", a.status === 200 && url.pathname.includes("/kachel/") ? "private, max-age=31536000, immutable" : "private, no-store");
      return new Response(a.body, { status: a.status, headers: kopf });
    }
    const kachel = await ausZwischenspeicher(request, url, ctx, () => kachelAntwort(request, url, env, kmap));
    if (kachel) return kachel;
    // Lesewege mit fertiger Kopie (ersatz.js): schonen die Datenbank und gehen auch, wenn sie nicht geht.
    if (lese && Object.hasOwn(kmap, lese[0]) && request.method === "GET" && !request.headers.has("Authorization")) {
      const fertig = await mitKopie(request, url, env, ctx, lese[0]);
      if (fertig) return fertig;
    }
    const info = /^\/([a-z0-9]{1,24})\/info$/.exec(url.pathname);
    if (info && Object.hasOwn(kmap, info[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return env.RAUM.get(env.RAUM.idFromName(info[1]), { locationHint: "weur" }).fetch(request);
    }
    const geschichte = /^\/([a-z0-9]{1,24})\/geschichte(?:\/[0-9TZ-]+\/index\.json)?$/.exec(url.pathname);
    if (geschichte && Object.hasOwn(kmap, geschichte[1])) {
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return env.RAUM.get(env.RAUM.idFromName(geschichte[1]), { locationHint: "weur" }).fetch(request);
    }
    const lobby = /^\/([a-z0-9]{1,24})\/lobby$/.exec(url.pathname);
    if (lobby && Object.hasOwn(kmap, lobby[1])) {
      if (request.method !== "POST") return antwort({ fehler: "nur POST" }, 405);
      if (!(await bearerStimmt(request, env.SCHLUESSEL_ADMIN))) return antwort({ fehler: "kein Admin-Zugang" }, 401);
      return env.RAUM.get(env.RAUM.idFromName(lobby[1]), { locationHint: "weur" }).fetch(request);
    }
    // Die naechtliche Kopie des Betreibers (sicherung.js), nur mit eigenem Schluessel; ohne ihn gibt es den Weg nicht.
    const sicherung = /^\/([a-z0-9]{1,24})\/sicherung(\/dateien)?$/.exec(url.pathname);
    if (sicherung && Object.hasOwn(kmap, sicherung[1])) {
      if (!(await bearerStimmt(request, env.SICHERUNG_SCHLUESSEL))) return antwort({ fehler: "kein Zugang" }, 401);
      if (sicherung[2]) return sicherungDateien(request, env, ctx, url);
      return env.RAUM.get(env.RAUM.idFromName(sicherung[1]), { locationHint: "weur" }).fetch(request);
    }
    const fehlerbericht = /^\/([a-z0-9]{1,24})\/fehlerbericht$/.exec(url.pathname);
    if (fehlerbericht && Object.hasOwn(kmap, fehlerbericht[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      if (request.method !== "POST" && request.method !== "GET") return berichtAntwort({ ok: false }, 405);
      // Senden geht auch ganz ohne Zeile (fremde Nutzer der Mod), aber nur an die erste Karte; alles andere braucht einen Ausweis.
      const ohne = request.method === "POST" && !request.headers.has("Authorization") && fehlerbericht[1] === Object.keys(kmap)[0];
      if (!ohne && !/^Bearer [^\s]{1,2048}$/.test(request.headers.get("Authorization") || "")) return berichtAntwort({ ok: false }, 401);
      return env.RAUM.get(env.RAUM.idFromName(fehlerbericht[1]), { locationHint: "weur" }).fetch(request);
    }
    const weltkarte = /^\/([a-z0-9]{1,24})\/weltkarte$/.exec(url.pathname);
    if (weltkarte && request.method === "GET" && Object.hasOwn(kmap, weltkarte[1])) {
      return env.RAUM.get(env.RAUM.idFromName(weltkarte[1]), { locationHint: "weur" }).fetch(request);
    }
    const beitritt = /^\/([a-z0-9]{1,24})\/(beitritt|entdecken)$/.exec(url.pathname);
    if (beitritt && Object.hasOwn(kmap, beitritt[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      const erlaubt = beitritt[2] === "beitritt" ? ["GET", "POST"] : ["GET"];
      if (!erlaubt.includes(request.method)) return antwort({ fehler: "nur " + erlaubt.join("/") }, 405);
      return env.RAUM.get(env.RAUM.idFromName(beitritt[1]), { locationHint: "weur" }).fetch(request);
    }
    const verwalten = /^\/([a-z0-9]{1,24})\/verwalten$/.exec(url.pathname);
    if (verwalten && Object.hasOwn(kmap, verwalten[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      if (request.method !== "POST") return antwort({ fehler: "nur POST" }, 405);
      // Der Betreiber-Schluessel, oder etwas in Form eines Tickets bzw. Kanaltokens: Das prueft erst das Durable Object.
      const zusage = /^Bearer [\w-]{1,1500}\.[\w-]{1,100}$/.test(request.headers.get("Authorization") || "");
      if (!zusage && !(await betreiberStimmt(request, env))) return antwort({ fehler: "falscher Schluessel" }, 401);
      return env.RAUM.get(env.RAUM.idFromName(verwalten[1]), { locationHint: "weur" }).fetch(request);
    }
    const welten = /^\/([a-z0-9]{1,24})\/welten$/.exec(url.pathname);
    if (welten && request.method === "GET" && Object.hasOwn(kmap, welten[1])) {
      return env.RAUM.get(env.RAUM.idFromName(welten[1]), { locationHint: "weur" }).fetch(request);
    }
    // Etappe 3: geschuetzte Kacheln, Bilder, Integration. Ausweis und Rechte prueft das Durable Object.
    const etappe3 = /^\/([a-z0-9]{1,24})\/(?:(dienst)|(blobs)(?:\/[a-z0-9_-]{1,60})?|(geschuetzt)\/(?:paket|kachel\/[a-z_]{1,32}\/-?\d{1,7}_-?\d{1,7}\/\d{1,10}-\d{1,10}))$/.exec(url.pathname);
    if (etappe3 && Object.hasOwn(kmap, etappe3[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      const [, karte, dienst, blobs] = etappe3;
      const post = dienst || (blobs && url.pathname === `/${karte}/blobs`) || url.pathname === `/${karte}/geschuetzt/paket`;
      if (request.method !== (post ? "POST" : "GET")) return antwort({ fehler: post ? "nur POST" : "nur GET" }, 405);
      // Ohne Zusage gar nicht erst wecken. Ein oeffentliches Bild braucht keine.
      if (!/^Bearer [^\s]{1,2048}$/.test(request.headers.get("Authorization") || "") && !(blobs && !post)) return privat({ ok: false, fehler: "kein_recht" }, 401);
      return env.RAUM.get(env.RAUM.idFromName(karte), { locationHint: "weur" }).fetch(request);
    }
    // Galerie der Webseite (galerie.js: nur Ordner und Bildnummern) und die freigegebenen Fotos auf der Karte, fuer jeden.
    const galerie = /^\/([a-z0-9]{1,24})\/(?:galerie|fotos)$/.exec(url.pathname);
    if (galerie && request.method === "GET" && Object.hasOwn(kmap, galerie[1])) {
      return env.RAUM.get(env.RAUM.idFromName(galerie[1]), { locationHint: "weur" }).fetch(request);
    }
    // Biome (biome.js): ohne Ausweis nur, was oeffentlich ist; das prueft das Durable Object.
    const biome = /^\/([a-z0-9]{1,24})\/biome(?:\/[a-z_]{1,32}\/-?\d{1,5}_-?\d{1,5})?$/.exec(url.pathname);
    if (biome && Object.hasOwn(kmap, biome[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return env.RAUM.get(env.RAUM.idFromName(biome[1]), { locationHint: "weur" }).fetch(request);
    }
    // Blocksaeulen (saeulen.js): ohne Ausweis nur die Aussenseiten in den Gebieten; das prueft das Durable Object.
    const saeulen = /^\/([a-z0-9]{1,24})\/saeulen(?:\/[a-z_]{1,32}\/-?\d{1,6}_-?\d{1,6})?$/.exec(url.pathname);
    if (saeulen && Object.hasOwn(kmap, saeulen[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return env.RAUM.get(env.RAUM.idFromName(saeulen[1]), { locationHint: "weur" }).fetch(request);
    }
    // Eigener Stand fuer das Konto der Webseite: nur mit Ausweis, das prueft das Durable Object.
    const ich = /^\/([a-z0-9]{1,24})\/(?:ich|spielerbilder)$/.exec(url.pathname);
    if (ich && Object.hasOwn(kmap, ich[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      if (!ausweisAus(request)) return berichtAntwort({ ok: false, fehler: "kein_recht" }, 401);
      return env.RAUM.get(env.RAUM.idFromName(ich[1]), { locationHint: "weur" }).fetch(request);
    }
    // Spielersuche und Clans (spielersuche.js): nur oeffentliche Angaben, braucht kein Durable Object.
    const suche = /^\/([a-z0-9]{1,24})\/(spielersuche|clans)$/.exec(url.pathname);
    if (suche && Object.hasOwn(kmap, suche[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPFZEILEN });
      if (request.method !== "GET") return antwort({ fehler: "nur GET" }, 405);
      return spielerWege(env, suche[1], suche[2], url, request);
    }
    const treffer = /^\/([a-z0-9]{1,24})\/(senden|zusehen|mitglieder)?$/.exec(url.pathname);
    if (!treffer || !Object.hasOwn(kmap, treffer[1])) return new Response("Nicht gefunden", { status: 404 });
    if (!treffer[2]) return new Response("Kartenserver. Die ganze Zeile (mit dem Teil hinter #) gehoert in die Karten-Mod.\n");
    if (request.method !== "GET" || (request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
      return new Response("Nur WebSocket", { status: 426 });
    }
    return env.RAUM.get(env.RAUM.idFromName(treffer[1]), { locationHint: "weur" }).fetch(request);
}
