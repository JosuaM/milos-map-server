// Einrichtung des Karten-Baukastens. Braucht Node 22 oder neuer. Anleitung: LIESMICH.md.
//
//   node einrichten.mjs               Fragen beantworten (auch erneut, um etwas zu aendern)
//   node einrichten.mjs ausprobieren  auf diesem PC starten, noch ohne Cloudflare-Konto
//   node einrichten.mjs testfeld      waehrend "ausprobieren": ein Probefeld auf die Karte legen
//   node einrichten.mjs online        bei Cloudflare veroeffentlichen
//   node einrichten.mjs texturen      echte Blockbilder aus deiner Minecraft-Installation statt Farbflaechen
//   node einrichten.mjs zeile         Verbindungszeile fuer die Mod und Adresse der Verwaltung zeigen
import { spawnSync } from "node:child_process";
import { randomBytes, webcrypto } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { atlasAusSpiel, spielSuchen } from "./texturen.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const pfad = (...t) => join(HIER, ...t);
const LOKAL = "http://127.0.0.1:8787";
const RESERVIERT = ["s26", "s26map", "assets", "seiten", "kacheln", "admin", "anmeldung", "karten", "entdecken", "probe"];
const RUNDEN = 600000;   // PBKDF2 fuer das Admin-Passwort
const PASSWORT_AB = 14;

const lesen = (datei) => (existsSync(pfad(datei)) ? JSON.parse(readFileSync(pfad(datei), "utf8")) : null);
function schreiben(datei, inhalt, geheim = false) {
  mkdirSync(dirname(pfad(datei)), { recursive: true });
  writeFileSync(pfad(datei), inhalt, geheim ? { mode: 0o600 } : {});
  if (geheim) chmodSync(pfad(datei), 0o600);
}
const ende = (text) => { console.error(text); process.exit(1); };

