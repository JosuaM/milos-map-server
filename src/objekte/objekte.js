// Die Objektoperationen (Vertrag Etappe 3, 4, 5 und 8.3). Eine Anfrage, eine Antwort und die Ereignisse, die daraus folgen.
// Verbindungen kennt dieses Modul nicht: Wer was davon erfaehrt, entscheidet kanal.js mit denselben Regeln (rechte.js).
import { TYPEN, TEILEN, GRENZEN, Fehler, felderPruefen, kopplungPruefen, punkte, packenPunkte, entpackenPunkte, ort, dimension, uuid, groesse, zeile, artGruppe, PLAN_ARTEN, PLAN_LINIEN } from "./typen.js";
import { sieht, darf, gekuerzt, istTeam, istHelfer, istMitglied, abgelaufen, imBoard, uebernehmer, beteiligtAmTeilen } from "./rechte.js";
import { teilen } from "./teilen.js";

const SEITE = 60000;                                  // so viele Zeichen Objekte je Antwort, dann wird geblaettert
const EIMER = { platz: 40, jeSekunde: 3 };            // Bremse gegen Anfragenfluten je Akteur
const STUNDE = 3600000, TAG = 86400000;
const HALTEN = 5000;                                  // so oft wird ein offener Strich spaetestens gespeichert (ms)
const DELTA_PUNKTE = 500;
// Freistufe: 100.000 geschriebene Zeilen am Tag, die Kartenteile brauchen davon den groessten Teil. So viele duerfen
// Objektanfragen schreiben. Verlauf und Zeit haben eigene Grenzen und zaehlen nicht.
export const ZEILEN_AM_TAG = { mitglied: 3000, team: 20000, mitglieder: 30000 };
// Behaelter und Gegenstaende melden sich von selbst: eigenes Budget, damit sie nie das Bearbeiten der Karte aufbrauchen.
export const TEILEN_AM_TAG = { spieler: 1500, alle: 10000 };
const OHNE_SCHREIBEN = ["lesen", "bekannt"];
// Was gegen die Obergrenze der Ankuendigungen zaehlt: von Menschen und vom Dienst angelegte, nicht die Meldungen des
// Servers (Abgehakt, Events, Webleser) und nicht die Tickets.
export const zaehltAlsAnkuendigung = (n) => !n.daten.ticket && (n.daten.art === "discord" || n.daten.quelle?.art !== "system");

const crockford = "0123456789abcdefghjkmnpqrstvwxyz";
export function neueId(typ, jetzt = Date.now()) {
  let zeit = "";
  for (let n = jetzt, i = 0; i < 10; i++, n = Math.floor(n / 32)) zeit = crockford[n % 32] + zeit;
  return `${typ}_${zeit}${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => crockford[b % 32]).join("")}`;
}

// Wer ein Minecraft-Konto hat, steht mit dessen Kennung da, auch als Discord-Stab ("betreiber"): Ohne Kennung erkennt der
// Server Eigenes nicht wieder (Postfach, Zeichnungen, Hilferuf). "betreiber" bleibt nur, wer kein Konto hat (Verwaltung).
export const alsAkteur = (a) => (a.uuid ? { art: "minecraft", id: a.uuid, name: a.name } : a.betreiber ? { art: "betreiber", name: a.name } : { art: "discord", id: a.discord, name: a.name });
export const SYSTEM = { art: "system", name: "Server" };

// Was ein Client bekommt: die Huelle aus dem Vertrag, ohne die inneren Felder.
export function ausgabe(o) {
  const { war, geloescht, aenderung, gehalten, ...rumpf } = o;
  const aus = { ...rumpf, aufbewahrung: o.typ === "notice" || o.daten.bis ? { art: "bis", bis: o.daten.bis } : o.typ === "death" || o.typ === "trace" ? { art: "kontingent" } : { art: "manuell" } };
  if (o.typ === "drawing") {
    const { p, ...daten } = o.daten;
    aus.daten = { ...daten, punkte: entpackenPunkte(p) };
  }
  if (o.typ === "area") {
    const { p, ...daten } = o.daten;
    aus.daten = { ...daten, ...(p ? { ringe: p.map(entpackenPunkte) } : {}) };
  }
  if (o.typ === "behaelter") {
    const { vorbesitzer, ...daten } = o.daten;
    aus.daten = daten;
  }
  return aus;
}
export const fuer = (a, o) => gekuerzt(a, ausgabe(o));

// Haette der Akteur dieses Objekt frueher sehen koennen? Nur dann erfaehrt er beim Nachholen, dass es weg ist.
function konnteSehen(a, o, moderation, board) {
  // Nie mehr als die Beteiligten: Die Nummer eines Behaelters nennt seine Stelle. Wer ihn an einen neuen Besitzer verloren hat,
  // erfaehrt es noch.
  if (o.typ === "behaelter" || o.typ === "gegenstand") return beteiligtAmTeilen(a, o) || (!!a.uuid && o.daten.vorbesitzer === a.uuid);
  if (o.typ === "inbox") return (moderation && istTeam(a)) || (!!a.uuid && (o.daten.sender?.id === a.uuid || o.daten.empfaenger?.id === a.uuid));
  if (o.typ === "trace") return !!a.uuid && o.daten.spieler?.id === a.uuid;
  // Wer ausgeladen wurde, muss erfahren, dass Gruppe und Striche weg sind (nur die ID, kein Inhalt).
  if (o.typ === "board" || ((o.typ === "drawing" || o.typ === "area") && o.daten.board)) return istMitglied(a);
  if (istTeam(a)) return true;
  return sieht(a, { ...o, geloescht: undefined, sichtbarkeit: o.war, daten: { ...o.daten, bis: undefined } }, { board });
}

const SICHTBAR_ALS = {
  waypoint_set: ["oeffentlich", "geschuetzt", "teamintern"],
  task: ["oeffentlich", "geschuetzt", "teamintern"],
  notice: ["oeffentlich", "geschuetzt", "teamintern"],
  area: ["oeffentlich", "geschuetzt"],
  behaelter: ["geschuetzt"], gegenstand: ["geschuetzt"],
  death: ["geschuetzt"], event: ["geschuetzt"], inbox: ["geschuetzt"], drawing: ["geschuetzt"], zone: ["geschuetzt"], board: ["geschuetzt"], foto: ["geschuetzt"],
};

export class Objekte {
  // { ablage, karte, jetzt, weltGibt(welt), person(uuid) -> {id, name}|null, blobs, verlauf }
  constructor(teile) {
    Object.assign(this, teile);
    this.jetzt ??= () => Date.now();
    this.eimer = new Map();
    // Heute je Akteur geschriebene Zeilen. Gespeichert, sonst begaenne die Zaehlung nach jedem Schlaf des Objekts neu.
    this.ablage.sql.exec("CREATE TABLE IF NOT EXISTS zeilenbremse (wer TEXT PRIMARY KEY, tag INTEGER NOT NULL, team INTEGER NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID");
    this.tag = { tag: 0, mitglieder: 0, je: new Map() };
    this.offen = new Set();                          // Striche, die noch nicht auf der Platte sind
  }

  // Sieht dieser Akteur das Objekt? Mit dem Nachschlagen der Gruppen.
  sieht(a, o, opt = {}) {
    return sieht(a, o, { ...opt, board: (id) => this.ablage.holen("board", id) });
  }

