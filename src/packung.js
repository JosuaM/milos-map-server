// Kacheln kleiner in R2 ablegen, ohne ein Byte Inhalt zu aendern.
//
// Eine Kachel ist eine Reihe von Gliedern [Laenge u32][gzip] (einbau.js). Zum Ablegen wird jedes Glied mit gzip-Stufe 0
// (unveraendert) neu eingepackt und die ganze Datei mit Brotli gepackt: rund ein Drittel bis die Haelfte kleiner. Ausgeliefert
// wird sie mit "Content-Encoding: br": Browser und Mod ab der Fassung mit Brotli packen selbst aus und bekommen wieder Glieder
// wie immer. Wer kein Brotli verlangt (Mod bis 0.64.0), bekommt sie vom Worker ausgepackt. Erkennbar an den Angaben in R2
// (customMetadata.packung); ohne sie gilt das alte Format. Gelesen wird Gepacktes immer, auch wenn PACKEN wieder aus ist.
//
// env.PACKEN: "verlauf" nur Zeitstrahl und Checkpoints, "alles" dazu die laufende und die geschuetzte Karte (nach und nach,
// wenn eine Kachel ohnehin neu geschrieben wird).
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzipSync } from "node:zlib";

// entpackt: groesser darf eine Datei ausgepackt nicht sein. Fuer Leser ohne Brotli packt der Worker sie aus, im Gratis-Tarif mit
// 10 ms Rechenzeit (3 MB: unter 10 ms). jeAufruf: so viel wird je Aufwachen des Durable Objects hoechstens gepackt (etwa 1 s je
// MB, erlaubt sind 30 s). lohnt: sonst bleibt das Original.
export const PACKEN = { entpackt: 3 * 1024 * 1024, jeAufruf: 6 * 1024 * 1024, lohnt: 0.9 };
const BR = { packung: "br" };
export const istGepackt = (objekt) => objekt?.customMetadata?.packung === "br";

function glieder(bytes) {
  const aus = [], sicht = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  while (o < bytes.length) {
    const n = sicht.getUint32(o, true);
    if (o + 4 + n > bytes.length) throw new Error("Glied abgeschnitten");
    aus.push(gunzipSync(bytes.subarray(o + 4, o + 4 + n)));
    o += 4 + n;
  }
  return aus;
}

const gleich = (a, b) => a.length === b.length && a.every((x, i) => Buffer.compare(x, b[i]) === 0);

// Zurueck: { bytes, angaben } zum Ablegen (angaben: zweites Argument fuer R2 put, oder undefined: unveraendert), dazu
// roh: so viele Bytes wurden gepackt. Jeder Zweifel (kaputt, zu gross, kein Gewinn, Probe falsch) laesst das Original.
export function ablegen(bytes, env, live = false) {
  const original = { bytes, angaben: undefined, roh: 0 };
  if (env?.PACKEN !== "alles" && (live || env?.PACKEN !== "verlauf")) return original;
  try {
    const inhalt = glieder(bytes);
    const roh = zusammen(inhalt, 0);
    if (roh.length > PACKEN.entpackt) return original;
    const klein = brotliCompressSync(roh, { params: { [constants.BROTLI_PARAM_QUALITY]: 10, [constants.BROTLI_PARAM_LGWIN]: 18, [constants.BROTLI_PARAM_SIZE_HINT]: roh.length } });
    if (klein.length > bytes.length * PACKEN.lohnt) return { ...original, roh: roh.length };
    // Probe vor dem Ablegen: ausgepackt muss Glied fuer Glied genau das Alte herauskommen.
    if (!gleich(glieder(brotliDecompressSync(klein)), inhalt)) return { ...original, roh: roh.length };
    return { bytes: new Uint8Array(klein), angaben: { customMetadata: BR }, roh: roh.length };
  } catch (fehler) {
    console.error("Packen:", fehler);
    return original;
  }
}

const zusammen = (inhalt, level) => {
  const stuecke = [];
  for (const glied of inhalt) {
    const g = gzipSync(glied, level === undefined ? {} : { level }), laenge = Buffer.alloc(4);
    laenge.writeUInt32LE(g.length);
    stuecke.push(laenge, g);
  }
  return Buffer.concat(stuecke);
};

// Die Glieder eines Objekts aus R2, gepackt oder nicht. Gepackte kommen mit unverdichteten Gliedern (gzip-Stufe 0): zum Lesen
// gut. Wer an sie anhaengt, nimmt zumAnhaengen: dann sind es wieder gewoehnliche Glieder, und alle Groessen stimmen wie bisher.
export async function lesen(objekt, zumAnhaengen = false) {
  const bytes = new Uint8Array(await objekt.arrayBuffer());
  if (!istGepackt(objekt)) return bytes;
  const offen = brotliDecompressSync(bytes);
  return new Uint8Array(zumAnhaengen ? zusammen(glieder(offen)) : offen);
}

// Ein Objekt fuer die Geschichte kopieren: schon Gepacktes bleibt, wie es ist, anderes wird gepackt.
export async function kopie(objekt, env) {
  const bytes = new Uint8Array(await objekt.arrayBuffer());
  return istGepackt(objekt) ? { bytes, angaben: { customMetadata: BR }, roh: 0 } : ablegen(bytes, env);
}

// Kopfzeile fuer die Antwort auf ein Objekt aus R2: merkt, dass es gepackt ist, bis ausliefern() es zum Leser passend macht.
export const packKopf = (objekt) => (istGepackt(objekt) ? { "X-Packung": "br" } : {});

// Ganz am Ende (weiche.js), auch nach dem Zwischenspeicher. request.cf.clientAcceptEncoding ist, was der Leser wirklich
// geschickt hat: den Kopf Accept-Encoding schreibt Cloudflare um.
export async function ausliefern(request, antwort) {
  if (antwort.headers.get("X-Packung") !== "br") return antwort;
  const kopf = new Headers(antwort.headers);
  kopf.delete("X-Packung");
  kopf.delete("Content-Length");
  kopf.append("Vary", "Accept-Encoding");
  const kann = request.cf ? request.cf.clientAcceptEncoding || "" : request.headers.get("Accept-Encoding") || "";
  if (/(^|,)\s*br\s*(;(?!\s*q=0(\.0*)?\s*(,|$))[^,]*)?(,|$)/i.test(kann)) {
    kopf.set("Content-Encoding", "br");
    return new Response(antwort.body, { status: antwort.status, headers: kopf, encodeBody: "manual" });
  }
  return new Response(new Uint8Array(brotliDecompressSync(new Uint8Array(await antwort.arrayBuffer()))), { status: antwort.status, headers: kopf });
}

// GET /packprobe: ein kleines festes Stueck (zwoelf Glieder) so gepackt und ausgeliefert wie ein alter Stand.
export function packProbe(env) {
  const stuecke = [];
  for (const text of Array(12).fill("Probe Karte ".repeat(20))) {
    const glied = gzipSync(Buffer.from(text)), laenge = Buffer.alloc(4);
    laenge.writeUInt32LE(glied.length);
    stuecke.push(laenge, glied);
  }
  const { bytes, angaben } = ablegen(new Uint8Array(Buffer.concat(stuecke)), env);
  return new Response(bytes, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", ...packKopf({ customMetadata: angaben?.customMetadata }) } });
}
