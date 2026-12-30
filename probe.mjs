// Probe fuer den Kartenserver, ohne Minecraft. Braucht Node 22+ und die Zeile einer Karte der Art "offen" (Testkarte):
//   node probe.mjs pruefen "https://<host>/probe/#<schluessel>"             alle Annahmen und Abweisungen, leert danach
//   node probe.mjs senden  "https://<host>/probe/#<schluessel>" x z nummer  ein 16x16-Feld ab Block x z mit Atlas-Textur <nummer>
//   node probe.mjs einbau  "https://<host>/probe/#<schluessel>"             dauerhaftes Einbauen in R2, leert danach
//   node probe.mjs leeren  "https://<host>/probe/#<schluessel>"             Testkarte wieder leer
//   node probe.mjs mehrere "https://<host>/probe/#<schluessel>"             drei Spieler gleichzeitig, doppelt Gemeldetes, Protokollfassung; leert danach
//   node probe.mjs abgleich "https://<host>/probe/#<schluessel>"            Pruefzahlen je Chunk: wann geschickt werden muss und wann nicht; leert danach
//   node probe.mjs verwalten "https://<host>/probe/#<schluessel>"           sperren, zuruecknehmen, ausblenden, neuer Schluessel; leert danach.
//     Den Betreiber-Schluessel nimmt es aus BETREIBER oder aus der Zeile mit "verwalten" in ~/.insel-kartenserver.txt
//   node probe.mjs karten   "https://<host>/probe/#<schluessel>"             Karte ueber die Registry anlegen, /welten, /info, /karten
//     Braucht BETREIBER=<SCHLUESSEL_BETREIBER> und MITGLIED=<SCHLUESSEL_MEMBERS> (Steht nur in .dev.vars, hier als Umgebungsvariable).
//     Legt die Karte "Probe Event" an (bleibt bestehen, es gibt kein Loeschen) und benennt sie beim naechsten Lauf um.
//   node probe.mjs welten  "https://<host>/probe/#<schluessel>"             nur erlaubte Welten und Gebiete kommen auf die Karte; leert danach
//   node probe.mjs grenzen "http://127.0.0.1:8787/probe/#<schluessel>"      Grenzen gegen Missbrauch und grosse Mengen; leert danach
//   node probe.mjs stoerung "http://127.0.0.1:8787/probe/#<schluessel>"     Grundkarte faellt aus, Speicher wird voll; nur am eigenen PC
//     (braucht BETREIBER=..., in .dev.vars EINBAU mit "basis":"http://127.0.0.1:18797/daten" und R2_TEST={"bytes":250000}); leert danach
import { gzipSync, gunzipSync, deflateSync, crc32 } from "node:zlib";
import { createPrivateKey, generateKeyPairSync, randomBytes, sign as rsaSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:http";

//   BETREIBER=... node probe.mjs orte "https://<host>/probe/#<schluessel>"    Positionen der Spieler und Alter je Chunk
const [was, zeile, ...rest] = process.argv.slice(2);
if (!was || !zeile) {
  console.log('node probe.mjs pruefen|senden|leeren "https://<host>/probe/#<schluessel>"');
  process.exit(2);
}
const url = new URL(zeile), schluessel = url.hash.slice(1);
url.hash = "";
const basis = url.href.replace(/^http/, "ws");
const UUID = "0".repeat(31) + "1";
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

function verbinde(pfad, wurzel = basis) {
  return new Promise((fertig, fehler) => {
    const ws = new WebSocket(wurzel + pfad);
    ws.binaryType = "arraybuffer";
    const post = [], warten = [];
    const rein = (m) => (warten.length ? warten.shift()(m) : post.push(m));
    ws.onmessage = (e) => rein(typeof e.data === "string" ? { ...JSON.parse(e.data), zeit: performance.now() } : { teil: new Uint8Array(e.data), zeit: performance.now() });
    ws.onclose = (e) => rein({ zu: e.code, grund: e.reason });
    ws.onerror = () => fehler(new Error("keine Verbindung zu " + basis + pfad));
    ws.onopen = () => fertig({
      ws,
      sag: (x) => ws.send(x instanceof Uint8Array ? x : JSON.stringify(x)),
      lies: (ms = 8000) => (post.length ? Promise.resolve(post.shift()) : new Promise((r) => {
        const da = (m) => { clearTimeout(uhr); r(m); };
        const uhr = setTimeout(() => { warten.splice(warten.indexOf(da), 1); r({ nichts: true }); }, ms);
        warten.push(da);
      })),
    });
  });
}

// Baut lokal denselben Mojang-/Spielernachweis wie die Mod. Der oeffentliche Teil des falschen Mojang-Schluessels
// steht nur in .dev.vars (MOJANG_TEST), der private Teil in MOJANG_TEST_PRIVAT und geht niemals in ein Repo.
function testAusweis(uuid, name, karte, zufall) {
  const privat = process.env.MOJANG_TEST_PRIVAT;
  if (!privat) return {};
  const spieler = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const mojang = createPrivateKey({ key: Buffer.from(privat, "base64"), format: "der", type: "pkcs8" });
  const key = spieler.publicKey.export({ type: "spki", format: "der" });
  const ablauf = Date.now() + 3600000;
  const signiert = Buffer.alloc(24 + key.length);
  Buffer.from(uuid, "hex").copy(signiert, 0);
  signiert.writeBigInt64BE(BigInt(ablauf), 16);
  key.copy(signiert, 24);
  const text = `gemeinschaftskarte:v1:${url.host}:${karte}:${zufall}:${name}`;
  return {
    ablauf,
    key: key.toString("base64"),
    mojang: rsaSign("sha1", signiert, mojang).toString("base64"),
    unterschrift: rsaSign("sha256", Buffer.from(text, "utf8"), spieler.privateKey).toString("base64"),
  };
}

const karteInZeile = () => url.pathname.replace(/^\/+|\/+$/g, "");

async function sender(key = schluessel, uuid = UUID, name = "Probe", welt = null) {
  const s = await verbinde("senden");
  s.sag({ schluessel: key, p: 3 });
  const a = await s.lies();
  if (!a.zufall) return Object.assign(s, { abgelehnt: a });
  const anmeldung = { uuid, name, ...testAusweis(uuid, name, karteInZeile(), a.zufall) };
  if (welt) anmeldung.welt = welt;
  s.sag(anmeldung);
  const b = await s.lies();
  if (!b.ok) return Object.assign(s, { abgelehnt: b });
  return s;
}

async function zuseher(ab = "") {
  const z = await verbinde("zusehen" + (ab ? "?ab=" + ab : ""));
  const gruss = await z.lies(), bestand = [];
  for (;;) {
    const m = await z.lies();
    if (m.teil) bestand.push(m.teil);
    else if (m.stand !== undefined) return Object.assign(z, { e: gruss.e, r: gruss.r || 0, b: gruss.b, k: gruss.k, bestand, stand: m.stand });
    else throw new Error("unerwartet beim Bestand: " + JSON.stringify(m));
  }
}

function teil(x0, z0, kante, nummer, tex = [], dim = "overworld") {
  const k = kante * kante;
  const kopf = Buffer.from(JSON.stringify({ tex, n: { [dim]: k } }));
  const b = Buffer.alloc(32 * k);
  for (let j = 0; j < k; j++) {
    b.writeInt32LE(x0 + (j % kante), 4 * j);
    b.writeInt32LE(z0 + Math.floor(j / kante), 4 * (k + j));
    b.writeUInt16LE(nummer, 8 * k + 2 * (2 * k + j));
    b.writeInt16LE(200, 14 * k + 2 * (2 * k + j));
    b.writeUInt32LE(0xffffff, 20 * k + 4 * (2 * k + j));
  }
  const vorn = Buffer.alloc(8);
  vorn.write("S26L");
  vorn.writeUInt32LE(kopf.length, 4);
  return new Uint8Array(gzipSync(Buffer.concat([vorn, kopf, b])));
}

// Eine eingebaute Kachel holen und lesen: Glieder mit ihren Spalten.
async function kachel(dim, name, e, v, nurR2 = false) {
  // Eine schon einmal geholte Adresse lebt noch bis zu einer Stunde im Zwischenspeicher (einbau.js), aber je Rechnername: Unter dem
  // anderen Namen desselben PCs antwortet immer R2.
  const wo = nurR2 ? url.href.replace("//127.0.0.1:", "//localhost:") : url.href;
  const antwort = await fetch(`${wo}kachel/${dim}/${name}/${e}-${v}`);
  if (!antwort.ok) return { status: antwort.status };
  const b = Buffer.from(await antwort.arrayBuffer()), glieder = [], spalten = new Map();
  for (let o = 0; o < b.length; o += 4 + b.readUInt32LE(o)) {
    const roh = gunzipSync(b.subarray(o + 4, o + 4 + b.readUInt32LE(o)));
    if (roh.toString("latin1", 0, 4) !== "S26E") throw new Error("kein Glied");
    const kopf = JSON.parse(roh.subarray(8, 8 + roh.readUInt32LE(4))), k = kopf.k, q = 8 + roh.readUInt32LE(4);
    for (let j = 0; j < k; j++) {
      spalten.set(roh.readUInt16LE(q + 2 * j), { grund: roh.readUInt32LE(q + 2 * k + 4 * j), nummer: roh.readUInt16LE(q + 6 * k + 2 * (2 * k + j)), hoehe: roh.readInt16LE(q + 12 * k + 2 * (2 * k + j)) });
    }
    glieder.push({ kopf, roh: roh.toString("latin1") });
  }
  return { status: 200, glieder, spalten, cors: antwort.headers.get("access-control-allow-origin"), bytes: b.length };
}

function png() {
  const stueck = (art, daten) => {
    const aus = Buffer.alloc(12 + daten.length);
    aus.writeUInt32BE(daten.length);
    aus.write(art, 4);
    daten.copy(aus, 8);
    aus.writeUInt32BE(crc32(aus.subarray(4, 8 + daten.length)), 8 + daten.length);
    return aus;
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), stueck("IHDR", ihdr), stueck("IDAT", deflateSync(Buffer.from([0, 255, 0, 255]))), stueck("IEND", Buffer.alloc(0))]).toString("base64");
}

const kopfVon = (rahmen) => {
  const roh = gunzipSync(rahmen.subarray(4));
  return JSON.parse(roh.subarray(8, 8 + roh.readUInt32LE(4)));
};
const nummerVon = (rahmen) => new DataView(rahmen.buffer, rahmen.byteOffset).getUint32(0, true);

let fehler = 0;
const pruefe = (gut, text) => {
  console.log((gut ? "  ok     " : "  FEHLER ") + text);
  if (!gut) fehler++;
};
async function leeren(key = schluessel) {
  const s = await sender(key);
  if (s.abgelehnt) throw new Error("Anmeldung abgelehnt: " + JSON.stringify(s.abgelehnt));
  s.sag({ leeren: true });
  const a = await s.lies();
  s.ws.close();
  return a.geleert === true;
}

