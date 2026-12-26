// Die Objekte einer Karte in der SQLite ihres Durable Objects. Gelesen wird je Art einmal und dann aus dem Speicher.
//   objekte  aktuelle Objekte und Tombstones (ein Tombstone ist dieselbe Zeile ohne Nutzdaten). Je Art bleiben hoechstens
//            GRABSTEINE; faellt einer weg, muss neu laden, wer einen aelteren Stand hat (horizont). Uebernommenes ("_alt_")
//            bleibt immer, sonst brachte eine zweite Migration Geloeschtes zurueck.
//   journal  wer hat wann was geaendert (die letzten JOURNAL Eintraege); seine hoechste Nummer ist die Aenderungsnummer der Karte
//   audit    Moderations- und Rechtevorgaenge, als Ring
//   stumm    je Empfaenger die Absender, von denen er keine Nachrichten annimmt
//   einsichten  wer im Team wann wessen Verlauf oder Postfach angesehen hat (nie Inhalte), eigener Ring: Blaettern in fremden
//               Daten darf die Rechteaenderungen nicht verdraengen
// Geschrieben wird je Aenderung eine Zeile Objekt und eine Zeile Journal. Indizes gibt es keine, jeder kostet eine weitere Zeile.
const JOURNAL = 5000, AUDIT = 2000, EINSICHTEN = 1000;
const EINSICHT_GLEICH = 15 * 60000;                 // gleiche Person, Art und Ziel: so lange ein Eintrag
export const GRABSTEINE = 2000;
const WEITE = { teamintern: 0, geschuetzt: 1, oeffentlich: 2 };