  bremse(a) {
    if (a.betreiber) return;                      // der Betreiber-Schluessel: admin.html darf viele Punkte nacheinander schreiben
    const wer = a.uuid || a.discord || "?", jetzt = this.jetzt();
    const e = this.eimer.get(wer) || { platz: EIMER.platz, zeit: jetzt };
    e.platz = Math.min(EIMER.platz, e.platz + ((jetzt - e.zeit) / 1000) * EIMER.jeSekunde);
    e.zeit = jetzt;
    this.eimer.set(wer, e);
    if (e.platz < 1) throw new Fehler("rate");
    e.platz--;
  }

  // Vor einer Aenderung: Ist das Tageskontingent an Zeilen aufgebraucht? Zurueck: die Funktion, die den Verbrauch bucht.
  kontingent(a, fuerTeilen = false) {
    const heute = Math.floor(this.jetzt() / TAG);
    const sql = this.ablage.sql;
    // Spalte "team": 0 Mitglied, 1 Team, 2 Teilen (eigene Zeile "t:<uuid>").
    if (this.tag.tag !== heute) {
      this.tag = { tag: heute, mitglieder: 0, teilen: 0, je: new Map() };
      sql.exec("DELETE FROM zeilenbremse WHERE tag < ?", heute);
      for (const z of sql.exec("SELECT wer, team, n FROM zeilenbremse").toArray()) {
        this.tag.je.set(z.wer, z.n);
        if (z.team === 0) this.tag.mitglieder += z.n;
        else if (z.team === 2) this.tag.teilen += z.n;
      }
    }
    const t = this.tag, team = istTeam(a);
    const art = fuerTeilen ? 2 : team ? 1 : 0;
    const wer = (fuerTeilen ? "t:" : "") + (a.uuid || a.discord || "?"), bisher = t.je.get(wer) || 0;
    if (fuerTeilen ? bisher >= TEILEN_AM_TAG.spieler || t.teilen >= TEILEN_AM_TAG.alle
      : bisher >= (team ? ZEILEN_AM_TAG.team : ZEILEN_AM_TAG.mitglied) || (!team && t.mitglieder >= ZEILEN_AM_TAG.mitglieder)) {
      throw new Fehler("limit", "Tagesgrenze fuer Aenderungen erreicht");
    }
    const vorher = this.ablage.geschrieben;
    return () => {
      let n = this.ablage.geschrieben - vorher;
      if (!n) return;
      n++;                                                   // die Zeile der Zaehlung selbst
      t.je.set(wer, (t.je.get(wer) || 0) + n);
      if (art === 0) t.mitglieder += n;
      else if (art === 2) t.teilen += n;
      sql.exec("INSERT OR REPLACE INTO zeilenbremse VALUES (?, ?, ?, ?)", wer, heute, art, t.je.get(wer));
      this.ablage.geschrieben++;
    };
  }

  // Nur fuer die Testkarte (kanal.leeren).
  leeren() {
    this.offen.clear();
    this.eimer.clear();
    this.ablage.sql.exec("DELETE FROM zeilenbremse");
    this.tag.tag = 0;
  }

  // m: { id, aktion, typ, objektId, rev, ab, filter, daten }. Zurueck: { antwort, ereignisse }.
  async ausfuehren(a, m) {
    const ereignisse = [];
    const id = Number.isSafeInteger(m?.id) ? m.id : null;
    try {
      if (!m || typeof m !== "object") throw new Fehler("ungueltig");
      this.bremse(a);
      const aktion = m.aktion;
      if (m.typ !== undefined && !TYPEN.includes(m.typ)) throw new Fehler("ungueltig", "Objektart");
      let erg;
      const geteilt = TEILEN.includes(m.typ);
      // Der Betreiber zaehlt nicht, ausser beim Teilen: Das meldet seine Mod genauso von selbst.
      const buchen = (a.betreiber && !geteilt) || OHNE_SCHREIBEN.includes(aktion) || m.typ === "trace" || m.typ === "time" ? null : this.kontingent(a, geteilt);
      if (aktion === "lesen") erg = await this.lesen(a, m);
      else if (aktion === "stumm" && m.typ === "inbox") erg = this.stumm(a, m.daten);
      else if (aktion === "blob_anbieten") {
        if (m.typ === "foto" ? !(istMitglied(a) && a.uuid) : !istHelfer(a)) throw new Fehler("kein_recht");
        if (m.typ === "foto" ? m.daten?.zweck !== "foto" : m.daten?.zweck === "foto") throw new Fehler("ungueltig", "zweck");
        if (!this.blobs) throw new Fehler("nicht_verfuegbar");
        erg = await this.blobs.anbieten(a, m.daten);
      } else {
        if (!m.typ) throw new Fehler("ungueltig", "Objektart");
        if (m.typ === "trace") {
          if (!this.verlauf) throw new Fehler("nicht_verfuegbar");
          erg = await this.verlauf.mutieren(a, m, ereignisse);
        } else if (m.typ === "time") erg = this.zeitMelden(a, m.daten, ereignisse);
        else if (geteilt && ["anlegen", "melden", "bekannt"].includes(aktion)) erg = teilen(this, a, m, ereignisse);
        else if (aktion === "anlegen") erg = this.anlegen(a, m.typ, m.daten, ereignisse);
        else {
          const bild = m.typ === "foto" && aktion === "loeschen" ? this.ablage.holen("foto", m.objektId)?.daten.blob : null;
          erg = this.aendern(a, m, ereignisse);
          if (bild) await this.blobs?.verwerfen(bild).catch((e) => console.error("Bild verwerfen:", e?.message || e));
        }
      }
      buchen?.();
      return { antwort: { id, ok: true, aenderung: this.ablage.stand, ...erg }, ereignisse };
    } catch (e) {
      if (!(e instanceof Fehler)) throw e;
      return { antwort: { id, ok: false, fehler: e.code, ...(e.message !== e.code ? { hinweis: e.message } : {}), ...(e.aktuell !== undefined ? { aktuellesObjekt: e.aktuell } : {}) }, ereignisse };
    }
  }

  // ---- Lesen ----

  lesen(a, m) {
    const filter = m.filter && typeof m.filter === "object" ? m.filter : {};
    const moderation = filter.moderation === true && istTeam(a);
    if (m.typ === "trace") {
      if (!this.verlauf) throw new Fehler("nicht_verfuegbar");
      return this.verlauf.lesen(a, m);
    }
    if (moderation) this.einsichtPostfach(a, m, filter);
    const nurVon = moderation && typeof filter.spieler === "string" ? filter.spieler : null;
    const jetzt = this.jetzt(), sicht = { moderation, jetzt };
    if (m.objektId !== undefined) {
      const o = m.typ && this.ablage.holen(m.typ, m.objektId);
      if (!o || o.geloescht || !this.sieht(a, o, sicht)) throw new Fehler("nicht_gefunden");
      return { rev: o.rev, objekt: fuer(a, o) };
    }
    let ab = Number.isSafeInteger(m.ab) && m.ab >= 0 ? m.ab : null;
    // Neuer als der Server, oder so alt, dass Loeschungen von damals nicht mehr bekannt sind.
    const neuLaden = ab !== null && (ab > this.ablage.stand || ab < this.ablage.horizont);
    if (neuLaden) ab = null;
    const nach = Number.isSafeInteger(filter.nach) ? filter.nach : null;
    const passt = (o) => (filter.sichtbarkeit === undefined || o.sichtbarkeit === filter.sichtbarkeit)
      && (filter.bereich === undefined || o.daten.bereich === filter.bereich)
      && (filter.welt === undefined || o.welt === filter.welt || o.welt === null)
      && (filter.event === undefined || o.daten.event === filter.event)
      && (nurVon === null || o.typ !== "inbox" || o.daten.sender?.id === nurVon || o.daten.empfaenger?.id === nurVon);
    const kandidaten = [];
    for (const typ of m.typ ? [m.typ] : TYPEN) {
      if (typ === "trace") continue;
      for (const o of this.ablage.art(typ).values()) {
        // Die Zeit hat keine Aenderungsnummer (sie wird nur ueberschrieben) und kommt mit jeder ersten Seite.
        if (typ === "time" ? nach === null : o.aenderung > Math.max(nach ?? -1, ab ?? -1)) kandidaten.push(o);
      }
    }
    kandidaten.sort((x, y) => (x.aenderung || 0) - (y.aenderung || 0));
    const objekte = [], geloescht = [];
    let menge = 0, weiter = null, letzte = nach;
    for (const o of kandidaten) {
      let eintrag = null, ziel = objekte;
      if (!o.geloescht && this.sieht(a, o, sicht)) {
        if (passt(o)) eintrag = fuer(a, o);
      } else if (ab !== null && konnteSehen(a, o, moderation, (id) => this.ablage.holen("board", id))) {
        eintrag = { typ: o.typ, objektId: o.id, rev: o.rev };
        ziel = geloescht;
      }
      if (!eintrag) continue;
      const laenge = JSON.stringify(eintrag).length;
      // Ohne Merkpunkt (nur Zeiten auf der Seite) gaebe es kein Weiterblaettern: Dann waechst diese Seite ueber das Mass.
      if (menge + laenge > SEITE && menge && letzte !== null) {
        weiter = letzte;
        break;
      }
      ziel.push(eintrag);
      menge += laenge;
      letzte = o.aenderung || letzte;
    }
    return { objekte, geloescht, neuLaden, ...(weiter !== null ? { weiter } : {}) };
  }

