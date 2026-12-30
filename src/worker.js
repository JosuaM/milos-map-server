// Kartenserver der Gemeinschaftskarte (Cloudflare Worker + Durable Object). Doku: Home, docs/gemeinschaftskarte.md. Protokoll:
//
//   wss://<host>/<karte>/zusehen[?ab=<e>.<nr>.<r>]   ohne Schluessel, nur lesend
//   wss://<host>/<karte>/senden                  Schluessel, dann Ausweis (Spielerzertifikat), dann Aenderungsteile
//
// Senden:  1. -> {"schluessel":"...","p":3}                          <- {"zufall":"<64 hex>"}
//               p = Protokollfassung der Mod (fehlt = 1). Passt sie nicht: Schliessen mit 4005 "Protokoll: mod" (Mod zu alt)
//               oder 4005 "Protokoll: server" (Mod neuer als dieser Server). Es gilt nur p 3 (Mod ab 0.7.0): Die Mod schickt keine
//               Bilder mehr, nur Blocknamen. Aeltere Mods (p 1 und 2) schickten Bilder mit, nach denen die Karte aussah wie das
//               Texturpaket des Ersten, der einen Block meldete; sie werden abgewiesen.
//          2. -> {"uuid","name","ablauf","key","mojang","unterschrift"}   <- {"ok":true,"uuid","name"}
//               ablauf = Ablauf des Zertifikats in ms, key = oeffentlicher Schluessel des Spielers (DER, base64),
//               mojang = publicKeySignatureV2 (base64), unterschrift = SHA256withRSA ueber ausweistext() (base64).
//               Ab p 2 dazu "welt":{"adresse","kennung","ip"?}: wo die Mod gerade ist ("ip" ab Mod 0.19.0: die wirklich verbundene
//               Netzadresse, nur fuer das automatische Entdecken-Angebot des Besitzers). Keine erlaubte Welt: Schliessen mit 4006 "Welt".
//               Angenommen wird nur, was in den Gebieten dieser Welt liegt. Aendert der Betreiber sie: Schliessen mit 1012 "Gebiete neu".
//          3. -> binaer: ein Teil (gzip, Format aus s26map/mod_live.py)  <- {"nr":N}  oder  {"fehler":"zu oft"|"zu gross"|"ungueltig"|"voll"}
//             Abgelehnt: Schliessen mit 4002 "Ausweis ungueltig: <grund>", grund = format, abgelaufen, mojang oder unterschrift.
//             Steht ORIGINALE in wrangler.jsonc und laesst der Betreiber nur die Original-Mod zu (Vorgabe, karten.js), schickt die
//             Mod in 2 dazu "fassung":{"version","beweis"}, beweis = SHA-256(zufall als Text + Bytes der JAR) in hex. Ohne
//             "fassung": Schliessen mit 4005 "Fassung: mod". Kein passender Beweis: 4002 "Ausweis ungueltig: original".
//             Originale gerade nicht lesbar: 1012. Gebraucht nur zum Senden, nicht fuer offene Karten (original.js).
//             Nennt PALETTEN fuer die Karte eine Adresse, steht sie als "palette" in der ok-Antwort: {"ab":20000,"bloecke":[[Name,Flags],...]},
//             die Bloecke, deren Bild die Karte kennt (Nummer = ab + Stelle). Pflege: texturen.mjs der Mod (Home, apps/minecraft-karte).
//             Nennt MODS eine, steht sie als "mod" darin: dort liegt {"version":"1.2.3","link":"https://..."}, die neueste Mod (link freiwillig).
//             "orte":true heisst: Die Mod darf melden, wo sie steht: -> {"ort":{"d","x","z","afk"?}} (hoechstens etwa jede Sekunde, nur bei
//             Bewegung oder Statuswechsel; x, z in Bloecken, auch gebrochen) oder {"ort":null} (nicht mehr zeigen). Ohne Antwort.
//             "afk":true heisst nur: Der Client des Spielers hat seit drei Minuten keine Eingabe oder Kopfbewegung gesehen. Nur innerhalb der Gebiete,
//             nur im Arbeitsspeicher.
//             Steht "verwalten":"besitzer"|"team" in der ok-Antwort, darf diese UUID die Karte im Spiel verwalten:
//             -> {"verwalten":{"id":N,"was":...}}  <- {"verwaltet":{"id":N,...}} (Befehle wie in verwaltung.js).
//          4. -> {"pruefen":...} und {"fertig":...}, wenn die ok-Antwort "abgleich":true sagt: Protokoll oben in abgleich.js.
//             Zu schnell oder in zu vielen Kacheln auf einmal: "zu oft", die Mod versucht es gleich wieder.
//             Spalten, die gerade eben genau so angenommen wurden (mehrere Spieler sehen denselben Block), fallen weg; die Antwort bleibt {"nr":N}.
//             Teil (Kopf): {"tex":[[Nummer, Flags, Blockname, Farbe]], "n":{...}} und danach die Spalten. Nummern bis 39999 sind Bloecke, die die
//             Karte kennt (bis 19999 der Atlas der Grundkarte, ab 20000 der Block-Atlas der Webseite). Ein Block, den die Mod nicht in der
//             Liste fand, bekommt von der Mod eine Nummer von 40000 bis 49999 und steht in "tex" (Name, Flags, Farbe 0..0xFFFFFF);
//             der Server vergibt ihm ab 50000 eine feste Nummer, die Karte zeigt ihn als Farbflaeche, bis er im Block-Atlas steht.
//             Ist die Liste voll, bekommt er ab 60000 (+ Flags) die graue Ersatzflaeche; abgewiesen wird deshalb nichts.
//             Bilder nimmt der Server nie an.
// Zusehen: <- {"e":Epoche,"r":R,"b":N,"k":{Dimension:{"x_z":Stand}}}, dann je Teil binaer: Nummer (u32 LE) + Teil, nach dem Bestand
//          {"stand":N}, danach live. Wo die Spieler gerade sind: <- {"orte":[[Name,Dimension,x,z,afk?],...]} (immer die ganze Liste; x, z gebrochen).
//          Ist etwas neu eingebaut: <- {"e","r","b":N,"k":{nur die neuen Staende}}. Teile bis b stecken in den Kacheln.
//          Neues e oder r heisst: alles von vorher wegwerfen (r steigt, wenn der Betreiber etwas geloescht hat, danach kommt der ganze Bestand).
// Gebiete koennen "hoehe":{"von","bis"} tragen (Querschnitt statt Oberflaeche, nur der Betreiber setzt es, Format in welten.js).
// Welche Welten und Gebiete gelten: GET https://<host>/<karte>/welten mit Authorization: Bearer <Schluessel der Spieler>
//          <- {"welten":[...]}, "welten":null heisst: diese Karte nimmt alles an. Nennt ANSEHEN die Karte, steht "ansehen":{"basis","bloecke"}
//          dabei: wo ihre Grundkarte und der Block-Atlas liegen (fuer die Karte im Spiel). Der Schluessel ist
//          SCHLUESSEL_<KARTE>, sonst SCHLUESSEL_MEMBERS (einer fuer alle Karten).
// Oeffentlich ohne Schluessel: GET https://<host>/karten -> {"karten":[{"id","name"}]} (Registry, src/karten.js)
//          und GET https://<host>/<karte>/info -> {"name","gebiete":[...]} (Namen, Dimensionen, Koordinaten, hoehe;
//          gebiete:null heisst: diese Karte nimmt alles an). Beides fuer den oeffentlichen Kartenbetrachter.
// Automatische Verbindung fuer Mitglieder (src/beitritt.js): GET https://<host>/entdecken -> {"ab","bis","karten":[{id,name,server,ips,mitglieder}]}
//          mit SHA-256-Fingerabdruecken statt Klartext. GET /<karte>/entdecken ist derselbe Stand fuer eine Karte.
//          GET /<karte>/beitritt -> {"zufall"}; POST mit dem dazu unterschriebenen Mojang-Ausweis -> {"zeile"}.
//          Die Zeile enthaelt einen persoenlichen, an die UUID gebundenen Schluessel. Tempo und Lebensdauer in GRENZEN.
// Verwalten (nur mit Betreiber-Schluessel): POST https://<host>/<karte>/verwalten, Befehle oben in verwaltung.js.
//          Und POST https://<host>/karten/verwalten (anlegen, umbenennen, liste) — Karten ohne Deploy (src/karten.js).
//   https://<host>/<karte>/kachel/<dim>/<x>_<z>/<e>-<Stand>   eine eingebaute Kachel (256 x 256 Bloecke), Format in einbau.js
//
// Etappe 3 (Protokoll 4, Objekte, geschuetzte Erkundung, Sperrzonen; Doku OBJEKTE.md, Code kanal.js und objekte/):
//   senden p=4: erste Nachricht {"schluessel","p":4,"objektformat":1}, im Ausweis zusaetzlich "positionen":true|false. Antwort auf
//          ein Teil: {"nr":N,"g":M} (M: Nummer in der geschuetzten Schicht). p=3 bleibt genau wie oben.
//   wss://<host>/<karte>/mitglieder               Ticket oder Kanaltoken als erste Nachricht; Objekte und beide Kartenschichten
//   wss://<host>/<karte>/zusehen?objekte=1        dazu die oeffentlichen Objekte
//   https://<host>/<karte>/geschuetzt/kachel/...  und  /<karte>/blobs[/<id>]  (Authorization: Bearer), /<karte>/dienst
//
// Kosten: nur Gratis-Tarif. Alles hier ist begrenzt (GRENZEN), geschrieben wird gebuendelt.
import { DurableObject } from "cloudflare:workers";
import MOJANG from "./mojang.json";
import { Einbau, FEGEN, ausZwischenspeicher, kachelAntwort, zweiteSchicht } from "./einbau.js";
import { Kanal, zufallHex, STAB } from "./kanal.js";
import { gesperrt, kartenSperre, chunkOeffentlich, abgleichErlaubt } from "./zonen.js";
import { istHoehle, ANTEIL } from "./hoehlen.js";
import { Abgleich } from "./abgleich.js";
import { Alter } from "./alter.js";
import { Biome } from "./biome.js";
import { Saeulen } from "./saeulen.js";
import { BERICHT, Fehlerberichte } from "./fehlerberichte.js";
import { istTeam, darfVoll } from "./objekte/rechte.js";
import { Verwaltung, antwort, benutzteTexturen, ohne, KOPFZEILEN } from "./verwaltung.js";
import { finden, darin, istLobby, serverAdresse, zielDim, DIMS } from "./welten.js";
import { Karten, karten, kartenNamen, kartenCacheLeeren } from "./karten.js";
import { originalPruefen } from "./original.js";
import { spielerquelle } from "./spielerquelle.js";
import { spielerWege } from "./spielersuche.js";
import { naechsterAblauf } from "./inselbot.js";
import { pruefen } from "./ticket.js";
import { abdruck, hex, jsonBis, lesenBis, packen, verbinden } from "./bytes.js";
import { wegpunkteAbgleichen } from "./wegpunkte.js";
import { AUSWEIS, nurAngemeldet, leseweg, ausweisAus } from "./zusehen.js";
import { fingerabdruecke, istMitglied, mitglieder, mitgliederKonfiguriert } from "./beitritt.js";

export { Karten };

export const GRENZEN = {
  nachricht: 256 * 1024,            // ein Teil, gepackt
  entpackt: 2 * 1024 * 1024,        // ein Teil, ausgepackt (etwa 60.000 Spalten)
  text: 16 * 1024,                  // Schluessel, Ausweis, Fragen des Abgleichs
  texturenJeTeil: 128,           // unbekannte Bloecke je Teil
  texturenJeKarte: 4000,           // unbekannte Bloecke je Karte (bis sie im Block-Atlas stehen)
  neueBloeckeJeSpieler: 500,        // davon darf eine UUID so viele neu anlegen (solange der Server wach ist)
  kachelnJeSpieler: 300,            // in so vielen Kacheln darf eine UUID ...
  kachelFensterMs: 600000,          // ... je so viel Zeit aendern; jede kostet beim Einbauen einen R2-Schreibaufruf
  teileStoss: 30,                   // Tempo je UUID: so viele Teile sofort ...
  teileJeSekunde: 6,                // ... danach so viele je Sekunde
  bytesStoss: 4 * 1024 * 1024,
  bytesJeSekunde: 256 * 1024,
  teileAmTag: 100000,               // je Karte
  speicher: 20 * 1024 * 1024,       // je Karte, alles noch nicht Eingebaute
  zeile: 512 * 1024,                // so gross darf eine Sammelzeile in SQLite werden (Cloudflare erlaubt 2 MB)
  sofortSchreiben: 256 * 1024,      // liegt so viel im Puffer, wird nicht erst auf den Wecker gewartet
  ortStoss: 8,                      // Ortsmeldungen je UUID sofort ...
  ortJeSekunde: 4,                  // ... danach so viele je Sekunde
  orteAbstandMs: 500,               // die Liste geht hoechstens so oft hinaus
  // Takt fuer Mods mit Protokoll 4 (Freistufe: 20 eingehende Nachrichten = 1 Anfrage, 100.000 am Tag): so schnell meldet
  // eine allein, je mehr es sind desto seltener (zusammen hoechstens 10 je Sekunde), ohne Zuschauer nur ab und zu.
  ortTaktMs: 500,
  ortTaktJeSpielerMs: 100,
  ortTaktMaxMs: 2000,
  ortTaktRuheMs: 10000,
  zuseher: 500,
  sender: 100,
  unangemeldet: 30,                 // davon hoechstens so viele ohne Ausweis, der aelteste macht Platz
  jeSpieler: 3,                     // Verbindungen derselben UUID
  anmeldenMs: 30000,
  beitrittJeStunde: 8,             // automatische Beitritte je UUID ...
  beitrittJeIp: 30,                // ... und je Netzadresse
  beitrittZufallMs: 120000,        // so lange gilt die Zufallszahl des Beitritts
  beitrittZufaelle: 256,           // hoechstens so viele unbenutzte Zufallszahlen gleichzeitig; die aelteste weicht
  zuseherJeIp: 30,                  // Zusehende je Netzadresse, damit nicht einer alle Plaetze belegt
  zuseherNeuStoss: 60,              // neue Zuseher-Verbindungen je Netzadresse sofort (jede bekommt alles Uneingebaute) ...
  zuseherNeuAlleMs: 2000,           // ... danach eine alle zwei Sekunden
  // Freistufe: 20 eingehende Nachrichten = 1 Anfrage. Weit ueber allem, was eine Mod schickt (Teile 6, Orte 4, Abgleich 6 je s).
  nachrichtenStoss: 1500,           // Nachrichten je UUID sofort ...
  nachrichtenJeSekunde: 25,         // ... danach so viele je Sekunde ...
  nachrichtenAmTag: 250000,         // ... und so viele am Tag
  // Jede Verbindung mit p=4 beginnt einen Verlauf und schreibt Zeilen (Freistufe: 100.000 am Tag).
  verbindenStoss: 30,
  verbindenAlleMs: 30000,
  berichteAmTag: 200,               // Fehlerberichte je Karte
  // So lange sammelt der Server, bevor er schreibt. Jedes Schreiben zaehlt gegen 100.000 Zeilen am Tag (Gratis-Tarif). Unter den
  // etwa 10 s bleiben, nach denen ein untaetiges Durable Object schlafen geht und den Puffer vergisst.
  buendelMs: 8000,
  doppeltMs: 10000,                 // so lange gilt dieselbe Spalte von einem anderen Spieler als schon gemeldet
  doppeltSpalten: 50000,            // so viele Spalten merkt er sich dafuer hoechstens
};
const PROTOKOLL = { ab: 3, bis: 4 };  // diese Fassungen der Mod versteht er (4: Etappe 3)
const BLOCK_BIS = 40000;            // darunter: Nummern der Atlanten (Grundkarte bis 19999, Block-Atlas ab 20000)
const MOD_AB = 40000;               // so nummeriert die Mod die Bloecke, die sie im selben Teil vorstellt (bis 49999)
const EIGENE_AB = 50000;            // Nummern, die der Server fuer unbekannte Bloecke vergibt
const ERSATZ_AB = 60000;            // + Flags: die eine graue Flaeche fuer alle, die keine eigene Nummer mehr bekommen
const ERSATZ = { farbe: 0x808080, name: "gemeinschaftskarte:unbekannt" };
const BLOCKNAME = /^[a-z0-9_.-]{1,64}:[a-z0-9_.\/-]{1,96}$/;

