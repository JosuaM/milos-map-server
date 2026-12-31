// Wie viel vom Gratis-Tarif heute verbraucht ist, und die Selbstbremse daraus. Gezaehlt wird in diesem Durable Object:
// Anfragen (20 eingehende Nachrichten = 1, dazu HTTP und Wecker), gelesene und geschriebene Zeilen der SQLite (die Zahlen
// kommen von Cloudflare selbst, rowsRead und rowsWritten; jedes Stellen des Weckers ist eine geschriebene Zeile). Gemerkt
// wird je UTC-Tag eine Zeile, hoechstens alle fuenf Minuten: Dann beginnt bei Cloudflare auch das Kontingent neu.
//
// Die Bremse hat drei Stufen und greift in dieser Reihenfolge: zuerst melden die Mods ihren Standort seltener, dann sammeln
// sie neue Kartenteile laenger, zuletzt mehrere Minuten. Importe alter Daten (Xaero) warten schon, sobald die Haelfte eines
// Tageskontingents weg ist. Was man sieht, bleibt vollstaendig, es kommt nur spaeter.

// Je Tag, fuers ganze Konto. Ueberschreibbar mit TAGESGRENZEN in wrangler.jsonc, z. B. im bezahlten Tarif.
export const TARIF = { anfragen: 100000, geschrieben: 100000, gelesen: 5000000 };
export const ANTEIL = 0.9;      // der Rest bleibt fuer Registry, zweite Karte und Statistik
export const SICHERN_MS = 300000;
const TAG = 86400000, PRUEFEN_MS = 30000;

// ortTakt: Standorte hoechstens so oft (ms). sendeTakt: neue Mods schicken hoechstens so oft eine Nachricht mit Kartenteil.
// antwortMs: aeltere Mods bekommen ihre Quittung so viel spaeter (bis 20 s wartet die Mod) und schicken dadurch seltener.
// gebietMs: Abgleich, Biome und Blocksaeulen warten so lange aufs Schreiben (0 = Vorgabe).
export const STUFEN = [
  { ortTakt: 0, sendeTakt: 0, antwortMs: 0, gebietMs: 0 },
  { ortTakt: 5000, sendeTakt: 3000, antwortMs: 0, gebietMs: 0 },
  { ortTakt: 10000, sendeTakt: 30000, antwortMs: 8000, gebietMs: 300000 },
  { ortTakt: 10000, sendeTakt: 180000, antwortMs: 15000, gebietMs: 600000 },
];

// anteil: groesster verbrauchter Teil eines Tageskontingents (0..1). verstrichen: wie viel vom Tag vorbei ist (0..1).
// Hochgerechnet wird erst ab dem ersten Viertel des Tages, sonst bremste jeder Ansturm kurz nach Mitternacht.
export function stufeAus(anteil, verstrichen) {
  const prognose = anteil / Math.max(verstrichen, 0.25);
  if (anteil >= 0.92) return 3;
  if (anteil >= 0.75 || (anteil >= 0.5 && prognose >= 1.2)) return 2;
  if (anteil >= 0.6 || (anteil >= 0.25 && prognose >= 0.9)) return 1;
  return 0;
}

export class Verbrauch {
  constructor(sql, env = {}, jetzt = () => Date.now()) {
    this.roh = sql;
    this.jetzt = jetzt;
    let eigen = {};
    try { eigen = JSON.parse(env.TAGESGRENZEN || "{}"); } catch {}
    this.grenzen = Object.fromEntries(Object.entries(TARIF).map(([k, v]) => [k, (Number(eigen[k]) || v) * ANTEIL]));
    sql.exec("CREATE TABLE IF NOT EXISTS verbrauch (tag TEXT PRIMARY KEY, anfragen REAL NOT NULL, gelesen INTEGER NOT NULL, geschrieben INTEGER NOT NULL, belegung TEXT NOT NULL) WITHOUT ROWID");
    this.offen = [];            // Ergebnisse, deren Zeilen noch nicht zusammengezaehlt sind
    // Nicht bei jedem Aufwachen gleich schreiben: erst wer eine Minute wach ist, merkt sich etwas.
    this.gesichert = jetzt() - SICHERN_MS + 60000;
    this.geprueft = 0;
    this.stufeJetzt = 0;
    // Belegter Speicher je Art: [belegt, Grenze] in Bytes. Bleibt ueber den Tageswechsel.
    this.belegt = {};
    try { this.belegt = JSON.parse(sql.exec("SELECT belegung FROM verbrauch ORDER BY tag DESC LIMIT 1").toArray()[0]?.belegung || "{}"); } catch {}
    this.lade(this.tagJetzt());
  }