  // Das Team sieht in fremde Postfaecher: Das wird vermerkt, wer und wessen, nie der Inhalt.
  einsichtPostfach(a, m, filter) {
    const person = (p) => ({ id: p.id, name: p.name || "" });
    let wessen = null;
    if (m.objektId !== undefined) {
      const n = m.typ === "inbox" && this.ablage.holen("inbox", m.objektId);
      if (n && !n.geloescht && n.daten.sender.id !== a.uuid && n.daten.empfaenger.id !== a.uuid) wessen = [person(n.daten.sender), person(n.daten.empfaenger)];
    } else if (m.typ === undefined || m.typ === "inbox") {
      if (typeof filter.spieler !== "string") wessen = "alle";
      else if (filter.spieler !== a.uuid) wessen = [{ id: filter.spieler.slice(0, 32), name: this.person(filter.spieler)?.name || "" }];
    }
    if (wessen) this.ablage.einsicht(alsAkteur(a), "postfach", wessen, this.jetzt());
  }

  // Absender stummschalten: Der Empfaenger bestimmt, von wem er nichts mehr annimmt. Ohne daten.uuid nur die Liste.
  stumm(a, daten) {
    if (!istMitglied(a) || !a.uuid) throw new Fehler("kein_recht");
    if (daten?.uuid !== undefined) {
      const wen = uuid(daten.uuid), liste = new Set(this.ablage.stumm(a.uuid));
      if (typeof daten.an !== "boolean" || wen === a.uuid) throw new Fehler("ungueltig", "Absender");
      if (daten.an) {
        if (!liste.has(wen)) this.grenze(liste.size, GRENZEN.inbox.stumm, "stummgeschaltete Absender");
        liste.add(wen);
      } else liste.delete(wen);
      this.ablage.stummSetzen(a.uuid, [...liste]);
    }
    return { stumm: this.ablage.stumm(a.uuid).map((id) => ({ uuid: id, name: this.person(id)?.name || "" })) };
  }

  // Alles, was ein Akteur gerade sieht (Momentaufnahme fuer zusehen).
  bestand(a, typen) {
    const jetzt = this.jetzt(), aus = [];
    for (const typ of typen) for (const o of this.ablage.art(typ).values()) if (!o.geloescht && this.sieht(a, o, { jetzt })) aus.push(fuer(a, o));
    return aus;
  }

  // ---- Anlegen ----

  welt(v, pflicht) {
    if (v === undefined || v === null) {
      if (pflicht && !this.weltGibt(null)) throw new Fehler("ungueltig", "Welt fehlt");
      return null;
    }
    if (!Number.isSafeInteger(v) || !this.weltGibt(v)) throw new Fehler("ungueltig", "Welt unbekannt");
    return v;
  }
  sichtbarkeit(typ, v, vorgabe) {
    const aus = v === undefined ? vorgabe : v;
    if (!SICHTBAR_ALS[typ].includes(aus)) throw new Fehler("ungueltig", "Sichtbarkeit");
    return aus;
  }
  grenze(anzahl, max, was) {
    if (anzahl >= max) throw new Fehler("limit", was);
  }

  huelle(a, typ, id, felder) {
    const zeit = new Date(this.jetzt()).toISOString(), wer = alsAkteur(a);
    return {
      id, typ, rev: 1, karte: this.karte, welt: null, dimension: null, ort: null,
      erstelltVon: wer, erstelltAm: zeit, geaendertVon: wer, geaendertAm: zeit, sichtbarkeit: "geschuetzt", daten: felder,
    };
  }

  speichern(o, mutation, wer, ereignisse, vorher = null) {
    this.ablage.speichern(o, mutation, wer, new Date(this.jetzt()).toISOString());
    ereignisse.push({ vorher, nachher: o });
    return o;
  }

  // Ein Objekt zum Tombstone machen. Nur was zum Filtern noetig ist, bleibt.
  entfernen(o, wer, ereignisse, grund) {
    const zeit = new Date(this.jetzt()).toISOString();
    const daten = o.typ === "inbox" ? { sender: o.daten.sender, empfaenger: o.daten.empfaenger, globalGeloeschtAm: zeit, globalGeloeschtVon: wer }
      : o.typ === "task" ? { bereich: o.daten.bereich }
      : o.typ === "waypoint" ? { set: o.daten.set }
      : o.typ === "death" ? { spieler: o.daten.spieler }
      : o.typ === "board" ? { leiter: o.daten.leiter, mitglieder: o.daten.mitglieder }
      : (o.typ === "drawing" || o.typ === "area") && o.daten.board ? { board: o.daten.board }
      : o.typ === "foto" ? { zustand: o.daten.zustand }
      : o.typ === "behaelter" ? { besitzer: o.daten.besitzer, zuletzt: o.daten.zuletzt }
      : o.typ === "gegenstand" ? { besitzer: o.daten.besitzer, traeger: o.daten.traeger }
      : {};
    const neu = { ...o, rev: o.rev + 1, daten, ort: null, geaendertVon: wer, geaendertAm: zeit, geloescht: { am: zeit, von: wer, ...(grund ? { grund } : {}) } };
    this.offen.delete(o.id);
    return this.speichern(neu, "loeschen", wer, ereignisse, o);
  }