export class Ablage {
  constructor(sql) {
    this.sql = sql;
    sql.exec("CREATE TABLE IF NOT EXISTS objekte (typ TEXT NOT NULL, id TEXT NOT NULL, daten TEXT NOT NULL, PRIMARY KEY (typ, id)) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS journal (aenderung INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS audit (nr INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS einsichten (nr INTEGER PRIMARY KEY, daten TEXT NOT NULL)");
    this.ring = null;                              // die Einsichten, erst beim ersten Gebrauch gelesen
    sql.exec("CREATE TABLE IF NOT EXISTS stumm (uuid TEXT PRIMARY KEY, daten TEXT NOT NULL) WITHOUT ROWID");
    this.stummCache = new Map();
    sql.exec("CREATE TABLE IF NOT EXISTS horizont (id INTEGER PRIMARY KEY, aenderung INTEGER NOT NULL)");
    this.horizont = sql.exec("SELECT aenderung FROM horizont WHERE id = 1").toArray()[0]?.aenderung || 0;
    this.cache = new Map();
    this.stand = sql.exec("SELECT COALESCE(MAX(aenderung), 0) AS n FROM journal").toArray()[0].n;
    this.auditNr = sql.exec("SELECT COALESCE(MAX(nr), 0) AS n FROM audit").toArray()[0].n;
    this.geschrieben = 0;
  }
  // Alle Objekte einer Art, auch Geloeschte (mit .geloescht).
  art(typ) {
    let liste = this.cache.get(typ);
    if (!liste) {
      liste = new Map();
      for (const zeile of this.sql.exec("SELECT id, daten FROM objekte WHERE typ = ?", typ)) liste.set(zeile.id, JSON.parse(zeile.daten));
      this.cache.set(typ, liste);
    }
    return liste;
  }
  lebende(typ) {
    return [...this.art(typ).values()].filter((o) => !o.geloescht);
  }
  holen(typ, id) {
    return typeof id === "string" ? this.art(typ).get(id) || null : null;
  }
  // Nur im Speicher (laufende Striche, Zeit). Auf die Platte bringt das erst festhalten.
  merken(o) {
    this.art(o.typ).set(o.id, o);
  }
  festhalten(o) {
    this.merken(o);
    this.sql.exec("INSERT INTO objekte VALUES (?, ?, ?) ON CONFLICT (typ, id) DO UPDATE SET daten = excluded.daten", o.typ, o.id, JSON.stringify(o));
    this.geschrieben++;
  }
  // Eine Aenderung: neue Aenderungsnummer, Objekt und Journalzeile. war: die weiteste Sichtbarkeit, die es je hatte.
  speichern(o, mutation, akteur, zeit) {
    o.aenderung = ++this.stand;
    if (!o.war || WEITE[o.sichtbarkeit] > WEITE[o.war]) o.war = o.sichtbarkeit;
    this.festhalten(o);
    this.sql.exec("INSERT INTO journal VALUES (?, ?)", o.aenderung, JSON.stringify({ typ: o.typ, id: o.id, rev: o.rev, art: mutation, akteur, zeit }));
    this.geschrieben++;
    if (o.aenderung % 100 === 0) this.sql.exec("DELETE FROM journal WHERE aenderung <= ?", o.aenderung - JOURNAL);
    if (o.geloescht) this.grabsteinePruefen(o.typ);
    return o;
  }
  // Selten: erst ein Zehntel ueber der Grenze wird auf die Grenze zurueckgeschnitten.
  grabsteinePruefen(typ) {
    const liste = this.art(typ);
    if (liste.size <= GRABSTEINE) return;
    const tot = [...liste.values()].filter((o) => o.geloescht && !o.id.includes("_alt_"));
    if (tot.length <= GRABSTEINE * 1.1) return;
    for (const o of tot.sort((x, y) => x.aenderung - y.aenderung).slice(0, tot.length - GRABSTEINE)) {
      liste.delete(o.id);
      this.sql.exec("DELETE FROM objekte WHERE typ = ? AND id = ?", typ, o.id);
      this.horizont = Math.max(this.horizont, o.aenderung);
      this.geschrieben++;
    }
    this.sql.exec("INSERT OR REPLACE INTO horizont VALUES (1, ?)", this.horizont);
  }
  journal(ab = 0) {
    return this.sql.exec("SELECT aenderung, daten FROM journal WHERE aenderung > ? ORDER BY aenderung", ab).toArray().map((z) => ({ aenderung: z.aenderung, ...JSON.parse(z.daten) }));
  }
  audit(was, akteur, ziel, zeit = Date.now()) {
    const nr = ++this.auditNr;
    this.sql.exec("INSERT INTO audit VALUES (?, ?)", nr, JSON.stringify({ zeit, was, akteur, ziel }));
    this.geschrieben++;
    if (nr % 100 === 0) this.sql.exec("DELETE FROM audit WHERE nr <= ?", nr - AUDIT);
  }
  auditListe(anzahl = 200) {
    return this.sql.exec("SELECT daten FROM audit ORDER BY nr DESC LIMIT ?", anzahl).toArray().map((z) => JSON.parse(z.daten));
  }
  stumm(uuid) {
    let liste = this.stummCache.get(uuid);
    if (!liste) {
      const z = this.sql.exec("SELECT daten FROM stumm WHERE uuid = ?", uuid).toArray()[0];
      this.stummCache.set(uuid, (liste = z ? JSON.parse(z.daten) : []));
    }
    return liste;
  }
  stummSetzen(uuid, liste) {
    if (liste.length) this.sql.exec("INSERT OR REPLACE INTO stumm VALUES (?, ?)", uuid, JSON.stringify(liste));
    else this.sql.exec("DELETE FROM stumm WHERE uuid = ?", uuid);
    this.stummCache.set(uuid, liste);
    this.geschrieben++;
  }
  einsichtRing() {
    this.ring ??= this.sql.exec("SELECT nr, daten FROM einsichten ORDER BY nr").toArray().map((z) => ({ nr: z.nr, ...JSON.parse(z.daten) }));
    return this.ring;
  }
  // wer: {id, name}; art: "verlauf"|"postfach"; wessen: "alle" oder [{id, name}].
  einsicht(wer, art, wessen, zeit = Date.now()) {
    const ring = this.einsichtRing();
    const gleich = (e) => `${e.wer.id} ${e.art} ${e.wessen === "alle" ? "alle" : e.wessen.map((p) => p.id).sort().join(",")}`;
    const neu = { zeit, wer: { id: wer.id, name: wer.name }, art, wessen };
    const zeichen = gleich(neu);
    if (ring.some((e) => e.zeit > zeit - EINSICHT_GLEICH && gleich(e) === zeichen)) return;
    const nr = (ring.at(-1)?.nr || 0) + 1;
    this.sql.exec("INSERT INTO einsichten VALUES (?, ?)", nr, JSON.stringify(neu));
    ring.push({ nr, ...neu });
    this.geschrieben++;
    if (ring.length > EINSICHTEN) {
      this.sql.exec("DELETE FROM einsichten WHERE nr <= ?", nr - EINSICHTEN);
      ring.splice(0, ring.length - EINSICHTEN);
      this.geschrieben++;
    }
  }
  einsichtListe() {
    return this.einsichtRing().map(({ nr, ...e }) => e).reverse();
  }
  leeren() {
    this.sql.exec("DELETE FROM einsichten");
    this.ring = null;
    this.sql.exec("DELETE FROM stumm");
    this.stummCache.clear();
    this.sql.exec("DELETE FROM objekte");
    this.sql.exec("DELETE FROM audit");
    this.horizont = this.stand;
    this.sql.exec("INSERT OR REPLACE INTO horizont VALUES (1, ?)", this.horizont);
    // Das Journal bleibt: Die Aenderungsnummer darf nie zurueckgehen, sonst merken Clients nichts vom Leeren.
    this.cache.clear();
  }
}
