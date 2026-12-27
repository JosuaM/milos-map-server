// Die Karte aus Blockdaten zeichnen (hd/daten/, geschrieben von mod_kacheln.py): Der Browser setzt das Bild selbst aus den
// Texturen zusammen, mit Relief und Schatten. Weit herausgezoomt kommen fertige Uebersichtsbilder.
// Gezeichnet wird in Hintergrund-Arbeitern (dieselbe Datei noch einmal als Worker), damit Schieben und Zoomen nicht stocken.
(() => {
  const ARBEITER = typeof window === "undefined";
  const SELBST = !ARBEITER && document.currentScript ? document.currentScript.src : "";
  let daten = null, pfad = "", vorab = null;   // im Arbeiter: was die Seite in window.S26_BLOCKS und S26_VOR hat
  const staende = {};            // Wochenstaende der Zeitleiste: Datum -> { dims }
  const KANTE = 256, RAND = 24, WASSER = 2, NETHER_DECKE = 120;   // Decke und Dach des Nethers liegen bei Y 123 bis 127
  const dateien = new Map(), bilder = new Map(), toene = new Map();
  let bildPunkte = 0, helferZahl = 1;   // belegte Bildpunkte in bilder; so viele Helfer teilen sich den Speicher

  // Handys und Tablets beenden eine Seite, die zu viel Speicher belegt (iOS Safari ab etwa 1 GB). Jeder Helfer haelt eigene
  // Kopien von Atlas, Daten und Bildern: darum dort wenige Helfer, kleine Speicher und kein Vorausladen.
  const GRENZEN = {
    rechner: { helfer: 10, uebersicht: 80e6, dateien: 16, glieder: 100, zellbilder: 800, toene: 6000, pixel: 8000, holen: 8, voraus: true },
    tablet: { helfer: 3, uebersicht: 30e6, dateien: 10, glieder: 16, zellbilder: 300, toene: 3000, pixel: 4000, holen: 6, voraus: false },
    handy: { helfer: 2, uebersicht: 16e6, dateien: 8, glieder: 10, zellbilder: 200, toene: 2000, pixel: 3000, holen: 4, voraus: false }
  };
  const geraet = () => {
    if (window.matchMedia && matchMedia("(pointer: coarse)").matches) return Math.min(screen.width, screen.height) < 600 ? "handy" : "tablet";
    return navigator.deviceMemory <= 4 ? "tablet" : "rechner";   // deviceMemory kennt nur Chrome
  };
  let grenzen = ARBEITER ? GRENZEN.rechner : GRENZEN[geraet()];   // Helfer bekommen ihre mit der ersten Nachricht
  // Verdraengte Bilder und Leinwaende: Handys zaehlen sie mit, bis der Browser irgendwann aufraeumt. Darum gibt sie der Helfer
  // selbst frei, sobald er nichts mehr zeichnet (vorher koennte gerade noch eins gebraucht werden).
  const abgelegt = [];
  function freigeben() {
    for (const b of abgelegt.splice(0)) {
      if (b.close) b.close();
      else b.width = b.height = 0;
    }
  }
  const LAUBFARBE = 0x59ae30, laubgrau = new Map();
  let atlas = null;

  // ---------- Block-Atlas: die Bilder der Bloecke, einmal fuer alle (bloecke/bloecke.json + bloecke/atlas.png, geschrieben von texturen.mjs) ----------
  // Die Mod schickt nie Bilder, nur Blocknamen. Nummern von BLOCK_AB an sind Stellen in dieser Liste, 40000 und mehr nennt der Server selbst
  // (Bloecke, die er noch nicht kennt: sie kommen mit Namen und Farbe und werden als einfache Farbflaeche gezeigt).
  const BLOCK_AB = 20000, BLOCK_BIS = 40000;
  let bloecke = null, bloeckeLaeuft = null, bloeckeStand = 0, bloeckeLuecke = false;
  function bloeckeHolen() {
    if (bloecke) return Promise.resolve(bloecke);
    if (!bloeckeLaeuft) {
      bloeckeLaeuft = (async () => {
        try {
          const basis = new URL("bloecke/", ARBEITER ? self.location.href : SELBST || location.href).href;
          const antwort = await fetch(`${basis}bloecke.json`, { cache: "no-cache" });   // nie eine alte Liste aus dem Browser-Speicher: Nummern jenseits davon waren graue Flaechen
          if (!antwort.ok) return null;
          const d = await antwort.json();
          const bildAtlas = await bild(`${basis}atlas.png?v=${d.v}`);
          bloeckeStand = Date.now();
          if (!bildAtlas || !Array.isArray(d.bloecke)) return null;
          bloecke = { ab: d.ab, cols: d.cols, cell: d.cell, liste: d.bloecke, bild: bildAtlas, namen: new Map(d.bloecke.map((b, i) => [b[0], i])) };
          return bloecke;
        } catch (e) {
          return null;
        } finally {
          bloeckeLaeuft = null;
        }
      })();
    }
    return bloeckeLaeuft;
  }
  const grau = (() => { let c = null; return () => c || (c = farbflaeche(0x808080)); })();
  function farbflaeche(rgb) {
    const c = leinwand(32), g = c.getContext("2d");
    g.fillStyle = "#" + rgb.toString(16).padStart(6, "0");
    g.fillRect(0, 0, 32, 32);
    return c;
  }
  // Eine Textur, die ein Teil mitbringt: [Nummer, Flags, "#rrggbb", Name] (ein Block, den der Server noch nicht kennt; Farbflaeche)
  // oder, in Teilen aus der Zeit vor Mod 0.7.0, [Nummer, Flags, PNG base64].
  function neueTextur([, flags, bildtext, name]) {
    const t = { flags, bild: null, name };
    if (bildtext.startsWith("#")) {
      t.bild = farbflaeche(parseInt(bildtext.slice(1), 16));
      t.da = Promise.resolve();
    } else {
      const bytes = Uint8Array.from(atob(bildtext), (z) => z.charCodeAt(0));
      t.da = createImageBitmap(new Blob([bytes], { type: "image/png" })).then((b) => { t.bild = b; }, () => {});
    }
    return t;
  }
  // Wo ein Block im Atlas steht, wenn der Server ihn inzwischen kennt (auch wenn die Kachel ihn noch als Farbflaeche trug).
  const imAtlas = (eigen) => (eigen && eigen.name !== undefined && bloecke ? bloecke.namen.get(eigen.name) : undefined);
  // Stelle im Block-Atlas zu dieser Nummer; undefined, wenn sie nicht darin liegt.
  const stelle = (nummer, eigen) => {
    const i = imAtlas(eigen);
    return i !== undefined ? i : !eigen && nummer < BLOCK_BIS ? nummer - BLOCK_AB : undefined;
  };
  // Bild und Stelle darin nach der Nummer. Nummern vor BLOCK_AB stehen im Atlas der Grundkarte.
  function quelle(nummer) {
    if (nummer < BLOCK_AB) {
      const { cols, cell } = info();
      return [atlas, (nummer % cols) * cell, Math.floor(nummer / cols) * cell];
    }
    const eigen = ueber.tex.get(nummer) || gkTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) {
      if (!bloecke || i >= bloecke.liste.length) { bloeckeLuecke = true; return [grau(), 0, 0]; }
      return [bloecke.bild, (i % bloecke.cols) * bloecke.cell, Math.floor(i / bloecke.cols) * bloecke.cell];
    }
    return [eigen && eigen.bild ? eigen.bild : grau(), 0, 0];
  }
  function flagge(nummer) {
    if (nummer < BLOCK_AB) return info().flags[nummer];
    const eigen = ueber.tex.get(nummer) || gkTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) return bloecke && i < bloecke.liste.length ? bloecke.liste[i][1] : 1;
    return eigen ? eigen.flags : 1;
  }

  // ---------- Aenderungspakete: Spalten, die seit dem letzten Einbauen dazukamen (hd/live/, Format in mod_live.py) ----------
  // Liegt ueber den Blockdaten. Seite und Zeichen-Helfer fuehren dasselbe, jeder fuer sich.
  const zellbilder = new Map();
  let ueber = leer();
  let rev = 0;
  function leer() {
    return { dims: {}, zellen: {}, tex: new Map(), laden: [] };
  }
  function vergessen() {
    ueber = leer();
    toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear();
    zellbilder.clear();
  }
  function aufnehmen(roh) {
    const sicht = new DataView(roh);
    const laenge = sicht.getUint32(4, true);
    const kopf = JSON.parse(new TextDecoder().decode(new Uint8Array(roh, 8, laenge)));
    for (const t of kopf.tex) {
      if (ueber.tex.has(t[0])) continue;
      const eintrag = neueTextur(t);
      ueber.tex.set(t[0], eintrag);
      ueber.laden.push(eintrag.da);
    }
    const zellen = {};
    let o = 8 + laenge;
    for (const dim in kopf.n) {
      const k = kopf.n[dim];
      const teile = (ueber.dims[dim] = ueber.dims[dim] || new Map());
      const alle = (ueber.zellen[dim] = ueber.zellen[dim] || new Map());
      const neu = (zellen[dim] = new Set());
      const zahl = (i) => sicht.getInt32(o + 4 * i, true);
      const n0 = o + 8 * k, h0 = n0 + 6 * k, c0 = h0 + 6 * k;
      for (let j = 0; j < k; j++) {
        const x = zahl(j), z = zahl(k + j), name = `${x >> 8}_${z >> 8}`;
        let teil = teile.get(name);
        if (!teil) teile.set(name, (teil = { rev: 0, spalten: new Map() }));
        teil.rev = ++rev;
        const w = new Array(9);
        for (let e = 0; e < 3; e++) {
          w[e] = sicht.getUint16(n0 + 2 * (e * k + j), true);
          w[3 + e] = sicht.getInt16(h0 + 2 * (e * k + j), true);
          w[6 + e] = sicht.getUint32(c0 + 4 * (e * k + j), true);
        }
        teil.spalten.set((z & 255) * KANTE + (x & 255), w);
        // Die Beleuchtung schaut 6 Bloecke ringsum, Schatten fallen bis zu 20 Bloecke nach Suedosten, auch in die Nachbar-Chunks.
        for (let cz = (z - 7) >> 4; cz <= (z + 20) >> 4; cz++) for (let cx = (x - 7) >> 4; cx <= (x + 20) >> 4; cx++) neu.add(`${cx}_${cz}`);
      }
      for (const zelle of neu) alle.set(zelle, ++rev);
      o = c0 + 12 * k;
    }
    return zellen;
  }

  // ---------- Gemeinschaftskarte, eingebaut: Kacheln vom Kartenserver (Format in server-karte/src/einbau.js) ----------
  // dims: Dimension -> { "x_z": Stand }. Bleibt leer, solange die Seite kein window.S26_GEMEINSCHAFT setzt.
  let gk = { adresse: "", e: 0, dims: {} };
  const gkGlieder = new Map(), gkNeueste = new Map(), gkTex = new Map();

  // Pruefzahl einer Spalte, dieselbe Rechnung wie in server-karte/src/einbau.js.
  function grundzahl(i0, i1, i2, h0, h1, h2) {
    let x = 0x811c9dc5;
    for (const v of [i0, i0 ? h0 & 0xffff : 0, i1, i1 ? h1 & 0xffff : 0, i2, i2 ? h2 & 0xffff : 0]) x = Math.imul(x ^ v, 0x01000193);
    return x >>> 0;
  }

  const entpacken = (roh) => new Response(new Response(roh).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();

  // ---------- Geschuetzte Schicht: nur angemeldet (karte/verbindung.js), getrennt von allem Oeffentlichen ----------
  // Steht nur im Arbeitsspeicher, Abrufe mit Ausweis und am Browser-Zwischenspeicher vorbei.
  let gs = null;                                   // { adresse, ausweis, e, r, dims }
  let geheim = [], geheimAus = false, geheimLauf = 0, gsAusweis = "";
  // Karte nur fuer Angemeldete (zusehen.js, verwalten.js): Dann braucht auch die oeffentliche Schicht einen Ausweis.
  let zuAusweis = "";
  const ohneAusweisGesperrt = () => !!window.S26_INSTALLATION?.nurAngemeldet && !zuAusweis;
  const gsGlieder = new Map(), gsNeueste = new Map();
  const geschuetztStand = (dim, name) => (!geheimAus && gs && gs.dims[dim] && gs.dims[dim][name]) || 0;

  // Die Glieder einer eingebauten Kachel; null, wenn sie gerade nicht zu bekommen ist.
  function glieder(dim, name, v, stand = null, geschuetzt = false) {
    const q = geschuetzt ? gs : gk;
    if (!q) return Promise.resolve(null);
    const speicher = geschuetzt ? gsGlieder : gkGlieder, neueste = geschuetzt ? gsNeueste : gkNeueste;
    const historische = stand && staende[stand] && staende[stand].history;
    const adresse = historische
      ? `${gk.adresse.replace(/kachel\/$/, "")}geschichte/${stand}/kachel/${dim}/${name}`
      : `${q.adresse}${dim}/${name}/${q.e}-${v}`;
    // Den ueberholten Stand derselben Kachel nicht weiter im Speicher halten.
    const alt = neueste.get(`${dim}/${name}`);
    if (alt && alt !== adresse) speicher.delete(alt);
    neueste.set(`${dim}/${name}`, adresse);
    return merken(speicher, adresse, grenzen.glieder, async () => {
      try {
        const antwort = await holen(adresse, geschuetzt ? { cache: "no-store", headers: { Authorization: "Bearer " + q.ausweis } } : q.ausweis ? { headers: { Authorization: "Bearer " + q.ausweis } } : {});
        if (!antwort.ok) throw new Error(antwort.status);
        const alles = await antwort.arrayBuffer();
        const liste = [], bilder = [];
        const gepackt = [];
        for (let o = 0; o < alles.byteLength; ) {
          const laenge = new DataView(alles, o, 4).getUint32(0, true);
          gepackt.push(alles.slice(o + 4, o + 4 + laenge));
          o += 4 + laenge;
        }
        // Eine viel bebaute Kachel hat ueber hundert Glieder: nacheinander entpackt, wartete das Bild auf jedes einzeln.
        for (const roh of await Promise.all(gepackt.map(entpacken))) {
          const sicht = new DataView(roh), kopfLaenge = sicht.getUint32(4, true);
          const kopf = JSON.parse(new TextDecoder().decode(new Uint8Array(roh, 8, kopfLaenge)));
          for (const e of kopf.tex) {
            let t = gkTex.get(e[0]);
            if (!t) gkTex.set(e[0], (t = neueTextur(e)));
            bilder.push(t.da);
          }
          liste.push({ sicht, q: 8 + kopfLaenge, k: kopf.k });
        }
        await Promise.all(bilder);
        return liste;
      } catch (e) {
        speicher.delete(adresse);
        return null;
      }
    });
  }

  // Die eingebauten Spalten ueber die Datendatei legen. Eine Spalte gilt nur, solange die Grundkarte dort noch aussieht wie beim
  // Einbauen: Hat sich die Grundkarte seither geaendert (Milo), gilt sie.
  // roh (nur geschuetzte Schicht): { grund: die Grundkarte ohne oeffentliche Glieder, marke: deren Stand in unten }.
  function eingebaut(dim, tx, tz, v, g, unten, stand = null, roh = null) {
    const schluessel = roh
      ? `gs/${dim}/${tx}_${tz}#${gs.e}-${g}@${v || 0}+${roh.marke}`
      : `gk/${dim}/${tx}_${tz}#${stand || gk.e}-${g}@${v || 0}`;
    return merken(dateien, schluessel, grenzen.dateien, async () => {
      const [t, liste, grundkarte] = await Promise.all([unten, glieder(dim, `${tx}_${tz}`, g, stand, !!roh), roh ? roh.grund : unten]);
      if (!liste) {
        dateien.delete(schluessel);
        return t ? { id: t.id, h: t.h, c: t.c, fehlt: true } : t;
      }
      if (v && (!t || !grundkarte)) { dateien.delete(schluessel); return t; }
      const E = KANTE * KANTE, n = 3 * E;
      const neu = t ? { id: t.id.slice(), h: t.h.slice(), c: t.c.slice() } : { id: new Uint16Array(n), h: new Int16Array(n), c: new Uint32Array(n) };
      for (const { sicht, q, k } of liste) {
        for (let j = 0; j < k; j++) {
          const i = sicht.getUint16(q + 2 * j, true);
          const p = grundkarte;
          const grund = p ? grundzahl(p.id[i], p.id[E + i], p.id[2 * E + i], p.h[i], p.h[E + i], p.h[2 * E + i]) : grundzahl(0, 0, 0, 0, 0, 0);
          if (grund !== sicht.getUint32(q + 2 * k + 4 * j, true)) continue;
          for (let e = 0; e < 3; e++) {
            neu.id[e * E + i] = sicht.getUint16(q + 6 * k + 2 * (e * k + j), true);
            neu.h[e * E + i] = sicht.getInt16(q + 12 * k + 2 * (e * k + j), true);
            neu.c[e * E + i] = sicht.getUint32(q + 18 * k + 4 * (e * k + j), true);
          }
        }
      }
      return neu;
    });
  }

  const info = () => (ARBEITER ? daten : window.S26_BLOCKS);
  const basis = () => (ARBEITER ? pfad : window.S26_BLOCKS_BASIS || "hd/daten");
  // Karten ohne eigene Grundkarte (Event-Karten): S26_BLOCKS.gemeinsam ist gesetzt, es gibt weder Milo-Daten
  // (hd/daten) noch den Live-Strom (hd/live) dazu – gezeigt werden nur die Teile und Kacheln des Kartenservers.
  // Server-Dimensionen: "nether" oder "<praefix>_nether" (eigene Welten, server-karte/src/welten.js).
  const istNether = (dim) => dim === "nether" || dim.endsWith("_nether");
  const flaeche = (breite, hoehe) => {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(breite, hoehe);
    const c = document.createElement("canvas");
    c.width = breite;
    c.height = hoehe;
    return c;
  };
  const leinwand = (breite) => flaeche(breite, breite);

  // Ein Abruf, dessen Inhalt nie ankommt (kommt vor), soll kein Loch bleiben: nach der Frist gilt er als fehlgeschlagen.
  const holen = (adresse, mehr = {}) => fetch(adresse, AbortSignal.timeout ? { ...mehr, signal: AbortSignal.timeout(30000) } : mehr);

  // kante: das Bild gleich in dieser Groesse dekodieren (0 = wie es ist).
  async function bild(adresse, kante = 0) {
    try {
      const antwort = await holen(adresse);
      return antwort.ok ? await createImageBitmap(await antwort.blob(), kante ? { resizeWidth: kante, resizeHeight: kante, resizeQuality: "high" } : {}) : null;
    } catch (e) {
      return null;
    }
  }

  // Uebersichtsbilder sind dekodiert gross (1024 x 1024 = 4 MB). Begrenzt wird darum nach Bildpunkten ueber alle Helfer
  // zusammen (am Rechner etwa 320 MB), nicht nach der Zahl der Bilder. Verdraengte Bilder koennen gerade noch gezeichnet
  // werden: freigegeben werden sie erst, wenn der Helfer ruht.
  function uebersichtsbild(adresse, kante) {
    const schluessel = `${adresse}@${kante}`;
    let eintrag = bilder.get(schluessel);
    if (eintrag) {
      bilder.delete(schluessel);
      bilder.set(schluessel, eintrag);
      return eintrag.da;
    }
    eintrag = { punkte: 0, da: null };
    bilder.set(schluessel, eintrag);
    eintrag.da = bild(`${basis()}/${adresse}`, kante).then((b) => {
      if (bilder.get(schluessel) !== eintrag) return b;
      if (!b) { bilder.delete(schluessel); return null; }   // fehlgeschlagen: beim naechsten Mal wieder holen
      eintrag.punkte = b.width * b.height;
      eintrag.bild = b;
      bildPunkte += eintrag.punkte;
      const grenze = Math.max(8e6, grenzen.uebersicht / helferZahl);
      for (const [k, e] of bilder) {
        if (bildPunkte <= grenze) break;
        if (e === eintrag || !e.punkte) continue;
        bilder.delete(k);
        bildPunkte -= e.punkte;
        if (ARBEITER) abgelegt.push(e.bild);
      }
      return b;
    });
    return eintrag.da;
  }

  // Die zuletzt gebrauchten bleiben im Speicher (eine Datendatei ist ausgepackt 1,5 MB gross).
  function merken(speicher, schluessel, hoechstens, laden, weg = null) {
    let eintrag = speicher.get(schluessel);
    if (eintrag) speicher.delete(schluessel);
    else eintrag = laden();
    speicher.set(schluessel, eintrag);
    if (speicher.size > hoechstens) {
      const aeltester = speicher.keys().next().value;
      if (weg) weg(speicher.get(aeltester));
      speicher.delete(aeltester);
    }
    // Ein fehlgeschlagener Abruf darf nicht fuer immer ein Loch bleiben.
    if (eintrag && eintrag.then) eintrag.then((w) => { if (w === null && speicher.get(schluessel) === eintrag) speicher.delete(schluessel); }, () => speicher.delete(schluessel));
    return eintrag;
  }

  const verzeichnis = (dim, stand) => {
    const d = (stand ? staende[stand] : info()).dims;
    return (d && d[dim]) || { t: {}, u: {} };   // Unbekannte Dimension (z. B. neue Weltdimension): nur Gemeinschaftsdaten
  };

  // ---------- Hoehlenkarte: eine gedachte Dimension "…overworld_h@Y" aus den Abschnitten auf dem Kartenserver ----------
  // Jeder Abschnitt (server-karte/src/hoehlen.js, in der Mod share/core/Caves.java) traegt je Spalte bis zu drei Boeden, den
  // hoechsten zuerst. Gezeigt wird je Spalte der hoechste Boden unter Y, samt dem, was darueber durchsichtig ist (Wasser).
  const HOEHLE = /(^|_)overworld_h@(-?\d+)$/;
  const ABSCHNITTE = [["d", 60], ["a", 20], ["b", -20], ["c", -64]];   // Name und unterste Hoehe, der oberste zuerst
  function hoehle(dim) {
    const m = HOEHLE.exec(dim);
    if (!m) return null;
    const y = Number(m[2]), stamm = dim.slice(0, dim.lastIndexOf("@"));
    return { y, dims: ABSCHNITTE.filter(([, ab]) => ab <= y).map(([name]) => stamm + name) };
  }
  const echteDims = (dim) => hoehle(dim)?.dims || [dim];

  function hoehlendatei({ y, dims }, dim, tx, tz) {
    const name = `${tx}_${tz}`;
    const marken = dims.map((d) => `${ueber.dims[d]?.get(name)?.rev || 0}.${gk.dims[d]?.[name] || 0}.${geschuetztStand(d, name)}`);
    if (marken.every((m) => m === "0.0.0")) return Promise.resolve(null);
    const schluessel = `${dim}/${name}#${gk.e}.${gs?.e || 0}#${marken}`;
    return merken(dateien, schluessel, grenzen.dateien, async () => {
      // Ob ein Block durchsichtig ist, steht in den Blocklisten: erst sie, dann zusammensetzen.
      await Promise.all([atlasHolen(), bloeckeHolen()]);
      const teile = await Promise.all(dims.map((d) => datei(d, tx, tz, null)));
      const E = KANTE * KANTE, neu = { id: new Uint16Array(3 * E), h: new Int16Array(3 * E), c: new Uint32Array(3 * E) };
      if (teile.some((t) => t && t.fehlt)) { dateien.delete(schluessel); neu.fehlt = true; }
      for (let i = 0; i < E; i++) {
        let durchsichtig = 0, boden = false;
        for (const t of teile) {
          if (!t) continue;
          for (let e = 0; e < 3 && !boden; e++) {
            const q = e * E + i, nummer = t.id[q];
            if (!nummer || t.h[q] > y) continue;
            boden = !!(flagge(nummer) & 1);
            if (!boden && durchsichtig === 2) continue;
            const ziel = (boden ? 2 : durchsichtig++) * E + i;
            neu.id[ziel] = nummer;
            neu.h[ziel] = t.h[q];
            neu.c[ziel] = t.c[q];
          }
          if (boden) break;
        }
      }
      return neu;
    });
  }

  function datei(dim, tx, tz, stand) {
    const unterErde = !stand && hoehle(dim);
    if (unterErde) return hoehlendatei(unterErde, dim, tx, tz);
    const v = verzeichnis(dim, stand).t[`${tx}_${tz}`];
    if (stand && staende[stand] && staende[stand].history) {
      if (!v) return Promise.resolve(null);   // gab es damals nicht: gar nicht erst fragen
      return eingebaut(dim, tx, tz, null, 1, Promise.resolve(null), stand);
    }
    const oben = !stand && ueber.dims[dim] && ueber.dims[dim].get(`${tx}_${tz}`);
    const g = !stand && gk.dims[dim] && gk.dims[dim][`${tx}_${tz}`];
    const h = stand ? 0 : geschuetztStand(dim, `${tx}_${tz}`);
    const grund = v ? rohdatei(dim, tx, tz, stand, v) : Promise.resolve(null);
    let unten = g ? eingebaut(dim, tx, tz, v, g, grund) : grund;
    if (h) unten = eingebaut(dim, tx, tz, v, h, unten, null, { grund, marke: g ? `${gk.e}-${g}` : "" });
    if (!oben) return unten;
    const schluessel = `${dim}/${tx}_${tz}@${v || 0}#${oben.rev}#${g ? `${gk.e}-${g}` : ""}#${h ? `${gs.e}-${h}` : ""}`;
    return merken(dateien, schluessel, grenzen.dateien, async () => {
      const t = await unten;
      if (t && t.fehlt) dateien.delete(schluessel);
      if (v && !t) return null;
      const n = 3 * KANTE * KANTE, E = KANTE * KANTE;
      const neu = t ? { id: t.id.slice(), h: t.h.slice(), c: t.c.slice() } : { id: new Uint16Array(n), h: new Int16Array(n), c: new Uint32Array(n) };
      for (const [i, w] of oben.spalten) {
        for (let e = 0; e < 3; e++) {
          neu.id[e * E + i] = w[e];
          neu.h[e * E + i] = w[3 + e];
          neu.c[e * E + i] = w[6 + e];
        }
      }
      return neu;
    });
  }

  function rohdatei(dim, tx, tz, stand, v) {
    const adresse = stand ? `alt/${v}.bin` : `${dim}/${tx}_${tz}.bin?v=${v}`;
    return merken(dateien, adresse, grenzen.dateien, async () => {
      try {
        const antwort = await holen(`${basis()}/${adresse}`);
        if (!antwort.ok) return null;
        const roh = await new Response(antwort.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        const n = 3 * KANTE * KANTE;
        return { id: new Uint16Array(roh, 0, n), h: new Int16Array(roh, 2 * n, n), c: new Uint32Array(roh, 4 * n, n) };
      } catch (e) {
        return null;
      }
    });
  }

  // Eine Textur im Farbton des Bioms (Gras, Laub, Wasser).
  function getoent(nummer, farbe) {
    const { cell } = info();
    const [bogen, x, y] = quelle(nummer);
    if (farbe === 0xffffff) return [bogen, x, y];
    if (bogen === grau()) {   // Ersatzflaeche (Block unbekannt): nie dauerhaft merken
      const c = leinwand(cell), g = c.getContext("2d");
      g.drawImage(bogen, x, y, cell, cell, 0, 0, cell, cell);
      g.globalCompositeOperation = "multiply";
      g.fillStyle = "#" + farbe.toString(16).padStart(6, "0");
      g.fillRect(0, 0, cell, cell);
      return [c, 0, 0];
    }
    const flaeche = merken(toene, nummer * 0x1000000 + farbe, grenzen.toene, () => {
      const c = leinwand(cell);
      const g = c.getContext("2d");
      g.drawImage(bogen, x, y, cell, cell, 0, 0, cell, cell);
      g.globalCompositeOperation = "multiply";
      g.fillStyle = "#" + farbe.toString(16).padStart(6, "0");
      g.fillRect(0, 0, cell, cell);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(bogen, x, y, cell, cell, 0, 0, cell, cell);
      return c;
    });
    return [flaeche, 0, 0];
  }

  // Mittlere Farbe einer Textur (nicht vorvervielfacht, Deckung getrennt), fuer Bloecke mit nur ein, zwei Bildpunkten: dann zaehlt nur der Durchschnitt.
  const mittelwerte = new Map();
  function mittel(nummer) {
    let m = mittelwerte.get(nummer);
    if (m) return m;
    const [bogen, x, y] = quelle(nummer), zelle = info().cell;
    let von = bogen, vx = x, vy = y, c = null;
    for (let n = zelle; n > 4; n /= 2) {
      c = leinwand(n / 2);
      c.getContext("2d").drawImage(von, vx, vy, n, n, 0, 0, n / 2, n / 2);
      von = c;
      vx = vy = 0;
    }
    const p = (c || bogen).getContext ? c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, 4, 4).data : null;
    let r = 0, gr = 0, b = 0, a = 0;
    if (p) for (let i = 0; i < 64; i += 4) { r += p[i] * p[i + 3]; gr += p[i + 1] * p[i + 3]; b += p[i + 2] * p[i + 3]; a += p[i + 3]; }
    m = a ? [r / a / 255, gr / a / 255, b / a / 255, a / 16 / 255] : [0.5, 0.5, 0.5, 1];
    if (bogen !== grau()) mittelwerte.set(nummer, m);
    return m;
  }

  // Herausgezoomt hat ein Block nur noch wenige Bildpunkte. Von einer grossen Textur wuerde der Browser dafuer einzelne Pixel
  // herauspicken, bei jedem Block dieselben: ein Raster ueber der ganzen Karte. Deshalb wird sie vorher in Halbierungen gemittelt.
  // Die Atlas-Bilder stehen exakt auf dem 32er-Raster: Beim Halbieren des ganzen Atlas mischt keine Stufe Nachbartexturen,
  // aber die vielen gleichen Halbierungen muessen nicht einzeln je Blockart wiederholt werden.
  const kleineAtlanten = new WeakMap(), texturMessung = { atlas: 0, roh: 0, toene: 0, pixel: 0 };
  function kleinerAtlas(bogen, k, zelle) {
    let stufen = kleineAtlanten.get(bogen);
    if (!stufen) kleineAtlanten.set(bogen, (stufen = new Map()));
    if (stufen.has(k)) return stufen.get(k);
    const t0 = performance.now();
    let von = bogen, c = null;
    for (let n = zelle; n > k; n /= 2) {
      c = flaeche(von.width / 2, von.height / 2);
      c.getContext("2d").drawImage(von, 0, 0, c.width, c.height);
      von = c;
    }
    const bild = c || bogen, daten = c ? c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data : null;
    const eintrag = { bild, daten };
    stufen.set(k, eintrag);
    texturMessung.atlas += performance.now() - t0;
    return eintrag;
  }
  function passend(nummer, farbe, kante) {
    const zelle = info().cell;
    let k = zelle;
    while (k / 2 >= kante) k /= 2;
    if (k === zelle) {
      const [quelle, qx, qy] = getoent(nummer, farbe);
      return [quelle, qx, qy, zelle];
    }
    const klein = merken(toene, `${k}/${nummer}/${farbe}`, grenzen.toene, () => {
      // Erst verkleinern, dann toenen: Der Farbton ist je Flaeche gleich, darum kommt dieselbe gemittelte
      // Textur heraus. Die teuren Halbierungen koennen so alle Biom-Farben desselben Blocks teilen.
      const rohSchluessel = `roh/${k}/${nummer}`, rohDa = toene.has(rohSchluessel), tr = performance.now();
      const roh = merken(toene, rohSchluessel, grenzen.toene, () => {
        const [bogen, qx, qy] = quelle(nummer), mass = zelle / k, klein = kleinerAtlas(bogen, k, zelle);
        const c = leinwand(k);
        c.getContext("2d").drawImage(klein.bild, qx / mass, qy / mass, k, k, 0, 0, k, k);
        return c;
      });
      if (!rohDa) texturMessung.roh += performance.now() - tr;
      if (farbe === 0xffffff) return roh;
      const tt = performance.now();
      const c = leinwand(k), g = c.getContext("2d");
      g.drawImage(roh, 0, 0);
      g.globalCompositeOperation = "multiply";
      g.fillStyle = "#" + farbe.toString(16).padStart(6, "0");
      g.fillRect(0, 0, k, k);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(roh, 0, 0);
      g.globalCompositeOperation = "source-over";
      texturMessung.toene += performance.now() - tt;
      return c;
    });
    return [klein, 0, 0, k];
  }

  const pixeltexturen = new Map();
  let letztePixelTexturSchluessel = -1, letztePixelTextur = null;
  function pixeltexturenLeeren() {
    pixeltexturen.clear();
    letztePixelTexturSchluessel = -1;
    letztePixelTextur = null;
  }
  function pixelTextur(nummer, farbe, kante) {
    const schluessel = (nummer * 0x1000000 + farbe) * 64 + (kante < 64 ? kante : 63);
    if (schluessel === letztePixelTexturSchluessel) return letztePixelTextur;
    let eintrag = pixeltexturen.get(schluessel);
    if (eintrag) {
      letztePixelTexturSchluessel = schluessel;
      letztePixelTextur = eintrag;
      return eintrag;
    }
    eintrag = (() => {
      const zelle = info().cell, [bogen, qx, qy] = quelle(nummer), mass = zelle / kante;
      const stufe = kleinerAtlas(bogen, kante, zelle), breite = stufe.bild.width;
      const sx = qx / mass, sy = qy / mass, daten = new Uint8ClampedArray(kante * kante * 4);
      for (let y = 0; y < kante; y++) {
        const von = ((sy + y) * breite + sx) * 4;
        daten.set(stufe.daten.subarray(von, von + kante * 4), y * kante * 4);
      }
      if (farbe !== 0xffffff) {
        const r = (farbe >> 16) & 255, gr = (farbe >> 8) & 255, b = farbe & 255;
        for (let i = 0; i < daten.length; i += 4) {
          const a = daten[i + 3] / 255;
          daten[i] = (1 - a) * r + a * daten[i] * r / 255;
          daten[i + 1] = (1 - a) * gr + a * daten[i + 1] * gr / 255;
          daten[i + 2] = (1 - a) * b + a * daten[i + 2] * b / 255;
        }
      }
      let opak = true;
      for (let i = 3; i < daten.length; i += 4) if (daten[i] !== 255) { opak = false; break; }
      return { daten, opak, u32: new Uint32Array(daten.buffer, daten.byteOffset, daten.length / 4) };
    })();
    pixeltexturen.set(schluessel, eintrag);
    if (pixeltexturen.size > grenzen.pixel) pixeltexturen.delete(pixeltexturen.keys().next().value);
    letztePixelTexturSchluessel = schluessel;
    letztePixelTextur = eintrag;
    return eintrag;
  }

  function farbeLegen(ziel, breite, px, py, kante, r, gr, b, alpha) {
    for (let y = 0; y < kante; y++) {
      let q = ((py + y) * breite + px) * 4;
      for (let x = 0; x < kante; x++, q += 4) {
        const sa = alpha, da = ziel[q + 3] / 255, aus = sa + da * (1 - sa);
        if (!aus) continue;
        const sf = sa / aus, df = da * (1 - sa) / aus;
        ziel[q] = r * sf + ziel[q] * df;
        ziel[q + 1] = gr * sf + ziel[q + 1] * df;
        ziel[q + 2] = b * sf + ziel[q + 2] * df;
        ziel[q + 3] = aus * 255;
      }
    }
  }
  function bildLegen(ziel, ziel32, breite, px, py, kante, quelle, alpha) {
    if (alpha === 1 && quelle.opak) {
      for (let y = 0; y < kante; y++) {
        let z = (py + y) * breite + px, q = y * kante;
        for (let x = 0; x < kante; x++) ziel32[z++] = quelle.u32[q++];
      }
      return;
    }
    const daten = quelle.daten;
    for (let y = 0; y < kante; y++) {
      let z = ((py + y) * breite + px) * 4, q = y * kante * 4;
      for (let x = 0; x < kante; x++, z += 4, q += 4) {
        if (alpha === 1) {
          const deckend = daten[q + 3];
          if (deckend === 255) { ziel32[z / 4] = quelle.u32[q / 4]; continue; }
          if (!deckend) continue;
        }
        const sa = (daten[q + 3] / 255) * alpha;
        if (!sa) continue;
        const da = ziel[z + 3] / 255;
        if (da === 1) {
          const sf = sa, df = 1 - sa;
          ziel[z] = daten[q] * sf + ziel[z] * df;
          ziel[z + 1] = daten[q + 1] * sf + ziel[z + 1] * df;
          ziel[z + 2] = daten[q + 2] * sf + ziel[z + 2] * df;
          ziel[z + 3] = 255;
          continue;
        }
        const aus = sa + da * (1 - sa);
        if (!aus) continue;
        const sf = sa / aus, df = da * (1 - sa) / aus;
        ziel[z] = daten[q] * sf + ziel[z] * df;
        ziel[z + 1] = daten[q + 1] * sf + ziel[z + 1] * df;
        ziel[z + 2] = daten[q + 2] * sf + ziel[z + 2] * df;
        ziel[z + 3] = aus * 255;
      }
    }
  }
  function rgbZerlegen(text) {
    const t = /rgb\((\d+),(\d+),(\d+)\)/.exec(text);
    return t ? [Number(t[1]), Number(t[2]), Number(t[3])] : [0, 0, 0];
  }

  // Lochform und Farbverteilung der unbearbeiteten Textur haengen nicht von der Biomfarbe ab. Darum wird die
  // Textur nur einmal je Block gelesen; die vielen Biomtoene werden danach rechnerisch darauf gelegt. Die Tabelle
  // rundet wie die Canvas-multiplikation (auf ganze Farbwerte), sodass dieselbe Schattenfarbe entsteht, ohne fuer
  // jede Biomfarbe erneut ein Bild auszulesen.
  const lochdaten = new Map();
  let malTabelle = null;
  function malenTabelle() {
    if (!malTabelle) {
      malTabelle = new Uint8Array(256 * 256);
      for (let t = 0; t < 256; t++) for (let v = 0; v < 256; v++) malTabelle[t * 256 + v] = Math.round((v * t) / 255);
    }
    return malTabelle;
  }
  function lochgrundlage(nummer) {
    let merk = lochdaten.get(nummer);
    if (merk) return merk;
    const zelle = info().cell, [bildquelle, qx, qy] = quelle(nummer);
    const g = leinwand(zelle).getContext("2d", { willReadFrequently: true });
    g.drawImage(bildquelle, qx, qy, zelle, zelle, 0, 0, zelle, zelle);
    const p = g.getImageData(0, 0, zelle, zelle).data;
    const r = new Uint16Array(256), gr = new Uint16Array(256), b = new Uint16Array(256);
    let deckt = 0, loecher = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] < 128) { loecher++; continue; }
      r[p[i]]++; gr[p[i + 1]]++; b[p[i + 2]]++; deckt++;
    }
    const alle = p.length / 4;
    // Nur bei echten Loechern bleiben die Farbverteilungen liegen; bei massiven Texturen genuegt der kleine Befund.
    merk = deckt && loecher >= alle / 50 ? { r, gr, b, deckt, loecher, alle } : { deckt, loecher, alle };
    if (bildquelle !== grau()) lochdaten.set(nummer, merk);
    return merk;
  }
  function hatLoecher(nummer) {
    const d = lochgrundlage(nummer);
    return !!(d.deckt && d.loecher >= d.alle / 50);
  }

  // Laub ist in den Daten der unterste Block einer Spalte. In seinen Loechern schiene sonst durch, was unter der Blockkarte liegt
  // (das alte Kartenbild), und das sieht aus, als laege etwas Helles unter dem Baum. Darum kommt zuerst sein eigener Schatten darunter.
  function lochfarbe(nummer, farbe) {
    return merken(toene, `loch/${nummer}/${farbe}`, grenzen.toene, () => {
      const d = lochgrundlage(nummer);
      if (!d.r || !d.deckt || d.loecher < d.alle / 50) return { grund: null };
      const mal = malenTabelle(), tr = (farbe >> 16) & 255, tg = (farbe >> 8) & 255, tb = farbe & 255;
      const summe = (h, t) => {
        let aus = 0, reihe = t * 256;
        for (let v = 0; v < 256; v++) if (h[v]) aus += h[v] * mal[reihe + v];
        return aus;
      };
      const werte = [summe(d.r, tr), summe(d.gr, tg), summe(d.b, tb)];
      return { grund: `rgb(${werte.map((v) => Math.round((v / d.deckt) * 0.55)).join(",")})` };
    }).grund;
  }

  // Laub ohne Tönung (Farbe weiss) hat eine graue Textur und wirkte weiss: dann die uebliche Laubfarbe nehmen. Gilt nur fuer Bloecke mit
  // Laub-Kennzeichen (4) und fast grauer Textur; farbige Texturen (Kirschlaub, Herbstlaub) bleiben, wie sie sind.
  function laubfarbe(nummer, farbe) {
    if (farbe !== 0xffffff || !(flagge(nummer) & 4)) return farbe;
    let istGrau = laubgrau.get(nummer);
    if (istGrau === undefined) {
      const m = mittel(nummer);
      istGrau = Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2]) < 0.08;
      if (quelle(nummer)[0] !== grau()) laubgrau.set(nummer, istGrau);
    }
    return istGrau ? LAUBFARBE : farbe;
  }

  // Biomfarben gehen weich ineinander ueber, wie im Spiel und in der Karten-Mod (core/Tints.java): der Mittelwert der Nachbarn mit
  // demselben Block, MISCHEN Bloecke weit. Gemischt wird erst beim Zeichnen, in den Daten steht die Farbe des Bioms.
  // teil(x, z): die Datendatei unter einem Block. Ein paar Toene genauer als noetig waeren nur mehr Texturen im Speicher: Vierer-Schritte.
  const MISCHEN = 3, RINGS = [[-3, -3], [0, -3], [3, -3], [-3, 0], [3, 0], [-3, 3], [0, 3], [3, 3]];
  function gemischt(teil, x, z, e, nummer, farbe) {
    if (farbe === 0xffffff) return farbe;
    const E = e * KANTE * KANTE;
    let anders = false;
    for (const [dx, dz] of RINGS) {
      const t = teil(x + dx, z + dz), i = E + ((z + dz) & 255) * KANTE + ((x + dx) & 255);
      if (t && t.id[i] === nummer && t.c[i] !== farbe) { anders = true; break; }
    }
    if (!anders) return farbe;
    let r = 0, g = 0, b = 0, n = 0;
    for (let dz = -MISCHEN; dz <= MISCHEN; dz++) {
      for (let dx = -MISCHEN; dx <= MISCHEN; dx++) {
        const t = teil(x + dx, z + dz), i = E + ((z + dz) & 255) * KANTE + ((x + dx) & 255);
        if (!t || t.id[i] !== nummer) continue;
        const c = t.c[i];
        if (c === 0xffffff) continue;      // dort fehlt der Biomton
        r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255; n++;
      }
    }
    if (!n) return farbe;
    const stufe = (v) => Math.min(255, Math.round(v / n / 4) * 4);
    return (stufe(r) << 16) | (stufe(g) << 8) | stufe(b);
  }

  // Besteht der Block samt seinen acht Nachbarn aus denselben Schichten in derselben Hoehe? Dann ergaebe das wiederholte Muster
  // herausgezoomt (bis FLACH_BIS Bildpunkte je Block) nur ein Raster: Die Flaeche bekommt ihren Durchschnitt, wie in der Mod.
  const FLACH_BIS = 8;
  // Der Durchschnitt genau der Bildpunkte, die sonst dort stuenden (halb durchsichtiges Wasser toent anders als mittel() allein).
  function flachton(nummer, farbe) {
    const p = pixelTextur(nummer, farbe, 4).daten;
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < p.length; i += 4) { const d = p[i + 3]; r += p[i] * d; g += p[i + 1] * d; b += p[i + 2] * d; a += d; }
    return a ? [r / a, g / a, b / a, a / (p.length / 4) / 255] : [0, 0, 0, 0];
  }
  function gleichfoermig(teil, x, z) {
    const m = teil(x, z), i = (z & 255) * KANTE + (x & 255), E = KANTE * KANTE, innen = (x & 255) > 0 && (x & 255) < 255 && (z & 255) > 0 && (z & 255) < 255;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const t = innen ? m : teil(x + dx, z + dz);
        if (!t) return false;
        const j = innen ? i + dz * KANTE + dx : ((z + dz) & 255) * KANTE + ((x + dx) & 255);
        for (let e = 0; e < 3 * E; e += E) if (t.id[e + j] !== m.id[e + i] || (m.id[e + i] && t.h[e + j] !== m.h[e + i])) return false;
      }
    }
    return true;
  }

  async function atlasHolen() {
    if (!atlas) atlas = bild(`${basis()}/atlas.png?v=${info().atlas}`);
    if (!atlas.then) return atlas;
    const laeuft = atlas, da = await laeuft;
    if (atlas === laeuft) atlas = da;
    return da;
  }

  // Die Datendateien unter einer Flaeche holen. luecke(): Ist eine, die es geben muesste, nicht gekommen?
  function dateienHolen(dim, bx0, bz0, anzahl, stand) {
    const x1 = Math.floor(bx0), z1 = Math.floor(bz0), x2 = Math.ceil(bx0 + anzahl), z2 = Math.ceil(bz0 + anzahl);
    const da = new Map(), laden = [];
    let fehlt = false;
    for (let tz = (z1 - RAND) >> 8; tz <= (z2 + RING) >> 8; tz++) {   // nach Osten und Sueden braucht nur das Licht ein paar Bloecke
      for (let tx = (x1 - RAND) >> 8; tx <= (x2 + RING) >> 8; tx++) {
        const name = `${tx}_${tz}`;
        const erwartet = !stand && echteDims(dim).some((d) => verzeichnis(d).t[name] || (gk.dims[d] && gk.dims[d][name]) || geschuetztStand(d, name));
        laden.push(datei(dim, tx, tz, stand).then((t) => {
          if (t) da.set(name, t);
          if (erwartet && (!t || t.fehlt)) fehlt = true;
        }));
      }
    }
    return { da, laden, luecke: () => fehlt };
  }

  // ---------- Beleuchtung wie in der Mod (core/Light.java; Rechenvorschrift in Home: docs/insel-minecraft-karte.md) ----------
  // Allein aus den Hoehen der Saeulen, Sonne Westnordwest. h: Feld der Breite w mit H_NULL fuer Unbekanntes; der Rand um die
  // gezeichneten Bloecke muss reichen (rand()). at(q, wasser, weich) stellt auf eine Saeule, licht(u, v, kante) und
  // schatten(u, v) liefern die Werte fuer einen Punkt darin.
  const H_NULL = -32767, RING = 6;
  const klemme = (v, a, b) => (v < a ? a : v > b ? b : v);
  const reichweite = (laenge) => klemme(Math.round((20 * laenge) / 100), 3, 48);
  const rand = (laenge) => Math.max(RING, reichweite(laenge)) + 1;

  function beleuchtung(h, w, staerke, laenge) {
    const weit = reichweite(laenge), steigung = 70 / Math.max(10, laenge), dunkel = (0.65 * klemme(staerke, 0, 100)) / 100;
    let hoechste = H_NULL;
    for (let i = 0; i < h.length; i++) if (h[i] > hoechste) hoechste = h[i];
    const um = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
    const schritte = [0, 1, 2].map((lx) => [0, 1, 2].map((lz) => {
      const aus = new Int32Array(weit + 1);
      for (let s = 1; s <= weit; s++) aus[s] = Math.floor(0.25 * (lz + 1) - 0.6 * s) * w + Math.floor(0.25 * (lx + 1) - 0.8 * s);
      return aus;
    }));
    let h0 = 0, west = 0, ost = 0, nord = 0, sued = 0, basis = 1, wasser = false, s00 = 0, s10 = 0, s01 = 0, s11 = 0;
    const bekannt = (i) => (h[i] === H_NULL ? h0 : h[i]);
    function wurf(q, lx, lz) {
      const weg = schritte[lx][lz];
      let staerkste = 0;
      for (let s = 1; s <= weit; s++) {
        const rest = 1 - (0.45 * s) / weit, boden = h0 + s * steigung;
        if (staerkste >= rest || boden - 0.25 >= hoechste) break;
        const n = h[q + weg[s]];
        if (n === H_NULL) continue;
        const drueber = n - boden;
        if (drueber > 0) staerkste = Math.max(staerkste, Math.min(1, drueber + 0.25) * rest);
      }
      return staerkste;
    }
    const stufe = (n) => Math.min(3, n - h0) / 3;
    const q2 = (v) => (v <= 0 ? 0 : v * v);
    return {
      at(q, nass, weich) {
        h0 = h[q];
        wasser = nass;
        west = bekannt(q - 1); ost = bekannt(q + 1); nord = bekannt(q - w); sued = bekannt(q + w);
        basis = 1;
        if (!wasser) {
          basis += klemme((h0 - west + h0 - nord) * 0.045, -0.2, 0.2);
          let summe = 0, eng = 0;
          for (let k = 0; k < 8; k++) {
            summe += bekannt(q + um[k] * RING);
            const nah = bekannt(q + um[k]);
            if (nah > h0) eng += Math.min(4, nah - h0);
          }
          basis += klemme((h0 - summe / 8) * 0.035, -0.28, 0.12);
          basis *= 1 - (0.35 * eng) / 32;
        }
        if (dunkel <= 0) s00 = s10 = s01 = s11 = 0;
        else if (weich) { s00 = wurf(q, 0, 0); s10 = wurf(q, 2, 0); s01 = wurf(q, 0, 2); s11 = wurf(q, 2, 2); }
        else s00 = s10 = s01 = s11 = wurf(q, 1, 1);
      },
      // kante: Breite der Kantenstriche in Bloecken, 0 bei einem Bildpunkt je Block.
      licht(u, v, kante) {
        if (wasser || kante <= 0) return basis;
        let f = basis;
        if (west > h0) f *= 1 - 0.3 * stufe(west) * q2(1 - u / 0.6);
        if (nord > h0) f *= 1 - 0.3 * stufe(nord) * q2(1 - v / 0.6);
        if (ost > h0) f *= 1 - 0.18 * stufe(ost) * q2(1 - (1 - u) / 0.45);
        if (sued > h0) f *= 1 - 0.18 * stufe(sued) * q2(1 - (1 - v) / 0.45);
        if ((h0 > west && u < kante) || (h0 > nord && v < kante)) f *= 1.14;
        if ((h0 > ost && u > 1 - kante) || (h0 > sued && v > 1 - kante)) f *= 0.82;
        return f;
      },
      schatten(u, v) {
        const a = klemme((u - 0.25) * 2, 0, 1), b = klemme((v - 0.25) * 2, 0, 1);
        const oben = s00 + (s10 - s00) * a, unten = s01 + (s11 - s01) * a;
        return (oben + (unten - oben) * b) * dunkel * (wasser ? 0.6 : 1);
      }
    };
  }

  // Die Lichtschicht fuer den Weg ueber die Leinwand: ein Bild zum Abdunkeln (multiply) und eines zum Aufhellen (color-dodge),
  // beide mit k Bildpunkten je Block. Nicht gezeichnete Bloecke bleiben durchsichtig.
  let lichtFlaeche = null;
  function lichtLegen(g, daten, breite, hoehe, modus, x, y, zb, zh) {
    if (!lichtFlaeche) lichtFlaeche = leinwand(1);
    lichtFlaeche.width = breite;
    lichtFlaeche.height = hoehe;
    lichtFlaeche.getContext("2d").putImageData(new ImageData(daten, breite, hoehe), 0, 0);
    g.globalCompositeOperation = modus;
    g.drawImage(lichtFlaeche, x, y, zb, zh);
    g.globalCompositeOperation = "source-over";
  }

  // Zurueck: false, wenn das Bild nicht mehr gebraucht wird; "luecke", wenn etwas nicht zu laden war.
  async function ausBloecken(g, dim, bx0, bz0, anzahl, s, stand, pause = async () => true, mess = null) {
    const d = info(), datenT = Date.now();
    if (!(await atlasHolen())) return "luecke";
    // Ohne Blockliste wuerden alle Bloecke ab 20000 grau gezeichnet und (getoent) dauerhaft grau gemerkt: lieber wiederholen, dann Fehler.
    for (let versuch = 0; !(await bloeckeHolen()); versuch++) {
      if (versuch >= 3) throw new Error("Blockliste nicht zu laden");
      await new Promise((r) => setTimeout(r, 400 * (versuch + 1)));
    }
    // Kennt die Liste einen Block nicht (Atlas wurde erweitert, waehrend die Seite offen war): neu holen und alles Graue verwerfen.
    if (bloeckeLuecke && Date.now() - bloeckeStand > 60000) {
      bloeckeLuecke = false;
      bloecke = null;
      toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear();
      zellbilder.clear();
      await bloeckeHolen();
    }
    const x1 = Math.floor(bx0), z1 = Math.floor(bz0), x2 = Math.ceil(bx0 + anzahl), z2 = Math.ceil(bz0 + anzahl);
    const flz = new Uint8Array(65536).fill(255);
    const fl = (n) => { const f = flz[n]; return f !== 255 ? f : (flz[n] = flagge(n)); };
    const { da, laden, luecke } = dateienHolen(dim, bx0, bz0, anzahl, stand);
    if (!stand && ueber.laden.length) laden.push(...ueber.laden);
    if (!(await pause())) return false;
    const alles = Promise.all(laden);
    for (;;) {
      const fertig = await Promise.race([alles.then(() => true), new Promise((r) => setTimeout(() => r(false), 25))]);
      if (fertig) break;
      if (!(await pause())) return false;
    }
    if (mess) mess.daten = (mess.daten || 0) + Date.now() - datenT;
    if (!da.size) return luecke() ? "luecke" : true;

    let letzte = null, letzterX = NaN, letzterZ = NaN;
    const teil = (x, z) => {
      const tx = x >> 8, tz = z >> 8;
      if (tx !== letzterX || tz !== letzterZ) { letzterX = tx; letzterZ = tz; letzte = da.get(`${tx}_${tz}`); }
      return letzte;
    };
    const stelle = (x, z) => (z & 255) * KANTE + (x & 255);
    const EBENE = KANTE * KANTE;
    // Unter einem Bildpunkt je Block bekaeme nur jeder zweite, vierte ... Block ueberhaupt einen: die anderen gar nicht erst rechnen.
    const schritt = s < 1 ? Math.max(1, Math.floor(1 / s)) : 1;
    // Oberflaeche je Saeule: Wasser oben, sonst der unterste Block. Vergroebert (schritt > 1) zaehlen die Hoehen geteilt durch
    // die Wurzel des Schritts, dann stimmt dieselbe Rechnung in Bildpunkten.
    const wurzel = Math.sqrt(schritt), umlauf = rand(d.shadowLength);
    const nx = Math.ceil((x2 - x1) / schritt), nz = Math.ceil((z2 - z1) / schritt);
    const hw = nx + 2 * umlauf, hh = nz + 2 * umlauf;
    const hoehen = new Float32Array(hw * hh);
    for (let j = 0; j < hh; j++) {
      const z = z1 + (j - umlauf) * schritt;
      for (let i = 0; i < hw; i++) {
        const x = x1 + (i - umlauf) * schritt, t = teil(x, z);
        let h = null;
        if (t) {
          const q = stelle(x, z);
          if (t.id[q] && fl(t.id[q]) & WASSER) h = t.h[q];
          else for (let e = 2; e >= 0; e--) if (t.id[e * EBENE + q]) { h = t.h[e * EBENE + q]; break; }
        }
        hoehen[j * hw + i] = h === null ? H_NULL : h / wurzel;
      }
    }
    const platz = (x, z) => ((z - z1) / schritt + umlauf) * hw + (x - x1) / schritt + umlauf;
    const licht = beleuchtung(hoehen, hw, d.shadow, d.shadowLength);
    // Bildpunkte der Beleuchtung je Block (bei einem entfallen Kanten und weiche Raender).
    const fein = s < 1.5 ? 1 : Math.min(16, Math.round(s)), kante = fein > 1 ? Math.max(1 / fein, 0.09) : 0;
    const anteile = [0, 0, 0];
    const punktLicht = (a, b) => {
      const u = (a + 0.5) / fein, v = (b + 0.5) / fein, f = licht.licht(u, v, kante), sch = licht.schatten(u, v), mehr = Math.max(0, f - 1);
      anteile[0] = (f + mehr * 0.15) * (1 - sch * 1.12);
      anteile[1] = f * (1 - sch);
      anteile[2] = (f - mehr * 0.25) * (1 - sch * 0.72);
    };
    g.imageSmoothingEnabled = s < d.cell;
    // Unter einem Bildpunkt je Block bekaeme nur jeder zweite, vierte ... Block ueberhaupt einen: die anderen gar nicht erst rechnen.
    const lochen = new Map(), passende = new Map(), fuellen = new Map();
    const direkt = schritt === 1 && Number.isInteger(s) && Number.isInteger(bx0) && Number.isInteger(bz0) &&
      s >= 4 && s <= 8 && (s & (s - 1)) === 0;
    const zielbild = direkt ? g.createImageData(g.canvas.width, g.canvas.height) : null;
    const ziel = zielbild ? zielbild.data : null, zielbreite = g.canvas.width;
    const ziel32 = zielbild ? new Uint32Array(zielbild.data.buffer, zielbild.data.byteOffset, zielbild.data.length / 4) : null;
    const lb = nx * fein, lh = nz * fein;
    const ab = ziel ? null : new Uint8ClampedArray(lb * lh * 4);   // abdunkeln
    let auf = null;                                                // aufhellen, erst wenn etwas heller wird

    let naechstePause = 0;
    for (let z = z1; z < z2; z += schritt) {
      if (pause && performance.now() >= naechstePause) {
        if (!(await pause())) return false;
        naechstePause = performance.now() + 25;
      }
      const py = Math.floor((z - bz0) * s), hoch = Math.floor((z + schritt - bz0) * s) - py;
      for (let x = x1; x < x2; x += schritt) {
        const t = teil(x, z);
        if (!t) continue;
        const i = stelle(x, z);
        // Der Nether der Karte ist immer die Decke (oberste Schicht von oben). Alte Staende aus einer Ebene darunter (Boden ab Y) liegen tief: weglassen.
        const q = platz(x, z);
        if (istNether(dim) && !stand) { const oben = hoehen[q]; if (oben !== H_NULL && oben * wurzel < NETHER_DECKE) continue; }
        const px = Math.floor((x - bx0) * s), breit = Math.floor((x + schritt - bx0) * s) - px;
        const kmax = Math.max(breit, hoch), nah = s > 2;   // bis 2 Bildpunkte sehen die fertigen Uebersichtsbilder daneben genauso aus
        const flach = kmax <= 2 || (nah && kmax <= FLACH_BIS && gleichfoermig(teil, x, z));
        let gezeichnet = false;
        for (let e = 2; e >= 0; e--) {
          const nummer = t.id[e * EBENE + i];
          if (!nummer) continue;
          if (fl(nummer) & WASSER) {
            let tiefe = 6;
            for (let u = e + 1; u < 3; u++) {
              if (t.id[u * EBENE + i]) { tiefe = Math.max(1, t.h[e * EBENE + i] - t.h[u * EBENE + i]); break; }
            }
            if (gezeichnet) {
              const schatten = 1 - Math.max(0.4, Math.pow(0.94, tiefe));
              if (ziel) farbeLegen(ziel, zielbreite, px, py, breit, 0, 0, 0, schatten);
              else {
                g.fillStyle = `rgba(0,0,0,${schatten})`;
                g.fillRect(px, py, breit, hoch);
              }
            }
            g.globalAlpha = 0.55 + (0.37 * Math.min(tiefe, 16)) / 16;
          }
          const roh = laubfarbe(nummer, t.c[e * EBENE + i]), farbe = nah ? gemischt(teil, x, z, e, nummer, roh) : roh;
          if (e === 2 && !(fl(nummer) & WASSER) && hatLoecher(nummer)) {
            const lk = nummer * 0x1000000 + farbe;
            let grund = lochen.get(lk);
            if (grund === undefined) lochen.set(lk, (grund = lochfarbe(nummer, farbe)));
            if (grund) {
              if (ziel) {
                const [r, gr, b] = rgbZerlegen(grund);
                farbeLegen(ziel, zielbreite, px, py, breit, r, gr, b, 1);
              } else {
                g.fillStyle = grund;
                g.fillRect(px, py, breit, hoch);
              }
            }
          }
          if (flach) {   // ein, zwei Bildpunkte je Block oder eine grosse gleiche Flaeche: Durchschnittsfarbe statt Textur
            const fk = nummer * 0x1000000 + farbe;
            let st = fuellen.get(fk);
            if (st === undefined) {
              const m = nah ? null : mittel(nummer), tc = farbe;
              const teile = (nah ? flachton(nummer, farbe) : [m[0] * ((tc >> 16) & 255), m[1] * ((tc >> 8) & 255), m[2] * (tc & 255), m[3]]);
              st = { teile, text: `rgba(${teile.slice(0, 3).map(Math.round).join(",")},${teile[3].toFixed(3)})` };
              fuellen.set(fk, st);
            }
            if (ziel) farbeLegen(ziel, zielbreite, px, py, breit, st.teile[0], st.teile[1], st.teile[2], st.teile[3] * g.globalAlpha);
            else {
              g.fillStyle = st.text;
              g.fillRect(px, py, breit, hoch);
            }
            g.globalAlpha = 1;
            gezeichnet = true;
            continue;
          }
          if (ziel) bildLegen(ziel, ziel32, zielbreite, px, py, breit, pixelTextur(nummer, farbe, breit), g.globalAlpha);
          else {
            const pk = (nummer * 0x1000000 + farbe) * 64 + (kmax < 64 ? kmax : 63);
            let pa = passende.get(pk);
            if (pa === undefined) passende.set(pk, (pa = passend(nummer, farbe, kmax)));
            const [quelle, qx, qy, kante] = pa;
            g.drawImage(quelle, qx, qy, kante, kante, px, py, breit, hoch);
          }
          g.globalAlpha = 1;
          gezeichnet = true;
        }
        if (!gezeichnet || hoehen[q] === H_NULL) continue;
        licht.at(q, !!(t.id[i] && fl(t.id[i]) & WASSER), fein > 1);
        if (ziel) {
          // Ganzzahlig 4 oder 8 Bildpunkte je Block: fein ist genau die Kantenlaenge des Blocks im Bild.
          for (let b = 0; b < hoch; b++) {
            const zy = py + b;
            if (zy < 0 || zy >= g.canvas.height) continue;
            for (let a = 0; a < breit; a++) {
              const zx = px + a;
              if (zx < 0 || zx >= zielbreite) continue;
              punktLicht(a, b);
              const o = (zy * zielbreite + zx) * 4;
              ziel[o] *= anteile[0];   // das Feld klemmt selbst auf 0 bis 255
              ziel[o + 1] *= anteile[1];
              ziel[o + 2] *= anteile[2];
            }
          }
          continue;
        }
        const lx = ((x - x1) / schritt) * fein, lz = ((z - z1) / schritt) * fein;
        for (let b = 0; b < fein; b++) {
          for (let a = 0; a < fein; a++) {
            punktLicht(a, b);
            const [r, gr, bl] = anteile;
            // Unveraendert bleibt durchsichtig: sonst schimmerte die Schicht durch halb durchsichtiges Wasser ohne Grund.
            if (Math.abs(r - 1) < 0.004 && Math.abs(gr - 1) < 0.004 && Math.abs(bl - 1) < 0.004) continue;
            const o = ((lz + b) * lb + lx + a) * 4;
            ab[o] = r * 255; ab[o + 1] = gr * 255; ab[o + 2] = bl * 255; ab[o + 3] = 255;
            if (r > 1 || gr > 1 || bl > 1) {
              if (!auf) auf = new Uint8ClampedArray(lb * lh * 4);
              auf[o] = 255 * (1 - 1 / r); auf[o + 1] = 255 * (1 - 1 / gr); auf[o + 2] = 255 * (1 - 1 / bl); auf[o + 3] = 255;
            }
          }
        }
      }
    }
    if (ab) {
      // Nicht glaetten: jeder Bildpunkt der Schicht gehoert genau zu seinem Block.
      const glatt = g.imageSmoothingEnabled, x = (x1 - bx0) * s, y = (z1 - bz0) * s, zb = nx * schritt * s, zh = nz * schritt * s;
      g.imageSmoothingEnabled = false;
      lichtLegen(g, ab, lb, lh, "multiply", x, y, zb, zh);
      if (auf) lichtLegen(g, auf, lb, lh, "color-dodge", x, y, zb, zh);
      g.imageSmoothingEnabled = glatt;
    }
    if (zielbild) g.putImageData(zielbild, 0, 0);
    return luecke() ? "luecke" : true;
  }

  // Vorgerenderte Bilder mit dem Eingebauten (tools/vorrendern, Verzeichnis unter hd/vor/). Hat der Betreiber seither etwas
  // zurueckgenommen (e oder r), gelten sie nicht mehr.
  function vorFuer(dim) {
    const m = ARBEITER ? vorab : window.S26_VOR;
    // Eigene Karten (gemeinsam) haben nichts Vorgerendertes: das Verzeichnis gehoert zur Hauptwelt.
    if (istNether(dim) || !m || info().gemeinsam || (gk.e && (gk.e !== m.e || (gk.r || 0) !== m.r))) return null;
    const d = m.dims[dim];
    // weit: Die ganz weiten Bilder enthalten die Grundbilder ihres Laufs. Sie gelten nur, solange seither keine neue Grundkarte kam.
    return d ? { u: d.u, w: m.rv >= 2 && m.atlas === info().atlas && Date.parse(m.t) >= (info().v || 0) * 1000 ? d.w : null } : null;
  }

  // Die Uebersichtsbilder unter einer Flaeche holen: je Platz das Versprechen auf die Bilder uebereinander.
  function uebersichtHolen(dim, bx0, bz0, anzahl, s, stand) {
    const da = verzeichnis(dim, stand).u || {}, plaetze = [], vor = stand ? null : vorFuer(dim);
    // Ganz weit: ein Bild je 2048 statt je 512 Bloecke (schon mit Grundbild und Eingebautem).
    const weit = !!(vor && vor.w && s <= 0.25);
    const kante = weit ? 2048 : 512;
    // Herausgezoomt braucht ein Bild weniger Punkte als seine 1024: gleich so klein dekodieren (naechste Zweierpotenz darueber).
    const punkte = weit ? 0 : 2 ** Math.ceil(Math.log2(Math.max(64, kante * s)));
    for (let uz = Math.floor(bz0 / kante); uz * kante < bz0 + anzahl; uz++) {
      for (let ux = Math.floor(bx0 / kante); ux * kante < bx0 + anzahl; ux++) {
        const name = `${ux}_${uz}`, v = da[name], neu = vor && !weit && vor.u[name];
        // Reihenfolge: erst das Grundbild, dann (durchsichtig) das Vorgerenderte mit dem Eingebauten darueber.
        // Das Grundbild gehoert immer darunter: Auch ein Vorrenderer ohne rv 2 zeichnet mit dem Code dieser Seite, also durchsichtig.
        const adressen = [];
        if (weit) { if (vor.w[name]) adressen.push(`../vor/${dim}/w/${name}-${vor.w[name]}.webp`); }
        else {
          if (v) adressen.push(stand ? `alt/${v}.webp` : `${dim}/u/${name}.webp?v=${v}`);
          if (neu && neu.f) adressen.push(`../vor/${dim}/u/${name}-${neu.f}.webp`);
        }
        if (!adressen.length) continue;
        plaetze.push({ ux, uz, kante, bilder: Promise.all(adressen.map((adresse) => uebersichtsbild(adresse, punkte < 1024 ? punkte : 0))) });
      }
    }
    return plaetze;
  }

  async function ausUebersicht(g, dim, bx0, bz0, anzahl, s, stand, mess = null, pause = async () => true) {
    const datenT = Date.now();
    let luecke = false;
    const laden = uebersichtHolen(dim, bx0, bz0, anzahl, s, stand).map(({ ux, uz, kante, bilder: warten }) => warten.then((bs) => {
      const x = Math.floor((ux * kante - bx0) * s), y = Math.floor((uz * kante - bz0) * s);
      const breit = Math.ceil((ux * kante + kante - bx0) * s) - x, hoch = Math.ceil((uz * kante + kante - bz0) * s) - y;
      for (const b of bs) if (b) g.drawImage(b, x, y, breit, hoch); else luecke = true;
    }));
    if (!(await pause())) return false;
    const alles = Promise.all(laden);
    for (;;) {
      const fertig = await Promise.race([alles.then(() => true), new Promise((r) => setTimeout(() => r(false), 25))]);
      if (fertig) break;
      if (!(await pause())) return false;
    }
    if (mess) mess.daten = (mess.daten || 0) + Date.now() - datenT;
    return luecke ? "luecke" : true;
  }

  // Eine Kachel zeichnen. Bis 2 Bildschirmpunkte je Block sind die fertigen Uebersichtsbilder (2 Pixel je Block) scharf.
  // Die fertigen Bilder des Nethers enthalten noch alte Staende aus einer Ebene unter der Decke. Er wird darum auch herausgezoomt aus den
  // Blockdaten gezeichnet (wenige Kacheln), wo diese Staende wegfallen.
  const mitUebersicht = (a) => a.fern && (a.dim !== "nether" || !!a.stand) && Object.keys(verzeichnis(a.dim, a.stand).u || {}).length > 0;

  async function malen(g, a) {
    if (!a.nurNeues) await (mitUebersicht(a) ? ausUebersicht : ausBloecken)(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand);
    if (mitUebersicht(a) && !a.stand) await geaendertes(g, a);
  }

  // Ein selbst gezeichnetes Stueck ferner Kacheln. null, wenn etwas fehlte: dann bleibt das Bild darunter stehen.
  async function zellbild(a, schluessel, x0, z0, anzahl, punkte) {
    const c = await merken(zellbilder, schluessel, grenzen.zellbilder, async () => {
      const c = leinwand(anzahl * punkte);
      c.luecke = (await ausBloecken(c.getContext("2d"), a.dim, x0, z0, anzahl, punkte, null)) === "luecke";
      return c;
    }, ARBEITER ? (alt) => alt.then((b) => abgelegt.push(b), () => {}) : null);
    if (!c.luecke) return c;
    zellbilder.delete(schluessel);
    a.luecke = true;
    return null;
  }

  // Herausgezoomt: Wo sich seit dem letzten Uebersichtsbild etwas getan hat, zeichnet der Browser den Chunk selbst darueber.
  // pause() laesst dringende Auftraege vor und sagt false, wenn dieses Bild nicht mehr gebraucht wird.
  async function geaendertes(g, a, pause = async () => true) {
    const alle = new Map(ueber.zellen[a.dim] || []);
    // Ganz weit draussen waeren es zu viele Chunks: dann hat jede eingebaute Kachel (256 x 256 Bloecke) ein eigenes, einmal gezeichnetes Bild.
    const weit = a.anzahl > KANTE;
    // Eingebautes steckt nicht in den Uebersichtsbildern: auch diese Chunks selbst zeichnen.
    // Was schon im vorgerenderten Bild steckt, muss der Browser nicht noch einmal zeichnen.
    const vor = vorFuer(a.dim);
    const eingebaute = new Map();   // Kachel -> { teile: [[Stand, geschuetzt]], marke }
    const dazu = (name, v, geschuetzt, marke) => {
      const e = eingebaute.get(name) || { teile: [], marke: "" };
      e.teile.push([v, geschuetzt]);
      e.marke += marke;
      eingebaute.set(name, e);
    };
    for (const [name, v] of Object.entries(gk.dims[a.dim] || {})) {
      const [tx, tz] = name.split("_").map(Number), u = vor && vor.u[`${tx >> 1}_${tz >> 1}`];
      if (!(u && u.k[name] === v)) dazu(name, v, false, `${gk.e}-${v}`);
    }
    // Die geschuetzte Schicht steckt nie in einem Uebersichtsbild.
    for (const [name, v] of Object.entries((!geheimAus && gs && gs.dims[a.dim]) || {})) if (v) dazu(name, v, true, `+s${gs.e}-${v}`);
    for (const [name, { teile, marke }] of eingebaute) {
      const [tx, tz] = name.split("_").map(Number);
      if (tx * KANTE >= a.bx0 + a.anzahl || (tx + 1) * KANTE + 16 <= a.bx0 || tz * KANTE >= a.bz0 + a.anzahl || (tz + 1) * KANTE + 16 <= a.bz0) continue;
      if (!(await pause())) return;
      if (weit) {
        const punkte = a.s > 0.25 ? 0.5 : a.s > 0.1 ? 0.25 : 0.125;
        const bild = await zellbild(a, `${a.dim}/T${name}#${marke}-${punkte}`, tx * KANTE, tz * KANTE, KANTE, punkte);
        if (!bild) continue;
        const x = Math.floor((tx * KANTE - a.bx0) * a.s), y = Math.floor((tz * KANTE - a.bz0) * a.s);
        const b = Math.floor(((tx + 1) * KANTE - a.bx0) * a.s) - x, h = Math.floor(((tz + 1) * KANTE - a.bz0) * a.s) - y;
        g.clearRect(x, y, b, h);
        g.imageSmoothingEnabled = true;
        g.drawImage(bild, x, y, b, h);
        continue;
      }
      const zellen = new Set();
      for (const [v, geschuetzt] of teile) {
        const liste = await glieder(a.dim, name, v, null, geschuetzt);
        if (!liste) { a.luecke = true; continue; }
        for (const { sicht, q, k } of liste) {
          for (let j = 0; j < k; j++) {
            const i = sicht.getUint16(q + 2 * j, true), cx = tx * 16 + ((i & 255) >> 4), cz = tz * 16 + (i >> 12);
            for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) zellen.add(`${cx + dx}_${cz + dz}`);
          }
        }
      }
      for (const zelle of zellen) alle.set(zelle, `${alle.get(zelle) || ""}|${marke}`);
    }
    if (a.s < 0.1 || !alle.size) return;   // ganz weit weg sind einzelne Chunks nicht zu sehen
    const punkte = a.s >= 2 ? 2 : a.s >= 1 ? 1 : 0.5;
    let fertig = 0;
    for (const [name, stand] of alle) {
      const [cx, cz] = name.split("_").map(Number);
      const x0 = cx * 16, z0 = cz * 16;
      if (x0 >= a.bx0 + a.anzahl || x0 + 16 <= a.bx0 || z0 >= a.bz0 + a.anzahl || z0 + 16 <= a.bz0) continue;
      if (++fertig % 32 === 0 && !(await pause())) return;
      const c = await zellbild(a, `${a.dim}/${name}#${stand}-${punkte}`, x0, z0, 16, punkte);
      if (!c) continue;
      const x = Math.floor((x0 - a.bx0) * a.s), y = Math.floor((z0 - a.bz0) * a.s);
      const b = Math.floor((x0 + 16 - a.bx0) * a.s) - x, h = Math.floor((z0 + 16 - a.bz0) * a.s) - y;
      g.clearRect(x, y, b, h);
      g.imageSmoothingEnabled = true;
      g.drawImage(c, x, y, b, h);
    }
  }

  if (ARBEITER) {
    // Zwei Schlangen: neue Kacheln, dann Neuzeichnungen. Abgesagtes verschwindet.
    const neue = new Map(), wieder = new Map(), laufend = new Set(), abgesagt = new Set();
    let laeuft = false;
    const atmen = () => new Promise((r) => setTimeout(r));   // Nachrichten (Absagen, neue Auftraege) zu Wort kommen lassen
    // Fast die ganze Zeit eines Auftrags ist Warten auf Daten. Darum holen die naechsten wartenden Auftraege ihre Daten schon,
    // waehrend gezeichnet wird, und wer seine hat, kommt zuerst dran. Begrenzt nach Dateien, nicht nach Auftraegen: Ferne Kacheln
    // brauchen bis zu 32 Bilder, und alle gleichzeitig geholt teilten sie sich die Leitung - die erste erschiene erst spaet.
    let wecken = null, unterwegs = 0;
    const geweckt = () => new Promise((r) => { wecken = r; });
    const wach = () => { if (wecken) { wecken(); wecken = null; } };
    function vorladen(a) {
      if (a.nurNeues) return [];
      if (mitUebersicht(a)) return uebersichtHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand).map((p) => p.bilder);
      atlasHolen();   // einmal je Helfer, zaehlt nicht mit
      bloeckeHolen();
      return dateienHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.stand).laden;
    }
    function vorbereiten() {
      let laedtSchon = false;
      for (const schlange of [neue, wieder]) {
        for (const a of schlange.values()) {
          if (a.bereit) continue;
          if (a.laedt) { laedtSchon = true; continue; }
          // Mindestens ein wartender Auftrag laedt immer, auch wenn Abgesagtes die Leitung noch belegt.
          if (laedtSchon && unterwegs >= grenzen.holen) return;
          let teile = [];
          try { teile = vorladen(a); } catch (e) { /* das Zeichnen meldet den Fehler selbst */ }
          a.laedt = laedtSchon = true;
          unterwegs += teile.length;
          const da = () => { unterwegs -= teile.length; a.bereit = true; wach(); };   // auch nach einem Fehler
          Promise.all(teile).then(da, da);
        }
      }
    }
    const bereit = (schlange) => { for (const [nr, a] of schlange) if (a.bereit) return [schlange, nr]; return null; };
    async function schicken(nr, c, noch, dauern, luecke = false) {
      const t = Date.now();
      const bild = await createImageBitmap(c);
      if (!noch) c.width = c.height = 0;   // die Zeichenflaeche (1 MB) sofort freigeben, nicht erst beim naechsten Aufraeumen
      if (dauern) dauern.bild = (dauern.bild || 0) + Date.now() - t;
      if (dauern && !noch) {
        dauern.helfer = Date.now() - dauern.angefangen;
        dauern.textur = Object.assign({}, texturMessung);
      }
      if (dauern) dauern.gesendet = Date.now();
      self.postMessage({ nr, bild, noch, dauern, luecke }, [bild]);
    }
    async function zeichnen([schlange, nr]) {
      const a = schlange.get(nr);
      schlange.delete(nr);
      laufend.add(nr);
      let ende = false;
      const angefangen = Date.now();
      const dauern = {
        bisHelfer: (a.angekommen || angefangen) - (a.geschickt || a.angekommen || angefangen),
        schlange: angefangen - (a.angekommen || angefangen),
        angefangen
      };
      try {
        const c = leinwand(a.breite), g = c.getContext("2d");
        // Waehrend langer Zeichnungen wirken Absagen spaetestens an der naechsten Unterbrechung.
        const pause = async () => {
          await atmen();
          return !abgesagt.has(nr);
        };
        // Nur das oft sekundenlange Nachziehen ferner Kacheln laesst wartende Auftraege zwischendurch vor.
        // Das eigentliche Detailzeichnen bleibt ununterbrochen, damit nahe Kacheln nicht wiederholt ausgebremst werden.
        const vordraengeln = async () => {
          if (!(await pause())) return false;
          vorbereiten();
          for (let wahl; (wahl = bereit(neue) || (!a.neu && bereit(wieder))); vorbereiten()) {
            await zeichnen(wahl);
            await atmen();
          }
          return !abgesagt.has(nr);
        };
        const grundT = Date.now();
        let grund = true;
        if (!a.nurNeues) {
          if (mitUebersicht(a)) grund = await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, dauern, pause);
          else grund = await ausBloecken(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, pause, dauern);
        }
        if (grund === "luecke") a.luecke = true;
        dauern.grund = Date.now() - grundT;
        if (abgesagt.has(nr)) return;
        // Ohne Uebersichtsbilder (Nether, Event-Karten) ist aus den Bloecken schon alles gezeichnet, auch das Neueste.
        if (!mitUebersicht(a) || a.stand) { await schicken(nr, c, false, dauern, a.luecke); ende = true; return; }
        // Das Uebersichtsbild ist ein alter Stand: Neueres (Gemeinschaftskarte, Live) kommt vor dem Zeigen darueber.
        // Das grobe Bild geht darum grundsaetzlich vorab; der fertige Stand ersetzt es, ohne dass dazwischen etwas verschwindet.
        const neuesT = Date.now();
        if (!a.neu && !a.nurNeues) await schicken(nr, c, true, dauern);
        if (abgesagt.has(nr)) return;
        await geaendertes(g, a, vordraengeln);
        dauern.neues = Date.now() - neuesT;
        if (!abgesagt.has(nr)) { await schicken(nr, c, false, dauern, a.luecke); ende = true; }
      } catch (e) {
        self.postMessage({ nr, fehler: String(e) });
        ende = true;
      } finally {
        if (!ende) self.postMessage({ nr, abgesagt: true });
        laufend.delete(nr);
        abgesagt.delete(nr);
      }
    }
    async function abarbeiten() {
      if (laeuft) return;
      laeuft = true;
      while (neue.size || wieder.size) {
        vorbereiten();
        const wahl = bereit(neue) || bereit(wieder);
        if (!wahl) { await geweckt(); continue; }
        await zeichnen(wahl);
        freigeben();
        await atmen();
      }
      laeuft = false;
    }
    self.onmessage = ({ data }) => {
      if (data.vor) vorab = data.vor;
      else if (data.daten) {
        if (daten && daten.atlas !== data.daten.atlas) { atlas = null; toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); }   // neue Texturen
        daten = data.daten;
        pfad = data.pfad;
        helferZahl = data.zahl || helferZahl;
        grenzen = data.grenzen || grenzen;
        zellbilder.clear();
        // Atlas und Blockliste gleich holen: sonst wartet jeder Helfer beim ersten Hineinzoomen darauf.
        atlasHolen();
        bloeckeHolen();
      }
      else if (data.vergessen) vergessen();
      else if (data.gk) {
        if (data.gk.e !== gk.e) { gkTex.clear(); toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); zellbilder.clear(); }
        gk = data.gk;
      }
      else if (data.gs !== undefined) gs = data.gs;
      else if (data.teil) aufnehmen(data.teil);
      else if (data.stand && data.dims) staende[data.stand] = { dims: data.dims, history: !!data.history };
      else if (data.absage) {
        const wartete = neue.delete(data.absage) || wieder.delete(data.absage);
        if (wartete) { self.postMessage({ nr: data.absage, abgesagt: true }); wach(); }
        if (laufend.has(data.absage)) abgesagt.add(data.absage);
      }
      else {
        data.angekommen = Date.now();
        (data.neu ? wieder : neue).set(data.nr, data);
        vorbereiten();
        wach();
        abarbeiten();
      }
    };
    return;
  }

  let arbeiter = null, nummer = 0;
  const offen = new Map();
  let rohteile = [];   // die geholten Aenderungspakete, auch fuer Helfer, die erst spaeter starten
  let gemein = [];     // die Teile vom Kartenserver (Gemeinschaftskarte), ebenso
  function helfer() {
    if (arbeiter) return arbeiter;
    arbeiter = [];
    if (!SELBST || !window.Worker || typeof OffscreenCanvas === "undefined") return arbeiter;
    const anzahl = Math.max(1, Math.min(grenzen.helfer, (navigator.hardwareConcurrency || 2) - 1));
    const nachreichen = (w) => { for (const stand in staende) w.postMessage({ stand, dims: staende[stand].dims, history: staende[stand].history }); };
    for (let i = 0; i < anzahl; i++) {
      const w = new Worker(SELBST);
      w.postMessage({ daten: window.S26_BLOCKS, pfad: new URL(basis(), location.href).href, zahl: anzahl, grenzen });
      nachreichen(w);
      if (window.S26_VOR) w.postMessage({ vor: window.S26_VOR });
      if (gk.e) w.postMessage({ gk });
      if (gs && !geheimAus) w.postMessage({ gs });
      for (const teil of alleTeile()) w.postMessage({ teil });
      w.onmessage = ({ data }) => {
        const ziel = offen.get(data.nr);
        if (!data.noch) offen.delete(data.nr);
        if (ziel) ziel(data);
        else if (data.bild) data.bild.close();
      };
      arbeiter.push(w);
    }
    return arbeiter;
  }

  // ---------- Live: hat die Mod neue Bloecke hochgeladen, werden nur die betroffenen Kacheln neu gezeichnet ----------
  const ebenen = new Set();
  let fragt = false;

  const zeige = (feld, bild) => {
    const g = feld.getContext("2d");
    g.clearRect(0, 0, feld.width, feld.height);
    g.drawImage(bild, 0, 0);
  };

  // Wie sehr die Helfer ausgelastet sind: je einer die Zahl seiner Auftraege (fuer die Messlatte, messung.js).
  const auslastung = new Map(), abgesagte = new Set();
  let abgesagtZahl = 0;
  // Fragt nur: Helfer duerfen erst mit der ersten Kachel starten, sonst bekaeme eine eigene Karte die Daten der Hauptwelt.
  window.S26Auslastung = () => [arbeiter ? arbeiter.length : 0, [...auslastung.values()].reduce((a, b) => a + b, 0)];
  window.S26Absagen = () => abgesagtZahl;

  function absagen(feld) {
    if (!feld.auftrag) return;
    const [w, nr] = feld.auftrag;
    if (abgesagte.has(nr)) return;
    abgesagte.add(nr);
    abgesagtZahl++;
    w.postMessage({ absage: nr });
  }

  // Leaflet raeumt Kacheln oft erst auf, wenn andere fertig sind. Auftraege ausserhalb des Behalte-Rands
  // werden darum zusaetzlich laufend gestrichen, damit sie neue sichtbare Kacheln nicht aufhalten.
  // Eine Kachel kann wieder gebraucht werden, bevor Leaflet sie abraeumt (hin und gleich zurueck geschoben oder gezoomt):
  // Was fuer sie abgesagt wurde, wird dann nachgeholt, sonst bliebe sie leer oder veraltet.
  function auftraegePflegen() {
    for (const ebene of ebenen) {
      for (const k in ebene._tiles || {}) {
        const eintrag = ebene._tiles[k], feld = eintrag.el;
        if (!eintrag.current) { if (feld.auftrag) absagen(feld); }
        else if (feld.nachholen && !feld.auftrag) {
          feld.nachholen = false;
          auftragen(feld, !!feld.gezeigt);
        }
      }
    }
  }
  setInterval(auftraegePflegen, 250);

  // ---------- Vorausladen: ruhen die Helfer, kommt die Nachbarschaft schon in den Zwischenspeicher des Browsers ----------
  // Fast die ganze Wartezeit einer neuen Kachel ist der Abruf ihrer Daten. Geholt werden nur Dateien mit Version in der
  // Adresse (sie werden also nur einmal geholt), ohne sie auszupacken, mit niedriger Dringlichkeit und insgesamt begrenzt
  // (die Aufrufe am Tag sind es auch). Kacheln des Kartenservers bleiben aussen vor.
  const VORAUS_HOECHSTENS = 300, VORAUS_ZUGLEICH = 3;
  const vorausGeholt = new Set();
  let vorausListe = [], vorausOffen = 0, ruhigeTakte = 0;
  const belegt = () => [...auslastung.values()].reduce((a, b) => a + b, 0);
  const aufloesung = (punkte) => (punkte >= 32 ? 1 : Math.min(window.devicePixelRatio || 1, 2));

  function vorausPlan(ebene) {
    const map = ebene._map, d = window.S26_BLOCKS, { dim, einheit, meta } = ebene;
    if (!map || ebene.stand || !d || d.gemeinsam || !d.dims[dim]) return [];
    const punkte = 2 ** Math.min(Math.round(map.getZoom()), ebene.options.maxZoom) * einheit, s = punkte * aufloesung(punkte);
    const g = map.getBounds(), vor = vorFuer(dim), adressen = [];
    const links = (g.getWest() + meta.x0) / einheit, rechts = (g.getEast() + meta.x0) / einheit;
    const oben = (meta.height + meta.z0 - g.getNorth()) / einheit, unten = (meta.height + meta.z0 - g.getSouth()) / einheit;
    const breite = rechts - links, hoehe = unten - oben;
    // Die Dateien (je kante x kante Bloecke) unter dem Ausschnitt, um rand Bloecke groesser (negativ: nur die Mitte); Mitte zuerst.
    const plaetze = (kante, randX, randZ) => {
      const aus = [], mx = (links + rechts) / 2, mz = (oben + unten) / 2;
      for (let z = Math.floor((oben - randZ) / kante); z * kante < unten + randZ; z++)
        for (let x = Math.floor((links - randX) / kante); x * kante < rechts + randX; x++)
          aus.push([Math.hypot((x + 0.5) * kante - mx, (z + 0.5) * kante - mz), `${x}_${z}`]);
      return aus.sort((a, b) => a[0] - b[0]).map((p) => p[1]);
    };
    const bilder = (namen) => {
      for (const name of namen) {
        const v = d.dims[dim].u[name], neu = vor && vor.u[name];
        if (v) adressen.push(`${dim}/u/${name}.webp?v=${v}`);
        if (neu && neu.f) adressen.push(`../vor/${dim}/u/${name}-${neu.f}.webp`);
      }
    };
    const daten = (namen) => {
      for (const name of namen) if (d.dims[dim].t[name]) adressen.push(`${dim}/${name}.bin?v=${d.dims[dim].t[name]}`);
    };
    if (s > 2) daten(plaetze(KANTE, KANTE, KANTE));                        // nah: ein Rand zum Schieben
    else if (s <= 0.25) bilder(plaetze(512, -breite / 3, -hoehe / 3));     // ganz weit: die Mitte zum Hineinzoomen
    else {
      bilder(plaetze(512, 512, 512));
      if (breite <= 2048) daten(plaetze(KANTE, -breite / 4, -hoehe / 4));
    }
    return adressen.map((a) => `${basis()}/${a}`);
  }

  function vorausWeiter() {
    while (vorausOffen < VORAUS_ZUGLEICH && vorausListe.length && vorausGeholt.size < VORAUS_HOECHSTENS && !belegt()) {
      const adresse = vorausListe.shift();
      if (vorausGeholt.has(adresse)) continue;
      vorausGeholt.add(adresse);
      vorausOffen++;
      fetch(adresse, { priority: "low" }).then((r) => r.blob()).catch(() => {}).finally(() => { vorausOffen--; vorausWeiter(); });
    }
  }

  setInterval(() => {
    if (!grenzen.voraus || belegt() || document.hidden || (navigator.connection && navigator.connection.saveData)) { ruhigeTakte = 0; return; }
    if (++ruhigeTakte !== 2) return;   // einmal je Ruhephase
    vorausListe = [...ebenen].flatMap(vorausPlan);
    vorausWeiter();
  }, 250);

  // So lange wird gewartet, bis eine Kachel mit einer Luecke (ein Abruf schlug fehl) noch einmal gezeichnet wird.
  const WIEDERHOLEN = [2000, 8000, 30000];

  // Einen Auftrag fuer eine Kachel an ihren Helfer geben. feld.fertig (Leaflet) kommt beim ersten Bild.
  function auftragen(feld, neu) {
    const a = Object.assign({ neu }, feld.malauftrag);
    a.nr = ++nummer;
    feld.auftrag = [feld.helfer, a.nr];
    let gemeldetBild = false;
    const t0 = performance.now(), mess = window.S26Mess;
    // Die Marke haengt an der Kachel, die das Paket trifft: So misst genau ihr naechstes Neuzeichnen, auch ein verschobenes.
    const marke = neu ? feld.marke : null;
    if (neu) {
      feld.marke = null;
      clearTimeout(feld.nachlegen);   // dieser Auftrag ersetzt den geplanten Nachversuch
      feld.nachlegen = 0;
    }
    auslastung.set(feld.helfer, (auslastung.get(feld.helfer) || 0) + 1);
    offen.set(a.nr, (antwort) => {
      const weg = abgesagte.has(a.nr) || !!antwort.abgesagt;
      if (antwort.bild) {
        // Ein lueckenhaftes Neuzeichnen ersetzt kein vollstaendiges Bild.
        const zeigen = !weg && !(neu && antwort.luecke && feld.vollstaendig);
        if (zeigen) {
          zeige(feld, antwort.bild);
          feld.gezeigt = true;
          if (!antwort.noch) feld.vollstaendig = !antwort.luecke;
        }
        antwort.bild.close();
        if (zeigen && !gemeldetBild) {
          gemeldetBild = true;
          if (mess) {
            // neu = Neuzeichnung nach einer Aenderung: dort zaehlt der Weg von der Leitung bis hierher.
            if (neu) { if (marke && !marke.gemessen) { marke.gemessen = true; mess.live(performance.now() - marke.t); } }
            else mess.kachel(a.z, performance.now() - t0, !!a.fern);
          }
        }
      }
      if (!weg && antwort.fehler && !feld.wartet) feld.wartet = setTimeout(() => { feld.wartet = 0; if (feld.isConnected !== false) neuZeichnen(feld); }, 3000);
      if (!weg && !antwort.fehler && !antwort.noch) {
        if (!antwort.luecke) feld.versuche = 0;
        else if (!feld.nachlegen && (feld.versuche || 0) < WIEDERHOLEN.length) {
          feld.nachlegen = setTimeout(() => { feld.nachlegen = 0; if (feld.isConnected !== false) neuZeichnen(feld); }, WIEDERHOLEN[feld.versuche || 0]);
          feld.versuche = (feld.versuche || 0) + 1;
        }
      }
      if (!weg && feld.fertig) {
        const fertig = feld.fertig;
        feld.fertig = null;
        fertig(antwort.fehler ? new Error(antwort.fehler) : null, feld);
      }
      if (antwort.noch) return;
      if (!weg && antwort.dauern && mess && mess.kachelDetail) {
        const detail = Object.assign({ z: a.z, fern: !!a.fern, neu, gesamt: performance.now() - t0 }, antwort.dauern);
        detail.rueckweg = Date.now() - detail.gesendet;
        delete detail.angefangen;
        delete detail.gesendet;
        mess.kachelDetail(detail);
      }
      auslastung.set(feld.helfer, (auslastung.get(feld.helfer) || 1) - 1);
      abgesagte.delete(a.nr);
      feld.auftrag = null;
      if (weg) feld.nachholen = true;   // wird nur ausgefuehrt, wenn die Kachel doch wieder gebraucht wird
      else if (feld.nochmal) {
        feld.nochmal = false;
        clearTimeout(feld.wartet);
        // Weite Bilder kosten viel: nicht bei jeder einzelnen Meldung.
        feld.wartet = setTimeout(() => { feld.wartet = 0; neuZeichnen(feld); }, a.fern ? 4000 : 250);
      }
    });
    a.geschickt = Date.now();
    feld.helfer.postMessage(a);
  }

  // Eine Kachel im Hintergrund neu zeichnen; das alte Bild bleibt stehen, bis das neue fertig ist (kein Flackern).
  function neuZeichnen(feld) {
    if (!helfer().length) {
      const a = Object.assign({}, feld.malauftrag), c = leinwand(a.breite);
      return void malen(c.getContext("2d"), a).then(() => zeige(feld, c), () => {});
    }
    if (feld.auftrag) { feld.nochmal = true; return; }
    if (!feld.wartet) auftragen(feld, true);
  }

  function betroffen(a, neu) {
    const kante = a.fern ? 512 : KANTE, rand = a.fern ? 0 : RAND, liste = neu[a.dim] && neu[a.dim][a.fern ? "u" : "t"];
    if (!liste) return false;
    for (let z = Math.floor((a.bz0 - rand) / kante); z * kante < a.bz0 + a.anzahl + rand; z++)
      for (let x = Math.floor((a.bx0 - rand) / kante); x * kante < a.bx0 + a.anzahl + rand; x++)
        if (liste.has(`${x}_${z}`)) return true;
    return false;
  }

  async function pruefen() {
    if (fragt || document.hidden || !ebenen.size || !window.S26_BLOCKS || window.S26_BLOCKS.gemeinsam) return;
    fragt = true;
    try {
      const antwort = await fetch(`${basis()}/index.js`, { cache: "no-store" });
      if (!antwort.ok) return;
      const text = await antwort.text();
      const d = JSON.parse(text.slice(text.indexOf("= ") + 2).split(";\n")[0]);
      const alt = window.S26_BLOCKS;
      if (!d.dims || d.v === alt.v) return;
      const neu = {};
      for (const dim in d.dims) {
        neu[dim] = {};
        for (const art of ["t", "u"]) {
          const vorher = (alt.dims[dim] && alt.dims[dim][art]) || {};
          neu[dim][art] = new Set(Object.keys(d.dims[dim][art]).filter((k) => vorher[k] !== d.dims[dim][art][k]));
        }
      }
      if (d.atlas !== alt.atlas) { atlas = null; toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); }
      zellbilder.clear();
      window.S26_BLOCKS = d;
      for (const w of helfer()) w.postMessage({ daten: d, pfad: new URL(basis(), location.href).href });
      for (const ebene of ebenen) {
        if (ebene.stand) continue;   // ein alter Stand aendert sich nicht
        for (const k in ebene._tiles) {
          const feld = ebene._tiles[k].el;
          if (feld.malauftrag && betroffen(feld.malauftrag, neu)) neuZeichnen(feld);
        }
      }
      window.dispatchEvent(new CustomEvent("s26-bloecke", { detail: d }));
    } catch (e) {
      // kein Netz: beim naechsten Mal wieder
    } finally {
      fragt = false;
    }
  }
  setInterval(pruefen, 300000);
  document.addEventListener("visibilitychange", pruefen);

  // Aenderungspakete holen. kopf.json ist winzig und nennt die Pakete; jedes Paket wird nur einmal geladen.
  // Nachgesehen wird nur, solange die Karte zu sehen ist: alle 4 s waehrend gebaut wird, sonst seltener (die Abfragen am Tag sind begrenzt).
  let kopfStand = { e: 0, bis: 0, t: 0 }, liveFragt = false, liveUhr = 0, benutzt = Date.now();
  for (const art of ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"]) {
    window.addEventListener(art, () => { benutzt = Date.now(); }, { passive: true, capture: true });
  }

  function betroffeneNeu(zellen, marke) {
    for (const ebene of ebenen) {
      if (ebene.stand) continue;
      for (const k in ebene._tiles) {
        const feld = ebene._tiles[k].el, a = feld.malauftrag;
        if (!a) continue;
        const namen = echteDims(a.dim).flatMap((d) => [...(zellen[d] || [])]);
        const rand = a.fern ? 0 : RAND;
        for (const name of namen) {
          const [cx, cz] = name.split("_").map(Number);
          if (cx * 16 < a.bx0 + a.anzahl + rand && cx * 16 + 16 > a.bx0 - rand && cz * 16 < a.bz0 + a.anzahl + rand && cz * 16 + 16 > a.bz0 - rand) {
            if (marke) feld.marke = marke;
            neuZeichnen(feld);
            break;
          }
        }
      }
    }
  }

  async function kopfAnwenden(kopf) {
    if (kopf.v > (window.S26_BLOCKS.v || 0)) await pruefen();
    const gilt = kopf.p.length > 0 && kopf.v === (window.S26_BLOCKS.v || 0);
    const zellen = {};
    if ((!gilt || kopf.e !== kopfStand.e) && rohteile.length) {
      for (const dim in ueber.zellen) zellen[dim] = new Set(ueber.zellen[dim].keys());
      rohteile = [];
      kopfStand.bis = 0;
      neuAufbauen();
    }
    if (kopf.e !== kopfStand.e) kopfStand.bis = 0;
    kopfStand.e = kopf.e;
    kopfStand.t = kopf.t;
    kopfStand.pakete = kopf.p.length;
    if (gilt) {
      const fehlen = kopf.p.filter(([, bis]) => bis > kopfStand.bis).sort((a, b) => a[1] - b[1]);
      const geholt = await Promise.all(fehlen.map(async ([von, bis]) => {
        const antwort = await fetch(`${liveBasis()}/${kopf.e}-${von}-${bis}.bin`);
        if (!antwort.ok) throw new Error(`Paket ${bis} fehlt noch`);
        return new Response(antwort.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      }));
      geholt.forEach((teil, i) => {
        rohteile.push(teil);
        for (const w of helfer()) w.postMessage({ teil });
        const neu = aufnehmen(teil);
        for (const dim in neu) {
          zellen[dim] = zellen[dim] || new Set();
          for (const z of neu[dim]) zellen[dim].add(z);
        }
        kopfStand.bis = fehlen[i][1];
      });
    }
    if (Object.keys(zellen).length) betroffeneNeu(zellen);
  }

  // Alle geltenden Aenderungspakete in der Reihenfolge, in der sie uebereinander liegen.
  const alleTeile = () => rohteile.concat(gemein.map((t) => t.teil), geheimAus ? [] : geheim.map((t) => t.teil));

  // Alles Ueberlagerte wegwerfen und aus dem aufbauen, was noch gilt.
  function neuAufbauen() {
    vergessen();
    for (const w of helfer()) w.postMessage({ vergessen: true });
    for (const teil of alleTeile()) {
      for (const w of helfer()) w.postMessage({ teil });
      aufnehmen(teil);
    }
  }

  const liveBasis = () => basis().replace(/\/daten\/?$/, "/live");

  async function livePruefen() {
    clearTimeout(liveUhr);
    if (liveFragt) return;
    let warten = 5000;
    const zuSehen = !document.hidden && window.S26_BLOCKS && !window.S26_BLOCKS.gemeinsam && window.DecompressionStream && [...ebenen].some((e) => !e.stand);
    if (zuSehen && basis().startsWith("/kacheln/")) {
      liveFragt = true;
      try {
        const antwort = await fetch(`${liveBasis()}/kopf.json`, { cache: "no-store" });
        if (antwort.ok) await kopfAnwenden(await antwort.json());
      } catch (e) {
        // kein Netz oder ein Paket ist noch unterwegs: beim naechsten Mal wieder
      } finally {
        liveFragt = false;
      }
      const ruhe = Date.now() - benutzt, gebaut = Date.now() / 1000 - kopfStand.t < 600;
      warten = gebaut ? (ruhe < 1800000 ? 4000 : 30000) : ruhe < 300000 ? 10000 : 60000;
      // Aenderungen kommen laengst ueber den Kartenserver. Liegt hier kein Paket, genuegt seltenes Nachsehen.
      if (!kopfStand.pakete) warten = 300000;
    }
    liveUhr = setTimeout(livePruefen, warten);
  }
  livePruefen();
  document.addEventListener("visibilitychange", livePruefen);

  // ---------- Gemeinschaftskarte: Aenderungen vieler Spieler, vom Kartenserver sofort geschoben (server-karte/) ----------
  // Nur auf Seiten, die window.S26_GEMEINSCHAFT = "wss://<server>/<karte>/" setzen. Eine offene Leitung statt Nachfragen.
  let leitung = null, leitungUhr = 0, leitungWeg = 0, leitungPause = 1000;
  let gemeinE = 0, gemeinR = 0, gemeinNr = 0, gemeinKette = Promise.resolve(), schmutz = null;
  // Wann die letzte Aenderung von der Leitung kam: daraus misst messung.js die Zeit bis zur sichtbaren Kachel.
  // Erst nach dem "stand"-Zeichen der Leitung: was vorher kommt, ist der nachgeholte Bestand, keine live-Aenderung.
  // pingGeschickt misst nur den Hin- und Rueckweg der Leitung; ohne ?messung wird er nicht ausgewertet.
  // schmutzSeit: Empfang des ersten Pakets im laufenden Buendel (nur live, sichtbare Seite).
  let schmutzSeit = 0, liveBereit = false, pingGeschickt = 0;

  // Beim Oeffnen kommen viele Teile auf einmal: die Kacheln danach nur einmal neu zeichnen.
  function baldZeichnen(zellen, seit) {
    if (seit && !schmutzSeit) schmutzSeit = seit;
    if (!schmutz) {
      schmutz = {};
      setTimeout(() => {
        const z = schmutz, seitDann = schmutzSeit;
        schmutz = null;
        schmutzSeit = 0;
        betroffeneNeu(z, seitDann ? { t: seitDann } : null);
      }, 20);
    }
    for (const dim in zellen) {
      schmutz[dim] = schmutz[dim] || new Set();
      for (const zelle of zellen[dim]) schmutz[dim].add(zelle);
    }
  }

  // e, r, b, k vom Kartenserver: Teile bis b sind eingebaut und stecken in den Kacheln k. Eine neue e oder ein neues r (der Betreiber
  // hat etwas zurueckgenommen oder ausgeblendet) heisst: alles von vorher ist weg.
  function kachelStandSenden() {
    const dims = {};
    for (const [dim, tiles] of Object.entries(gk.dims || {})) dims[dim] = Object.assign({}, tiles);
    for (const [dim, tiles] of Object.entries(ueber.dims || {})) {
      dims[dim] = dims[dim] || {};
      for (const name of tiles.keys()) dims[dim][name] = 1;
    }
    window.dispatchEvent(new CustomEvent("s26-kacheln-stand", { detail: { dims } }));
  }
  function gemeinStand(m) {
    const neueE = m.e !== gemeinE || (m.r || 0) !== gemeinR;
    if (neueE) { gemeinE = m.e; gemeinR = m.r || 0; gemeinNr = 0; }
    const zellen = {};
    const kachel = (dim, name) => {
      const [tx, tz] = name.split("_").map(Number), z = (zellen[dim] = zellen[dim] || new Set());
      for (let cz = tz * 16; cz <= tz * 16 + 16; cz++) for (let cx = tx * 16; cx <= tx * 16 + 16; cx++) z.add(`${cx}_${cz}`);
    };
    const dims = {};
    for (const dim in gk.dims) {
      if (!neueE) dims[dim] = Object.assign({}, gk.dims[dim]);
      else for (const name in gk.dims[dim]) kachel(dim, name);
    }
    let anders = neueE;
    for (const dim in m.k || {}) {
      dims[dim] = dims[dim] || {};
      for (const name in m.k[dim]) {
        if (dims[dim][name] === m.k[dim][name]) continue;
        dims[dim][name] = m.k[dim][name];
        kachel(dim, name);
        anders = true;
      }
    }
    if (anders) {
      if (neueE) { gkTex.clear(); toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); zellbilder.clear(); }
      gk = { adresse: window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "kachel/", e: m.e, r: m.r || 0, dims, ...(zuAusweis ? { ausweis: zuAusweis } : {}) };
      for (const w of helfer()) w.postMessage({ gk });
    }
    // Die Oberflaeche kann damit ihren Startausschnitt aus den wirklich vorhandenen Kacheln ableiten.
    // Das ist insbesondere fuer Event-Karten wichtig: die erlaubten Gebiete koennen sehr viel groesser
    // sein als der bisher erkundete Bereich.
    kachelStandSenden();
    const bleiben = neueE ? [] : gemein.filter((t) => t.nr > (m.b || 0));
    if (neueE || bleiben.length !== gemein.length) {
      for (const dim in ueber.zellen) {
        zellen[dim] = zellen[dim] || new Set();
        for (const zelle of ueber.zellen[dim].keys()) zellen[dim].add(zelle);
      }
      gemein = bleiben;
      neuAufbauen();
      kachelStandSenden();
    }
    gemeinNr = Math.max(gemeinNr, m.b || 0);
    if (Object.keys(zellen).length) baldZeichnen(zellen);
  }

  function gemeinPost(daten) {
    if (typeof daten === "string") {
      if (daten === "pong") {
        if (pingGeschickt && window.S26Mess && window.S26Mess.netz) window.S26Mess.netz(performance.now() - pingGeschickt);
        return;
      }
      const m = JSON.parse(daten);
      if (m.orte) spielerMelden(m.orte, m.alter);
      if (m.objektStand || m.objektNeu) objekteMelden(m);
      if (m.stand !== undefined) liveBereit = true;
      if (!m.e) return;
      gemeinKette = gemeinKette.then(() => gemeinStand(m)).catch((e) => console.warn("Gemeinschaftskarte:", e));
      return;
    }
    const nr = new DataView(daten).getUint32(0, true);
    // Verdeckte Seiten zeichnen verspaetet, und eine nie gezeigte Aenderung soll die naechsten nicht blockieren.
    const seit = liveBereit && !document.hidden ? performance.now() : 0;
    gemeinKette = gemeinKette.then(async () => {
      const teil = await new Response(new Response(daten.slice(4)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      for (const w of helfer()) w.postMessage({ teil });
      gemein.push({ nr, teil });
      baldZeichnen(aufnehmen(teil), seit);
      gemeinNr = nr;
      kachelStandSenden();
    }).catch((e) => console.warn("Gemeinschaftskarte:", e));
  }

  // ---------- Geschuetzte Schicht: Bestand und Teile vom Kanal "mitglieder" ----------
  // Sofort aus Speicher und Bild: Helfer beenden, Zwischenspeicher leeren, alle Kacheln neu anlegen.
  function geheimAusraeumen() {
    const alte = arbeiter || [];
    arbeiter = null;
    for (const w of alte) w.terminate();
    offen.clear();
    dateien.clear(); gsGlieder.clear(); gsNeueste.clear();
    vergessen();
    for (const teil of alleTeile()) aufnehmen(teil);
    for (const ebene of ebenen) ebene.redraw();
    for (const w of alte) auslastung.delete(w);
    abgesagte.clear();
    kachelStandSenden();
  }
  const gsSenden = () => { if (!geheimAus) for (const w of arbeiter || []) w.postMessage({ gs }); };

  function geheimStand(m) {
    if (gs && (m.e !== gs.e || (m.r || 0) !== gs.r)) { gs = null; geheim = []; geheimAusraeumen(); }
    const zellen = {}, dims = {};
    for (const dim in gs?.dims) dims[dim] = Object.assign({}, gs.dims[dim]);
    for (const dim in m.k || {}) {
      dims[dim] = dims[dim] || {};
      for (const name in m.k[dim]) {
        if (dims[dim][name] === m.k[dim][name]) continue;
        dims[dim][name] = m.k[dim][name];
        const [tx, tz] = name.split("_").map(Number), z = (zellen[dim] = zellen[dim] || new Set());
        for (let cz = tz * 16; cz <= tz * 16 + 16; cz++) for (let cx = tx * 16; cx <= tx * 16 + 16; cx++) z.add(`${cx}_${cz}`);
      }
    }
    gs = { adresse: window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "geschuetzt/kachel/", ausweis: gsAusweis, e: m.e, r: m.r || 0, dims };
    gsSenden();
    geheimMelden();
    const bleiben = geheim.filter((t) => t.nr > (m.b || 0));
    if (bleiben.length !== geheim.length) {
      for (const dim in ueber.zellen) {
        zellen[dim] = zellen[dim] || new Set();
        for (const zelle of ueber.zellen[dim].keys()) zellen[dim].add(zelle);
      }
      geheim = bleiben;
      neuAufbauen();
    }
    if (!geheimAus && Object.keys(zellen).length) baldZeichnen(zellen);
  }

  // Nacheinander wie die oeffentlichen Nachrichten; was vor dem Abmelden ankam, wird danach nicht mehr eingetragen.
  function geheimReihe(tun) {
    const lauf = geheimLauf;
    gemeinKette = gemeinKette.then(() => lauf === geheimLauf && tun(lauf)).catch((e) => console.warn("Geschuetzte Karte:", e));
  }
  const geheimMelden = () => window.dispatchEvent(new Event("s26geschuetzt"));
  const geschuetzteSchicht = {
    da: () => !!gs && !geheimAus,
    ausweis(t) { gsAusweis = t; if (gs) { gs = { ...gs, ausweis: t }; gsSenden(); } },
    stand(m) { geheimReihe(() => geheimStand(m)); },
    teil(nr, roh) {
      geheimReihe(async (lauf) => {
        const teil = await entpacken(roh);
        if (lauf !== geheimLauf) return;
        geheim.push({ nr, teil });
        if (geheimAus) return;
        for (const w of helfer()) w.postMessage({ teil });
        baldZeichnen(aufnehmen(teil));
      });
    },
    // Sicht "Oeffentlich": nicht zeigen, aber behalten.
    zeigen(an) {
      if (geheimAus === !an) return;
      geheimAus = !an;
      if (gs || geheim.length) geheimAusraeumen();
      geheimMelden();
    },
    // Abmelden, Rechtewechsel, Verbindungsende.
    weg() {
      geheimLauf++;
      gsAusweis = "";
      if (!gs && !geheim.length) return;
      gs = null;
      geheim = [];
      geheimAusraeumen();
      geheimMelden();
    },
  };

  // Wo die Spieler mit der Mod gerade sind ([[Name, Dimension, x, z], ...]): Wer das zeigen will, hoert auf "s26orte".
  // orte.alter[i]: vor wie vielen Millisekunden Eintrag i gemeldet wurde (zum Zwischenrechnen, kartenmodul.js).
  // Angemeldet liefert der Kanal "mitglieder" die volle Liste (karte/verbindung.js); dann bleibt die oeffentliche nur gemerkt.
  const spielerMelden = (orte, alter) => {
    window.S26_ORTE_OEFFENTLICH = Object.assign(orte, { alter });
    if (!window.S26_ORTE_VORRANG) window.dispatchEvent(new CustomEvent("s26orte", { detail: orte }));
  };
  // Oeffentliche Objekte (Wegpunkte, Aufgaben): nur, wenn eine Ebene sie verlangt (window.S26_OBJEKTE).
  const objekteMelden = (detail) => window.dispatchEvent(new CustomEvent("s26objekte", { detail }));

  function leitungAuf() {
    const frage = [gemeinE ? `ab=${gemeinE}.${gemeinNr}.${gemeinR}` : "", window.S26_OBJEKTE ? "objekte=1" : ""].filter(Boolean).join("&");
    // Der Ausweis steht nie in der Adresse: Er geht als Unterprotokoll mit.
    const ws = (leitung = new WebSocket(window.S26_GEMEINSCHAFT + "zusehen" + (frage ? "?" + frage : ""), zuAusweis ? ["ausweis", zuAusweis] : []));
    objekteMelden({ neu: true });   // der naechste Objektstand ersetzt den alten
    const seit = Date.now();
    liveBereit = false;   // nach dem Neuverbinden kommt erst wieder Nachgeholtes
    let puls = 0, antwortUhr = 0;
    const ende = () => {
      clearInterval(puls);
      clearTimeout(antwortUhr);
      if (leitung !== ws) return;
      leitung = null;
      spielerMelden([]);
      leitungPause = Date.now() - seit > 30000 ? 1000 : Math.min(120000, leitungPause * 2);
      clearTimeout(leitungUhr);
      leitungUhr = setTimeout(leitungPruefen, leitungPause + Math.random() * 1000);
    };
    ws.binaryType = "arraybuffer";
    // Kommt auf "ping" nichts zurueck (Netz gewechselt, Rechner geschlafen), ist die Leitung tot: neu verbinden.
    ws.onopen = () => {
      const ping = (frist = 20000) => {
        if (ws.readyState !== 1) return;
        pingGeschickt = performance.now();
        ws.send("ping");
        clearTimeout(antwortUhr);
        antwortUhr = setTimeout(() => { ende(); ws.close(); }, frist);
      };
      ws.probe = () => ping(6000);
      // Fuer ?messung sofort eine Netzprobe; sonst bleibt es beim bisherigen 50-s-Puls.
      if (window.S26Mess) ping();
      puls = setInterval(() => ping(), 50000);
    };
    ws.onmessage = ({ data }) => { clearTimeout(antwortUhr); if (leitung === ws) gemeinPost(data); };
    ws.onclose = ende;
  }

  function leitungPruefen() {
    clearTimeout(leitungUhr);
    if (!window.S26_GEMEINSCHAFT || !window.DecompressionStream || !window.WebSocket || ohneAusweisGesperrt()) return;
    if (!document.hidden && window.S26_BLOCKS && [...ebenen].some((e) => !e.stand)) {
      clearTimeout(leitungWeg);
      leitungWeg = 0;
      if (!leitung) leitungAuf();
    } else if (leitung && !leitungWeg) {
      // Niemand sieht hin: nach einer Minute auflegen.
      leitungWeg = setTimeout(() => {
        const ws = leitung;
        leitungWeg = 0;
        leitung = null;
        spielerMelden([]);
        if (ws) ws.close();
      }, 60000);
    }
  }
  document.addEventListener("visibilitychange", leitungPruefen);
  // Zurueck auf der Seite oder in einem anderen Netz: gleich fragen, ob die Leitung noch lebt, nicht erst beim naechsten Puls.
  const leitungProbe = () => { if (!document.hidden && leitung && leitung.probe) leitung.probe(); };
  document.addEventListener("visibilitychange", leitungProbe);
  window.addEventListener("online", leitungProbe);

  window.S26Bloecke = {
    geschuetzt: geschuetzteSchicht,
    zusehenAusweis(t) {
      if (t === zuAusweis) return;
      zuAusweis = t;
      if (gk) { gk = { ...gk, ausweis: t }; for (const w of helfer()) w.postMessage({ gk }); }
      leitungPruefen();
    },
    pruefen,
    livePruefen,
    neuVerbinden() {
      const ws = leitung;
      if (!ws) return;
      leitung = null;
      ws.close();
      leitungPruefen();
    },
    // Fuer die Zeitleiste: Datum des heutigen Stands, die aufgehobenen Wochenstaende und das Laden eines davon.
    datum(dim) {
      const d = info();
      return d && d.dims[dim] && window.DecompressionStream ? d.date || "2026-12-13 21:32" : null;
    },
    versionen: () => (info() && info().versionen) || [],
    async lade(stand) {
      if (staende[stand]) return;
      const history = window.S26_GEMEINSCHAFT && window.S26_BLOCKS?.gemeinsam;
      const adresse = history
        ? window.S26_GEMEINSCHAFT.replace(/^ws/, "http").replace(/\/$/, "") + `/geschichte/${stand}/index.json`
        : `${basis()}/alt/${stand.replace(" ", "_").replace(":", "-")}.json`;
      const antwort = await fetch(adresse, zuAusweis && history ? { headers: { Authorization: "Bearer " + zuAusweis } } : {});
      if (!antwort.ok) return;
      const data = await antwort.json();
      staende[stand] = { dims: data.dims, history };
      for (const w of helfer()) w.postMessage({ stand, dims: staende[stand].dims, history });
    },
    // Gibt es auch fuer ganz weit draussen ein aktuelles Bild?
    vorgerendert: (dim) => !!(vorFuer(dim) || {}).w,
    // Nur fuer tools/vorrendern: ein Uebersichtsbild (512 x 512 Bloecke) mit allem Eingebauten. Wirft, wenn etwas fehlt:
    // ein unvollstaendiges Bild darf nie als aktuell gelten. stand: { adresse, e, r, k } vom Kartenserver.
    async uebersichtMalen(dim, ux, uz, stand) {
      gk = { adresse: stand.adresse, e: stand.e, r: stand.r, dims: stand.k };
      const c = leinwand(1024), g = c.getContext("2d");
      // Nur das Eingebaute, sonst durchsichtig: Das Grundbild (hd/daten/.../u) liegt beim Anzeigen darunter.
      for (let tz = uz * 2; tz < uz * 2 + 2; tz++) {
        for (let tx = ux * 2; tx < ux * 2 + 2; tx++) {
          const name = `${tx}_${tz}`, stempel = (gk.dims[dim] || {})[name];
          if (!stempel) continue;
          const t = (await glieder(dim, name, stempel)) && (await datei(dim, tx, tz, null));
          if (!t || t.fehlt) throw new Error(`Kachel ${dim} ${name} fehlt`);
          const k = leinwand(512), x = (tx - ux * 2) * 512, y = (tz - uz * 2) * 512;
          if ((await ausBloecken(k.getContext("2d"), dim, tx * KANTE, tz * KANTE, KANTE, 2, null)) === "luecke") throw new Error(`Kachel ${dim} ${name} unvollstaendig`);
          g.clearRect(x, y, 512, 512);
          g.drawImage(k, x, y);
        }
      }
      return c;
    },
    // Liegen fuer jede Stelle dieser Karte Blockdaten vor?
    vollstaendig(meta, dim) {
      const d = info();
      if (!d || !d.dims[dim] || !window.DecompressionStream) return false;
      const e = istNether(dim) ? 8 : 1, t = d.dims[dim].t;
      for (let tz = Math.floor(meta.z0 / e / KANTE); tz * KANTE < (meta.z0 + meta.height) / e; tz++) {
        for (let tx = Math.floor(meta.x0 / e / KANTE); tx * KANTE < (meta.x0 + meta.width) / e; tx++) if (!t[`${tx}_${tz}`]) return false;
      }
      return true;
    },
    // meta: die Grundkarte (x0, z0, Breite, Hoehe in Karteneinheiten); im Nether sind 8 Einheiten ein Block.
    ebene(meta, dim, { maxZoom = 7, stand = null } = {}) {
      const d = info();
      // Die Hoehlenkarte (karte/hoehlen.js) hat keine Grundkarte: Sie kommt nur aus der geschuetzten Schicht.
      const unterErde = !stand && !!hoehle(dim);
      if (!d || (!unterErde && !d.dims[dim]) || !window.DecompressionStream || (stand && !(staende[stand] && staende[stand].dims[dim]))) return null;
      const einheit = istNether(dim) ? 8 : 1;
      const Ebene = L.GridLayer.extend({
        createTile(wo, fertig) {
          const feld = document.createElement("canvas");
          const massstab = 2 ** wo.z;
          const punkte = massstab * einheit;                        // Bildschirmpunkte je Block
          // Ganz nah sind es grosse, glatte Flaechen: da genuegt die einfache Aufloesung.
          const dpr = aufloesung(punkte);
          feld.width = feld.height = Math.round(256 * dpr);
          const auftrag = {
            dim, stand, breite: feld.width, s: punkte * dpr, fern: punkte * dpr <= 2, anzahl: 256 / punkte, z: wo.z,
            // Ganz weit draussen (unter Zoom -3) liegt die Grundkarte; die Blockkarte zeigt dort nur, was neuer ist.
            nurNeues: false,
            bx0: ((wo.x * 256) / massstab + meta.x0) / einheit,
            bz0: ((wo.y * 256) / massstab + meta.height + meta.z0) / einheit
          };
          if (punkte >= d.cell / 2) feld.style.imageRendering = "pixelated";
          feld.malauftrag = Object.assign({}, auftrag);
          const g = feld.getContext("2d");
          const alle = helfer();
          if (!alle.length) {
            malen(g, auftrag).then(() => fertig(null, feld), (e) => fertig(e, feld));
            return feld;
          }
          const bevorzugt = Math.abs(Math.floor(auftrag.bx0 / 512) + 7 * Math.floor(auftrag.bz0 / 512)) % alle.length;
          let beste = bevorzugt, wert = Infinity;
          for (let i = 0; i < alle.length; i++) {
            const hier = (auslastung.get(alle[i]) || 0) * 4 + (i === bevorzugt ? 0 : 1) + i / 100;
            if (hier < wert) { wert = hier; beste = i; }
          }
          feld.helfer = alle[beste];
          feld.fertig = fertig;
          auftragen(feld, false);
          return feld;
        }
      });
      const unterste = Math.log2(2 / einheit);
      // Auf ganze Chunks erweitern: Der Ausschnitt durch 8 endet im Nether mitten in einem Chunk, und die Reihe am Rand fehlte dann.
      const chunk = 16 * einheit, unten = (v) => Math.floor(v / chunk) * chunk, oben = (v) => Math.ceil(v / chunk) * chunk;
      const rahmen = L.latLngBounds([[meta.z0 + meta.height - oben(meta.z0 + meta.height), unten(meta.x0) - meta.x0],
        [meta.z0 + meta.height - unten(meta.z0), oben(meta.x0 + meta.width) - meta.x0]]);
      // Mitglieder (nur sie haben die geschuetzte Schicht) sehen auch, was ausserhalb der Grundkarte liegt: Der Ausschnitt
      // waechst um alle Kacheln des Bestands. Ohne sie bleibt es beim Rahmen. Wer was bekommt, entscheidet der Server.
      const bereich = () => {
        const b = L.latLngBounds(rahmen.getSouthWest(), rahmen.getNorthEast());
        if (stand || geheimAus || !gs) return b;
        const seite = KANTE * einheit;
        for (const d of echteDims(dim)) {
          for (const namen of [Object.keys(gs.dims[d] || {}), Object.keys(gk.dims[d] || {}), ueber.dims[d] ? [...ueber.dims[d].keys()] : []]) {
            for (const name of namen) {
              const [tx, tz] = name.split("_").map(Number);
              const x = tx * seite - meta.x0, y = meta.height + meta.z0 - tz * seite;
              b.extend([y, x]).extend([y - seite, x + seite]);
            }
          }
        }
        return b;
      };
      const ebene = new Ebene({
        tileSize: 256, minZoom: unterste - 12, maxZoom, maxNativeZoom: maxZoom, noWrap: true, keepBuffer: 1,
        bounds: bereich(), updateWhenZooming: false, zIndex: 100, className: "block-kacheln"
      });
      Object.assign(ebene, { stand, dim, einheit, meta });
      // Neuer Bestand, Anmelden, Abmelden: Waechst der Ausschnitt, kommen nur die neuen Kacheln dazu; wird er kleiner, alles neu.
      const nachfuehren = () => {
        const alt = ebene.options.bounds, neu = bereich();
        if (neu.equals(alt)) return;
        ebene.options.bounds = neu;
        if (ebene._map) { if (neu.contains(alt)) ebene._update(); else ebene.redraw(); }
        window.dispatchEvent(new Event("s26bereich"));
      };
      const meldungen = ["s26geschuetzt", "s26-kacheln-stand"];
      // Harte Pixel nur beim Vergroessern: Verkleinert liesse der Browser sonst ganze Bildspalten weg (fehlende Kanten, Flimmern).
      const glaetten = () => {
        const map = ebene._map, feld = map && ebene.getContainer();
        if (!feld) return;
        const zoom = map.getZoom(), stufe = Math.min(Math.round(zoom), maxZoom);
        feld.classList.toggle("glatt", (window.devicePixelRatio || 1) * 2 ** (zoom - stufe) < aufloesung(2 ** stufe * einheit) * 0.99);
      };
      if (!document.getElementById("block-glatt")) {
        const stil = document.createElement("style");
        stil.id = "block-glatt";
        stil.textContent = ".block-kacheln.glatt .leaflet-tile { image-rendering: auto !important; }";
        document.head.append(stil);
      }
      ebene.on("add", () => { meldungen.forEach((m) => window.addEventListener(m, nachfuehren)); nachfuehren(); window.dispatchEvent(new Event("s26bereich")); ebenen.add(ebene); ebene._map.on("zoomend", glaetten); glaetten(); setTimeout(livePruefen); setTimeout(leitungPruefen); });
      ebene.on("remove", () => { meldungen.forEach((m) => window.removeEventListener(m, nachfuehren)); ebenen.delete(ebene); if (ebene._map) ebene._map.off("zoomend", glaetten); setTimeout(leitungPruefen); });
      // Was nicht mehr gebraucht wird, muss der Helfer nicht mehr zeichnen.
      ebene.on("tileunload", ({ tile }) => {
        clearTimeout(tile.wartet);
        clearTimeout(tile.nachlegen);
        tile.nochmal = false;
        absagen(tile);
        // iOS Safari zaehlt auch entfernte Leinwaende mit, bis es irgendwann aufraeumt: den Speicher sofort freigeben.
        tile.width = tile.height = 0;
      });
      return ebene;
    }
  };
})();