  anlegen(a, typ, daten, ereignisse) {
    if (!darf(a, "anlegen", typ, null, daten)) throw new Fehler("kein_recht");
    // Ein Todespunkt darf den Spieler nennen, aber nur den der Verbindung; gespeichert wird immer dieser.
    if (typ === "death" && daten?.spieler !== undefined) {
      if (uuid(daten.spieler?.id ?? daten.spieler) !== a.uuid) throw new Fehler("kein_recht", "nur der eigene Tod");
      const { spieler, ...rest } = daten;
      daten = rest;
    }
    const felder = felderPruefen(typ, daten, true);
    const jetzt = this.jetzt();
    const o = this.huelle(a, typ, neueId(typ, jetzt), felder);
    const lebende = this.ablage.lebende(typ);
    switch (typ) {
      case "waypoint_set": {
        this.setsAufraeumen(ereignisse);
        if (o.daten.bis === null) delete o.daten.bis;
        else if (o.daten.bis !== undefined) this.setBis(o.daten.bis);
        o.welt = this.welt(daten.welt, true);
        o.sichtbarkeit = this.sichtbarkeit(typ, daten.sichtbarkeit);
        this.grenze(lebende.length, GRENZEN.waypoint_set.karte, "Sets je Karte");
        this.grenze(lebende.filter((s) => s.welt === o.welt).length, GRENZEN.waypoint_set.welt, "Sets je Welt");
        break;
      }
      case "waypoint": {
        const set = this.ablage.holen("waypoint_set", felder.set);
        if (!set || set.geloescht) throw new Fehler("nicht_gefunden", "Set");
        if (daten.sichtbarkeit !== undefined && daten.sichtbarkeit !== set.sichtbarkeit) throw new Fehler("ungueltig", "Sichtbarkeit kommt vom Set");
        if (daten.welt !== undefined && daten.welt !== set.welt) throw new Fehler("ungueltig", "Welt kommt vom Set");
        o.welt = set.welt;
        o.sichtbarkeit = set.sichtbarkeit;
        felder.kopplung ??= "gekoppelt";
        kopplungPruefen(felder);
        if (Array.isArray(felder.mitglieder) && !felder.mitglieder.length) delete felder.mitglieder;
        this.wegpunktOrt(o);
        this.bilderPruefen(a, felder.bilder, []);
        this.grenze(lebende.length, GRENZEN.waypoint.karte, "Wegpunkte je Karte");
        this.grenze(lebende.filter((w) => w.daten.set === felder.set).length, GRENZEN.waypoint.set, "Wegpunkte je Set");
        if (groesse(felder) > GRENZEN.waypoint.bytes) throw new Fehler("limit", "Wegpunkt zu gross");
        break;
      }
      case "task": {
        this.ortHuelle(o, daten, true);
        Object.assign(felder, { beschreibung: felder.beschreibung ?? "", material: felder.material ?? [], bilder: felder.bilder ?? [], bereich: felder.bereich ?? "karte",
          status: "offen", uebernommen: [], uebernommenVon: null, uebernommenAm: null, erledigtVon: null, erledigtAm: null });
        o.sichtbarkeit = this.sichtbarkeit(typ, daten.sichtbarkeit, "geschuetzt");
        this.eventGibt(felder.event);
        this.grenze(lebende.length, GRENZEN.task.karte, "Aufgaben je Karte");
        this.taskPruefen(a, o, []);
        break;
      }
      case "death": {
        if (!a.uuid) throw new Fehler("kein_recht");
        o.welt = this.welt(daten.welt, true);
        o.dimension = dimension(daten.dimension);
        o.ort = { x: felder.x, y: felder.y, z: felder.z };
        this.eventGibt(felder.event);
        Object.assign(felder, { spieler: alsAkteur(a), zeit: o.erstelltAm, dimension: o.dimension });
        // Mengenring: die aeltesten Todespunkte desselben Kontingents weichen.
        const aelteste = (liste, max) => [...liste].sort((x, y) => x.erstelltAm.localeCompare(y.erstelltAm) || x.aenderung - y.aenderung).slice(0, Math.max(0, liste.length - max + 1));
        const eigene = aelteste(lebende.filter((d) => d.daten.spieler.id === a.uuid), GRENZEN.death.spieler);
        const rest = lebende.filter((d) => !eigene.includes(d));
        for (const alt of [...eigene, ...aelteste(rest, GRENZEN.death.karte)]) this.entfernen(alt, SYSTEM, ereignisse, "Mengengrenze");
        break;
      }
      case "notice": {
        o.welt = this.welt(daten.welt, false);
        o.sichtbarkeit = this.sichtbarkeit(typ, daten.sichtbarkeit, "geschuetzt");
        if (felder.art === "discord") throw new Fehler("ungueltig", "Discord-Ankuendigungen kommen nur ueber den Diensteingang");
        this.eventGibt(felder.event);
        this.noticeBis(felder);
        felder.quelle = alsAkteur(a);
        this.noticesAufraeumen(ereignisse);
        this.grenze(this.ablage.lebende("notice").filter(zaehltAlsAnkuendigung).length, GRENZEN.notice.karte, "Ankuendigungen");
        break;
      }
      case "event": {
        o.welt = this.welt(daten.welt, true);
        this.grenze(lebende.length, GRENZEN.event.karte, "Events je Karte");
        this.grenze(lebende.filter((e) => e.daten.zustand === "aktiv").length, GRENZEN.event.aktiv, "aktive Events");
        Object.assign(felder, { zustand: "aktiv", gestartetVon: alsAkteur(a), gestartetAm: o.erstelltAm, beendetVon: null, beendetAm: null });
        if (groesse(felder) > GRENZEN.event.bytes) throw new Fehler("limit", "Event zu gross");
        break;
      }
      case "inbox": {
        const sender = alsAkteur(a);
        if (!a.uuid) throw new Fehler("kein_recht");
        const empfaenger = this.person(felder.empfaenger);
        if (!empfaenger || empfaenger.id === a.uuid) throw new Fehler("nicht_gefunden", "Empfaenger");
        if (this.ablage.stumm(empfaenger.id).includes(a.uuid)) throw new Fehler("kein_recht", "Der Empfaenger nimmt von dir keine Nachrichten an");
        if (felder.text.length > GRENZEN.inbox.text) throw new Fehler("ungueltig", "Text zu lang");
        const alle = [...this.ablage.art("inbox").values()];
        if (!istHelfer(a) && alle.filter((n) => n.daten.sender?.id === a.uuid && Date.parse(n.erstelltAm) > jetzt - STUNDE).length >= GRENZEN.inbox.jeStunde) {
          throw new Fehler("rate", "hoechstens " + GRENZEN.inbox.jeStunde + " Nachrichten je Stunde");
        }
        this.grenze(lebende.length, GRENZEN.inbox.karte, "Postfach der Karte");
        const belegt = (wer) => lebende.filter((n) => (n.daten.sender.id === wer && !n.daten.verborgenSenderAm) || (n.daten.empfaenger.id === wer && !n.daten.verborgenEmpfaengerAm)).length;
        this.grenze(belegt(a.uuid), GRENZEN.inbox.spieler, "eigenes Postfach voll");
        this.grenze(belegt(empfaenger.id), GRENZEN.inbox.spieler, "Postfach des Empfaengers voll");
        Object.assign(felder, { sender, empfaenger, gelesenAm: null, verborgenSenderAm: null, verborgenEmpfaengerAm: null, globalGeloeschtAm: null, globalGeloeschtVon: null, discordWeitergeleitetAm: null });
        break;
      }
      case "drawing": {
        o.welt = this.welt(daten.welt, true);
        this.setGibt(felder.set, o.welt, a);
        o.dimension = dimension(daten.dimension);
        this.grenze(lebende.length, GRENZEN.drawing.karte, "Zeichnungen je Karte");
        this.grenze(lebende.filter((d) => d.erstelltVon.id === a.uuid).length, GRENZEN.drawing.ersteller, "Zeichnungen je Ersteller");
        felder.zustand ??= "fertig";
        if (felder.board) {
          const b = this.ablage.holen("board", felder.board);
          if (!b || b.geloescht || !(istTeam(a) || imBoard(a, b))) throw new Fehler("nicht_gefunden", "Gruppe");
        }
        this.strich(o, felder.punkte);
        break;
      }
      case "zone": {
        o.welt = this.welt(daten.welt, true);
        o.dimension = dimension(daten.dimension);
        Object.assign(felder, { zweck: "sperre", modus: "einfrieren", name: felder.name ?? "", hoehe: felder.hoehe ?? null, aktiv: felder.aktiv ?? true, oberflaeche: felder.oberflaeche ?? true });
        this.zoneRichten(o);
        this.zonenGrenze(o);
        this.ablage.audit("zone.anlegen", alsAkteur(a), { id: o.id }, jetzt);
        break;
      }
      case "board": {
        o.welt = this.welt(daten.welt, true);
        this.grenze(lebende.length, GRENZEN.board.karte, "Gruppen je Karte");
        this.grenze(lebende.filter((b) => b.daten.leiter.id === a.uuid).length, GRENZEN.board.leiter, "eigene Gruppen");
        Object.assign(felder, { leiter: { id: a.uuid, name: a.name }, mitglieder: [] });
        break;
      }
      case "area": {
        o.welt = this.welt(daten.welt, true);
        o.dimension = dimension(daten.dimension);
        o.sichtbarkeit = this.sichtbarkeit(typ, daten.sichtbarkeit, "geschuetzt");
        this.grenze(lebende.length, GRENZEN.area.karte, "Gebiete je Karte");
        const frei = (d) => artGruppe(d.art, d.plan) === "flaeche";
        if (frei(felder)) this.grenze(lebende.filter((g) => g.erstelltVon.id === a.uuid && frei(g.daten)).length, GRENZEN.area.ersteller, "eigene Gebiete");
        if (felder.board) {
          const b = this.ablage.holen("board", felder.board);
          if (!b || b.geloescht || !(istTeam(a) || imBoard(a, b))) throw new Fehler("nicht_gefunden", "Gruppe");
        }
        felder.zugewiesen = this.zugewiesen(felder.zugewiesen);
        this.setGibt(felder.set, o.welt, a);
        this.gebietRichten(o, felder.ringe);
        break;
      }
      case "foto": {
        o.welt = this.welt(daten.welt, true);
        this.setGibt(felder.set, o.welt, a);
        o.dimension = dimension(daten.dimension);
        o.ort = ort(daten.ort);
        this.grenze(lebende.length, GRENZEN.foto.karte, "Fotos je Karte");
        if (!this.blobs?.fotoFrei(a, felder.blob)) throw new Fehler("nicht_gefunden", "Bild");
        // Wer die Karte auch im Web nutzen darf, teilt ohne Pruefung.
        felder.zustand = this.direkt(a) ? "frei" : "wartet";
        // In die Galerie kommt es erst mit dem Ja des Teams; teilt das Team selbst, ist das schon eines.
        delete felder.galerie;
        if (istTeam(a)) felder.galerie = true;
        break;
      }
      default: throw new Fehler("ungueltig", "Objektart");
    }
    this.speichern(o, "anlegen", alsAkteur(a), ereignisse);
    if (typ === "event") this.eventMeldung(o, alsAkteur(a), ereignisse);
    return { rev: o.rev, objekt: fuer(a, o) };
  }