const json = (ws, daten) => { try { ws.send(JSON.stringify(daten)); } catch {} };
const zu = (ws, code, grund) => { try { ws.close(code, grund); } catch {} };
const enc = new TextEncoder(), dec = new TextDecoder();
const vonB64 = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));

// Der Betreiber-Schluessel, geprueft hier, bevor ein Durable Object ueberhaupt geweckt wird.
async function betreiberStimmt(request, env) {
  const soll = env.SCHLUESSEL_BETREIBER, hat = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  return !!soll && soll.length >= 32 && (await gleich(hat, soll));
}

// Webticket aus dem Team (Discord-Rolle Admin, Mod, Supporter) der Hauptkarte: darf die Kartenliste verwalten wie der Betreiber.
async function adminTicket(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const t = await pruefen(token, [env.TICKET_SECRET, env.TICKET_SECRET_ALT], "karte", "s26");
  return STAB.includes(t?.stab);
}

// Das oeffentliche Verzeichnis, das die Mod aus dem eigenen Projektverzeichnis findet. Es nennt nur Serveradressen und IPs,
// keine Schluessel: Den persoenlichen Schluessel holt sich ein Mitglied erst nach seinem Klick ueber /<karte>/beitritt.
let verzeichnisCache = { bis: 0, zeichen: "", daten: null };
async function entdeckenVerzeichnis(env, kmap, frisch = false) {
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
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
    const etappe3 = /^\/([a-z0-9]{1,24})\/(?:(dienst)|(blobs)(?:\/[a-z0-9_-]{1,60})?|(geschuetzt)\/kachel\/[a-z_]{1,32}\/-?\d{1,7}_-?\d{1,7}\/\d{1,10}-\d{1,10})$/.exec(url.pathname);
    if (etappe3 && Object.hasOwn(kmap, etappe3[1])) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: PRIVATKOPF });
      const [, karte, dienst, blobs] = etappe3;
      const post = dienst || (blobs && url.pathname === `/${karte}/blobs`);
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
  },
};

// Was der Spieler unterschreibt. Adresse und Karte stehen darin, damit ein fremder Kartenserver die Antwort nicht weiterreichen kann.
export const ausweistext = (host, karte, zufall, name) => `gemeinschaftskarte:v1:${host}:${karte}:${zufall}:${name}`;

async function gleich(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))));
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

function bearerStimmt(request, soll) {
  const hat = request.headers.get("Authorization") || "";
  return typeof soll === "string" && soll.length >= 32 && hat.length <= 519 && hat.startsWith("Bearer ") && gleich(hat.slice(7), soll);
}

const privat = (daten, status = 200) => Response.json(daten, { status, headers: { "Cache-Control": "no-store" } });

function kleineAnfrage(request, max) {
  return /^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "") ? jsonBis(request, max) : null;
}

const rsa = (der, hash) => crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);

// Prueft, dass Mojang diesen Schluessel fuer diese UUID signiert hat und dass der Absender ihn besitzt. Der Name ist nur gemeldet.
// Zurueck: "" wenn alles stimmt, sonst der Grund (die Mod sagt ihn dem Spieler).
async function ausweisFehler(env, a, uuid, text) {
  try {
    if (!Number.isSafeInteger(a.ablauf)) return "format";
    if (a.ablauf < Date.now()) return "abgelaufen";
    const der = vonB64(a.key);
    const signiert = new Uint8Array(24 + der.length);
    signiert.set(Uint8Array.from(uuid.match(/../g), (h) => parseInt(h, 16)));
    new DataView(signiert.buffer).setBigInt64(16, BigInt(a.ablauf));
    signiert.set(der, 24);
    const mojang = vonB64(a.mojang);
    const vertraut = env.MOJANG_TEST ? JSON.parse(env.MOJANG_TEST) : MOJANG;   // MOJANG_TEST gibt es nur lokal in .dev.vars
    let echt = false;
    for (const k of vertraut) {
      if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", await rsa(vonB64(k), "SHA-1"), mojang, signiert)) { echt = true; break; }
    }
    if (!echt) return "mojang";
    return (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", await rsa(der, "SHA-256"), vonB64(a.unterschrift), enc.encode(text))) ? "" : "unterschrift";
  } catch {
    return "format";
  }
}

async function auspacken(bytes, hoechstens) {
  const leser = new Response(bytes).body.pipeThrough(new DecompressionStream("gzip")).getReader();
  const stuecke = [];
  let n = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    n += value.length;
    if (n > hoechstens) { leser.cancel().catch(() => {}); throw new Abweisung("zu gross"); }
    stuecke.push(value);
  }
  return verbinden(stuecke, n);
}
const PRIVATKOPF = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Max-Age": "86400" };
const berichtAntwort = (daten, status = 200) => Response.json(daten, { status, headers: { ...PRIVATKOPF, "Cache-Control": "no-store" } });
const BLOB_BYTES = 700 * 1024;

class Abweisung extends Error {}
const ungueltig = () => { throw new Abweisung("ungueltig"); };

// Liest und prueft ein Teil. Zurueck: Kopf (nur die erlaubten Felder) und der Koerper.
function zerlegen(roh) {
  if (roh.length < 8 || roh[0] !== 0x53 || roh[1] !== 0x32 || roh[2] !== 0x36 || roh[3] !== 0x4c) ungueltig();
  const laenge = new DataView(roh.buffer, roh.byteOffset).getUint32(4, true);
  if (8 + laenge > roh.length) ungueltig();
  let kopf;
  try { kopf = JSON.parse(dec.decode(roh.subarray(8, 8 + laenge))); } catch { ungueltig(); }
  if (!kopf || typeof kopf.n !== "object" || !kopf.n || Array.isArray(kopf.n)) ungueltig();
  const tex = kopf.tex ?? [];
  if (!Array.isArray(tex) || tex.length > GRENZEN.texturenJeTeil) ungueltig();
  const eigene = new Set();
  for (const t of tex) {
    // Genau [Nummer, Flags, Blockname, Farbe]: ein Bild (oder ein Eintrag der alten Form mit PNG) ist ungueltig.
    if (!Array.isArray(t) || t.length !== 4 || !Number.isInteger(t[0]) || t[0] < MOD_AB || t[0] >= EIGENE_AB || eigene.has(t[0])) ungueltig();
    if (!Number.isInteger(t[1]) || t[1] < 0 || t[1] > 255) ungueltig();
    if (typeof t[2] !== "string" || !BLOCKNAME.test(t[2]) || !Number.isInteger(t[3]) || t[3] < 0 || t[3] > 0xffffff) ungueltig();
    eigene.add(t[0]);
  }
  const dims = Object.entries(kopf.n);
  if (!dims.length || dims.length > 4) ungueltig();
  let soll = 0;
  for (const [dim, k] of dims) {
    if (!/^[a-z_]{1,32}$/.test(dim) || !Number.isInteger(k) || k < 1) ungueltig();
    soll += 32 * k;
  }
  if (soll !== roh.length - 8 - laenge) ungueltig();
  const koerper = roh.slice(8 + laenge);
  const sicht = new DataView(koerper.buffer);
  let o = 0;
  for (const [, k] of dims) {
    for (let j = 0; j < 2 * k; j++) if (Math.abs(sicht.getInt32(o + 4 * j, true)) > 30000000) ungueltig();
    const n0 = o + 8 * k, c0 = n0 + 12 * k;
    for (let j = 0; j < 3 * k; j++) {
      const nummer = sicht.getUint16(n0 + 2 * j, true);
      if (nummer >= BLOCK_BIS && !eigene.has(nummer)) ungueltig();
      if (sicht.getUint32(c0 + 4 * j, true) > 0xffffff) ungueltig();
    }
    o += 32 * k;
  }
  return { tex, dims, koerper, alt: kopf.alt === true };
}

