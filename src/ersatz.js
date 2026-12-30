// Lesewege, hinter denen eine fertige Kopie steht (kopie.js). Nur ohne Ausweis und nur bei Karten ohne Anmeldepflicht.
//   3D-Gegend (mit ?v=Stand) und Zeitpunkt der Zeitleiste: aendern sich unter ihrer Adresse nicht. Sie kommen aus dem
//     Zwischenspeicher von Cloudflare, der Zeitpunkt sonst aus der Kopie; die Datenbank wird nur beim ersten Mal gefragt.
//   Uebersicht und Liste der Zeitpunkte: aus der Datenbank, die Kopie nur, wenn sie nicht geht.
import { kopieSchluessel } from "./kopie.js";

const KOPF = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };

export async function kopieAntwort(env, karte, pfad, typ = "application/json", kopf = KOPF) {
  const objekt = env.KACHELN && await env.KACHELN.get(kopieSchluessel(karte, pfad));
  return objekt ? new Response(objekt.body, { headers: { ...kopf, "Content-Type": typ } }) : null;
}

export async function mitKopie(request, url, env, ctx, karte) {
  const teile = url.pathname.split("/").slice(2);
  let pfad = null, typ = "application/json", fest = false, zeitpunkt = false;
  if (teile[0] === "saeulen" && teile.length === 1) pfad = "saeulen.json";
  else if (teile[0] === "saeulen" && teile.length === 3 && /^[a-z_]{1,32}$/.test(teile[1]) && /^-?\d{1,6}_-?\d{1,6}$/.test(teile[2])) {
    pfad = `s/${teile[1]}/${teile[2]}`;
    typ = "application/octet-stream";
    fest = /^\?v=\d{1,12}\.\d{1,12}$/.test(url.search);
  } else if (teile[0] === "geschichte" && teile.length === 1) pfad = "geschichte.json";
  else if (teile[0] === "geschichte" && teile.length === 3 && /^[0-9TZ-]{1,32}$/.test(teile[1]) && teile[2] === "index.json") {
    pfad = `zeit/${teile[1]}.json`;
    fest = zeitpunkt = true;
  }
  if (!pfad) return null;

  const lager = fest ? globalThis.caches?.default : null, adresse = url.origin + url.pathname + url.search;
  if (lager) {
    const da = await lager.match(adresse).catch(() => null);
    if (da) return new Response(da.body, { status: 200, headers: da.headers });
  }
  // Eine Stunde: Was die Verwaltung loescht, soll bald weg sein.
  const merken = (antwort) => {
    if (!lager || !ctx) return antwort;
    const kopf = new Headers(antwort.headers);
    kopf.set("Cache-Control", "public, max-age=3600");
    const fertig = new Response(antwort.body, { status: 200, headers: kopf }), ablage = fertig.clone();
    ctx.waitUntil(lager.put(adresse, ablage).catch(() => {}));
    return fertig;
  };
  if (zeitpunkt) {
    const kopie = await kopieAntwort(env, karte, pfad, typ, { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" });
    if (kopie) return merken(kopie);
  }
  let antwort = null, fehler = null;
  try {
    antwort = await env.RAUM.get(env.RAUM.idFromName(karte), { locationHint: "weur" }).fetch(request);
  } catch (e) {
    fehler = e;
  }
  if (antwort && antwort.status < 500) return antwort.status === 200 && fest ? merken(antwort) : antwort;
  const ersatz = await kopieAntwort(env, karte, pfad, typ);
  if (ersatz) return ersatz;
  if (fehler) throw fehler;
  return antwort;
}