  wegpunktOrt(o) {
    const p = o.daten.positionen;
    const [dim, wo] = p.overworld ? ["overworld", p.overworld] : p.nether ? ["nether", p.nether] : ["end", p.end];
    o.dimension = dim;
    o.ort = { x: wo.x, y: wo.y ?? null, z: wo.z };
  }
  ortHuelle(o, daten, pflicht) {
    if (pflicht || daten.welt !== undefined) o.welt = this.welt(daten.welt, true);
    if (pflicht || daten.dimension !== undefined) o.dimension = dimension(daten.dimension);
    if (pflicht || daten.ort !== undefined) o.ort = ort(daten.ort);
  }
  eventGibt(id) {
    if (!id) return;
    const e = this.ablage.holen("event", id);
    if (!e || e.geloescht) throw new Fehler("nicht_gefunden", "Event");
  }
  taskPruefen(a, o, bisherigeBilder) {
    const andere = this.ablage.lebende("task").filter((t) => t.id !== o.id && t.welt === o.welt && t.daten.bereich === o.daten.bereich);
    this.grenze(andere.length, GRENZEN.task.bereich, "Aufgaben je Bereich und Welt");
    const { bilder, ...rest } = o.daten;
    if (groesse(rest) > GRENZEN.task.bytes) throw new Fehler("limit", "Aufgabe zu gross");
    // Fremde Bilder duerfen nicht angehaengt werden: Ueber eine oeffentliche Aufgabe waere sonst ein geschuetztes Bild oeffentlich.
    for (const id of bilder) {
      if (!bisherigeBilder.includes(id) && !this.blobs?.darfAnhaengen(a, id)) throw new Fehler("nicht_gefunden", "Bild");
    }
  }
  direkt(a) {
    return istTeam(a) || !!a.discord || !!this.webZugang?.(a.uuid);
  }
  // Bilder an einem Wegpunkt: nur eigene hochgeladene, das Team auch fremde.
  bilderPruefen(a, neue, bisherige) {
    for (const id of neue ?? []) if (!bisherige.includes(id) && !this.blobs?.darfAnhaengen(a, id)) throw new Fehler("nicht_gefunden", "Bild");
  }
  noticeBis(felder) {
    const bis = Date.parse(felder.bis), jetzt = this.jetzt();
    if (bis <= jetzt || bis > jetzt + GRENZEN.notice.tage[felder.art] * TAG) throw new Fehler("ungueltig", "bis");
  }
  setBis(wert) {
    const bis = Date.parse(wert), jetzt = this.jetzt();
    // Eine Viertelstunde Spielraum fuer falsch gehende Uhren.
    if (bis <= jetzt || bis > jetzt + GRENZEN.waypoint_set.tage * TAG + 900000) throw new Fehler("ungueltig", "bis");
  }
  // Abgelaufene Wegpunkt-Sets gehen samt ihren Punkten.
  setsAufraeumen(ereignisse) {
    const jetzt = this.jetzt();
    for (const set of [...this.ablage.lebende("waypoint_set")]) {
      if (!abgelaufen(set, jetzt)) continue;
      for (const w of [...this.ablage.lebende("waypoint")]) if (w.daten.set === set.id) this.entfernen(w, SYSTEM, ereignisse, "Set abgelaufen");
      this.setLoesen(set, SYSTEM, ereignisse);
      this.entfernen(set, SYSTEM, ereignisse, "abgelaufen");
    }
  }
  noticesAufraeumen(ereignisse) {
    const jetzt = this.jetzt();
    for (const n of this.ablage.lebende("notice")) if (abgelaufen(n, jetzt)) this.entfernen(n, SYSTEM, ereignisse, "abgelaufen");
  }
  // Eine Meldung des Servers selbst mit fester ID: neu anlegen oder auffrischen. Grenzen halten sie nicht auf.
  meldung(id, felder, sichtbarkeit, welt, wer, ereignisse) {
    const vorher = this.ablage.holen("notice", id);
    const zeit = new Date(this.jetzt()).toISOString();
    const o = {
      id, typ: "notice", rev: (vorher?.rev || 0) + 1, karte: this.karte, welt, dimension: null, ort: null,
      erstelltVon: vorher?.erstelltVon || wer, erstelltAm: vorher?.erstelltAm || zeit, geaendertVon: wer, geaendertAm: zeit, sichtbarkeit,
      daten: { ...felder, quelle: SYSTEM }, war: vorher?.war,
    };
    this.speichern(o, vorher ? "aendern" : "anlegen", wer, ereignisse, vorher && !vorher.geloescht ? vorher : null);
    return o;
  }
  eventMeldung(e, wer, ereignisse) {
    const aktiv = e.daten.zustand === "aktiv";
    this.meldung("notice_" + e.id, {
      titel: zeile((aktiv ? "Event: " : "Event beendet: ") + e.daten.name, 200).slice(0, 80), text: "", art: "event", event: e.id,
      bis: new Date(this.jetzt() + (aktiv ? GRENZEN.notice.tage.event : 1) * TAG).toISOString(),
    }, "geschuetzt", e.welt, wer, ereignisse);
  }
  strich(o, neue) {
    const form = o.daten.form;
    const alle = [...(o.daten.p ? entpackenPunkte(o.daten.p) : []), ...neue];
    if (form === "freihand" ? alle.length < 1 : alle.length !== 2) throw new Fehler("ungueltig", "Punkte");
    if (alle.length > GRENZEN.drawing.punkte) throw new Fehler("limit", "Punkte");
    const xs = alle.map((q) => q[0]), zs = alle.map((q) => q[1]);
    const daten = { ...o.daten, p: packenPunkte(alle), bereich: { x1: Math.min(...xs), z1: Math.min(...zs), x2: Math.max(...xs), z2: Math.max(...zs) } };
    delete daten.punkte;
    if (groesse(daten) > GRENZEN.drawing.bytes) throw new Fehler("limit", "Zeichnung zu gross");
    o.daten = daten;
    o.ort = { x: alle[0][0], y: null, z: alle[0][1] };
  }
  zugewiesen(wen) {
    if (!wen) return null;
    const p = this.person(wen);
    if (!p) throw new Fehler("nicht_gefunden", "Spieler");
    return { id: p.id, name: p.name };
  }
  setGibt(id, welt, a) {
    if (!id) return;
    const set = this.ablage.holen("waypoint_set", id);
    if (!set || set.geloescht || set.welt !== welt || !this.sieht(a, set, { jetzt: this.jetzt() })) throw new Fehler("nicht_gefunden", "Set");
  }
  // Ein Set geht: Seine Gebiete bleiben, ohne Set. Wer keine eigene Farbe hat, behaelt die bisherige des Sets.
  setLoesen(set, wer, ereignisse) {
    const zeit = new Date(this.jetzt()).toISOString();
    for (const g of [...this.ablage.lebende("area"), ...this.ablage.lebende("drawing"), ...this.ablage.lebende("foto")]) {
      if (g.daten.set !== set.id) continue;
      const { set: weg, ...daten } = g.daten;
      if (g.typ === "area" && !daten.farbe && artGruppe(daten.art, daten.plan) === "flaeche") daten.farbe = set.daten.farbe || "#ffaa00";
      this.speichern({ ...g, daten, rev: g.rev + 1, geaendertVon: wer, geaendertAm: zeit }, "aendern", wer, ereignisse, g);
    }
  }
  // Ringe gepackt ablegen. In Sperrzonen wird nichts angenommen; gerechnet wird mit den umschliessenden Rechtecken.
  // neu: die Ringe (Flaechen) oder nichts (Strasse und Wegpunkt haben eine "linie").
  gebietRichten(o, neu) {
    const d = { ...o.daten };
    const gruppe = artGruppe(d.art, d.plan), linie = PLAN_LINIEN.includes(d.art);
    if (d.art === "flaeche") delete d.art;
    if (gruppe === "plan") {
      if (!d.plan) throw new Fehler("ungueltig", "Plan fehlt");
      if (!PLAN_ARTEN.includes(d.art)) throw new Fehler("ungueltig", "Art ist im Dorfplan fest");
      if (d.board) throw new Fehler("ungueltig", "Dorfplan ohne Gruppe");
      if (linie) {
        const l = d.linie, mindestens = d.art === "strasse" ? 2 : 1;
        if (!l || l.length < mindestens || (d.art === "waypoint" && l.length > 1)) throw new Fehler("ungueltig", "Linie");
        if (d.art === "strasse") d.breite ??= 3;
        if (d.griffe && d.griffe.length !== l.length) throw new Fehler("ungueltig", "Kurven");
        if (!d.griffe?.some(Boolean)) delete d.griffe;
        neu = null;
      } else {
        delete d.linie;
        delete d.griffe;
        delete d.breite;
        // Nur beim Anlegen: Danach bleibt "ohne Status" auch ohne.
        if (o.rev === 1 && (d.art === "haus" || d.art === "grundstueck" || d.art === "feld")) d.zustand ??= "fertig";
      }
    } else {
      if (d.plan || d.linie) throw new Fehler("ungueltig", "nur Dorfplan");
      if (!d.name) throw new Fehler("ungueltig", "Name fehlt");
    }
    if (!linie && !neu) throw new Fehler("ungueltig", "Ringe fehlen");
    if (gruppe === "projekt") {
      // Die Kartenschichten rechnen in Rechtecken: Eine Projektflaeche ist genau eines.
      const [ring, ...mehr] = neu;
      if (mehr.length || ring.length !== 4 || ring.some(([x, z], i) => { const [u, v] = ring[(i + 1) % 4]; return (x === u) === (z === v); })
        || o.dimension !== "overworld" || d.board) throw new Fehler("ungueltig", "Projektflaechen sind Rechtecke der Oberwelt");
    }
    for (const n of ["einrichtung", "besitzer", "notiz", "bearbeiter", "bearbeiterSeit", "name", "gebiet", "set", "farbe", "zustand"]) if (d[n] === "") delete d[n];
    if (d.mitglieder && !d.mitglieder.length) delete d.mitglieder;
    if (d.zustand !== "imbau") {
      delete d.bearbeiter;
      delete d.bearbeiterSeit;
    }
    const alle = linie ? d.linie : neu.flat(), xs = alle.map((q) => q[0]), zs = alle.map((q) => q[1]);
    const bereich = { x1: Math.min(...xs), z1: Math.min(...zs), x2: Math.max(...xs), z2: Math.max(...zs) };
    if (d.board && o.sichtbarkeit !== "geschuetzt") throw new Fehler("ungueltig", "Gruppen-Gebiete sind nicht oeffentlich");
    const gesperrt = this.ablage.lebende("zone").some((z) => z.daten.aktiv && z.welt === o.welt && z.dimension === o.dimension
      && bereich.x1 <= z.daten.x2 && (linie ? bereich.x2 >= z.daten.x1 : bereich.x2 > z.daten.x1)
      && bereich.z1 <= z.daten.z2 && (linie ? bereich.z2 >= z.daten.z1 : bereich.z2 > z.daten.z1));
    // Eine Projektflaeche darf ueber Sperrzonen liegen: Die gelten weiter.
    if (gesperrt && gruppe !== "projekt") throw new Fehler("kein_recht", "Sperrzone");
    const daten = { ...d, ...(linie ? {} : { p: neu.map(packenPunkte) }), bereich };
    delete daten.ringe;
    if (linie) delete daten.p;
    if (groesse(daten) > GRENZEN.area.bytes) throw new Fehler("limit", "Gebiet zu gross");
    o.daten = daten;
    o.ort = { x: alle[0][0], y: null, z: alle[0][1] };
  }
  zoneRichten(o) {
    const d = o.daten;
    [d.x1, d.x2] = [Math.min(d.x1, d.x2), Math.max(d.x1, d.x2)];
    [d.z1, d.z2] = [Math.min(d.z1, d.z2), Math.max(d.z1, d.z2)];
    o.ort = { x: Math.floor((d.x1 + d.x2) / 2), y: null, z: Math.floor((d.z1 + d.z2) / 2) };
  }
  zonenGrenze(o) {
    if (o.daten.aktiv) this.grenze(this.ablage.lebende("zone").filter((z) => z.id !== o.id && z.daten.aktiv).length, GRENZEN.zone.aktiv, "Sperrzonen");
  }

