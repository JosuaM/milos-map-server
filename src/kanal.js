// Etappe 3 an den Verbindungen: wer jemand ist, wer welche Ereignisse bekommt und die neuen Kanaele.
//   senden p=4      die Mod: Objekte, Positions-Schalter, Kanaltoken (die Anmeldung selbst steht in worker.js)
//   mitglieder      Webclients (Ticket) und Mods (Kanaltoken): Objekte und beide Kartenschichten
//   zusehen?objekte=1  oeffentliche Objekte, nur lesend
//   POST /<karte>/dienst   eng begrenzte Auftraege einer Integration (Discord-Ankuendigung, Weiterleitung)
// Die Rechte stehen in objekte/rechte.js; hier wird nur festgestellt, wer fragt.
import { STUFEN_Y } from "./hoehlen.js";
import { zielDim } from "./welten.js";
import { Ablage } from "./objekte/ablage.js";
import { Objekte, fuer, SYSTEM, zaehltAlsAnkuendigung } from "./objekte/objekte.js";
import { Verlauf } from "./objekte/verlauf.js";
import { Zeit } from "./objekte/zeit.js";
import { sieht, istTeam, istMitglied, darfVoll, OEFFENTLICH } from "./objekte/rechte.js";
import { TYPEN, zeile, absatz } from "./objekte/typen.js";
import { Blobs } from "./blobs.js";
import { Galerie } from "./galerie.js";
import { pruefen, ausstellen, DAUER } from "./ticket.js";
import { hex } from "./bytes.js";
import { sperren } from "./zonen.js";
import { mitglieder, mitgliederKonfiguriert } from "./beitritt.js";
import { spielerquelle } from "./spielerquelle.js";
import { ticket } from "./inselbot.js";

export const KANAL = {
  mitglieder: 200, unangemeldet: 20, anmeldenMs: 30000, jeKennung: 3, textVorher: 16 * 1024, text: 64 * 1024, seite: 60000,
  webleser: 500, meldungMs: 30 * 86400000, weiterleitenNachMs: 48 * 3600000, dienstJeStunde: 30,
};
// Discord-Rollen mit Zugang zur Verwaltung (der Anmelde-Server schreibt sie ins Ticket, server/worker.js).
export const STAB = ["admin", "mod", "support"];
const PUBLIK = { rolle: "oeffentlich", name: "" };
const TAG = 86400000;

const json = (ws, daten) => { try { ws.send(JSON.stringify(daten)); } catch {} };
const zu = (ws, code, grund) => { try { ws.close(code, grund); } catch {} };
export const zufallHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

// Ein Verbindungsstand in Seiten: {"objektStand":{...}} bis ohne "weiter".
function seitenweise(liste, je) {
  let paket = [], menge = 0;
  const pakete = [];
  for (const o of liste) {
    const n = JSON.stringify(o).length;
    if (menge + n > KANAL.seite && paket.length) { pakete.push(paket); paket = []; menge = 0; }
    paket.push(o);
    menge += n;
  }
  pakete.push(paket);
  pakete.forEach((objekte, i) => je(objekte, i + 1 < pakete.length));
}

export class Kanal {
  constructor(karte) {
    this.k = karte;
    this.sql = karte.sql;
    this.ablage = new Ablage(karte.sql);
    const weltGibt = (w) => { const liste = this.welten(); return liste ? liste.some((x) => x.id === w) : w === null; };
    this.verlauf = new Verlauf(this.ablage, this.name, weltGibt);
    this.zeit = new Zeit(this.ablage, this.name);
    this.galerie = new Galerie({ sql: karte.sql, ablage: this.ablage });
    this.blobs = new Blobs({ bilder: () => karte.env.IMAGES, sql: karte.sql, ablage: this.ablage, karte: this.name, r2: () => karte.einbau.r2, budget: () => JSON.parse(karte.env.BLOBS || "{}")[this.name] || 0, secret: () => this.secret() });
    this.objekte = new Objekte({ ablage: this.ablage, karte: this.name, weltGibt, person: (u) => this.person(u), blobs: this.blobs, verlauf: this.verlauf, zeit: this.zeit, webZugang: (u) => this.webZugang(u) });
    this.liste = null;              // die zuletzt gelesene Mitgliederquelle
    this.dienstZeiten = [];
    this.zonenStand = null;
  }

  get name() { return this.k.einbau.karte; }
  welten() { return this.k.verw.gebiete(this.name); }

