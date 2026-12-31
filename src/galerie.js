// Die oeffentliche Galerie der Spielerfotos (Objektart "foto"). Von selbst steht dort jedes Foto, das freigegeben ist und
// zu dem das Team Ja gesagt hat (daten.galerie) - ohne Einsortieren. Dazu legt das Team nach Wunsch Ordner an und sortiert
// freigegebene Fotos hinein (Verwaltung → Galerie). Besucher sehen Bild, Aufnahmezeit, Name und den Ort nur, wenn er in einem
// fuer sie sichtbaren Gebiet liegt (kanal.besucherOrt). Die Fotos selbst bleiben Objekte der Karte.
import { Fehler, zeile } from "./objekte/typen.js";
import { neueId } from "./objekte/objekte.js";

export const GALERIE = { ordner: 60 };

export class Galerie {
  constructor({ sql, ablage, jetzt = () => Date.now() }) {
    Object.assign(this, { sql, ablage, jetzt });
    sql.exec("CREATE TABLE IF NOT EXISTS galerie_ordner (id TEXT PRIMARY KEY, name TEXT NOT NULL, zeit INTEGER NOT NULL) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS galerie_bild (foto TEXT PRIMARY KEY, ordner TEXT NOT NULL) WITHOUT ROWID");
  }

  ordner() {
    return this.sql.exec("SELECT id, name FROM galerie_ordner ORDER BY zeit, id").toArray();
  }
  einsortiert() {
    return new Map(this.sql.exec("SELECT foto, ordner FROM galerie_bild").toArray().map((z) => [z.foto, z.ordner]));
  }
  // Alle Fotos fuer die Verwaltung, neueste zuerst. ordner: null = noch nirgends.
  stand() {
    const wo = this.einsortiert();
    const fotos = [...this.ablage.lebende("foto")].map((f) => ({ id: f.id, rev: f.rev, blob: f.daten.blob, zustand: f.daten.zustand,
      von: f.erstelltVon?.name || "", aufgenommen: f.daten.aufgenommen, galerie: f.daten.galerie ?? null, ordner: wo.get(f.id) || null }));
    fotos.sort((a, b) => String(b.aufgenommen).localeCompare(String(a.aufgenommen)));
    return { ordner: this.ordner(), fotos };
  }
  // Was die Webseite zeigt, neueste zuerst: "insel" (vom Team fuer die Galerie bestaetigt) und die Ordner mit mindestens
  // einem freigegebenen Foto. ort(foto): der Ort, wie ihn Besucher erfahren duerfen, oder null.
  oeffentlich(ort) {
    const frei = [...this.ablage.lebende("foto")].filter((f) => f.daten.zustand === "frei")
      .sort((a, b) => String(b.daten.aufgenommen).localeCompare(String(a.daten.aufgenommen)));
    const bild = (f) => {
      const wo = ort(f);
      return { id: f.id, blob: f.daten.blob, aufgenommen: f.daten.aufgenommen, name: f.erstelltVon?.name || "", ...(wo ? { ort: wo } : {}) };
    };
    const wo = this.einsortiert();
    return {
      insel: frei.filter((f) => f.daten.galerie === true).map(bild),
      ordner: this.ordner().map((o) => ({ id: o.id, name: o.name, bilder: frei.filter((f) => wo.get(f.id) === o.id).map(bild) }))
        .filter((o) => o.bilder.length),
    };
  }

  pruefen(id) {
    if (typeof id !== "string" || !this.sql.exec("SELECT 1 FROM galerie_ordner WHERE id = ?", id).toArray().length) throw new Fehler("nicht_gefunden", "Ordner");
    return id;
  }
  // aktion: anlegen (titel), umbenennen (ordner, titel), loeschen (ordner: die Fotos bleiben, nur unsortiert).
  verwalten({ aktion, ordner, titel }) {
    if (aktion === "loeschen") {
      this.pruefen(ordner);
      this.sql.exec("DELETE FROM galerie_bild WHERE ordner = ?", ordner);
      this.sql.exec("DELETE FROM galerie_ordner WHERE id = ?", ordner);
      return;
    }
    const name = zeile(titel, 40, true, "Name");
    if (aktion === "umbenennen") this.sql.exec("UPDATE galerie_ordner SET name = ? WHERE id = ?", name, this.pruefen(ordner));
    else if (aktion === "anlegen") {
      if (this.ordner().length >= GALERIE.ordner) throw new Fehler("limit", "zu viele Ordner");
      this.sql.exec("INSERT INTO galerie_ordner VALUES (?, ?, ?)", neueId("ordner", this.jetzt()), name, this.jetzt());
    } else throw new Fehler("ungueltig", "Aktion");
  }
  // ordner null: wieder herausnehmen. Hinein kommt nur, was freigegeben ist.
  ablegen(foto, ordner) {
    const f = typeof foto === "string" && this.ablage.holen("foto", foto);
    if (!f || f.geloescht) throw new Fehler("nicht_gefunden", "Foto");
    if (ordner === null) this.sql.exec("DELETE FROM galerie_bild WHERE foto = ?", foto);
    else {
      if (f.daten.zustand !== "frei") throw new Fehler("ungueltig", "erst freigeben");
      this.sql.exec("INSERT OR REPLACE INTO galerie_bild VALUES (?, ?)", foto, this.pruefen(ordner));
    }
  }

  leeren() {
    this.sql.exec("DELETE FROM galerie_bild");
    this.sql.exec("DELETE FROM galerie_ordner");
  }
}