  // ---- Aendern und Loeschen ----

  aendern(a, m, ereignisse) {
    const typ = m.typ, aktion = m.aktion, daten = m.daten && typeof m.daten === "object" ? m.daten : {};
    const moderation = istTeam(a);
    const alt = this.ablage.holen(typ, m.objektId);
    // Wer ein Objekt nicht sehen darf, erfaehrt auch nicht, dass es das gibt.
    if (!alt || alt.geloescht || !this.sieht(a, alt, { moderation, jetzt: this.jetzt() })) throw new Fehler("nicht_gefunden");
    if (!darf(a, aktion, typ, alt, daten)) throw new Fehler("kein_recht");
    if (aktion === "fortschreiben") return this.fortschreiben(a, alt, daten, ereignisse);
    if (m.rev !== alt.rev) {
      if (!Number.isSafeInteger(m.rev)) throw new Fehler("ungueltig", "rev fehlt");
      // Die Antwort traegt den Stand mit: Bei einer fremden Nachricht ist das eine Einsicht.
      if (typ === "inbox") this.einsichtPostfach(a, { typ, objektId: alt.id }, {});
      throw Object.assign(new Fehler("konflikt"), { aktuell: fuer(a, alt) });
    }
    const wer = alsAkteur(a), zeit = new Date(this.jetzt()).toISOString();
    const neu = { ...alt, daten: { ...alt.daten }, rev: alt.rev + 1, geaendertVon: wer, geaendertAm: zeit };
    const fremd = !!alt.erstelltVon?.id && alt.erstelltVon.id !== (a.uuid || a.discord);
    if (aktion === "loeschen") {
      if (typ === "waypoint_set") {
        for (const w of this.ablage.lebende("waypoint")) if (w.daten.set === alt.id) this.entfernen(w, wer, ereignisse, "Set geloescht");
        this.setLoesen(alt, wer, ereignisse);
      }
      if (typ === "board") {
        for (const d of [...this.ablage.lebende("drawing"), ...this.ablage.lebende("area")]) if (d.daten.board === alt.id) this.entfernen(d, wer, ereignisse, "Gruppe geloescht");
      }
      if (typ === "zone" || typ === "inbox" || (fremd && ["drawing", "death", "task", "board", "foto", "area"].includes(typ))) this.ablage.audit(typ + ".loeschen", wer, { id: alt.id }, this.jetzt());
      const weg = this.entfernen(alt, wer, ereignisse);
      return { rev: weg.rev, objekt: null };
    }
    switch (aktion) {
      case "aendern": this.felderAendern(a, neu, alt, daten, ereignisse); break;
      case "hilfe": {
        if (alt.daten.hilfeAm) throw new Fehler("konflikt", "schon gerufen");
        neu.daten.hilfeAm = zeit;
        break;
      }
      case "uebernehmen": {
        if (alt.daten.status === "erledigt") throw new Fehler("konflikt", "schon erledigt");
        const liste = [...uebernehmer(alt.daten)], ich = a.uuid || a.discord;
        if (!liste.some((p) => p.id === ich)) liste.push({ id: ich, name: wer.name });
        Object.assign(neu.daten, { status: "uebernommen", uebernommen: liste, uebernommenVon: alt.daten.uebernommenVon || wer, uebernommenAm: alt.daten.uebernommenAm || zeit });
        break;
      }
      case "freigeben": {
        if (alt.daten.status !== "uebernommen") throw new Fehler("konflikt", "nicht uebernommen");
        const bisher = uebernehmer(alt.daten), ich = a.uuid || a.discord;
        // Nur sich selbst; das Team ohne eigene Uebernahme raeumt alle ab.
        const liste = bisher.some((p) => p.id === ich) ? bisher.filter((p) => p.id !== ich) : [];
        if (!bisher.some((p) => p.id === ich)) this.ablage.audit("task.freigeben", wer, { id: alt.id }, this.jetzt());
        const erster = !liste.length ? null : liste[0].id === alt.daten.uebernommenVon?.id ? alt.daten.uebernommenVon : { art: "minecraft", ...liste[0] };
        Object.assign(neu.daten, { status: liste.length ? "uebernommen" : "offen", uebernommen: liste, uebernommenVon: erster, uebernommenAm: liste.length ? alt.daten.uebernommenAm : null });
        break;
      }
      case "einladen":
      case "ausladen": {
        if (typ !== "board") throw new Fehler("ungueltig", "Aktion");
        const wen = uuid(daten.uuid), liste = alt.daten.mitglieder.filter((p) => p.id !== wen);
        if (aktion === "einladen") {
          const p = this.person(wen);
          if (!p || wen === alt.daten.leiter.id) throw new Fehler("nicht_gefunden", "Spieler");
          this.grenze(liste.length, GRENZEN.board.mitglieder, "Mitglieder der Gruppe");
          liste.push({ id: p.id, name: p.name });
        }
        neu.daten.mitglieder = liste;
        break;
      }
      case "abhaken": {
        const erledigt = daten.erledigt !== false;
        Object.assign(neu.daten, erledigt ? { status: "erledigt", erledigtVon: wer, erledigtAm: zeit }
          : { status: alt.daten.uebernommenVon ? "uebernommen" : "offen", erledigtVon: null, erledigtAm: null });
        break;
      }
      case "gelesen": neu.daten.gelesenAm ??= zeit; break;
      case "ausblenden": {
        if (alt.daten.sender.id === a.uuid) neu.daten.verborgenSenderAm ??= zeit;
        else neu.daten.verborgenEmpfaengerAm ??= zeit;
        break;
      }
      default: throw new Fehler("ungueltig", "Aktion");
    }
    this.speichern(neu, aktion, wer, ereignisse, alt);
    // Neu Eingeladene holen nur Geaendertes nach: Die Striche der Gruppe bekommen deshalb einen neuen Stand.
    if (aktion === "einladen") {
      for (const d of [...this.ablage.lebende("drawing"), ...this.ablage.lebende("area")]) if (d.daten.board === neu.id) this.speichern({ ...d, rev: d.rev + 1 }, "aendern", wer, ereignisse, d);
    }
    if (aktion === "abhaken") this.meldung("notice_" + neu.id, {
      titel: (neu.daten.status === "erledigt" ? "Abgehakt: " : "Wieder offen: ") + alt.daten.titel.slice(0, 60),
      text: zeile(wer.name, 40), art: "system", aktion: "aufgaben_oeffnen", bis: new Date(this.jetzt() + 7 * TAG).toISOString(),
    }, "teamintern", neu.welt, wer, ereignisse);
    if (typ === "event") this.eventMeldung(neu, wer, ereignisse);
    const nochSichtbar = this.sieht(a, neu, { moderation, jetzt: this.jetzt() });
    return { rev: neu.rev, objekt: nochSichtbar ? fuer(a, neu) : null };
  }

