// Der zweite Teil der naechtlichen Kopie (sicherung.js): die Dateien des Speichers. Laeuft im Worker, nicht im Durable Object,
// so kostet sie dort weder Anfragen noch Rechenzeit. Viele kleine Dateien gehen in einer Antwort, damit die Nacht mit
// wenigen Aufrufen auskommt. Ausweis: derselbe Schluessel SICHERUNG_SCHLUESSEL (weiche.js).
//
//   GET  /<karte>/sicherung/dateien?ab=<c>        -> { objekte: [[Name, Bytes, hochgeladen ms]], weiter: c | null }
//   POST /<karte>/sicherung/dateien { namen }     -> je Datei: u32 LE Laenge des Kopfs, Kopf {"name","bytes"} als JSON,
//                                                    dann die Bytes (bytes -1: inzwischen weg)
import { antwort } from "./verwaltung.js";
import { jsonBis } from "./bytes.js";

export const DATEIEN = 200;      // je Antwort (erlaubt sind 1000 Zugriffe auf den Speicher je Aufruf)
const enc = new TextEncoder();

export async function sicherungDateien(request, env, ctx, url) {
  if (!env.KACHELN) return antwort({ fehler: "kein Speicher" }, 404);
  if (request.method === "GET") {
    const seite = await env.KACHELN.list({ limit: 1000, cursor: url.searchParams.get("ab") || undefined });
    return antwort({ objekte: seite.objects.map((o) => [o.key, o.size, +o.uploaded]), weiter: seite.truncated ? seite.cursor : null });
  }
  if (request.method !== "POST") return antwort({ fehler: "nur GET oder POST" }, 405);
  const daten = await jsonBis(request, 256 * 1024);
  const namen = daten?.namen;
  if (!Array.isArray(namen) || !namen.length || namen.length > DATEIEN || namen.some((n) => typeof n !== "string" || !n || n.length > 1024)) {
    return antwort({ fehler: "ungueltig" }, 400);
  }
  // Die Dateien reicht die Laufzeit selbst durch (pipeTo): Stueck fuer Stueck in JavaScript zu kopieren kostet mehr Rechenzeit,
  // als ein Aufruf hat, und die Antwort risse ab.
  const { readable, writable } = typeof IdentityTransformStream === "function" ? new IdentityTransformStream() : new TransformStream();
  const schreiben = (async () => {
    try {
      for (const name of namen) {
        const objekt = await env.KACHELN.get(name);
        const kopf = enc.encode(JSON.stringify({ name, bytes: objekt ? objekt.size : -1 }));
        const vorn = new Uint8Array(4 + kopf.length);
        new DataView(vorn.buffer).setUint32(0, kopf.length, true);
        vorn.set(kopf, 4);
        const w = writable.getWriter();
        await w.write(vorn);
        w.releaseLock();
        if (objekt) await objekt.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (fehler) {
      console.error("Sicherung:", fehler);
      await writable.abort(fehler).catch(() => {});   // die Gegenseite sieht eine abgebrochene Antwort und bestaetigt nichts
    }
  })();
  ctx?.waitUntil(schreiben.catch(() => {}));
  return new Response(readable, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
}
