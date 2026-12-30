// Feste Zahlen und kleine Helfer, die Worker und Karte brauchen.
import { jsonBis } from "./bytes.js";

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
  // Zeilen je Gegend warten laenger (speichern.js). Bei einem Neustart des Servers geht hoechstens so viel davon verloren,
  // die Mod meldet es beim naechsten Besuch neu.
  gebietMs: 120000,
  gebietBytes: 24 * 1024 * 1024,    // so viele neue Blocksaeulen warten hoechstens (Arbeitsspeicher)
  doppeltMs: 10000,                 // so lange gilt dieselbe Spalte von einem anderen Spieler als schon gemeldet
  doppeltSpalten: 50000,            // so viele Spalten merkt er sich dafuer hoechstens
};

export const PROTOKOLL = { ab: 3, bis: 4 };  // diese Fassungen der Mod versteht er (4: Etappe 3)

export const BLOCK_BIS = 40000;            // darunter: Nummern der Atlanten (Grundkarte bis 19999, Block-Atlas ab 20000)

export const MOD_AB = 40000;               // so nummeriert die Mod die Bloecke, die sie im selben Teil vorstellt (bis 49999)

export const EIGENE_AB = 50000;            // Nummern, die der Server fuer unbekannte Bloecke vergibt

export const ERSATZ_AB = 60000;            // + Flags: die eine graue Flaeche fuer alle, die keine eigene Nummer mehr bekommen

export const ERSATZ = { farbe: 0x808080, name: "gemeinschaftskarte:unbekannt" };

export const BLOCKNAME = /^[a-z0-9_.-]{1,64}:[a-z0-9_.\/-]{1,96}$/;

export const json = (ws, daten) => { try { ws.send(JSON.stringify(daten)); } catch {} };

export const zu = (ws, code, grund) => { try { ws.close(code, grund); } catch {} };

export const enc = new TextEncoder(), dec = new TextDecoder();

export const vonB64 = (text) => Uint8Array.from(atob(text), (z) => z.charCodeAt(0));

// Der Betreiber-Schluessel, geprueft hier, bevor ein Durable Object ueberhaupt geweckt wird.
export async function betreiberStimmt(request, env) {
  const soll = env.SCHLUESSEL_BETREIBER, hat = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  return !!soll && soll.length >= 32 && (await gleich(hat, soll));
}

export async function gleich(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))));
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export function bearerStimmt(request, soll) {
  const hat = request.headers.get("Authorization") || "";
  return typeof soll === "string" && soll.length >= 32 && hat.length <= 519 && hat.startsWith("Bearer ") && gleich(hat.slice(7), soll);
}

export const privat = (daten, status = 200) => Response.json(daten, { status, headers: { "Cache-Control": "no-store" } });

export function kleineAnfrage(request, max) {
  return /^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "") ? jsonBis(request, max) : null;
}

export const PRIVATKOPF = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Max-Age": "86400" };

export const berichtAntwort = (daten, status = 200) => Response.json(daten, { status, headers: { ...PRIVATKOPF, "Cache-Control": "no-store" } });

export const BLOB_BYTES = 700 * 1024;

export class Abweisung extends Error {}

export const ungueltig = () => { throw new Abweisung("ungueltig"); };

export const neueEpoche = () => crypto.getRandomValues(new Uint32Array(1))[0] || 1;

export function rahmen(nr, teil) {
  const aus = new Uint8Array(4 + teil.length);
  new DataView(aus.buffer).setUint32(0, nr, true);
  aus.set(teil, 4);
  return aus;
}
