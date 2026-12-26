// Kleine Helfer fuer Bytes, die mehrere Module brauchen.
export const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const abdruck = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

const strom = async (bytes, durch) => new Uint8Array(await new Response(new Response(bytes).body.pipeThrough(durch)).arrayBuffer());
export const packen = (bytes) => strom(bytes, new CompressionStream("gzip"));
export const auspacken = (bytes) => strom(bytes, new DecompressionStream("gzip"));

export function verbinden(stuecke, n = stuecke.reduce((s, t) => s + t.length, 0)) {
  const aus = new Uint8Array(n);
  let o = 0;
  for (const t of stuecke) { aus.set(t, o); o += t.length; }
  return aus;
}

// Ein Koerper (Anfrage oder Antwort), nur so weit gelesen wie erlaubt. null: zu gross oder keiner.
export async function lesenBis(quelle, max) {
  if (!quelle.body || Number(quelle.headers.get("Content-Length") || 0) > max) return null;
  const leser = quelle.body.getReader(), stuecke = [];
  let n = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    n += value.length;
    if (n > max) { leser.cancel().catch(() => {}); return null; }
    stuecke.push(value);
  }
  return verbinden(stuecke, n);
}

// Dasselbe als JSON; null auch bei kaputtem Inhalt.
export async function jsonBis(quelle, max) {
  try {
    const roh = await lesenBis(quelle, max);
    return roh && JSON.parse(new TextDecoder().decode(roh));
  } catch {
    return null;
  }
}