  // Das Secret dieser Karte fuer Kanaltoken und Upload-Freigaben.
  secret() {
    if (!this.geheim) {
      this.sql.exec("CREATE TABLE IF NOT EXISTS geheim (id INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
      this.sql.exec("INSERT OR IGNORE INTO geheim VALUES (1, ?)", zufallHex(32));
      this.geheim = this.sql.exec("SELECT daten FROM geheim WHERE id = 1").toArray()[0].daten;
    }
    return this.geheim;
  }

  async listeHolen(manuell = false) {
    this.liste = await mitglieder(this.k.env, this.name, manuell);
    return this.liste;
  }

  // Nach dem Schlaf des Durable Objects fehlt die Liste: vor allem, was Rechte braucht, einmal holen.
  async bereit() {
    if (!this.liste && mitgliederKonfiguriert(this.k.env, this.name)) await this.listeHolen();
  }

  // Steht diese Person auf der Mitgliederliste der Karte? Die UUID ist von Mojang belegt, die Discord-ID von der Anmeldung;
  // Namen zaehlen nie. Eine Karte ohne Mitgliederliste (Event) kennt nur Spieler mit Kartenzugang: dort gilt wie bisher jeder.
  // Ohne lesbare Liste gilt nur, was die eigene Tabelle weiss (lieber zu als offen).
  eingetragen(uuid, discord) {
    const verw = this.k.verw, v = verw.v;
    if (uuid) return !!(verw.rolle(uuid) || v.mitglieder?.[uuid] || v.helfer?.[uuid] || this.liste?.uuids.has(uuid)) || !mitgliederKonfiguriert(this.k.env, this.name);
    return !!discord && !!this.liste?.ids.has(discord);
  }

  // Darf dieser Spieler die Karte auch im Web nutzen (Discord verknuepft)? Dann braucht sein Foto keine Pruefung.
  webZugang(uuid) {
    return !!uuid && (!!this.k.verw.v.mitglieder?.[uuid]?.discord || [...(this.liste?.discord?.values() ?? [])].includes(uuid));
  }

  // Was der Server kann: Die Mod zeigt nur, was hier steht.
  funktionen(a) {
    return ["aufgabenfelder", "aufgabensymbol", "gruppen", "fotos", "gebiete", "gebietssets", "behaelter", "loeschmodus", ...(this.objekte.direkt(a) ? ["fotos_direkt"] : []), "wegpunktbilder", "spielerrollen", "objektsets"];
  }

  // Ein Spieler dieser Karte (als Empfaenger einer Nachricht oder zum Anzeigen), sonst null.
  person(uuid) {
    const verw = this.k.verw, v = verw.v;
    if (verw.gesperrt(uuid)) return null;
    const name = v.mitglieder?.[uuid]?.name || v.team?.[uuid] || v.helfer?.[uuid] || this.liste?.personen?.get(uuid)?.name || verw.p.spieler[uuid]?.name;
    if (!name && uuid !== v.besitzer && !this.liste?.uuids.has(uuid) && !v.mitglieder?.[uuid]) return null;
    return { art: "minecraft", id: uuid, name: name || "" };
  }

  // Welcher Spieler gehoert zu dieser Discord-ID? Zuerst die eigene Tabelle, dann die Mitgliederquelle. Die Quelle gibt nie
  // Rechte von Besitzer oder Team, und eine vom Team gesetzte Verknuepfung auch nicht (Vertrag 15.1).
  spielerZu(discord) {
    const verw = this.k.verw;
    for (const [uuid, m] of Object.entries(verw.v.mitglieder || {})) {
      if (m.discord === discord) return verw.rolle(uuid) && m.von === "team" ? null : uuid;
    }
    const uuid = this.liste?.discord?.get(discord);
    if (!uuid || verw.rolle(uuid)) return null;
    // Wer in der eigenen Tabelle eine andere Verknuepfung hat, dessen Eintrag in der Quelle gilt nicht.
    return verw.v.mitglieder?.[uuid]?.discord ? null : uuid;
  }
  discordName(uuid) {
    const m = this.k.verw.v.mitglieder?.[uuid];
    if (m?.discord) return m.discordName || (this.liste?.discord.get(m.discord) === uuid ? this.liste.personen.get(uuid)?.discordName : "") || "";
    return m?.discordName || this.liste?.personen?.get(uuid)?.discordName || "";
  }

  // Nur eine eindeutige Verbindung ist ein Ziel. Keine Zuordnung anhand von Anzeigenamen.
  discordId(uuid) {
    const fest = this.k.verw.v.mitglieder?.[uuid];
    if (fest?.discord) return this.spielerZu(fest.discord) === uuid ? fest.discord : "";
    const ids = [...(this.liste?.discord || [])].filter(([, u]) => u === uuid);
    if (ids.length !== 1) return "";
    const id = ids[0][0];
    return Object.entries(this.k.verw.v.mitglieder || {}).some(([u, m]) => u !== uuid && m.discord === id) ? "" : id;
  }

  discordVorschlaege() {
    const namen = new Map(this.liste?.discordNamen);
    for (const [discord, e] of Object.entries(this.k.verw.v.webleser || {})) {
      if (e.status !== "abgelehnt" && !namen.has(discord)) namen.set(discord, e.name);
    }
    for (const m of Object.values(this.k.verw.v.mitglieder || {})) if (m.discord && m.discordName) namen.set(m.discord, m.discordName);
    return [...namen].map(([discord, discordName]) => ({ discord, discordName: discordName || "" }));
  }

  // Alle, die man auf dieser Karte kennt (eigene Liste und wer schon gesendet hat), fuer Suche und Postfach-Empfaenger.
  // clan: steht in der eigenen Liste. online: gerade verbunden und zeigt den Standort (Schalter aus: nicht als online).
  // Discord und Basis nur fuers Team.
  personen(a) {
    const verw = this.k.verw, v = verw.v, liste = this.liste, team = istTeam(a);
    const online = new Set();
    for (const ws of this.k.ctx.getWebSockets("senden")) {
      const b = ws.deserializeAttachment();
      if (b.schritt === 2 && !b.weg && (!(b.p >= 4) || b.positionen)) online.add(b.uuid);
    }
    const clan = new Set([...Object.keys(v.mitglieder || {}), ...Object.keys(v.team || {}), ...Object.keys(v.helfer || {}), ...(v.besitzer ? [v.besitzer] : []), ...(liste?.uuids || [])]);
    const discord = new Map(team ? [...(liste?.discord || [])].map(([id, uuid]) => [uuid, id]) : []);
    const aus = [];
    for (const uuid of new Set([...clan, ...Object.keys(verw.p.spieler)])) {
      if (verw.gesperrt(uuid)) continue;
      const name = v.mitglieder?.[uuid]?.name || liste?.personen?.get(uuid)?.name || verw.p.spieler[uuid]?.name || v.team?.[uuid] || v.helfer?.[uuid] || (team && clan.has(uuid) ? uuid.slice(0, 8) : "");
      if (!name) continue;
      const e = { uuid, name, clan: clan.has(uuid), online: online.has(uuid) };
      const rollen = liste?.rollen?.get(uuid);
      if (rollen?.length) e.rollen = rollen;
      if (team) {
        if (e.clan) e.rolle = verw.rolle(uuid) || (Object.hasOwn(v.helfer || {}, uuid) ? "helfer" : "mitglied");
        const id = v.mitglieder?.[uuid]?.discord || discord.get(uuid), discordName = this.discordName(uuid), basis = v.mitglieder?.[uuid]?.basis;
        Object.assign(e, id ? { discord: id } : {}, discordName ? { discordName } : {}, basis ? { basis } : {});
      }
      aus.push(e);
    }
    return aus.sort((x, y) => x.name.localeCompare(y.name, "de"));
  }

  // {"personen":{"id":n}} -> {"personenAntwort":{"id":n,"ok":true,"personen":[...]}}; nur fuer Mitglieder.
  async personenNachricht(ws, a, m) {
    const id = Number.isSafeInteger(m?.id) ? m.id : null;
    const nein = (fehler) => json(ws, { personenAntwort: { id, ok: false, fehler } });
    if (!istMitglied(a)) return nein("kein_recht");
    try { this.objekte.bremse(a); } catch (e) { if (!e.code) throw e; return nein(e.code); }
    await this.listeHolen();
    json(ws, { personenAntwort: { id, ok: true, personen: this.personen(a) } });
  }

  // Was jeder Angemeldete zum Zuordnen braucht: welche Welt-ID welche Welt ist, und wohin Profile verlinkt werden.
  // welten null: Die Karte hat keine Welten, Objekte tragen welt null.
  grundlagen() {
    const liste = this.welten(), quelle = spielerquelle(this.k.env, this.name);
    return { welten: liste ? liste.map(({ id, name, praefix }) => ({ id, name, praefix })) : null, ...(quelle ? { spielerquelle: quelle } : {}), bloeckeAus: this.k.verw.v.bloeckeAus || [] };
  }

  // Die Verbindung als Akteur. an: ihr Anhang (senden p=4 oder mitglieder, angemeldet).
  akteur(an) {
    // welt: in welcher die Mod gerade steht (nur an "senden" bekannt); Behaelter-Meldungen ohne "welt" gelten dort.
    return { ...this.akteurOhnePlan(an), ...(an.planer ? { planer: true } : {}), ...(an.welt ? { welt: an.welt } : {}) };
  }

  akteurOhnePlan(an) {
    const verw = this.k.verw;
    if (!an.uuid) return { rolle: "webleser", voll: this.eingetragen(null, an.discord), discord: an.discord, name: an.name };
    // Der Kartenschluessel und ein Minecraft-Konto allein machen niemanden zum Mitglied.
    if (!this.eingetragen(an.uuid)) return { rolle: "webleser", voll: false, uuid: an.uuid, discord: an.discord, name: an.name };
    if (verw.istStab(an.uuid)) return { rolle: "besitzer", betreiber: true, helfer: false, uuid: an.uuid, discord: an.discord, name: an.name, spiel: an.spiel === true, segment: an.segment };
    return { rolle: verw.rolle(an.uuid) || "mitglied", helfer: !!verw.v.helfer?.[an.uuid], uuid: an.uuid, discord: an.discord, name: an.name, spiel: an.spiel === true, segment: an.segment };
  }

  // ---- Sperrzonen ----

  // Die aktiven Zonen (Dimensionen wie auf dem Server). Wird bei jedem Teil gefragt, deshalb gemerkt.
  zonen() {
    const welten = this.welten(), stand = `${this.ablage.stand} ${this.k.verw.v.gebieteStand}`;
    if (this.zonenStand !== stand) {
      this.zonenStand = stand;
      this.zonenListe = sperren(this.ablage.lebende("zone"), welten);
    }
    return this.zonenListe;
  }

  // Eine Zone hat sich geaendert: Was der Abgleich ueber diese Chunks zu wissen glaubte, gilt nicht mehr, sonst wuerde dort
  // nach dem Aufheben nichts mehr verlangt.
  zoneGeaendert(vorher, nachher) {
    const welten = this.welten(), betroffen = sperren([vorher, nachher && !nachher.geloescht ? nachher : null].filter(Boolean).map((o) => ({ ...o, daten: { ...o.daten, aktiv: true } })), welten);
    const kacheln = betroffen.reduce((n, z) => n + (((z.x2 >> 8) - (z.x1 >> 8) + 1) * ((z.z2 >> 8) - (z.z1 >> 8) + 1)), 0);
    if (kacheln > 2000) this.k.abgleich.vergessen();
    else {
      for (const z of betroffen) for (let tx = z.x1 >> 8; tx <= z.x2 >> 8; tx++) for (let tz = z.z1 >> 8; tz <= z.z2 >> 8; tz++) this.k.abgleich.vergessenKachel(z.dim, tx, tz);
      this.k.abgleich.speichern();
    }
    this.zonenStand = null;
    this.k.orteMelden();
  }

  // ---- Verteilen ----

  empfaenger() {
    const aus = [], ctx = this.k.ctx;
    for (const ws of ctx.getWebSockets("senden")) {
      const a = ws.deserializeAttachment();
      if (a.schritt === 2 && a.p >= 4 && !a.weg) aus.push([ws, this.akteur({ ...a, spiel: true })]);
    }
    for (const ws of ctx.getWebSockets("mitglieder")) {
      const a = ws.deserializeAttachment();
      if (this.gueltig(ws, a)) aus.push([ws, this.akteur(a)]);
    }
    const zuseher = new Set(this.k.zuseher());   // trennt abgelaufene Ausweise (Karte nur fuer Angemeldete)
    for (const ws of ctx.getWebSockets("objekte")) if (zuseher.has(ws)) aus.push([ws, PUBLIK]);
    return aus;
  }

  verteilen(ereignisse) {
    if (!ereignisse.length) return;
    for (const e of ereignisse) {
      const o = e.nachher || e.vorher || e.delta.o;
      if (o.typ === "zone") this.zoneGeaendert(e.vorher, e.nachher);
    }
    // Eine Projektflaeche aendert, was oeffentlich ist: Die Gebiete gleich neu rechnen (trennt die Mods, sie holen sie neu).
    const projekt = ereignisse.some((e) => (e.nachher || e.vorher)?.daten?.art === "projekt" || e.vorher?.daten?.art === "projekt");
    this.zustellen(ereignisse);
    if (projekt) this.k.verw.gebiete(this.name);
  }

  zustellen(ereignisse) {
    const wer = this.empfaenger();
    if (!wer.length) return;
    const jetzt = Date.now();
    for (const e of ereignisse) {
      for (const [ws, a] of wer) {
        let n = null;
        if (e.delta) {
          const { o, punkte } = e.delta;
          if (this.objekte.sieht(a, o, { jetzt })) n = { typ: o.typ, aenderung: this.ablage.stand, objektId: o.id, rev: o.rev, anhang: { punkte } };
        } else {
          const { vorher, nachher } = e;
          const kopf = { typ: nachher.typ, aenderung: nachher.aenderung || this.ablage.stand, objektId: nachher.id, rev: nachher.rev };
          if (!nachher.geloescht && this.objekte.sieht(a, nachher, { jetzt })) n = { ...kopf, objekt: fuer(a, nachher) };
          else if (vorher && !vorher.geloescht && this.objekte.sieht(a, vorher, { jetzt })) n = { ...kopf, geloescht: true };
        }
        if (!n) continue;
        json(ws, { objektNeu: n });
        this.k.mess.ereignisse++;
      }
    }
  }

  async ausfuehren(a, m) {
    await this.listeHolen();
    const vorher = this.ablage.geschrieben;
    const r = await this.objekte.ausfuehren(a, m);
    this.k.mess.objekte++;
    this.k.mess.objektZeilen += this.ablage.geschrieben - vorher;
    if (m?.typ === "waypoint_set" && r.antwort.ok) await this.k.wecker();   // ein Ablaufdatum braucht den Wecker
    return r;
  }

  // Antwort zuerst, dann die Ereignisse: So kennt der Client die neue ID, bevor das Ereignis dazu kommt.
  async objektNachricht(ws, a, m) {
    const r = await this.ausfuehren(a, m);
    json(ws, { objektAntwort: r.antwort });
    this.verteilen(r.ereignisse);
    if (this.objekte.offen.size) await this.k.wecker();
  }

  // ---- Die Mod (senden, p=4) ----

  lebendeSegmente(uuid, ausser) {
    return this.k.ctx.getWebSockets("senden").filter((ws) => ws !== ausser).map((ws) => ws.deserializeAttachment())
      .filter((a) => a.uuid === uuid && !a.weg && !a.getrennt && a.segment).map((a) => a.segment);
  }

  ungelesen(uuid) {
    return this.ablage.lebende("inbox").filter((n) => n.daten.empfaenger.id === uuid && !n.daten.gelesenAm && !n.daten.verborgenEmpfaengerAm).length;
  }

  async kanalToken(a) {
    const jetzt = Date.now();
    return { token: await ausstellen("kanal", this.name, { uuid: a.uuid, name: a.name, verb: a.verb }, this.secret(), jetzt), bis: new Date(jetzt + DAUER.kanal).toISOString() };
  }

  // Nach der Anmeldung mit p=4: Verlaufssegment beginnen und die Zusaetze der ok-Antwort liefern.
  async angemeldetP4(ws, an) {
    await this.listeHolen();
    const { segment, ereignisse } = this.verlauf.verbinden({ uuid: an.uuid, name: an.name }, an.welt || null, an.positionen, this.lebendeSegmente(an.uuid, ws));
    an.segment = segment;
    ws.serializeAttachment(an);
    const akteur = this.akteur({ ...an, spiel: true });
    const extra = {
      objektformat: 1, objekte: { aenderung: this.ablage.stand, typen: TYPEN }, funktionen: this.funktionen(akteur), geschuetzteErkundung: !!this.k.geschuetzt(this.welten()?.find((w) => w.id === an.welt) ?? null),
      ...(this.k.geschuetzt(this.welten()?.find((w) => w.id === an.welt) ?? null) ? { hoehlen: STUFEN_Y } : {}), welt: an.welt || null, ...this.grundlagen(),
      sperrzonen: this.objekte.bestand(akteur, ["zone"]), mitglieder: await this.kanalToken(an),
      rolle: akteur.rolle, helfer: akteur.helfer || istTeam(akteur), postfach: { ungelesen: this.ungelesen(an.uuid) },
    };
    return { extra, ereignisse };
  }

  // Die neuen Textnachrichten der Mod. Zurueck: false, wenn es keine von ihnen ist.
  async vonDerMod(ws, an, m) {
    if (m.objekt !== undefined) {
      this.k.messArt = "objekt";
      await this.objektNachricht(ws, this.akteur({ ...an, spiel: true }), m.objekt);
      return true;
    }
    if (typeof m.positionen === "boolean") {
      this.k.messArt = "ort";
      ws.serializeAttachment({ ...an, positionen: m.positionen, ...(m.positionen ? {} : { ort: null }) });
      this.verlauf.schalter(an.segment, m.positionen);
      if (!m.positionen) this.k.orteMelden();
      else this.k.taktMelden();
      return true;
    }
    if (m.personen !== undefined) {
      this.k.messArt = "objekt";
      await this.personenNachricht(ws, this.akteur({ ...an, spiel: true }), m.personen);
      return true;
    }
    if (m.mitgliederToken === true) {
      json(ws, { mitglieder: await this.kanalToken(an) });
      return true;
    }
    return false;
  }

  // Eine p=4-Verbindung ist weg: offene Striche abschliessen, Verlauf beenden. Mehrfach aufzurufen schadet nicht.
  getrennt(ws) {
    const a = ws.deserializeAttachment();
    if (a.schritt !== 2 || !(a.p >= 4) || a.getrennt) return;
    ws.serializeAttachment({ ...a, getrennt: true, weg: true });
    const andere = this.k.ctx.getWebSockets("senden").some((s) => { const b = s.deserializeAttachment(); return s !== ws && b.uuid === a.uuid && b.p >= 4 && !b.weg; });
    this.verteilen([...(andere ? [] : this.objekte.abschliessen(a.uuid)), ...this.verlauf.trennen(a.segment)]);
  }

  // ---- Der Kanal "mitglieder" ----

  // Vor dem Annehmen: Platz schaffen. false = voll.
  platzFuerMitglied() {
    const ohne = [];
    let belegt = 0;
    for (const ws of this.k.ctx.getWebSockets("mitglieder")) {
      const a = ws.deserializeAttachment();
      if (a.weg) continue;
      if (a.schritt < 2) {
        if (Date.now() - a.seit > KANAL.anmeldenMs) { this.raus(ws, a, 4004, "zu langsam"); continue; }
        ohne.push([ws, a]);
      } else if (!this.gueltig(ws, a)) continue;
      belegt++;
    }
    if (ohne.length && (ohne.length >= KANAL.unangemeldet || belegt >= KANAL.mitglieder)) {
      const [ws, a] = ohne.reduce((x, y) => (x[1].seit <= y[1].seit ? x : y));
      this.raus(ws, a, 4004, "zu langsam");
      belegt--;
    }
    return belegt < KANAL.mitglieder;
  }
  raus(ws, a, code, grund) {
    ws.serializeAttachment({ ...a, weg: true });
    zu(ws, code, grund);
  }
  // Angemeldet und noch nicht abgelaufen. Abgelaufene werden dabei geschlossen: Vor jedem Senden wird gefragt.
  gueltig(ws, a) {
    if (a.weg || a.schritt !== 2) return false;
    if (a.bis <= Date.now()) {
      this.raus(ws, a, 4007, "Ticket abgelaufen");
      return false;
    }
    return true;
  }
  // Wann die naechste Verbindung ablaeuft (fuer den Wecker), und was schon abgelaufen ist, schliessen.
  ablauf() {
    let naechste = Infinity;
    for (const ws of this.k.ctx.getWebSockets("mitglieder")) {
      const a = ws.deserializeAttachment();
      if (this.gueltig(ws, a)) naechste = Math.min(naechste, a.bis);
    }
    return naechste;
  }

  async nachricht(ws, daten) {
    const a = ws.deserializeAttachment();
    if (a.weg) return;
    let m = null;
    if (typeof daten === "string" && daten.length <= (a.schritt === 2 ? KANAL.text : KANAL.textVorher)) try { m = JSON.parse(daten); } catch {}
    if (!m || typeof m !== "object") return this.raus(ws, a, 4000, "ungueltig");
    if (m.anmelden) {
      this.k.messArt = "mitgliedAnmelden";
      return this.anmelden(ws, a, m.anmelden);
    }
    if (a.schritt !== 2) return this.raus(ws, a, 4000, "erst anmelden");
    if (!this.gueltig(ws, a)) return;
    if (m.objekt !== undefined) {
      this.k.messArt = "objekt";
      return this.objektNachricht(ws, this.akteur(a), m.objekt);
    }
    if (m.personen !== undefined) {
      this.k.messArt = "objekt";
      return this.personenNachricht(ws, this.akteur(a), m.personen);
    }
    // Zeigt der Client gerade keine Spieler, bekommt er keine Orte und zaehlt nicht als Zuschauer.
    if (typeof m.orte === "boolean") {
      this.k.messArt = "ort";
      ws.serializeAttachment({ ...a, orte: m.orte });
      if (m.orte && darfVoll(this.akteur(a))) json(ws, this.k.ortePaket());
      return this.k.taktMelden();
    }
    if (m.verwalten !== undefined && a.uuid) {
      this.k.messArt = "verwalten";
      return json(ws, { verwaltet: await this.k.verw.ingame(a.uuid, m.verwalten, this.name, a.host) });
    }
    return this.raus(ws, a, 4000, "ungueltig");
  }

  // Wer ist das? Ticket (Web) oder Kanaltoken (Mod). null = ungueltig.
  async ausweis(d) {
    const env = this.k.env;
    if (typeof d.ticket === "string") {
      const t = await pruefen(d.ticket, [env.TICKET_SECRET, env.TICKET_SECRET_ALT], "karte", this.name);
      if (!t || typeof t.discord !== "string" || !/^\d{5,20}$/.test(t.discord)) return null;
      await this.listeHolen();
      const name = zeile(String(t.name ?? "").slice(0, 40), 40);
      const uuid = this.spielerZu(t.discord);
      if (uuid && this.k.verw.gesperrt(uuid)) return null;
      const stab = STAB.includes(t.stab) ? { stab: t.stab } : {};
      // Freigeschaltet fuer den Dorfplan (server/worker.js, Ticket): Der Anmelde-Server entscheidet, hier gilt es fuer die Art "plan".
      const planer = t.planer === true ? { planer: true } : {};
      return { ...stab, ...planer, discord: t.discord, uuid: uuid || undefined, name: (uuid && this.person(uuid)?.name) || name, spiel: false, bis: t.exp };
    }
    const t = await pruefen(d.kanalToken, this.secret(), "kanal", this.name);
    if (!t || this.k.verw.gesperrt(t.uuid)) return null;
    // Nur solange die Verbindung lebt, die es ausgegeben hat.
    const lebt = this.k.ctx.getWebSockets("senden").some((s) => { const b = s.deserializeAttachment(); return b.verb === t.verb && b.uuid === t.uuid && !b.weg; });
    if (!lebt) return null;
    await this.listeHolen();
    return { uuid: t.uuid, name: t.name, spiel: true, verb: t.verb, bis: t.exp };
  }

  // Derselbe Ausweis aus einem Authorization-Kopf: Dort steht nicht dabei, welche der beiden Arten es ist.
  async ausweisZu(token) {
    return (await this.ausweis({ ticket: token })) || this.ausweis({ kanalToken: token });
  }

  async anmelden(ws, a, d) {
    const k = this.k;
    k.mess.tickets++;
    if (!d || typeof d !== "object" || d.objektformat !== 1) return this.raus(ws, a, 4007, "Ticket ungueltig");
    const wer = await this.ausweis(d);
    if (!wer) return this.raus(ws, a, 4007, "Ticket ungueltig");
    const erneuern = a.schritt === 2;
    if (wer.spiel && wer.uuid) this.k.verw.modGesehen(wer.uuid);
    // Eine laufende Verbindung bleibt derselben Person.
    if (erneuern && (a.uuid !== wer.uuid || a.discord !== wer.discord)) return this.raus(ws, a, 4007, "Ticket ungueltig");
    const neu = { schritt: 2, seit: a.seit, karte: a.karte, host: a.host, uuid: wer.uuid, discord: wer.discord, name: wer.name, spiel: wer.spiel, verb: wer.verb, planer: wer.planer, bis: wer.bis, orte: erneuern ? a.orte : d.orte !== false, schichten: erneuern ? a.schichten : d.schichten !== false };
    ws.serializeAttachment(neu);
    if (!erneuern) {
      const kennung = wer.uuid || wer.discord;
      const gleiche = k.ctx.getWebSockets("mitglieder").map((s) => [s, s.deserializeAttachment()])
        .filter(([, b]) => b.schritt === 2 && !b.weg && (b.uuid || b.discord) === kennung).sort((x, y) => x[1].seit - y[1].seit);
      for (const [s, b] of gleiche.slice(0, Math.max(0, gleiche.length - KANAL.jeKennung))) this.raus(s, b, 4003, "zu viele Verbindungen");
    }
    const akteur = this.akteur(neu);
    const ereignisse = [];
    if (!wer.uuid && !akteur.voll) this.webleser(wer, ereignisse);
    json(ws, { angemeldet: { ok: true, funktionen: this.funktionen(akteur), rolle: akteur.rolle, voll: darfVoll(akteur), helfer: !!akteur.helfer || istTeam(akteur), aenderung: this.ablage.stand, bis: new Date(wer.bis).toISOString(), neuLaden: false, ...this.grundlagen(),
      ...(wer.uuid ? { uuid: wer.uuid, postfach: { ungelesen: this.ungelesen(wer.uuid) } } : {}) } });
    this.verteilen(ereignisse);
    await k.wecker();
    if (erneuern) return;
    k.mess.mitgliederNeu++;
    // Wo gerade wer steht: nur fuer Mitglieder.
    if (neu.orte && darfVoll(akteur)) {
      const paket = k.ortePaket();
      if (paket.orte.length) json(ws, paket);
      k.taktMelden();
    }
    if (d.objekte !== false) {
      let nach;
      for (;;) {
        const s = await this.objekte.lesen(akteur, { ab: d.objektAb, filter: { nach } });
        json(ws, { objektStand: { aenderung: this.ablage.stand, ...s } });
        if (s.weiter === undefined) break;
        nach = s.weiter;
      }
    }
    if (d.schichten !== false) k.kartenBestand(ws, d.kartenAb || {}, this.ablage.stand, darfVoll(akteur));
  }

  // Die Registratur der Webleser ohne Verknuepfung: teamintern, je Person hoechstens ein Hinweis in 30 Tagen.
  webleser(wer, ereignisse) {
    const v = this.k.verw.v, jetzt = Date.now();
    v.webleser ??= {};
    let e = v.webleser[wer.discord];
    if (!e) {
      const ids = Object.keys(v.webleser);
      if (ids.length >= KANAL.webleser) delete v.webleser[ids.reduce((x, y) => (v.webleser[x].letzt <= v.webleser[y].letzt ? x : y))];
      e = v.webleser[wer.discord] = { name: wer.name, erst: jetzt, letzt: 0, status: "unverknuepft", gemeldet: 0 };
    }
    const melden = e.status === "unverknuepft" && jetzt - e.gemeldet >= KANAL.meldungMs;
    if (!melden && jetzt - e.letzt < TAG && e.name === wer.name) return;
    Object.assign(e, { name: wer.name, letzt: jetzt, ...(melden ? { gemeldet: jetzt } : {}) });
    this.k.verw.speichern();
    if (melden) this.objekte.meldung("notice_webleser_" + wer.discord, {
      titel: ("Neuer Webleser: " + wer.name).slice(0, 80), text: "Liest die geschuetzte Karte ohne Mitglieder-Verknuepfung.", art: "system", bis: new Date(jetzt + 30 * TAG).toISOString(),
    }, "teamintern", null, SYSTEM, ereignisse);
  }

  // ---- zusehen?objekte=1 ----

  zusehenStand(ws) {
    seitenweise(this.objekte.bestand(PUBLIK, OEFFENTLICH), (objekte, weiter) => json(ws, { objektStand: { aenderung: this.ablage.stand, objekte, ...(weiter ? { weiter: true } : {}) } }));
  }

  // ---- Integration (Milo) ----

  // POST /<karte>/dienst mit einer signierten Zusage der Art "dienst". Zwei getrennte Geheimnisse: DIENST_SECRET (Milo) nur
  // fuer diese drei Dinge, INSELBOT_SECRET nur fuer Tickets (inselbot.js, mit eigener Grenze).
  async dienst(token, m) {
    const t = await pruefen(token, [this.k.env.DIENST_SECRET], "dienst", this.name);
    if (!t) {
      if (!(await pruefen(token, [this.k.env.INSELBOT_SECRET], "dienst", this.name))) return { status: 401, daten: { ok: false, fehler: "kein_recht" } };
      // Ohne lesbares JSON (falscher Content-Type, ueber 8 KiB) ist m leer.
      if (m?.was !== "ticket") return { status: 400, daten: { ok: false, fehler: "ungueltig", hinweis: m ? "was" : "anfrage" } };
      return ticket(this, m);
    }
    const jetzt = Date.now();
    this.dienstZeiten = this.dienstZeiten.filter((z) => jetzt - z < 3600000);
    if (this.dienstZeiten.length >= KANAL.dienstJeStunde) return { status: 429, daten: { ok: false, fehler: "rate" } };
    const wer = { art: "dienst", name: zeile(String(t.name || "Dienst").slice(0, 40), 40) };
    const ereignisse = [];
    await this.listeHolen();
    const mitId = m?.discordId === true;
    const faellig = () => this.ablage.lebende("inbox").filter((n) => !n.daten.gelesenAm && !n.daten.discordWeitergeleitetAm && !n.daten.verborgenEmpfaengerAm
      && !this.ablage.stumm(n.daten.empfaenger.id).includes(n.daten.sender.id)
      && Date.parse(n.erstelltAm) <= jetzt - KANAL.weiterleitenNachMs && (mitId ? this.discordId(n.daten.empfaenger.id) : this.discordName(n.daten.empfaenger.id)));
    let daten = null;
    try {
      if (m?.was === "ankuendigung") {
        this.dienstZeiten.push(jetzt);
        const bis = m.bis === undefined ? jetzt + 7 * TAG : Date.parse(m.bis);
        const sichtbarkeit = m.sichtbarkeit === "oeffentlich" ? "oeffentlich" : "geschuetzt";
        if (!(bis > jetzt && bis <= jetzt + 7 * TAG)) return { status: 400, daten: { ok: false, fehler: "ungueltig", hinweis: "bis" } };
        this.objekte.noticesAufraeumen(ereignisse);
        if (this.ablage.lebende("notice").filter(zaehltAlsAnkuendigung).length >= 100) return { status: 400, daten: { ok: false, fehler: "limit" } };
        const o = this.objekte.meldung(`notice_discord_${jetzt.toString(36)}${zufallHex(4)}`, {
          titel: zeile(m.titel, 80, true, "Titel"), text: absatz(m.text, 1000), art: "discord", bis: new Date(bis).toISOString(),
        }, sichtbarkeit, null, wer, ereignisse);
        daten = { ok: true, id: o.id };
      } else if (m?.was === "faellige") {
        daten = { ok: true, nachrichten: faellig().slice(0, 20).map((n) => ({ id: n.id, discordName: this.discordName(n.daten.empfaenger.id),
          ...(mitId ? { discordId: this.discordId(n.daten.empfaenger.id) } : {}),
          an: n.daten.empfaenger.name, von: n.daten.sender.name, text: n.daten.text, gesendet: n.erstelltAm })) };
        if (daten.nachrichten.length) this.ablage.audit("dienst.faellige", wer, { anzahl: daten.nachrichten.length }, jetzt);
      } else if (m?.was === "weitergeleitet" && Array.isArray(m.ids)) {
        const ids = new Set(m.ids.slice(0, 20));
        let n = 0;
        for (const alt of faellig().filter((x) => ids.has(x.id))) {
          this.objekte.speichern({ ...alt, daten: { ...alt.daten, discordWeitergeleitetAm: new Date(jetzt).toISOString() }, rev: alt.rev + 1 }, "aendern", wer, ereignisse, alt);
          n++;
        }
        daten = { ok: true, anzahl: n };
      } else return { status: 400, daten: { ok: false, fehler: "ungueltig" } };
    } catch (e) {
      if (!e.code) throw e;
      return { status: 400, daten: { ok: false, fehler: e.code, hinweis: e.message } };
    }
    this.verteilen(ereignisse);
    return { daten };
  }

  // Der Ort eines Fotos, wie ihn Besucher erfahren duerfen: nur in einem Gebiet, das ihre Karte zeigt (welten.js), und nie
  // in einem ausgeblendeten. Ohne Gebiete ist die ganze Karte offen. Zurueck: { dimension (mit Vorsatz der Welt), x, z } oder null.
  besucherOrt(f) {
    const o = f.ort, welten = this.welten();
    if (!o) return null;
    let dim = f.dimension;
    if (welten) {
      const welt = welten.find((w) => w.id === f.welt);
      const drin = (g) => g.dim === f.dimension && o.x >= g.x1 && o.x <= g.x2 && o.z >= g.z1 && o.z <= g.z2
        && (!g.hoehe || ((o.y ?? NaN) >= g.hoehe.von && o.y <= g.hoehe.bis));
      if (!welt?.gebiete.some(drin)) return null;
      dim = zielDim(welt, f.dimension);
    }
    return this.k.verw.verborgen(dim, o.x, o.z) ? null : { dimension: dim, x: o.x, z: o.z };
  }

  // Freigegebene Fotos fuer die Webkarte, ohne Anmeldung (GET /<karte>/fotos): Stelle, Blickrichtung, Bild und Anzeigename.
  // Nur Stellen, die Besucher sehen.
  fotosOeffentlich() {
    return this.ablage.lebende("foto").filter((f) => f.daten.zustand === "frei" && this.besucherOrt(f)).map((f) => ({
      id: f.id, welt: f.welt, dimension: f.dimension, ort: { x: f.ort.x, z: f.ort.z }, erstelltVon: { name: f.erstelltVon?.name || "" },
      daten: { blob: f.daten.blob, richtung: f.daten.richtung, aufgenommen: f.daten.aufgenommen, zustand: "frei", ...(f.daten.galerie ? { galerie: true } : {}) },
    }));
  }

  async leeren() {
    this.ablage.leeren();
    this.verlauf.leeren();
    await this.blobs.leeren();
    this.galerie.leeren();
    this.zonenStand = null;
    this.objekte.leeren();
    this.zeit.stand.clear();
    this.zeit.gemeldet.clear();
  }
}
