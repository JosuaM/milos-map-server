// Nur die veroeffentlichte Mod: Beim Anmelden (senden) belegt sie mit SHA-256(zufall + JAR), welche Datei sie ist. Der Server
// rechnet dasselbe mit den veroeffentlichten JARs nach. ORIGINALE (wrangler.jsonc) ist der Ordner mit alle.json und alle/.
// Die CurseForge-Ausgabe derselben Versionen ist eine andere Datei: Sie steht dort in curseforge.json und curseforge/ und wird
// erst gelesen, wenn keine aus alle.json passt. Ohne curseforge.json gibt es sie nicht.
// Grenze: Das haelt umgebaute Kopien ab, nicht jemanden, der auch die Pruefung umbaut und die Original-JAR danebenlegt.
import { hex } from "./bytes.js";

const LISTE_MS = 60000;   // alle.json hoechstens so oft neu holen
const JARS = 8;           // so viele JARs bleiben im Speicher
// Je Ausgabe: ihre Liste und wo ihre JARs liegen. darfFehlen: Ohne die Liste (404) gibt es die Ausgabe nicht.
const AUSGABEN = [
  { liste: "alle.json", jar: (e) => `alle/milos-map-${e.version}-mc${e.minecraft}.jar` },
  { liste: "curseforge.json", jar: (e) => `curseforge/milos-map-curseforge-${e.version}-mc${e.minecraft}.jar`, darfFehlen: true },
];
const listen = new Map(); // Adresse der Liste -> { zeit, eintraege }
const jars = new Map();   // sha256 -> Bytes

async function holen(url, darfFehlen = false) {
  const a = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (darfFehlen && a.status === 404) return null;
  if (!a.ok) throw new Error(url + ": " + a.status);
  return a;
}

async function eintraege(basis, ausgabe, neu) {
  const url = basis + ausgabe.liste;
  let da = listen.get(url);
  if (!da || (neu && Date.now() - da.zeit >= LISTE_MS)) {
    const antwort = await holen(url, ausgabe.darfFehlen);
    const alle = antwort ? await antwort.json() : [];
    if (!Array.isArray(alle)) throw new Error(ausgabe.liste + " ist keine Liste");
    da = { zeit: Date.now(), eintraege: alle };
    listen.set(url, da);
  }
  return da.eintraege;
}

async function jar(basis, ausgabe, e) {
  let da = jars.get(e.sha256);
  if (da) return da;
  da = new Uint8Array(await (await holen(basis + ausgabe.jar(e))).arrayBuffer());
  // GitHub haelt Dateien ein paar Minuten vor: Passt die Datei noch nicht zur Liste, ist sie gerade nicht lesbar.
  if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", da))) !== e.sha256) throw new Error(`${e.version}: JAR passt nicht zur Liste`);
  if (jars.size >= JARS) jars.delete(jars.keys().next().value);
  jars.set(e.sha256, da);
  return da;
}

// Ob der Beweis zu einer JAR dieser Ausgabe passt. Passt keine, wird die Liste einmal neu geholt (neue Version).
async function passt(basis, ausgabe, version, vorn, beweis) {
  let gesehen = null;
  for (const neu of [false, true]) {
    const alle = await eintraege(basis, ausgabe, neu);
    if (alle === gesehen) break;
    gesehen = alle;
    // Je Version kann es mehrere Minecraft-Fassungen geben.
    for (const e of alle.filter((x) => x.version === version)) {
      const datei = await jar(basis, ausgabe, e);
      const daten = new Uint8Array(vorn.length + datei.length);
      daten.set(vorn);
      daten.set(datei, vorn.length);
      if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", daten))) === beweis) return true;
    }
  }
  return false;
}

// true: eine veroeffentlichte Fassung. false: nicht. null: Die Originale sind gerade nicht lesbar (spaeter noch einmal).
export async function originalPruefen(basis, zufall, fassung) {
  const version = String(fassung?.version ?? ""), beweis = String(fassung?.beweis ?? "");
  if (!version || version.length > 40 || !/^[0-9a-f]{64}$/.test(beweis)) return false;
  const vorn = new TextEncoder().encode(zufall);
  let unlesbar = false;
  for (const ausgabe of AUSGABEN) {
    try {
      if (await passt(basis, ausgabe, version, vorn, beweis)) return true;
    } catch (e) {
      console.error("Originale:", e.message);
      unlesbar = true;
    }
  }
  return unlesbar ? null : false;
}

// Fuer Tests: den Zwischenspeicher vergessen.
export function originaleVergessen() {
  listen.clear();
  jars.clear();
}
