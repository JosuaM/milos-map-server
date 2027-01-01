// Verwaltung fuer den Betreiber: wer hat gemeldet, sperren, zuruecknehmen, Gebiete ausblenden, neuer Verbindungsschluessel.
//
//   POST https://<host>/<karte>/verwalten   Authorization: Bearer <SCHLUESSEL_BETREIBER>   (alle Befehle)
//        oder Bearer <Web-Ticket|Kanaltoken> von Besitzer oder Team, mit denselben Rechten wie im Spiel (worker.js, verwalten)
//   {"was":"objekt","aktion":...,"typ":...,"objektId","rev","daten"}   Wegpunkte, Aufgaben und Co. ueber denselben Weg (OBJEKTE.md)
//   {"was":"stand"}                                        <- Spieler, letzte Aenderungen, Sperren, Gebiete
//   {"was":"sperren"|"entsperren"|"zuruecknehmen","uuid":"<32 hex>"}
//   {"was":"ausblenden","dim":"overworld","x1":,"z1":,"x2":,"z2":,"name":"","modus":"pausieren"|"karte"|"alles"}
//        Vorgabe "karte" (OBJEKTE.md, "Loeschzone")                             {"was":"einblenden","id":N}
//   {"was":"weiter"}                                       Zuruecknehmen oder Ausblenden weiterfuehren, solange "offen" > 0 ist
//   {"was":"schluessel"}                                   <- {"zeile":"https://<host>/<karte>/#<neu>"}, der alte gilt nicht mehr
//   {"was":"welten_setzen","welten":[...]}                 welche Welten und Gebiete auf die Karte duerfen (Format: welten.js), null = wieder die Vorgabe
//   {"was":"besitzer","uuid":"<32 hex>"}                   die Besitzer-UUID der Karte hinterlegen (oder "" zum Entfernen)
//   {"was":"team","uuid"|"name":"..."}                     Team-Mitglied dazu / {"was":"team_weg"}: wieder raus
//   {"was":"entdecken","adresse":"...","kennung":"...","an":true,"ip":"..."}   diese Welt oeffentlich zum automatischen Beitritt anbieten (oder wieder nicht)
// Etappe 3 (OBJEKTE.md):
//   {"was":"mitglied","uuid"|"name":"...","discord":"<ID>","discordName":"","basis":""}   Spieler als Mitglied eintragen, mit discord:
//                                      Webanmeldung verbinden. Nur genannte Felder aendern sich; discord nur mitschicken, wenn er sich aendert.
//   {"was":"personen"}                 alle bekannten Spieler mit Discord und Basis (Team)
//   {"was":"galerie"}                  <- Ordner und alle Spielerfotos (galerie.js, Team)
//   {"was":"galerie_ordner","aktion":"anlegen"|"umbenennen"|"loeschen","ordner","titel"}
//   {"was":"galerie_ablegen","foto":"<id>","ordner":"<id>"|null}
//   {"was":"mitglied_weg","uuid"}      {"was":"helfer","uuid"|"name","an":true|false}
//   {"was":"webleser"}                 wer ohne Verknuepfung liest        {"was":"webleser_ablehnen","discord":"<ID>","an":true|false}
//   {"was":"audit"}                    Moderations- und Rechtevorgaenge (Besitzer und Betreiber)
//   {"was":"einsichten"}               wer im Team wessen Verlauf oder Postfach angesehen hat (Besitzer und Betreiber)
//   {"was":"sicherung"}                nur Betreiber: Verwaltung, Protokoll und alle Objekte als JSON
//   {"was":"migration","teil":"sperrzonen"|"wegpunkte"|"aufgaben","trocken":true}   nur Betreiber (migration.js)
//
// Rechte im Spiel (worker.js, "verwalten" ueber die Senden-Verbindung): Die Karte hat einen Besitzer (v.besitzer) und ein
// Team (v.team, uuid -> name). Der Besitzer darf alles bis auf "besitzer", "alter", "sicherung" und "migration"; das Team darf
// stand, verkehr, sperren, entsperren, zuruecknehmen, ausblenden, einblenden, welten_setzen, weiter, lobby, mitglied, mitglied_weg,
// helfer, webleser und webleser_ablehnen - aber nichts an Besitzer oder Team (auch nicht deren Webverknuepfung).
// Nur der Besitzer darf ausserdem entdecken, audit und einsichten.
//
// Zuruecknehmen und Ausblenden sind dasselbe: ein Auftrag, der Spalten loescht (eines Spielers oder in einem Rechteck), zuerst aus
// den noch nicht eingebauten Teilen, dann Kachel fuer Kachel aus R2 samt alter Fassungen. Zusehende bekommen nichts aus einem
// ausgeblendeten Gebiet: Neues wird bei der Annahme verworfen, Kacheln mit offenem Auftrag werden nicht genannt.
// Danach steigt r, und alle offenen Karten laden von vorn.
import { STUNDE0, ALT, ENTFERNT } from "./alter.js";
import { migrieren } from "./migration.js";
import { zeile } from "./objekte/typen.js";
import { Voll } from "./einbau.js";
import { abdruck, auspacken, hex, packen, verbinden } from "./bytes.js";
import { ohneHoehle, trifft, zusammen, imBereich, pausiert } from "./hoehlen.js";
import { finden, lobbyEingabe, ohnePort, pruefen as weltenPruefen, wirksam, projektFlaechen, zielDim } from "./welten.js";

const GRENZEN = { verlauf: 300, spieler: 2000, gebiete: 200, kachelnJeSchritt: 4, team: 25, zugaenge: 1000, zugaengeJeSpieler: 3, mitglieder: 500, helfer: 100,
  altdatenSeite: 2048, altdatenKopieMs: 48 * 3600000 };
// Was davon steht im Audit (Vertrag Etappe 3, 10.7).
const BLOCKGRUPPEN = ["chests", "signs", "banners", "heads", "switches"];
const AUDIT = new Set(["bloecke_aus", "besitzer", "team", "team_weg", "sperren", "entsperren", "zuruecknehmen", "ausblenden", "einblenden", "welten_setzen", "schluessel",
  "altdaten", "mitglied", "mitglied_weg", "helfer", "webleser_ablehnen", "migration", "sicherung"]);
const WIEDER = { fehler: 60000, voll: 6 * 3600000 };
export const MODI = ["pausieren", "karte", "alles"];
// Ueber "verwalten": nur was zur Karte gehoert. Postfach, Verlauf, Tod und Zeit bleiben auf ihren eigenen Wegen.
const OBJEKT_ARTEN = ["waypoint_set", "waypoint", "task", "notice", "event", "zone", "drawing", "board", "foto", "area"];
const OBJEKT_AKTIONEN = ["lesen", "anlegen", "aendern", "loeschen", "abhaken", "freigeben", "blob_anbieten", "einladen", "ausladen"];
const OBJEKT_STATUS = { kein_recht: 403, nicht_gefunden: 404, konflikt: 409, rate: 429 };

const enc = new TextEncoder(), dec = new TextDecoder();

// Eine wirklich numerische Adresse (v4 oder v6), wie sie das Spiel beim Verbinden meldet.
function ipGueltig(ip) {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  return !!ip && ((v4 && v4.slice(1).every((n) => Number(n) <= 255)) || (/^[0-9a-f:]{2,64}$/.test(ip) && ip.includes(":")));
}

// Traegt eine Serveradresse und die wirklich verbundene Netzadresse in das Entdecken-Angebot einer Welt ein (nur fehlende).
// Die Listen koennen mit der Zeit voller alter Netzadressen laufen (Anschluss mit wechselnder Adresse): ist eine voll,
// faellt die aelteste heraus, denn die neue ist die, die gerade wirklich erreichbar war (Grenzen wie in welten.js).
function entdeckenEintrag(ziel, adresse, ip) {
  ziel.server ??= [];
  ziel.ips ??= [];
  const hinein = (liste, wert, grenze) => {
    if (!wert || liste.includes(wert)) return;
    while (liste.length >= grenze) liste.shift();
    liste.push(wert);
  };
  const alsIp = ipGueltig(adresse);
  hinein(ziel.server, alsIp ? "" : adresse, 10);
  hinein(ziel.ips, alsIp ? adresse : "", 20);
  hinein(ziel.ips, ip, 20);
}

export const KOPFZEILEN = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};
export const antwort = (daten, status = 200) => new Response(JSON.stringify(daten), { status, headers: { ...KOPFZEILEN, "Content-Type": "application/json" } });

