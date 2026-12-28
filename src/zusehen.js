// Wer die Karte ohne Anmeldung sehen darf. Vorgabe wie immer: jeder. Mit ZUSEHEN = {"<karte>":"angemeldet"} in
// wrangler.jsonc braucht jeder Leseweg dieser Karte einen Ausweis: Ticket der Webanmeldung, Kanaltoken der Mod oder den
// Betreiber-Schluessel. HTTP: Authorization: Bearer. WebSocket (Browser): Unterprotokolle "ausweis", "<token>".
// Alles, was darueber entscheidet, steht hier und in worker.js bei "zusehSperre".
export const AUSWEIS = "ausweis";

// Ist ZUSEHEN gesetzt und nicht lesbar oder ein Wert unbekannt, bleibt die Karte lieber zu.
export function nurAngemeldet(env, karte) {
  if (!env.ZUSEHEN) return false;
  try {
    const wert = JSON.parse(env.ZUSEHEN)[karte];
    return wert !== undefined && wert !== "offen";
  } catch {
    return true;
  }
}

// Die Wege, die Kartenbild, Standorte, Gebiete oder oeffentliche Objekte zeigen. Zurueck: [karte, art] oder null.
// Nicht dabei: /karten (nur Namen), /entdecken (Serveradressen fuer die Mod), alles mit eigenem Schluessel.
export function leseweg(pfad) {
  const t = /^\/([a-z0-9]{1,24})\/(zusehen|info|weltkarte|geschichte|kachel|zeit|blobs|biome|saeulen)(\/.*)?$/.exec(pfad);
  if (!t || (t[2] === "blobs" && !t[3]) || ((t[2] === "kachel" || t[2] === "zeit") && !t[3])) return null;
  return [t[1], t[2]];
}

export function ausweisAus(request) {
  const bearer = /^Bearer ([^\s,]{1,2048})$/.exec(request.headers.get("Authorization") || "");
  if (bearer) return bearer[1];
  const teile = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((t) => t.trim());
  return teile[0] === AUSWEIS && teile[1] && teile[1].length <= 2048 ? teile[1] : "";
}