  tagJetzt() { return new Date(this.jetzt()).toISOString().slice(0, 10); }

  lade(tag) {
    const z = this.roh.exec("SELECT anfragen, gelesen, geschrieben FROM verbrauch WHERE tag = ?", tag).toArray()[0];
    this.heute = { tag, anfragen: 0, gelesen: 0, geschrieben: 0, ...z };
    this.stufeJetzt = 0;
    this.geprueft = 0;
  }

  // Die SQLite, die mitzaehlt. Ein Ergebnis wird erst beim naechsten Ernten gezaehlt: Bis dahin ist es ausgelesen.
  zaehlend() {
    const roh = this.roh;
    return {
      exec: (befehl, ...werte) => {
        if (this.offen.length >= 32) this.ernten();
        const c = roh.exec(befehl, ...werte);
        this.offen.push(c);
        return c;
      },
      get databaseSize() { return roh.databaseSize; },
    };
  }

  ernten() {
    for (const c of this.offen) {
      this.heute.gelesen += c.rowsRead || 0;
      this.heute.geschrieben += c.rowsWritten || 0;
    }
    this.offen = [];
  }

  // Eine Anfrage (1) oder eine eingehende Nachricht (1/20).
  anfrage(n = 1) {
    const tag = this.tagJetzt();
    if (tag !== this.heute.tag) { this.ernten(); this.speichern(true); this.lade(tag); }
    this.heute.anfragen += n;
    this.speichern();
  }

  // setAlarm zaehlt Cloudflare als geschriebene Zeile.
  weckerGestellt() { this.heute.geschrieben++; }

  belegung(art, bytes, grenze) { this.belegt[art] = [bytes, grenze]; }

  speichern(sofort = false) {
    if (!sofort && this.jetzt() - this.gesichert < SICHERN_MS) return;
    this.ernten();
    this.gesichert = this.jetzt();
    const h = this.heute;
    try {
      this.roh.exec("INSERT OR REPLACE INTO verbrauch VALUES (?, ?, ?, ?, ?)", h.tag, h.anfragen, Math.round(h.gelesen), Math.round(h.geschrieben + 1), JSON.stringify(this.belegt));
      this.roh.exec("DELETE FROM verbrauch WHERE tag < ?", new Date(this.jetzt() - 40 * TAG).toISOString().slice(0, 10));
    } catch (fehler) { console.error("Verbrauch:", fehler); }
  }

  anteile() {
    this.ernten();
    return Object.fromEntries(Object.entries(this.grenzen).map(([k, g]) => [k, this.heute[k] / g]));
  }

  anteil() { return Math.max(...Object.values(this.anteile())); }

  // Die Stufe der Bremse, hoechstens alle 30 s neu gerechnet.
  get stufe() {
    const jetzt = this.jetzt();
    if (jetzt - this.geprueft >= PRUEFEN_MS) {
      if (this.tagJetzt() !== this.heute.tag) this.anfrage(0);
      this.geprueft = jetzt;
      this.stufeJetzt = stufeAus(this.anteil(), (jetzt % TAG) / TAG);
    }
    return this.stufeJetzt;
  }

  get bremse() { return STUFEN[this.stufe]; }

  // Importe alter Daten duerfen nur in die erste Haelfte jedes Tageskontingents.
  importeFrei() { return this.stufe === 0 && this.anteil() < 0.5; }

  // Fuer die Meldungen in Home und die Verwaltung.
  stand() {
    const stufe = this.stufe;
    this.ernten();
    return {
      tag: this.heute.tag, stufe,
      heute: { anfragen: Math.round(this.heute.anfragen), gelesen: Math.round(this.heute.gelesen), geschrieben: Math.round(this.heute.geschrieben) },
      grenzen: Object.fromEntries(Object.entries(this.grenzen).map(([k, g]) => [k, Math.round(g / ANTEIL)])),
      speicher: this.belegt,
    };
  }
}