// ---------- Eingaben pruefen ----------
export const pruefungen = {
  name: (w) => (w.length >= 1 && w.length <= 40 && !/[<>"\\]/.test(w) ? "" : "1 bis 40 Zeichen, ohne < > \" \\"),
  karte: (w) => (/^[a-z0-9]{2,24}$/.test(w) && !RESERVIERT.includes(w) ? "" : "2 bis 24 Kleinbuchstaben oder Ziffern, nicht: " + RESERVIERT.join(", ")),
  server: (w) => (/^[a-z0-9.-]{3,100}(:\d{1,5})?$/.test(w) ? "" : "Adresse, wie du sie in Minecraft eintippst, z. B. play.example.org"),
  zahl: (w) => (/^-?\d{1,7}$/.test(w) ? "" : "eine ganze Zahl"),
  groesse: (w) => (/^\d+$/.test(w) && +w >= 100 && +w <= 200000 ? "" : "Zahl von 100 bis 200000"),
  domain: (w) => (w === "" || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(w) ? "" : "nur der Name, z. B. karte.example.org (ohne https://)"),
  https: (w) => (w === "" || /^https:\/\/[a-z0-9.-]+\/[^\s"<>]*$/i.test(w) ? "" : "eine Adresse, die mit https:// beginnt, oder leer"),
  discordId: (w) => (/^\d{15,22}$/.test(w) ? "" : "die lange Zahl aus Discord"),
};

// Wo der Anmelde-Server steht: neben dem Kartenserver (workers.dev) bzw. unter anmeldung.<Domain>.
export function anmeldeAdresse(e) {
  if (!e.discord) return "";
  if (e.domain) return "https://anmeldung." + e.domain;
  return (e.adresse || "").replace(`//karte-${e.karte}.`, `//karte-${e.karte}-anmeldung.`);
}

// Der Anmelde-Server (anmeldung/worker.js, derselbe wie bei der Vorlage): Discord-Anmeldung und Ausweis fuer die Karte.
export function anmeldungVon(e) {
  return {
    name: `karte-${e.karte}-anmeldung`,
    main: "anmeldung/worker.js",
    compatibility_date: "2026-06-01",
    compatibility_flags: ["global_fetch_strictly_public"],   // er liest die Mitgliederliste von deiner Kartenseite
    workers_dev: !e.domain,
    ...(e.domain ? { routes: [{ pattern: "anmeldung." + e.domain, custom_domain: true }] } : {}),
    preview_urls: false,
    observability: { enabled: false },
    kv_namespaces: [{ binding: "NAMES" }],   // ohne id legt Wrangler den Speicher selbst an
    vars: { SITE_URL: e.adresse + "/s26map/map.html", DISCORD_CLIENT_ID: e.discordClient, DISCORD_GUILD_ID: e.discordServer, TICKET_KARTEN: e.karte },
  };
}

export function weltVon(e) {
  const h = Math.floor(e.groesse / 2), [x, z] = e.mitte;
  return {
    id: 1, name: e.name, praefix: "", kennung: "", adressen: [e.server], server: [e.server], ips: [], entdecken: false,
    gebiete: [{ name: "Start", dim: "overworld", x1: x - h, z1: z - h, x2: x + h - 1, z2: z + h - 1 }],
  };
}

// Die Einstellung des Kartenservers. lokal: auf dem eigenen PC, dort darf auch das Testfeld ohne Minecraft senden.
export function wranglerVon(e, lokal) {
  const k = e.karte, adresse = lokal ? LOKAL : e.adresse;
  const je = (wert) => JSON.stringify({ [k]: wert });
  const vars = { KARTEN: je(lokal ? "offen" : "zertifikat"), WELTEN: je([weltVon(e)]) };
  if (adresse) {
    vars.PALETTEN = je(`${adresse}/s26map/bloecke/bloecke.json`);
    vars.ANSEHEN = je({ basis: `${adresse}/kacheln/hd/daten`, bloecke: `${adresse}/s26map/bloecke/bloecke.json` });
    vars.MODS = je("https://raw.githubusercontent.com/JosuaM/milos-map/main/download/fassung.json");
  }
  // Nur die Original-Mod darf senden (src/original.js), umstellbar in der Verwaltung unter "Zugang". FASSUNG_VORGABE "alle"
  // nur, bis die erste Mod mit Pruefung veroeffentlicht ist. Nicht beim Ausprobieren: Dort sendet auch das Testfeld.
  if (!lokal) Object.assign(vars, { ORIGINALE: "https://raw.githubusercontent.com/JosuaM/milos-map/main/download/", FASSUNG_VORGABE: "alle" });
  if (e.speicher) {
    vars.EINBAU = je({ ms: 600000 });
    vars.PACKEN = "verlauf";   // alte Staende halb so gross ablegen (src/packung.js)
    vars.ERKUNDUNG = je({ bytes: 2147483648, monat: 100000, tag: 5000 });
    vars.BLOBS = je(50331648);
  }
  if (!lokal && e.nurAngemeldet) vars.ZUSEHEN = je("angemeldet");
  if (e.mitgliederliste) vars.MITGLIEDER = je({ quelle: e.mitgliederliste });
  if (e.profil) vars.SPIELERQUELLE = je({ name: "Profil", profil: e.profil });
  return {
    name: "karte-" + k,
    main: "src/worker.js",
    compatibility_date: "2026-06-01",
    compatibility_flags: ["nodejs_compat"],   // Brotli (src/packung.js)
    workers_dev: lokal || !e.domain,
    ...(!lokal && e.domain ? { routes: [{ pattern: e.domain, custom_domain: true }] } : {}),
    preview_urls: false,
    observability: { enabled: false },
    images: { binding: "IMAGES" },   // Bilder werden zu WebP (gratis bis 5000 im Monat)
    assets: { directory: "./web", html_handling: "none" },   // ".html" bleibt in der Adresse: dorthin fuehrt die Anmeldung zurueck
    durable_objects: { bindings: [{ name: "RAUM", class_name: "Karte" }, { name: "REG", class_name: "Karten" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Karte"] }, { tag: "v2", new_sqlite_classes: ["Karten"] }],
    ...(e.speicher ? { r2_buckets: [{ binding: "KACHELN", bucket_name: "karte-" + k }] } : {}),
    vars,
  };
}

const html = (t) => String(t).replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z]);
function ausVorlage(vorlage, ziel, e) {
  const werte = { NAME: e.name, KONTAKT: e.kontakt, SERVER: e.server, SEHEN: e.nurAngemeldet ? "Nur Angemeldete" : "Alle, ohne Anmeldung" };
  schreiben(ziel, readFileSync(pfad("vorlagen", vorlage), "utf8").replace(/\{\{([A-Z]+)\}\}/g, (alles, w) => (w in werte ? html(werte[w]) : alles)));
}

// Alles, was aus den Einstellungen folgt. Darf beliebig oft laufen. lokal: Die Seiten fuers Ausprobieren auf dem eigenen
// PC, ohne Anmeldung und offen (die Anmeldung bei Discord geht erst nach dem Veroeffentlichen).
export function konfigurieren(e, lokal = false) {
  texturenAnwenden();
  schreiben("wrangler.jsonc", JSON.stringify(wranglerVon(e, false), null, 2) + "\n");
  schreiben("wrangler.ausprobieren.jsonc", JSON.stringify(wranglerVon(e, true), null, 2) + "\n");
  const api = lokal ? "" : anmeldeAdresse(e);
  const installation = { karte: e.karte, name: e.name, ...(!lokal && e.nurAngemeldet ? { nurAngemeldet: true } : {}) };
  schreiben("web/s26map/config.js", `window.S26_API = ${JSON.stringify(api)};\nwindow.S26_INSTALLATION = ${JSON.stringify(installation).replace(/</g, "\\u003c")};\n`);
  // Die Verwaltungsseite darf den Anmelde-Server ansprechen (Content-Security-Policy).
  const verwalten = readFileSync(pfad("web/s26map/verwalten.html"), "utf8");
  schreiben("web/s26map/verwalten.html", verwalten.replace(/connect-src 'self'(?: https:\/\/\S+)?(?= http:\/\/127)/, "connect-src 'self'" + (api ? " " + api : "")));
  if (e.discord && e.adresse) schreiben("wrangler.anmeldung.jsonc", JSON.stringify(anmeldungVon(e), null, 2) + "\n");
  for (const art of ["markers", "areas"]) schreiben(`web/s26map/${art}_${e.karte}.js`, "// Eigene Marker und Bereiche dieser Karte: keine.\n");
  ausVorlage("index.html", "web/index.html", e);
  ausVorlage("nav.html", "web/assets/nav.html", e);
  ausVorlage("daten.html", "web/seiten/daten.html", e);
  ausVorlage("_headers", "web/_headers", e);
  ausVorlage("_redirects", "web/_redirects", e);
  ausVorlage("gitignore", ".gitignore", e);
  const s = schluesselbund();
  schreiben(".dev.vars", `SCHLUESSEL_${e.karte.toUpperCase()}=${s.karte}\nSCHLUESSEL_BETREIBER=${s.betreiber}\n`, true);
  return s;
}

// Die Bilder der Bloecke: Nach "texturen" steht in texturen.json, aus welcher Spieldatei sie kommen. Ein neuer Stand des
// Baukastens bringt wieder Farbflaechen mit, darum werden sie bei jeder Einrichtung neu erzeugt.
function texturenAnwenden(jar = lesen("texturen.json")?.jar) {
  if (!jar) return 0;
  if (!existsSync(jar)) jar = spielSuchen();   // die alte Version ist geloescht: die neueste nehmen
  if (!jar) return console.log("Spieldatei fuer die Texturen nicht gefunden, die Karte zeigt Farbflaechen."), 0;
  const liste = JSON.parse(readFileSync(pfad("web/s26map/bloecke/bloecke.json"), "utf8"));
  const { png, anzahl } = atlasAusSpiel(jar, pfad("web/s26map/bloecke/atlas.png"), liste.bloecke, liste.cols);
  schreiben("web/s26map/bloecke/atlas.png", png);
  if (liste.v < 1000) schreiben("web/s26map/bloecke/bloecke.json", JSON.stringify({ ...liste, v: liste.v + 1000 }) + "\n");   // der Browser laedt das Bild neu
  return anzahl;
}

function texturen() {
  const jar = process.argv[3] || spielSuchen();
  if (!jar || !existsSync(jar)) ende("Keine Spieldatei gefunden. Starte die neueste Version einmal im Launcher oder nenne sie:\n  node einrichten.mjs texturen <Pfad zur .jar>");
  console.log("Spieldatei: " + jar);
  const anzahl = texturenAnwenden(jar);
  schreiben("texturen.json", JSON.stringify({ jar }) + "\n");
  console.log(`${anzahl} Blockbilder erzeugt. Sichtbar nach "node einrichten.mjs online" (bzw. beim Ausprobieren nach neu laden).`);
  console.log("Die Bilder gehoeren Mojang: Beachte die Minecraft Usage Guidelines.");
}

// Alle Geheimnisse der Installation, nur auf diesem PC (schluessel.json). Fehlende werden gewuerfelt.
function schluesselbund(neu = {}) {
  const alt = lesen("schluessel.json") || {};
  const s = { ...alt, ...neu };
  for (const name of ["karte", "betreiber", "sitzung", "ticket"]) s[name] ||= randomBytes(32).toString("base64url");
  if (JSON.stringify(s) !== JSON.stringify(alt)) schreiben("schluessel.json", JSON.stringify(s, null, 2) + "\n", true);
  return s;
}

// Der Betreiber-Schluessel, mit dem Admin-Passwort verschluesselt (Format: web/admin/anmeldung.js).
export async function passwortKasten(passwort, schluessel, runden = RUNDEN) {
  const salz = randomBytes(16), iv = randomBytes(12), c = webcrypto.subtle;
  const roh = await c.importKey("raw", new TextEncoder().encode(passwort), "PBKDF2", false, ["deriveKey"]);
  const aes = await c.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salz, iterations: runden }, roh, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const daten = Buffer.from(await c.encrypt({ name: "AES-GCM", iv }, aes, new TextEncoder().encode(schluessel)));
  return { salz: salz.toString("base64"), iv: iv.toString("base64"), runden, daten: daten.toString("base64") };
}

// ---------- Fragen ----------
function frager() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let stumm = false;
  const schreibe = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (t) => { if (!stumm) schreibe(t); };
  const zeilen = [], warten = [];
  let zu = false;
  rl.on("line", (z) => (warten.length ? warten.shift()(z) : zeilen.push(z)));
  rl.on("close", () => { zu = true; while (warten.length) warten.shift()(null); });
  const zeile = () => new Promise((r) => (zeilen.length ? r(zeilen.shift()) : zu ? r(null) : warten.push(r)));
  return {
    async frage(text, vorgabe = "", pruefung = () => "", verdeckt = false) {
      for (;;) {
        process.stdout.write(`${text}${vorgabe !== "" ? ` [${vorgabe}]` : ""}: `);
        stumm = verdeckt;
        const roh = await zeile();
        stumm = false;
        if (verdeckt) process.stdout.write("\n");
        if (roh === null) ende("\nAbgebrochen, nichts geaendert.");
        const wert = roh.trim() || String(vorgabe);
        const fehler = pruefung(wert);
        if (!fehler) return wert;
        console.log("  Bitte " + fehler + ".");
      }
    },
    zu: () => rl.close(),
  };
}

async function uuidVon(eingabe) {
  const u = eingabe.replace(/-/g, "").toLowerCase();
  if (/^[0-9a-f]{32}$/.test(u)) return u;
  const a = await fetch("https://api.mojang.com/users/profiles/minecraft/" + encodeURIComponent(eingabe), { signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!a?.ok) return "";
  return (await a.json().catch(() => ({}))).id || "";
}

async function fragen() {
  const alt = lesen("einstellungen.json") || {};
  const f = frager(), P = pruefungen;
  console.log("\nKarten-Baukasten: ein paar Fragen. Enter uebernimmt den Wert in [Klammern].\n");
  const e = { ...alt };
  e.name = await f.frage("Wie heisst deine Karte?", alt.name ?? "Unsere Karte", P.name);
  const vorschlag = e.name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24);
  e.karte = await f.frage("Kurze Kennung der Karte (Teil der Adresse)", alt.karte ?? (P.karte(vorschlag) ? "welt" : vorschlag), P.karte);
  if (alt.karte && alt.karte !== e.karte) console.log("  Achtung: Eine andere Kennung ist eine andere, leere Karte.");
  e.server = await f.frage("Adresse deines Minecraft-Servers", alt.server ?? "", (w) => P.server(w.toLowerCase()));
  e.server = e.server.toLowerCase();
  console.log("\nNur was in diesem Gebiet liegt, kommt auf die Karte (und ist oeffentlich zu sehen). Weitere Gebiete gehen spaeter in der Verwaltung.");
  const x = await f.frage("Mitte des Gebiets, X", alt.mitte?.[0] ?? "0", P.zahl);
  const z = await f.frage("Mitte des Gebiets, Z", alt.mitte?.[1] ?? "0", P.zahl);
  e.mitte = [Number(x), Number(z)];
  e.groesse = Number(await f.frage("Kantenlaenge des Gebiets in Bloecken", alt.groesse ?? "2000", P.groesse));
  console.log("\nAdresse: Ohne eigene Domain bekommst du kostenlos eine Adresse auf workers.dev (einfach leer lassen).");
  e.domain = (await f.frage("Eigene Domain", alt.domain ?? "", (w) => P.domain(w.toLowerCase()))).toLowerCase();
  e.adresse = e.domain ? "https://" + e.domain : alt.domain ? "" : alt.adresse || "";
  console.log("\nDauerhaft speichern braucht den Cloudflare-Speicher R2. Er hat ein Freikontingent, Cloudflare verlangt dafuer aber ein Zahlungsmittel.");
  console.log("Ohne ihn zeigt die Karte Aenderungen live und behaelt bis zu 20 MB, dann nimmt sie nichts mehr an.");
  e.speicher = /^j/i.test(await f.frage("Mit R2? (j/n)", alt.speicher ? "j" : "n", (w) => (/^[jn]/i.test(w) ? "" : "j oder n")));
  console.log("\nDer Besitzer darf im Spiel das Team ernennen (/map team). Die Kennung wird bei Mojang nachgesehen.");
  for (;;) {
    const eingabe = await f.frage("Dein Minecraft-Name oder deine UUID (leer: spaeter)", alt.besitzer ?? "", (w) => (/^$|^[A-Za-z0-9_-]{1,36}$/.test(w) ? "" : "Name oder UUID"));
    e.besitzer = eingabe ? await uuidVon(eingabe) : "";
    if (!eingabe || e.besitzer) break;
    console.log("  Nicht gefunden. Schreibweise pruefen oder die UUID eintragen.");
  }
  e.kontakt = await f.frage("\nWie erreicht man dich bei Fragen zum Datenschutz (z. B. E-Mail oder Chat)?", alt.kontakt ?? "", (w) => (w.length >= 3 && w.length <= 100 ? "" : "3 bis 100 Zeichen (steht auf der Datenschutz-Seite)"));
  console.log("\nDiscord-Anmeldung (freiwillig): Spieler melden sich auf der Webseite an und nutzen dort Aufgaben, Postfach, Zeichnen.");
  console.log("Du brauchst dafuer eine Anwendung auf https://discord.com/developers/applications (Anleitung: LIESMICH.md).");
  e.discord = /^j/i.test(await f.frage("Mit Discord-Anmeldung? (j/n)", alt.discord ? "j" : "n", (w) => (/^[jn]/i.test(w) ? "" : "j oder n")));
  let discordGeheim = "";
  if (e.discord) {
    e.discordClient = await f.frage("Client ID der Anwendung", alt.discordClient ?? "", P.discordId);
    e.discordServer = await f.frage("ID deines Discord-Servers (wer dort ist, darf sich anmelden)", alt.discordServer ?? "", P.discordId);
    const da = !!lesen("schluessel.json")?.discord;
    discordGeheim = await f.frage(`Client Secret (unsichtbar${da ? "; leer: unveraendert" : ""})`, "", (w) => (w.length >= 16 || (w === "" && da) ? "" : "das Client Secret aus Discord"), true);
  }
  console.log("\nWer darf die Karte im Browser sehen? Ohne Anmeldung jeder, der die Adresse kennt, sonst nur Angemeldete.");
  e.nurAngemeldet = /^j/i.test(await f.frage("Nur Angemeldete? (j/n)", alt.nurAngemeldet ? "j" : "n", (w) => (/^[jn]/i.test(w) ? "" : "j oder n")));
  if (e.nurAngemeldet) {
    console.log("  Im Spiel sehen die Gemeinschaftskarte dann nur noch Mitglieder mit eigener Verbindung.");
    if (!e.discord) console.log("  Achtung: Ohne Discord-Anmeldung kommst im Browser nur du hinein (ueber die Verwaltung).");
  }
  console.log("\nFreiwillig, sonst leer lassen:");
  e.profil = await f.frage("Link zu einem Spielerprofil, mit {uuid} darin", alt.profil ?? "", (w) => P.https(w) || (w && !w.includes("{uuid}") ? "{uuid} einbauen" : ""));
  e.mitgliederliste = await f.frage("Oeffentliche Mitgliederliste (JSON), deren Spieler sich selbst verbinden duerfen", alt.mitgliederliste ?? "", P.https);

  console.log("\nAdmin-Passwort fuer die Verwaltungsseite (freiwillig). Es verschluesselt deinen Betreiber-Schluessel in einer Datei, die");
  console.log(`jeder abrufen kann: nimm ein langes, das du nirgends sonst benutzt (ab ${PASSWORT_AB} Zeichen). Leer: nur der Verwaltungslink.`);
  const passwort = await f.frage("Admin-Passwort (unsichtbar; leer: unveraendert)", "", (w) => (w === "" || w.length >= PASSWORT_AB ? "" : "mindestens " + PASSWORT_AB + " Zeichen"), true);
  if (passwort) {
    const nochmal = await f.frage("Noch einmal", "", () => "", true);
    if (nochmal !== passwort) ende("Die Passwoerter sind verschieden, bitte neu starten.");
  }
  f.zu();

  schreiben("einstellungen.json", JSON.stringify(e, null, 2) + "\n");
  if (discordGeheim) schluesselbund({ discord: discordGeheim });
  const s = konfigurieren(e);
  if (passwort) schreiben("web/admin/betreiber.js", "window.S26_BETREIBER_KEY = " + JSON.stringify(await passwortKasten(passwort, s.betreiber)) + ";\n");
  console.log("\nGespeichert. Als Naechstes:\n  node einrichten.mjs ausprobieren   (auf diesem PC ansehen)\n  node einrichten.mjs online         (veroeffentlichen)\n");
}

// ---------- Cloudflare ----------
// BAUKASTEN_WRANGLER: anderer Weg zu wrangler (Pfad zu einem vorhandenen Programm).
function wrangler(args, eingabe) {
  const eigen = process.env.BAUKASTEN_WRANGLER;
  const [befehl, vorn] = eigen ? [eigen, []] : [process.platform === "win32" ? "npx.cmd" : "npx", ["--yes", "wrangler@4"]];
  const r = spawnSync(befehl, [...vorn, ...args], {
    cwd: HIER, stdio: eingabe === undefined ? "inherit" : ["pipe", "inherit", "inherit"], input: eingabe,
    shell: process.platform === "win32", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  return r.status === 0;
}

const eingerichtet = () => {
  const e = lesen("einstellungen.json");
  if (!e) ende("Erst einrichten: node einrichten.mjs");
  return e;
};

function zeile(e, s, adresse = e.adresse) {
  console.log(`\nVerbindungszeile fuer die Mod (wie ein Passwort behandeln):\n  ${adresse}/${e.karte}/#${s.karte}`);
  console.log(`\nKarte:\n  ${adresse}/`);
  console.log(`\nVerwaltung (nur fuer dich, mit Betreiber-Schluessel):\n  ${adresse}/s26map/verwalten.html#${s.betreiber}\n`);
  if (e.discord && adresse === e.adresse) console.log(`In der Discord-Anwendung unter OAuth2 → Redirects eintragen:\n  ${anmeldeAdresse(e)}/callback\n`);
}

async function besitzerSetzen(e, s) {
  for (let versuch = 0; versuch < 5; versuch++) {
    const a = await fetch(`${e.adresse}/${e.karte}/verwalten`, {
      method: "POST", headers: { Authorization: "Bearer " + s.betreiber, "Content-Type": "application/json" },
      body: JSON.stringify({ was: "besitzer", uuid: e.besitzer }), signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (a?.ok) return console.log("Besitzer eingetragen.");
    await new Promise((r) => setTimeout(r, 4000));   // neue Schluessel brauchen bei Cloudflare einen Moment
  }
  console.log("Der Besitzer liess sich noch nicht eintragen. In der Verwaltung unter Spieler nachholen oder spaeter erneut: node einrichten.mjs online");
}

async function online() {
  const e = eingerichtet();
  if (e.discord && !lesen("schluessel.json")?.discord) ende("Das Client Secret fehlt: node einrichten.mjs");
  const s = konfigurieren(e);
  console.log("Wrangler (das Werkzeug von Cloudflare) wird geholt. Beim ersten Mal oeffnet sich der Browser zur Anmeldung.");
  if (e.speicher) wrangler(["r2", "bucket", "create", "karte-" + e.karte]);   // schlaegt fehl, wenn es ihn schon gibt: dann gilt der vorhandene
  if (!wrangler(["deploy", "-c", "wrangler.jsonc"])) ende("Veroeffentlichen fehlgeschlagen (Meldung oben).");
  if (!e.adresse) {
    const f = frager();
    e.adresse = (await f.frage("\nWelche Adresse hat Wrangler oben genannt (https://…workers.dev)?", "", (w) => (/^https:\/\/[a-z0-9.-]+\/?$/i.test(w) ? "" : "die ganze Adresse mit https://"))).replace(/\/$/, "").toLowerCase();
    f.zu();
    schreiben("einstellungen.json", JSON.stringify(e, null, 2) + "\n");
    konfigurieren(e);
    if (!wrangler(["deploy", "-c", "wrangler.jsonc"])) ende("Veroeffentlichen fehlgeschlagen (Meldung oben).");
  }
  const hinterlegen = (datei, liste) => {
    for (const [name, wert] of liste) {
      if (!wrangler(["secret", "put", name, "-c", datei], wert + "\n")) ende(`Der Schluessel ${name} liess sich nicht hinterlegen.`);
    }
  };
  hinterlegen("wrangler.jsonc", [["SCHLUESSEL_" + e.karte.toUpperCase(), s.karte], ["SCHLUESSEL_BETREIBER", s.betreiber], ...(e.discord ? [["TICKET_SECRET", s.ticket]] : [])]);
  if (e.discord) {
    if (!wrangler(["deploy", "-c", "wrangler.anmeldung.jsonc"])) ende("Der Anmelde-Server liess sich nicht veroeffentlichen (Meldung oben).");
    hinterlegen("wrangler.anmeldung.jsonc", [["DISCORD_CLIENT_SECRET", s.discord], ["SESSION_SECRET", s.sitzung], ["TICKET_SECRET", s.ticket]]);
  }
  if (e.besitzer) await besitzerSetzen(e, s);
  zeile(e, s);
}

function ausprobieren() {
  const e = eingerichtet();
  const s = konfigurieren(e, true);
  if (e.discord || e.nurAngemeldet) console.log("Zum Ausprobieren ist die Karte offen und ohne Anmeldung; beides gilt erst nach \"online\".");
  zeile(e, s, LOKAL);
  console.log("Der Server startet. Beenden mit Strg+C. In einem zweiten Fenster: node einrichten.mjs testfeld\n");
  wrangler(["dev", "-c", "wrangler.ausprobieren.jsonc", "--ip", "127.0.0.1", "--port", "8787"]);
}

// Ein 16x16-Feld in die Mitte des Gebiets, genau so, wie die Mod es senden wuerde. Nur lokal (Karte der Art "offen").
async function testfeld() {
  const e = eingerichtet(), s = lesen("schluessel.json");
  const bloecke = JSON.parse(readFileSync(pfad("web/s26map/bloecke/bloecke.json"), "utf8"));
  const gras = bloecke.bloecke.findIndex((b) => b[0] === "minecraft:grass_block");
  const nummer = (bloecke.ab || 20000) + Math.max(0, gras);
  const ws = new WebSocket(`ws://127.0.0.1:8787/${e.karte}/senden`);
  const post = [];
  let warte = null;
  ws.onmessage = (m) => { post.push(JSON.parse(m.data)); warte?.(); };
  ws.onclose = (m) => { post.push({ zu: m.code, grund: m.reason }); warte?.(); };
  await new Promise((r, x) => { ws.onopen = r; ws.onerror = () => x(new Error("keine Verbindung: laeuft node einrichten.mjs ausprobieren?")); });
  const antwort = async () => {
    let uhr;
    if (!post.length) await new Promise((r) => { warte = r; uhr = setTimeout(r, 8000); });
    clearTimeout(uhr);
    warte = null;
    return post.shift() || {};
  };
  ws.send(JSON.stringify({ schluessel: s.karte, p: 3 }));
  if (!(await antwort()).zufall) throw new Error("Der Server nimmt den Schluessel nicht an.");
  ws.send(JSON.stringify({ uuid: "0".repeat(31) + "1", name: "Probe", welt: { adresse: e.server, kennung: "63|-64|384|0,0" } }));
  const ok = await antwort();
  if (!ok.ok) throw new Error("Abgelehnt: " + JSON.stringify(ok));
  const kante = 16, k = kante * kante, x0 = e.mitte[0] - 8, z0 = e.mitte[1] - 8;
  const kopf = Buffer.from(JSON.stringify({ tex: [], n: { overworld: k } }));
  const b = Buffer.alloc(32 * k);
  for (let j = 0; j < k; j++) {
    b.writeInt32LE(x0 + (j % kante), 4 * j);
    b.writeInt32LE(z0 + Math.floor(j / kante), 4 * (k + j));
    b.writeUInt16LE(nummer, 8 * k + 2 * (2 * k + j));
    b.writeInt16LE(64, 14 * k + 2 * (2 * k + j));
    b.writeUInt32LE(0x91bd59, 20 * k + 4 * (2 * k + j));
  }
  const vorn = Buffer.alloc(8);
  vorn.write("S26L");
  vorn.writeUInt32LE(kopf.length, 4);
  ws.send(gzipSync(Buffer.concat([vorn, kopf, b])));
  const fertig = await antwort();
  ws.close();
  console.log(fertig.nr ? `Probefeld liegt bei X ${e.mitte[0]}, Z ${e.mitte[1]}.` : "Abgelehnt: " + JSON.stringify(fertig));
}

const befehle = {
  undefined: fragen,
  ausprobieren,
  testfeld,
  online,
  texturen,
  zeile: () => { const e = eingerichtet(); zeile(e, lesen("schluessel.json"), e.adresse || LOKAL); },
  "passwort-weg": () => rmSync(pfad("web/admin/betreiber.js"), { force: true }),
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const befehl = befehle[process.argv[2]];
  if (!befehl) ende("Unbekannt. Moeglich: ausprobieren, testfeld, online, texturen, zeile, passwort-weg (oder ohne alles: einrichten)");
  if (Number(process.versions.node.split(".")[0]) < 22) ende("Bitte Node 22 oder neuer installieren (nodejs.org).");
  await befehl();
}
