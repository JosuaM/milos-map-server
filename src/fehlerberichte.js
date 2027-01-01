// Fehlerberichte der Mod, nur auf Knopfdruck. Gelesen werden sie mit SCHLUESSEL_FEHLERABHOLUNG (Home), vom Betreiber oder
// vom Besitzer der Karte, nicht vom Team. Die Mod bereinigt das Log vor dem Senden; hier wird trotzdem noch einmal gefiltert.
const TAGE = 7 * 24 * 60 * 60_000;
export const BERICHT = {
  anfrage: 256 * 1024,      // Bytes je Meldung
  anzahl: 100,              // Berichte je Karte; der aelteste weicht dem neuen
  gesamt: 8 * 1024 * 1024,  // Zeichen aller Berichte zusammen
  abstandMs: 5_000,
  log: 128 * 1024,          // Zeichen; von laengeren Logs bleibt das Ende
  mods: 600,
  notiz: 1000,
  // Ohne Kartenzeile (fremde Nutzer der Mod): eng begrenzt, sie verdraengen nie Berichte der Mitglieder.
  offen: 30,                // so viele bleiben hoechstens liegen
  offenAmTag: 50,
  offenJeIpMs: 10 * 60_000,
  einstellungen: 8192,
};
const VERSION = /^[a-zA-Z0-9_.+-]{1,48}$/;
const ZUSTAND = /^[A-Z_]{1,32}$/;
// Die Felder, die jeder Bericht hat. Die Liste fuer Home enthaelt genau diese (apps/meldungen liest streng).
const KERN = ["mod", "minecraft", "fabric", "protokoll", "aktiv", "teilen", "weltBekannt", "spalten", "chunks", "stand", "ereignisse"];

