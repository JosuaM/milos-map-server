// Ein Teil der Mod pruefen, begrenzen, aufnehmen und verteilen. Methoden der Klasse Karte (worker.js).
import { GRENZEN, Abweisung, ungueltig, enc, rahmen, ERSATZ_AB, ERSATZ, EIGENE_AB } from "../grundlagen.js";
import { auspacken, zerlegen } from "../teil.js";
import { ohne, benutzteTexturen } from "../verwaltung.js";
import { zielDim, darin } from "../welten.js";
import { istHoehle } from "../hoehlen.js";
import { chunkOeffentlich, kartenSperre } from "../zonen.js";
import { packen, verbinden, abdruck } from "../bytes.js";

export const aufnehmenMethoden = {
  async teil(a, gepackt) {
    if (gepackt.length > GRENZEN.nachricht) throw new Abweisung("zu gross");
    const jetzt = Date.now();
    let t = this.tempo.get(a.uuid);
    if (!t) this.tempo.set(a.uuid, (t = { zeit: jetzt, teile: GRENZEN.teileStoss, bytes: GRENZEN.bytesStoss }));
    const s = (jetzt - t.zeit) / 1000;
    t.zeit = jetzt;
    t.teile = Math.min(GRENZEN.teileStoss, t.teile + s * GRENZEN.teileJeSekunde);
    t.bytes = Math.min(GRENZEN.bytesStoss, t.bytes + s * GRENZEN.bytesJeSekunde);
    if (t.teile < 1 || t.bytes < gepackt.length) throw new Abweisung("zu oft");
    t.teile -= 1;
    t.bytes -= gepackt.length;

    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (this.m.tag !== tag) { this.m.tag = tag; this.m.heute = 0; }
    if (this.gm.tag !== tag) { this.gm.tag = tag; this.gm.heute = 0; }

    let roh;
    try { roh = await auspacken(gepackt, GRENZEN.entpackt); } catch (e) { if (e instanceof Abweisung) throw e; ungueltig(); }
    const erlaubt = zerlegen(roh);
    // Importe alter Daten (Xaero) warten, sobald heute viel verbraucht ist: Die Mod versucht es in 10 Minuten wieder.
    if (erlaubt.alt && !this.verbrauch.importeFrei()) throw new Abweisung("voll");
    // Aeltere Mods uebernehmen aus Xaero auch Gegenden fremder Welten. Ihre Importe werden still verworfen (sonst schickten sie
    // dasselbe endlos wieder); mit der neuen Fassung laden sie noch einmal hoch.
    if (erlaubt.alt && !a.auswahl) return this.m.nr || 1;
    const welt = this.weltVon(a);
    const teilen = a.p >= 4 && !!welt && this.geschuetzt(welt);
    const zonen = this.kanal.zonen();
    // Nur die Spalten, fuer die behalten(dim, x, z) gilt. Die Dimensionen heissen dabei noch wie beim Absender.
    const nur = (behalten) => {
      const r = ohne(erlaubt.dims, erlaubt.koerper, (dim, x, z) => !behalten(dim, x, z));
      if (!r) return { tex: erlaubt.tex, dims: erlaubt.dims, koerper: erlaubt.koerper.slice() };
      return { tex: benutzteTexturen(erlaubt.tex, r.dims, r.koerper), dims: r.dims, koerper: r.koerper.slice() };
    };
    const ziel = (dim) => (welt ? zielDim(welt, dim) : dim);
    let schichten;
    if (teilen) {
      // Ein Import alter Daten (Xaero) geht nur in nie gesehene Chunks, in den Gebieten wie ausserhalb: Gemessenes geht vor.
      schichten = [
        [false, nur((dim, x, z) => !istHoehle(dim) && chunkOeffentlich(welt, dim, x >> 4, z >> 4) && (!erlaubt.alt || !this.alter.gesehen(ziel(dim), x >> 4, z >> 4)))],
        [true, nur((dim, x, z) => (istHoehle(dim) ? !erlaubt.alt && this.hoehlenFrei() : !chunkOeffentlich(welt, dim, x >> 4, z >> 4) && (!erlaubt.alt || !this.alter.gesehen(ziel(dim), x >> 4, z >> 4))))],
      ];
    } else {
      // Wie bisher: nur was in den Gebieten liegt. Importe gibt es ohne geschuetzte Schicht nicht.
      // Hoehlen gibt es nur in der geschuetzten Schicht: Ohne sie fallen sie weg, nie in die oeffentliche.
      schichten = [[false, erlaubt.alt ? { dims: [] } : welt ? nur((dim, x, z) => !istHoehle(dim) && darin(welt, dim, x, z)) : erlaubt.dims.some(([d]) => istHoehle(d)) ? nur((dim) => !istHoehle(dim)) : erlaubt]];
    }
    const um = new Map(), genannt = new Map();
    let nr = this.m.nr || 1;
    for (const [geschuetzt, teil] of schichten) {
      if (!teil.dims.length) continue;
      // Unter dem Namen, den die Dimension dieser Welt auf dem Server hat; ohne Sperrzonen.
      let dims = teil.dims.map(([dim, k]) => [ziel(dim), k]), koerper = teil.koerper, tex = teil.tex;
      if (zonen.length) {
        const r = ohne(dims, koerper, (dim, x, z) => kartenSperre(zonen, dim, x, z));
        if (r) { tex = benutzteTexturen(tex, r.dims, r.koerper); ({ dims, koerper } = r); }
        if (!dims.length) continue;
      }
      // Als gesehen gilt erst, was angenommen wurde: Nach "voll" oder "zu oft" schickt die Mod dasselbe noch einmal.
      const merken = () => (erlaubt.alt ? this.gemerktAlt(dims, koerper, jetzt) : this.gesehen(dims, koerper, jetzt));
      // Was in einem ausgeblendeten Gebiet liegt, wird weder gespeichert noch weitergereicht. Bleibt nichts, merkt kein Zuseher etwas.
      const rest = this.verw.sichtbar(tex, dims, koerper);
      if (!rest) { merken(); continue; }
      const angenommen = await this.annehmen(a, t, geschuetzt, rest, um, genannt, jetzt);
      merken();
      if (!geschuetzt && angenommen) nr = angenommen;
    }
    if (this.pufferBytes > GRENZEN.sofortSchreiben) this.schreiben(false);
    // Gebremst wird seltener eingebaut: Jede Kachel kostet Zeilen.
    const draengt = GRENZEN.speicher / (this.verbrauch.stufe ? 2 : 4);
    if (this.m.bytes > draengt) this.einbau.draengt();
    if (this.gm.bytes > draengt) this.geinbau.draengt();
    await this.einbau.wecker();   // stellt den Wecker fuers Schreiben, ein frueherer bleibt
    if (teilen) await this.geinbau.wecker();
    return nr;
  },

  // Die Spalten eines Teils in eine Schicht aufnehmen: Bloecke umnummerieren, Doppeltes weg, merken, verteilen.
  // Zurueck: die Nummer des Teils, 0 wenn nichts Neues darin war.
  async annehmen(a, t, geschuetzt, rest, um, genannt, jetzt) {
    const { tex } = rest;
    let { dims, koerper } = rest;
    const m = geschuetzt ? this.gm : this.m;
    const tag = new Date(jetzt).toISOString().slice(0, 10);
    if (m.tag !== tag) { m.tag = tag; m.heute = 0; }
    this.kachelnZaehlen(t, dims, koerper, jetzt);
    const kopf = { tex: [] };
    if (tex.length) {
      // Unbekannte Bloecke bekommen Nummern vom Server: Zwei Spieler duerfen dieselbe Nummer fuer Verschiedenes benutzen.
      // Der Eintrag ist [Nummer, Flags, "#rrggbb", Name]: eine Farbflaeche, bis der Block im Block-Atlas der Webseite steht.
      const hier = new Set();
      for (const [nummer, flags, name, farbe] of tex) {
        let block = genannt.get(nummer);
        if (!block) genannt.set(nummer, (block = await this.blockNummer(t, flags, name, farbe)));
        um.set(nummer, block.nr);
        if (hier.has(block.nr)) continue;
        hier.add(block.nr);
        kopf.tex.push([block.nr, flags, "#" + block.farbe.toString(16).padStart(6, "0"), block.name || name]);
      }
      const sicht = new DataView(koerper.buffer, koerper.byteOffset);
      let o = 0;
      for (const [, k] of dims) {
        for (let j = 0, p = o + 8 * k; j < 3 * k; j++, p += 2) {
          const nr = um.get(sicht.getUint16(p, true));
          if (nr !== undefined) sicht.setUint16(p, nr, true);
        }
        o += 32 * k;
      }
    }
    const neu = this.ohneDoppelte(dims, koerper, jetzt, geschuetzt ? "g " : "");
    if (!neu) return 0;
    ({ dims, koerper } = neu);
    kopf.n = Object.fromEntries(dims);
    const text = enc.encode(JSON.stringify(kopf));
    const vorn = new Uint8Array(8);
    vorn.set([0x53, 0x32, 0x36, 0x4c]);
    new DataView(vorn.buffer).setUint32(4, text.length, true);
    const teil = await packen(verbinden([vorn, text, koerper]));
    if (m.bytes + teil.length > GRENZEN.speicher) throw new Abweisung("voll");

    let spalten = 0;
    for (const [, k] of dims) spalten += k;
    if (geschuetzt) { this.mess.erkundung++; this.mess.erkundungSpalten += spalten; }
    else { this.mess.teile++; this.mess.spalten += spalten; }

    // Zeit und Absender vergibt der Server. Zusehende bekommen beides nicht.
    const nr = ++m.nr;
    m.bytes += teil.length;
    m.heute++;
    for (const [spalte, wert] of neu.werte) this.frisch.spalten.set(spalte, { wert, zeit: jetzt });
    // Den Puffer erst hier holen: Waehrend oben gewartet wird, kann schreiben() ihn geleert und ersetzt haben.
    (geschuetzt ? this.gpuffer : this.puffer).push({ nr, zeit: jetzt, uuid: a.uuid, name: a.name, teil });
    this.pufferBytes += teil.length;
    this.verw.merken(a.uuid, a.name, jetzt, dims, koerper);
    if (!geschuetzt) {
      const paket = rahmen(nr, teil);
      for (const ws of this.zuseher()) {
        try {
          ws.send(paket);
          this.mess.raus++;
          this.mess.rausBytes += paket.length;
        } catch {}
      }
    }
    this.anMitglieder((ws) => this.anMitglied(ws, geschuetzt ? 2 : 1, nr, teil), geschuetzt);
    return nr;
  },

  // Die Chunks eines Imports gelten ab jetzt als gesehen, mit dem aeltesten Stand (alter.js).
  gemerktAlt(dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset);
    let o = 0;
    for (const [dim, k] of dims) {
      for (let j = 0; j < k; j++) this.alter.merkenAlt(dim, sicht.getInt32(o + 4 * j, true) >> 4, sicht.getInt32(o + 4 * (k + j), true) >> 4, jetzt);
      o += 32 * k;
    }
  },

  // Die Chunks eines angenommenen Teils sind eben gesehen worden (alter.js).
  gesehen(dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset);
    let o = 0;
    for (const [dim, k] of dims) {
      if (istHoehle(dim)) { o += 32 * k; continue; }
      for (let j = 0; j < k; j++) this.alter.setzen(dim, sicht.getInt32(o + 4 * j, true) >> 4, sicht.getInt32(o + 4 * (k + j), true) >> 4, jetzt);
      o += 32 * k;
    }
  },

  // Ein Teil der Mod liegt in wenigen Kacheln (256 x 256 Bloecke). Jede beruehrte Kachel kostet beim Einbauen einen
  // Schreibaufruf; ohne Grenze koennte ein einziger Spieler das Tageskontingent mit ein paar Teilen verbrauchen.
  kachelnZaehlen(t, dims, koerper, jetzt) {
    const sicht = new DataView(koerper.buffer, koerper.byteOffset), hier = new Set();
    let o = 0;
    for (const [dim, k] of dims) {
      for (let j = 0; j < k; j++) hier.add(`${dim}/${sicht.getInt32(o + 4 * j, true) >> 8}_${sicht.getInt32(o + 4 * (k + j), true) >> 8}`);
      o += 32 * k;
    }
    if (hier.size > GRENZEN.kachelnJeSpieler) ungueltig();
    if (!t.kacheln || jetzt - t.seit > GRENZEN.kachelFensterMs) { t.kacheln = new Set(); t.seit = jetzt; }
    let neu = 0;
    for (const n of hier) if (!t.kacheln.has(n)) neu++;
    if (t.kacheln.size + neu > GRENZEN.kachelnJeSpieler) throw new Abweisung("zu oft");
    for (const n of hier) t.kacheln.add(n);
  },

  // Nimmt die Spalten heraus, die eben erst mit denselben Bloecken und Hoehen angenommen wurden. null = nichts Neues darin.
  // Farben zaehlen nicht mit: Die haengen an den Grafikeinstellungen des Spielers. Nach Leeren oder Loeschen beginnt es von vorn.
  ohneDoppelte(dims, koerper, jetzt, schicht = "") {
    let f = this.frisch;
    if (f.e !== this.m.e || f.r !== this.verw.v.r || f.spalten.size > GRENZEN.doppeltSpalten) f = this.frisch = { e: this.m.e, r: this.verw.v.r, spalten: new Map() };
    const werte = [], neueDims = [], stuecke = [];
    let o = 0;
    for (const [dim, k] of dims) {
      const sicht = new DataView(koerper.buffer, koerper.byteOffset + o, 32 * k), bleibt = [];
      for (let j = 0; j < k; j++) {
        const spalte = `${schicht}${dim} ${sicht.getInt32(4 * j, true)} ${sicht.getInt32(4 * (k + j), true)}`;
        let wert = "";
        for (let l = 0; l < 3; l++) wert += sicht.getUint16(8 * k + 2 * (l * k + j), true) + "," + sicht.getInt16(14 * k + 2 * (l * k + j), true) + ";";
        const da = f.spalten.get(spalte);
        if (da && da.wert === wert && jetzt - da.zeit < GRENZEN.doppeltMs) { this.mess.doppelt++; continue; }
        bleibt.push(j);
        werte.push([spalte, wert]);
      }
      if (bleibt.length === k) stuecke.push(koerper.subarray(o, o + 32 * k));
      else if (bleibt.length) {
        const n = bleibt.length, aus = new Uint8Array(32 * n);
        let ziel = 0;
        // x, z, 3 x Textur, 3 x Hoehe, 3 x Farbe: elf Reihen mit fester Breite je Spalte.
        let reihe = o;
        for (const breite of [4, 4, 2, 2, 2, 2, 2, 2, 4, 4, 4]) {
          for (const j of bleibt) { aus.set(koerper.subarray(reihe + breite * j, reihe + breite * (j + 1)), ziel); ziel += breite; }
          reihe += breite * k;
        }
        stuecke.push(aus);
      }
      if (bleibt.length) neueDims.push([dim, bleibt.length]);
      o += 32 * k;
    }
    if (!neueDims.length) return null;
    return { dims: neueDims, koerper: verbinden(stuecke), werte };
  },

  // Die feste Nummer eines unbekannten Blocks (und seine Farbe: die erste gemeldete gilt). Ist die Liste voll, gibt es die
  // Ersatzflaeche statt einer Abweisung: Die Mod schickte dasselbe Teil sonst immer wieder.
  async blockNummer(t, flags, name, farbe) {
    const hash = await abdruck(`block ${flags}:${name}`);
    const da = this.sql.exec("SELECT nr, farbe FROM texturen WHERE hash = ?", hash).toArray()[0];
    if (da) return da;
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM texturen").one().n;
    if (n >= GRENZEN.texturenJeKarte || (t.neueBloecke || 0) >= GRENZEN.neueBloeckeJeSpieler) return { nr: ERSATZ_AB + flags, ...ERSATZ };
    t.neueBloecke = (t.neueBloecke || 0) + 1;
    this.sql.exec("INSERT INTO texturen VALUES (?, ?, ?)", hash, EIGENE_AB + n, farbe);
    return { nr: EIGENE_AB + n, farbe };
  },
};
