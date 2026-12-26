// Kurzlebige signierte Zusagen: base64url(JSON) "." base64url(HMAC-SHA256). Verwendet fuer
//   "karte"  Identitaetsticket der Webanmeldung (stellt der Webseiten-Server aus, TICKET_SECRET)
//   "kanal"  Token der Mod fuer die Mitglieder-Verbindung (stellt das Durable Object selbst aus)
//   "upload" einmalige Freigabe fuer ein Bild (ebenfalls das Durable Object)
//   "dienst" eng begrenzter Auftrag einer Integration (DIENST_SECRET), z. B. eine Discord-Ankuendigung
// Kein Feld darin ist ein Recht: Rollen bestimmt immer der Kartenserver selbst (Vertrag Etappe 3, 7.2).
const enc = new TextEncoder(), dec = new TextDecoder();

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const vonB64url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const schluessel = (secret) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

// So lange darf eine Zusage hoechstens gelten (ms), und so weit darf die Uhr des Ausstellers vorgehen.
export const DAUER = { karte: 15 * 60000, kanal: 15 * 60000, upload: 5 * 60000, dienst: 5 * 60000 };
const VORAUS = 60000;

export async function signieren(daten, secret) {
  const rumpf = b64url(enc.encode(JSON.stringify(daten)));
  return rumpf + "." + b64url(await crypto.subtle.sign("HMAC", await schluessel(secret), enc.encode(rumpf)));
}

// Zurueck: die Daten, oder null. Geprueft: Signatur (mit einem der Secrets), Art, Karte, Ablauf und Hoechstdauer.
export async function pruefen(token, secrets, art, karte, jetzt = Date.now()) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const [rumpf, mac, mehr] = token.split(".");
  if (!rumpf || !mac || mehr !== undefined) return null;
  let daten = null;
  try {
    const unterschrift = vonB64url(mac);
    for (const secret of [].concat(secrets)) {
      if (typeof secret !== "string" || secret.length < 32) continue;
      if (await crypto.subtle.verify("HMAC", await schluessel(secret), unterschrift, enc.encode(rumpf))) {
        daten = JSON.parse(dec.decode(vonB64url(rumpf)));
        break;
      }
    }
  } catch {
    return null;
  }
  if (!daten || daten.t !== art || daten.karte !== karte) return null;
  const { iat, exp } = daten;
  if (!Number.isFinite(iat) || !Number.isFinite(exp) || exp <= jetzt || iat > jetzt + VORAUS || exp - iat > DAUER[art]) return null;
  return daten;
}

// Eine neue Zusage mit Ausstellzeit und Ablauf.
export function ausstellen(art, karte, felder, secret, jetzt = Date.now()) {
  return signieren({ ...felder, t: art, karte, iat: jetzt, exp: jetzt + DAUER[art] }, secret);
}
