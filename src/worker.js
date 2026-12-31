// Kartenserver der Gemeinschaftskarte (Cloudflare Worker + Durable Object). Doku: Home, docs/gemeinschaftskarte.md. Protokoll:
//
//   wss://<host>/<karte>/zusehen[?ab=<e>.<nr>.<r>]   ohne Schluessel, nur lesend
//   wss://<host>/<karte>/senden                  Schluessel, dann Ausweis (Spielerzertifikat), dann Aenderungsteile
//
// Senden:  1. -> {"schluessel":"...","p":3}                          <- {"zufall":"<64 hex>"}
//               p = Protokollfassung der Mod (fehlt = 1). Passt sie nicht: Schliessen mit 4005 "Protokoll: mod" (Mod zu alt)
//               oder 4005 "Protokoll: server" (Mod neuer als dieser Server). Es gilt nur p 3 (Mod ab 0.7.0): Die Mod schickt keine
//               Bilder mehr, nur Blocknamen. Aeltere Mods (p 1 und 2) schickten Bilder mit, nach denen die Karte aussah wie das
//               Texturpaket des Ersten, der einen Block meldete; sie werden abgewiesen.
//          2. -> {"uuid","name","ablauf","key","mojang","unterschrift"}   <- {"ok":true,"uuid","name"}
//               ablauf = Ablauf des Zertifikats in ms, key = oeffentlicher Schluessel des Spielers (DER, base64),
//               mojang = publicKeySignatureV2 (base64), unterschrift = SHA256withRSA ueber ausweistext() (base64).
//               Ab p 2 dazu "welt":{"adresse","kennung","ip"?}: wo die Mod gerade ist ("ip" ab Mod 0.19.0: die wirklich verbundene
//               Netzadresse, nur fuer das automatische Entdecken-Angebot des Besitzers). Keine erlaubte Welt: Schliessen mit 4006 "Welt".
//               Angenommen wird nur, was in den Gebieten dieser Welt liegt. Aendert der Betreiber sie: Schliessen mit 1012 "Gebiete neu".
//          3. -> binaer: ein Teil (gzip, Format aus s26map/mod_live.py)  <- {"nr":N}  oder  {"fehler":"zu oft"|"zu gross"|"ungueltig"|"voll"}
//             Abgelehnt: Schliessen mit 4002 "Ausweis ungueltig: <grund>", grund = format, abgelaufen, mojang oder unterschrift.
//             Steht ORIGINALE in wrangler.jsonc und laesst der Betreiber nur die Original-Mod zu (Vorgabe, karten.js), schickt die
//             Mod in 2 dazu "fassung":{"version","beweis"}, beweis = SHA-256(zufall als Text + Bytes der JAR) in hex. Ohne
//             "fassung": Schliessen mit 4005 "Fassung: mod". Kein passender Beweis: 4002 "Ausweis ungueltig: original".
//             Originale gerade nicht lesbar: 1012. Gebraucht nur zum Senden, nicht fuer offene Karten (original.js).
//             Nennt PALETTEN fuer die Karte eine Adresse, steht sie als "palette" in der ok-Antwort: {"ab":20000,"bloecke":[[Name,Flags],...]},
//             die Bloecke, deren Bild die Karte kennt (Nummer = ab + Stelle). Pflege: texturen.mjs der Mod (Home, apps/minecraft-karte).
//             Nennt MODS eine, steht sie als "mod" darin: dort liegt {"version":"1.2.3","link":"https://..."}, die neueste Mod (link freiwillig).
//             "orte":true heisst: Die Mod darf melden, wo sie steht: -> {"ort":{"d","x","z","afk"?}} (hoechstens etwa jede Sekunde, nur bei
//             Bewegung oder Statuswechsel; x, z in Bloecken, auch gebrochen) oder {"ort":null} (nicht mehr zeigen). Ohne Antwort.
//             "afk":true heisst nur: Der Client des Spielers hat seit drei Minuten keine Eingabe oder Kopfbewegung gesehen. Nur innerhalb der Gebiete,
//             nur im Arbeitsspeicher.
//             Steht "verwalten":"besitzer"|"team" in der ok-Antwort, darf diese UUID die Karte im Spiel verwalten:
//             -> {"verwalten":{"id":N,"was":...}}  <- {"verwaltet":{"id":N,...}} (Befehle wie in verwaltung.js).
//          4. -> {"pruefen":...} und {"fertig":...}, wenn die ok-Antwort "abgleich":true sagt: Protokoll oben in abgleich.js.
//             Zu schnell oder in zu vielen Kacheln auf einmal: "zu oft", die Mod versucht es gleich wieder.
//             Spalten, die gerade eben genau so angenommen wurden (mehrere Spieler sehen denselben Block), fallen weg; die Antwort bleibt {"nr":N}.
//             Teil (Kopf): {"tex":[[Nummer, Flags, Blockname, Farbe]], "n":{...}} und danach die Spalten. Nummern bis 39999 sind Bloecke, die die
//             Karte kennt (bis 19999 der Atlas der Grundkarte, ab 20000 der Block-Atlas der Webseite). Ein Block, den die Mod nicht in der
//             Liste fand, bekommt von der Mod eine Nummer von 40000 bis 49999 und steht in "tex" (Name, Flags, Farbe 0..0xFFFFFF);
//             der Server vergibt ihm ab 50000 eine feste Nummer, die Karte zeigt ihn als Farbflaeche, bis er im Block-Atlas steht.
//             Ist die Liste voll, bekommt er ab 60000 (+ Flags) die graue Ersatzflaeche; abgewiesen wird deshalb nichts.
//             Bilder nimmt der Server nie an.
// Zusehen: <- {"e":Epoche,"r":R,"b":N,"k":{Dimension:{"x_z":Stand}}}, dann je Teil binaer: Nummer (u32 LE) + Teil, nach dem Bestand
//          {"stand":N}, danach live. Wo die Spieler gerade sind: <- {"orte":[[Name,Dimension,x,z,afk?],...]} (immer die ganze Liste; x, z gebrochen).
//          Ist etwas neu eingebaut: <- {"e","r","b":N,"k":{nur die neuen Staende}}. Teile bis b stecken in den Kacheln.
//          Neues e oder r heisst: alles von vorher wegwerfen (r steigt, wenn der Betreiber etwas geloescht hat, danach kommt der ganze Bestand).
// Gebiete koennen "hoehe":{"von","bis"} tragen (Querschnitt statt Oberflaeche, nur der Betreiber setzt es, Format in welten.js).
// Welche Welten und Gebiete gelten: GET https://<host>/<karte>/welten mit Authorization: Bearer <Schluessel der Spieler>
//          <- {"welten":[...]}, "welten":null heisst: diese Karte nimmt alles an. Nennt ANSEHEN die Karte, steht "ansehen":{"basis","bloecke"}
//          dabei: wo ihre Grundkarte und der Block-Atlas liegen (fuer die Karte im Spiel). Der Schluessel ist
//          SCHLUESSEL_<KARTE>, sonst SCHLUESSEL_MEMBERS (einer fuer alle Karten).
// Oeffentlich ohne Schluessel: GET https://<host>/karten -> {"karten":[{"id","name"}]} (Registry, src/karten.js)
//          und GET https://<host>/<karte>/info -> {"name","gebiete":[...]} (Namen, Dimensionen, Koordinaten, hoehe;
//          gebiete:null heisst: diese Karte nimmt alles an). Beides fuer den oeffentlichen Kartenbetrachter.
// Automatische Verbindung fuer Mitglieder (src/beitritt.js): GET https://<host>/entdecken -> {"ab","bis","karten":[{id,name,server,ips,mitglieder}]}
//          mit SHA-256-Fingerabdruecken statt Klartext. GET /<karte>/entdecken ist derselbe Stand fuer eine Karte.
//          GET /<karte>/beitritt -> {"zufall"}; POST mit dem dazu unterschriebenen Mojang-Ausweis -> {"zeile"}.
//          Die Zeile enthaelt einen persoenlichen, an die UUID gebundenen Schluessel. Tempo und Lebensdauer in GRENZEN.
// Verwalten (nur mit Betreiber-Schluessel): POST https://<host>/<karte>/verwalten, Befehle oben in verwaltung.js.
//          Und POST https://<host>/karten/verwalten (anlegen, umbenennen, liste) — Karten ohne Deploy (src/karten.js).
//   https://<host>/<karte>/kachel/<dim>/<x>_<z>/<e>-<Stand>   eine eingebaute Kachel (256 x 256 Bloecke), Format in einbau.js
//
// Etappe 3 (Protokoll 4, Objekte, geschuetzte Erkundung, Sperrzonen; Doku OBJEKTE.md, Code kanal.js und objekte/):
//   senden p=4: erste Nachricht {"schluessel","p":4,"objektformat":1}, im Ausweis zusaetzlich "positionen":true|false. Antwort auf
//          ein Teil: {"nr":N,"g":M} (M: Nummer in der geschuetzten Schicht). p=3 bleibt genau wie oben.
//   wss://<host>/<karte>/mitglieder               Ticket oder Kanaltoken als erste Nachricht; Objekte und beide Kartenschichten
//   wss://<host>/<karte>/zusehen?objekte=1        dazu die oeffentlichen Objekte
//   https://<host>/<karte>/geschuetzt/kachel/...  und  /<karte>/blobs[/<id>]  (Authorization: Bearer), /<karte>/dienst
//
// Kosten: nur Gratis-Tarif. Alles hier ist begrenzt (GRENZEN), geschrieben wird gebuendelt.
import { DurableObject } from "cloudflare:workers";
import { neueEpoche, GRENZEN, json, zu } from "./grundlagen.js";
import { Verwaltung } from "./verwaltung.js";
import { Einbau, zweiteSchicht } from "./einbau.js";
import { Abgleich } from "./abgleich.js";
import { Biome } from "./biome.js";
import { Saeulen } from "./saeulen.js";
import { Alter } from "./alter.js";
import { Kanal } from "./kanal.js";
import { Pakete } from "./pakete.js";
import { Kopie } from "./kopie.js";
import { Verkehr } from "./verkehr.js";
import { Verbrauch, STUFEN } from "./verbrauch.js";
import { Sicherung } from "./sicherung.js";
import { istHoehle, ANTEIL } from "./hoehlen.js";
import { darfVoll } from "./objekte/rechte.js";
import { naechsterAblauf } from "./inselbot.js";
import { Karten } from "./karten.js";
import { ausweistext } from "./ausweis.js";
import weiche from "./weiche.js";
import { beitretenMethoden } from "./karte/beitreten.js";
import { anfrageMethoden } from "./karte/anfragen.js";
import { lesewegMethoden } from "./karte/lesewege.js";
import { zugangMethoden } from "./karte/zugang.js";
import { bestandMethoden } from "./karte/bestand.js";
import { nachrichtMethoden } from "./karte/nachrichten.js";
import { ortMethoden } from "./karte/orte.js";
import { aufnehmenMethoden } from "./karte/aufnehmen.js";
import { speicherMethoden } from "./karte/speichern.js";