  felderAendern(a, neu, alt, daten, ereignisse) {
    const typ = neu.typ;
    // null nimmt bei Wegpunkten Farbe oder Symbol, bei Sets Farbe, Linienart und Staerke und bei Gebieten die eigene Farbe
    // wieder weg (weglassen heisst: bleibt).
    const NEHMBAR = { waypoint: ["icon", "farbe"], waypoint_set: ["farbe", "linienart", "staerke"], area: ["farbe"] };
    const weg = (NEHMBAR[typ] || []).filter((n) => daten?.[n] === null);
    const felder = felderPruefen(typ, weg.length ? Object.fromEntries(Object.entries(daten).filter(([n]) => !weg.includes(n))) : daten, false);
    if (["drawing", "foto", "area"].includes(typ)) this.setGibt(felder.set, neu.welt, a);
    Object.assign(neu.daten, felder);
    for (const n of weg) delete neu.daten[n];
    if (daten.sichtbarkeit !== undefined && typ !== "waypoint") neu.sichtbarkeit = this.sichtbarkeit(typ, daten.sichtbarkeit);
    switch (typ) {
      case "waypoint_set": {
        if (daten.welt !== undefined && daten.welt !== alt.welt) throw new Fehler("ungueltig", "Welt ist fest");
        if (neu.daten.bis === null) delete neu.daten.bis;
        else if (felder.bis !== undefined) this.setBis(felder.bis);
        if (neu.sichtbarkeit !== alt.sichtbarkeit) {
          for (const w of this.ablage.lebende("waypoint")) {
            if (w.daten.set !== alt.id) continue;
            this.speichern({ ...w, sichtbarkeit: neu.sichtbarkeit, rev: w.rev + 1, geaendertVon: neu.geaendertVon, geaendertAm: neu.geaendertAm }, "aendern", neu.geaendertVon, ereignisse, w);
          }
        }
        break;
      }
      case "waypoint": {
        if (daten.sichtbarkeit !== undefined && daten.sichtbarkeit !== alt.sichtbarkeit) throw new Fehler("ungueltig", "Sichtbarkeit kommt vom Set");
        if (daten.welt !== undefined && daten.welt !== alt.welt) throw new Fehler("ungueltig", "Welt kommt vom Set");
        kopplungPruefen(neu.daten);
        if (Array.isArray(neu.daten.mitglieder) && !neu.daten.mitglieder.length) delete neu.daten.mitglieder;
        this.wegpunktOrt(neu);
        this.bilderPruefen(a, felder.bilder, alt.daten.bilder ?? []);
        if (groesse(neu.daten) > GRENZEN.waypoint.bytes) throw new Fehler("limit", "Wegpunkt zu gross");
        break;
      }
      case "task": {
        this.ortHuelle(neu, daten, false);
        if (felder.event !== undefined) this.eventGibt(felder.event);
        this.taskPruefen(a, neu, alt.daten.bilder);
        break;
      }
      case "notice": {
        if (daten.welt !== undefined) neu.welt = this.welt(daten.welt, false);
        if (felder.event !== undefined) this.eventGibt(felder.event);
        if (felder.bis !== undefined) this.noticeBis(neu.daten);
        break;
      }
      case "event": {
        if (felder.zustand === "beendet") {
          if (alt.daten.zustand === "beendet") throw new Fehler("konflikt", "schon beendet");
          Object.assign(neu.daten, { beendetVon: neu.geaendertVon, beendetAm: neu.geaendertAm });
        }
        if (groesse(neu.daten) > GRENZEN.event.bytes) throw new Fehler("limit", "Event zu gross");
        break;
      }
      case "foto": {
        // Ein Klick genuegt: Wer ein wartendes Foto freigibt, nimmt es damit auch in die Galerie.
        if (alt.daten.zustand === "wartet" && neu.daten.zustand === "frei" && felder.galerie === undefined) neu.daten.galerie = true;
        break;
      }
      case "area": {
        if (artGruppe(neu.daten.art, neu.daten.plan) !== artGruppe(alt.daten.art, alt.daten.plan)) throw new Fehler("ungueltig", "Art ist fest");
        if (felder.zugewiesen !== undefined) neu.daten.zugewiesen = this.zugewiesen(felder.zugewiesen);
        const ringeNeu = felder.ringe ?? alt.daten.p?.map(entpackenPunkte) ?? null;
        delete neu.daten.p;
        this.gebietRichten(neu, ringeNeu);
        break;
      }
      case "drawing": {
        if (felder.punkte !== undefined || felder.form !== undefined) {
          const punkteNeu = felder.punkte ?? entpackenPunkte(alt.daten.p);
          delete neu.daten.p;
          this.strich(neu, punkteNeu);
        }
        break;
      }
      case "zone": {
        this.ortHuelle(neu, { welt: daten.welt, dimension: daten.dimension }, false);
        this.zoneRichten(neu);
        this.zonenGrenze(neu);
        this.ablage.audit("zone.aendern", neu.geaendertVon, { id: neu.id }, this.jetzt());
        break;
      }
    }
  }

