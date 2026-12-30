// Nur die veroeffentlichte Mod: Beim Anmelden (senden) belegt sie mit SHA-256(zufall + JAR), welche Datei sie ist. Der Server
// rechnet dasselbe mit den veroeffentlichten JARs nach. ORIGINALE (wrangler.jsonc) ist der Ordner mit alle.json und alle/.
// Grenze: Das haelt umgebaute Kopien ab, nicht jemanden, der auch die Pruefung umbaut und die Original-JAR danebenlegt.
import { hex } from "./bytes.js";

const LISTE_MS = 60000;   // alle.json hoechstens so oft neu holen
const JARS = 8;           // so viele JARs bleiben im Speicher
let liste = null;         // { basis, zeit, eintraege }
const jars = new Map();   // sha256 -> Bytes

async function holen(url) {
  const a = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!a.ok) throw new Error(url + ": " + a.status);
  return a;
}

async function eintraege(basis, neu) {
  if (liste?.basis !== basis || (neu && Date.now() - liste.zeit >= LISTE_MS)) {
    const alle = await (await holen(basis + "alle.json")).json();
    if (!Array.isArray(alle)) throw new Error("alle.json ist keine Liste");
    liste = { basis, zeit: Date.now(), eintraege: alle };
  }
  return liste.eintraege;
}

async function jar(basis, e) {
  let da = jars.get(e.sha256);
  if (da) return da;
  da = new Uint8Array(await (await holen(`${basis}alle/milos-map-${e.version}-mc${e.minecraft}.jar`)).arrayBuffer());
  // GitHub haelt Dateien ein paar Minuten vor: Passt die Datei noch nicht zur Liste, ist sie gerade nicht lesbar.
  if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", da))) !== e.sha256) throw new Error(`${e.version}: JAR passt nicht zur Liste`);
  if (jars.size >= JARS) jars.delete(jars.keys().next().value);
  jars.set(e.sha256, da);
  return da;
}

// true: eine veroeffentlichte Fassung. false: nicht. null: Die Originale sind gerade nicht lesbar (spaeter noch einmal).
export async function originalPruefen(basis, zufall, fassung) {
  const version = String(fassung?.version ?? ""), beweis = String(fassung?.beweis ?? "");
  if (!version || version.length > 40 || !/^[0-9a-f]{64}$/.test(beweis)) return false;
  const vorn = new TextEncoder().encode(zufall);
  try {
    let gesehen = null;
    for (const neu of [false, true]) {
      const alle = await eintraege(basis, neu);
      if (alle === gesehen) break;
      gesehen = alle;
      // Je Version kann es mehrere Minecraft-Fassungen geben.
      for (const e of alle.filter((x) => x.version === version)) {
        const datei = await jar(basis, e);
        const daten = new Uint8Array(vorn.length + datei.length);
        daten.set(vorn);
        daten.set(datei, vorn.length);
        if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", daten))) === beweis) return true;
      }
    }
    return false;
  } catch (e) {
    console.error("Originale:", e.message);
    return null;
  }
}

// Fuer Tests: den Zwischenspeicher vergessen.
export function originaleVergessen() {
  liste = null;
  jars.clear();
}