export { Karten };
export { GRENZEN, ausweistext };
export default weiche;

export class Karte extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Alles geht ueber die zaehlende Huelle: So weiss der Server, wie viel vom Tageskontingent weg ist (verbrauch.js).
    this.verbrauch = new Verbrauch(ctx.storage.sql, env);
    this.stufeGemeldet = 0;
    this.sql = this.verbrauch.zaehlend();
    this.sql.exec("CREATE TABLE IF NOT EXISTS teile (id INTEGER PRIMARY KEY, bis INTEGER NOT NULL, daten BLOB NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS texturen (hash TEXT PRIMARY KEY, nr INTEGER NOT NULL) WITHOUT ROWID");
    // Bis Mod 0.6.0 stand hier der Hash eines mitgebrachten Bildes; heute der eines unbekannten Blocks, dazu seine Farbe.
    if (!this.sql.exec("PRAGMA table_info(texturen)").toArray().some((c) => c.name === "farbe")) this.sql.exec("ALTER TABLE texturen ADD COLUMN farbe INTEGER NOT NULL DEFAULT 0");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, e INTEGER NOT NULL, nr INTEGER NOT NULL, bytes INTEGER NOT NULL, tag TEXT NOT NULL, heute INTEGER NOT NULL)");
    this.m = this.sql.exec("SELECT e, nr, bytes, tag, heute FROM meta WHERE id = 1").toArray()[0];
    if (!this.m) {
      this.m = { e: neueEpoche(), nr: 0, bytes: 0, tag: "", heute: 0 };
      this.sql.exec("INSERT INTO meta VALUES (1, ?, 0, 0, '', 0)", this.m.e);
    }
    this.sicherung = new Sicherung(this);  // Altes erst weg, wenn kopiert (sicherung.js)
    this.verw = new Verwaltung(this);
    this.einbau = new Einbau(this);
    this.pakete = new Pakete(this.sql);   // viele Gegenden in wenigen Zeilen (pakete.js)
    this.abgleich = new Abgleich(this);
    this.biome = new Biome(this);
    this.saeulen = new Saeulen(this);
    this.alter = new Alter(this);
    this.kopie = new Kopie(this);         // fertige Kopien fuer den Fall, dass die Datenbank nicht geht (kopie.js)
    this.puffer = [];               // angenommen und verteilt, aber noch nicht geschrieben
    this.pufferBytes = 0;
    this.buendelMs = GRENZEN.buendelMs;
    this.gebietMs = GRENZEN.gebietMs;
    this.gebietSeit = 0;
    this.geschuetzteSchicht();
    this.tempo = new Map();         // UUID -> { zeit, teile, bytes }
    this.ortTempo = new Map();      // UUID -> { zeit, frei }
    this.beitrittsZufaelle = new Map(); // Zufall -> Ablauf, nur im Arbeitsspeicher und nur wenige Sekunden
    this.beitrittsTempo = new Map();    // UUID oder Netzadresse -> [Zeiten]
    this.orteUhr = 0;
    this.orteZuletzt = 0;
    this.nachrichtenEimer = new Map();  // UUID oder Discord-ID -> Stand der Nachrichtenbremse
    this.verbindenEimer = new Map();    // UUID -> Stand der Verbindungsbremse (p=4)
    this.zusehenEimer = new Map();      // Netzadresse (Kennzeichen) -> Bremse fuer neue Zuseher
    this.berichtTag = { tag: "", n: 0 };
    this.kette = Promise.resolve(); // Nachrichten nacheinander, damit die Reihenfolge der Teile bleibt
    this.frisch = { e: 0, r: 0, spalten: new Map() };  // eben angenommene Spalten, gegen doppelt Gemeldetes
    // Die Messlatte des Karten-Systems (Home, docs/karten-zukunft): Was kostet der Betrieb wirklich? Nur Zaehler im
    // Arbeitsspeicher: Sie gelten seit dem Aufwachen dieses Objekts und werden nie geschrieben. Der Betreiber liest sie
    // mit dem Befehl "messung" (verwaltung.js).
    this.mess = {
      seit: Date.now(),
      anfragen: 0,          // Nachrichten und HTTP-Anfragen, die hier ankommen
      an: {},               // Nachrichten je Art (teil, anmelden, ort, verwalten, abgleich, textSonst)
      ms: {},               // ihre Bearbeitungsdauer in ms je Art, ohne das Warten in der Schlange. Die Uhr eines Workers steht,
                            // solange er nur rechnet: Gemessen wird, was auf Speicher und R2 wartet, nicht die Rechenzeit.
      teile: 0,             // angenommene Teile
      spalten: 0,           // darin wirklich neue Spalten
      doppelt: 0,           // verworfene doppelte Spalten
      abgelehnt: 0,         // abgewiesene Teile (zu oft, zu gross, voll)
      raus: 0,              // Teile an Zusehende (live und Bestand)
      rausBytes: 0,
      zuseherNeu: 0,        // neu verbundene Zusehende
      orte: 0,              // Ortslisten an Zusehende
      r2: { lesen: 0, schreiben: 0, loeschen: 0, liste: 0 },
      sqlSchreiben: 0,      // Sammel-Schreiben in die SQLite (je eines zaehlt gegen das Tageskontingent)
      einbauKacheln: 0,     // gebaute Kacheln (je eine ein R2-Schreiben)
      // Etappe 3:
      objekte: 0,           // Objektanfragen
      objektZeilen: 0,      // dafuer geschriebene Zeilen in der SQLite
      ereignisse: 0,        // verschickte Objektereignisse
      erkundung: 0,         // angenommene Teile der geschuetzten Schicht
      erkundungSpalten: 0,
      tickets: 0,           // gepruefte Anmeldungen am Kanal "mitglieder" und an den HTTP-Wegen
      mitgliederNeu: 0,     // neu angemeldete Mitglieder-Verbindungen
      mitgliederRaus: 0,    // Teile an sie (beide Schichten)
      mitgliederBytes: 0,
      bilder: 0,            // hochgeladene Bilder
      migration: 0,         // Migrationslaeufe
    };
    this.verkehr = new Verkehr(this.sql, this.mess);   // je Stunde, fuer die Verwaltung (verkehr.js)
    this.einbau.opt.melden = (n) => {
      for (const ws of this.zuseher()) json(ws, n);
      this.anMitglieder((ws) => json(ws, { kartenstand: { schicht: "oeffentlich", ...n } }));
    };
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // Die zweite Kartenschicht (Vertrag 5.11): alles ausserhalb der oeffentlichen Gebiete. Eigene Tabellen ("g_"), eigene
  // Nummern, eigenes Budget, eigener Ordner in R2. Gebaut wird sie mit derselben Klasse wie die oeffentliche.
  geschuetzteSchicht() {
    const sql = zweiteSchicht(this.sql);
    sql.exec("CREATE TABLE IF NOT EXISTS teile (id INTEGER PRIMARY KEY, bis INTEGER NOT NULL, daten BLOB NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, e INTEGER NOT NULL, nr INTEGER NOT NULL, bytes INTEGER NOT NULL, tag TEXT NOT NULL, heute INTEGER NOT NULL)");
    this.gm = sql.exec("SELECT e, nr, bytes, tag, heute FROM meta WHERE id = 1").toArray()[0];
    if (!this.gm) {
      this.gm = { e: neueEpoche(), nr: 0, bytes: 0, tag: "", heute: 0 };
      sql.exec("INSERT INTO meta VALUES (1, ?, 0, 0, '', 0)", this.gm.e);
    }
    this.gpuffer = [];
    const karte = this;
    this.g = {
      sql, ctx: this.ctx, abgleich: null, alter: { neu: new Set() },
      get env() { return karte.env; },
      get m() { return karte.gm; },
      get puffer() { return karte.gpuffer; },
      get buendelMs() { return karte.buendelMs; },
      get mess() { return karte.mess; },
      get verbrauch() { return karte.verbrauch; },
      get sicherung() { return karte.sicherung; },
      verw: {
        get v() { return { r: karte.verw.v.gr || 0 }; },
        offeneKacheln: () => karte.verw.offeneKacheln(true),
        teileOffen: () => karte.verw.teileOffen(),
        weckzeit: () => Infinity,
      },
      schreiben: () => karte.schreiben(),
    };
  }

  // Erst nach dem ersten Aufruf gebaut: Der Name der Karte muss feststehen (einbau.heisst).
  get kanal() {
    return (this._kanal ??= new Kanal(this));
  }

  get geinbau() {
    if (!this._geinbau) {
      this.g.abgleich = this.abgleich;
      this._geinbau = new Einbau(this.g, {
        wurzel: "geschuetzt", ohneHistorie: true,
        grenzen: (karte) => JSON.parse(this.env.ERKUNDUNG || "{}")[karte] || null,
        // Hoehlen haben kein Alter: Wird der Speicher knapp, gehen sie zuerst.
        zuletztGesehen: (dim, name) => (istHoehle(dim) ? 0 : this.alter.zuletzt(dim, ...name.split("_").map(Number))),
        melden: (n) => this.anMitglieder((ws) => json(ws, { kartenstand: { schicht: "geschuetzt", ...n } }), true),
      });
    }
    return this._geinbau;
  }

  // Gibt es die geschuetzte Schicht (fuer diese Welt)? Nur fuer Karten mit Gebieten, eingetragenem Budget und Speicher. Wo alles oeffentlich
  // ist, gibt es nichts zu schuetzen. Eine Welt ohne eigene Gebiete (nur Wegpunkte) zeichnet gar kein Gelaende auf.
  geschuetzt(welt) {
    const name = this.einbau.karte;
    if (welt !== undefined && !welt?.gebiete.length && !welt?.projekte) return false;
    return !!(this.env.KACHELN && JSON.parse(this.env.ERKUNDUNG || "{}")[name] && this.verw.gebiete(name));
  }

  // Haben Hoehlen heute und in diesem Monat noch Anteil am Schreibbudget der geschuetzten Schicht?
  hoehlenFrei() {
    const g = this.geinbau.grenzen, s = this.geinbau.s, jetzt = new Date().toISOString();
    return !!g && !(s.tag === jetzt.slice(0, 10) && s.heute >= g.tag * ANTEIL) && !(s.monat === jetzt.slice(0, 7) && s.schreiben >= g.monat * ANTEIL);
  }

  // Alle angemeldeten Mitglieder-Verbindungen, die Kartendaten wollen. geschuetzt: nur eingetragene Mitglieder.
  anMitglieder(was, geschuetzt = false) {
    for (const ws of this.ctx.getWebSockets("mitglieder")) {
      const a = ws.deserializeAttachment();
      if (a.schichten !== false && this.kanal.gueltig(ws, a) && (!geschuetzt || this.vollDarf(a))) was(ws, a);
    }
  }

  vollDarf(a) {
    return darfVoll(this.kanal.akteur(a));
  }

  // Der Wecker, den auch die Mitglieder-Verbindungen (Ablauf) und offene Striche brauchen.
  async wecker() {
    await this.einbau.wecker();
    await this.geinbau.wecker();
    let zeit = Math.min(this.kanal.ablauf(), naechsterAblauf(this.kanal));
    if (this.kanal.objekte.offen.size) zeit = Math.min(zeit, Date.now() + this.buendelMs);
    if (zeit === Infinity) return;
    const gestellt = await this.ctx.storage.getAlarm();
    if (gestellt === null || gestellt > zeit) {
      this.verbrauch.weckerGestellt();
      await this.ctx.storage.setAlarm(zeit);
    }
  }

  // Die Selbstbremse (verbrauch.js): Aendert sich die Stufe, sagt der Server es den Mods.
  bremsePruefen() {
    const stufe = this.verbrauch.stufe;
    if (stufe === this.stufeGemeldet) return;
    console.warn(`Selbstbremse: Stufe ${stufe} (vorher ${this.stufeGemeldet})`);
    this.stufeGemeldet = stufe;
    this.gebietMs = STUFEN[stufe].gebietMs || GRENZEN.gebietMs;
    this.taktMelden();
  }

  // Eine Nachrichtenart zaehlen und ihre Bearbeitungszeit dazu.
  messen(art, ms) {
    this.mess.an[art] = (this.mess.an[art] || 0) + 1;
    this.mess.ms[art] = (this.mess.ms[art] || 0) + ms;
  }

  // Alles, was den Bestand aendert (Nachrichten der Sender, Eingriffe des Betreibers), laeuft nacheinander.
  reihe(was) {
    const lauf = this.kette.then(was);
    this.kette = lauf.catch(() => {});
    return lauf;
  }

  // Ein Eimer je Spieler, ueber alle seine Verbindungen (neu verbinden fuellt ihn nicht). Nur im Arbeitsspeicher.
  eimerFrei(eimer, wer, stoss, alleMs, amTag = Infinity) {
    const jetzt = Date.now(), tag = Math.floor(jetzt / 86400000);
    let e = eimer.get(wer);
    if (!e) eimer.set(wer, (e = { frei: stoss, zeit: jetzt, tag, heute: 0 }));
    if (e.tag !== tag) { e.tag = tag; e.heute = 0; }
    e.frei = Math.min(stoss, e.frei + (jetzt - e.zeit) / alleMs);
    e.zeit = jetzt;
    if (e.frei < 1 || e.heute >= amTag) return false;
    e.frei--;
    e.heute++;
    return true;
  }

  // Darf diese Verbindung noch eine Nachricht schicken? Sonst wird sie geschlossen.
  nachrichtFrei(ws) {
    const a = ws.deserializeAttachment();
    if (!a || a.weg || a.schritt !== 2) return true;          // Zusehende haben keinen Anhang
    if (this.eimerFrei(this.nachrichtenEimer, a.uuid || a.discord, GRENZEN.nachrichtenStoss, 1000 / GRENZEN.nachrichtenJeSekunde, GRENZEN.nachrichtenAmTag)) return true;
    ws.serializeAttachment({ ...a, weg: true });
    zu(ws, 4003, "zu viele Nachrichten");                     // die Mod versucht es spaeter wieder
    this.ortWeg(ws);
    return false;
  }
}

// Die uebrigen Methoden liegen nach Aufgabe getrennt in karte/.
Object.assign(Karte.prototype, beitretenMethoden, anfrageMethoden, lesewegMethoden, zugangMethoden, bestandMethoden, nachrichtMethoden, ortMethoden, aufnehmenMethoden, speicherMethoden);
