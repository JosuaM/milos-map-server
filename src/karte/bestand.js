// Den Bestand an neu Verbundene schicken. Methoden der Klasse Karte (worker.js).
import { json, rahmen } from "../grundlagen.js";

export const bestandMethoden = {
  // Wer neu zusieht, bekommt zuerst alles noch nicht Eingebaute (oder nur, was er noch nicht hat).
  bestand(ws, ab) {
    this.mess.zuseherNeu++;
    const [e, nr, r = 0] = ab.split(".").map(Number);
    const seit = e === this.m.e && r === this.verw.v.r && Number.isSafeInteger(nr) && nr <= this.m.nr ? nr : 0;
    json(ws, this.einbau.gruss());
    this.teileSeit(this.sql, this.puffer, seit, (nummer, teil) => { ws.send(rahmen(nummer, teil)); this.mess.raus++; this.mess.rausBytes += teil.length + 4; });
    json(ws, { stand: this.m.nr });
    const paket = this.ortePaket();
    if (paket.orte.length) json(ws, paket);
    this.taktMelden();
    if (this.m.bytes) this.ctx.waitUntil(this.einbau.vormerken());
  },

  // Alle noch nicht eingebauten Teile nach der Nummer seit, erst die geschriebenen, dann die im Puffer.
  teileSeit(sql, puffer, seit, je) {
    for (const zeile of sql.exec("SELECT daten FROM teile WHERE bis > ? ORDER BY id", seit)) {
      const bytes = new Uint8Array(zeile.daten), sicht = new DataView(zeile.daten);
      let o = 0;
      while (o < bytes.length) {
        const nummer = sicht.getUint32(o, true);
        const p = o + 29 + bytes[o + 28];
        const laenge = sicht.getUint32(p, true);
        if (nummer > seit) je(nummer, bytes.subarray(p + 4, p + 4 + laenge));
        o = p + 4 + laenge;
      }
    }
    for (const t of puffer) if (t.nr > seit) je(t.nr, t.teil);
  },

  // Der Bestand beider Schichten fuer eine Mitglieder-Verbindung (Vertrag 8.6). ab: je Schicht "e.nr.r", was sie schon hat.
  kartenBestand(ws, ab, objektStand, voll = this.vollDarf(ws.deserializeAttachment())) {
    if (this.verw.teileOffen()) return ws.close(1012, "gleich wieder");
    const schichten = [["oeffentlich", 1, this.einbau, this.m, this.sql, this.puffer, this.verw.v.r]];
    if (voll && this.geschuetzt()) schichten.push(["geschuetzt", 2, this.geinbau, this.gm, this.g.sql, this.gpuffer, this.verw.v.gr || 0]);
    json(ws, { kartenbestand: { schichten: Object.fromEntries(schichten.map(([name, , einbau]) => [name, einbau.gruss()])), objektAenderung: objektStand } });
    for (const [name, nr, , m, sql, puffer, r] of schichten) {
      const [e, stand, hatR = 0] = String(ab[name] || "").split(".").map(Number);
      const seit = e === m.e && hatR === r && Number.isSafeInteger(stand) && stand <= m.nr ? stand : 0;
      this.teileSeit(sql, puffer, seit, (nummer, teil) => this.anMitglied(ws, nr, nummer, teil));
    }
    json(ws, { kartenbereit: Object.fromEntries(schichten.map(([name, , , m]) => [name, m.nr])) });
  },

  // Binaer auf "mitglieder": [Schicht u8][Nummer u32 LE][Teil].
  anMitglied(ws, schicht, nummer, teil) {
    const aus = new Uint8Array(5 + teil.length);
    aus[0] = schicht;
    new DataView(aus.buffer).setUint32(1, nummer, true);
    aus.set(teil, 5);
    try {
      ws.send(aus);
      this.mess.mitgliederRaus++;
      this.mess.mitgliederBytes += aus.length;
    } catch {}
  },

  // Der Betreiber hat etwas geloescht: Alle offenen Karten bekommen den Bestand neu und werfen weg, was sie hatten.
  allenVonVorn() {
    for (const ws of this.zuseher()) {
      try {
        if (this.verw.teileOffen()) ws.close(1012, "gleich wieder");
        else this.bestand(ws, "");
      } catch {}
    }
    this.anMitglieder((ws) => { try { this.kartenBestand(ws, {}, this.kanal.ablage.stand); } catch {} });
  },
};