export class Karte extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS teile (id INTEGER PRIMARY KEY, bis INTEGER NOT NULL, daten BLOB NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS texturen (hash TEXT PRIMARY KEY, nr INTEGER NOT NULL) WITHOUT ROWID");
    // Bis Mod 0.6.0 stand hier der Hash eines mitgebrachten Bildes; heute der eines unbekannten Blocks, dazu seine Farbe.
    if (!this.sql.exec("PRAGMA table_info(texturen)").toArray().some((c) => c.name === "farbe")) this.sql.exec("ALTER TABLE texturen ADD COLUMN farbe INTEGER NOT NULL DEFAULT 0");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, e INTEGER NOT NULL, nr INTEGER NOT NULL, bytes INTEGER NOT NULL, tag TEXT NOT NULL, heute INTEGER NOT NULL)");
    this.m = this.sql.exec("SELECT e, nr, bytes, tag, heute FROM meta WHERE id = 1").toArray()[0];
    if (!this.m) {
      this.m = { e: neueEpoche(), nr: 0, bytes: 0, tag: "", heute: 0 };
      this.sql.exec("INSERT INTO meta VALUES (1, ?, 0, 0, '', 0)", this.m.e);
    }
    this.verw = new Verwaltung(this);
    this.einbau = new Einbau(this);
    this.abgleich = new Abgleich(this);
    this.biome = new Biome(this);
    this.saeulen = new Saeulen(this);
    this.alter = new Alter(this);
    this.puffer = [];               // angenommen und verteilt, aber noch nicht geschrieben
    this.pufferBytes = 0;
    this.buendelMs = GRENZEN.buendelMs;
    this.geschuetzteSchicht();
    this.tempo = new Map();         // UUID -> { zeit, teile, bytes }
    this.ortTempo = new Map();      // UUID -> { zeit, frei }
    this.beitrittsZufaelle = new Map(); // Zufall -> Ablauf, nur im Arbeitsspeicher und nur wenige Sekunden
    this.beitrittsTempo = new Map();    // UUID oder Netzadresse -> [Zeiten]
    this.orteUhr = 0;
    this.orteZuletzt = 0;
    this.nachrichtenEimer = new Map();  // UUID oder Discord-ID -> Stand der Nachrichtenbremse
    this.verbindenEimer = new Map();    // UUID -> Stand der Verbindungsbremse (p=4)
    this.zusehenEimer = new Map();      // Netzadresse (Kennzeichen) -> Bremse fuer neue Zuseher
    this.berichtTag = { tag: "", n: 0 };
    this.kette = Promise.resolve(); // Nachrichten nacheinander, damit die Reihenfolge der Teile bleibt
    this.frisch = { e: 0, r: 0, spalten: new Map() };  // eben angenommene Spalten, gegen doppelt Gemeldetes
    // Die Messlatte des Karten-Systems (Home, docs/karten-zukunft): Was kostet der Betrieb wirklich? Nur Zaehler im
    // Arbeitsspeicher: Sie gelten seit dem Aufwachen dieses Objekts und werden nie geschrieben. Der Betreiber liest sie
    // mit dem Befehl "messung" (verwaltung.js).
    this.mess = {
      seit: Date.now(),
      an: {},               // Nachrichten je Art (teil, anmelden, ort, verwalten, abgleich, textSonst)
      ms: {},               // ihre Bearbeitungsdauer in ms je Art, ohne das Warten in der Schlange. Die Uhr eines Workers steht,
                            // solange er nur rechnet: Gemessen wird, was auf Speicher und R2 wartet, nicht die Rechenzeit.
      teile: 0,             // angenommene Teile
      spalten: 0,           // darin wirklich neue Spalten
      doppelt: 0,           // verworfene doppelte Spalten
      abgelehnt: 0,         // abgewiesene Teile (zu oft, zu gross, voll)
      raus: 0,              // Teile an Zusehende (live und Bestand)
      rausBytes: 0,
      zuseherNeu: 0,        // neu verbundene Zusehende
      orte: 0,              // Ortslisten an Zusehende
      r2: { lesen: 0, schreiben: 0, loeschen: 0, liste: 0 },
      sqlSchreiben: 0,      // Sammel-Schreiben in die SQLite (je eines zaehlt gegen das Tageskontingent)
      einbauKacheln: 0,     // gebaute Kacheln (je eine ein R2-Schreiben)
      // Etappe 3:
      objekte: 0,           // Objektanfragen
      objektZeilen: 0,      // dafuer geschriebene Zeilen in der SQLite
      ereignisse: 0,        // verschickte Objektereignisse
      erkundung: 0,         // angenommene Teile der geschuetzten Schicht
      erkundungSpalten: 0,
      tickets: 0,           // gepruefte Anmeldungen am Kanal "mitglieder" und an den HTTP-Wegen
      mitgliederNeu: 0,     // neu angemeldete Mitglieder-Verbindungen
      mitgliederRaus: 0,    // Teile an sie (beide Schichten)
      mitgliederBytes: 0,
      bilder: 0,            // hochgeladene Bilder
      migration: 0,         // Migrationslaeufe
    };
    this.einbau.opt.melden = (n) => {
      for (const ws of this.zuseher()) json(ws, n);
      this.anMitglieder((ws) => json(ws, { kartenstand: { schicht: "oeffentlich", ...n } }));
    };
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // Die zweite Kartenschicht (Vertrag 5.11): alles ausserhalb der oeffentlichen Gebiete. Eigene Tabellen ("g_"), eigene
  // Nummern, eigenes Budget, eigener Ordner in R2. Gebaut wird sie mit derselben Klasse wie die oeffentliche.
  geschuetzteSchicht() {
    const sql = zweiteSchicht(this.sql);
    sql.exec("CREATE TABLE IF NOT EXISTS teile (id INTEGER PRIMARY KEY, bis INTEGER NOT NULL, daten BLOB NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, e INTEGER NOT NULL, nr INTEGER NOT NULL, bytes INTEGER NOT NULL, tag TEXT NOT NULL, heute INTEGER NOT NULL)");
    this.gm = sql.exec("SELECT e, nr, bytes, tag, heute FROM meta WHERE id = 1").toArray()[0];
    if (!this.gm) {
      this.gm = { e: neueEpoche(), nr: 0, bytes: 0, tag: "", heute: 0 };
      sql.exec("INSERT INTO meta VALUES (1, ?, 0, 0, '', 0)", this.gm.e);
    }
    this.gpuffer = [];
    const karte = this;
    this.g = {
      sql, ctx: this.ctx, abgleich: null, alter: { neu: new Set() },
      get env() { return karte.env; },
      get m() { return karte.gm; },
      get puffer() { return karte.gpuffer; },
      get buendelMs() { return karte.buendelMs; },
      get mess() { return karte.mess; },
      verw: {
        get v() { return { r: karte.verw.v.gr || 0 }; },
        offeneKacheln: () => karte.verw.offeneKacheln(true),
        teileOffen: () => karte.verw.teileOffen(),
        weckzeit: () => Infinity,
      },
      schreiben: () => karte.schreiben(),
    };
  }

  // Erst nach dem ersten Aufruf gebaut: Der Name der Karte muss feststehen (einbau.heisst).
  get kanal() {
    return (this._kanal ??= new Kanal(this));
  }

  get geinbau() {
    if (!this._geinbau) {
      this.g.abgleich = this.abgleich;
      this._geinbau = new Einbau(this.g, {
        wurzel: "geschuetzt", ohneHistorie: true,
        grenzen: (karte) => JSON.parse(this.env.ERKUNDUNG || "{}")[karte] || null,
        // Hoehlen haben kein Alter: Wird der Speicher knapp, gehen sie zuerst.
        zuletztGesehen: (dim, name) => (istHoehle(dim) ? 0 : this.alter.zuletzt(dim, ...name.split("_").map(Number))),
        melden: (n) => this.anMitglieder((ws) => json(ws, { kartenstand: { schicht: "geschuetzt", ...n } }), true),
      });
    }
    return this._geinbau;
  }

  // Gibt es die geschuetzte Schicht (fuer diese Welt)? Nur fuer Karten mit Gebieten, eingetragenem Budget und Speicher. Wo alles oeffentlich
  // ist, gibt es nichts zu schuetzen. Eine Welt ohne eigene Gebiete (nur Wegpunkte) zeichnet gar kein Gelaende auf.
  geschuetzt(welt) {
    const name = this.einbau.karte;
    if (welt !== undefined && !welt?.gebiete.length) return false;
    return !!(this.env.KACHELN && JSON.parse(this.env.ERKUNDUNG || "{}")[name] && this.verw.gebiete(name));
  }

  // Haben Hoehlen heute und in diesem Monat noch Anteil am Schreibbudget der geschuetzten Schicht?
  hoehlenFrei() {
    const g = this.geinbau.grenzen, s = this.geinbau.s, jetzt = new Date().toISOString();
    return !!g && !(s.tag === jetzt.slice(0, 10) && s.heute >= g.tag * ANTEIL) && !(s.monat === jetzt.slice(0, 7) && s.schreiben >= g.monat * ANTEIL);
  }

  // Alle angemeldeten Mitglieder-Verbindungen, die Kartendaten wollen. geschuetzt: nur eingetragene Mitglieder.
  anMitglieder(was, geschuetzt = false) {
    for (const ws of this.ctx.getWebSockets("mitglieder")) {
      const a = ws.deserializeAttachment();
      if (a.schichten !== false && this.kanal.gueltig(ws, a) && (!geschuetzt || this.vollDarf(a))) was(ws, a);
    }
  }

  vollDarf(a) {
    return darfVoll(this.kanal.akteur(a));
  }

  // Der Wecker, den auch die Mitglieder-Verbindungen (Ablauf) und offene Striche brauchen.
  async wecker() {
    await this.einbau.wecker();
    await this.geinbau.wecker();
    let zeit = Math.min(this.kanal.ablauf(), naechsterAblauf(this.kanal));
    if (this.kanal.objekte.offen.size) zeit = Math.min(zeit, Date.now() + this.buendelMs);
    if (zeit === Infinity) return;
    const gestellt = await this.ctx.storage.getAlarm();
    if (gestellt === null || gestellt > zeit) await this.ctx.storage.setAlarm(zeit);
  }

  // Eine Nachrichtenart zaehlen und ihre Bearbeitungszeit dazu.
  messen(art, ms) {
    this.mess.an[art] = (this.mess.an[art] || 0) + 1;
    this.mess.ms[art] = (this.mess.ms[art] || 0) + ms;
  }

  // Alles, was den Bestand aendert (Nachrichten der Sender, Eingriffe des Betreibers), laeuft nacheinander.
  reihe(was) {
    const lauf = this.kette.then(was);
    this.kette = lauf.catch(() => {});
    return lauf;
  }

  // Ein Eimer je Spieler, ueber alle seine Verbindungen (neu verbinden fuellt ihn nicht). Nur im Arbeitsspeicher.
  eimerFrei(eimer, wer, stoss, alleMs, amTag = Infinity) {
    const jetzt = Date.now(), tag = Math.floor(jetzt / 86400000);
    let e = eimer.get(wer);
    if (!e) eimer.set(wer, (e = { frei: stoss, zeit: jetzt, tag, heute: 0 }));
    if (e.tag !== tag) { e.tag = tag; e.heute = 0; }
    e.frei = Math.min(stoss, e.frei + (jetzt - e.zeit) / alleMs);
    e.zeit = jetzt;
    if (e.frei < 1 || e.heute >= amTag) return false;
    e.frei--;
    e.heute++;
    return true;
  }

  // Darf diese Verbindung noch eine Nachricht schicken? Sonst wird sie geschlossen.
  nachrichtFrei(ws) {
    const a = ws.deserializeAttachment();
    if (!a || a.weg || a.schritt !== 2) return true;          // Zusehende haben keinen Anhang
    if (this.eimerFrei(this.nachrichtenEimer, a.uuid || a.discord, GRENZEN.nachrichtenStoss, 1000 / GRENZEN.nachrichtenJeSekunde, GRENZEN.nachrichtenAmTag)) return true;
    ws.serializeAttachment({ ...a, weg: true });
    zu(ws, 4003, "zu viele Nachrichten");                     // die Mod versucht es spaeter wieder
    this.ortWeg(ws);
    return false;
  }

  // Mitglied zum automatischen Beitritt: laut Liste (UUID), vom Team eingetragen, oder unter dem Namen schon frueher
  // aufgenommen. Die offene Testkarte prueft ohnehin keine Ausweise.
  async mitgliedErlaubt(karte, art, uuid, name) {
    return Object.hasOwn(this.verw.v.mitglieder || {}, uuid) ||
      istMitglied(this.env, karte, uuid, name, (u) => art === "offen" || this.verw.hatZugang(u));
  }

  beitrittFrei(wert, hoechstens) {
    const jetzt = Date.now(), vorher = this.beitrittsTempo.get(wert) || [];
    const zeiten = vorher.filter((z) => jetzt - z < 3_600_000);
    if (zeiten.length >= hoechstens) {
      this.beitrittsTempo.set(wert, zeiten);
      return false;
    }
    zeiten.push(jetzt);
    this.beitrittsTempo.set(wert, zeiten);
    return true;
  }

  // Oeffentlich: Welche Welten dieser Karte automatisch gefunden werden duerfen, und die Fingerabdruecke der Mitglieder.
  // Die Fingerabdrucke verraten die Liste nicht; die Mod vergleicht nur ihren eigenen Namen und ihre eigene UUID damit.
  async entdecken(karte) {
    const quelle = spielerquelle(this.env, karte), mehr = quelle ? { spielerquelle: quelle } : {};
    if (!mitgliederKonfiguriert(this.env, karte)) return antwort({ karte, welten: [], mitglieder: [], ...mehr });
    const liste = this.verw.gebiete(karte), listeMitglieder = await mitglieder(this.env, karte);
    if (!listeMitglieder) return antwort({ karte, welten: [], mitglieder: [], ...mehr });
    const welten = (liste || []).filter((w) => w.entdecken).map((w) => ({
      name: w.name,
      server: [...new Set((w.server && w.server.length ? w.server : w.adressen) || [])],
      ips: w.ips || [],
    })).filter((w) => w.server.length || w.ips.length);
    return antwort({ karte, welten, mitglieder: await fingerabdruecke(listeMitglieder), ...mehr });
  }

  // Automatischer Beitritt: GET gibt eine Zufallszahl, POST den dazu unterschriebenen Mojang-Ausweis. Nur fuer Mitglieder,
  // und jeder bekommt einen eigenen Schluessel, der nicht auf andere uebertragbar ist.
  async beitritt(request, karte) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const jetzt = Date.now();
      for (const [zufall, bis] of this.beitrittsZufaelle) if (bis <= jetzt) this.beitrittsZufaelle.delete(zufall);
      // Voll: Die aelteste weicht. Abweisen hiesse, dass zwei Anfragen je Sekunde jeden Beitritt verhindern.
      while (this.beitrittsZufaelle.size >= GRENZEN.beitrittZufaelle) this.beitrittsZufaelle.delete(this.beitrittsZufaelle.keys().next().value);
      const zufall = hex(crypto.getRandomValues(new Uint8Array(32)));
      this.beitrittsZufaelle.set(zufall, jetzt + GRENZEN.beitrittZufallMs);
      return antwort({ zufall });
    }
    if (!mitgliederKonfiguriert(this.env, karte)) return antwort({ fehler: "kein Beitritt" }, 404);
    const m = await kleineAnfrage(request, 8192);
    const zufall = typeof m?.zufall === "string" ? m.zufall : "";
    const bis = this.beitrittsZufaelle.get(zufall) || 0;
    this.beitrittsZufaelle.delete(zufall);
    if (!m || !/^[0-9a-f]{64}$/.test(zufall) || bis < Date.now()) return antwort({ fehler: "zufall" }, 400);
    const uuid = String(m.uuid || "").replace(/-/g, "").toLowerCase(), name = String(m.name || "");
    if (!/^[0-9a-f]{32}$/.test(uuid) || !/^[A-Za-z0-9_]{1,16}$/.test(name)) return antwort({ fehler: "format" }, 400);
    const ip = request.headers.get("CF-Connecting-IP") || "lokal";
    const art = (await karten(this.env))[karte];
    const grund = art === "offen" ? "" : await ausweisFehler(this.env, m, uuid, ausweistext(url.host, karte, zufall, name));
    if (grund) return antwort({ fehler: "ausweis" }, 403);
    // Erst nach dem Mojang-Ausweis zaehlen: Sonst koennte ein Fremder die Versuche einer UUID aufbrauchen.
    if (!this.beitrittFrei("u" + uuid, GRENZEN.beitrittJeStunde) || !this.beitrittFrei("i" + ip, GRENZEN.beitrittJeIp)) {
      return antwort({ fehler: "zu oft" }, 429);
    }
    if (this.verw.gesperrt(uuid)) return antwort({ fehler: "gesperrt" }, 403);
    if (!(await this.mitgliedErlaubt(karte, art, uuid, name))) return antwort({ fehler: "kein Mitglied" }, 403);
    const schluessel = await this.verw.beitrittsSchluessel(uuid);
    return antwort({ zeile: `${url.protocol}//${url.host}/${karte}/#${schluessel}` });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const [, karte, was] = url.pathname.split("/");
    const kmap = await karten(this.env);
    const zahl = Object.keys(kmap).length;
    this.einbau.heisst(karte, kmap[karte], zahl);
    if (this.env.ERKUNDUNG && JSON.parse(this.env.ERKUNDUNG)[karte]) this.geinbau.heisst(karte, kmap[karte], zahl);
    // Die Wegpunkte der Webseite einmal je Stand uebernehmen (wegpunkte.js), ohne die Antwort aufzuhalten.
    this.ctx.waitUntil?.(wegpunkteAbgleichen(this, karte).catch((e) => console.error("Wegpunkte:", e?.message || e)));
    // Nur fuer Angemeldete (zusehen.js). zugang: null = offene Karte, sonst { bis } des Ausweises.
    let zugang = null;
    const lese = leseweg(url.pathname);
    if (lese && nurAngemeldet(this.env, karte)) {
      zugang = await this.zusehZugang(request);
      if (!zugang) return this.zusehSperre(karte, lese[1]);
      // Kacheln liefert sonst der Worker selbst; hier erst nach der Pruefung.
      if (url.pathname.includes("/kachel/")) return (await kachelAntwort(request, url, this.env, kmap)) || antwort({ fehler: "nicht_gefunden" }, 404);
    }
    if (was === "dienst" || was === "blobs" || was === "geschuetzt") return this.etappe3(request, url, was);
    if (was === "biome" && request.method === "GET") return this.biomeLesen(request, url, karte);
    if (was === "saeulen" && request.method === "GET") return this.saeulenLesen(request, url, karte);
    if (was === "fotos" && request.method === "GET") {
      const fotos = nurAngemeldet(this.env, karte) ? [] : this.kanal.fotosOeffentlich();
      return Response.json({ fotos }, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" } });
    }
    if (was === "galerie" && request.method === "GET") {
      // Eine Karte nur fuer Angemeldete zeigt auch ihre Galerie nicht oeffentlich.
      const ordner = nurAngemeldet(this.env, karte) ? [] : this.kanal.galerie.oeffentlich();
      return Response.json({ ordner }, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" } });
    }
    if (was === "spielerbilder" && request.method === "GET") {
      const wer = await this.kanal.ausweisZu(ausweisAus(request));
      if (!wer) return berichtAntwort({ ok: false, fehler: "kein_recht" }, 401);
      const uuid = url.searchParams.get("uuid") || "";
      return berichtAntwort({ ok: true, bilder: /^[0-9a-f-]{32,36}$/i.test(uuid) ? this.kanal.blobs.vonSpieler(this.kanal.akteur(wer), uuid) : [] });
    }
    if (was === "ich" && request.method === "GET") {
      const wer = await this.kanal.ausweisZu(ausweisAus(request));
      if (!wer) return berichtAntwort({ ok: false, fehler: "kein_recht" }, 401);
      return berichtAntwort({ ok: true, mod: wer.uuid ? this.verw.modZuletzt(wer.uuid) : 0 });
    }
    if (request.method === "GET" && url.pathname === `/${karte}/geschichte`) {
      const liste = this.sql.exec("SELECT stempel, datum, dims FROM karten_historie ORDER BY stempel").toArray()
        .map((z) => ({ stempel: z.stempel, datum: z.datum, dims: JSON.parse(z.dims) }));
      const zeit = this.einbau.zeit;
      if (zeit) await this.einbau.wecker();     // der erste Grundstand braucht nur einen Anstoss
      return antwort({ versionen: liste, ...(zeit ? { stunden: zeit.liste(), speicher: zeit.speicher() } : {}) });
    }
    const stand = new RegExp(`^/${karte}/geschichte/([0-9TZ-]+)/index\\.json$`).exec(url.pathname);
    if (request.method === "GET" && stand) {
      if (this.einbau.zeit) {
        const z = this.einbau.zeit.stand(stand[1]);
        // Kurz gemerkt: Was die Verwaltung loescht, soll bald weg sein.
        return z ? new Response(JSON.stringify(z), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" } }) : antwort({ fehler: "nicht gefunden" }, 404);
      }
      const objekt = this.env.KACHELN && await this.env.KACHELN.get(`gemeinschaft/${karte}/geschichte/${stand[1]}/index.json`);
      return objekt ? new Response(objekt.body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } }) : antwort({ fehler: "nicht gefunden" }, 404);
    }
    // Nur fuer die Registry (src/karten.js) erreichbar, vom Worker aus nicht weitergereicht: Weltenzahl und letzter Bau.
    if (was === "karte") {
      const liste = this.verw.welten(karte);
      const zuletzt = this.verw.p.verlauf.reduce((m, e) => Math.max(m, e[0]), 0);
      return antwort({ welten: liste ? liste.length : null, zuletzt });
    }
    // Oeffentlich (worker.js reicht /<karte>/info durch): Name und wirksame Gebiete, ohne Schluessel und ohne Serveradressen.
    if (was === "info" && url.pathname === `/${karte}/info`) {
      const namen = await kartenNamen(this.env);
      const liste = this.verw.gebiete(karte);
      return antwort({
        name: namen[karte] || karte,
        // Oeffentliche Momentaufnahme der vorhandenen Kachelversionen. Die Kartenseite
        // verwendet sie fuer den tatsaechlich erkundeten Startausschnitt statt fuer die
        // deutlich groesseren, nur erlaubten Weltgebiete.
        kacheln: this.einbau.gruss().k,
        bloeckeAus: this.verw.v.bloeckeAus || [],
        gebiete: liste ? liste.flatMap((w) => w.gebiete.map((g) => ({
          welt: w.name, ...(w.praefix ? { praefix: w.praefix } : {}), name: g.name, dim: g.dim,
          x1: g.x1, z1: g.z1, x2: g.x2, z2: g.z2, ...(g.hoehe ? { hoehe: g.hoehe } : {}),
        }))) : null,
      });
    }
    if (was === "entdecken" && request.method === "GET") return this.entdecken(karte);
    if (was === "beitritt" && (request.method === "GET" || request.method === "POST")) return this.beitritt(request, karte);
    if (was === "verwalten") return this.verwalten(request, karte);
    if (was === "lobby") return this.verw.lobbySetzen(karte, await kleineAnfrage(request, 512));
    if (was === "fehlerbericht") {
      if (request.method === "POST" && !request.headers.has("Authorization")) {
        this.fehlerberichte ??= new Fehlerberichte(this.sql);
        if (!this.fehlerberichte.offenFrei(request.headers.get("CF-Connecting-IP") || "lokal")) return berichtAntwort({ ok: false }, 429);
        const status = this.fehlerberichte.hinzufuegen(await kleineAnfrage(request, BERICHT.anfrage), Date.now(), true);
        return berichtAntwort({ ok: status === 201 }, status);
      }
      const hat = (request.headers.get("Authorization") || "").slice(7);
      if (request.method === "GET") {
        if (!(await this.darfBerichteLesen(request, hat))) return berichtAntwort({ ok: false }, 401);
        this.fehlerberichte ??= new Fehlerberichte(this.sql);
        const id = url.searchParams.get("id");
        if (id === null) return berichtAntwort({ berichte: this.fehlerberichte.lesen() });
        const einer = this.fehlerberichte.einzeln(id);
        return einer ? berichtAntwort(einer) : berichtAntwort({ ok: false }, 404);
      }
      if (!(await this.schluesselStimmt(karte, hat))) return berichtAntwort({ ok: false }, 401);
      const daten = await kleineAnfrage(request, BERICHT.anfrage);
      const tag = new Date().toISOString().slice(0, 10);
      if (this.berichtTag.tag !== tag) this.berichtTag = { tag, n: 0 };
      if (this.berichtTag.n >= GRENZEN.berichteAmTag) return berichtAntwort({ ok: false }, 429);
      this.fehlerberichte ??= new Fehlerberichte(this.sql);
      const status = this.fehlerberichte.hinzufuegen(daten);
      if (status === 201) this.berichtTag.n++;
      return berichtAntwort({ ok: status === 201 }, status);
    }
    if (was === "welten") {
      const hat = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!(await this.schluesselStimmt(karte, hat))) return new Response("Falscher Schluessel", { status: 401 });
      const liste = this.verw.gebiete(karte);
      return antwort({ lobbys: this.verw.lobbys(karte), welten: liste && liste.map(({ id, name, praefix, kennung, adressen, gebiete }) => ({ id, name, praefix, kennung, adressen, gebiete })), ansehen: JSON.parse(this.env.ANSEHEN || "{}")[karte] });
    }
    if (was === "weltkarte") {
      // Oeffentlich: Nur fuer die Webseite registrierte Serveradressen, keine Weltkennungen oder privaten Aliasadressen.
      const liste = this.verw.gebiete(karte);
      const oeffentlich = Object.keys(JSON.parse(this.env.LOBBYS || "{}")[karte] || {});
      // Welten ohne Gebiete (nur Wegpunkte) sind nicht fuer die Webkarte freigegeben und stehen hier nicht.
      return antwort({ welten: liste ? liste.filter((w) => w.gebiete.length).map(({ id, name, praefix, gebiete, adressen }) => ({
        id, name, praefix, gebiete, server: [...new Set(adressen.map(a => serverAdresse(oeffentlich, a)).filter(Boolean))],
      })) : null });
    }
    if (was === "mitglieder") {
      if (request.method !== "GET" || (request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("Nur WebSocket", { status: 426 });
      if (!this.kanal.platzFuerMitglied()) return new Response("Voll", { status: 503 });
      const [drueben, ws] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(ws, ["mitglieder"]);
      ws.serializeAttachment({ schritt: 0, seit: Date.now(), karte, host: url.host });
      await this.wecker();
      return new Response(null, { status: 101, webSocket: drueben });
    }
    // Bis hierher Unbekanntes ist keine Verbindung (bei Karten nur fuer Angemeldete kommen alle Lesewege hier an).
    if (was !== "senden" && was !== "zusehen") return antwort({ fehler: "nicht_gefunden" }, 404);
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("Nur WebSocket", { status: 426 });
    const sendet = was === "senden";
    if (!sendet && this.verw.teileOffen()) {
      await this.verw.weiter();
      if (this.verw.teileOffen()) return new Response("Gleich wieder", { status: 503 });
    }
    // Die Netzadresse steht nur gekuerzt als Kennzeichen an der Verbindung.
    const ip = !sendet && request.headers.get("CF-Connecting-IP");
    const vonDort = ip ? "ip:" + (await abdruck(ip)).slice(0, 24) : "";
    if (vonDort && this.ctx.getWebSockets(vonDort).length >= GRENZEN.zuseherJeIp) return new Response("Voll", { status: 503 });
    if (vonDort && !this.eimerFrei(this.zusehenEimer, vonDort, GRENZEN.zuseherNeuStoss, GRENZEN.zuseherNeuAlleMs)) return new Response("Zu oft", { status: 429 });
    if (sendet ? !this.platzFuerSender() : this.zuseher().length >= GRENZEN.zuseher) return new Response("Voll", { status: 503 });
    const [drueben, ws] = Object.values(new WebSocketPair());
    const objekte = !sendet && url.searchParams.get("objekte") === "1";
    this.ctx.acceptWebSocket(ws, [was, ...(objekte ? ["objekte"] : []), ...(vonDort ? [vonDort] : [])]);
    if (sendet) ws.serializeAttachment({ schritt: 0, seit: Date.now(), karte, host: url.host });
    else {
      if (zugang?.bis) ws.serializeAttachment({ bis: zugang.bis });
      this.bestand(ws, url.searchParams.get("ab") || "");
      if (objekte) this.kanal.zusehenStand(ws);
    }
    const protokoll = !sendet && (request.headers.get("Sec-WebSocket-Protocol") || "").startsWith(AUSWEIS);
    return new Response(null, { status: 101, webSocket: drueben, ...(protokoll ? { headers: { "Sec-WebSocket-Protocol": AUSWEIS } } : {}) });
  }

  // Ausweis eines Lesers einer Karte nur fuer Angemeldete (zusehen.js). Zurueck: { bis? } oder null.
  async zusehZugang(request) {
    const token = ausweisAus(request);
    if (!token) return null;
    if (await bearerStimmt(new Request("https://x/", { headers: { Authorization: "Bearer " + token } }), this.env.SCHLUESSEL_BETREIBER)) return {};
    this.mess.tickets++;
    const wer = await this.kanal.ausweisZu(token);
    return wer ? { bis: wer.bis } : null;
  }

  // Ohne Ausweis: Name der Karte und der Hinweis, dass man sich anmelden muss, sonst nichts.
  async zusehSperre(karte, art) {
    if (art === "info") return antwort({ name: (await kartenNamen(this.env))[karte] || karte, zusehen: "angemeldet", kacheln: {}, gebiete: null });
    if (art === "weltkarte") return antwort({ welten: null, zusehen: "angemeldet" });
    return new Response("Nur fuer Angemeldete", { status: 401, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  }

  // Die offenen Zuseher; abgelaufene Ausweise (nur bei Karten fuer Angemeldete) werden dabei getrennt.
  zuseher() {
    const jetzt = Date.now();
    return this.ctx.getWebSockets("zusehen").filter((ws) => {
      const bis = ws.deserializeAttachment()?.bis;
      if (!bis || bis > jetzt) return true;
      zu(ws, 4001, "Ausweis abgelaufen");
      return false;
    });
  }

  // Die HTTP-Wege von Etappe 3. Wer fragt, sagt ein Ticket, ein Kanaltoken oder eine Freigabe im Authorization-Kopf.
  async etappe3(request, url, was) {
    const kanal = this.kanal;
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    const json3 = (daten, status = 200) => new Response(JSON.stringify(daten), { status, headers: { ...PRIVATKOPF, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const teile = url.pathname.split("/");
    if (was === "dienst") {
      const m = await kleineAnfrage(request, 8192);
      return this.reihe(async () => {
        const r = await kanal.dienst(token, m);
        return json3(r.daten, r.status);
      });
    }
    if (was === "blobs" && request.method === "POST") {
      const inhalt = await lesenBis(request, BLOB_BYTES);
      return this.reihe(async () => {
        const r = await kanal.blobs.hochladen(token, request.headers.get("Content-Type") || "", inhalt);
        if (r.daten.ok) this.mess.bilder++;
        return json3(r.daten, r.status);
      });
    }
    let akteur = null;
    if (token) {
      this.mess.tickets++;
      const wer = await kanal.ausweisZu(token);
      if (wer) akteur = kanal.akteur(wer);
      // Die Verwaltung mit Betreiber-Schluessel sieht die Fotos zur Pruefung.
      else if (was === "blobs" && await betreiberStimmt(request, this.env)) akteur = { rolle: "besitzer", betreiber: true, name: "Betreiber" };
    }
    if (was === "blobs") return kanal.blobs.antwort(akteur, teile[3]);
    if (!akteur) return json3({ ok: false, fehler: "kein_recht" }, 401);
    if (!darfVoll(akteur)) return json3({ ok: false, fehler: "kein_recht" }, 403);
    const [, , , , dim, name, stand] = teile, [e, v] = stand.split("-");
    const objekt = this.geschuetzt() ? await this.geinbau.r2.get(this.geinbau.schluessel(e, dim, name, v)) : null;
    if (!objekt) return json3({ ok: false, fehler: "nicht_gefunden" }, 404);
    return new Response(objekt.body, { headers: { ...PRIVATKOPF, "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=31536000, immutable" } });
  }

  // Wer liest da? Ohne Ausweis nur, was in einem Gebiet liegt, mit dem Ausweis eines Mitglieds alles.
  async leserecht(request, karte) {
    const token = ausweisAus(request), betreiber = !!token && await betreiberStimmt(request, this.env);
    const wer = token && !betreiber ? await this.kanal.ausweisZu(token) : null;
    const mitglied = wer ? darfVoll(this.kanal.akteur(wer)) : betreiber;
    return { mitglied, offen: this.offeneGebiete(karte), kopf: { ...PRIVATKOPF, "Cache-Control": mitglied ? "private, max-age=60" : "public, max-age=60", Vary: "Authorization" } };
  }

  // offen(dim, x1, z1, x2, z2, ganz): liegt das Rechteck (ganz) in einem oeffentlichen Gebiet?
  offeneGebiete(karte) {
    const gebiete = this.verw.welten(karte)?.flatMap((w) => w.gebiete.map((g) => ({ ...g, dim: zielDim(w, g.dim) })));
    return (dim, x1, z1, x2, z2, ganz) => !gebiete || gebiete.some((g) => g.dim === dim
      && (ganz ? x1 >= g.x1 && x2 <= g.x2 && z1 >= g.z1 && z2 <= g.z2 : x1 <= g.x2 && x2 >= g.x1 && z1 <= g.z2 && z2 >= g.z1));
  }

  // Biome lesen; Sperrzonen nie.
  async biomeLesen(request, url, karte) {
    const { mitglied, offen, kopf } = await this.leserecht(request, karte), zonen = this.kanal.zonen();
    kopf["Content-Type"] = "application/json";
    const teile = url.pathname.split("/");
    if (teile.length === 3) {
      const aus = this.biome.uebersicht((dim, rx, rz) => mitglied || offen(dim, rx * 512, rz * 512, rx * 512 + 511, rz * 512 + 511, false));
      return new Response(JSON.stringify(aus), { headers: kopf });
    }
    const [rx, rz] = teile[4].split("_").map(Number);
    // Wie die Uebersicht: Ausserhalb der Gebiete auch kein Hinweis darauf, dass dort jemand war.
    const kachel = (mitglied || offen(teile[3], rx * 512, rz * 512, rx * 512 + 511, rz * 512 + 511, false)) && this.biome.kachel(teile[3], rx, rz, (dim, x, z) => !gesperrt(zonen, dim, x, z) && !this.verw.verborgen(dim, x, z)
      && (mitglied || offen(dim, x, z, x + 15, z + 15, true)));
    return kachel ? new Response(JSON.stringify(kachel), { headers: kopf }) : antwort({ fehler: "nicht_gefunden" }, 404);
  }

  // Blocksaeulen lesen (saeulen.js). Innen (Raeume und Hoehlen) nur fuer Mitglieder. Wo nur die Hoehlen gesperrt oder
  // ausgeblendet sind, bleibt die Aussenseite.
  async saeulenLesen(request, url, karte) {
    const { mitglied, offen, kopf } = await this.leserecht(request, karte), teile = url.pathname.split("/");
    if (teile.length === 3) {
      const aus = this.saeulen.uebersicht((dim, ...ecken) => mitglied || offen(dim, ...ecken, false), mitglied);
      return new Response(JSON.stringify(aus), { headers: { ...kopf, "Content-Type": "application/json", "Cache-Control": mitglied ? "private, no-store" : "public, max-age=15" } });
    }
    const [rx, rz] = teile[4].split("_").map(Number), verboten = [...this.kanal.zonen(), ...this.verw.v.gebiete];
    const zu = (art, dim, x, z) => verboten.some((g) => g.dim === dim && x <= g.x2 && x + 15 >= g.x1 && z <= g.z2 && z + 15 >= g.z1 && (art === "i" || g.oberflaeche !== false));
    const daten = this.saeulen.gegend(teile[3], rx, rz, (art, dim, x, z) => !zu(art, dim, x, z) && (mitglied || (art === "a" && offen(dim, x, z, x + 15, z + 15, true))));
    return daten ? new Response(daten, { headers: { ...kopf, "Content-Type": "application/octet-stream" } }) : antwort({ fehler: "nicht_gefunden" }, 404);
  }

  // Neue Staende an alle, die zusehen: innen nur an Mitglieder, sonst nur neue Aussenseiten in Gegenden, die ein Gebiet beruehren.
  saeulenMelden(neu) {
    if (!neu) return;
    this.anMitglieder((ws) => json(ws, { saeulen: neu.alle }), true);
    const offen = this.offeneGebiete(this.einbau.karte), aus = {};
    for (const [dim, r] of Object.entries(neu.aussen)) for (const [ab, stand] of Object.entries(r)) {
      const [rx, rz] = ab.split("_").map(Number);
      if (offen(dim, rx * 128, rz * 128, rx * 128 + 127, rz * 128 + 127, false)) (aus[dim] ??= {})[ab] = stand;
    }
    if (!Object.keys(aus).length) return;
    for (const ws of this.zuseher()) json(ws, { saeulen: aus });
    this.anMitglieder((ws, a) => { if (!this.vollDarf(a)) json(ws, { saeulen: aus }); });
  }

  // Wer sich nicht rechtzeitig ausweist, macht Platz; ohne Ausweis gibt es ueberhaupt nur wenige Plaetze. So kann niemand
  // ohne Schluessel die Spieler aussperren.
  platzFuerSender() {
    const weg = (ws, a) => { ws.serializeAttachment({ ...a, weg: true }); zu(ws, 4004, "zu langsam"); };
    const ohneAusweis = [];
    let belegt = 0;
    for (const ws of this.ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.weg) continue;
      if (a.schritt < 2) {
        if (Date.now() - a.seit > GRENZEN.anmeldenMs) { weg(ws, a); continue; }
        ohneAusweis.push([ws, a]);
      }
      belegt++;
    }
    if (ohneAusweis.length && (ohneAusweis.length >= GRENZEN.unangemeldet || belegt >= GRENZEN.sender)) {
      weg(...ohneAusweis.reduce((x, y) => (x[1].seit <= y[1].seit ? x : y)));
      belegt--;
    }
    return belegt < GRENZEN.sender;
  }

  // Hat der Betreiber einen neuen Schluessel erzeugt, gilt nur noch der (gespeichert ist sein Abdruck), sonst das Secret.
  // Daneben gibt es persoenliche Zugaenge aus dem automatischen Beitritt; auch von ihnen liegt nur der Abdruck vor.
  async schluesselZugang(karte, hat) {
    if (typeof hat !== "string" || hat.length > 512) return null;
    return this.verw.zugangZu(await abdruck(hat));
  }

  // Verwaltung: der Betreiber, oder Besitzer und Team per Web-Ticket bzw. Kanaltoken (Rechte: verwaltung.js).
  async verwalten(request, karte) {
    // Gross darf nur die Migration der Aufgaben sein (sie bringt die Bilder mit), und die gibt es nur fuer den Betreiber.
    if (await betreiberStimmt(request, this.env)) return this.verw.anfrage(request, karte, null, await lesenBis(request, 24 * 1024 * 1024));
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    const wer = await this.kanal.ausweisZu(token);
    if (!wer) return antwort({ fehler: "falscher Schluessel" }, 401);
    // Ohne Rolle gar nichts lesen: Angemeldet ist jeder auf dem Discord-Server. Rolle: Besitzer und Team der Karte, oder
    // die Discord-Rollen Admin, Mod und Supporter (stab, steht im Ticket der Webanmeldung).
    await this.kanal.listeHolen();
    if (!this.verw.rolleVon(wer)) return antwort({ fehler: "kein Recht" }, 403);
    return this.verw.anfrage(request, karte, wer, await lesenBis(request, 65536));
  }

  // Fehlerberichte: Home (eigener Leseschluessel), der Betreiber, oder Owner und Team per Ticket bzw. Kanaltoken.
  async darfBerichteLesen(request, hat) {
    if (await bearerStimmt(request, this.env.SCHLUESSEL_FEHLERABHOLUNG) || await bearerStimmt(request, this.env.SCHLUESSEL_BETREIBER)) return true;
    const wer = await this.kanal.ausweisZu(hat);
    // Nur der Besitzer: Fehlerberichte gehen an den, der die Mod repariert, nicht an das Team.
    return !!wer && this.kanal.akteur(wer).rolle === "besitzer";
  }

  async schluesselStimmt(karte, hat) {
    if (typeof hat !== "string" || hat.length > 512) return false;
    const hash = await abdruck(hat);
    const zugang = this.verw.zugangZu(hash);
    if (zugang) return !this.verw.gesperrt(zugang);
    const neuer = this.verw.v.schluessel;
    // Je Karte ein eigenes Secret, sonst der gemeinsame Mitgliederschluessel fuer alle Karten.
    const soll = this.env["SCHLUESSEL_" + karte.toUpperCase()] || this.env.SCHLUESSEL_MEMBERS;
    return neuer ? gleich(hash, neuer) : !!soll && soll.length >= 32 && gleich(hat, soll);
  }

  // Wer neu zusieht, bekommt zuerst alles noch nicht Eingebaute (oder nur, was er noch nicht hat).
  bestand(ws, ab) {
    this.mess.zuseherNeu++;
    const [e, nr, r = 0] = ab.split(".").map(Number);
    const seit = e === this.m.e && r === this.verw.v.r && Number.isSafeInteger(nr) && nr <= this.m.nr ? nr : 0;
    json(ws, this.einbau.gruss());
    this.teileSeit(this.sql, this.puffer, seit, (nummer, teil) => { ws.send(rahmen(nummer, teil)); this.mess.raus++; this.mess.rausBytes += teil.length + 4; });
    json(ws, { stand: this.m.nr });
    const paket = this.ortePaket();
    if (paket.orte.length) json(ws, paket);
    this.taktMelden();
    if (this.m.bytes) this.ctx.waitUntil(this.einbau.vormerken());
  }

  // Alle noch nicht eingebauten Teile nach der Nummer seit, erst die geschriebenen, dann die im Puffer.
  teileSeit(sql, puffer, seit, je) {
    for (const zeile of sql.exec("SELECT daten FROM teile WHERE bis > ? ORDER BY id", seit)) {
      const bytes = new Uint8Array(zeile.daten), sicht = new DataView(zeile.daten);
      let o = 0;
      while (o < bytes.length) {
        const nummer = sicht.getUint32(o, true);
        const p = o + 29 + bytes[o + 28];
        const laenge = sicht.getUint32(p, true);
        if (nummer > seit) je(nummer, bytes.subarray(p + 4, p + 4 + laenge));
        o = p + 4 + laenge;
      }
    }
    for (const t of puffer) if (t.nr > seit) je(t.nr, t.teil);
  }

  // Der Bestand beider Schichten fuer eine Mitglieder-Verbindung (Vertrag 8.6). ab: je Schicht "e.nr.r", was sie schon hat.
  kartenBestand(ws, ab, objektStand, voll = this.vollDarf(ws.deserializeAttachment())) {
    if (this.verw.teileOffen()) return ws.close(1012, "gleich wieder");
    const schichten = [["oeffentlich", 1, this.einbau, this.m, this.sql, this.puffer, this.verw.v.r]];
    if (voll && this.geschuetzt()) schichten.push(["geschuetzt", 2, this.geinbau, this.gm, this.g.sql, this.gpuffer, this.verw.v.gr || 0]);
    json(ws, { kartenbestand: { schichten: Object.fromEntries(schichten.map(([name, , einbau]) => [name, einbau.gruss()])), objektAenderung: objektStand } });
    for (const [name, nr, , m, sql, puffer, r] of schichten) {
      const [e, stand, hatR = 0] = String(ab[name] || "").split(".").map(Number);
      const seit = e === m.e && hatR === r && Number.isSafeInteger(stand) && stand <= m.nr ? stand : 0;
      this.teileSeit(sql, puffer, seit, (nummer, teil) => this.anMitglied(ws, nr, nummer, teil));
    }
    json(ws, { kartenbereit: Object.fromEntries(schichten.map(([name, , , m]) => [name, m.nr])) });
  }

  // Binaer auf "mitglieder": [Schicht u8][Nummer u32 LE][Teil].
  anMitglied(ws, schicht, nummer, teil) {
    const aus = new Uint8Array(5 + teil.length);
    aus[0] = schicht;
    new DataView(aus.buffer).setUint32(1, nummer, true);
    aus.set(teil, 5);
    try {
      ws.send(aus);
      this.mess.mitgliederRaus++;
      this.mess.mitgliederBytes += aus.length;
    } catch {}
  }

  // Der Betreiber hat etwas geloescht: Alle offenen Karten bekommen den Bestand neu und werfen weg, was sie hatten.
  allenVonVorn() {
    for (const ws of this.zuseher()) {
      try {
        if (this.verw.teileOffen()) ws.close(1012, "gleich wieder");
        else this.bestand(ws, "");
      } catch {}
    }
    this.anMitglieder((ws) => { try { this.kartenBestand(ws, {}, this.kanal.ablage.stand); } catch {} });
  }

  webSocketMessage(ws, daten) {
    // Ins Protokoll (npx wrangler tail), sonst bliebe ein Fehler unsichtbar. Die Mod bekommt keine Antwort und verbindet neu.
    return this.reihe(async () => {
      // Erst hier gestartet: Sonst zaehlte jede wartende Nachricht die ganze Dauer der vorigen mit (etwa eines Einbaus).
      const t0 = Date.now();
      this.messArt = typeof daten === "string" ? "textSonst" : "teil";
      if (!this.nachrichtFrei(ws)) return;
      await this.kanal.bereit();
      if (this.ctx.getTags(ws).includes("mitglieder")) await this.kanal.nachricht(ws, daten);
      else await this.nachricht(ws, daten);
      this.messen(this.messArt, Date.now() - t0);
    }).catch((e) => console.error("Nachricht:", (e && e.stack) || e));
  }

  async nachricht(ws, daten) {
    if (!this.ctx.getTags(ws).includes("senden")) return zu(ws, 4000, "nur lesen");
    const a = ws.deserializeAttachment();
    if (a.weg) return;
    const raus = (code, grund) => { ws.serializeAttachment({ ...a, weg: true }); zu(ws, code, grund); };
    const art = (await karten(this.env))[a.karte];

    if (typeof daten === "string") {
      let m = null;
      // Angemeldete Mods mit Protokoll 4 duerfen laengere Texte schicken (Objekte, Verlaufsbuendel).
      if (daten.length <= (a.schritt === 2 && a.p >= 4 ? 64 * 1024 : GRENZEN.text)) try { m = JSON.parse(daten); } catch {}
      if (!m || typeof m !== "object") return raus(4000, "ungueltig");
      if (a.schritt < 2) this.messArt = "anmelden";
      if (a.schritt === 0) {
        const p = m.p ?? 1;
        if (!Number.isInteger(p) || p < PROTOKOLL.ab) return raus(4005, "Protokoll: mod");
        if (p > PROTOKOLL.bis) return raus(4005, "Protokoll: server");
        const zugang = await this.schluesselZugang(a.karte, m.schluessel);
        if (!zugang && !(await this.schluesselStimmt(a.karte, m.schluessel))) return raus(4001, "falscher Schluessel");
        const zufall = hex(crypto.getRandomValues(new Uint8Array(32)));
        if (p >= 4 && m.objektformat !== 1) return raus(4005, "Protokoll: server");
        ws.serializeAttachment({ ...a, schritt: 1, zufall, zugang: zugang || undefined, ...(p >= 4 ? { p } : {}) });
        return json(ws, { zufall });
      }
      if (a.schritt === 1) {
        const uuid = String(m.uuid || "").replace(/-/g, "").toLowerCase(), name = String(m.name || "");
        if (!/^[0-9a-f]{32}$/.test(uuid) || !/^[A-Za-z0-9_]{1,16}$/.test(name)) return raus(4002, "Ausweis ungueltig: format");
        const grund = art === "offen" ? "" : await ausweisFehler(this.env, m, uuid, ausweistext(a.host, a.karte, a.zufall, name));
        if (grund) return raus(4002, "Ausweis ungueltig: " + grund);
        if (a.zugang && a.zugang !== uuid) return raus(4002, "Ausweis ungueltig: zugang");
        if (a.zugang && !(await this.mitgliedErlaubt(a.karte, art, uuid, name))) return raus(4002, "Ausweis ungueltig: kein Mitglied");
        if (this.verw.gesperrt(uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        if (art !== "offen" && await this.nurOriginal()) {
          // Grund "Fassung: mod" (muss auf "mod" enden): Eine Mod ohne Pruefung meldet dann "Mod veraltet".
          if (!m.fassung || typeof m.fassung !== "object") return raus(4005, "Fassung: mod");
          const echt = await originalPruefen(this.env.ORIGINALE, a.zufall, m.fassung);
          if (echt === null) return raus(1012, "Originale gerade nicht lesbar");
          if (!echt) return raus(4002, "Ausweis ungueltig: original");
        }
        if (istLobby(this.verw.lobbys(a.karte), m.welt)) return raus(4006, "Welt");
        const liste = this.verw.gebiete(a.karte);
        const welt = liste ? finden(liste, m.welt) : null;
        if (liste && !welt) return raus(4006, "Welt");
        const schon = this.ctx.getWebSockets("senden").filter((s) => { const b = s.deserializeAttachment(); return b.uuid === uuid && !b.weg; });
        if (schon.length >= GRENZEN.jeSpieler) return raus(4003, "zu viele Verbindungen");
        if (a.p >= 4 && !this.eimerFrei(this.verbindenEimer, uuid, GRENZEN.verbindenStoss, GRENZEN.verbindenAlleMs)) return raus(4003, "zu viele Verbindungen");
        const angemeldet = { schritt: 2, seit: a.seit, karte: a.karte, host: a.host, uuid, name, welt: welt ? welt.id : 0,
          ...(a.p >= 4 ? { p: a.p, verb: zufallHex(8), positionen: m.positionen === true } : {}) };
        this.verw.modGesehen(uuid);
        ws.serializeAttachment(angemeldet);
        // Eine aeltere Verbindung desselben Spielers hat ausgedient (der Client hat neu verbunden, die alte ist eine Leiche):
        // sie wird geschlossen, sonst koennte ihr aelterer Ort den neuen verdecken.
        for (const alt of this.ctx.getWebSockets("senden")) {
          if (alt === ws) continue;
          const b = alt.deserializeAttachment();
          if (b.weg || b.schritt !== 2 || b.uuid !== uuid) continue;
          alt.serializeAttachment({ ...b, weg: true });
          try { alt.close(4003, "neu angemeldet"); } catch {}
        }
        // Verbindet sich der Besitzer, ist die Welt von da an zum automatischen Beitritt eingetragen (verwaltung.js, entdeckenAuto).
        this.verw.entdeckenAuto(a.karte, uuid, m.welt);
        await this.kanal.listeHolen();
        const ok = { ok: true, abgleich: true, orte: true, uuid, name, verwalten: this.verw.rolle(uuid) || (this.verw.istStab(uuid) ? "besitzer" : undefined), palette: JSON.parse(this.env.PALETTEN || "{}")[a.karte], mod: JSON.parse(this.env.MODS || "{}")[a.karte] };
        if (!(a.p >= 4)) return json(ws, ok);
        const { extra, ereignisse } = await this.kanal.angemeldetP4(ws, angemeldet);
        json(ws, { ...ok, abgleichAlter: true, biome: true, saeulen: true, ...extra });
        this.kanal.verteilen(ereignisse);
        this.taktMelden();
        return;
      }
      if (a.p >= 4 && (m.objekt !== undefined || m.positionen !== undefined || m.mitgliederToken !== undefined || m.personen !== undefined)) {
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        if (await this.kanal.vonDerMod(ws, a, m)) return;
        return raus(4000, "ungueltig");
      }
      // Verwaltung aus dem Spiel: nur fuer Besitzer und Team der Karte (verwaltung.js, ingame).
      if (m.verwalten !== undefined) {
        this.messArt = "verwalten";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        return json(ws, { verwaltet: await this.verw.ingame(a.uuid, m.verwalten, a.karte, a.host) });
      }
      if (m.ort !== undefined) {
        this.messArt = "ort";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        // Ist der Positions-Schalter aus, zeigt der Server nichts an, was trotzdem kommt.
        return this.ort(ws, a, a.p >= 4 && !a.positionen ? null : m.ort, welt) ? undefined : raus(4000, "ungueltig");
      }
      if (m.biome) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const erlaubt = abgleichErlaubt(welt, this.kanal.zonen(), a.p >= 4 && this.geschuetzt(welt));
        if (!this.biome.nachricht(a.uuid, m.biome, (d) => (welt ? zielDim(welt, d) : d), erlaubt)) return raus(4000, "ungueltig");
        if (this.biome.neu.size) await this.einbau.wecker();
        return;
      }
      if (m.saeulen) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const geschuetzt = a.p >= 4 && this.geschuetzt(welt), zonen = this.kanal.zonen(), ziel = (d) => (welt ? zielDim(welt, d) : d);
        const erlaubt = abgleichErlaubt(welt, zonen, geschuetzt);
        // Innen nur, wo es die geschuetzte Schicht gibt, und nie in einer Sperrzone, auch wenn sie nur die Hoehlen meint.
        const innen = (d, cx, cz) => geschuetzt && !gesperrt(zonen, ziel(d), cx * 16, cz * 16);
        const verborgen = (art, d, cx, cz) => this.verw.v.gebiete.some((g) => g.dim === ziel(d) && cx * 16 <= g.x2 && cx * 16 + 15 >= g.x1
          && cz * 16 <= g.z2 && cz * 16 + 15 >= g.z1 && (art === "i" || g.oberflaeche !== false));
        const heil = await this.saeulen.nachricht(a.uuid, m.saeulen, ziel, (art, d, cx, cz) => erlaubt(d, cx, cz) && (art === "a" || innen(d, cx, cz)) && !verborgen(art, d, cx, cz));
        if (!heil) return raus(4000, "ungueltig");
        // Nur wer darum bittet: Aeltere Mods hielten jede unbekannte Antwort fuer die auf ihr laufendes Teil.
        if (heil.spaeter && m.saeulen.antwort === true) json(ws, { saeulenSpaeter: heil.spaeter });
        if (this.saeulen.neu.size) await this.einbau.wecker();
        return;
      }
      if (m.pruefen || m.fertig) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const antwort = this.abgleich.nachricht(a.uuid, m, welt, abgleichErlaubt(welt, this.kanal.zonen(), a.p >= 4 && this.geschuetzt(welt)));
        if (antwort === false) return raus(4000, "ungueltig");
        if (this.abgleich.neu.size || this.alter.neu.size) await this.einbau.wecker();
        if (antwort) json(ws, antwort);
        return;
      }
      if (art === "offen" && m.leeren === true) return this.leeren(ws);
      if (art === "offen" && m.einbauen === true) {
        const r = await this.einbau.sofort();
        if (this.geschuetzt()) await this.einbau.nacheinander(async () => {}).then(() => this.geinbau.sofort());
        return json(ws, r);
      }
      return raus(4000, "ungueltig");
    }

    if (a.schritt !== 2) return raus(4000, "erst anmelden");
    if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
    if (this.weltVon(a) === undefined) return raus(1012, "Gebiete neu");
    try {
      const nr = await this.teil(a, new Uint8Array(daten));
      json(ws, a.p >= 4 ? { nr, g: this.gm.nr } : { nr });
    } catch (e) {
      if (!(e instanceof Abweisung)) throw e;
      this.mess.abgelehnt++;
      json(ws, { fehler: e.message });
    }
  }

  // Darf nur die veroeffentlichte Mod senden? Die Einstellung liegt bei der Kartenliste (karten.js) und gilt fuer alle Karten.
  // Ohne ORIGINALE (wrangler.jsonc) gibt es nichts zu vergleichen.
  async nurOriginal() {
    if (!this.env.ORIGINALE) return false;
    let erlaubt = this.env.FASSUNG_VORGABE;
    try {
      const a = await this.env.REG.get(this.env.REG.idFromName("karten"), { locationHint: "weur" }).fetch("https://karten/fassungen");
      if (a.ok) ({ erlaubt } = await a.json());
    } catch {}
    return erlaubt !== "alle";
  }

  // Wo ein Spieler gerade steht. Gemerkt nur an seiner Verbindung (Arbeitsspeicher, nie geschrieben): Sie zu, Ort weg.
  // Ausserhalb der Gebiete zaehlt ein Ort nur mit Protokoll 4, und dann nur fuer Angemeldete (Kanal "mitglieder": Mod und
  // Webseite hinter der Discord-Anmeldung), nie fuer Zusehende. Alte Mods werden dort weiter gar nicht gemerkt.
  // Zurueck: false, wenn die Meldung kaputt ist.
  ort(ws, a, m, welt) {
    let ort = null, nurMitglieder = false;
    if (m !== null) {
      const { d, x, z } = m;
      // x und z duerfen gebrochen sein (exakte Spielerposition, nicht nur der Block).
      if (!DIMS.includes(d) || ![x, z].every((n) => Number.isFinite(n) && Math.abs(n) <= 30000000)) return false;
      const offen = !welt || darin(welt, d, x, z);
      if (offen || a.p >= 4) {
        nurMitglieder = !offen;
        ort = [welt ? zielDim(welt, d) : d, x, z];
        if (m.afk === true) ort.push(true);
      }
    }
    const jetzt = Date.now();
    // Abschalten geht immer, sonst bremst das Tempo.
    if (ort) {
      let t = this.ortTempo.get(a.uuid);
      if (!t) this.ortTempo.set(a.uuid, (t = { zeit: jetzt, frei: GRENZEN.ortStoss }));
      t.frei = Math.min(GRENZEN.ortStoss, t.frei + ((jetzt - t.zeit) / 1000) * GRENZEN.ortJeSekunde);
      t.zeit = jetzt;
      if (t.frei < 1) return true;
      t.frei -= 1;
    } else if (!a.ort) {
      // Auch "aus" wird gemerkt: eine neue Verbindung ohne Ort schlaegt eine aeltere mit.
      ws.serializeAttachment({ ...a, ortZeit: jetzt });
      return true;
    }
    ws.serializeAttachment({ ...a, ort, ortZeit: jetzt, nurMitglieder });
    // Zusehende erfahren nur etwas, wenn sich fuer sie etwas aendern kann: Sonst verriete schon die Nachricht, dass sich
    // jemand ausserhalb bewegt.
    this.orteMelden((!!ort && !nurMitglieder) || (!!a.ort && !a.nurMitglieder));
    return true;
  }

  // Alle, die ihren Ort zeigen: [Name, Dimension, x, z]. Hat ein Spieler mehrere Verbindungen (eine alte haengt noch),
  // gilt die mit dem juengsten Ort: Sonst bliebe eine veraltete Position ewig stehen. mitglieder: auch die ausserhalb der Gebiete.
  orte(mitglieder = false, alter) {
    const beste = new Map();
    for (const ws of this.ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.weg || a.uuid === undefined || this.verw.gesperrt(a.uuid)) continue;
      const zeit = a.ortZeit || 0, b = beste.get(a.uuid);
      if (!b || zeit >= b[0]) beste.set(a.uuid, [zeit, a]);
    }
    const aus = [], zonen = this.kanal.zonen();
    for (const [, [, a]] of beste) {
      // Positionen in Sperrzonen und in ausgeblendeten Gebieten sieht niemand.
      if (!a.ort || (a.nurMitglieder && !mitglieder) || this.verw.verborgen(...a.ort) || gesperrt(zonen, a.ort[0], Math.floor(a.ort[1]), Math.floor(a.ort[2]))) continue;
      aus.push([a.name, ...a.ort]);
      alter?.push(Math.max(0, Date.now() - (a.ortZeit || 0)));
    }
    return aus;
  }

  // Die Nachricht dazu: alter[i] = vor wie vielen ms orte[i] gemeldet wurde (zum Zwischenrechnen; alte Leser uebergehen es).
  ortePaket(mitglieder) {
    const alter = [], orte = this.orte(mitglieder, alter);
    return { orte, alter };
  }

  // Sagt Mods mit Protokoll 4, wie oft sie ihren Ort melden sollen: schnell nur, solange jemand anderes ihn sehen will.
  // ohne: eine Verbindung, die gerade geht.
  taktMelden(ohne) {
    const offen = (art) => this.ctx.getWebSockets(art).filter((ws) => ws !== ohne).map((ws) => [ws, ws.deserializeAttachment()]);
    const senden = offen("senden").filter(([, a]) => !a.weg);
    const neue = senden.filter(([, a]) => a.schritt === 2 && a.p >= 4 && a.positionen);
    if (!neue.length) return;
    const zuseher = this.ctx.getWebSockets("zusehen").some((ws) => ws !== ohne);
    const mitglieder = offen("mitglieder").map(([, a]) => a).filter((a) => a.schritt === 2 && !a.weg && a.orte !== false);
    const spieler = new Set(senden.filter(([, a]) => a.ort).map(([, a]) => a.uuid)).size;
    const schnell = Math.min(GRENZEN.ortTaktMaxMs, Math.max(GRENZEN.ortTaktMs, spieler * GRENZEN.ortTaktJeSpielerMs));
    for (const [ws, a] of neue) {
      // Der eigene Kanal der Mod zaehlt nicht: Sie kennt ihren Ort selbst.
      const sieht = (zuseher && !a.nurMitglieder) || mitglieder.some((m) => !(m.spiel && m.uuid === a.uuid));
      const takt = sieht ? schnell : GRENZEN.ortTaktRuheMs;
      if (takt === a.takt) continue;
      ws.serializeAttachment({ ...a, takt });
      json(ws, { ortTakt: takt });
    }
  }

  // Die Liste an alle, gesammelt: hoechstens einmal je GRENZEN.orteAbstandMs. oeffentlich: auch Zusehende betrifft es.
  orteMelden(oeffentlich = true) {
    this.orteOeffentlich ||= oeffentlich;
    if (this.orteUhr) return;
    this.orteUhr = setTimeout(() => {
      this.orteUhr = 0;
      this.orteZuletzt = Date.now();
      const zusehen = this.orteOeffentlich ? this.zuseher() : [];
      this.orteOeffentlich = false;
      const senden = (ws, paket) => { try { ws.send(paket); this.mess.orte++; } catch {} };
      if (zusehen.length) {
        const paket = JSON.stringify(this.ortePaket());
        for (const ws of zusehen) senden(ws, paket);
      }
      const mitglieder = this.ctx.getWebSockets("mitglieder").filter((ws) => {
        const a = ws.deserializeAttachment();
        return a.orte !== false && this.kanal.gueltig(ws, a);
      });
      // Wo jemand ausserhalb der Gebiete steht, erfahren nur eingetragene Mitglieder.
      const voll = mitglieder.filter((ws) => this.vollDarf(ws.deserializeAttachment()));
      if (voll.length) {
        const paket = JSON.stringify(this.ortePaket(true));
        for (const ws of voll) senden(ws, paket);
      }
      if (voll.length < mitglieder.length) {
        const paket = JSON.stringify(this.ortePaket());
        for (const ws of mitglieder) if (!voll.includes(ws)) senden(ws, paket);
      }
      this.taktMelden();
    }, Math.max(0, this.orteZuletzt + GRENZEN.orteAbstandMs - Date.now()));
  }

  // Die Welt einer Verbindung: null = diese Karte nimmt alles an, undefined = die Welt gibt es so nicht mehr.
  weltVon(a) {
    const liste = this.verw.gebiete(a.karte);
    if (!liste) return null;
    return liste.find((w) => w.id === a.welt);
  }

  async teil(a, gepackt) {
    if (gepackt.length > GRENZEN.nachricht) throw new Abweisung("zu gross");
    const jetzt = Date.now();
    let t = this.tempo.get(a.uuid);
    if (!t) this.tempo.set(a.uuid, (t = { zeit: jetzt, teile: GRENZEN.teileStoss, bytes: GRENZEN.bytesStoss }));
    const s = (jetzt - t.zeit) / 1000;
    t.zeit = jetzt;
    t.teile = Math.min(GRENZEN.teileStoss, t.teile + s * GRENZEN.teileJeSekunde);
    t.bytes = Math.min(GRENZEN.bytesStoss, t.bytes + s * GRENZEN.bytesJeSekunde);
    if (t.teile < 1 || t.bytes < gepackt.length) throw new Abweisung("zu oft");
    t.teile -= 1;
    t.bytes -= gepackt.length;

    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (this.m.tag !== tag) { this.m.tag = tag; this.m.heute = 0; }
    if (this.gm.tag !== tag) { this.gm.tag = tag; this.gm.heute = 0; }
    if (this.m.heute + this.gm.heute >= GRENZEN.teileAmTag) throw new Abweisung("voll");

    let roh;
    try { roh = await auspacken(gepackt, GRENZEN.entpackt); } catch (e) { if (e instanceof Abweisung) throw e; ungueltig(); }
    const erlaubt = zerlegen(roh);
    const welt = this.weltVon(a);
    const teilen = a.p >= 4 && !!welt && this.geschuetzt(welt);
    const zonen = this.kanal.zonen();
    // Nur die Spalten, fuer die behalten(dim, x, z) gilt. Die Dimensionen heissen dabei noch wie beim Absender.
    const nur = (behalten) => {
      const r = ohne(erlaubt.dims, erlaubt.koerper, (dim, x, z) => !behalten(dim, x, z));
      if (!r) return { tex: erlaubt.tex, dims: erlaubt.dims, koerper: erlaubt.koerper.slice() };
      return { tex: benutzteTexturen(erlaubt.tex, r.dims, r.koerper), dims: r.dims, koerper: r.koerper.slice() };
    };
    const ziel = (dim) => (welt ? zielDim(welt, dim) : dim);
    let schichten;
    if (teilen) {
      // Ein Import alter Daten (Xaero) geht nur in nie gesehene Chunks, in den Gebieten wie ausserhalb: Gemessenes geht vor.
      schichten = [
        [false, nur((dim, x, z) => !istHoehle(dim) && chunkOeffentlich(welt, dim, x >> 4, z >> 4) && (!erlaubt.alt || !this.alter.gesehen(ziel(dim), x >> 4, z >> 4)))],
        [true, nur((dim, x, z) => (istHoehle(dim) ? !erlaubt.alt && this.hoehlenFrei() : !chunkOeffentlich(welt, dim, x >> 4, z >> 4) && (!erlaubt.alt || !this.alter.gesehen(ziel(dim), x >> 4, z >> 4))))],
      ];
    } else {
      // Wie bisher: nur was in den Gebieten liegt. Importe gibt es ohne geschuetzte Schicht nicht.
      // Hoehlen gibt es nur in der geschuetzten Schicht: Ohne sie fallen sie weg, nie in die oeffentliche.
      schichten = [[false, erlaubt.alt ? { dims: [] } : welt ? nur((dim, x, z) => !istHoehle(dim) && darin(welt, dim, x, z)) : erlaubt.dims.some(([d]) => istHoehle(d)) ? nur((dim) => !istHoehle(dim)) : erlaubt]];
    }
    const um = new Map(), genannt = new Map();
    let nr = this.m.nr || 1;
    for (const [geschuetzt, teil] of schichten) {
      if (!teil.dims.length) continue;
      // Unter dem Namen, den die Dimension dieser Welt auf dem Server hat; ohne Sperrzonen.
      let dims = teil.dims.map(([dim, k]) => [ziel(dim), k]), koerper = teil.koerper, tex = teil.tex;
      if (zonen.length) {
        const r = ohne(dims, koerper, (dim, x, z) => kartenSperre(zonen, dim, x, z));
        if (r) { tex = benutzteTexturen(tex, r.dims, r.koerper); ({ dims, koerper } = r); }
        if (!dims.length) continue;
      }
      if (erlaubt.alt) this.gemerktAlt(dims, koerper, jetzt);
      else this.gesehen(dims, koerper, jetzt);
      // Was in einem ausgeblendeten Gebiet liegt, wird weder gespeichert noch weitergereicht. Bleibt nichts, merkt kein Zuseher etwas.
      const rest = this.verw.sichtbar(tex, dims, koerper);
      if (!rest) continue;
      const angenommen = await this.annehmen(a, t, geschuetzt, rest, um, genannt, jetzt);
      if (!geschuetzt && angenommen) nr = angenommen;
    }
    if (this.pufferBytes > GRENZEN.sofortSchreiben) this.schreiben();
    if (this.m.bytes > GRENZEN.speicher / 4) this.einbau.draengt();
    if (this.gm.bytes > GRENZEN.speicher / 4) this.geinbau.draengt();
    await this.einbau.wecker();   // stellt den Wecker fuers Schreiben, ein frueherer bleibt
    if (teilen) await this.geinbau.wecker();
    return nr;
  }

  // Die Spalten eines Teils in eine Schicht aufnehmen: Bloecke umnummerieren, Doppeltes weg, merken, verteilen.
  // Zurueck: die Nummer des Teils, 0 wenn nichts Neues darin war.
  async annehmen(a, t, geschuetzt, rest, um, genannt, jetzt) {
    const { tex } = rest;
    let { dims, koerper } = rest;
    const m = geschuetzt ? this.gm : this.m;
    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (m.tag !== tag) { m.tag = tag; m.heute = 0; }
    this.kachelnZaehlen(t, dims, koerper, jetzt);
    const kopf = { tex: [] };
    if (tex.length) {
      // Unbekannte Bloecke bekommen Nummern vom Server: Zwei Spieler duerfen dieselbe Nummer fuer Verschiedenes benutzen.
      // Der Eintrag ist [Nummer, Flags, "#rrggbb", Name]: eine Farbflaeche, bis der Block im Block-Atlas der Webseite steht.
      const hier = new Set();
      for (const [nummer, flags, name, farbe] of tex) {
        let block = genannt.get(nummer);
        if (!block) genannt.set(nummer, (block = await this.blockNummer(t, flags, name, farbe)));
        um.set(nummer, block.nr);
        if (hier.has(block.nr)) continue;
        hier.add(block.nr);
        kopf.tex.push([block.nr, flags, "#" + block.farbe.toString(16).padStart(6, "0"), block.name || name]);
      }
      const sicht = new DataView(koerper.buffer, koerper.byteOffset);
      let o = 0;
      for (const [, k] of dims) {
        for (let j = 0, p = o + 8 * k; j < 3 * k; j++, p += 2) {
          const nr = um.get(sicht.getUint16(p, true));
          if (nr !== undefined) sicht.setUint16(p, nr, true);
        }
        o += 32 * k;
      }
    }
    const neu = this.ohneDoppelte(dims, koerper, jetzt, geschuetzt ? "g " : "");
    if (!neu) return 0;
    ({ dims, koerper } = neu);
    kopf.n = Object.fromEntries(dims);
    const text = enc.encode(JSON.stringify(kopf));
    const vorn = new Uint8Array(8);
    vorn.set([0x53, 0x32, 0x36, 0x4c]);
    new DataView(vorn.buffer).setUint32(4, text.length, true);
    const teil = await packen(verbinden([vorn, text, koerper]));
    if (m.bytes + teil.length > GRENZEN.speicher) throw new Abweisung("voll");

    let spalten = 0;
    for (const [, k] of dims) spalten += k;
    if (geschuetzt) { this.mess.erkundung++; this.mess.erkundungSpalten += spalten; }
    else { this.mess.teile++; this.mess.spalten += spalten; }

    // Zeit und Absender vergibt der Server. Zusehende bekommen beides nicht.
    const nr = ++m.nr;
    m.bytes += teil.length;
    m.heute++;
    for (const [spalte, wert] of neu.werte) this.frisch.spalten.set(spalte, { wert, zeit: jetzt });
    // Den Puffer erst hier holen: Waehrend oben gewartet wird, kann schreiben() ihn geleert und ersetzt haben.
    (geschuetzt ? this.gpuffer : this.puffer).push({ nr, zeit: jetzt, uuid: a.uuid, name: a.name, teil });
    this.pufferBytes += teil.length;
    this.verw.merken(a.uuid, a.name, jetzt, dims, koerper);
    if (!geschuetzt) {
      const paket = rahmen(nr, teil);
      for (const ws of this.zuseher()) {
        try {
          ws.send(paket);
          this.mess.raus++;
          this.mess.rausBytes += paket.length;
        } catch {}
      }
    }
    this.anMitglieder((ws) => this.anMitglied(ws, geschuetzt ? 2 : 1, nr, teil), geschuetzt);
    return nr;
  }

  // Die Chunks eines Imports gelten ab jetzt als gesehen, mit dem aeltesten Stand (alter.js).
  gemerktAlt(dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset);
    let o = 0;
    for (const [dim, k] of dims) {
      for (let j = 0; j < k; j++) this.alter.merkenAlt(dim, sicht.getInt32(o + 4 * j, true) >> 4, sicht.getInt32(o + 4 * (k + j), true) >> 4, jetzt);
      o += 32 * k;
    }
  }

  // Die Chunks eines angenommenen Teils sind eben gesehen worden (alter.js).
  gesehen(dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset);
    let o = 0;
    for (const [dim, k] of dims) {
      if (istHoehle(dim)) { o += 32 * k; continue; }
      for (let j = 0; j < k; j++) this.alter.setzen(dim, sicht.getInt32(o + 4 * j, true) >> 4, sicht.getInt32(o + 4 * (k + j), true) >> 4, jetzt);
      o += 32 * k;
    }
  }

  // Ein Teil der Mod liegt in wenigen Kacheln (256 x 256 Bloecke). Jede beruehrte Kachel kostet beim Einbauen einen
  // Schreibaufruf; ohne Grenze koennte ein einziger Spieler das Tageskontingent mit ein paar Teilen verbrauchen.
  kachelnZaehlen(t, dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset), hier = new Set();
    let o = 0;
    for (const [dim, k] of dims) {
      for (let j = 0; j < k; j++) hier.add(`${dim}/${sicht.getInt32(o + 4 * j, true) >> 8}_${sicht.getInt32(o + 4 * (k + j), true) >> 8}`);
      o += 32 * k;
    }
    if (hier.size > GRENZEN.kachelnJeSpieler) ungueltig();
    if (!t.kacheln || jetzt - t.seit > GRENZEN.kachelFensterMs) { t.kacheln = new Set(); t.seit = jetzt; }
    let neu = 0;
    for (const n of hier) if (!t.kacheln.has(n)) neu++;
    if (t.kacheln.size + neu > GRENZEN.kachelnJeSpieler) throw new Abweisung("zu oft");
    for (const n of hier) t.kacheln.add(n);
  }

  // Nimmt die Spalten heraus, die eben erst mit denselben Bloecken und Hoehen angenommen wurden. null = nichts Neues darin.
  // Farben zaehlen nicht mit: Die haengen an den Grafikeinstellungen des Spielers. Nach Leeren oder Loeschen beginnt es von vorn.
  ohneDoppelte(dims, koerper, jetzt, schicht = "") {
    let f = this.frisch;
    if (f.e !== this.m.e || f.r !== this.verw.v.r || f.spalten.size > GRENZEN.doppeltSpalten) f = this.frisch = { e: this.m.e, r: this.verw.v.r, spalten: new Map() };
    const werte = [], neueDims = [], stuecke = [];
    let o = 0;
    for (const [dim, k] of dims) {
      const sicht = new DataView(koerper.buffer, koerper.byteOffset + o, 32 * k), bleibt = [];
      for (let j = 0; j < k; j++) {
        const spalte = `${schicht}${dim} ${sicht.getInt32(4 * j, true)} ${sicht.getInt32(4 * (k + j), true)}`;
        let wert = "";
        for (let l = 0; l < 3; l++) wert += sicht.getUint16(8 * k + 2 * (l * k + j), true) + "," + sicht.getInt16(14 * k + 2 * (l * k + j), true) + ";";
        const da = f.spalten.get(spalte);
        if (da && da.wert === wert && jetzt - da.zeit < GRENZEN.doppeltMs) { this.mess.doppelt++; continue; }
        bleibt.push(j);
        werte.push([spalte, wert]);
      }
      if (bleibt.length === k) stuecke.push(koerper.subarray(o, o + 32 * k));
      else if (bleibt.length) {
        const n = bleibt.length, aus = new Uint8Array(32 * n);
        let ziel = 0;
        // x, z, 3 x Textur, 3 x Hoehe, 3 x Farbe: elf Reihen mit fester Breite je Spalte.
        let reihe = o;
        for (const breite of [4, 4, 2, 2, 2, 2, 2, 2, 4, 4, 4]) {
          for (const j of bleibt) { aus.set(koerper.subarray(reihe + breite * j, reihe + breite * (j + 1)), ziel); ziel += breite; }
          reihe += breite * k;
        }
        stuecke.push(aus);
      }
      if (bleibt.length) neueDims.push([dim, bleibt.length]);
      o += 32 * k;
    }
    if (!neueDims.length) return null;
    return { dims: neueDims, koerper: verbinden(stuecke), werte };
  }

  // Die feste Nummer eines unbekannten Blocks (und seine Farbe: die erste gemeldete gilt). Ist die Liste voll, gibt es die
  // Ersatzflaeche statt einer Abweisung: Die Mod schickte dasselbe Teil sonst immer wieder.
  async blockNummer(t, flags, name, farbe) {
    const hash = await abdruck(`block ${flags}:${name}`);
    const da = this.sql.exec("SELECT nr, farbe FROM texturen WHERE hash = ?", hash).toArray()[0];
    if (da) return da;
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM texturen").one().n;
    if (n >= GRENZEN.texturenJeKarte || (t.neueBloecke || 0) >= GRENZEN.neueBloeckeJeSpieler) return { nr: ERSATZ_AB + flags, ...ERSATZ };
    t.neueBloecke = (t.neueBloecke || 0) + 1;
    this.sql.exec("INSERT INTO texturen VALUES (?, ?, ?)", hash, EIGENE_AB + n, farbe);
    return { nr: EIGENE_AB + n, farbe };
  }

  // Der eine Wecker des Durable Objects: erst Angenommenes schreiben, dann einbauen, wenn es dran ist.
  async alarm() {
    this.schreiben();
    this.kanal.objekte.haltenAlle();
    this.kanal.ablauf();
    // Ticketmeldungen und befristete Wegpunkt-Sets verschwinden auch dann, wenn nichts Neues kommt.
    if (naechsterAblauf(this.kanal) <= Date.now()) {
      const ereignisse = [];
      this.kanal.objekte.noticesAufraeumen(ereignisse);
      this.kanal.objekte.setsAufraeumen(ereignisse);
      this.kanal.verteilen(ereignisse);
    }
    await this.verw.weiter();
    await this.einbau.wennFaellig();
    // Nie neben der oeffentlichen Schicht: beide teilen sich den Abgleich und die Aufrufe je Wecken.
    if (this.geinbau.s.name) await this.einbau.nacheinander(() => this.geinbau.wennFaellig());
    await this.einbau.geschichteFaellig().catch(() => {});
    // Hoechstens eine Schicht je Wecken, wegen der erlaubten Aufrufe.
    const schicht = [this.einbau, ...(this.geinbau.s.name ? [this.geinbau] : [])].find((s) => Date.now() - s.s.gefegt >= FEGEN.alleMs);
    if (schicht) await this.einbau.nacheinander(() => schicht.fegen()).catch((fehler) => console.error("Aufraeumen:", fehler));
    this.schreiben();
    await this.wecker();
  }

  // Gebuendelt schreiben, beide Schichten in einem Zug.
  schreiben() {
    if (!this.puffer.length && !this.gpuffer.length) {
      if (this.abgleich.neu.size || this.biome.neu.size || this.saeulen.neu.size || this.alter.faellig()) {
        let neu = null;
        this.mess.sqlSchreiben++;
        this.ctx.storage.transactionSync(() => { this.abgleich.speichern(); this.biome.speichern(); neu = this.saeulen.speichern(); if (this.alter.faellig()) this.alter.speichern(); });
        this.saeulenMelden(neu);
      }
      return;
    }
    this.mess.sqlSchreiben++;
    let neu = null;
    this.ctx.storage.transactionSync(() => {
      if (this.puffer.length) this.teileSchreiben(this.sql, this.m, this.puffer, this.einbau.s.zu_id);
      if (this.gpuffer.length) this.teileSchreiben(this.g.sql, this.gm, this.gpuffer, this.geinbau.s.zu_id);
      this.verw.protokollSpeichern();
      this.abgleich.speichern();
      this.biome.speichern();
      neu = this.saeulen.speichern();
      if (this.alter.faellig()) this.alter.speichern();
    });
    this.saeulenMelden(neu);
    this.puffer = [];
    this.gpuffer = [];
    this.pufferBytes = 0;
  }

  // Ein Teil steht so in der Zeile: Nummer u32, Zeit f64, UUID 16, Namenslaenge u8, Name, Laenge u32, Teil.
  // zuId: bis zu dieser Zeile laeuft gerade ein Einbau.
  teileSchreiben(sql, m, puffer, zuId) {
    const saetze = puffer.map((t) => {
      const name = enc.encode(t.name);
      const kopf = new Uint8Array(33 + name.length);
      const sicht = new DataView(kopf.buffer);
      sicht.setUint32(0, t.nr, true);
      sicht.setFloat64(4, t.zeit, true);
      kopf.set(Uint8Array.from(t.uuid.match(/../g), (h) => parseInt(h, 16)), 12);
      kopf[28] = name.length;
      kopf.set(name, 29);
      sicht.setUint32(29 + name.length, t.teil.length, true);
      return { nr: t.nr, daten: verbinden([kopf, t.teil]) };
    });
    const letzte = sql.exec("SELECT id, length(daten) AS n FROM teile ORDER BY id DESC LIMIT 1").toArray()[0];
    // Nie eine Nummer unter der Grenze eines laufenden Einbaus wiederverwenden, und in dessen Zeilen nichts anhaengen.
    let offen = letzte && letzte.id > zuId ? letzte : null;
    let id = Math.max(letzte ? letzte.id : 0, zuId);
    // Auf so viele Zeilen verteilt, dass keine groesser wird als GRENZEN.zeile (nur ein einzelnes Teil darf allein darueber).
    for (let i = 0; i < saetze.length;) {
      const gruppe = [];
      let n = offen ? offen.n : 0;
      while (i < saetze.length && (n + saetze[i].daten.length <= GRENZEN.zeile || (!offen && !gruppe.length))) {
        n += saetze[i].daten.length;
        gruppe.push(saetze[i++]);
      }
      if (gruppe.length) {
        const stuecke = gruppe.map((g) => g.daten), bis = gruppe[gruppe.length - 1].nr;
        if (offen) {
          const alt = new Uint8Array(sql.exec("SELECT daten FROM teile WHERE id = ?", offen.id).one().daten);
          sql.exec("UPDATE teile SET bis = ?, daten = ? WHERE id = ?", bis, verbinden([alt, ...stuecke]).buffer, offen.id);
        } else {
          sql.exec("INSERT INTO teile (id, bis, daten) VALUES (?, ?, ?)", ++id, bis, verbinden(stuecke).buffer);
        }
      }
      offen = null;
    }
    sql.exec("UPDATE meta SET nr = ?, bytes = ?, tag = ?, heute = ? WHERE id = 1", m.nr, m.bytes, m.tag, m.heute);
  }

  // Nur fuer Karten der Art "offen" (Testkarte): alles weg, neue Epoche.
  async leeren(ws) {
    await this.einbau.leeren();
    await this.geinbau.leeren();
    await this.kanal.leeren();
    this.verw.leeren();
    this.biome.leeren();
    this.saeulen.leeren();
    this.abgleich.vergessen();
    this.alter.leeren();
    this.puffer = [];
    this.gpuffer = [];
    this.pufferBytes = 0;
    this.tempo.clear();
    this.nachrichtenEimer.clear();
    this.verbindenEimer.clear();
    this.zusehenEimer.clear();
    Object.assign(this.gm, { e: neueEpoche(), nr: 0, bytes: 0 });
    this.g.sql.exec("DELETE FROM teile");
    this.g.sql.exec("UPDATE meta SET e = ?, nr = 0, bytes = 0 WHERE id = 1", this.gm.e);
    this.m.e = neueEpoche();
    this.m.nr = 0;
    this.m.bytes = 0;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM teile");
      this.sql.exec("DELETE FROM texturen");
      this.sql.exec("UPDATE meta SET e = ?, nr = 0, bytes = 0 WHERE id = 1", this.m.e);
    });
    for (const z of this.zuseher()) json(z, this.einbau.gruss());
    this.anMitglieder((z) => this.kartenBestand(z, {}, this.kanal.ablage.stand));
    json(ws, { geleert: true });
  }

  webSocketClose(ws, code) {
    zu(ws, code === 1005 || code === 1006 ? 1000 : code, "");
    this.ortWeg(ws);
    this.zuschauerWeg(ws);
    return this.verlassen(ws);
  }

  webSocketError(ws) {
    this.ortWeg(ws);
    this.zuschauerWeg(ws);
    return this.verlassen(ws);
  }

  // Eine Mod mit Protokoll 4 ist weg: Striche abschliessen, Verlauf beenden (kanal.js), in der Reihe der Nachrichten.
  verlassen(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) return;
    const p4 = ws.deserializeAttachment()?.p >= 4, letzter = !this.ctx.getWebSockets("senden").some((b) => b !== ws);
    if (!p4 && !letzter) return;
    return this.reihe(async () => {
      if (p4) await this.kanal.getrennt(ws);
      // Sonst schlaeft das Durable Object ein, bevor das Alter der Chunks (bis zu 60 s gesammelt) geschrieben ist.
      if (letzter && this.alter.neu.size) {
        this.schreiben();
        this.ctx.storage.transactionSync(() => this.alter.speichern());
      }
    }).catch((e) => console.error("Trennen:", (e && e.stack) || e));
  }

  zuschauerWeg(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) this.taktMelden(ws);
  }

  ortWeg(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) return;
    const a = ws.deserializeAttachment();
    if (!a.ort) return;
    ws.serializeAttachment({ ...a, ort: null, weg: true });
    this.orteMelden(!a.nurMitglieder);
  }
}

const neueEpoche = () => crypto.getRandomValues(new Uint32Array(1))[0] || 1;

function rahmen(nr, teil) {
  const aus = new Uint8Array(4 + teil.length);
  new DataView(aus.buffer).setUint32(0, nr, true);
  aus.set(teil, 4);
  return aus;
}