// Die Spalten eines Teils vom Server: "x z" -> Texturnummer der untersten Ebene.
function spaltenVon(rahmen) {
  const roh = gunzipSync(rahmen.subarray(4)), aus = new Map();
  let o = 8 + roh.readUInt32LE(4);
  for (const k of Object.values(kopfVon(rahmen).n)) {
    for (let j = 0; j < k; j++) aus.set(roh.readInt32LE(o + 4 * j) + " " + roh.readInt32LE(o + 4 * (k + j)), roh.readUInt16LE(o + 8 * k + 2 * (2 * k + j)));
    o += 32 * k;
  }
  return aus;
}

async function verwaltenPruefen() {
  let betreiber = process.env.BETREIBER;
  if (!betreiber) betreiber = /verwalten[^#\n]*#(\S+)/.exec(readFileSync(homedir() + "/.insel-kartenserver.txt", "utf8"))?.[1];
  if (!betreiber) throw new Error("Kein Betreiber-Schluessel gefunden");
  const verw = async (befehl, key = betreiber) => {
    const a = await fetch(url.href + "verwalten", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(befehl) });
    return { status: a.status, ...(await a.json()) };
  };
  const fertig = async (a) => {
    for (let i = 0; a.offen && i < 30; i++) { await warte(500); a = await verw({ was: "weiter" }); }
    return a;
  };
  // Liest beim Zuseher, bis der Bestand mit einem neuen r ganz da ist.
  const vonVorn = async (z) => {
    let gruss = null, teile = [];
    for (;;) {
      const m = await z.lies();
      if (m.nichts || m.zu) throw new Error("kein neuer Bestand: " + JSON.stringify(m));
      if (m.teil) { if (gruss) teile.push(m.teil); }
      else if (m.stand !== undefined) { if (gruss) return { ...gruss, bestand: teile }; }
      else if (m.r !== z.r) { gruss = m; teile = []; z.r = m.r; }
    }
  };
  const schauen = async () => {
    const z = await verbinde("zusehen"), gruss = await z.lies(), bestand = [];
    for (;;) {
      const m = await z.lies();
      if (m.teil) bestand.push(m.teil);
      else if (m.stand !== undefined) return Object.assign(z, { e: gruss.e, r: gruss.r, b: gruss.b, k: gruss.k, bestand });
    }
  };
  const A = "a".repeat(32), B = "b".repeat(32);
  let s;
  const sende = async (wer, x, z, kante, nummer) => {
    wer.sag(teil(x, z, kante, nummer));
    const a = await wer.lies();
    if (!a.nr) throw new Error("Teil nicht angenommen: " + JSON.stringify(a));
    await warte(1100);
  };
  const bau = async (wer) => {
    wer.sag({ einbauen: true });
    return wer.lies(60000);
  };

  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const offen = await schauen();

  console.log("Zugang");
  pruefe((await verw({ was: "stand" }, "")).status === 401, "ohne Schluessel: nichts (401)");
  pruefe((await verw({ was: "stand" }, "x".repeat(43))).status === 401, "falscher Schluessel: nichts (401)");
  pruefe((await verw({ was: "stand" }, schluessel)).status === 401, "Verbindungsschluessel der Spieler: nichts (401)");
  let st = await verw({ was: "stand" });
  pruefe(st.status === 200 && st.verlauf.length === 0 && st.gebiete.length === 0, "Betreiber-Schluessel: leere Uebersicht");

  console.log("Wer hat was gesendet");
  let a = await sender(schluessel, A, "Anna"), b = await sender(schluessel, B, "Bert");
  await sende(a, 0, 0, 16, 1);
  await sende(b, 512, 768, 16, 2);
  st = await verw({ was: "stand" });
  pruefe(st.spieler.map((p) => p.name).sort().join() === "Anna,Bert" && st.spieler.every((p) => p.online), "beide Namen, beide gerade verbunden");
  pruefe(st.verlauf.length === 2 && st.verlauf[0].name === "Bert" && st.verlauf[0].x === 512 && st.verlauf[0].z === 768 && st.verlauf[0].bloecke === 256, "letzte Aenderungen mit Name, Ort und Zahl der Bloecke");

  console.log("Sperren");
  st = await verw({ was: "sperren", uuid: B });
  let zu = await b.lies();
  pruefe(zu.zu === 4002 && /gesperrt/.test(zu.grund), "offene Verbindung von Bert ist sofort zu (4002)");
  pruefe(st.spieler.find((p) => p.uuid === B)?.gesperrt === true, "Bert steht als gesperrt da");
  b = await sender(schluessel, B, "Bert");
  pruefe(b.abgelehnt?.zu === 4002, "Bert kommt auch nicht neu herein");
  b = await sender(schluessel, B, "AndererName");
  pruefe(b.abgelehnt?.zu === 4002, "auch nicht unter anderem Namen");
  a.sag(teil(0, 0, 4, 1));
  pruefe((await a.lies()).nr > 0, "Anna sendet weiter");
  await warte(1100);
  st = await verw({ was: "entsperren", uuid: B });
  pruefe(st.spieler.find((p) => p.uuid === B)?.gesperrt === false, "Bert ist entsperrt");
  b = await sender(schluessel, B, "Bert");
  pruefe(!b.abgelehnt, "Bert kommt wieder herein");

  console.log("Zuruecknehmen: Eingebautes und noch nicht Eingebautes");
  pruefe((await bau(a)).eingebaut > 0, "eingebaut: Anna in Kachel 0_0, Bert in 2_3");
  await sende(b, 0, 0, 4, 3);
  pruefe((await bau(a)).eingebaut > 0, "eingebaut: Bert hat 16 von Annas Bloecken uebermalt");
  await sende(b, 1024, 0, 4, 2);
  await sende(a, 1280, 0, 4, 1);
  let neu = await schauen();
  const alt = neu.k.overworld;
  pruefe((await kachel("overworld", "0_0", neu.e, alt["0_0"])).spalten?.get(0)?.nummer === 3, "vorher liegt Berts Block oben");
  pruefe((await kachel("overworld", "2_3", neu.e, alt["2_3"])).status === 200 && neu.bestand.length === 2, "vorher: Berts Kachel ist da, zwei Teile warten");
  neu.ws.close();
  offen.r = st.r ?? offen.r;
  st = await fertig(await verw({ was: "zuruecknehmen", uuid: B }));
  pruefe(st.status === 200 && st.offen === 0, "Zuruecknehmen ist durch");
  let live = await vonVorn(offen);
  pruefe(live.r > 0, "offene Karte wird angewiesen, von vorn zu laden");
  neu = await schauen();
  pruefe(!neu.k.overworld["2_3"], "Berts Kachel wird nicht mehr genannt");
  pruefe((await kachel("overworld", "2_3", neu.e, alt["2_3"], true)).status === 404, "und ist auch ueber die alte Adresse weg");
  let k = await kachel("overworld", "0_0", neu.e, neu.k.overworld["0_0"]);
  pruefe(k.spalten?.size === 256 && [...k.spalten.values()].every((c) => c.nummer === 1), "wo Bert Anna uebermalt hatte, ist wieder Annas Stand (256 Bloecke)");
  pruefe((await kachel("overworld", "0_0", neu.e, alt["0_0"], true)).status === 404, "der Stand mit Bert darin ist weg");
  let alle = new Map(neu.bestand.flatMap((t) => [...spaltenVon(t)]));
  pruefe(neu.bestand.length === 1 && alle.has("1280 0") && !alle.has("1024 0"), "wer neu laedt: Annas wartendes Teil ja, Berts nein");
  pruefe(!st.verlauf.some((v) => v.uuid === B), "Bert steht nicht mehr unter den letzten Aenderungen");
  neu.ws.close();

  console.log("Ausblenden");
  pruefe((await bau(a)).eingebaut > 0, "alles eingebaut");
  await sende(a, 2048, 0, 4, 1);
  neu = await schauen();
  const vor = neu.k.overworld;
  pruefe(vor["0_0"] > 0 && vor["5_0"] > 0 && neu.bestand.length === 1, "vorher: Kacheln 0_0 und 5_0 da, ein Teil wartet");
  neu.ws.close();
  st = await fertig(await verw({ was: "ausblenden", dim: "overworld", x1: 7, z1: 15, x2: 0, z2: 0, name: "Basis West" }));
  pruefe(st.status === 200 && st.offen === 0 && st.gebiete.length === 1 && st.gebiete[0].x1 === 0 && st.gebiete[0].z2 === 15, "Gebiet X 0 bis 7, Z 0 bis 15 ist ausgeblendet");
  st = await fertig(await verw({ was: "ausblenden", dim: "overworld", x1: 1280, z1: 0, x2: 1283, z2: 3, name: "ganze Kachel" }));
  st = await fertig(await verw({ was: "ausblenden", dim: "overworld", x1: 2048, z1: 0, x2: 2049, z2: 3, name: "im wartenden Teil" }));
  pruefe(st.offen === 0 && st.gebiete.length === 3, "noch zwei Gebiete: eines deckt eine Kachel ganz, eines liegt im wartenden Teil");
  neu = await schauen();
  k = await kachel("overworld", "0_0", neu.e, neu.k.overworld["0_0"]);
  pruefe(k.spalten?.size === 128 && [...k.spalten.keys()].every((i) => (i & 255) >= 8), "aus Eingebautem: die 128 Bloecke im Gebiet fehlen, die 128 daneben sind da");
  pruefe((await kachel("overworld", "0_0", neu.e, vor["0_0"], true)).status === 404, "die alte Adresse mit der Basis darin ist tot");
  pruefe(!neu.k.overworld["5_0"] && (await kachel("overworld", "5_0", neu.e, vor["5_0"], true)).status === 404, "Kachel, die nur aus Geheimem bestand, ist weg");
  alle = new Map(neu.bestand.flatMap((t) => [...spaltenVon(t)]));
  pruefe(alle.size === 8 && !alle.has("2048 0") && !alle.has("2049 3") && alle.has("2050 0"), "beim Neuladen: das wartende Teil kommt ohne die 8 geheimen Spalten");

  const horcht = await schauen();
  await sende(a, 2, 2, 4, 3);
  let m = await horcht.lies(2500);
  pruefe(m.nichts, "live: ein Teil ganz im Gebiet kommt bei Zusehenden gar nicht an");
  await sende(a, 6, 2, 4, 3);
  m = await horcht.lies();
  alle = m.teil ? spaltenVon(m.teil) : new Map();
  pruefe(alle.size === 8 && alle.has("8 2") && !alle.has("7 2"), "live: ein Teil ueber die Grenze kommt nur mit dem Stueck ausserhalb an");
  await warte(2600);
  let spaet = await schauen();
  alle = new Map(spaet.bestand.flatMap((t) => [...spaltenVon(t)]));
  pruefe(![...alle.keys()].some((p) => { const [x, z] = p.split(" ").map(Number); return x >= 0 && x <= 7 && z >= 0 && z <= 15; }), "beim Neuladen ist auch davon nichts aus dem Gebiet dabei");
  spaet.ws.close();
  pruefe((await bau(a)).eingebaut > 0, "noch einmal eingebaut");
  spaet = await schauen();
  k = await kachel("overworld", "0_0", spaet.e, spaet.k.overworld["0_0"]);
  pruefe(k.status === 200 && ![...k.spalten.keys()].some((i) => (i & 255) < 8 && i >> 8 < 16), "auch nach dem naechsten Einbau steht nichts aus dem Gebiet in der Kachel");
  spaet.ws.close();

  const gid = st.gebiete.find((g) => g.name === "Basis West").id;
  st = await verw({ was: "einblenden", id: gid });
  pruefe(st.gebiete.length === 2, "Gebiet wieder zeigen");
  await sende(a, 2, 2, 4, 3);
  do m = await horcht.lies(); while (!m.teil && !m.nichts && !m.zu);
  pruefe(m.teil && spaltenVon(m.teil).size === 16, "danach kommt von dort wieder alles live an");
  horcht.ws.close();

  console.log("Neuer Verbindungsschluessel");
  const antwortNeu = await verw({ was: "schluessel" });
  const neuerKey = antwortNeu.zeile ? new URL(antwortNeu.zeile).hash.slice(1) : "";
  pruefe(neuerKey.length >= 40 && new URL(antwortNeu.zeile).pathname === url.pathname, "neue Zeile kommt zurueck");
  zu = await a.lies();
  while (zu.nr) zu = await a.lies();
  pruefe(zu.zu === 4001, "offene Verbindung mit dem alten Schluessel ist zu (4001)");
  pruefe((await sender()).abgelehnt?.zu === 4001, "der alte Schluessel gilt nicht mehr");
  s = await sender(neuerKey);
  pruefe(!s.abgelehnt, "der neue Schluessel gilt");
  s.ws.close();

  console.log("Aufraeumen");
  pruefe(await leeren(neuerKey), "Testkarte wieder leeren (setzt auch den Schluessel zurueck)");
  s = await sender();
  pruefe(!s.abgelehnt, "es gilt wieder der Schluessel aus der Textdatei");
  st = await verw({ was: "stand" });
  pruefe(st.verlauf.length === 0 && st.spieler.length === 0 && st.gebiete.length === 0 && st.offen === 0, "keine Namen, Gebiete oder Sperren uebrig");
  for (const v of [offen, neu, s, b]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
}

async function mehrerePruefen() {
  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const z = await zuseher();
  const leute = await Promise.all(["Anna", "Bert", "Cleo"].map((name, i) => sender(schluessel, String(i + 1).repeat(32), name)));
  pruefe(leute.every((s) => !s.abgelehnt), "drei Spieler gleichzeitig angemeldet");
  const [a, b, c] = leute;
  const gesehen = new Map();
  let teile = 0;
  const horchen = async (ms = 2500) => {
    teile = 0;
    for (;;) {
      const m = await z.lies(ms);
      if (m.nichts) return;
      if (!m.teil) continue;
      teile++;
      for (const [p, nummer] of spaltenVon(m.teil)) gesehen.set(p, nummer);
    }
  };
  const alle = async (was) => {
    const antworten = await Promise.all(leute.map((s, i) => (s.sag(was(i)), s.lies())));
    return antworten.every((m) => m.nr > 0);
  };

  console.log("Drei bauen an drei Orten");
  pruefe(await alle((i) => teil(1000 * i, 0, 16, i + 1)), "alle drei Teile angenommen");
  await horchen();
  pruefe(teile === 3 && gesehen.size === 768, `Zuseher hat alle drei Felder (${teile} Teile, ${gesehen.size} Bloecke)`);

  console.log("Drei stehen beieinander und sehen dasselbe");
  gesehen.clear();
  pruefe(await alle(() => teil(64, 64, 16, 2)), "alle drei bekommen eine Quittung");
  await horchen();
  pruefe(teile === 1 && gesehen.size === 256, `bei den Zusehenden kommt es einmal an (${teile} Teil, ${gesehen.size} Bloecke)`);

  console.log("Ueberlappend");
  await warte(1200);
  gesehen.clear();
  a.sag(teil(128, 0, 16, 1));
  pruefe((await a.lies()).nr > 0, "Anna: 256 Bloecke");
  b.sag(teil(136, 0, 16, 1));
  pruefe((await b.lies()).nr > 0, "Bert: 256 Bloecke, die Haelfte davon dieselben");
  const stuecke = [];
  for (let m; !(m = await z.lies(2500)).nichts; ) if (m.teil) stuecke.push(spaltenVon(m.teil));
  pruefe(stuecke.length === 2 && stuecke[0].size === 256 && stuecke[1].size === 128, `von Bert kommt nur die neue Haelfte (${stuecke.map((t) => t.size).join(" + ")})`);
  pruefe(stuecke[1] && [...stuecke[1]].every(([p, nummer]) => Number(p.split(" ")[0]) >= 144 && nummer === 1), "und zwar die richtige, mit den richtigen Bloecken");

  console.log("Aendert es sich, zaehlt es wieder");
  await warte(1200);
  for (const [wer, nummer, text] of [[c, 3, "Cleo ersetzt den Block"], [a, 2, "Anna setzt ihn zurueck"], [b, 3, "Bert ersetzt ihn noch einmal"]]) {
    wer.sag(teil(64, 64, 1, nummer));
    pruefe((await wer.lies()).nr > 0, text);
    gesehen.clear();
    await horchen(1500);
    pruefe(teile === 1 && gesehen.get("64 64") === nummer, `  kommt live an (Textur ${nummer})`);
  }

  console.log("Einbauen mit allen dreien");
  a.sag({ einbauen: true });
  const bau = await a.lies(60000);
  pruefe(bau.eingebaut > 0, "eingebaut " + JSON.stringify(bau));
  const spaet = await zuseher();
  let k = await kachel("overworld", "0_0", spaet.e, spaet.k.overworld?.["0_0"]);
  pruefe(k.status === 200 && k.spalten.get(64 * 256 + 64)?.nummer === 3, "in der Kachel steht der letzte Stand");
  pruefe(k.spalten?.get(64 * 256 + 79)?.nummer === 2 && k.spalten?.get(151)?.nummer === 1, "und was die anderen gebaut haben");

  console.log("Protokollfassung");
  // Mod 0.5.x und 0.6.0 sprechen Fassung 2 und schickten Bilder mit: Sie werden abgewiesen, ebenso Fassung 1.
  for (const [p, grund] of [[99, "server"], [0, "mod"], [1, "mod"], [2, "mod"]]) {
    const s = await verbinde("senden");
    s.sag({ schluessel, p });
    const m = await s.lies();
    pruefe(m.zu === 4005 && m.grund === "Protokoll: " + grund, grund === "mod" ? `Mod mit Fassung ${p} (zu alt, schickt Bilder) wird abgewiesen (4005)` : "zu alter Server wird so genannt (4005)");
  }
  const s = await verbinde("senden");
  s.sag({ schluessel, p: 3 });
  pruefe((await s.lies()).zufall, "Fassung 3 kommt herein");
  s.sag({ uuid: UUID, name: "Probe" });
  const ok = await s.lies();
  pruefe(ok.ok && /^https:\/\/.+(mod-version|fassung)\.json$/.test(ok.mod || ""), "die Mod erfaehrt, wo die neueste Version steht");

  console.log("Aufraeumen");
  pruefe(await leeren(), "Testkarte wieder leeren");
  const leer = await zuseher();
  pruefe(leer.bestand.length === 0 && Object.keys(leer.k).length === 0, "danach ist nichts mehr da");
  for (const v of [z, spaet, leer, s, ...leute]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
}

async function abgleichPruefen() {
  const A = "1".repeat(16), B = "2".repeat(16), C = "3".repeat(16);
  const frag = async (s, c, d = "overworld") => {
    s.sag({ pruefen: { d, c } });
    return (await s.lies()).abgleich;
  };
  const fertig = async (s, c) => {
    s.sag({ fertig: { d: "overworld", c } });
    await warte(400);
  };
  const ist = (a, fehlt, warten = 0) => a?.fehlt?.length === fehlt && a?.warte?.length === warten;

  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const [a, b] = await Promise.all([sender(schluessel, "a".repeat(32), "Anna"), sender(schluessel, "b".repeat(32), "Bert")]);
  pruefe(!a.abgelehnt && !b.abgelehnt, "zwei Spieler angemeldet");

  console.log("Erster Besuch");
  pruefe(ist(await frag(a, [[5, -7, A, ""], [6, -7, A, ""]]), 2), "unbekannte Chunks: bitte schicken");
  pruefe(ist(await frag(b, [[5, -7, A, ""]]), 0, 1), "ein zweiter Spieler daneben: warten, Anna schickt schon");
  await fertig(a, [[5, -7, A], [6, -7, A]]);
  pruefe(ist(await frag(b, [[5, -7, A, ""], [6, -7, A, ""]]), 0), "danach passt es fuer alle, nichts zu schicken");

  console.log("Aenderungen, waehrend jemand mit Mod da ist");
  await warte(1500);
  pruefe(ist(await frag(a, [[5, -7, B, A]]), 0), "Anna baut (kam live an): nur die Zahl wechselt, kein zweites Hochladen");
  pruefe(ist(await frag(b, [[5, -7, B, A]]), 0), "Bert hat dasselbe gesehen: passt");

  console.log("Aenderungen, waehrend niemand mit Mod da war");
  pruefe(ist(await frag(b, [[6, -7, C, ""], [5, -7, B, ""]]), 1), "nur der eine veraenderte Chunk wird verlangt");
  pruefe(ist(await frag(b, [[5, -7, B, ""]], "nether"), 1), "der Nether zaehlt fuer sich");

  console.log("Gespeichert");
  await fertig(b, [[6, -7, C]]);
  console.log("  ... 20 s Ruhe (Server darf schlafen)");
  await warte(20000);
  pruefe(ist(await frag(a, [[6, -7, C, ""], [5, -7, B, ""]]), 0), "nach der Ruhe ist alles noch bekannt");

  console.log("Abweisen");
  const c = await sender(schluessel, "c".repeat(32), "Cleo");
  c.sag({ pruefen: { d: "overworld", c: [[1, 1, "keine zahl", ""]] } });
  pruefe((await c.lies()).zu === 4000, "Unsinn: Verbindung zu (4000)");
  for (let i = 0; i < 25; i++) b.sag({ pruefen: { d: "overworld", c: [[6, -7, C, ""]] } });
  let spaeter = 0;
  for (let i = 0; i < 25; i++) if ((await b.lies()).abgleich?.spaeter) spaeter++;
  pruefe(spaeter >= 10, `25 Fragen auf einmal: ${spaeter} auf spaeter vertroestet`);

  console.log("Aufraeumen");
  pruefe(await leeren(), "Testkarte wieder leeren");
  await warte(1500);
  pruefe(ist(await frag(a, [[5, -7, B, ""]]), 1), "nach dem Leeren ist nichts mehr bekannt");
  pruefe(await leeren(), "und wieder leer");
  for (const v of [a, b, c]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
}

async function weltenPruefen() {
  const betreiber = process.env.BETREIBER;
  if (!betreiber) throw new Error("BETREIBER fehlt");
  const verw = async (befehl) => {
    const a = await fetch(url.href + "verwalten", { method: "POST", headers: { Authorization: "Bearer " + betreiber, "Content-Type": "application/json" }, body: JSON.stringify(befehl) });
    return { status: a.status, ...(await a.json()) };
  };
  const holen = async (key) => {
    const a = await fetch(url.href + "welten", { headers: { Authorization: "Bearer " + key } });
    return { status: a.status, ...(a.ok ? await a.json() : {}) };
  };
  const rein = async (welt, p = 3, uuid = UUID, name = "Probe") => {
    const s = await verbinde("senden");
    s.sag({ schluessel, p });
    const a = await s.lies();
    if (!a.zufall) return Object.assign(s, { abgelehnt: a });
    s.sag({ uuid, name, welt });
    const b = await s.lies();
    return b.ok ? s : Object.assign(s, { abgelehnt: b });
  };
  const insel = { adresse: "mc.example.net", kennung: "63|-64|384|0,0" }, event = { adresse: "event.example.org:25570", kennung: "63|-64|384|100,100" };
  const welten = [
    { name: "Insel", kennung: insel.kennung, adressen: ["example.net"], gebiete: [{ name: "Ozean", dim: "overworld", x1: 1000, z1: 1000, x2: 1999, z2: 1999 }, { name: "Nether", dim: "nether", x1: 100, z1: 100, x2: 199, z2: 199 }] },
    { name: "Event", praefix: "event", kennung: event.kennung, adressen: ["event.example.org"], gebiete: [{ name: "Bau", dim: "overworld", x1: 0, z1: 0, x2: 511, z2: 511 }] },
  ];
  await verw({ was: "welten_setzen", welten: null });
  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  pruefe((await holen(schluessel)).welten === null, "ohne Eintrag: die Karte nimmt alles an");
  let st = await verw({ was: "welten_setzen", welten });
  pruefe(st.status === 200 && st.welten?.length === 2 && st.welten[0].id !== st.welten[1].id, "Betreiber traegt zwei Welten ein");
  pruefe((await verw({ was: "welten_setzen", welten: [{ name: "kaputt" }] })).status === 400, "Unsinn wird nicht gespeichert");
  pruefe((await holen("x".repeat(43))).status === 401, "die Gebiete gibt es nur mit Schluessel");
  const w = await holen(schluessel);
  pruefe(w.status === 200 && w.welten.length === 2 && w.welten[0].gebiete.length === 3 && w.welten[1].name === "Event", "die Mod bekommt Welten und Gebiete (samt abgeleitetem Nether)");

  console.log("Wer darf herein");
  let s = await rein(insel, 1);
  pruefe(s.abgelehnt?.zu === 4005 && s.abgelehnt.grund === "Protokoll: mod", "alte Mod ohne Welt: zu alt (4005)");
  s = await rein(insel, 2);
  pruefe(s.abgelehnt?.zu === 4005 && s.abgelehnt.grund === "Protokoll: mod", "Mod 0.5.x/0.6.0 (Fassung 2, schickte Bilder) mit richtiger Welt: zu alt (4005)");
  s = await rein(undefined);
  pruefe(s.abgelehnt?.zu === 4006, "ohne Angabe einer Welt: nicht (4006)");
  s = await rein({ ...insel, kennung: "63|-64|384|8,8" });
  pruefe(s.abgelehnt?.zu === 4006, "richtiger Server, falsche Welt (Lobby): nicht (4006)");
  s = await rein({ ...insel, adresse: "andererserver.de" });
  pruefe(s.abgelehnt?.zu === 4006, "falscher Server: nicht (4006)");
  s = await rein({ ...insel, adresse: "boeseexample.net" });
  pruefe(s.abgelehnt?.zu === 4006, "Adresse, die nur aehnlich endet: nicht (4006)");
  s = await rein(insel);
  pruefe(!s.abgelehnt, "richtiger Server (Unteradresse), richtige Welt: ja");

  console.log("Was kommt auf die Karte");
  const z = await zuseher();
  s.sag(teil(1100, 1100, 16, 1));
  pruefe((await s.lies()).nr > 0, "im Gebiet: angenommen");
  let m = await z.lies();
  pruefe(m.teil && spaltenVon(m.teil).size === 256 && kopfVon(m.teil).n.overworld === 256, "  und live bei den Zusehenden");
  await warte(1100);
  s.sag(teil(5000, 5000, 16, 1));
  pruefe((await s.lies()).nr > 0, "ausserhalb: Quittung");
  pruefe((await z.lies(2500)).nichts, "  aber nichts kommt bei den Zusehenden an");
  s.sag(teil(1992, 1992, 16, 2));
  pruefe((await s.lies()).nr > 0, "ueber den Rand: Quittung");
  m = await z.lies();
  let sp = m.teil ? spaltenVon(m.teil) : new Map();
  pruefe(sp.size === 64 && sp.has("1999 1999") && !sp.has("2000 1999"), `  nur die 64 Bloecke innen kommen an (${sp.size})`);
  await warte(1100);
  s.sag(teil(1100, 1100, 16, 1, [], "nether"));
  pruefe((await s.lies()).nr > 0, "Nether an Oberwelt-Koordinaten: Quittung");
  pruefe((await z.lies(2500)).nichts, "  aber der Nether hat sein eigenes Gebiet");
  s.sag(teil(120, 120, 16, 3, [], "nether"));
  pruefe((await s.lies()).nr > 0, "Nether im Gebiet: angenommen");
  m = await z.lies();
  pruefe(m.teil && kopfVon(m.teil).n.nether === 256, "  und live");
  await warte(1100);
  s.sag(teil(120, 120, 16, 3, [], "end"));
  pruefe((await s.lies()).nr > 0, "End ohne Gebiet: Quittung");
  pruefe((await z.lies(2500)).nichts, "  aber nichts auf der Karte");

  console.log("Abgleich");
  const H = "1".repeat(16);
  s.sag({ pruefen: { d: "overworld", c: [[70, 70, H, ""], [400, 400, H, ""], [124, 124, H, ""]] } });
  m = await s.lies();
  pruefe(JSON.stringify(m.abgleich?.fehlt) === "[[70,70],[124,124]]", "verlangt werden nur Chunks, die ein Gebiet beruehren");

  console.log("Event-Welt");
  // Eine andere UUID: Eine neue Verbindung desselben Spielers schliesst sonst die erste schon vor dem Gebiete-Test.
  const e = await rein(event, 3, "0".repeat(31) + "2", "Probe2");
  pruefe(!e.abgelehnt, "andere Adresse, eingetragene Event-Welt: ja");
  e.sag(teil(64, 64, 16, 2));
  pruefe((await e.lies()).nr > 0, "gesendet");
  m = await z.lies();
  pruefe(m.teil && kopfVon(m.teil).n.event_overworld === 256 && !kopfVon(m.teil).n.overworld, "landet getrennt als event_overworld, nicht auf der Insel");
  e.sag({ einbauen: true });
  const bau = await e.lies(60000);
  pruefe(bau.eingebaut > 0, "wird auch dauerhaft eingebaut " + JSON.stringify(bau));
  const spaet = await zuseher();
  pruefe(spaet.k.event_overworld?.["0_0"] > 0, "Kachel der Event-Welt ist da");
  pruefe((await kachel("event_overworld", "0_0", spaet.e, spaet.k.event_overworld?.["0_0"])).status === 200, "und abrufbar");

  console.log("Betreiber aendert die Gebiete");
  st = await verw({ was: "welten_setzen", welten: [st.welten[0]] });
  let zu = await s.lies();
  while (!zu.zu && !zu.nichts) zu = await s.lies();
  pruefe(zu.zu === 1012, "offene Verbindungen werden getrennt und holen sich die neuen Gebiete (1012): " + JSON.stringify(zu));
  pruefe((await rein(event)).abgelehnt?.zu === 4006, "die entfernte Event-Welt nimmt nichts mehr an");
  pruefe((await holen(schluessel)).welten.length === 1, "die Mod bekommt die neue Liste");

  console.log("Ganzer Server ohne Kennung");
  st = await verw({ was: "welten_setzen", welten: [welten[0], { name: "Ganzer Server", praefix: "alle", kennung: "", adressen: ["alles.example.org"], gebiete: [{ name: "Bau", dim: "overworld", x1: 0, z1: 0, x2: 99, z2: 99 }] }] });
  pruefe(st.welten?.length === 2, "Welt ohne Kennung wird angenommen");
  pruefe((await rein({ adresse: "alles.example.org", kennung: "irgendwas" })).abgelehnt === undefined, "ohne Kennung gilt jede Welt dieses Servers");
  pruefe((await rein({ adresse: "anders.example.org", kennung: "irgendwas" })).abgelehnt?.zu === 4006, "aber nur auf diesem Server");
  pruefe((await verw({ was: "welten_setzen", welten: [{ name: "x", kennung: "", adressen: [], gebiete: [] }] })).status === 400, "ohne Kennung und Server waere es jede Welt ueberall: abgelehnt");

  console.log("Aufraeumen");
  st = await verw({ was: "welten_setzen", welten: null });
  pruefe(st.welten === null, "zurueck auf die Vorgabe");
  pruefe(await leeren(), "Testkarte wieder leeren");
  for (const v of [z, spaet, s, e]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
}

// Karte ueber die Registry anlegen und die oeffentlichen Endpunkte pruefen. Legt „Probe Event" an (es gibt kein
// Loeschen: Die Karte bleibt bestehen) und benennt sie beim naechsten Lauf um.
async function kartenPruefen() {
  const betreiber = betreiberSchluessel();
  const mitglied = process.env.MITGLIED;
  if (!mitglied) throw new Error("MITGLIED=<SCHLUESSEL_MEMBERS aus .dev.vars> fehlt");
  const wsur = url.origin.replace(/^http/, "ws") + "/";
  const karteVerw = async (befehl, key = betreiber) => {
    const a = await fetch(url.origin + "/karten/verwalten", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(befehl) });
    return { status: a.status, ...(await a.json()) };
  };
  const hole = async (pfad, key) => {
    const a = await fetch(url.origin + pfad, key === undefined ? {} : { headers: { Authorization: "Bearer " + key } });
    let daten = {};
    try { daten = await a.json(); } catch {}
    return { status: a.status, ...daten };
  };

  console.log("Zugang");
  pruefe((await karteVerw({ was: "anlegen", name: "Probe Event" }, "")).status === 401, "ohne Schluessel: nichts (401)");
  pruefe((await karteVerw({ was: "anlegen", name: "Probe Event" }, "x".repeat(43))).status === 401, "falscher Schluessel: nichts (401)");
  pruefe((await hole("/karten")).status === 200, "GET /karten ist oeffentlich");

  console.log("Anlegen");
  let a = await karteVerw({ was: "anlegen", name: "Probe Event" });
  pruefe(a.status === 200 && a.karte?.id === "probeevent" && a.karte.name === "Probe Event" && a.karte.art === "zertifikat", "anlegen: " + JSON.stringify(a.karte || a));
  const id = a.karte.id;
  a = await karteVerw({ was: "anlegen", name: "Probe Event" });
  pruefe(a.karte?.id === id, "noch einmal mit demselben Namen: dieselbe Karte");
  a = await karteVerw({ was: "anlegen", name: "Probe Event", art: "offen" });
  pruefe(a.karte?.id === id && a.karte.art === "zertifikat", "die Art bleibt beim ersten Eintrag");
  pruefe((await karteVerw({ was: "anlegen", name: "  " })).status === 400, "ohne Namen: ungueltig");
  pruefe((await karteVerw({ was: "anlegen", name: "Karte", art: "x" })).status === 400, "schlechte Art: ungueltig");
  pruefe((await karteVerw({ was: "umbenennen", id: "gibtsnicht", name: "Nix" })).status === 404, "umbenennen einer fremden ID: 404");
  a = await karteVerw({ was: "umbenennen", id, name: "Probe Event Zwei" });
  pruefe(a.karte?.name === "Probe Event Zwei", "umbenennen");

  console.log("Oeffentliche Endpunkte");
  const liste = await hole("/karten");
  pruefe(liste.karten?.some((k) => k.id === id && k.name === "Probe Event Zwei"), "/karten zeigt den neuen Namen");
  pruefe(liste.karten?.some((k) => k.id === "probe"), "/karten zeigt auch die Karte aus KARTEN");
  const info = await hole("/" + id + "/info");
  pruefe(info.status === 200 && info.name === "Probe Event Zwei" && info.gebiete === null, "/info: Name, gebiete null (nimmt alles an)");
  pruefe((await hole("/gibtsnicht/info")).status === 404, "unbekannte Karte: 404");
  pruefe((await hole("/" + id + "/welten")).status === 401, "/welten ohne Schluessel: 401");
  const w = await hole("/" + id + "/welten", mitglied);
  pruefe(w.status === 200 && w.welten === null, "/welten mit SCHLUESSEL_MEMBERS (Fallback)");
  pruefe((await hole("/" + id + "/welten", schluessel)).status === 401, "der Schluessel der Testkarte gilt hier nicht");

  console.log("Senden");
  const sende = async (key) => {
    const s = await verbinde("senden", wsur + id + "/");
    s.sag({ schluessel: key, p: 3 });
    return { s, a: await s.lies() };
  };
  let v = await sende(mitglied);
  pruefe(!!v.a.zufall, "senden nimmt den Mitgliederschluessel an");
  v.s.ws.close();
  v = await sende("x".repeat(43));
  pruefe(v.a.zu === 4001, "falscher Schluessel: 4001");
  v.s.ws.close();

  console.log("Liste mit Details");
  a = await karteVerw({ was: "liste" });
  const ein = a.karten?.find((k) => k.id === id);
  pruefe(!!ein && "welten" in ein && "zuletzt" in ein, "liste: " + JSON.stringify(ein));
  pruefe(!!a.karten?.find((k) => k.id === "probe"), "liste zeigt auch die Testkarte");
  await ende();
}

// Die neuen Proben nehmen den Betreiber-Schluessel nur aus BETREIBER, nie aus der Datei mit den echten Schluesseln.
function betreiberSchluessel() {
  if (!process.env.BETREIBER) throw new Error("BETREIBER=<Betreiber-Schluessel aus .dev.vars> fehlt");
  return process.env.BETREIBER;
}

const verwalte = async (befehl) => {
  const a = await fetch(url.href + "verwalten", { method: "POST", headers: { Authorization: "Bearer " + betreiberSchluessel() }, body: JSON.stringify(befehl) });
  let st = await a.json();
  for (let i = 0; st.offen && i < 40; i++) {
    await warte(500);
    st = await (await fetch(url.href + "verwalten", { method: "POST", headers: { Authorization: "Bearer " + betreiberSchluessel() }, body: '{"was":"weiter"}' })).json();
  }
  return st;
};

// Ein Teil aus einzelnen Spalten [x, z, nummer].
function spalten(liste, tex = []) {
  const k = liste.length, kopf = Buffer.from(JSON.stringify({ tex, n: { overworld: k } })), b = Buffer.alloc(32 * k);
  liste.forEach(([x, z, nummer], j) => {
    b.writeInt32LE(x, 4 * j);
    b.writeInt32LE(z, 4 * (k + j));
    b.writeUInt16LE(nummer, 8 * k + 2 * (2 * k + j));
  });
  const vorn = Buffer.alloc(8);
  vorn.write("S26L");
  vorn.writeUInt32LE(kopf.length, 4);
  return new Uint8Array(gzipSync(Buffer.concat([vorn, kopf, b])));
}

// 4000 Spalten in der Kachel tx_0, die sich schlecht packen lassen (etwa 85 KB).
function zufall(tx) {
  const k = 4000, kopf = Buffer.from(JSON.stringify({ tex: [], n: { overworld: k } })), b = Buffer.alloc(32 * k);
  randomBytes(24 * k).copy(b, 8 * k);
  for (let j = 0; j < k; j++) {
    b.writeInt32LE(tx * 256 + (j % 64), 4 * j);
    b.writeInt32LE(Math.floor(j / 64), 4 * (k + j));
    for (let e = 0; e < 3; e++) {
      const n = 8 * k + 2 * (e * k + j), c = 20 * k + 4 * (e * k + j);
      b.writeUInt16LE(b.readUInt16LE(n) % 2000, n);
      b.writeUInt32LE(b.readUInt32LE(c) & 0xffffff, c);
    }
  }
  const vorn = Buffer.alloc(8);
  vorn.write("S26L");
  vorn.writeUInt32LE(kopf.length, 4);
  return new Uint8Array(gzipSync(Buffer.concat([vorn, kopf, b])));
}

const hin = async (s, x, ms = 20000) => {
  s.sag(x);
  return s.lies(ms);
};
const schau = async () => {
  const z = await zuseher();
  z.ws.close();
  return z;
};
const ende = async () => {
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
};

async function grenzenPruefen() {
  const H = "4".repeat(16), id = (c) => c.repeat(32);
  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const s = await sender(schluessel, id("a"), "Anna");

  console.log("Abgleich: viele fertig auf einmal");
  for (let i = 0; i < 15; i++) s.sag({ pruefen: { d: "overworld", c: [[1, 1, H, ""]] } });
  for (let i = 0; i < 15; i++) await s.lies();
  for (let i = 0; i < 25; i++) s.sag({ fertig: { d: "overworld", c: [[i, 50, H]] } });
  s.sag({ fertig: { d: "overworld", c: Array.from({ length: 160 }, (_, i) => [i, 51, H]) } });
  await warte(11000);
  const alle = [...Array.from({ length: 25 }, (_, i) => [i, 50, H, ""]), ...Array.from({ length: 160 }, (_, i) => [i, 51, H, ""])];
  let fehlt = 0;
  for (let i = 0; i < alle.length; i += 100) fehlt += (await hin(s, { pruefen: { d: "overworld", c: alle.slice(i, i + 100) } })).abgleich.fehlt.length;
  pruefe(fehlt === 0, `25 einzelne und 160 auf einmal sind alle angekommen (es fehlen ${fehlt})`);

  console.log("Kacheln je Spieler");
  const k = await sender(schluessel, id("b"), "Bert");
  const reihe = (ab, n) => spalten(Array.from({ length: n }, (_, i) => [(ab + i) * 256, 0, 5]));
  pruefe((await hin(k, reihe(0, 301))).fehler === "ungueltig", "ein Teil in 301 Kacheln wird abgewiesen");
  pruefe((await hin(k, reihe(0, 200))).nr > 0, "200 Kacheln gehen");
  pruefe((await hin(k, reihe(200, 200))).fehler === "zu oft", "weitere 200 gleich danach: zu oft");
  await warte(1200);
  pruefe((await hin(k, reihe(0, 100))).nr > 0, "in den schon beruehrten Kacheln geht es weiter");

  console.log("Anmelden ohne Schluessel sperrt niemanden aus");
  const stumm = [];
  for (let i = 0; i < 40; i++) stumm.push(await verbinde("senden"));
  const c = await sender(schluessel, id("c"), "Cleo");
  pruefe(!c.abgelehnt, "trotz 40 stummer Verbindungen kommt ein Spieler herein");
  await warte(500);
  // CLOSING oder CLOSED: Der Server hat sie geschlossen (bis onclose kann es dauern).
  pruefe(stumm[0].ws.readyState >= 2 && stumm[39].ws.readyState === 1, "die aelteste stumme Verbindung wird geschlossen, die juengste bleibt");
  for (const v of stumm) v.ws.close();

  console.log("Viel auf einmal");
  pruefe(await leeren(), "Testkarte leeren");
  const viele = await Promise.all(["1", "2", "3", "4"].map((n) => sender(schluessel, id(n), "P" + n)));
  const teile = viele.map((_, u) => Array.from({ length: 9 }, (_, n) => zufall(u * 16 + n)));
  viele.forEach((v, u) => teile[u].forEach((t) => v.sag(t)));
  let angenommen = 0;
  for (const v of viele) for (let n = 0; n < 9; n++) if ((await v.lies(20000)).nr) angenommen++;
  pruefe(angenommen === 36, `36 grosse Teile gleichzeitig (${(teile.flat().reduce((n, t) => n + t.length, 0) / 1048576).toFixed(1)} MB): ${angenommen} angenommen`);
  await warte(1000);
  let z = await schau();
  pruefe(z.bestand.length === 36, `alle 36 liegen noch im Bestand (${z.bestand.length})`);
  const bau = await hin(viele[0], { einbauen: true }, 120000);
  pruefe(bau.eingebaut === 36, "alle eingebaut, in mehreren Paketen " + JSON.stringify(bau));
  z = await schau();
  pruefe(Object.keys(z.k.overworld || {}).length === 36 && z.bestand.length === 0, "36 Kacheln, nichts liegt mehr herum");
  let ganz = 0;
  for (const [name, v] of Object.entries(z.k.overworld || {})) if ((await kachel("overworld", name, z.e, v)).spalten?.size === 4000) ganz++;
  pruefe(ganz === 36, `jede Kachel hat ihre 4000 Spalten (${ganz})`);

  console.log("Mehr unbekannte Bloecke, als es Nummern gibt");
  pruefe(await leeren(), "Testkarte leeren");
  const namen = (u, p) => Array.from({ length: 128 }, (_, i) => [40000 + i, 1, `probe:b${u}_${p}_${i}`, 0x336699]);
  const zu = await verbinde("zusehen");
  let gut = 0, letzter;
  for (let u = 0; u < 9; u++) {
    letzter = await sender(schluessel, (0x100 + u).toString(16).padStart(32, "0"), "N" + u);
    for (let p = 0; p < 4; p++) if ((await hin(letzter, teil(u * 16, p * 16, 2, 40000, namen(u, p)))).nr) gut++;
  }
  pruefe(gut === 36, `36 Teile mit 4608 Namen: ${gut} angenommen, keines abgewiesen`);
  const neu = await sender(schluessel, id("d"), "Dora");
  const nr = (await hin(neu, teil(512, 0, 2, 40000, [[40000, 1, "probe:danach", 0x123456]]))).nr;
  pruefe(nr > 0, "auch ein weiterer neuer Block wird angenommen");
  let m;
  do m = await zu.lies(); while (m.stand !== undefined || m.e !== undefined || (m.teil && nummerVon(m.teil) !== nr));
  pruefe(m.teil && JSON.stringify(kopfVon(m.teil).tex) === '[[60001,1,"#808080","gemeinschaftskarte:unbekannt"]]', "er erscheint als graue Ersatzflaeche " + (m.teil ? JSON.stringify(kopfVon(m.teil).tex) : ""));
  zu.ws.close();

  console.log("Aufraeumen");
  pruefe(await leeren(), "Testkarte wieder leeren");
  await ende();
}

async function stoerungPruefen() {
  betreiberSchluessel();
  let kaputt = "";
  const grundkarte = createServer((q, r) => {
    r.statusCode = kaputt && q.url.includes("/" + kaputt + ".bin") ? 500 : 404;
    r.end("nein");
  });
  await new Promise((fertig, schief) => grundkarte.once("error", schief).listen(18797, "127.0.0.1", fertig));
  const id = (c) => c.repeat(32);
  const inKachel = async (z, name) => (z.k.overworld?.[name] ? (await kachel("overworld", name, z.e, z.k.overworld[name])).spalten : new Map());

  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const a = await sender(schluessel, id("a"), "Anna"), b = await sender(schluessel, id("b"), "Bert");

  console.log("Eine Kachel der Grundkarte faellt aus");
  kaputt = "3_0";
  await hin(a, teil(0, 0, 4, 1));
  const liegt = (await hin(a, teil(768, 0, 4, 2))).nr;
  let bau = await hin(a, { einbauen: true }, 60000);
  pruefe(/zurueckgestellt/.test(bau.fehler || ""), "gemeldet: " + JSON.stringify(bau.fehler));
  let z = await schau();
  pruefe(z.k.overworld?.["0_0"] && !z.k.overworld["3_0"], "die andere Kachel ist trotzdem eingebaut");
  pruefe(z.bestand.length === 1 && z.b < liegt, `das Teil der kaputten Kachel bleibt fuer Zuseher da (b=${z.b}, Teil ${liegt})`);
  // Neueres fuer dieselbe Stelle und fuer eine dritte Kachel
  await hin(b, teil(768, 0, 4, 3));
  await hin(a, teil(256, 0, 4, 4));
  bau = await hin(a, { einbauen: true }, 60000);
  z = await schau();
  pruefe(!!z.k.overworld?.["1_0"] && !z.k.overworld["3_0"], "weiteres wird eingebaut, waehrend die eine wartet");
  kaputt = "";
  bau = await hin(a, { einbauen: true }, 60000);
  z = await schau();
  let sp = await inKachel(z, "3_0");
  pruefe(bau.eingebaut > 0 && sp.size === 16 && sp.get(0)?.nummer === 3, "danach ist sie eingebaut, das Neuere liegt oben " + JSON.stringify(bau));
  pruefe(z.bestand.length === 0, "nichts liegt mehr herum");

  console.log("Zuruecknehmen, waehrend eine Kachel wartet");
  kaputt = "5_0";
  await warte(1100);
  await hin(a, teil(1280, 0, 4, 1));
  await hin(b, teil(1296, 0, 4, 2));
  await hin(a, { einbauen: true }, 60000);
  let st = await verwalte({ was: "zuruecknehmen", uuid: id("b") });
  pruefe(st.offen === 0, "Zuruecknehmen ist durch " + (st.fehler || st.wartet || ""));
  kaputt = "";
  await hin(a, { einbauen: true }, 60000);
  z = await schau();
  sp = await inKachel(z, "5_0");
  pruefe(sp.size === 16 && [...sp.values()].every((c) => c.nummer === 1), "nur noch Annas Spalten: " + sp.size);

  console.log("Speicher wird voll (R2_TEST)");
  pruefe(await leeren(), "Testkarte leeren");
  const c = await sender(schluessel, id("c"), "Cleo");
  const H = "5".repeat(16);
  await hin(c, zufall(0));
  c.sag({ fertig: { d: "overworld", c: [[0, 0, H]] } });
  bau = await hin(c, { einbauen: true }, 60000);
  const v1 = (await schau()).k.overworld["0_0"];
  await warte(1100);
  await hin(c, spalten([[1, 1, 7]]));
  await hin(c, { einbauen: true }, 60000);
  z = await schau();
  const e = z.e, v2 = z.k.overworld["0_0"];
  pruefe((await kachel("overworld", "0_0", e, v1)).status === 200, "Kachel 0_0 mit Stand davor");
  await warte(1100);
  await hin(c, zufall(1));
  bau = await hin(c, { einbauen: true }, 60000);
  pruefe(bau.eingebaut > 0, "eine zweite Kachel passt noch " + JSON.stringify(bau));
  if ((await kachel("overworld", "0_0", e, v1)).status === 200) console.log("  (R2_TEST fehlt oder ist zu gross: das Vollwerden bleibt ungeprueft)");
  else {
    pruefe((await kachel("overworld", "0_0", e, v2)).status === 200, "dafuer faellt zuerst der Stand davor weg, die Kachel bleibt");
    for (let tx = 2; tx < 8; tx++) {
      await warte(1100);
      await hin(c, zufall(tx));
      bau = await hin(c, { einbauen: true }, 60000);
      pruefe(bau.eingebaut > 0, `Kachel ${tx}_0 wird trotz voller Grenze eingebaut ` + (bau.fehler || ""));
    }
    z = await schau();
    const da = Object.keys(z.k.overworld);
    pruefe(da.includes("7_0") && !da.includes("0_0") && z.bestand.length === 0, "die aeltesten Kacheln sind gewichen: " + da.join(" "));
    pruefe((await kachel("overworld", "0_0", e, v2, true)).status === 404, "auch aus R2");
    const f = await hin(c, { pruefen: { d: "overworld", c: [[0, 0, H, ""]] } });
    pruefe(f.abgleich.fehlt.length === 1, "ihr Abgleich ist vergessen: beim naechsten Besuch wird neu geschickt");
    st = await verwalte({ was: "zuruecknehmen", uuid: id("c") });
    pruefe(st.offen === 0 && !st.wartet, "Zuruecknehmen geht auch bei voller Grenze " + (st.wartet || ""));
    z = await schau();
    pruefe(Object.keys(z.k.overworld || {}).length === 0, "nichts mehr von Cleo");
  }

  console.log("Aufraeumen");
  pruefe(await leeren(), "Testkarte wieder leeren");
  grundkarte.close();
  await ende();
}

// Positionen der Spieler und Alter je Chunk. Braucht BETREIBER=<SCHLUESSEL_BETREIBER>.
async function ortePruefen() {
  pruefe(await leeren(), "Testkarte leeren");
  const verw = async (daten) => (await fetch(url.origin + url.pathname.replace(/\/$/, "") + "/verwalten", {
    method: "POST", headers: { Authorization: "Bearer " + process.env.BETREIBER }, body: JSON.stringify(daten),
  })).json();
  console.log("Positionen");
  // Orte gehen nur an Mitglieder: zugesehen wird ueber den Kanal einer dritten Mod. lies() ueberspringt alles andere.
  const clara = await verbinde("senden"), claraUuid = "0".repeat(31) + "3";
  clara.sag({ schluessel, p: 4, objektformat: 1 });
  const { zufall } = await clara.lies();
  clara.sag({ uuid: claraUuid, name: "Clara", positionen: true, ...testAusweis(claraUuid, "Clara", karteInZeile(), zufall) });
  const { mitglieder } = await clara.lies();
  const betrachter = async () => {
    const k = await verbinde("mitglieder");
    k.sag({ anmelden: { objektformat: 1, kanalToken: mitglieder.token, objekte: false, schichten: false } });
    return { ws: k.ws, async lies(ms) { for (;;) { const m = await k.lies(ms); if (m.orte || m.nichts || m.zu) return m; } } };
  };
  const z = await betrachter(), ohne = await zuseher();
  const anna = await sender(schluessel, UUID, "Anna"), bert = await sender(schluessel, "0".repeat(31) + "2", "Bert");
  anna.sag({ ort: { d: "overworld", x: 10.5, z: -20.25 } });
  let m = await z.lies();
  pruefe(JSON.stringify(m.orte) === '[["Anna","overworld",10.5,-20.25]]', "Mitglieder bekommen Name und Ort (gebrochen)");
  pruefe((await ohne.lies(1500)).nichts, "ohne Anmeldung kommt kein Ort an");
  ohne.ws.close();
  anna.sag({ ort: { d: "overworld", x: 10.5, z: -20.25, afk: true } });
  m = await z.lies();
  pruefe(JSON.stringify(m.orte) === '[["Anna","overworld",10.5,-20.25,true]]', "AFK kommt als fuenftes Feld mit");
  bert.sag({ ort: { d: "nether", x: 1, z: 2 } });
  m = await z.lies();
  pruefe(m.orte?.length === 2, "beide stehen in einer Liste");
  const spaet = await betrachter();
  m = await spaet.lies();
  pruefe(m.orte?.length === 2, "wer neu zusieht, bekommt sie gleich");
  spaet.ws.close();
  anna.sag({ ort: null });
  m = await z.lies();
  pruefe(JSON.stringify(m.orte) === '[["Bert","nether",1,2]]', "abgeschaltet: Anna ist weg");
  bert.ws.close();
  m = await z.lies();
  pruefe(Array.isArray(m.orte) && !m.orte.length, "Verbindung zu: Bert ist weg");
  await verw({ was: "ausblenden", dim: "overworld", x1: 100, z1: 100, x2: 120, z2: 120, name: "geheim" });
  await z.lies(1500);
  const z2 = await betrachter();
  anna.sag({ ort: { d: "overworld", x: 110, z: 110 } });
  m = await z2.lies();
  pruefe(Array.isArray(m.orte) && !m.orte.length, "in einem ausgeblendeten Gebiet wird niemand gezeigt");
  await warte(1200);
  anna.sag({ ort: { d: "mars", x: 1, z: 1 } });
  m = await anna.lies();
  pruefe(m.zu === 4000, "Unsinn: Verbindung zu");

  console.log("Alter je Chunk");
  const carl = await sender(schluessel, "0".repeat(31) + "3", "Carl");
  carl.sag(teil(512, 512, 16, 1));
  pruefe((await carl.lies()).nr > 0, "ein Teil angenommen");
  carl.sag({ fertig: { d: "overworld", c: [[-1, -1, "0123456789abcdef"]] } });
  await warte(300);
  const a = await verw({ was: "alter", dim: "overworld" });
  const stunde = Math.floor(Date.now() / 3600000) - a.stunde0;
  const wert = (rx, rz, cx, cz) => { const t = a.regionen[`${rx}_${rz}`]; return t ? Buffer.from(t, "base64").readUInt16LE(2 * ((cz & 31) * 32 + (cx & 31))) : 0; };
  pruefe(wert(1, 1, 32, 32) === stunde && wert(-1, -1, -1, -1) === stunde && wert(1, 1, 40, 40) === 0, "Teil und fertig zaehlen als jetzt, der Rest als nie");
  carl.ws.close();
  z.ws.close();
  z2.ws.close();
  pruefe(await leeren(), "Testkarte wieder leeren");
  await ende();
}

// Oeffentliche Verbindungssuche und persoenliche Schluessel. In .dev.vars muss die Testkarte dafuer Mitglieder haben,
// etwa MITGLIEDER={"probe":{"uuids":["00000000000000000000000000000001"]}}. Bei der offenen Testkarte prueft der
// Server kein Mojang-Zertifikat (die Art "offen" ist nur der lokale Testfall); mit der Karte "ztest" und
// MOJANG_TEST/MOJANG_TEST_PRIVAT in .dev.vars laeuft dieselbe Probe mit einer echten RSA-Signaturkette. Der persoenliche
// Schluessel und seine Bindung an die UUID werden voll geprueft.
async function beitrittPruefen() {
  await verwalte({ was: "welten_setzen", welten: null });
  const karte = url.pathname.replace(/^\/|\/$/g, "");
  if (karte === "probe") pruefe(await leeren(), "Testkarte leeren");
  const kennung = "63|-64|384|0,0", welt = { adresse: "testserver", kennung };

  console.log("Oeffentliches Verzeichnis");
  let st = await verwalte({ was: "welten_setzen", welten: [
    { name: "Probe", praefix: "", kennung, adressen: ["testserver"], server: [], ips: [], entdecken: false, gebiete: [{ name: "Feld", dim: "overworld", x1: -1000, z1: -1000, x2: 1000, z2: 1000 }] },
    { name: "Zweitwelt", praefix: "zwei", kennung: "63|-64|384|50,50", adressen: ["intern.example"], server: ["oeffentlich.example"], ips: [], entdecken: true, gebiete: [{ name: "Feld", dim: "overworld", x1: -1000, z1: -1000, x2: 1000, z2: 1000 }] },
  ] });
  pruefe(st.welten?.length === 2, "Testwelten gesetzt");
  await verwalte({ was: "besitzer", uuid: UUID });
  const besitzer = await sender(schluessel, UUID, "Probe", welt);
  pruefe(!besitzer.abgelehnt, "Besitzer verbunden: " + JSON.stringify(besitzer.abgelehnt || {}));
  besitzer.sag({ verwalten: { id: 7, was: "entdecken", adresse: "testserver", kennung, ip: "1.2.3.4", an: true } });
  const verwaltet = await besitzer.lies();
  besitzer.ws.close();
  st = verwaltet.verwaltet || {};
  pruefe(st.id === 7 && st.ok === true && st.entdecken === true && st.server?.includes("testserver") && st.ips?.includes("1.2.3.4"), "Besitzer traegt aus dem Spiel Serveradresse und wirkliche IP ein: " + JSON.stringify(st));
  const eine = await (await fetch(url.origin + "/" + karte + "/entdecken")).json();
  const eintraege = eine.welten?.[0];
  pruefe(eintraege?.server?.includes("testserver") && eintraege.ips?.includes("1.2.3.4"), "Kartenendpunkt nennt Serveradresse und IP");
  const zweite = eine.welten?.find((w) => w.name === "Zweitwelt");
  pruefe(zweite?.server?.includes("oeffentlich.example") && !zweite.server.includes("intern.example"), "eine eigene oeffentliche Adresse verraet die angenommene interne nicht");
  pruefe(eine.mitglieder?.some((x) => x.startsWith("u:")), "nur Fingerabdruecke der Mitglieder, keine Namen oder UUIDs");
  // Der oeffentliche Stand darf sich eine Minute sammeln; die Probe fragt nach der Aenderung frisch.
  const alle = await (await fetch(url.origin + "/entdecken", { headers: { "Cache-Control": "no-cache" } })).json();
  pruefe(alle.karten?.some((k) => k.id === karte && k.server?.includes("testserver") && k.ips?.includes("1.2.3.4")), "das Gesamtverzeichnis findet die Testkarte");

  console.log("Persoenlicher Schluessel");
  const beitritt = url.href + "beitritt";
  const zufall = await (await fetch(beitritt)).json();
  pruefe(/^[0-9a-f]{64}$/.test(zufall.zufall || ""), "GET gibt eine Zufallszahl");
  const post = async (daten) => {
    const a = await fetch(beitritt, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(daten) });
    let text = {};
    try { text = await a.json(); } catch {}
    return { status: a.status, ...text };
  };
  pruefe((await post({ zufall: "0".repeat(64), uuid: UUID, name: "Probe" })).status === 400, "fremde Zufallszahl: 400");
  if (karte !== "probe") {
    const ohne = await (await fetch(beitritt)).json();
    pruefe((await post({ zufall: ohne.zufall, uuid: UUID, name: "Probe" })).status === 403, "ohne geprueften Ausweis: 403");
    const fremdeUuid = "0".repeat(31) + "9", fremder = await (await fetch(beitritt)).json();
    const nichtMitglied = await post({ zufall: fremder.zufall, uuid: fremdeUuid, name: "Fremder", ...testAusweis(fremdeUuid, "Fremder", karte, fremder.zufall) });
    pruefe(nichtMitglied.status === 403 && nichtMitglied.fehler === "kein Mitglied", "guter Ausweis ohne Mitgliedschaft: 403: " + JSON.stringify(nichtMitglied));
  }
  const ausgestellt = await post({ zufall: zufall.zufall, uuid: UUID, name: "Probe", ...testAusweis(UUID, "Probe", karte, zufall.zufall) });
  pruefe(ausgestellt.status === 200 && typeof ausgestellt.zeile === "string", "Mitglied bekommt eine Zeile: " + JSON.stringify(ausgestellt));
  const zeile = ausgestellt.zeile ? new URL(ausgestellt.zeile) : null;
  pruefe(zeile?.host === url.host && zeile.pathname === url.pathname, "die Zeile gehoert zu diesem Server und dieser Karte");
  pruefe((await post({ zufall: zufall.zufall, uuid: UUID, name: "Probe" })).status === 400, "dieselbe Zufallszahl gilt nicht zweimal");
  const persoenlich = zeile?.hash.slice(1) || "";
  const gut = await sender(persoenlich, UUID, "Probe", welt);
  pruefe(!gut.abgelehnt, "der persoenliche Schluessel verbindet: " + JSON.stringify(gut.abgelehnt || {}));
  const fremd = await sender(persoenlich, "0".repeat(31) + "2", "Fremd", welt);
  pruefe(fremd.abgelehnt?.zu === 4002 && /zugang/.test(fremd.abgelehnt?.grund || ""), "mit fremder UUID gilt er nicht");
  gut.ws.close();
  fremd.ws.close();

  console.log("Aufraeumen");
  st = await verwalte({ was: "welten_setzen", welten: null });
  pruefe(st.welten === null, "Welten wieder auf die Vorgabe");
  if (karte === "probe") pruefe(await leeren(), "Testkarte wieder leeren");
  await ende();
}

if (was === "orte") {
  await ortePruefen();
} else if (was === "beitritt") {
  await beitrittPruefen();
} else if (was === "karten") {
  await kartenPruefen();
} else if (was === "welten") {
  await weltenPruefen();
} else if (was === "grenzen") {
  await grenzenPruefen();
} else if (was === "stoerung") {
  await stoerungPruefen();
} else if (was === "abgleich") {
  await abgleichPruefen();
} else if (was === "mehrere") {
  await mehrerePruefen();
} else if (was === "verwalten") {
  await verwaltenPruefen();
} else if (was === "leeren") {
  console.log((await leeren()) ? "Testkarte ist leer." : "Leeren ging nicht.");
} else if (was === "senden") {
  const [x, z, nummer] = rest.map(Number);
  const s = await sender();
  if (s.abgelehnt) throw new Error("Anmeldung abgelehnt: " + JSON.stringify(s.abgelehnt));
  s.sag(teil(x, z, 16, nummer));
  console.log(JSON.stringify(await s.lies()));
  s.ws.close();
} else if (was === "einbau") {
  const bau = async (s) => {
    s.sag({ einbauen: true });
    return s.lies(60000);
  };
  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const z = await zuseher();
  pruefe(z.bestand.length === 0 && z.b === 0 && Object.keys(z.k).length === 0, "Testkarte ist ganz leer");
  const s = await sender();

  console.log("Erster Einbau");
  s.sag(teil(16, 32, 16, 1));
  pruefe((await s.lies()).nr === 1, "256 Bloecke gesendet");
  await z.lies();
  s.sag(teil(256, 0, 16, 40000, [[40000, 1, "probe:unbekannter_block", 0x336699]]));
  pruefe((await s.lies()).nr === 2, "256 Bloecke eines unbekannten Blocks (Name und Farbe) gesendet, andere Kachel");
  await z.lies();
  let a = await bau(s);
  pruefe(a.eingebaut === 2, "Server meldet: bis Teil 2 eingebaut " + JSON.stringify(a));
  let m = await z.lies();
  pruefe(m.b === 2 && m.k?.overworld?.["0_0"] === 2 && m.k?.overworld?.["1_0"] === 2, "offene Karte erfaehrt die zwei neuen Kacheln");
  let spaet = await zuseher();
  pruefe(spaet.bestand.length === 0 && spaet.b === 2, "Teile sind weg, wer neu kommt bekommt die Kacheln genannt");
  spaet.ws.close();
  let k = await kachel("overworld", "0_0", z.e, 2);
  pruefe(k.status === 200 && k.cors === "*", "Kachel ist abrufbar, auch von der Webseite aus");
  pruefe(k.spalten?.size === 256 && k.spalten.get(32 * 256 + 16)?.nummer === 1 && k.spalten.get(32 * 256 + 16)?.hoehe === 200, "Inhalt stimmt (256 Spalten an der richtigen Stelle)");
  pruefe(k.glieder?.every((g) => !g.roh.includes(UUID) && !g.roh.includes("Probe")), "weder UUID noch Name stehen in der Kachel");
  k = await kachel("overworld", "1_0", z.e, 2);
  pruefe(k.glieder?.[0].kopf.tex[0]?.[0] >= 50000, "der unbekannte Block reist in der Kachel mit");
  pruefe(JSON.stringify(k.glieder?.[0].kopf.tex[0]?.slice(1)) === JSON.stringify([1, "#336699", "probe:unbekannter_block"]), "mit Flags, Farbflaeche und Name, ohne Bild");

  console.log("Zweiter Einbau in dieselbe Kachel");
  await warte(1500);
  s.sag(teil(64, 64, 4, 2));
  pruefe((await s.lies()).nr === 3, "16 Bloecke gesendet");
  await z.lies();
  a = await bau(s);
  pruefe(a.eingebaut === 3, "bis Teil 3 eingebaut");
  m = await z.lies();
  pruefe(m.b === 3 && JSON.stringify(m.k) === JSON.stringify({ overworld: { "0_0": 3 } }), "nur diese eine Kachel ist neu");
  k = await kachel("overworld", "0_0", z.e, 3);
  pruefe(k.glieder?.length === 2 && k.spalten.size === 272, "alter Stand steht noch davor, neuer dahinter (2 Glieder, 272 Spalten)");
  pruefe((await kachel("overworld", "0_0", z.e, 2)).status === 200, "der Stand davor ist noch abrufbar");

  console.log("Dritter Einbau");
  await warte(1500);
  s.sag(teil(16, 32, 4, 3));
  pruefe((await s.lies()).nr === 4, "16 Bloecke ueber schon Eingebautes gesendet");
  await z.lies();
  a = await bau(s);
  k = await kachel("overworld", "0_0", z.e, 4);
  pruefe(k.spalten?.size === 272 && k.spalten.get(32 * 256 + 16)?.nummer === 3, "das Neuere liegt oben");
  pruefe((await kachel("overworld", "0_0", z.e, 2, true)).status === 404, "der vorletzte Stand ist aufgeraeumt");

  if (rest[0] === "behalten") console.log("Testkarte bleibt gefuellt.");
  else {
    console.log("Aufraeumen");
    pruefe(await leeren(), "Testkarte wieder leeren");
    pruefe((await kachel("overworld", "0_0", z.e, 4, true)).status === 404, "Kacheln sind auch aus R2 weg");
  }
  for (const v of [z, s]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
} else if (was === "pruefen") {
  console.log("Anfang");
  pruefe(await leeren(), "Testkarte leeren");
  const eins = await zuseher(), zwei = await zuseher();
  pruefe(eins.bestand.length === 0 && zwei.bestand.length === 0, "zwei Zuseher verbunden, Bestand leer");

  console.log("Senden");
  const s = await sender();
  pruefe(!s.abgelehnt, "Anmeldung mit richtigem Schluessel");
  let start = performance.now();
  s.sag(teil(0, 0, 16, 1));
  const [a, b, quittung] = await Promise.all([eins.lies(), zwei.lies(), s.lies()]);
  pruefe(quittung.nr === 1, "Teil angenommen als Nummer 1");
  pruefe(a.teil && a.zeit - start < 2000, `Zuseher 1 hat es nach ${Math.round(a.zeit - start)} ms`);
  pruefe(b.teil && b.zeit - start < 2000, `Zuseher 2 hat es nach ${Math.round(b.zeit - start)} ms`);
  if (a.teil) {
    const k = kopfVon(a.teil);
    pruefe(nummerVon(a.teil) === 1 && k.n.overworld === 256, "Inhalt stimmt (256 Spalten)");
    pruefe(Object.keys(k).sort().join() === "n,tex", "Zuseher bekommen weder UUID noch Name");
  }

  await warte(1200);
  start = performance.now();
  s.sag(teil(16, 0, 16, 40000, [[40000, 1, "probe:unbekannter_block", 0x336699]]));
  const [c] = await Promise.all([eins.lies(), zwei.lies()]);
  pruefe((await s.lies()).nr === 2, "Teil mit unbekanntem Block angenommen");
  pruefe(c.teil && kopfVon(c.teil).tex[0]?.[0] >= 50000, "unbekannter Block hat eine Nummer vom Server bekommen");
  // Bilder nimmt der Server nie an: weder in der alten Form noch als Namen, Farben oder Nummern, die nicht stimmen.
  for (const [text, tex] of [
    ["Eintrag der alten Form mit Bild", [[40000, 1, png()]]],
    ["Bild statt Name", [[40000, 1, png(), 0x336699]]],
    ["Name mit Grossbuchstaben", [[40000, 1, "Probe:Block", 0x336699]]],
    ["Name ohne Namensraum", [[40000, 1, "block", 0x336699]]],
    ["Farbe zu gross", [[40000, 1, "probe:block", 0x1000000]]],
    ["Nummer im Bereich der Atlanten", [[30000, 1, "probe:block", 0x336699]]],
    ["Nummer des Servers", [[50000, 1, "probe:block", 0x336699]]],
  ]) {
    s.sag(teil(16, 0, 4, 40000, tex));
    pruefe((await s.lies()).fehler === "ungueltig", text + ": ungueltig");
  }
  s.sag(teil(16, 0, 4, 30000));
  pruefe((await s.lies()).nr > 0, "Block des Block-Atlas (Nummer 30000) wird ohne Eintrag angenommen");

  console.log("Abweisen");
  const falsch = await sender("x".repeat(43));
  pruefe(falsch.abgelehnt?.zu === 4001, "falscher Schluessel: Verbindung zu (4001)");
  const ohne = await verbinde("senden");
  ohne.sag(teil(0, 0, 16, 1));
  pruefe((await ohne.lies()).zu === 4000, "Teil ohne Anmeldung: Verbindung zu (4000)");
  const leser = await zuseher();
  leser.ws.send("hallo");
  pruefe((await leser.lies()).zu === 4000, "Zuseher, der schreiben will: Verbindung zu (4000)");

  await warte(3500);
  s.sag(new Uint8Array(randomBytes(300 * 1024)));
  pruefe((await s.lies()).fehler === "zu gross", "300 KB Nachricht: zu gross");
  s.sag(new Uint8Array(gzipSync(Buffer.alloc(3 * 1024 * 1024))));
  pruefe((await s.lies()).fehler === "zu gross", "kleine Nachricht, die 3 MB auspackt: zu gross");
  s.sag(new Uint8Array(gzipSync(Buffer.from("S26L unsinn"))));
  pruefe((await s.lies()).fehler === "ungueltig", "kaputtes Teil: ungueltig");
  s.sag(teil(0, 0, 4, 55555));
  pruefe((await s.lies()).fehler === "ungueltig", "Servernummer ohne Bild: ungueltig");
  s.sag(teil(2000000000, 0, 4, 1));
  pruefe((await s.lies()).fehler === "ungueltig", "Koordinaten ausserhalb der Welt: ungueltig");

  await warte(11000);
  for (let i = 0; i < 40; i++) s.sag(teil(32 + 4 * i, 0, 4, 1));
  let ja = 0, oft = 0;
  for (let i = 0; i < 40; i++) {
    const m = await s.lies();
    if (m.nr) ja++;
    else if (m.fehler === "zu oft") oft++;
  }
  // Erwartung an die Grenzen vom 20.12.2026 (teileStoss 30, teileJeSekunde 6): Nach elf Sekunden ist der Stoss wieder
  // voll (30), von den 40 auf einmal muessen also mindestens etwa 10 als "zu oft" abgewiesen werden. Wie viele genau
  // durchkommen, haengt davon ab, wie lange die Verarbeitung dauert (je Sekunde kommen 6 wieder dazu). Darum hier nur:
  // Der Grossteil geht durch (kein Ueberbremsen), aber nicht alles (die Bremse wirkt), und jedes Teil bekam eine Antwort.
  pruefe(ja >= 25 && oft >= 1 && ja + oft === 40, `40 Teile auf einmal: ${ja} angenommen, ${oft} zu oft`);

  console.log("Bestand");
  const gesamt = 3 + ja;   // zwei Teile vorher, dazu der Block des Block-Atlas, dazu die angenommenen
  await warte(3500);
  const spaet = await zuseher();
  pruefe(spaet.bestand.length === gesamt && spaet.stand === gesamt, `wer spaeter kommt, bekommt alle ${gesamt} Teile (hat ${spaet.bestand.length})`);
  const rest2 = await zuseher(spaet.e + "." + (gesamt - 3) + "." + spaet.r);
  pruefe(rest2.bestand.length === 3, `wer schon fast alles hat, bekommt nur die letzten 3 (hat ${rest2.bestand.length})`);
  console.log("  ... 20 s Ruhe, dann noch einmal (Server darf inzwischen schlafen)");
  await warte(20000);
  const nachRuhe = await zuseher();
  pruefe(nachRuhe.bestand.length === gesamt, `nach der Ruhe ist der Bestand noch da (${nachRuhe.bestand.length})`);

  console.log("Aufraeumen");
  pruefe(await leeren(), "Testkarte wieder leeren");
  const zuletzt = await zuseher();
  pruefe(zuletzt.bestand.length === 0, "danach ist nichts mehr da");
  for (const v of [eins, zwei, spaet, rest2, nachRuhe, zuletzt, s]) v.ws.close();
  console.log(fehler ? `\n${fehler} FEHLER` : "\nalles gut");
  await warte(300);
  process.exit(fehler ? 1 : 0);
}