  // Ein offener Strich waechst. Alle paar Sekunden und beim Abschluss kommt er auf die Platte.
  fortschreiben(a, alt, daten, ereignisse) {
    if (alt.typ !== "drawing") throw new Fehler("ungueltig", "Aktion");
    if (alt.daten.zustand !== "offen") throw new Fehler("konflikt", "schon fertig");
    const neue = punkte(daten.punkte ?? []);
    if (neue.length > DELTA_PUNKTE) throw new Fehler("limit", "zu viele Punkte auf einmal");
    const o = { ...alt, daten: { ...alt.daten }, rev: alt.rev + 1, geaendertVon: alsAkteur(a), geaendertAm: new Date(this.jetzt()).toISOString() };
    if (neue.length) this.strich(o, neue);
    if (daten.fertig === true) {
      o.daten.zustand = "fertig";
      this.offen.delete(o.id);
      this.speichern(o, "fortschreiben", o.geaendertVon, ereignisse, alt);
    } else {
      o.gehalten = alt.gehalten ?? this.jetzt();
      if (this.jetzt() - o.gehalten >= HALTEN) {
        o.gehalten = this.jetzt();
        this.ablage.festhalten(o);
        this.offen.delete(o.id);
      } else {
        this.ablage.merken(o);
        this.offen.add(o.id);
      }
      ereignisse.push({ delta: { o, punkte: neue } });
    }
    return { rev: o.rev };
  }

  // Offene Striche auf die Platte bringen (vom gebuendelten Schreiben gerufen).
  haltenAlle() {
    for (const id of this.offen) {
      const o = this.ablage.holen("drawing", id);
      if (o && !o.geloescht) this.ablage.festhalten({ ...o, gehalten: this.jetzt() });
    }
    this.offen.clear();
  }
  // Verbindung weg: Seine offenen Striche gelten als fertig.
  abschliessen(uuidVon) {
    const ereignisse = [];
    for (const o of this.ablage.lebende("drawing")) {
      if (o.daten.zustand !== "offen" || o.erstelltVon.id !== uuidVon) continue;
      this.offen.delete(o.id);
      this.speichern({ ...o, daten: { ...o.daten, zustand: "fertig" }, rev: o.rev + 1 }, "fortschreiben", SYSTEM, ereignisse, o);
    }
    return ereignisse;
  }

  // ---- Zeit ----

  // Zeit je Welt und Dimension: kein Verlauf, keine Aenderungsnummer, nur der juengste glaubwuerdige Stand (zeit.js).
  zeitMelden(a, daten, ereignisse) {
    if (!darf(a, "anlegen", "time")) throw new Fehler("kein_recht");
    if (!daten || !Number.isInteger(daten.ticks) || daten.ticks < 0 || daten.ticks >= 24000) throw new Fehler("ungueltig", "ticks");
    if (!this.zeit) throw new Fehler("nicht_verfuegbar");
    return this.zeit.melden(a, this.welt(daten.welt, true), dimension(daten.dimension), daten.ticks, ereignisse);
  }
}
