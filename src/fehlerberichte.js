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
    for (const name of ["os", "java", "speicher", "grafik"]) {
      const wert = text(eingabe.umgebung[name], 120);
      if (wert !== undefined) u[name] = wert;
    }
    aus.umgebung = u;
  }
  setze("einstellungen", text(eingabe.einstellungen, BERICHT.einstellungen));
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

  hinzufuegen(eingabe, jetzt = Date.now(), offen = false) {
    const diagnose = diagnosePruefen(eingabe);
    if (!diagnose) return 400;
    if (offen) diagnose.ohneKarte = true;
    this.aufraeumen(jetzt);
    const { letzte } = this.sql.exec("SELECT MAX(zeit) AS letzte FROM fehlerberichte").one();
    if (letzte !== null && jetzt - letzte < BERICHT.abstandMs) return 429;
    this.sql.exec("INSERT INTO fehlerberichte VALUES (?, ?, ?)", crypto.randomUUID(), jetzt, JSON.stringify(diagnose));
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
  lesen(jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    return this.sql.exec("SELECT id, zeit, diagnose FROM fehlerberichte ORDER BY zeit, id LIMIT ?", BERICHT.anzahl).toArray()
      .map(({ id, zeit, diagnose }) => {
        const d = JSON.parse(diagnose);
        return { id, zeit, diagnose: Object.fromEntries(KERN.map((k) => [k, d[k]])), anhang: Object.keys(d).length > KERN.length, spieler: d.spieler };
      });
  }

  einzeln(id, jetzt = Date.now()) {
    this.aufraeumen(jetzt);
    const z = this.sql.exec("SELECT id, zeit, diagnose FROM fehlerberichte WHERE id = ?", id).toArray()[0];
    return z ? { id: z.id, zeit: z.zeit, bericht: JSON.parse(z.diagnose) } : null;
  }
}