// Nimmt aus dem Koerper eines Teils heraus, was weg(dim, x, z) nennt: true = die ganze Spalte, eine Liste [von, bis] = nur die
// Boeden in diesen Hoehen (die Spalte bleibt und ueberschreibt so auch den Bestand). Zurueck: null, wenn nichts darunter ist.
export function ohne(dims, koerper, weg) {
  const geleert = koerper.slice();
  let boeden = false;
  const sicht = new DataView(koerper.buffer, koerper.byteOffset);
  const stuecke = [], neueDims = [];
  let o = 0, anders = false;
  for (const [dim, k] of dims) {
    const bleibt = [];
    for (let j = 0; j < k; j++) {
      const t = weg(dim, sicht.getInt32(o + 4 * j, true), sicht.getInt32(o + 4 * (k + j), true));
      if (t === true) continue;
      bleibt.push(j);
      if (!t) continue;
      for (let e = 0; e < 3; e++) {
        const nr = o + 8 * k + 2 * (e * k + j), y = o + 14 * k + 2 * (e * k + j), farbe = o + 20 * k + 4 * (e * k + j);
        if (!sicht.getUint16(nr, true) || !imBereich(t, sicht.getInt16(y, true))) continue;
        geleert.fill(0, nr, nr + 2);
        geleert.fill(0, y, y + 2);
        geleert.fill(0, farbe, farbe + 4);
        boeden = true;
      }
    }
    const m = bleibt.length;
    if (m === k) stuecke.push(geleert.subarray(o, o + 32 * k));
    else {
      anders = true;
      const aus = new Uint8Array(32 * m);
      // Felder eines Teils: x, z (je i32), Nummern (3 x u16), Hoehen (3 x i16), Farben (3 x u32).
      for (const [ab, breite, ebenen] of [[0, 4, 1], [4, 4, 1], [8, 2, 3], [14, 2, 3], [20, 4, 3]]) {
        for (let e = 0; e < ebenen; e++) {
          for (let i = 0; i < m; i++) {
            const von = o + ab * k + breite * (e * k + bleibt[i]);
            aus.set(geleert.subarray(von, von + breite), ab * m + breite * (e * m + i));
          }
        }
      }
      stuecke.push(aus);
    }
    if (m) neueDims.push([dim, m]);
    o += 32 * k;
  }
  return anders || boeden ? { dims: neueDims, koerper: verbinden(stuecke) } : null;
}

export function benutzteTexturen(tex, dims, koerper) {
  if (!tex.length) return tex;
  const sicht = new DataView(koerper.buffer, koerper.byteOffset), da = new Set();
  let o = 0;
  for (const [, k] of dims) {
    for (let j = 0; j < 3 * k; j++) da.add(sicht.getUint16(o + 8 * k + 2 * j, true));
    o += 32 * k;
  }
  return tex.filter((t) => da.has(t[0]));
}

// Die Teile einer Sammelzeile (Format: worker.js, schreiben) ohne die Spalten, fuer die weg(UUID, dim, x, z, Zeit) gilt.
// weg = null: die Teile ganz. Teile nach der Nummer bisNr bleiben unberuehrt.
// Zurueck: daten, anders, bytes (gepackt, was an Teilen bleibt), raus (gepackt, was wegfiel), erste (kleinste Nummer bis bisNr,
// von der etwas bleibt, sonst 0).
export async function filtern(daten, weg, bisNr = Infinity) {
  const alle = new Uint8Array(daten), sicht = new DataView(alle.buffer, alle.byteOffset);
  const stuecke = [];
  let o = 0, anders = false, bytes = 0, raus = 0, erste = 0;
  while (o < alle.length) {
    const nr = sicht.getUint32(o, true), zeit = sicht.getFloat64(o + 4, true);
    const p = o + 29 + alle[o + 28], laenge = sicht.getUint32(p, true), ende = p + 4 + laenge;
    let bleibt = alle.subarray(o, ende), neu = laenge;
    if (nr <= bisNr && !weg) {
      bleibt = null;
    } else if (nr <= bisNr) {
      const uuid = hex(alle.subarray(o + 12, o + 28));
      const roh = await auspacken(alle.subarray(p + 4, ende));
      const kopfLaenge = new DataView(roh.buffer, roh.byteOffset).getUint32(4, true);
      const kopf = JSON.parse(dec.decode(roh.subarray(8, 8 + kopfLaenge)));
      const r = ohne(Object.entries(kopf.n), roh.slice(8 + kopfLaenge), (dim, x, z) => weg(uuid, dim, x, z, zeit));
      if (r && !r.dims.length) {
        bleibt = null;
      } else if (r) {
        const text = enc.encode(JSON.stringify({ tex: benutzteTexturen(kopf.tex, r.dims, r.koerper), n: Object.fromEntries(r.dims) }));
        const vorn = new Uint8Array(8);
        vorn.set([0x53, 0x32, 0x36, 0x4c]);
        new DataView(vorn.buffer).setUint32(4, text.length, true);
        const teil = await packen(verbinden([vorn, text, r.koerper]));
        const davor = alle.slice(o, p + 4);
        new DataView(davor.buffer).setUint32(p - o, teil.length, true);
        bleibt = verbinden([davor, teil]);
        neu = teil.length;
        anders = true;
      }
    }
    if (bleibt) {
      stuecke.push(bleibt);
      bytes += neu;
      raus += laenge - neu;
      if (nr <= bisNr && !erste) erste = nr;
    } else {
      raus += laenge;
      anders = true;
    }
    o = ende;
  }
  return { daten: anders ? verbinden(stuecke) : alle, anders, bytes, raus, erste };
}

const imRechteck = (g, dim, x, z) => ohneHoehle(dim) === g.dim && x >= g.x1 && x <= g.x2 && z >= g.z1 && z <= g.z2;
const darin = (g, dim, x, z) => imRechteck(g, dim, x, z) && trifft(g, dim);
const wegFuer = (auftrag) => auftrag.gebiet
  ? (uuid, dim, x, z) => darin(auftrag.gebiet, dim, x, z)
  : (uuid) => uuid === auftrag.uuid;

const frisch = (r) => ({ r, schluessel: "", besitzer: "", bloeckeAus: [], team: {}, sperren: {}, gebiete: [], auftraege: [], naechste: 1 });

