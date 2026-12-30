// Alte Staende (Zeitstrahl und Checkpoints) kleiner in R2 ablegen, ohne ein Byte Inhalt zu aendern.
//
// Eine Kachel ist eine Reihe von Gliedern [Laenge u32][gzip] (einbau.js). Zum Ablegen wird jedes Glied mit gzip-Stufe 0
// (unveraendert) neu eingepackt und die ganze Datei mit Brotli gepackt: rund halb so gross. Ausgeliefert wird sie mit
// "Content-Encoding: br": Der Browser packt selbst aus und bekommt wieder Glieder wie immer. Wer kein Brotli kann, bekommt
// sie vom Worker ausgepackt. Erkennbar an den Angaben in R2 (customMetadata.packung); ohne sie gilt das alte Format.
//
// Nur fuer Dateien, die der Server nie selbst wieder liest, und die nur die Webseite holt (die Mod holt die laufenden Kacheln,
// die bleiben, wie sie sind: Sie kann kein Brotli und muesste ein Mehrfaches laden).
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzipSync } from "node:zlib";

// entpackt: groesser darf eine Datei ausgepackt nicht werden (Grenze der Mod: 8 MB). jeAufruf: so viel wird je Aufwachen des
// Durable Objects hoechstens gepackt (Brotli kostet Rechenzeit, erlaubt sind 30 s). lohnt: sonst bleibt das Original.
export const PACKEN = { entpackt: 6 * 1024 * 1024, jeAufruf: 4 * 1024 * 1024, lohnt: 0.9 };
const BR = { packung: "br" };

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
export function ablegen(bytes, env) {
  const original = { bytes, angaben: undefined, roh: 0 };
  if (env?.PACKEN !== "verlauf") return original;
  try {
    const inhalt = glieder(bytes);
    const stuecke = [];
    for (const glied of inhalt) {
      const offen = gzipSync(glied, { level: 0 }), laenge = Buffer.alloc(4);
      laenge.writeUInt32LE(offen.length);
      stuecke.push(laenge, offen);
    }
    const roh = Buffer.concat(stuecke);
    if (roh.length > PACKEN.entpackt) return original;
    const klein = brotliCompressSync(roh, { params: { [constants.BROTLI_PARAM_QUALITY]: 10, [constants.BROTLI_PARAM_LGWIN]: 22, [constants.BROTLI_PARAM_SIZE_HINT]: roh.length } });
    if (klein.length > bytes.length * PACKEN.lohnt) return { ...original, roh: roh.length };
    // Probe vor dem Ablegen: ausgepackt muss Glied fuer Glied genau das Alte herauskommen.
    if (!gleich(glieder(brotliDecompressSync(klein)), inhalt)) return { ...original, roh: roh.length };
    return { bytes: new Uint8Array(klein), angaben: { customMetadata: BR }, roh: roh.length };
  } catch (fehler) {
    console.error("Packen:", fehler);
    return original;
  }
}

// Kopfzeile fuer die Antwort auf ein Objekt aus R2: merkt, dass es gepackt ist, bis ausliefern() es zum Leser passend macht.
export const packKopf = (objekt) => (objekt.customMetadata?.packung === "br" ? { "X-Packung": "br" } : {});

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
