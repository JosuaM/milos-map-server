// Verkehr des Kartenservers je Stunde, fuer das Liniendiagramm der Verwaltung (verwaltung.js, "verkehr").
// Sparsam: Gezaehlt wird im Arbeitsspeicher (this.mess der Karte), gespeichert nur der Zuwachs seit dem letzten Mal in
// genau eine Zeile je Stunde, hoechstens alle paar Sekunden. Was zwischen zwei Sicherungen vor dem Einschlafen des
// Durable Objects liegt, fehlt: Die Zahlen sind ein Verlauf, keine Abrechnung.
// Die Kartenbilder, die der Worker aus dem Zwischenspeicher liefert, kommen hier nie an und zaehlen nicht mit.
export const VERKEHR = { abstand: 60000, tage: 31 };
const STUNDE = 3600000;

export class Verkehr {
  constructor(sql, mess) {
    this.sql = sql;
    this.mess = mess;
    this.bisher = [0, 0, 0];
    this.zeit = 0;
    this.tag = 0;
    this.sql.exec("CREATE TABLE IF NOT EXISTS verkehr (stunde INTEGER PRIMARY KEY, anfragen INTEGER NOT NULL, bytes INTEGER NOT NULL, besucher INTEGER NOT NULL)");
  }

  // Anfragen (Nachrichten und HTTP), ausgehende Bytes an Zusehende, neue Zusehende.
  stand() {
    const m = this.mess;
    return [m.anfragen, m.rausBytes + m.mitgliederBytes, m.zuseherNeu + m.mitgliederNeu];
  }

  // abstand: so lange nach dem letzten Speichern passiert noch nichts (0 = sofort). Ein Fehler hier stoert nichts anderes.
  sichern(abstand = VERKEHR.abstand, jetzt = Date.now()) {
    if (jetzt - this.zeit < abstand) return;
    const neu = this.stand(), mehr = neu.map((w, i) => w - this.bisher[i]);
    if (!mehr.some((w) => w > 0)) return;
    try {
      this.sql.exec("INSERT INTO verkehr VALUES (?, ?, ?, ?) ON CONFLICT(stunde) DO UPDATE SET anfragen = anfragen + excluded.anfragen, bytes = bytes + excluded.bytes, besucher = besucher + excluded.besucher",
        Math.floor(jetzt / STUNDE), ...mehr);
      this.bisher = neu;
      this.zeit = jetzt;
      const tag = Math.floor(jetzt / (24 * STUNDE));
      if (tag !== this.tag) {
        this.sql.exec("DELETE FROM verkehr WHERE stunde < ?", (tag - VERKEHR.tage) * 24);
        this.tag = tag;
      }
    } catch (fehler) {
      console.error("Verkehr:", fehler);
    }
  }

  // [[Stunde seit 1970, Anfragen, Bytes, Besucher], ...]
  lesen(jetzt = Date.now()) {
    this.sichern(0, jetzt);
    return this.sql.exec("SELECT stunde, anfragen, bytes, besucher FROM verkehr WHERE stunde > ? ORDER BY stunde", Math.floor(jetzt / STUNDE) - VERKEHR.tage * 24)
      .toArray().map((z) => [z.stunde, z.anfragen, z.bytes, z.besucher]);
  }
}
