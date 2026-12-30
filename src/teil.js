// Ein Teil der Mod auspacken und pruefen.
import { Abweisung, ungueltig, dec, GRENZEN, MOD_AB, EIGENE_AB, BLOCKNAME, BLOCK_BIS } from "./grundlagen.js";
import { verbinden } from "./bytes.js";

export async function auspacken(bytes, hoechstens) {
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

// Liest und prueft ein Teil. Zurueck: Kopf (nur die erlaubten Felder) und der Koerper.
export function zerlegen(roh) {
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
