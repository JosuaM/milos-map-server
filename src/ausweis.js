// Der Spielerausweis (Mojang-Zertifikat) einer Mod.
import { vonB64, enc } from "./grundlagen.js";
import MOJANG from "./mojang.json";

// Was der Spieler unterschreibt. Adresse und Karte stehen darin, damit ein fremder Kartenserver die Antwort nicht weiterreichen kann.
export const ausweistext = (host, karte, zufall, name) => `gemeinschaftskarte:v1:${host}:${karte}:${zufall}:${name}`;

export const rsa = (der, hash) => crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);

// Prueft, dass Mojang diesen Schluessel fuer diese UUID signiert hat und dass der Absender ihn besitzt. Der Name ist nur gemeldet.
// Zurueck: "" wenn alles stimmt, sonst der Grund (die Mod sagt ihn dem Spieler).
export async function ausweisFehler(env, a, uuid, text) {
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
