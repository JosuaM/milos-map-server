// Wecker, gebuendeltes Schreiben, Leeren und das Ende einer Verbindung. Methoden der Klasse Karte (worker.js).
import { naechsterAblauf } from "../inselbot.js";
import { FEGEN } from "../einbau.js";
import { enc, GRENZEN, neueEpoche, json, zu } from "../grundlagen.js";
import { verbinden } from "../bytes.js";

export const speicherMethoden = {
  // Der eine Wecker des Durable Objects: erst Angenommenes schreiben, dann einbauen, wenn es dran ist.
  async alarm() {
    this.verbrauch.anfrage(1);
    this.bremsePruefen();
    this.schreiben(false);
    this.kanal.objekte.haltenAlle();
    this.kanal.ablauf();
    // Ticketmeldungen und befristete Wegpunkt-Sets verschwinden auch dann, wenn nichts Neues kommt.
    if (naechsterAblauf(this.kanal) <= Date.now()) {
      const ereignisse = [];
      this.kanal.objekte.noticesAufraeumen(ereignisse);
      this.kanal.objekte.setsAufraeumen(ereignisse);
      this.kanal.verteilen(ereignisse);
    }
    await this.verw.weiter();
    await this.einbau.wennFaellig();
    // Nie neben der oeffentlichen Schicht: beide teilen sich den Abgleich und die Aufrufe je Wecken.
    if (this.geinbau.s.name) await this.einbau.nacheinander(() => this.geinbau.wennFaellig());
    await this.einbau.geschichteFaellig().catch(() => {});
    await this.einbau.nacheinander(() => this.kopie.lauf()).catch((fehler) => console.error("Kopie:", fehler));
    // Hoechstens eine Schicht je Wecken, wegen der erlaubten Aufrufe.
    const schicht = [this.einbau, ...(this.geinbau.s.name ? [this.geinbau] : [])].find((s) => Date.now() - s.s.gefegt >= FEGEN.alleMs);
    if (schicht) await this.einbau.nacheinander(() => schicht.fegen()).catch((fehler) => console.error("Aufraeumen:", fehler));
    this.schreiben(false);
    this.einbau.zaehlerSichern();
    if (this.geinbau.s.name) this.geinbau.zaehlerSichern();
    this.speicherMerken();
    this.verkehr.sichern();
    await this.wecker();
  },

  // Die Belegung, soweit sie gerade im Speicher liegt (nie dafuer alle Zeilen lesen).
  speicherMerken() {
    const merken = (name, schicht) => {
      if (schicht.summe !== null && schicht.summe !== undefined && schicht.grenzen) this.verbrauch.belegung(name, schicht.summe, schicht.grenzen.bytes);
    };
    merken("kacheln", this.einbau);
    if (this.geinbau.s.name) merken("geschuetzt", this.geinbau);
    const size = this.ctx.storage.sql.databaseSize;
    if (size) this.verbrauch.belegung("datenbank", size, 5 * 1024 * 1024 * 1024);
  },

  verbrauchStand() {
    return { ...this.verbrauch.stand(), sicherung: this.sicherung.stand() };
  },

  // Gebuendelt schreiben, beide Schichten in einem Zug.
  // alles = false (Wecker, voller Puffer): Die Teile gleich, die Zeilen je Gegend (Abgleich, Biome, Blocksaeulen) erst nach
  // GRENZEN.gebietMs. Wer erkundet, aendert dieselbe Gegend viele Male; so kostet sie eine Zeile statt einer je Buendel
  // (Lastprobe test/last.mjs). Der Wecker laeuft solange weiter, das Objekt schlaeft also nicht ein.
  gebieteFaellig(alles) {
    if (!this.abgleich.neu.size && !this.biome.neu.size && !this.saeulen.neu.size) {
      this.gebietSeit = 0;
      return false;
    }
    this.gebietSeit ||= Date.now();
    // Blocksaeulen sind gross: Liegt zu viel davon im Arbeitsspeicher, geht es frueher.
    if (!alles && Date.now() - this.gebietSeit < this.gebietMs && this.saeulen.offenBytes < GRENZEN.gebietBytes) return false;
    this.gebietSeit = 0;
    return true;
  },

  // Das Protokoll (wer was zuletzt geaendert hat) wird nur so oft geschrieben wie die Zeilen je Gegend, sonst jedes Buendel.
  protokollFaellig(alles) {
    if (!this.verw.protokollNeu) return false;
    this.protokollSeit ||= Date.now();
    if (!alles && Date.now() - this.protokollSeit < this.gebietMs) return false;
    this.protokollSeit = 0;
    return true;
  },

  schreiben(alles = true) {
    const gebiete = this.gebieteFaellig(alles);
    const protokoll = this.protokollFaellig(alles);
    if (!this.puffer.length && !this.gpuffer.length) {
      if (protokoll) this.verw.protokollSpeichern();
      if (gebiete || this.alter.faellig()) {
        let neu = null;
        this.mess.sqlSchreiben++;
        this.ctx.storage.transactionSync(() => { if (gebiete) { this.abgleich.speichern(); this.biome.speichern(); neu = this.saeulen.speichern(); } if (this.alter.faellig()) this.alter.speichern(); });
        this.saeulenMelden(neu);
      }
      return;
    }
    this.mess.sqlSchreiben++;
    let neu = null;
    this.ctx.storage.transactionSync(() => {
      if (this.puffer.length) this.teileSchreiben(this.sql, this.m, this.puffer, this.einbau.s.zu_id);
      if (this.gpuffer.length) this.teileSchreiben(this.g.sql, this.gm, this.gpuffer, this.geinbau.s.zu_id);
      if (protokoll) this.verw.protokollSpeichern();
      if (gebiete) {
        this.abgleich.speichern();
        this.biome.speichern();
        neu = this.saeulen.speichern();
      }
      if (this.alter.faellig()) this.alter.speichern();
    });
    this.saeulenMelden(neu);
    this.puffer = [];
    this.gpuffer = [];
    this.pufferBytes = 0;
  },

  // Ein Teil steht so in der Zeile: Nummer u32, Zeit f64, UUID 16, Namenslaenge u8, Name, Laenge u32, Teil.
  // zuId: bis zu dieser Zeile laeuft gerade ein Einbau.
  teileSchreiben(sql, m, puffer, zuId) {
    const saetze = puffer.map((t) => {
      const name = enc.encode(t.name);
      const kopf = new Uint8Array(33 + name.length);
      const sicht = new DataView(kopf.buffer);
      sicht.setUint32(0, t.nr, true);
      sicht.setFloat64(4, t.zeit, true);
      kopf.set(Uint8Array.from(t.uuid.match(/../g), (h) => parseInt(h, 16)), 12);
      kopf[28] = name.length;
      kopf.set(name, 29);
      sicht.setUint32(29 + name.length, t.teil.length, true);
      return { nr: t.nr, daten: verbinden([kopf, t.teil]) };
    });
    const letzte = sql.exec("SELECT id, length(daten) AS n FROM teile ORDER BY id DESC LIMIT 1").toArray()[0];
    // Nie eine Nummer unter der Grenze eines laufenden Einbaus wiederverwenden, und in dessen Zeilen nichts anhaengen.
    let offen = letzte && letzte.id > zuId ? letzte : null;
    let id = Math.max(letzte ? letzte.id : 0, zuId);
    // Auf so viele Zeilen verteilt, dass keine groesser wird als GRENZEN.zeile (nur ein einzelnes Teil darf allein darueber).
    for (let i = 0; i < saetze.length;) {
      const gruppe = [];
      let n = offen ? offen.n : 0;
      while (i < saetze.length && (n + saetze[i].daten.length <= GRENZEN.zeile || (!offen && !gruppe.length))) {
        n += saetze[i].daten.length;
        gruppe.push(saetze[i++]);
      }
      if (gruppe.length) {
        const stuecke = gruppe.map((g) => g.daten), bis = gruppe[gruppe.length - 1].nr;
        if (offen) {
          const alt = new Uint8Array(sql.exec("SELECT daten FROM teile WHERE id = ?", offen.id).one().daten);
          sql.exec("UPDATE teile SET bis = ?, daten = ? WHERE id = ?", bis, verbinden([alt, ...stuecke]).buffer, offen.id);
        } else {
          sql.exec("INSERT INTO teile (id, bis, daten) VALUES (?, ?, ?)", ++id, bis, verbinden(stuecke).buffer);
        }
      }
      offen = null;
    }
    sql.exec("UPDATE meta SET nr = ?, bytes = ?, tag = ?, heute = ? WHERE id = 1", m.nr, m.bytes, m.tag, m.heute);
  },

  // Nur fuer Karten der Art "offen" (Testkarte): alles weg, neue Epoche.
  async leeren(ws) {
    await this.einbau.leeren();
    await this.geinbau.leeren();
    await this.kanal.leeren();
    this.verw.leeren();
    this.biome.leeren();
    this.saeulen.leeren();
    this.abgleich.vergessen();
    this.alter.leeren();
    this.puffer = [];
    this.gpuffer = [];
    this.pufferBytes = 0;
    this.tempo.clear();
    this.nachrichtenEimer.clear();
    this.verbindenEimer.clear();
    this.zusehenEimer.clear();
    Object.assign(this.gm, { e: neueEpoche(), nr: 0, bytes: 0 });
    this.g.sql.exec("DELETE FROM teile");
    this.g.sql.exec("UPDATE meta SET e = ?, nr = 0, bytes = 0 WHERE id = 1", this.gm.e);
    this.m.e = neueEpoche();
    this.m.nr = 0;
    this.m.bytes = 0;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM teile");
      this.sql.exec("DELETE FROM texturen");
      this.sql.exec("UPDATE meta SET e = ?, nr = 0, bytes = 0 WHERE id = 1", this.m.e);
    });
    for (const z of this.zuseher()) json(z, this.verw.fuerBesucher(this.einbau.karte, this.einbau.gruss()));
    this.anMitglieder((z) => this.kartenBestand(z, {}, this.kanal.ablage.stand));
    json(ws, { geleert: true });
  },

  webSocketClose(ws, code) {
    zu(ws, code === 1005 || code === 1006 ? 1000 : code, "");
    this.verbrauch.speichern(!this.ctx.getWebSockets("senden").some((b) => b !== ws));
    this.ortWeg(ws);
    this.zuschauerWeg(ws);
    this.verkehr.sichern(10000);   // wer geht, hat alles bekommen: der beste Moment, bevor das Objekt einschlaeft
    return this.verlassen(ws);
  },

  webSocketError(ws) {
    this.ortWeg(ws);
    this.zuschauerWeg(ws);
    return this.verlassen(ws);
  },

  // Eine Mod mit Protokoll 4 ist weg: Striche abschliessen, Verlauf beenden (kanal.js), in der Reihe der Nachrichten.
  verlassen(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) return;
    const p4 = ws.deserializeAttachment()?.p >= 4, letzter = !this.ctx.getWebSockets("senden").some((b) => b !== ws);
    if (!p4 && !letzter) return;
    return this.reihe(async () => {
      if (p4) await this.kanal.getrennt(ws);
      // Sonst schlaeft das Durable Object ein, bevor das Gesammelte (Gegenden, Alter der Chunks) geschrieben ist.
      if (letzter) {
        this.schreiben();
        this.ctx.storage.transactionSync(() => this.alter.speichern());
      }
    }).catch((e) => console.error("Trennen:", (e && e.stack) || e));
  },

  zuschauerWeg(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) this.taktMelden(ws);
  },

  ortWeg(ws) {
    if (!this.ctx.getTags(ws).includes("senden")) return;
    const a = ws.deserializeAttachment();
    if (!a.ort) return;
    ws.serializeAttachment({ ...a, ort: null, weg: true });
    this.orteMelden();
  },
};