export class Verwaltung {
  constructor(karte) {
    this.k = karte;
    this.sql = karte.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS verwaltung (id INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS protokoll (id INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    const lesen = (tabelle) => {
      const z = this.sql.exec(`SELECT daten FROM ${tabelle} WHERE id = 1`).toArray()[0];
      return z ? JSON.parse(z.daten) : null;
    };
    this.v = lesen("verwaltung") || frisch(0);
    this.p = lesen("protokoll") || { spieler: {}, verlauf: [] };
    this.protokollNeu = false;
    this.lauf = null;
    // Bis 0.43.0 blieben beim Ausblenden die Hoehlen stehen: die vorhandenen Gebiete einmal nachraeumen.
    if (!this.v.hoehlenNach) {
      this.v.hoehlenNach = true;
      for (const gebiet of this.v.gebiete) if (!pausiert(gebiet)) this.v.auftraege.push({ gebiet, teile: true, offen: [], wartet: 0, fehler: "" });
    }
  }

  speichern() {
    this.sql.exec("INSERT OR REPLACE INTO verwaltung VALUES (1, ?)", JSON.stringify(this.v));
  }

  // Laeuft mit dem gebuendelten Schreiben der Teile mit: eine Zeile mehr, keine eigenen Weckzeiten.
  protokollSpeichern() {
    if (!this.protokollNeu) return;
    this.sql.exec("INSERT OR REPLACE INTO protokoll VALUES (1, ?)", JSON.stringify(this.p));
    this.protokollNeu = false;
  }

  // Die Welten dieser Karte: was der Betreiber eingetragen hat, sonst die Vorgabe aus WELTEN. null: Die Karte nimmt alles an.
  welten(karte) {
    const eigene = this.v.welten, vorgabe = this.vorgabeWelten(karte);
    if (!eigene) return vorgabe;
    return eigene.map((w) => {
      if (w.entdecken !== undefined) return w;
      const alt = (vorgabe || []).find((v) => v.id === w.id ||
        (v.praefix === w.praefix && v.kennung === w.kennung && v.adressen.some((a) => w.adressen.includes(a))));
      if (!alt) return w;
      return { ...w,
        server: w.server ?? alt.server ?? [],
        ips: w.ips ?? alt.ips ?? [],
        entdecken: w.entdecken ?? (alt.entdecken === true) };
    });
  }

  lobbys(karte) {
    return { ...JSON.parse(this.k.env.LOBBYS || "{}")[karte], ...this.v.lobbys };
  }

  lobbySetzen(karte, eingabe) {
    return this.k.reihe(() => {
      const r = this.lobbyEintragen(karte, eingabe);
      return antwort(r.daten, r.status || 200);
    });
  }

  lobbyEintragen(karte, eingabe) {
    const lobby = lobbyEingabe(this.gebiete(karte), eingabe);
    if (!lobby) return { status: 400, daten: { fehler: "Server oder Welt unbekannt" } };
    this.v.lobbys = { ...this.v.lobbys, [lobby.adresse]: lobby.kennung };
    this.speichern();
    this.trennen(() => true, 1012, "Gebiete neu");
    return { daten: { ok: true } };
  }

  // Discord-Rolle Admin, Mod oder Supporter, erkannt an der Minecraft-UUID aus der Mitgliederliste (gilt auch im Spiel).
  istStab(uuid) {
    return !!uuid && !!this.k.kanal.liste?.stab?.has(uuid);
  }

  // Wer darf die Karte verwalten: der Besitzer (v.besitzer) und sein Team (v.team). null: ein normaler Spieler.
  rolle(uuid) {
    if (this.v.besitzer && uuid === this.v.besitzer) return "besitzer";
    if (this.v.team && Object.hasOwn(this.v.team, uuid)) return "team";
    return null;
  }

  // Die Rolle zu einem Ausweis: Besitzer und Team der Karte; die Discord-Rollen Admin, Mod und Supporter duerfen alles.
  rolleVon(wer) {
    if (wer.stab || this.istStab(wer.uuid)) return "betreiber";
    return (wer.uuid && this.rolle(wer.uuid)) || null;
  }

  // Ein persoenlicher Schluessel aus dem automatischen Beitritt. Gespeichert wird nur sein Abdruck, zusammen mit der UUID,
  // fuer die er ausgestellt wurde. Zurueck: der Schluessel selbst, nur dieses eine Mal.
  async beitrittsSchluessel(uuid) {
    const neu = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const hash = await abdruck(neu);
    await this.k.reihe(() => {
      this.v.zugaenge ??= {};
      // Mehrere Geraete (PC und Laptop) haben je einen eigenen Schluessel; der aelteste macht dem neuen Platz.
      const eigene = Object.entries(this.v.zugaenge).filter(([, z]) => z.uuid === uuid).sort((a, b) => (b[1].zeit || 0) - (a[1].zeit || 0));
      for (const [alt] of eigene.slice(GRENZEN.zugaengeJeSpieler - 1)) delete this.v.zugaenge[alt];
      const hashes = Object.entries(this.v.zugaenge);
      if (hashes.length >= GRENZEN.zugaenge) {
        const aelteste = hashes.reduce((a, b) => ((a[1].zeit || 0) <= (b[1].zeit || 0) ? a : b))[0];
        delete this.v.zugaenge[aelteste];
      }
      this.v.zugaenge[hash] = { uuid, zeit: Date.now() };
      this.speichern();
    });
    return neu;
  }

  hatZugang(uuid) {
    return Object.values(this.v.zugaenge || {}).some((z) => z.uuid === uuid);
  }

  zugangZu(hash) {
    return this.v.zugaenge?.[hash]?.uuid || null;
  }

  // Die Welt, in der der Besitzer gerade steht, fuer die oeffentliche Verbindungssuche freigeben oder wieder herausnehmen.
  // Dabei aendert sich nichts daran, welche Welt Chunks senden darf: "server" und "ips" gelten nur fuer GET /entdecken.
  entdeckenEintragen(karte, m) {
    const adresse = ohnePort(m.adresse), kennung = String(m.kennung ?? "");
    if (!adresse || adresse.length > 120 || /[\s/]/.test(adresse) || kennung.length > 120 ||
        !/^-?\d+\|-?\d+\|\d+\|-?\d+,-?\d+(?:\|[a-z0-9_.-]+:[a-z0-9_./-]+)?$/.test(kennung)) {
      return { status: 400, daten: { fehler: "Server oder Welt unbekannt" } };
    }
    const ip = String(m.ip ?? "").trim().toLowerCase();
    const liste = this.welten(karte);
    const welt = liste && finden(liste, { adresse, kennung });
    if (!welt) return { status: 400, daten: { fehler: "Server oder Welt unbekannt" } };
    const kopie = JSON.parse(JSON.stringify(liste));
    const ziel = kopie.find((w) => w.id === welt.id);
    ziel.entdecken = m.an !== false;
    // Von Hand abgeschaltet gilt dauerhaft: Die Automatik beim Verbinden nimmt die Welt dann nicht wieder auf,
    // bis sie von Hand wieder angeschaltet wird.
    if (ziel.entdecken) delete ziel.entdecken_aus;
    else ziel.entdecken_aus = true;
    if (ziel.entdecken) entdeckenEintrag(ziel, adresse, ipGueltig(ip) ? ip : "");
    const sauber = weltenPruefen(kopie);
    if (!sauber) {
      console.error("Entdecken ungueltig:", JSON.stringify(kopie));
      return { status: 400, daten: { fehler: "ungueltig" } };
    }
    this.v.welten = sauber;
    this.speichern();
    const fertig = sauber.find((w) => w.id === welt.id);
    return { daten: { ok: true, entdecken: fertig.entdecken, server: fertig.server || [], ips: fertig.ips || [] } };
  }

  // Das automatische Eintragen beim Verbinden des Besitzers (worker.js, nach dem Ausweis): Die Welt wird zum automatischen
  // Beitritt angeboten und die wirklich benutzte Adresse ist eingetragen, ohne dass einmal /map team discover on noetig ist.
  // Nur der Besitzer loest das aus, und nie fuer eine Welt, die er von Hand abgeschaltet hat (entdecken_aus).
  entdeckenAuto(karte, uuid, gemeldet) {
    if (this.rolle(uuid) !== "besitzer" || !gemeldet || typeof gemeldet !== "object") return;
    const adresse = ohnePort(gemeldet.adresse);
    if (!adresse || adresse.length > 120 || /[\s/]/.test(adresse)) return;
    const liste = this.welten(karte);
    const welt = liste && finden(liste, gemeldet);
    if (!welt || welt.entdecken_aus === true) return;
    const kopie = JSON.parse(JSON.stringify(liste));
    const ziel = kopie.find((w) => w.id === welt.id);
    const vorher = JSON.stringify([ziel.entdecken, ziel.server, ziel.ips]);
    ziel.entdecken = true;
    const gemeldeteIp = String(gemeldet.ip ?? "").trim().toLowerCase();
    entdeckenEintrag(ziel, adresse, ipGueltig(gemeldeteIp) ? gemeldeteIp : "");
    if (JSON.stringify([ziel.entdecken, ziel.server, ziel.ips]) === vorher) return;
    const sauber = weltenPruefen(kopie);
    if (!sauber) {
      console.error("Entdecken automatisch ungueltig:", JSON.stringify(kopie));
      return;
    }
    this.v.welten = sauber;
    this.speichern();
  }

  // UUID aus dem Befehl, oder ein Name. Namen melden die Clients selbst: Tragen ihn zwei Konten (etwa eines, das sich wie ein
  // Mitglied nennt), wird nicht geraten, sonst bekaeme das falsche die Rechte. Dann geht nur die UUID.
  zielUuid(m) {
    if (typeof m?.uuid === "string" && /^[0-9a-f]{32}$/.test(m.uuid)) return m.uuid;
    if (typeof m?.name !== "string") return null;
    const name = m.name.toLowerCase(), passt = new Set();
    const nimm = (uuid, n) => { if (typeof n === "string" && n.toLowerCase() === name) passt.add(uuid); };
    for (const [uuid, s] of Object.entries(this.p.spieler)) nimm(uuid, s.name);
    for (const [uuid, s] of Object.entries(this.v.sperren)) nimm(uuid, s.name);
    for (const [uuid, s] of Object.entries(this.v.mitglieder || {})) nimm(uuid, s.name);
    for (const [uuid, s] of this.k.kanal.liste?.personen || []) nimm(uuid, s.name);
    return passt.size === 1 ? [...passt][0] : null;
  }

  // Befehle aus dem Spiel (worker.js schickt {"verwalten":{id, was, ...}} einer angemeldeten Senden-Verbindung hierher).
  // Antwort: {id, ...}, fehler oder die Daten des Befehls.
  async ingame(uuid, m, karte, host) {
    const id = Number.isSafeInteger(m?.id) ? m.id : 0;
    const r = await this.mitRecht(uuid, m, karte, host);
    return { id, ...r.daten };
  }

  // Was Besitzer und Team duerfen, im Spiel wie im Web. Das Team darf nichts an Besitzer und Team.
  // Laeuft schon in der Reihe (Nachricht bzw. anfrage). name: falls der Spieler noch nie gesendet hat.
  async mitRecht(uuid, m, karte, host, name = "", stab = null) {
    // Stab darf alles wie der Betreiber, aus dem Spiel wie im Web.
    await this.k.kanal.listeHolen();
    if (!stab && this.istStab(uuid)) {
      return this.befehl(m, karte, host, true, { art: "minecraft", id: uuid, name: this.p.spieler[uuid]?.name || name, rolle: "betreiber" });
    }
    const rolle = stab ? this.rolleVon(stab) : this.rolle(uuid);
    const was = typeof m?.was === "string" ? m.was : "";
    const TEAM = new Set(["stand", "verkehr", "sperren", "entsperren", "zuruecknehmen", "ausblenden", "einblenden", "altdaten", "welten_setzen", "weiter", "lobby", "mitglied", "mitglied_weg", "helfer", "webleser", "webleser_ablehnen", "personen", "galerie", "galerie_ordner", "galerie_ablegen"]);
    TEAM.add("namen_pruefen");
    const darf = rolle === "besitzer" ? TEAM.has(was) || ["team", "team_weg", "schluessel", "entdecken", "audit", "einsichten", "bloecke_aus"].includes(was) : rolle === "team" && TEAM.has(was);
    const nein = { status: 403, daten: { fehler: "kein Recht" } };
    if (!darf) return nein;
    if (typeof m.name === "string") await this.k.kanal.listeHolen();
    const ziel = this.zielUuid(m);
    if (rolle !== "besitzer" && ["sperren", "zuruecknehmen", "entsperren", "mitglied", "mitglied_weg", "helfer"].includes(was) && ziel && (this.rolle(ziel) || this.istStab(ziel))) {
      return nein;
    }
    const wer = uuid ? { art: "minecraft", id: uuid, name: this.p.spieler[uuid]?.name || name, rolle } : { art: "discord", id: stab.discord, name, rolle };
    return this.befehl(m, karte, host, true, wer);
  }

  vorgabeWelten(karte) {
    this.vorgabe ??= weltenPruefen(JSON.parse(this.k.env.WELTEN || "{}")[karte]);
    return this.vorgabe;
  }

  // Die Gebiete, nach denen Mod und Server wirklich gehen (welten.js). Haben sie sich geaendert, etwa durch eine neue Vorgabe,
  // gilt der Abgleich nicht mehr: Was ausserhalb der alten Gebiete lag, wird dann wieder verlangt. Verbundene Mods werden getrennt,
  // damit sie die neuen Gebiete sofort holen (sonst erst nach 10 Minuten, und bis dahin gemeldete Chunks gaelten als vollstaendig).
  gebiete(karte) {
    const liste = wirksam(this.welten(karte), this.vorgabeWelten(karte), this.projekte());
    const zeichen = JSON.stringify([2, liste && liste.map((w) => [w.praefix, w.gebiete.map((g) => [g.dim, g.x1, g.z1, g.x2, g.z2, g.hoehe])])]);
    if (zeichen !== this.v.gebieteStand) {
      this.k.abgleich.vergessen();
      const erstmals = this.v.gebieteStand === undefined;
      this.v.gebieteStand = zeichen;
      this.speichern();
      // Nur Angemeldete: Wer sich gerade erst anmeldet, bekommt ohnehin die neuen Gebiete.
      if (!erstmals) this.trennen((b) => b.schritt === 2, 1012, "Gebiete neu");
    }
    return liste;
  }

  // Die Projektflaechen der Karte (welten.js), gemerkt bis sich ein Objekt aendert.
  projekte() {
    const ablage = this.k.kanal?.ablage;
    if (!ablage) return [];
    if (this.projektStand !== ablage.stand) {
      this.projektStand = ablage.stand;
      this.projektListe = projektFlaechen(ablage.lebende("area"));
    }
    return this.projektListe;
  }

  // Die Flaechen, die Besucher nicht sehen: Projektflaechen, die ausgeschaltet sind, unter den Namen ihrer Dimensionen.
  verborgeneFlaechen(karte) {
    const welten = this.welten(karte) || [];
    return this.projekte().filter((p) => !p.sichtbar).flatMap((p) => {
      const w = welten.find((x) => x.id === p.welt);
      if (!w) return [];
      return [{ name: p.name, dim: zielDim(w, "overworld"), x1: p.x1, z1: p.z1, x2: p.x2, z2: p.z2 },
        { name: p.name, dim: zielDim(w, "nether"), x1: Math.floor(p.x1 / 8), z1: Math.floor(p.z1 / 8), x2: Math.floor(p.x2 / 8), z2: Math.floor(p.z2 / 8) }];
    });
  }

  // Der Gruss fuer Besucher: ohne Kacheln (256 x 256 Bloecke), die nur eine ausgeschaltete Projektflaeche zeigen.
  fuerBesucher(karte, gruss) {
    const aus = this.verborgeneFlaechen(karte);
    if (!aus.length) return gruss;
    const offen = (this.gebiete(karte) || []).flatMap((w) => w.gebiete.map((g) => ({ ...g, dim: zielDim(w, g.dim) })));
    const trifft = (liste, dim, x, z) => liste.some((g) => g.dim === dim && x <= g.x2 && x + 255 >= g.x1 && z <= g.z2 && z + 255 >= g.z1);
    const k = {};
    for (const [dim, kacheln] of Object.entries(gruss.k)) {
      k[dim] = Object.fromEntries(Object.entries(kacheln).filter(([name]) => {
        const [x, z] = name.split("_").map((n) => Number(n) * 256);
        return !trifft(aus, dim, x, z) || trifft(offen, dim, x, z);
      }));
    }
    // Die Namen: damit die Webseite auch deren Karte im Menue weglaesst.
    return { ...gruss, k, ausgeblendet: [...new Set(aus.map((f) => f.name))] };
  }

  gesperrt(uuid) {
    return Object.hasOwn(this.v.sperren, uuid);
  }

  // neu: auch Pausiertes zaehlt (Live-Orte sind immer etwas Neues).
  verborgen(dim, x, z, neu = false) {
    return this.v.gebiete.some((g) => (neu || !pausiert(g)) && imRechteck(g, dim, x, z));   // Orte und Biome: jede Zone ganz
  }

  // Ein angenommenes Teil ohne alles aus ausgeblendeten Gebieten. null: Es bleibt nichts uebrig.
  sichtbar(tex, dims, koerper) {
    const gebiete = this.v.gebiete;
    if (!gebiete.length) return { tex, dims, koerper };
    const r = ohne(dims, koerper, (dim, x, z) => zusammen(gebiete.map((g) => darin(g, dim, x, z))));
    if (!r) return { tex, dims, koerper };
    return r.dims.length ? { tex: benutzteTexturen(tex, r.dims, r.koerper), ...r } : null;
  }

  // Wann die Mod dieses Spielers zuletzt verbunden war (fuer den Hinweis "Mod verbinden" am Konto der Webseite).
  modGesehen(uuid) {
    const jetzt = Date.now();
    if (jetzt - (this.p.mod?.[uuid] || 0) < 3_600_000) return;   // hoechstens eine Zeile je Stunde
    (this.p.mod ||= {})[uuid] = jetzt;
    this.protokollNeu = true;
    this.protokollSpeichern();
  }

  modZuletzt(uuid) {
    return Math.max(this.p.mod?.[uuid] || 0, this.p.spieler[uuid]?.zuletzt || 0);
  }

  merken(uuid, name, zeit, dims, koerper) {
    const p = this.p, sicht = new DataView(koerper.buffer, koerper.byteOffset);
    let o = 0;
    for (const [dim, k] of dims) {
      const x = sicht.getInt32(o, true), z = sicht.getInt32(o + 4 * k, true);
      const da = p.verlauf.slice(-12).find((e) => e[1] === uuid && e[3] === dim && zeit - e[0] < 120000 && Math.abs(e[4] - x) < 128 && Math.abs(e[5] - z) < 128);
      if (da) { da[0] = zeit; da[2] = name; da[6] += k; }
      else p.verlauf.push([zeit, uuid, name, dim, x, z, k]);
      o += 32 * k;
    }
    if (p.verlauf.length > GRENZEN.verlauf) p.verlauf.splice(0, p.verlauf.length - GRENZEN.verlauf);
    if (!p.spieler[uuid] && Object.keys(p.spieler).length >= GRENZEN.spieler) {
      delete p.spieler[Object.keys(p.spieler).reduce((a, b) => (p.spieler[a].zuletzt <= p.spieler[b].zuletzt ? a : b))];
    }
    p.spieler[uuid] = { name, zuletzt: zeit };
    this.protokollNeu = true;
  }

  // Kacheln, an denen noch ein Auftrag haengt: "dim/x_z". Sie werden Zusehenden nicht genannt.
  offeneKacheln(geschuetzt = false) {
    return new Set(this.v.auftraege.flatMap((a) => (geschuetzt ? a.goffen || [] : a.offen)));
  }

  // true, solange noch ungesaeuberte Teile in der SQLite liegen koennen. Dann wird weder eingebaut noch Bestand verschickt.
  teileOffen() {
    return this.v.auftraege.some((a) => a.teile);
  }

  weckzeit() {
    let zeit = Infinity;
    for (const a of this.v.auftraege) zeit = Math.min(zeit, Math.max(a.wartet, Date.now() + 1000));
    return zeit;
  }

  // Fuehrt den naechsten faelligen Auftrag ein Stueck weiter, nie neben einer Nachricht oder einem Einbau.
  weiter(inReihe = false) {
    if (!this.v.auftraege.length) return Promise.resolve();
    if (inReihe) return this.k.einbau.nacheinander(() => this.schritt());
    this.lauf ??= this.k.reihe(() => this.k.einbau.nacheinander(() => this.schritt())).finally(() => { this.lauf = null; });
    return this.lauf;
  }

  async schritt() {
    const jetzt = Date.now();
    // Teile zuerst, von allen Auftraegen: Solange das offen ist, bekommt niemand Bestand.
    const auftrag = this.v.auftraege.find((a) => a.teile && a.wartet <= jetzt) || this.v.auftraege.find((a) => a.wartet <= jetzt);
    if (!auftrag) return;
    const a = auftrag.altdaten, saubere = [];
    // Nur Xaero: Was in dem Gebiet seither jemand selbst gesehen hat, bleibt.
    const weg = a ? (uuid, dim, x, z) => imRechteck(a, dim, x, z) && (!a.nurXaero || this.k.alter.wert(a.dim, x >> 4, z >> 4) === ALT) : wegFuer(auftrag);
    // Nur Kacheln anfassen, in denen es etwas zu entfernen gibt.
    const nur = a?.nurXaero ? (dim, tx, tz) => { for (let i = 0; i < 256; i++) if (this.k.alter.wert(a.dim, tx * 16 + (i & 15), tz * 16 + (i >> 4)) === ALT) return true; return false; } : null;
    let neu = false;
    // Nur was wirklich gesaeubert wurde, wird wieder verlangt: Vergaesse der Abgleich nach jedem Schritt die ganze Karte, schickten alle
    // Mods immer wieder alles von vorn.
    const sauber = async (einbau, liste) => {
      const [dim, name] = liste[0].split("/"), v = await einbau.kachelSaeubern(liste[0], weg, !!auftrag.gebiet, auftrag.gebiet?.modus !== "karte");
      liste.shift();
      this.k.abgleich.vergessenKachel(dim, ...name.split("_").map(Number));
      this.k.abgleich.speichern();
      if (v) saubere.push([einbau, dim, name, v]);
      this.speichern();
    };
    try {
      if (auftrag.teile) {
        for (const kachel of await this.teileSaeubern(weg)) {
          const [dim, name] = kachel.split("/");
          this.k.abgleich.vergessenKachel(dim, ...name.split("_").map(Number));
        }
        this.k.abgleich.speichern();
        auftrag.offen = this.k.einbau.betroffen(auftrag, nur);
        if (this.k.geinbau.s.name) auftrag.goffen = this.k.geinbau.betroffen(auftrag, nur);
        auftrag.teile = false;
        neu = true;
        this.speichern();
      }
      for (let n = 0; auftrag.offen.length && n < GRENZEN.kachelnJeSchritt; n++) {
        await sauber(this.k.einbau, auftrag.offen);
      }
      // Dann die geschuetzte Schicht.
      for (let n = 0; !auftrag.offen.length && auftrag.goffen?.length && n < GRENZEN.kachelnJeSchritt; n++) {
        await sauber(this.k.geinbau, auftrag.goffen);
      }
      auftrag.wartet = 0;
      auftrag.fehler = "";
      if (!auftrag.offen.length && !auftrag.goffen?.length) {
        if (a) this.vormerken(a);
        this.v.auftraege.splice(this.v.auftraege.indexOf(auftrag), 1);
      }
    } catch (fehler) {
      const voll = fehler instanceof Voll;
      console.error("Verwaltung:", fehler);
      auftrag.wartet = Date.now() + (voll ? WIEDER.voll : WIEDER.fehler);
      auftrag.fehler = voll ? "voll" : String(fehler && fehler.message || fehler);
    }
    // Von vorn faengt nur an, wer zusieht, wenn der Auftrag beginnt: Ab da fehlen ihm die betroffenen Kacheln (offeneKacheln). Jede
    // gesaeuberte kommt danach einzeln dazu.
    if (neu) {
      this.v.r++;
      this.v.gr = (this.v.gr || 0) + 1;
    }
    this.speichern();
    if (neu) this.k.allenVonVorn();
    else if (!this.teileOffen()) {
      for (const einbau of new Set(saubere.map((s) => s[0]))) {
        const k = {}, offen = this.offeneKacheln(einbau !== this.k.einbau);
        for (const [bei, dim, name, v] of saubere) if (bei === einbau && !offen.has(`${dim}/${name}`)) (k[dim] ??= {})[name] = v;
        if (Object.keys(k).length) einbau.nennen(k);
      }
    }
  }

  // Altdaten sind aus den Kacheln: In einem Gebiet bleibt vorgemerkt, dass kein Import sie zurueckbringt; ueberall (ohne Vormerken)
  // darf der naechste Import die Chunks neu fuellen.
  vormerken(a) {
    this.k.alter.je(a.dim, a.x1 >> 4, a.z1 >> 4, a.x2 >> 4, a.z2 >> 4, (cx, cz, wert) =>
      (a.nurXaero ? wert === ALT : wert <= a.ab) ? (a.sperren ? ENTFERNT : 0) : undefined);
    this.k.ctx.storage.transactionSync(() => this.k.alter.speichern());
  }

  // Zurueck: die Kacheln ("dim/x_z"), aus deren wartenden Teilen etwas wegfiel.
  async teileSaeubern(weg) {
    const k = this.k, betroffen = new Set();
    const merkend = (uuid, dim, x, z, zeit) => {
      const raus = weg(uuid, dim, x, z, zeit);
      if (raus) betroffen.add(`${dim}/${x >> 8}_${z >> 8}`);
      return raus;
    };
    k.schreiben();
    for (const [sql, meta] of [[this.sql, k.m], [k.g.sql, k.gm]]) {
      const aendern = [];
      let bytes = 0;
      for (const zeile of sql.exec("SELECT id, daten FROM teile ORDER BY id").toArray()) {
        const r = await filtern(zeile.daten, merkend);
        bytes += r.bytes;
        if (r.anders) aendern.push([zeile.id, r.daten]);
      }
      k.ctx.storage.transactionSync(() => {
        for (const [id, daten] of aendern) {
          if (daten.length) sql.exec("UPDATE teile SET daten = ? WHERE id = ?", daten.buffer, id);
          else sql.exec("DELETE FROM teile WHERE id = ?", id);
        }
        meta.bytes = bytes;
        sql.exec("UPDATE meta SET bytes = ? WHERE id = 1", bytes);
      });
    }
    return betroffen;
  }

  // Nur fuer die Testkarte (leeren). r steigt weiter, damit offene Karten den Wechsel merken.
  leeren() {
    this.v = frisch(this.v.r + 1);
    this.p = { spieler: {}, verlauf: [] };
    this.protokollNeu = false;
    this.speichern();
    this.sql.exec("DELETE FROM protokoll");
  }

  // Schliesst Verbindungen (Mods und Mitglieder), auf deren Anhang passt() zutrifft.
  trennen(passt, code, grund) {
    for (const ws of [...this.k.ctx.getWebSockets("senden"), ...this.k.ctx.getWebSockets("mitglieder")]) {
      const a = ws.deserializeAttachment();
      if (a.weg || !passt(a)) continue;
      ws.serializeAttachment({ ...a, weg: true });
      try { ws.close(code, grund); } catch {}
    }
  }

  // Aus alten Ausblendungen migrierte Sperrzonen: in "stand" weiter unter ihrer alten Nummer, damit "einblenden" sie kennt.
  migrierteZonen(karte) {
    const welten = this.gebiete(karte);
    return this.k.kanal.ablage.lebende("zone").filter((z) => z.daten.alt !== undefined && z.daten.aktiv).map((z) => {
      const welt = welten?.find((w) => w.id === z.welt);
      return { id: z.daten.alt, name: z.daten.name, dim: welt ? zielDim(welt, z.dimension) : z.dimension, x1: z.daten.x1, z1: z.daten.z1, x2: z.daten.x2, z2: z.daten.z2 };
    });
  }

  stand(karte) {
    const p = this.p, da = new Set();
    for (const ws of this.k.ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.uuid && !a.weg) da.add(a.uuid);
    }
    const spieler = Object.entries(p.spieler).map(([uuid, s]) => ({ uuid, name: s.name, zuletzt: s.zuletzt, online: da.has(uuid), gesperrt: this.gesperrt(uuid) }));
    for (const [uuid, s] of Object.entries(this.v.sperren)) {
      if (!p.spieler[uuid]) spieler.push({ uuid, name: s.name, zuletzt: 0, online: false, gesperrt: true });
    }
    spieler.sort((a, b) => b.zuletzt - a.zuletzt);
    return {
      bloeckeAus: this.v.bloeckeAus || [],
      besitzer: this.v.besitzer ? { uuid: this.v.besitzer, name: this.p.spieler[this.v.besitzer]?.name || this.v.team?.[this.v.besitzer] || "" } : null,
      team: Object.entries(this.v.team || {}).map(([uuid, name]) => ({ uuid, name })),
      spieler,
      verlauf: p.verlauf.slice(-120).reverse().map(([zeit, uuid, name, dim, x, z, bloecke]) => ({ zeit, uuid, name, dim, x, z, bloecke })),
      gebiete: [...this.v.gebiete, ...this.migrierteZonen(karte)],
      mitglieder: Object.entries(this.v.mitglieder || {}).map(([uuid, m]) => ({ uuid, ...m })),
      helfer: Object.entries(this.v.helfer || {}).map(([uuid, name]) => ({ uuid, name })),
      welten: this.welten(karte),
      offen: this.v.auftraege.reduce((n, a) => n + Math.max(1, a.offen.length + (a.goffen?.length || 0)), 0),
      wartet: this.v.auftraege.find((a) => a.fehler)?.fehler || "",
    };
  }

  // wer: null = der Betreiber, sonst die Person aus Ticket oder Kanaltoken (kanal.js, ausweis).
  async anfrage(request, karte, wer, roh) {
    let m = null;
    const text = roh ? new TextDecoder().decode(roh) : "";   // worker.js liest nur so viel, wie erlaubt ist
    if (text.length <= (wer ? 65536 : 24 * 1024 * 1024)) try { m = JSON.parse(text); } catch {}
    if (!m || typeof m !== "object" || (text.length > 65536 && m.was !== "migration")) return antwort({ fehler: "ungueltig" }, 400);
    const nein = () => antwort({ fehler: "kein Recht" }, 403);
    // Discord-Rolle Admin, Mod oder Supporter: wie der Betreiber (auch ohne Minecraft-Verknuepfung).
    if (wer?.stab) {
      if (m.was === "objekt") return this.objekt(m, wer, nein);
      const r = await this.befehl(m, karte, new URL(request.url).host, false, { art: "discord", id: wer.discord, name: wer.name, rolle: "betreiber" });
      return antwort(r.status ? r.daten : { ...r.daten, rolle: "betreiber" }, r.status || 200);
    }
    if (wer && !this.rolleVon(wer)) return nein();
    if (m.was === "objekt") return this.objekt(m, wer, nein);
    const host = new URL(request.url).host;
    if (!wer) {
      const r = await this.befehl(m, karte, host);
      return antwort(r.daten, r.status || 200);
    }
    const r = await this.k.reihe(() => this.mitRecht(wer.uuid, m, karte, host, wer.name, wer.stab ? wer : null));
    // rolle: Die Seite zeigt nur, was man auch darf.
    const rolle = this.rolleVon(wer);
    return antwort(r.status ? r.daten : { ...r.daten, ...(rolle ? { rolle } : {}) }, r.status || 200);
  }

  // {"was":"objekt", ...}: dieselben Anfragen und Regeln wie ueber die Verbindungen (objekte/objekte.js).
  objekt(m, wer, nein) {
    if (!OBJEKT_AKTIONEN.includes(m.aktion) || (m.aktion !== "blob_anbieten" && !OBJEKT_ARTEN.includes(m.typ))) return antwort({ fehler: "ungueltig" }, 400);
    const k = this.k;
    return k.reihe(async () => {
      // Die Rolle gilt, wie sie jetzt ist, nicht wie beim Eintreffen.
      if (wer && !this.rolleVon(wer)) return nein();
      const a = !wer ? { rolle: "besitzer", betreiber: true, name: "Betreiber" }
        : wer.stab ? { rolle: "besitzer", betreiber: true, discord: wer.discord, name: wer.name }
          : k.kanal.akteur(wer);
      const r = await k.kanal.ausfuehren(a, m);
      k.kanal.verteilen(r.ereignisse);
      return antwort(r.antwort, r.antwort.ok ? 200 : OBJEKT_STATUS[r.antwort.fehler] || 400);
    });
  }

  // Ein Verwaltungsbefehl: vom Betreiber (HTTP, alle "was") oder aus dem Spiel (ingame, mit Rechten).
  // Zurueck: {status, daten} - fehlt status, ist es 200. Die meisten Befehle antworten mit dem neuen Stand.
  async befehl(m, karte, host, inReihe = false, wer = { art: "betreiber", name: "Betreiber", rolle: "betreiber" }) {
    const r = await this.ausfuehren(m, karte, host, inReihe, wer);
    if (AUDIT.has(m.was) && !r.daten.fehler && !((m.was === "migration" || m.was === "altdaten") && m.trocken !== false)) {
      const { rolle, ...akteur } = wer;
      this.k.kanal.ablage.audit("verwaltung." + m.was, akteur, { uuid: m.uuid || m.name || undefined, discord: m.discord || undefined, teil: m.teil || undefined, id: m.id, modus: m.was === "ausblenden" ? m.modus || "karte" : undefined });
    }
    return r;
  }

  // Die Befehle zu Mitgliedern, Helfern und Weblesern. Zurueck: eine Fehlerantwort oder null (dann folgt der Stand).
  mitgliedschaft(m, uuid, wer) {
    const v = this.v, kanal = this.k.kanal;
    const nein = (fehler) => ({ status: 400, daten: { fehler } });
    if (m.was === "webleser_ablehnen") {
      // Nur eigene Eintraege: "__proto__" traefe sonst das eingebaute Objekt.
      const e = Object.hasOwn(v.webleser || {}, m.discord) ? v.webleser[m.discord] : null;
      if (!e) return nein("unbekannt");
      e.status = m.an === false ? "unverknuepft" : "abgelehnt";
      this.speichern();
      return null;
    }
    if (!uuid) return nein(typeof m.name === "string" ? "Spieler unbekannt" : "ungueltig");
    if (m.basis !== undefined && (typeof m.basis !== "string" || m.basis.length > 80)) return nein("Basis");
    const alt = v.mitglieder?.[uuid];
    const name = (typeof m.name === "string" && /^[A-Za-z0-9_]{1,16}$/.test(m.name) ? m.name : "") ||
      alt?.name || kanal.liste?.personen?.get(uuid)?.name || this.p.spieler[uuid]?.name || "";
    const kennungen = new Set([alt?.discord].filter(Boolean));
    // false: Es aendert sich kein Recht (etwa nur die Basis), dann bleibt die Verbindung stehen.
    let rechteNeu = true;
    if (m.was === "helfer") {
      v.helfer ??= {};
      if (m.an === false) delete v.helfer[uuid];
      else if (Object.keys(v.helfer).length >= GRENZEN.helfer && !v.helfer[uuid]) return nein("zu viele Helfer");
      else v.helfer[uuid] = name;
    } else if (m.was === "mitglied_weg") {
      delete v.mitglieder?.[uuid];
      delete v.helfer?.[uuid];
    } else {
      v.mitglieder ??= {};
      if (!alt && Object.keys(v.mitglieder).length >= GRENZEN.mitglieder) return nein("zu viele Mitglieder");
      const discord = m.discord === undefined ? alt?.discord || "" : String(m.discord);
      if (discord && !/^\d{5,20}$/.test(discord)) return nein("Discord-ID");
      if (m.rolle !== undefined) {
        if (!["team", "helfer", "mitglied"].includes(m.rolle) || uuid === v.besitzer) return nein("Rolle");
        if (wer.rolle === "team" && (m.rolle === "team" || this.rolle(uuid) || this.istStab(uuid))) return { status: 403, daten: { fehler: "kein Recht" } };
        if (m.rolle === "team" && !Object.hasOwn(v.team || {}, uuid) && Object.keys(v.team || {}).length >= GRENZEN.team) return nein("Team ist voll");
        if (m.rolle === "helfer" && !Object.hasOwn(v.helfer || {}, uuid) && Object.keys(v.helfer || {}).length >= GRENZEN.helfer) return nein("zu viele Helfer");
      }
      const basis = m.basis === undefined ? alt?.basis || "" : zeile(m.basis, 80);
      if (discord) {
        // Eine Discord-ID gehoert zu einem Spieler. Vom Besitzer oder Team kann das Team sie nicht wegnehmen.
        const andere = Object.entries(v.mitglieder).filter(([u, e]) => u !== uuid && e.discord === discord);
        if (wer.rolle === "team" && andere.some(([u]) => this.rolle(u))) return { status: 403, daten: { fehler: "kein Recht" } };
        for (const [u, e] of andere) { delete e.discord; delete e.discordName; this.trennen((a) => a.uuid === u, 1012, "Rechte neu"); }
        kennungen.add(discord);
      }
      // Wer die Verknuepfung gesetzt hat, aendert sich nur, wenn sie mitgeschickt wird: Sonst wuerde das Speichern der Basis
      // durch den Besitzer eine vom Team gesetzte Verknuepfung stillschweigend zu seiner machen.
      const von = m.discord === undefined && alt?.von ? alt.von : wer.rolle;
      rechteNeu = !alt || discord !== (alt?.discord || "") || (!!discord && von !== alt?.von);
      const discordName = String(m.discordName ?? (discord === alt?.discord ? alt.discordName : "") ?? "").slice(0, 40);
      v.mitglieder[uuid] = { name, ...(discord ? { discord } : {}), discordName, ...(basis ? { basis } : {}), von };
      if (m.rolle !== undefined) {
        rechteNeu ||= (this.rolle(uuid) || (Object.hasOwn(v.helfer || {}, uuid) ? "helfer" : "mitglied")) !== m.rolle;
        if (m.rolle === "team") {
          (v.team ??= {})[uuid] = name;
          this.verknuepfungPruefen(uuid);
        } else delete v.team?.[uuid];
        if (m.rolle === "helfer") (v.helfer ??= {})[uuid] = name;
        else delete v.helfer?.[uuid];
      }
      // Wer jetzt verknuepft ist, ist kein offener Webleser mehr.
      if (discord && v.webleser?.[discord]) v.webleser[discord].status = "eingetragen";
    }
    this.speichern();
    if (rechteNeu) this.trennen((a) => a.uuid === uuid || (a.discord && kennungen.has(a.discord)), 1012, "Rechte neu");
    return null;
  }

  // Befoerderte verlieren eine Verknuepfung, die das Team gesetzt hat (sonst haette es sich deren Rechte schon vorab geholt).
  verknuepfungPruefen(uuid) {
    const e = this.v.mitglieder?.[uuid];
    if (e?.von !== "team" || !e.discord) return;
    const discord = e.discord;
    delete e.discord;
    delete e.discordName;
    this.trennen((a) => a.discord === discord, 1012, "Rechte neu");
  }

  async ausfuehren(m, karte, host, inReihe, wer) {
    const ungueltig = { status: 400, daten: { fehler: "ungueltig" } };
    const k = this.k;
    if (typeof m.name === "string" && typeof m.uuid !== "string") await k.kanal.listeHolen();
    const uuid = this.zielUuid(m);
    const reihe = (was) => inReihe ? was() : k.reihe(was);

    switch (m.was) {
      case "messung": {
        // Die Zaehler des laufenden Durable Objects. Die Kachel-Leser stehen nicht dabei: Sie laufen im Worker davor, in vielen
        // Instanzen, die das Objekt nicht sieht. Ihre Zahl nennt Cloudflare (R2, Class-B-Zugriffe).
        // Laeuft das Objekt schon lange, sind das brauchbare Durchschnitte; nach dem Aufwachen sind es wenige Ereignisse.
        return { daten: { messung: { ...k.mess, minuten: Math.max(1, Math.round((Date.now() - k.mess.seit) / 60000)) } } };
      }
      case "stand":
        break;
      case "verkehr":
        return { daten: { verkehr: k.verkehr.lesen() } };
      case "alter":
        if (typeof m.dim !== "string" || !/^[a-z_]{1,32}$/.test(m.dim)) return ungueltig;
        return { daten: { stunde0: STUNDE0, regionen: k.alter.lesen(m.dim) } };
      // Blockgruppen, die auf dieser Karte niemand zu sehen bekommt. Nur das Bild: gesendet und gespeichert wird wie sonst.
      case "bloecke_aus": {
        if (!Array.isArray(m.gruppen) || m.gruppen.some((g) => !BLOCKGRUPPEN.includes(g))) return ungueltig;
        this.v.bloeckeAus = BLOCKGRUPPEN.filter((g) => m.gruppen.includes(g));
        this.speichern();
        this.trennen(() => true, 1012, "Einstellungen neu");
        break;
      }
      case "besitzer":
        // Nur ein ausdruecklich leeres uuid-Feld nimmt den Besitzer weg, ein Tippfehler nicht.
        if (!uuid && m.name) return { status: 400, daten: { fehler: "Spieler unbekannt" } };
        if (!uuid && m.uuid !== "") return ungueltig;
        await reihe(() => {
          const vorher = this.v.besitzer;
          this.v.besitzer = uuid || "";
          if (uuid) this.verknuepfungPruefen(uuid);
          this.speichern();
          // Alt wie neu: Die Mod verbindet sich gleich von selbst neu und hat dann das frische Recht.
          for (const wen of new Set([vorher, this.v.besitzer].filter(Boolean))) this.trennen((a) => a.uuid === wen, 1012, "Rechte neu");
        });
        break;
      case "team":
        if (!uuid) return { status: 400, daten: { fehler: typeof m.name === "string" ? "Spieler unbekannt" : "ungueltig" } };
        this.v.team ??= {};
        if (uuid !== this.v.besitzer && !Object.hasOwn(this.v.team, uuid) && Object.keys(this.v.team).length >= GRENZEN.team) return { status: 400, daten: { fehler: "Team ist voll" } };
        await reihe(() => {
          if (uuid !== this.v.besitzer) {
            this.v.team[uuid] = this.p.spieler[uuid]?.name || String(m.name || "").slice(0, 16);
            this.verknuepfungPruefen(uuid);
            this.speichern();
            // 1012: Die Mod verbindet sich gleich von selbst neu und hat dann das frische Recht, ohne erneutes Joinen.
            this.trennen((a) => a.uuid === uuid, 1012, "Rechte neu");
          }
        });
        break;
      case "team_weg":
        if (!uuid) return { status: 400, daten: { fehler: typeof m.name === "string" ? "Spieler unbekannt" : "ungueltig" } };
        await reihe(() => {
          if (this.v.team) delete this.v.team[uuid];
          this.speichern();
          this.trennen((a) => a.uuid === uuid, 1012, "Rechte neu");
        });
        break;
      case "lobby":
        return reihe(() => this.lobbyEintragen(karte, m));
      case "entdecken":
        return reihe(() => this.entdeckenEintragen(karte, m));
      case "sperren":
        if (!uuid) return ungueltig;
        await reihe(() => {
          this.v.sperren[uuid] = { name: this.p.spieler[uuid]?.name || "" };
          this.speichern();
          // 4002: Die Mod hoert dann von selbst auf, statt es immer wieder zu versuchen.
          this.trennen((a) => a.uuid === uuid, 4002, "Ausweis ungueltig: gesperrt");
        });
        break;
      case "entsperren":
        if (!uuid) return ungueltig;
        await reihe(() => {
          delete this.v.sperren[uuid];
          this.speichern();
        });
        break;
      case "zuruecknehmen":
        if (!uuid) return ungueltig;
        await reihe(() => {
          if (!this.v.auftraege.some((a) => a.uuid === uuid && a.teile)) {
            this.v.auftraege.push({ uuid, teile: true, offen: [], wartet: 0, fehler: "" });
            this.k.saeulen?.loeschen({ uuid });
          }
          this.p.verlauf = this.p.verlauf.filter((e) => e[1] !== uuid);
          this.protokollNeu = true;
          this.protokollSpeichern();
          this.speichern();
        });
        if (!inReihe) await this.lauf;
        await this.weiter(inReihe);
        break;
      case "ausblenden": {
        const zahlen = [m.x1, m.z1, m.x2, m.z2];
        if (typeof m.dim !== "string" || !/^[a-z_]{1,32}$/.test(m.dim) || !zahlen.every((n) => Number.isInteger(n) && Math.abs(n) <= 30000000)) return ungueltig;
        if (m.hoehe != null && !([m.hoehe.von, m.hoehe.bis].every((n) => Number.isInteger(n) && Math.abs(n) <= 4096) && m.hoehe.von <= m.hoehe.bis)) return ungueltig;
        // pausieren: nichts Neues mehr. karte (Vorgabe): dazu die jetzigen Kacheln loeschen. alles: dazu jeden alten Stand
        // (Zeitleiste, Geschichte), endgueltig. Gebiete ohne "modus" (vor dieser Fassung angelegt) gelten wie "alles".
        if (m.modus !== undefined && !MODI.includes(m.modus)) return ungueltig;
        if (this.v.gebiete.length >= GRENZEN.gebiete) return { status: 400, daten: { fehler: "zu viele Gebiete" } };
        const modus = m.modus || "karte";
        await reihe(() => {
          const gebiet = { id: this.v.naechste++, name: String(m.name || "").trim().slice(0, 60), dim: m.dim,
            x1: Math.min(m.x1, m.x2), z1: Math.min(m.z1, m.z2), x2: Math.max(m.x1, m.x2), z2: Math.max(m.z1, m.z2), modus,
            ...(m.oberflaeche === false ? { oberflaeche: false } : {}), ...(m.hoehe ? { hoehe: { von: m.hoehe.von, bis: m.hoehe.bis } } : {}) };
          this.v.gebiete.push(gebiet);
          // Pausieren laesst alles Vorhandene, wie es ist: kein Auftrag.
          if (modus !== "pausieren") {
            this.k.saeulen?.loeschen({ gebiet });
            this.v.auftraege.push({ gebiet, teile: true, offen: [], wartet: 0, fehler: "" });
          }
          this.speichern();
        });
        if (!inReihe) await this.lauf;
        await this.weiter(inReihe);
        break;
      }
      // Altdaten entfernen: falsch uebernommene Xaero-Chunks (was "xaero": nie selbst gesehene) oder alles in einem Gebiet. Erst
      // zaehlen (trocken), dann mit der gezaehlten Zahl bestaetigen. Ohne Gebiet: alle Xaero-Chunks der Dimension (nicht fuers Team),
      // ohne Vormerken, damit ein neuer Import sie richtig fuellt.
      case "altdaten": {
        const ecken = [m.x1, m.z1, m.x2, m.z2], ueberall = ecken.every((n) => n === undefined);
        if (typeof m.dim !== "string" || !/^[a-z_]{1,32}$/.test(m.dim) || !["xaero", "alles"].includes(m.umfang)) return ungueltig;
        if (!ueberall && !ecken.every((n) => Number.isInteger(n) && Math.abs(n) <= 30000000)) return ungueltig;
        if (ueberall && m.umfang !== "xaero") return ungueltig;
        if (ueberall && wer.rolle === "team") return { status: 403, daten: { fehler: "kein Recht" } };
        const a = { dim: m.dim, x1: -30000000, z1: -30000000, x2: 30000000, z2: 30000000, nurXaero: m.umfang === "xaero", sperren: !ueberall };
        if (!ueberall) {
          // Auf ganze Chunks: Der Server merkt sich die Herkunft je Chunk.
          Object.assign(a, { x1: Math.min(m.x1, m.x2) >> 4 << 4, z1: Math.min(m.z1, m.z2) >> 4 << 4,
            x2: (Math.max(m.x1, m.x2) >> 4 << 4) + 15, z2: (Math.max(m.z1, m.z2) >> 4 << 4) + 15 });
          if (a.x2 - a.x1 >= GRENZEN.altdatenSeite || a.z2 - a.z1 >= GRENZEN.altdatenSeite) return { status: 400, daten: { fehler: "Gebiet zu gross" } };
        }
        let fehler = null, chunks = 0;
        await reihe(() => {
          k.alter.je(a.dim, a.x1 >> 4, a.z1 >> 4, a.x2 >> 4, a.z2 >> 4, (cx, cz, wert) => { if (a.nurXaero ? wert === ALT : wert !== ENTFERNT) chunks++; });
          if (m.trocken !== false) return;
          if (this.v.auftraege.some((x) => x.altdaten)) fehler = "laeuft schon";
          else if (!Number.isInteger(m.anzahl) || chunks > m.anzahl * 1.1 + 16) fehler = "Zahl hat sich geaendert, bitte neu pruefen";
          // Ohne Weg zurueck wird nichts entfernt: Die Kopie des Betreibers muss frisch sein.
          else if (!k.sicherung.bis(Date.now() - GRENZEN.altdatenKopieMs)) fehler = "keine frische Kopie";
          else {
            a.ab = Math.floor(Date.now() / 3600000) - STUNDE0;
            k.saeulen?.loeschen({ gebiet: a, nur: a.nurXaero ? (x, z) => k.alter.wert(a.dim, x >> 4, z >> 4) === ALT : null });
            this.v.auftraege.push({ altdaten: a, teile: true, offen: [], wartet: 0, fehler: "" });
            this.speichern();
          }
        });
        if (fehler) return { status: 400, daten: { fehler } };
        if (m.trocken !== false) return { daten: { altdaten: { chunks } } };
        if (!inReihe) await this.lauf;
        await this.weiter(inReihe);
        break;
      }
      case "einblenden":
        // Ohne Nummer traefe der Vergleich unten jede Sperrzone ohne alte Nummer.
        if (!Number.isInteger(m.id)) return ungueltig;
        await reihe(() => {
          this.v.gebiete = this.v.gebiete.filter((g) => g.id !== m.id);
          // Migrierte Sperrzonen mit dieser alten Nummer gehen mit.
          const ereignisse = [];
          for (const z of k.kanal.ablage.lebende("zone")) if (z.daten.alt === m.id) k.kanal.objekte.entfernen(z, wer, ereignisse, "einblenden");
          k.kanal.verteilen(ereignisse);
          k.abgleich.vergessen();
          this.speichern();
        });
        break;
      case "welten_setzen": {
        const liste = m.welten === null ? null : weltenPruefen(m.welten);
        if (!liste && m.welten !== null) return ungueltig;
        await reihe(() => {
          if (liste) this.v.welten = liste;
          else delete this.v.welten;
          // Was ein Chunk ausserhalb der alten Gebiete verloren hat, muss neu verlangt werden koennen.
          k.abgleich.vergessen();
          this.speichern();
          this.trennen(() => true, 1012, "Gebiete neu");
        });
        break;
      }
      case "weiter":
        for (const a of this.v.auftraege) a.wartet = 0;
        await this.weiter(inReihe);
        break;
      case "schluessel": {
        const neu = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const hash = await abdruck(neu);
        await reihe(() => {
          this.v.schluessel = hash;
          this.speichern();
          // Wer einen eigenen Schluessel hat, darf weiter teilen: Die Mod naehme "falscher Schluessel" als endgueltig.
          this.trennen((a) => !(a?.uuid && this.hatZugang(a.uuid)), 4001, "falscher Schluessel");
        });
        return { daten: { zeile: `https://${host}/${karte}/#${neu}` } };
      }
      case "mitglied":
      case "mitglied_weg":
      case "helfer":
      case "webleser_ablehnen": {
        await k.kanal.listeHolen();
        let fehler = null;
        await reihe(() => { fehler = this.mitgliedschaft(m, uuid, wer); });
        if (fehler) return fehler;
        break;
      }
      case "galerie":
      case "galerie_ordner":
      case "galerie_ablegen": {
        // Beim Ansehen nebenbei aeltere Bilder zu WebP nachholen.
        try {
          return await reihe(async () => {
            const galerie = k.kanal.galerie;
            if (m.was === "galerie_ordner") galerie.verwalten(m);
            else if (m.was === "galerie_ablegen") galerie.ablegen(m.foto, m.ordner);
            else await k.kanal.blobs.nachholen().catch((e) => console.error("WebP nachholen:", e?.message || e));
            return { daten: { galerie: galerie.stand() } };
          });
        } catch (e) {
          if (!e.code) throw e;
          return { status: 400, daten: { fehler: e.message } };
        }
      }
      case "personen":
      case "namen_pruefen":
        await k.kanal.listeHolen(m.was === "namen_pruefen");
        return { daten: { personen: k.kanal.personen({ rolle: "besitzer" }), discordVorschlaege: k.kanal.discordVorschlaege() } };
      case "webleser":
        return { daten: { webleser: Object.entries(this.v.webleser || {}).map(([discord, e]) => ({ discord, ...e })) } };
      case "audit":
        return { daten: { audit: k.kanal.ablage.auditListe(100) } };
      case "einsichten":
        return { daten: { einsichten: k.kanal.ablage.einsichtListe() } };
      case "sicherung":
        return { daten: { sicherung: { zeit: new Date().toISOString(), karte, verwaltung: this.v, protokoll: this.p,
          objekte: k.sql.exec("SELECT daten FROM objekte").toArray().map((z) => JSON.parse(z.daten)) } } };
      case "migration": {
        k.mess.migration++;
        return reihe(() => migrieren(k, m, karte));
      }
      default:
        return ungueltig;
    }
    if (this.v.auftraege.length) await k.einbau.wecker();
    return { daten: this.stand(karte) };
  }
}