// Was nach einem Geheimnis, einer Adresse oder einem Benutzernamen aussieht, kommt nicht in die Ablage. Chatzeilen ganz weg.
export function saeubern(text) {
  return String(text)
    .replace(/^.*\[CHAT\].*$/gim, "<chat entfernt>")
    .replace(/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]+){1,4}/g, "<token>")
    .replace(/\b(Bearer)\s+[^\s"',]+/gi, "$1 <entfernt>")
    .replace(/((?:access[_-]?token|refresh[_-]?token|token|secret|passwor[dt]|schl(?:ue|ü)ssel|api[_-]?key|authorization|session ?id(?: is)?)["']?(?:\s*[:=]\s*|\s+(?=[A-Za-z0-9._~+/=-]{16}))["']?)(?!Bearer\b|<)[^\s"',;)\]}]+/gi, "$1<entfernt>")
    .replace(/#[A-Za-z0-9_-]{16,}/g, "#<entfernt>")
    .replace(/(?<![A-Za-z0-9])[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(?![A-Za-z0-9])/gi, "<uuid>")
    .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g, (w) => /[a-z]/.test(w) && /[A-Z]/.test(w) && /\d/.test(w) || /^[0-9a-fA-F]+$/.test(w) ? "<schluessel>" : w)
    .replace(/(\/(?:Users|home)\/|\\{1,2}Users\\{1,2})[^/\\\r\n"']+/gi, "$1<nutzer>")
    .replace(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]|\.\d)/g, "<ip>")
    .replace(/(?<![\w:])(?:(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?)(?![\w:])/gi, "<ip>")
    .replace(/[\w.+-]{1,64}@[\w-]{1,64}(?:\.[\w-]{1,64})+/g, "<mail>");
}

export function diagnosePruefen(eingabe) {
  if (!eingabe || typeof eingabe !== "object" || Array.isArray(eingabe)) return null;
  const { mod, minecraft, fabric, protokoll, aktiv, teilen, weltBekannt, spalten, chunks, stand, ereignisse } = eingabe;
  if (![mod, minecraft, fabric].every(v => typeof v === "string" && VERSION.test(v)) ||
      ![aktiv, teilen, weltBekannt].every(v => typeof v === "boolean") ||
      ![protokoll, spalten, chunks].every(v => Number.isInteger(v) && v >= 0 && v <= 10_000_000) ||
      typeof stand !== "string" || !ZUSTAND.test(stand) ||
      !Array.isArray(ereignisse) || ereignisse.length > 12 || !ereignisse.every(e => typeof e === "string" && ZUSTAND.test(e))) return null;
  const aus = Object.fromEntries(KERN.map((k) => [k, eingabe[k]]));
  // Die Zusaetze sind freiwillig: Was nicht passt, wird gekuerzt oder weggelassen, der Bericht kommt trotzdem an.
  // Unbekannte Felder werden nicht gespeichert.
  const text = (v, max, ende) => {
    if (typeof v !== "string" || !v) return undefined;
    const s = saeubern(ende ? v.slice(-max - 4096) : v.slice(0, max));
    return ende ? s.slice(-max) : s.slice(0, max);
  };
  const setze = (name, wert) => { if (wert !== undefined) aus[name] = wert; };
  setze("entdecken", text(eingabe.entdecken, 300));
  if (typeof eingabe.spieler === "string" && /^[A-Za-z0-9_]{1,16}$/.test(eingabe.spieler)) aus.spieler = eingabe.spieler;
  if (Array.isArray(eingabe.modliste)) {
    aus.modliste = eingabe.modliste.slice(0, BERICHT.mods)
      .filter((m) => Array.isArray(m) && typeof m[0] === "string" && typeof m[1] === "string" && /^[\w.+-]{1,64}$/.test(m[0]))
      .map(([id, version]) => [id, version.replace(/[^\w.+-]/g, "").slice(0, 64)]);
  }
  if (eingabe.umgebung && typeof eingabe.umgebung === "object") {
    const u = {};
    for (const name of ["os", "java", "speicher", "grafik", "prozessor", "fps", "sichtweite", "aufloesung", "speicherAktuell"]) {
      const wert = text(eingabe.umgebung[name], 120);
      if (wert !== undefined) u[name] = wert;
    }
    aus.umgebung = u;
  }
  setze("einstellungen", text(eingabe.einstellungen, BERICHT.einstellungen));
  setze("messwerte", text(eingabe.messwerte, 8192));
  setze("absturz", text(eingabe.absturz, 32768));
  setze("notiz", text(eingabe.notiz, BERICHT.notiz));
  setze("log", text(eingabe.log, BERICHT.log, true));
  return aus;
}

export class Fehlerberichte {
  constructor(sql) {
    this.sql = sql;
    sql.exec("CREATE TABLE IF NOT EXISTS fehlerberichte (id TEXT PRIMARY KEY, zeit INTEGER NOT NULL, diagnose TEXT NOT NULL)");
  }

  aufraeumen(jetzt) {
    this.liste = null;
    this.sql.exec("DELETE FROM fehlerberichte WHERE zeit <= ?", jetzt - TAGE);
  }

  // Wer ohne Zeile meldet, kommt je Adresse selten und am Tag begrenzt durch. Nur im Arbeitsspeicher: keine Adresse wird gespeichert.
  offenFrei(ip, jetzt = Date.now()) {
    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (this.offenTag !== tag) { this.offenTag = tag; this.offenZahl = 0; this.offenIp = new Map(); }
    if (this.offenZahl >= BERICHT.offenAmTag || jetzt - (this.offenIp.get(ip) ?? -Infinity) < BERICHT.offenJeIpMs) return false;
    this.offenZahl++;
    this.offenIp.set(ip, jetzt);
    return true;
  }

  hinzufuegen(eingabe, jetzt = Date.now(), offen = false, id = crypto.randomUUID()) {
    const diagnose = diagnosePruefen(eingabe);
    if (!diagnose) return 400;
    if (offen) diagnose.ohneKarte = true;
    this.aufraeumen(jetzt);
    const { letzte } = this.sql.exec("SELECT MAX(zeit) AS letzte FROM fehlerberichte").one();
    if (letzte !== null && jetzt - letzte < BERICHT.abstandMs) return 429;
    this.sql.exec("INSERT INTO fehlerberichte VALUES (?, ?, ?)", id, jetzt, JSON.stringify(diagnose));
    // Aelteste weg, bis Anzahl und Groesse passen.
    // Zuerst zaehlen die der Mitglieder, danach die offenen (hoechstens BERICHT.offen): So weichen diese zuerst.
    let anzahl = 0, gesamt = 0, offene = 0;
    for (const z of this.sql.exec("SELECT id, LENGTH(diagnose) AS n, json_extract(diagnose, '$.ohneKarte') AS offen FROM fehlerberichte ORDER BY offen IS NOT NULL, zeit DESC, id").toArray()) {
      anzahl++;
      gesamt += z.n;
      if (z.offen) offene++;
      if (anzahl > BERICHT.anzahl || gesamt > BERICHT.gesamt || offene > BERICHT.offen) this.sql.exec("DELETE FROM fehlerberichte WHERE id = ?", z.id);
    }
    return 201;
  }

  // Die knappe Liste: je Bericht nur die Kernfelder; anhang sagt, dass es mehr gibt (einzeln abholen).
  // Home und Milo fragen rund um die Uhr, meist hat sich nichts geaendert: Die Liste bleibt im Arbeitsspeicher, bis ein
  // Bericht dazukommt, hoechstens eine Stunde. Gelesene Zeilen zaehlen (5 Mio. am Tag).
  lesen(jetzt = Date.now()) {
    if (this.liste && jetzt >= this.liste.seit && jetzt - this.liste.seit < 3600000) return this.liste.wert;
    this.aufraeumen(jetzt);
    const wert = this.sql.exec("SELECT id, zeit, diagnose FROM fehlerberichte ORDER BY zeit, id LIMIT ?", BERICHT.anzahl).toArray()
      .map(({ id, zeit, diagnose }) => {
        const d = JSON.parse(diagnose);
        return { id, zeit, diagnose: Object.fromEntries(KERN.map((k) => [k, d[k]])), anhang: Object.keys(d).length > KERN.length, spieler: d.spieler };
      });
    this.liste = { seit: jetzt, wert };
    return wert;
  }

  einzeln(id, jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    const z = this.sql.exec("SELECT id, zeit, diagnose FROM fehlerberichte WHERE id = ?", id).toArray()[0];
    return z ? { id: z.id, zeit: z.zeit, bericht: JSON.parse(z.diagnose) } : null;
  }
}

// Rueckfragen zu einem Bericht: Entwickler (Home) und Melder schreiben hin und her, auch ohne Kartenzeile. Den Melder weist ein
// Schluessel aus, den nur seine Mod beim Senden bekommt (hier nur als Abdruck). Der Verlauf lebt laenger als der Bericht.
export const VERLAUF = {
  text: 1000,                       // Zeichen je Nachricht
  nachrichten: 60,                  // je Bericht; aeltere fallen weg
  inFolge: 5,                       // so viele darf der Melder hintereinander schicken, bevor eine Antwort kommt
  anzahl: 500,                      // Rueckwege je Karte
  haltenMs: 90 * 24 * 60 * 60_000,  // nach der letzten Nachricht
};

export class Verlaeufe {
  constructor(sql) {
    this.sql = sql;
    sql.exec("CREATE TABLE IF NOT EXISTS verlaeufe (id TEXT PRIMARY KEY, abdruck TEXT NOT NULL, zeit INTEGER NOT NULL, nachrichten TEXT NOT NULL)");
  }

  aufraeumen(jetzt) {
    this.sql.exec("DELETE FROM verlaeufe WHERE zeit <= ?", jetzt - VERLAUF.haltenMs);
  }

  anlegen(id, abdruck, jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    this.sql.exec("INSERT INTO verlaeufe VALUES (?, ?, ?, '[]')", id, abdruck, jetzt);
    // Voll: zuerst die aeltesten ohne Nachricht, der neue bleibt immer.
    const { n } = this.sql.exec("SELECT COUNT(*) AS n FROM verlaeufe").one();
    if (n > VERLAUF.anzahl) this.sql.exec("DELETE FROM verlaeufe WHERE id IN (SELECT id FROM verlaeufe WHERE id <> ? ORDER BY nachrichten <> '[]', zeit, id LIMIT ?)", id, n - VERLAUF.anzahl);
  }

  holen(id, jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    const z = this.sql.exec("SELECT abdruck, nachrichten FROM verlaeufe WHERE id = ?", id).toArray()[0];
    return z ? { abdruck: z.abdruck, nachrichten: JSON.parse(z.nachrichten) } : null;
  }

  // von: "entwickler" oder "melder". Ergebnis ist der HTTP-Status.
  schreiben(id, von, text, jetzt = Date.now()) {
    const v = this.holen(id, jetzt);
    if (!v) return 404;
    if (typeof text !== "string") return 400;
    let rein = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, VERLAUF.text);
    // Was vom Melder kommt, wird wie der Bericht bereinigt.
    if (von === "melder") rein = saeubern(rein).slice(0, VERLAUF.text);
    if (!rein) return 400;
    const davor = v.nachrichten.slice(-VERLAUF.inFolge);
    if (von === "melder" && davor.length === VERLAUF.inFolge && davor.every((m) => m.von === "melder")) return 429;
    const alle = [...v.nachrichten, { von, text: rein, zeit: jetzt }].slice(-VERLAUF.nachrichten);
    this.sql.exec("UPDATE verlaeufe SET zeit = ?, nachrichten = ? WHERE id = ?", jetzt, JSON.stringify(alle), id);
    return 201;
  }

  // Fuer Home: welche Berichte einen Rueckweg haben und wo es seit dem letzten Mal etwas Neues gibt.
  liste(jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    return this.sql.exec("SELECT id, zeit, nachrichten FROM verlaeufe ORDER BY zeit DESC, id LIMIT ?", VERLAUF.anzahl).toArray()
      .map(({ id, zeit, nachrichten }) => {
        const alle = JSON.parse(nachrichten);
        return { id, zeit, anzahl: alle.length, melder: alle.filter((m) => m.von === "melder").length };
      });
  }
}
