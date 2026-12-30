// Die Karte aus Blockdaten zeichnen (hd/daten/, geschrieben von mod_kacheln.py): Der Browser setzt das Bild selbst aus den
// Texturen zusammen, mit Relief und Schatten. Weit herausgezoomt kommen fertige Uebersichtsbilder.
// Gezeichnet wird in Hintergrund-Arbeitern (dieselbe Datei noch einmal als Worker), damit Schieben und Zoomen nicht stocken.
(() => {
  const ARBEITER = typeof window === "undefined";
  const SELBST = !ARBEITER && document.currentScript ? document.currentScript.src : "";
  // Was diese Datei nachlaedt, liegt daneben und bekommt ihren eigenen Stand mit (?v=, siehe functions/_buendel.js): nie eine alte
  // Rechnung zu neuem Code. Ohne Versionsnummern von Hand.
  const ICH = new URL((ARBEITER ? self.location.href : SELBST) || location.href);
  const daneben = (name) => new URL(name + ICH.search, ICH).href;
  // Beleuchtung, Blockseiten und Nachtlicht (licht.js) rechnen dasselbe wie die Mod. Der Helfer holt die Datei selbst; die Seite nur,
  // wenn sie ohne Helfer zeichnet (lichtHolen).
  const LICHT = daneben("licht.js");
  // Dazu die Rechnung mit den echten Blocksaeulen (saeulen.js).
  const SAEULEN = daneben("saeulen.js");
  if (ARBEITER) importScripts(LICHT, SAEULEN);
  let lichtLaeuft = null;
  const skript = (adresse) => new Promise((ok, fehler) => {
    const s = document.createElement("script");
    s.src = adresse;
    s.onload = ok;
    s.onerror = () => fehler(new Error(`${adresse} nicht zu laden`));
    document.head.append(s);
  });
  const lichtHolen = () => (globalThis.S26Licht && globalThis.S26Saeulen ? null
    : lichtLaeuft || (lichtLaeuft = Promise.all([skript(LICHT), skript(SAEULEN)]).catch((e) => { lichtLaeuft = null; throw e; })));
  // Nah herangezoomt zeichnet raum.js die Karte raeumlich (Netze und Bilder kommen aus den Helfern hier). Auch sie holt die Seite selbst.
  const raumHolen = () => {
    if (ARBEITER || !SELBST || window.S26Raum !== undefined) return;
    window.S26Raum = null;
    const s = document.createElement("script");
    s.src = daneben("raum.js");
    s.onload = () => { for (const e of [...ebenen]) if (!e.nacht && !e.spawn && !e.raum) raumPflegen(e); };
    document.head.append(s);
  };
  let daten = null, pfad = "", vorab = null;   // im Arbeiter: was die Seite in window.S26_BLOCKS und S26_VOR hat
  const staende = {};            // Wochenstaende der Zeitleiste: Datum -> { dims }
  const KANTE = 256, RAND = 24, RAUMRAND = 76, WASSER = 2, NETHER_DECKE = 120;   // Decke und Dach des Nethers liegen bei Y 123 bis 127
  const dateien = new Map(), bilder = new Map(), toene = new Map();
  let bildPunkte = 0, helferZahl = 1;   // belegte Bildpunkte in bilder; so viele Helfer teilen sich den Speicher

  // Handys und Tablets beenden eine Seite, die zu viel Speicher belegt (iOS Safari ab etwa 1 GB). Jeder Helfer haelt eigene
  // Kopien von Atlas, Daten und Bildern: darum dort wenige Helfer, kleine Speicher und kein Vorausladen.
  const GRENZEN = {
    rechner: { helfer: 10, uebersicht: 80e6, dateien: 16, glieder: 100, zellbilder: 800, toene: 6000, pixel: 4e6, holen: 8, voraus: true },
    tablet: { helfer: 3, uebersicht: 30e6, dateien: 10, glieder: 16, zellbilder: 300, toene: 3000, pixel: 1.5e6, holen: 6, voraus: false },
    handy: { helfer: 2, uebersicht: 16e6, dateien: 8, glieder: 10, zellbilder: 200, toene: 2000, pixel: 1e6, holen: 4, voraus: false }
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
          // Seitenansichten und die Namen der Grundkarte (geschrieben von texturen.mjs): Fehlen sie, gilt die Oberseite.
          const dazu = async (name) => { try { const a = await fetch(`${basis}${name}?v=${d.v}`); return a.ok ? await a.json() : null; } catch (e) { return null; } };
          const [bildAtlas, seiten, seitenbild, grund] = await Promise.all([bild(`${basis}atlas.png?v=${d.v}`), dazu("seiten.json"), bild(`${basis}seiten.png?v=${d.v}`), dazu("grund.json")]);
          bloeckeStand = Date.now();
          if (!bildAtlas || !Array.isArray(d.bloecke)) return null;
          bloecke = { ab: d.ab, cols: d.cols, cell: d.cell, liste: d.bloecke, bild: bildAtlas, namen: new Map(d.bloecke.map((b, i) => [b[0], i])),
            seiten: seiten && seitenbild ? { ...seiten, bild: seitenbild } : null, grund };
          seitentexturen.clear();
          leuchten.fill(255);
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
  // Die Formen der Bloecke, die keine ganzen sind (bloecke/modelle.json + modelle.png, geschrieben von texturen.mjs): dieselben Flaechen,
  // die die Karte im Spiel zeichnet. Nur die raeumliche Ansicht braucht sie; fehlen sie, gelten die Quader der Saeulen.
  let formen = null, formenLaeuft = null;
  function formenHolen() {
    if (!formenLaeuft) {
      formenLaeuft = (async () => {
        const basis = new URL("bloecke/", ARBEITER ? self.location.href : SELBST || location.href).href;
        try {
          const antwort = await holen(`${basis}modelle.json`, { cache: "no-cache" });
          if (!antwort.ok) return;
          const d = await antwort.json(), bogen = await bild(`${basis}modelle.png?v=${d.v}`);
          if (!bogen) throw new Error("modelle.png fehlt");
          const c = flaeche(bogen.width, bogen.height), g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(bogen, 0, 0);
          formen = { ...d, punkte: g.getImageData(0, 0, bogen.width, bogen.height).data, breite: bogen.width, fertig: new Map() };
        } catch (e) {
          formenLaeuft = null;   // kein Netz: beim naechsten Stueck wieder
        }
      })();
    }
    return formenLaeuft;
  }
  // Das Modell einer Blockart aus den Saeulen (Name und Quader), oder null.
  function modellFuer(art) {
    if (!formen) return null;
    let da = formen.fertig.get(art);
    if (da === undefined) {
      const i = formen.arten[`${art.name}|${art.quader.flat().join(",")}`], m = i === undefined ? null : formen.modelle[i];
      formen.fertig.set(art, (da = m ? { versetzt: m[0], sinkt: m[1], flaechen: m[2].map((n) => formen.flaechen[n]) } : null));
    }
    return da;
  }
  // Bild i der Formen mit k x k Punkten nach z, mit dem Biomton multipliziert.
  function formbild(z, k, i, farbe) {
    const { punkte, breite, cell, cols } = formen, x0 = (i % cols) * cell, y0 = Math.floor(i / cols) * cell;
    const r = (farbe >> 16) & 255, g = (farbe >> 8) & 255, b = farbe & 255;
    for (let y = 0; y < k; y++) {
      for (let x = 0; x < k; x++) {
        const von = ((y0 + Math.floor(((y + 0.5) * cell) / k)) * breite + x0 + Math.floor(((x + 0.5) * cell) / k)) * 4, q = (y * k + x) * 4;
        z[q] = (punkte[von] * r) / 255; z[q + 1] = (punkte[von + 1] * g) / 255; z[q + 2] = (punkte[von + 2] * b) / 255; z[q + 3] = punkte[von + 3];
      }
    }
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
    const eigen = ueber.tex.get(nummer) || gkTex.get(nummer) || slTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) {
      if (!bloecke || i >= bloecke.liste.length) { bloeckeLuecke = true; return [grau(), 0, 0]; }
      return [bloecke.bild, (i % bloecke.cols) * bloecke.cell, Math.floor(i / bloecke.cols) * bloecke.cell];
    }
    return [eigen && eigen.bild ? eigen.bild : grau(), 0, 0];
  }
  function flagge(nummer) {
    if (nummer < BLOCK_AB) return info().flags[nummer];
    const eigen = ueber.tex.get(nummer) || gkTex.get(nummer) || slTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) return bloecke && i < bloecke.liste.length ? bloecke.liste[i][1] : 1;
    return eigen ? eigen.flags : 1;
  }

  // Name des Blocks zu dieser Nummer, oder null. Die Nummern der Grundkarte stehen in grund.json (nur fuer ihren Atlas).
  function blockname(nummer) {
    if (nummer < BLOCK_AB) return (bloecke && bloecke.grund && bloecke.grund.atlas === info().atlas && bloecke.grund.namen[nummer]) || null;
    const eigen = ueber.tex.get(nummer) || gkTex.get(nummer) || slTex.get(nummer);
    if (eigen) return eigen.name || null;
    const b = bloecke && bloecke.liste[nummer - BLOCK_AB];
    return b ? b[0] : null;
  }
  // Wie hell ein Block nachts leuchtet, je Nummer gemerkt (255: noch nicht nachgesehen).
  const leuchten = new Uint8Array(65536).fill(255);
  const leuchtet = (nummer) => (leuchten[nummer] !== 255 ? leuchten[nummer] : (leuchten[nummer] = S26Licht.leuchtet(blockname(nummer))));
  // Die Seite eines Blocks mit k x k Bildpunkten: Farben, je Bildpunkt der Anteil der Biomfarbe und ob darunter Erde kommt.
  // Ohne eigenes Bild sieht sie aus wie die Oberseite (Stein, Bretter).
  const seitentexturen = new Map();
  let seitenPunkte = 0;
  function seitentextur(nummer, k, name = blockname(nummer)) {
    const schluessel = `${name || nummer}/${k}`;
    let da = seitentexturen.get(schluessel);
    if (da) return da;
    const s = bloecke && bloecke.seiten, i = s && name ? s.seiten[name] : undefined;
    const anteil = new Float32Array(k * k);
    let farben;
    if (i === undefined) {
      farben = pixelTextur(nummer, 0xffffff, k).daten;
      anteil.fill(1);
    } else {
      farben = ausschnitt(s.bild, (i % s.cols) * s.cell, Math.floor(i / s.cols) * s.cell, k, s.cell);
      for (let q = 0; q < anteil.length; q++) anteil[q] = Math.max(0, Math.min(1, (255 - farben[q * 4 + 3]) / 55));   // 200: Biomfarbe, 255: keine
    }
    if ((seitenPunkte += k * k) > 1e6) { seitentexturen.clear(); seitenPunkte = k * k; }
    seitentexturen.set(schluessel, (da = { farben, anteil, erde: i !== undefined && S26Licht.erde(name) }));
    return da;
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
  // Zeitstrahl (server-karte/src/zeitstrahl.js): Ein Stand ist der Grundstand der Woche und darueber die Stunden seither.
  const zeitstand = (stand) => (stand && staende[stand] && staende[stand].zeit) || null;
  function glieder(dim, name, v, stand = null, geschuetzt = false) {
    const z = zeitstand(stand);
    if (z) {
      const [w, ...stunden] = (z[dim] && z[dim][name]) || [0];
      const basisAdresse = staende[stand].basis;
      const wege = [...(w ? [`${basisAdresse}w/${dim}/${name}/${w}`] : []), ...stunden.map((h) => `${basisAdresse}s/${dim}/${name}/${h}`)];
      return Promise.all(wege.map((adresse) => merken(gkGlieder, adresse, grenzen.glieder, () => gliederLaden(gkGlieder, adresse, {}))))
        .then((listen) => (listen.every(Boolean) ? listen.flat() : null));
    }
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
    return merken(speicher, adresse, grenzen.glieder, () =>
      gliederLaden(speicher, adresse, geschuetzt ? { cache: "no-store", headers: { Authorization: "Bearer " + q.ausweis } } : q.ausweis ? { headers: { Authorization: "Bearer " + q.ausweis } } : {}));
  }

  async function gliederLaden(speicher, adresse, wie) {
      try {
        const antwort = await holen(adresse, wie);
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
    const d = (stand && !zeitstand(stand) ? staende[stand] : info()).dims;
    return (d && d[dim]) || { t: {}, u: {} };   // Unbekannte Dimension (z. B. neue Weltdimension): nur Gemeinschaftsdaten
  };

  // ---------- Blocksaeulen: die echten Bloecke mit freier Seite, je Gegend 128 x 128 Bloecke (server-karte/src/saeulen.js) ----------
  // sl: { adresse, ausweis, dims: { Dimension: { "rx_rz": [Stand aussen, Stand innen] } } }. Innen (Raeume, Hoehlen) kennt nur, wer Mitglied ist.
  let sl = null;
  const slGegenden = new Map(), slTex = new Map(), slNummern = new Map();
  const SAEULEN_TEX = 60000;             // Nummern fuer Bloecke, die nur in Saeulen stehen und nicht im Block-Atlas
  function slNummer(art) {
    const i = bloecke ? bloecke.namen.get(art.name) : undefined;
    if (i !== undefined) return BLOCK_AB + i;
    let nr = slNummern.get(art.name);
    if (nr === undefined) {
      nr = Math.min(65535, SAEULEN_TEX + slNummern.size);
      slNummern.set(art.name, nr);
      slTex.set(nr, { flags: art.flags, bild: farbflaeche(art.farbe), name: art.name });
    }
    return nr;
  }
  // Alle Chunks einer Gegend: Stelle -> [aussen, innen]. null: gerade nicht zu bekommen.
  function gegend(dim, rx, rz) {
    const v = sl && sl.dims[dim] && sl.dims[dim][`${rx}_${rz}`];
    if (!v) return Promise.resolve(new Map());
    const adresse = `${sl.adresse}${dim}/${rx}_${rz}?v=${v[0]}.${v[1]}`, ausweis = sl.ausweis;
    return merken(slGegenden, adresse + (ausweis ? "#" : ""), grenzen.dateien * 2, async () => {
      try {
        const a = await holen(adresse, ausweis ? { headers: { Authorization: "Bearer " + ausweis } } : {});
        if (a.status === 404) return new Map();
        if (!a.ok) throw new Error(a.status);
        const alles = await a.arrayBuffer(), sicht = new DataView(alles), warten = [], aus = new Map();
        for (let o = 0; o + 6 <= alles.byteLength;) {
          const stelle = sicht.getUint8(o), art = sicht.getUint8(o + 1), laenge = sicht.getUint32(o + 2, true), roh = alles.slice(o + 6, o + 6 + laenge);
          warten.push(entpacken(roh).then((b) => { const c = S26Saeulen.lesen(b); if (!c) return; const p = aus.get(stelle) || [null, null]; p[art] = c; aus.set(stelle, p); }, () => {}));
          o += 6 + laenge;
        }
        await Promise.all(warten);
        return aus;
      } catch (e) {
        return null;   // merken() vergisst es wieder
      }
    });
  }
  // Die Gegenden unter einer Flaeche: { saeule(x, z): Stuecke oder null, innen(x, z): Raeume dort bekannt?, luecke }.
  const slOhne = (dim, stand) => !sl || stand || istNether(dim) || !sl.dims[dim];
  async function saeulenHolen(dim, bx0, bz0, anzahl, stand) {
    const leer = { saeule: () => null, innen: () => false, luecke: false };
    if (slOhne(dim, stand)) return leer;
    const da = new Map(), warten = [];
    for (let rz = bz0 >> 7; rz <= (bz0 + anzahl - 1) >> 7; rz++) for (let rx = bx0 >> 7; rx <= (bx0 + anzahl - 1) >> 7; rx++) {
      warten.push(gegend(dim, rx, rz).then((g) => { if (g) da.set(`${rx}_${rz}`, g); else leer.luecke = true; }));
    }
    await Promise.all(warten);
    let letzterX = NaN, letzterZ = NaN, chunk;
    const bei = (x, z) => {
      const cx = x >> 4, cz = z >> 4;
      if (cx !== letzterX || cz !== letzterZ) { letzterX = cx; letzterZ = cz; chunk = da.get(`${cx >> 3}_${cz >> 3}`)?.get((cz & 7) * 8 + (cx & 7)); }
      return chunk;
    };
    return {
      saeule(x, z) {
        const c = bei(x, z), s = c ? S26Saeulen.zusammen(S26Saeulen.saeule(c[0], x, z), S26Saeulen.saeule(c[1], x, z)) : null;
        return s && ausblenden.length ? s.filter((r) => !verborgen(r.art.name)) : s;
      },
      innen: (x, z) => !!bei(x, z)?.[1], luecke: leer.luecke
    };
  }

  // ---------- Aufgeschnitten: eine gedachte Dimension "…overworld_h@Y" ----------
  // Je Spalte das Oberste auf oder unter der Hoehe Y: die Oberflaeche, wo sie tiefer liegt, sonst was die Blocksaeulen dort kennen (Wand,
  // Zimmerboden, Hoehle), sonst die Boeden der Hoehlenkarte, sonst nichts (wie Unerforschtes). Deren Abschnitte (server-karte/src/hoehlen.js, in der Mod
  // share/core/Caves.java) tragen je Spalte bis zu drei Boeden, den hoechsten zuerst.
  const HOEHLE = /(^|_)overworld_h@(-?\d+)$/;
  const ABSCHNITTE = [["d", 60], ["a", 20], ["b", -20], ["c", -64]];   // Name und unterste Hoehe, der oberste zuerst
  function hoehle(dim) {
    const m = HOEHLE.exec(dim);
    if (!m) return null;
    const y = Number(m[2]), stamm = dim.slice(0, dim.lastIndexOf("@"));
    return { y, oben: stamm.slice(0, -2), dims: ABSCHNITTE.filter(([, ab]) => ab <= y).map(([name]) => stamm + name) };
  }
  const echteDims = (dim) => { const h = hoehle(dim); return h ? [h.oben, ...h.dims] : [dim]; };
  const grunddim = (dim) => hoehle(dim)?.oben || dim;

  function hoehlendatei({ y, oben, dims }, dim, tx, tz, fein) {
    const name = `${tx}_${tz}`;
    const marken = [oben, ...dims].map((d) => `${verzeichnis(d).t[name] || 0}.${ueber.dims[d]?.get(name)?.rev || 0}.${gk.dims[d]?.[name] || 0}.${geschuetztStand(d, name)}`);
    if (marken.every((m) => m === "0.0.0.0")) return Promise.resolve(null);
    // Weit herausgezoomt lohnen die Saeulen nicht: Dort sind Zimmer ohnehin nicht zu sehen.
    const gegenden = fein && !slOhne(oben) ? [0, 1, 2, 3].map((i) => (sl.dims[oben][`${tx * 2 + (i & 1)}_${tz * 2 + (i >> 1)}`] || [0]).join(".")) : [];
    const schluessel = `${dim}/${name}#${gk.e}.${gs?.e || 0}#${marken}#${gegenden}`;
    return merken(dateien, schluessel, grenzen.dateien, async () => {
      // Ob ein Block durchsichtig ist, steht in den Blocklisten: erst sie, dann zusammensetzen.
      await Promise.all([lichtHolen(), atlasHolen(), bloeckeHolen()]);
      const [oberst, saeulen, ...teile] = await Promise.all([datei(oben, tx, tz, null), gegenden.length ? saeulenHolen(oben, tx * KANTE, tz * KANTE, KANTE) : null, ...dims.map((d) => datei(d, tx, tz, null))]);
      const E = KANTE * KANTE, neu = { id: new Uint16Array(3 * E), h: new Int16Array(3 * E), c: new Uint32Array(3 * E) };
      if (saeulen?.luecke || [oberst, ...teile].some((t) => t && t.fehlt)) { dateien.delete(schluessel); neu.fehlt = true; }
      const ungesehen = new Uint8Array(E);   // Fels, in den niemand gesehen hat: bleibt leer
      for (let i = 0; i < E; i++) {
        let durchsichtig = 0;
        const legen = (nummer, h, c, deckt) => {
          if (!deckt && durchsichtig === 2) return;
          const ziel = (deckt ? 2 : durchsichtig++) * E + i;
          neu.id[ziel] = nummer; neu.h[ziel] = h; neu.c[ziel] = c;
        };
        // Alles einer Datei bis Y; wahr, wenn ein Boden dabei war. Die Schichten stehen von oben nach unten.
        const aus = (t, mitObersten) => {
          let boden = false;
          for (let e = 0; e < 3 && !boden; e++) {
            const q = e * E + i, nummer = t.id[q];
            if (!nummer || t.h[q] > y) continue;
            boden = !!(flagge(nummer) & 1) || (mitObersten && e === 2);
            legen(nummer, t.h[q], t.c[q], boden);
          }
          return boden;
        };
        if (oberst) {
          let tiefstes = NaN;
          for (let e = 2; e >= 0; e--) if (oberst.id[e * E + i]) { tiefstes = oberst.h[e * E + i]; break; }
          if (tiefstes <= y) { aus(oberst, true); continue; }
          if (tiefstes !== tiefstes && !teile.some((t) => t && t.id[i] | t.id[E + i] | t.id[2 * E + i])) continue;
        }
        const x = tx * KANTE + (i & 255), z = tz * KANTE + (i >> 8), s = saeulen && saeulen.saeule(x, z);
        let fertig = false;
        if (s) {
          if (S26Saeulen.schnitt(s, y) !== "fels") {
            for (const r of S26Saeulen.bis(s, y)) {
              if (!(r.seiten & S26Saeulen.OBEN)) continue;
              const deckt = !!(r.art.flags & 1);
              legen(slNummer(r.art), r.oben, r.ton < 0 ? 0xffffff : r.ton, deckt);
              if (deckt) { fertig = true; break; }
            }
          } else if (saeulen.innen(x, z)) { fertig = true; ungesehen[i] = 1; }
        }
        if (!fertig) { durchsichtig = 0; for (let e = 0; e < 3; e++) neu.id[e * E + i] = 0; for (const t of teile) if (t && aus(t, false)) { fertig = true; break; } }
        if (!fertig && oberst) { for (let e = 0; e < 3; e++) neu.id[e * E + i] = 0; ungesehen[i] = 1; }
      }
      // Den Eckstein eines Zimmers sieht von innen niemand: Er ist, was die Waende daneben sind.
      const wandDa = (j) => !ungesehen[j] && neu.id[2 * E + j] && neu.h[2 * E + j] === y;
      for (let i = KANTE; i < E - KANTE; i++) {
        if (!ungesehen[i] || !(i % KANTE) || i % KANTE === KANTE - 1) continue;
        for (const [dx, dz] of [[-1, -KANTE], [1, -KANTE], [-1, KANTE], [1, KANTE]]) {
          const raum = 2 * E + i + dx + dz;
          if (!wandDa(i + dx) || !wandDa(i + dz) || ungesehen[i + dx + dz] || !neu.id[raum] || neu.h[raum] >= y) continue;
          neu.id[2 * E + i] = neu.id[2 * E + i + dx]; neu.c[2 * E + i] = neu.c[2 * E + i + dx]; neu.h[2 * E + i] = y;
          break;
        }
      }
      return neu;
    });
  }

  // ---------- Vom Kartenbesitzer ausgeblendete Blockgruppen (verwalten.html): nur das Bild, die Daten bleiben ----------
  const GRUPPEN = {
    chests: /(chest|barrel|shulker_box)$/, signs: /_sign$/, banners: /_banner$/, heads: /(?<!piston)(_head|_skull)$/,
    switches: /(_button|_pressure_plate|:lever|tripwire|tripwire_hook)$/,
  };
  let ausblenden = [];
  const verborgen = (name) => { const kurz = name && name.split("/")[0]; return !!kurz && ausblenden.some((r) => r.test(kurz)); };
  const gruppenSetzen = (liste) => { ausblenden = (liste || []).map((g) => GRUPPEN[g]).filter(Boolean); };

  function datei(dim, tx, tz, stand, fein = true) {
    const roh = dateiMitAllem(dim, tx, tz, stand, fein);
    if (!ausblenden.length) return roh;
    return roh.then(async (t) => {
      if (!t) return t;
      await bloeckeHolen();
      const neu = { ...t, id: t.id.slice() }, id = neu.id;
      const urteil = new Uint8Array(65536);   // je Blocknummer nur einmal nachsehen: 1 bleibt, 2 ausgeblendet
      for (let i = 0; i < id.length; i++) {
        const n = id[i];
        if (n && (urteil[n] || (urteil[n] = verborgen(blockname(n)) ? 2 : 1)) === 2) id[i] = 0;
      }
      return neu;
    });
  }

  function dateiMitAllem(dim, tx, tz, stand, fein) {
    const unterErde = !stand && hoehle(dim);
    if (unterErde) return hoehlendatei(unterErde, dim, tx, tz, fein);
    const v = verzeichnis(dim, stand).t[`${tx}_${tz}`];
    const z = zeitstand(stand);
    if (z) {
      const unten = v ? rohdatei(dim, tx, tz, null, v) : Promise.resolve(null);
      return z[dim] && z[dim][`${tx}_${tz}`] ? eingebaut(dim, tx, tz, v, 1, unten, stand) : unten;
    }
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
  const kleineAtlanten = new WeakMap(), texturMessung = { atlas: 0 };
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
  // Die Bildpunkte einer Zelle des Atlas mit k x k Punkten: verkleinert gemittelt, vergroessert mit harten Pixeln.
  function ausschnitt(bogen, qx, qy, k, zelle) {
    const klein = Math.min(k, zelle), mass = zelle / klein, stufe = kleinerAtlas(bogen, klein, zelle);
    if (!stufe.daten) {   // volle Groesse: nur die eine Zelle auslesen
      const g = leinwand(zelle).getContext("2d", { willReadFrequently: true });
      g.drawImage(bogen, qx, qy, zelle, zelle, 0, 0, zelle, zelle);
      stufe.zelle = g.getImageData(0, 0, zelle, zelle).data;
    }
    const von = stufe.daten || stufe.zelle, breite = stufe.daten ? stufe.bild.width : zelle;
    const sx = stufe.daten ? qx / mass : 0, sy = stufe.daten ? qy / mass : 0, daten = new Uint8ClampedArray(k * k * 4);
    for (let y = 0; y < k; y++) {
      for (let x = 0; x < k; x++) {
        const o = ((sy + Math.floor((y * klein) / k)) * breite + sx + Math.floor((x * klein) / k)) * 4, q = (y * k + x) * 4;
        daten[q] = von[o]; daten[q + 1] = von[o + 1]; daten[q + 2] = von[o + 2]; daten[q + 3] = von[o + 3];
      }
    }
    return daten;
  }

  // Begrenzt nach Bildpunkten: Eine Textur hat je nach Zoom 16 bis 16384 davon.
  const pixeltexturen = new Map();
  let pixelPunkte = 0;
  let letztePixelTexturSchluessel = -1, letztePixelTextur = null;
  function pixeltexturenLeeren() {
    pixeltexturen.clear();
    pixelPunkte = 0;
    seitentexturen.clear();
    seitenPunkte = 0;
    leuchten.fill(255);
    letztePixelTexturSchluessel = -1;
    letztePixelTextur = null;
  }
  function pixelTextur(nummer, farbe, kante) {
    const schluessel = (nummer * 0x1000000 + farbe) * 256 + kante;
    if (schluessel === letztePixelTexturSchluessel) return letztePixelTextur;
    let eintrag = pixeltexturen.get(schluessel);
    if (eintrag) {
      letztePixelTexturSchluessel = schluessel;
      letztePixelTextur = eintrag;
      return eintrag;
    }
    eintrag = (() => {
      const [bogen, qx, qy] = quelle(nummer), daten = ausschnitt(bogen, qx, qy, kante, info().cell);
      if (farbe !== 0xffffff) {
        const r = (farbe >> 16) & 255, gr = (farbe >> 8) & 255, b = farbe & 255;
        for (let i = 0; i < daten.length; i += 4) {
          // Nur malnehmen, auch bei Halbdurchsichtigem: sonst waere Wasser heller als in der Mod (ImageRenderer.java). Bis 2 Bildpunkte
          // je Block bleibt der alte Ton, denn dort liegen die Stuecke neben den fertigen Uebersichtsbildern.
          const a = kante > 2 ? 1 : daten[i + 3] / 255;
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
    pixelPunkte += kante * kante;
    for (const [alt, e] of pixeltexturen) {
      if (pixelPunkte <= grenzen.pixel) break;
      pixeltexturen.delete(alt);
      pixelPunkte -= e.u32.length;
    }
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
    if (farbe !== 0xffffff || !(flagge(nummer) & 4) || (blockname(nummer) || "").includes("pale_oak")) return farbe;   // Blasseiche ist wirklich grau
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
  function dateienHolen(dim, bx0, bz0, anzahl, stand, s = 1) {
    const x1 = Math.floor(bx0), z1 = Math.floor(bz0), x2 = Math.ceil(bx0 + anzahl), z2 = Math.ceil(bz0 + anzahl);
    const da = new Map(), laden = [];
    let fehlt = false;
    // Vergroebert (s < 1) zaehlt der Rand in groben Feldern. Nach Osten und Sueden braucht nur das Gelaende ein paar Bloecke.
    const mal = s < 1 ? Math.min(2, Math.floor(1 / s)) : 1;
    for (let tz = (z1 - RAND * mal) >> 8; tz <= (z2 + RING * mal) >> 8; tz++) {
      for (let tx = (x1 - RAND * mal) >> 8; tx <= (x2 + RING * mal) >> 8; tx++) {
        const name = `${tx}_${tz}`;
        const erwartet = !stand && echteDims(dim).some((d) => verzeichnis(d).t[name] || (gk.dims[d] && gk.dims[d][name]) || geschuetztStand(d, name));
        laden.push(datei(dim, tx, tz, stand, s >= 1).then((t) => {
          if (t) da.set(name, t);
          if (erwartet && (!t || t.fehlt)) fehlt = true;
        }));
      }
    }
    return { da, laden, luecke: () => fehlt };
  }

  const RING = 16;   // so weit nach Osten und Sueden: das Gelaende (licht.js, FELD) und das Licht einer Fackel daneben

  // Atlas, Blockliste und die Daten unter einer Flaeche. Zurueck: false, wenn das Bild nicht mehr gebraucht wird, "luecke", wenn
  // etwas nicht zu laden war, null, wenn es dort nichts gibt, sonst { teil(x, z), luecke() }.
  async function blockdaten(dim, bx0, bz0, anzahl, s, stand, pause, mess) {
    const datenT = Date.now();
    await lichtHolen();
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
    const { da, laden, luecke } = dateienHolen(dim, bx0, bz0, anzahl, stand, s);
    if (!stand && ueber.laden.length) laden.push(...ueber.laden);
    if (!(await pause())) return false;
    const alles = Promise.all(laden);
    for (;;) {
      const fertig = await Promise.race([alles.then(() => true), new Promise((r) => setTimeout(() => r(false), 25))]);
      if (fertig) break;
      if (!(await pause())) return false;
    }
    if (mess) mess.daten = (mess.daten || 0) + Date.now() - datenT;
    if (!da.size) return luecke() ? "luecke" : null;

    let letzte = null, letzterX = NaN, letzterZ = NaN;
    const teil = (x, z) => {
      const tx = x >> 8, tz = z >> 8;
      if (tx !== letzterX || tz !== letzterZ) { letzterX = tx; letzterZ = tz; letzte = da.get(`${tx}_${tz}`); }
      return letzte;
    };
    return { teil, luecke };
  }
  const EBENE = KANTE * KANTE, platzIn = (x, z) => (z & 255) * KANTE + (x & 255);
  // Hoehe der Oberflaeche einer Saeule: Wasser oben, sonst der unterste Block; NaN: unbekannt.
  function oberflaeche(teil, x, z) {
    const t = teil(x, z);
    if (!t) return NaN;
    const q = platzIn(x, z);
    if (t.id[q] && flagge(t.id[q]) & WASSER) return t.h[q];
    for (let e = 2; e >= 0; e--) if (t.id[e * EBENE + q]) return t.h[e * EBENE + q];
    return NaN;
  }

  // Staerke der Schlagschatten, wenn die Bloecke einzeln gezeichnet werden: wie voreingestellt in der Mod (Settings.java). Die fertigen
  // Uebersichtsbilder weiter draussen haben ihre eigene (shadow im Verzeichnis der Grundkarte).
  const SCHATTEN_NAH = 40;
  // Zurueck: false, wenn das Bild nicht mehr gebraucht wird; "luecke", wenn etwas nicht zu laden war.
  async function ausBloecken(g, dim, bx0, bz0, anzahl, s, stand, pause = async () => true, mess = null, weglassen = null, sonne = 0, nurWasser = null) {
    const da = await blockdaten(dim, bx0, bz0, anzahl, s, stand, pause, mess);
    if (!da || da === "luecke") return da === null ? true : da;
    const { teil, luecke } = da, d = info(), stelle = platzIn;
    const x1 = Math.floor(bx0), z1 = Math.floor(bz0), x2 = Math.ceil(bx0 + anzahl), z2 = Math.ceil(bz0 + anzahl);
    const flz = new Uint8Array(65536).fill(255);
    const fl = (n) => { const f = flz[n]; return f !== 255 ? f : (flz[n] = flagge(n)); };
    // Unter einem Bildpunkt je Block bekaeme nur jeder zweite, vierte ... Block ueberhaupt einen: die anderen gar nicht erst rechnen.
    const schritt = s < 1 ? Math.max(1, Math.floor(1 / s)) : 1;
    // Oberflaeche je Saeule: Wasser oben, sonst der unterste Block. Vergroebert (schritt > 1) zaehlen die Hoehen geteilt durch
    // die Wurzel des Schritts, dann stimmt dieselbe Rechnung in Bildpunkten.
    const wurzel = Math.sqrt(schritt), umlauf = S26Licht.rand(d.shadowLength);
    const nx = Math.ceil((x2 - x1) / schritt), nz = Math.ceil((z2 - z1) / schritt);
    const hw = nx + 2 * umlauf, hh = nz + 2 * umlauf;
    const hoehen = new Float32Array(hw * hh);
    for (let j = 0; j < hh; j++) {
      const z = z1 + (j - umlauf) * schritt;
      for (let i = 0; i < hw; i++) {
        const x = x1 + (i - umlauf) * schritt, spiegel = nurWasser ? nurWasser(x, z) : NaN;
        hoehen[j * hw + i] = (spiegel === spiegel ? spiegel : oberflaeche(teil, x, z)) / wurzel;
      }
    }
    // Gezeichnet wird in ein Feld aus ganzen Bloecken mit k Bildpunkten je Block (bzw. je Schritt), am Ende auf die Leinwand.
    const k = Math.max(1, Math.round(s * schritt)), breite = nx * k, zielbild = new ImageData(breite, nz * k), ziel = zielbild.data;
    const ziel32 = new Uint32Array(ziel.buffer, ziel.byteOffset, ziel.length / 4);
    const licht = S26Licht.beleuchtung(hoehen, hw, k > 2 ? SCHATTEN_NAH : d.shadow, d.shadowLength, schritt, k, sonne), kante = k > 1 ? Math.max(1 / k, 0.09) : 0;
    const anteile = [1, 1, 1];
    const nah = k > 2;   // bis 2 Bildpunkte sehen die fertigen Uebersichtsbilder daneben genauso aus
    const lochen = new Map(), fuellen = new Map();
    let naechstePause = 0;
    for (let j = 0; j < nz; j++) {
      const z = z1 + j * schritt, py = j * k;
      if (performance.now() >= naechstePause) {
        if (!(await pause())) return false;
        naechstePause = performance.now() + 25;
      }
      for (let n = 0; n < nx; n++) {
        const x = x1 + n * schritt, px = n * k, t = teil(x, z);
        if (!t) continue;
        const i = stelle(x, z), q = (j + umlauf) * hw + n + umlauf, h0 = hoehen[q];
        // Der Nether der Karte ist immer die Decke (oberste Schicht von oben). Alte Staende aus einer Ebene darunter (Boden ab Y) liegen tief: weglassen.
        if (istNether(dim) && !stand && h0 * wurzel < NETHER_DECKE) continue;
        const flach = k <= 2 || (k <= FLACH_BIS && gleichfoermig(teil, x, z));
        // In der raeumlichen Ansicht liegt der Grund als echte Bloecke darunter: Hier nur das Wasser, durchscheinend.
        const blossWasser = !!nurWasser && nurWasser(x, z) === h0;
        let gezeichnet = false;
        for (let e = 2; e >= 0; e--) {
          const nummer = t.id[e * EBENE + i];
          if (blossWasser && !(nummer && fl(nummer) & WASSER)) continue;
          if (!nummer || (weglassen && e < 2 && weglassen(x, z, t.h[e * EBENE + i]))) continue;
          let deckt = 1;
          if (fl(nummer) & WASSER) {
            // Bis zum Grund, nicht nur bis zur Pflanze im Wasser: sonst waere das Wasser dort heller als ringsum.
            let tiefe = 6;
            for (let u = 2; u > e; u--) {
              if (t.id[u * EBENE + i]) { tiefe = Math.max(1, t.h[e * EBENE + i] - t.h[u * EBENE + i]); break; }
            }
            if (gezeichnet) farbeLegen(ziel, breite, px, py, k, 0, 0, 0, 1 - Math.max(0.4, Math.pow(0.94, tiefe)));
            deckt = 0.85 + (0.1 * Math.min(tiefe, 16)) / 16;   // wie in der Mod (core/ImageRenderer.java): auch flaches Wasser ist kraeftig blau
          }
          const roh = laubfarbe(nummer, t.c[e * EBENE + i]), farbe = nah ? gemischt(teil, x, z, e, nummer, roh) : roh;
          if (e === 2 && !(fl(nummer) & WASSER) && hatLoecher(nummer)) {
            const lk = nummer * 0x1000000 + farbe;
            let grund = lochen.get(lk);
            if (grund === undefined) lochen.set(lk, (grund = lochfarbe(nummer, farbe)));
            if (grund) {
              const [r, gr, b] = rgbZerlegen(grund);
              farbeLegen(ziel, breite, px, py, k, r, gr, b, 1);
            }
          }
          if (flach) {   // ein, zwei Bildpunkte je Block oder eine grosse gleiche Flaeche: Durchschnittsfarbe statt Textur
            const fk = nummer * 0x1000000 + farbe;
            let f = fuellen.get(fk);
            if (f === undefined) {
              if (nah) f = flachton(nummer, farbe);
              else {
                const m = mittel(nummer);
                f = [m[0] * ((farbe >> 16) & 255), m[1] * ((farbe >> 8) & 255), m[2] * (farbe & 255), m[3]];
              }
              fuellen.set(fk, f);
            }
            farbeLegen(ziel, breite, px, py, k, f[0], f[1], f[2], f[3] * deckt);
          } else bildLegen(ziel, ziel32, breite, px, py, k, pixelTextur(nummer, farbe, k), deckt);
          gezeichnet = true;
        }
        if (!gezeichnet || h0 !== h0) continue;
        licht.at(q, blossWasser || !!(t.id[i] && fl(t.id[i]) & WASSER), k > 1);
        const gleich = k === 1 || licht.gleich();
        if (gleich) S26Licht.anteile(licht.licht(0.5, 0.5, kante), licht.schatten(0.5, 0.5), anteile);
        if (!gleich || Math.abs(anteile[0] - 1) > 0.002 || Math.abs(anteile[1] - 1) > 0.002 || Math.abs(anteile[2] - 1) > 0.002) {
          for (let b = 0; b < k; b++) {
            let o = ((py + b) * breite + px) * 4;
            for (let a = 0; a < k; a++, o += 4) {
              if (!gleich) {
                const u = (a + 0.5) / k, v = (b + 0.5) / k;
                S26Licht.anteile(licht.licht(u, v, kante), licht.schatten(u, v), anteile);
              }
              ziel[o] = S26Licht.beleuchtet(ziel[o], anteile[0]);
              ziel[o + 1] = S26Licht.beleuchtet(ziel[o + 1], anteile[1]);
              ziel[o + 2] = S26Licht.beleuchtet(ziel[o + 2], anteile[2]);
            }
          }
        }
      }
    }
    g.putImageData(zielbild, Math.round((x1 - bx0) * s), Math.round((z1 - bz0) * s));
    return luecke() ? "luecke" : true;
  }

  // ---------- Raum: ein Stueck der Karte als Netz mit Bildern, fuers nahe Heranzoomen (gezeichnet in raum.js) ----------
  // Wo Blocksaeulen da sind, stehen die echten Bloecke (saeulen.js netz()), sonst wird der oberste Block nach unten verlaengert (licht.js
  // netz()). Das flache Bild traegt die Oberflaeche (n x n Bloecke mit k Bildpunkten), die Kacheln alles andere: je Block und Seite ein Bild.
  // Zurueck: false (nicht mehr gebraucht) oder { bild, ecken, zahl, durch, kacheln, luecke … }; bild null: Hier gibt es nichts.
  const RAUMZAHL = 9;   // Zahlen je Ecke, siehe saeulen.js
  const KACHELN_HOECHSTENS = 250;   // so viele Bilder uebereinander kann jede Grafikkarte
  const DURCHSICHTIG = /glass|(^|:|_)ice$|slime_block|honey_block/;
  async function raumstueck(a, pause, mess) {
    const { dim, bx0, bz0, anzahl: n, k, stand } = a, m = S26Licht.RAUM_RAND, w = n + 2 * m, unter = !stand && hoehle(dim), basisdim = unter ? unter.oben : dim;
    const [da, grundda, saeulen] = await Promise.all([blockdaten(dim, bx0 - m, bz0 - m, w, 1, stand, pause, mess),
      unter ? blockdaten(basisdim, bx0 - m, bz0 - m, w, 1, stand, pause, null) : null, saeulenHolen(basisdim, bx0 - 1, bz0 - 1, n + 2, stand), formenHolen()]);
    if (da === false || grundda === false) return false;
    if (!da || da === "luecke") return { bild: null, luecke: da === "luecke" };
    const { teil } = da, hoehen = new Float32Array(w * w), art = new Uint8Array(w * w), decken = new Float32Array(w * w);
    const decke = istNether(dim) && !stand;
    let hoechste = -Infinity;
    for (let j = 0; j < w; j++) {
      for (let i = 0; i < w; i++) {
        const x = bx0 - m + i, z = bz0 - m + j, h = oberflaeche(teil, x, z), q = j * w + i;
        hoehen[q] = decken[q] = decke && h < NETHER_DECKE ? NaN : h;
        if (h !== h) continue;
        const t = teil(x, z), s = platzIn(x, z), oben = t.id[s], unten = t.id[2 * EBENE + s];
        art[q] = oben && flagge(oben) & WASSER ? S26Licht.NASS : unten && flagge(unten) & 4 ? S26Licht.LAUB : S26Licht.FEST;
        if (art[q] === S26Licht.NASS) decken[q] = unten ? t.h[2 * EBENE + s] : -Infinity;   // Wasser wirft keinen Schatten auf seinen Grund
      }
    }
    // Der Grund kommt immer von der Oberflaeche; aufgeschnitten liegt er nie ueber dem Schnitt.
    let grund;
    if (grundda && grundda !== "luecke") {
      const oben = new Float32Array(w * w);
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
        const h = oberflaeche(grundda.teil, bx0 - m + i, bz0 - m + j);
        oben[j * w + i] = h;
        if (i >= m && i < m + n && j >= m && j < m + n && h > hoechste) hoechste = h;
      }
      grund = S26Licht.grundhoehe(oben, n).map((g) => Math.min(g, unter.y));
    } else {
      grund = S26Licht.grundhoehe(hoehen, n);
      for (let z = m; z < m + n; z++) for (let x = m; x < m + n; x++) if (hoehen[z * w + x] > hoechste) hoechste = hoehen[z * w + x];
    }
    const sicht = (x, z) => hoehen[(z + m) * w + x + m], obendrauf = (x, z) => decken[(z + m) * w + x + m];
    // Die Saeulen gelten je Stelle nur, wenn sie zur Karte passen: Wurde dort seither gebaut, kommt der neue Stand gleich nach.
    // Dazu die Nachbarn ringsum: Was an der Kante des Stuecks liegt, richtet sich nach ihnen (Ackerboden, Wasser).
    const stehen = new Array((n + 2) * (n + 2)).fill(null), teiche = new Float32Array((n + 2) * (n + 2)).fill(NaN), stelleIn = (x, z) => (z + 1) * (n + 2) + x + 1;
    for (let z = -1; z <= n; z++) for (let x = -1; x <= n; x++) {
      const hier = sicht(x, z), ganz = hier === hier ? saeulen.saeule(bx0 + x, bz0 + z) : null;
      if (!ganz) continue;
      const s = unter ? S26Saeulen.bis(ganz, unter.y) : ganz;
      const fels = unter && hier === unter.y && S26Saeulen.schnitt(ganz, unter.y) === "fels";
      if (s.some((r) => r.art.flags & 1 && r.oben > hier) || !(fels || s.some((r) => r.oben === hier && r.seiten & S26Saeulen.OBEN))) continue;
      stehen[stelleIn(x, z)] = s;
      // Kennen Saeule und Kachel dasselbe Wasser und die Saeule auch den Grund, zeigt das flache Bild dort nur das Wasser.
      const t = teil(bx0 + x, bz0 + z), p = platzIn(bx0 + x, bz0 + z), erstes = S26Saeulen.gewaesser(s)[0];
      if (!erstes || !s.slice(erstes.i + 1).some((r) => r.art.flags & 1 && r.seiten & S26Saeulen.OBEN)) continue;
      for (let e = 0; e < 2; e++) {
        const nummer = t.id[e * EBENE + p];
        if (!nummer || !(flagge(nummer) & WASSER)) continue;
        if (t.h[e * EBENE + p] === s[erstes.i].oben) teiche[stelleIn(x, z)] = s[erstes.i].oben;
        break;
      }
    }
    const steht = (x, z) => stehen[stelleIn(x, z)], teich = (x, z) => (x < -1 || z < -1 || x > n || z > n ? NaN : teiche[stelleIn(x, z)]);
    // Was als echter Block dasteht, wird im flachen Bild nicht noch einmal auf den Boden gemalt (Zaun, Glasdach); Blumen schon.
    const weglassen = (x, z, h) => {
      const px = x - bx0, pz = z - bz0, s = px >= 0 && pz >= 0 && px < n && pz < n && steht(px, pz);
      return !!s && s.some((r) => r.oben >= h && r.oben - r.zahl < h && !(r.art.flags & WASSER) && h !== sicht(px, pz));
    };

    // Jedes Bild nur einmal: "Nummer/Farbe/Seite" -> Kachel. Werden es zu viele, werden die Biomfarben groeber.
    let stellen, kacheln, maske = 0xf8f8f8;
    const stelleFuer = (nummer, farbe, seite, ersatz = -1) => {
      const f = farbe === 0xffffff ? farbe : farbe & maske, schluessel = (nummer * 0x1000000 + f) * 8 + seite;
      let i = stellen.get(schluessel);
      if (i === undefined) { stellen.set(schluessel, (i = kacheln.length)); kacheln.push([nummer, f, seite, ersatz]); }
      return i;
    };
    const nach = new Map();   // Block und Tiefe -> Nummer dessen, was darunter liegt
    const darunter = (nummer, tiefe) => {
      if (tiefe < 1 || !bloecke) return nummer;
      const schluessel = nummer * 8 + Math.min(tiefe, 4);
      let da = nach.get(schluessel);
      if (da === undefined) {
        da = nummer;
        for (const name of S26Licht.darunter(blockname(nummer), tiefe)) {
          const i = bloecke.namen.get(name);
          if (i !== undefined) { da = BLOCK_AB + i; break; }
        }
        nach.set(schluessel, da);
      }
      return da;
    };
    const kachel = (dx, dz, welche, tiefe) => {
      const x = bx0 + dx, z = bz0 + dz, t = teil(x, z), s = platzIn(x, z);
      let e = 2;
      if (art[(dz + m) * w + dx + m] === S26Licht.NASS) e = 0;
      else while (e > 0 && !t.id[e * EBENE + s]) e--;
      const eigen = t.id[e * EBENE + s];
      if (!eigen) return null;
      let nummer = eigen, farbe = 0xffffff, seite = 1;
      if (welche === "stamm") {
        const i = bloecke ? bloecke.namen.get(S26Licht.stamm(blockname(eigen))) : undefined;
        if (i === undefined) return null;
        nummer = BLOCK_AB + i;
      } else {
        nummer = darunter(eigen, tiefe);
        if (nummer === eigen) farbe = gemischt(teil, x, z, e, nummer, laubfarbe(nummer, t.c[e * EBENE + s]));
        if (welche === "boden" && tiefe === 0) seite = 0;
      }
      return stelleFuer(nummer, farbe, seite);
    };
    // Dasselbe fuer einen Block aus einer Saeule.
    const nummern = new Map();
    const ausSaeule = (was, ton, seite) => {
      let nummer = nummern.get(was);
      if (nummer === undefined) nummern.set(was, (nummer = slNummer(was)));
      return stelleFuer(nummer, laubfarbe(nummer, ton < 0 ? 0xffffff : ton), seite, was.farbe);
    };
    // Dasselbe fuer ein Bild aus den Formen (seite 4: nummer ist die Stelle in modelle.png).
    const ausForm = (i, was, ton) => {
      let farbe = 0xffffff;
      if (ton >= 0) {
        let nummer = nummern.get(was);
        if (nummer === undefined) nummern.set(was, (nummer = slNummer(was)));
        farbe = laubfarbe(nummer, ton);
      }
      return stelleFuer(i, farbe, 4);
    };
    const klar = new Map(), durchscheinend = (was) => {
      let j = klar.get(was);
      if (j === undefined) klar.set(was, (j = !!(was.flags & WASSER) || DURCHSICHTIG.test(was.name)));
      return j;
    };
    const Z = S26Saeulen.ZAHLEN, F = S26Saeulen.FREI;
    // Formen bringen viele Bilder mit: so viele, wie die Grafikkarte uebereinander kann (raum.js sagt es).
    const hoechstens = Math.min(1000, Math.max(KACHELN_HOECHSTENS, a.lagen || 0));
    let fest, tief, durch;
    for (;;) {
      stellen = new Map(); kacheln = []; fest = S26Saeulen.sammler(); tief = S26Saeulen.sammler(); durch = S26Saeulen.sammler();
      const vierecke = S26Licht.netz(hoehen, art, n, kachel, steht);
      for (let q = 0; q < vierecke.length; q += 9) {
        const [x0, z0, x1, z1, oben, unten, i, hell, bloeckeBreit] = vierecke.slice(q, q + 9);
        const [u0, v0, u1, v1] = bloeckeBreit ? [x0, z0, x1, z1] : [0, -oben, 1, -unten], zu = bloeckeBreit ? z0 : z1;
        fest.ecke(x0, z0, oben, u0, v0, i, hell, F); fest.ecke(x1, zu, oben, u1, v0, i, hell, F);
        fest.ecke(x0, bloeckeBreit ? z1 : z0, unten, u0, v1, i, hell, F); fest.ecke(x1, z1, unten, u1, v1, i, hell, F);
      }
      S26Saeulen.netz({ n, saeulen: steht, sicht, decke: obendrauf, spiegel: teich, kachel: ausSaeule, klar: durchscheinend, fest, tief, durch,
        modell: modellFuer, modellkachel: ausForm, ursprung: { x: bx0, z: bz0 } });
      if (kacheln.length <= hoechstens || maske === 0x800000) break;
      maske = maske === 0xf8f8f8 ? 0xe0e0e0 : maske === 0xe0e0e0 ? 0xc0c0c0 : 0x800000;
    }
    if (!fest.zahl) return { bild: null, luecke: da.luecke() || saeulen.luecke };
    // Dahinter ist es dunkel: Durch ein Fenster oder in einen Schacht sieht man sonst auf das flache Kartenbild (Kachel -2 liegt immer auf
    // der Ebene des Bildes, raum.js).
    for (let z = 0; z < n; z++) for (let x = 0; x < n;) {
      if (!(unter ? sicht(x, z) === sicht(x, z) : steht(x, z))) { x++; continue; }
      let bis = x + 1;
      while (bis < n && (unter ? sicht(bis, z) === sicht(bis, z) : steht(bis, z))) bis++;
      for (const [ex, ez] of [[x, z], [bis, z], [x, z + 1], [bis, z + 1]]) fest.ecke(ex, ez, 0, 0, 0, -2, 1, F);
      x = bis;
    }
    if (!(await pause())) return false;
    const teich0 = (x, z) => teich(x - bx0, z - bz0);
    const c = leinwand(n * k), flach = await ausBloecken(c.getContext("2d"), dim, bx0, bz0, n, k, stand, pause, null, weglassen, a.sonne, teich0);
    if (flach === false) return false;
    const zahl = Math.min(kacheln.length, hoechstens), daten = new Uint8Array(Math.max(1, zahl) * k * k * 4);
    for (let i = 0; i < zahl; i++) kachelbild(daten.subarray(i * k * k * 4), k, ...kacheln[i]);
    const klare = tief.zahl + durch.zahl, ecken = new Float32Array((fest.zahl + klare) * 4 * Z);
    ecken.set(fest.werte());
    ecken.set(tief.werte(), fest.zahl * 4 * Z);
    ecken.set(durch.werte(), (fest.zahl + tief.zahl) * 4 * Z);
    if (kacheln.length > zahl) for (let i = 5; i < ecken.length; i += Z) {
      const dazu = ecken[i] >= S26Saeulen.FERN ? S26Saeulen.FERN : ecken[i] >= S26Saeulen.VORN ? S26Saeulen.VORN : 0;
      if (ecken[i] - dazu >= zahl) ecken[i] = dazu + zahl - 1;
    }
    // Die Hoehen fuer die Seite: worauf die Maus zeigt, und danach richtet sich die Kamera (raum.js, lage).
    const oben = new Float32Array(n * n), gelaende = new Float32Array((n / 4 + 1) ** 2);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const t = teich(x, z); oben[z * n + x] = t === t ? t : sicht(x, z); }
    for (let z = 0, i = 0; z <= n; z += 4) for (let x = 0; x <= n; x += 4) gelaende[i++] = grund[z * (n + 1) + x];
    // Wie hell es nachts je Block ist, mit einem Block Rand (null: hier leuchtet nichts).
    const licht = helligkeiten(teil, bx0 - 1, bz0 - 1, n + 2, n + 2, 1);
    return { bild: c, ecken, zahl: fest.zahl + klare, tief: tief.zahl, durch: durch.zahl, kacheln: { daten, k, zahl }, oben, gelaende, licht, hoechste, luecke: flach === "luecke" || da.luecke() || saeulen.luecke };
  }
  // Ein Blockbild mit k x k Punkten nach z. seite: 0 oben, 1 Nord und Sued, 2 Ost und West, 3 das Bild der gekreuzten Flaechen oder der Flamme
  // (seiten.json "Name|k", geschrieben von texturen.mjs; fehlt es, das Bild von oben). Loecher bleiben Loecher, ausser im Laub.
  function kachelbild(z, k, nummer, farbe, seite, ersatz) {
    if (seite === 4) return formbild(z, k, nummer, farbe);
    const tr = (farbe >> 16) & 255, tg = (farbe >> 8) & 255, tb = farbe & 255, name = blockname(nummer), da = bloecke && bloecke.seiten && bloecke.seiten.seiten;
    // Bloecke mit Form zeigen in der Mod auf jeder Flaeche dasselbe Bild (core/Textures.java): Scheiben das Glas, auch oben (ihre deckende
    // Kantenleiste stapelte sich bei hohen Waenden), Lagerfeuer die Scheite. ersatz >= 0 haben nur Bloecke aus Saeulen.
    const scheibe = ersatz >= 0 && !!name && name.includes("glass_pane"), scheit = ersatz >= 0 && !!name && name.includes("campfire");
    const eigen = seite === 3 ? (da && da[name + "|k"] !== undefined ? name + "|k" : null)
      : scheit && da && da[name] !== undefined ? name
      : seite && da && name ? (seite === 2 && da[name + "|o"] !== undefined ? name + "|o" : da[name] !== undefined ? name : null) : null;
    if (seite === 3 && !eigen) return;   // ohne eigenes Bild keine Flaechen, das Bild von oben steht trotzdem da
    if (eigen) {
      const { farben, anteil } = seitentextur(nummer, k, eigen);
      for (let q = 0; q < k * k; q++) {
        const an = anteil[q] / 255;
        z[q * 4] = farben[q * 4] * (1 - an * (255 - tr)); z[q * 4 + 1] = farben[q * 4 + 1] * (1 - an * (255 - tg)); z[q * 4 + 2] = farben[q * 4 + 2] * (1 - an * (255 - tb));
        z[q * 4 + 3] = farben[q * 4 + 3] < 128 ? 0 : 255;
      }
      return;
    }
    let von = nummer;
    // Zaeune, Tueren, Scheiben von der Seite: Von oben sind sie nur ein Strich, darum das Holz oder Glas, aus dem sie sind.
    if ((seite || scheibe) && seite !== 3 && name && !(flagge(nummer) & 1) && bloecke) {
      for (const n of name.includes("glass_pane") ? [name.split("/")[0].replace("_pane", "")] : S26Licht.darunter(name, 1)) {
        const i = bloecke.namen.get(n);
        if (i !== undefined) { von = BLOCK_AB + i; break; }
      }
    }
    const { daten } = pixelTextur(von, farbe, k), loch = flagge(von) & 1 && hatLoecher(von) && lochfarbe(von, farbe), [lr, lg, lb] = loch ? rgbZerlegen(loch) : [0, 0, 0];
    let voll = 0;
    for (let q = 3; q < k * k * 4; q += 4) voll += daten[q];
    // Scheiben bekommen einen Hauch Glas, sonst sind sie nur Striche (wie in der Mod, core/Textures.java).
    const duenn = seite && seite !== 3 && von === nummer && ersatz >= 0 && voll < 0.4 * 255 * k * k && !DURCHSICHTIG.test(name || "");
    for (let q = 0; q < k * k * 4; q += 4) {
      const d = daten[q + 3] / 255;
      if (duenn) { z[q] = ersatz >> 16; z[q + 1] = (ersatz >> 8) & 255; z[q + 2] = ersatz & 255; z[q + 3] = 255; }
      else if (loch) { z[q] = daten[q] * d + lr * (1 - d); z[q + 1] = daten[q + 1] * d + lg * (1 - d); z[q + 2] = daten[q + 2] * d + lb * (1 - d); z[q + 3] = 255; }
      else if (scheibe && daten[q + 3] < 80) { z[q] = ersatz >> 16; z[q + 1] = (ersatz >> 8) & 255; z[q + 2] = ersatz & 255; z[q + 3] = 80; }
      else { z[q] = daten[q]; z[q + 1] = daten[q + 1]; z[q + 2] = daten[q + 2]; z[q + 3] = daten[q + 3]; }
    }
  }

  // Vorgerenderte Bilder mit dem Eingebauten (tools/vorrendern, Verzeichnis unter hd/vor/). Hat der Betreiber seither etwas
  // zurueckgenommen (e oder r), gelten sie nicht mehr.
  const vorGilt = { m: null, grund: null, dims: {} };
  function vorFuer(dim) {
    const m = ARBEITER ? vorab : window.S26_VOR;
    // Eigene Karten (gemeinsam) haben nichts Vorgerendertes: das Verzeichnis gehoert zur Hauptwelt.
    if (istNether(dim) || !m || info().gemeinsam || (gk.e && (gk.e !== m.e || (gk.r || 0) !== m.r))) return null;
    let d = m.dims[dim];
    // Ab rv 5 stehen in den Bildern alle Bloecke, auch die der Grundkarte (g: deren Fassung). Kam seither eine neue, gilt wieder das Grundbild.
    if (d && m.rv >= 5) {
      const grund = verzeichnis(dim).u || {};
      if (vorGilt.m !== m || vorGilt.grund !== grund) { vorGilt.m = m; vorGilt.grund = grund; vorGilt.dims = {}; }
      d = vorGilt.dims[dim] || (vorGilt.dims[dim] = { ...d, voll: true, u: Object.fromEntries(Object.entries(d.u).filter(([name, e]) => (e.g || 0) === (grund[name] || 0))) });
    }
    // weit: Die ganz weiten Bilder enthalten die Grundbilder ihres Laufs. Sie gelten nur, solange seither keine neue Grundkarte kam.
    return d ? { u: d.u, voll: !!d.voll, n: d.n || null, w: m.rv >= 2 && m.atlas === info().atlas && Date.parse(m.t) >= (info().v || 0) * 1000 ? d.w : null } : null;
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
        // Das Vorgerenderte zeigt alles (ab rv 5). Aeltere Bilder zeigen nur das Eingebaute: Dann gehoert das Grundbild darunter.
        const adressen = [];
        if (weit) { if (vor.w[name]) adressen.push(`../vor/${dim}/w/${name}-${vor.w[name]}.webp`); }
        else {
          if (v && !(neu && neu.f && vor.voll)) adressen.push(stand && !zeitstand(stand) ? `alt/${v}.webp` : `${dim}/u/${name}.webp?v=${v}`);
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

  // ---------- Nacht: womit die Karte malgenommen wird (dunkel und blaeulich, neben Fackeln und Laternen hell) ----------
  // Nah aus den Blockdaten, ab ein Bildpunkt je Block; weiter draussen aus den vorgerenderten Lichtbildern (hd/vor/<dim>/n, 256
  // Bildpunkte je 512 Bloecke, grau = Helligkeit). Gleiche Rechnung wie die Mod (core/Glow.java).
  let nachtfarben = null;
  function nachtLegen(g, hell, breite, hoch) {   // hell: Helligkeit 0 bis 255 je Bildpunkt
    if (!nachtfarben) nachtfarben = Array.from({ length: 256 }, (_, i) => S26Licht.nachtfarbe(i / 255));
    const bild = new ImageData(breite, hoch);
    for (let i = 0; i < hell.length; i++) {
      const f = nachtfarben[hell[i]], o = i * 4;
      bild.data[o] = f[0]; bild.data[o + 1] = f[1]; bild.data[o + 2] = f[2]; bild.data[o + 3] = 255;
    }
    g.putImageData(bild, 0, 0);
  }
  // Helligkeit (0 bis 255) je Feld einer Flaeche ab x0, z0, oder null, wenn dort nichts leuchtet.
  function helligkeiten(teil, x0, z0, breit, hoch, zelle) {
    const hoehe = (x, z) => oberflaeche(teil, x, z);
    const quelle = (x, z) => {
      const t = teil(x, z);
      if (!t) return 0;
      const q = platzIn(x, z);
      let beste = 0, y = 0;
      for (let e = 0; e < 3; e++) {
        const nummer = t.id[e * EBENE + q], stufe = nummer ? leuchtet(nummer) : 0;
        if (stufe > beste) { beste = stufe; y = t.h[e * EBENE + q]; }
      }
      return beste ? beste * 4096 + y + 2048 : 0;
    };
    const stufen = S26Licht.lichtstufen(hoehe, quelle, x0, z0, breit, hoch, zelle);
    return stufen && Uint8Array.from(stufen, (l) => Math.round(255 * S26Licht.helligkeit(l)));
  }
  const nachtbilder = (a) => {
    const vor = !a.stand && vorFuer(a.dim), da = [];
    if (!vor || !vor.n) return da;
    for (let uz = Math.floor(a.bz0 / 512); uz * 512 < a.bz0 + a.anzahl; uz++) {
      for (let ux = Math.floor(a.bx0 / 512); ux * 512 < a.bx0 + a.anzahl; ux++) {
        const f = vor.n[`${ux}_${uz}`];
        if (f) da.push({ ux, uz, bild: uebersichtsbild(`../vor/${a.dim}/n/${ux}_${uz}-${f}.webp`, 0) });
      }
    }
    return da;
  };
  async function nachtMalen(g, a, pause = async () => true) {
    await lichtHolen();
    const breite = g.canvas.width;
    if (a.fern) {
      const c = leinwand(breite), h = c.getContext("2d", { willReadFrequently: true });
      h.fillStyle = "#000";
      h.fillRect(0, 0, breite, breite);
      h.imageSmoothingQuality = "high";
      let luecke = false;
      for (const { ux, uz, bild: warten } of nachtbilder(a)) {
        const b = await warten;
        if (b) h.drawImage(b, (ux * 512 - a.bx0) * a.s, (uz * 512 - a.bz0) * a.s, 512 * a.s, 512 * a.s);
        else luecke = true;
        if (!(await pause())) return false;
      }
      const p = h.getImageData(0, 0, breite, breite).data, hell = new Uint8Array(breite * breite);
      for (let i = 0; i < hell.length; i++) hell[i] = p[i * 4];
      nachtLegen(g, hell, breite, breite);
      return luecke ? "luecke" : true;
    }
    const da = await blockdaten(a.dim, a.bx0, a.bz0, a.anzahl, 1, a.stand, pause, null);
    if (da === false) return false;
    // Ein Feld je Block mit einem Rand, weich vergroessert: so gehen die Kacheln nahtlos ineinander ueber.
    const x0 = Math.floor(a.bx0) - 1, z0 = Math.floor(a.bz0) - 1, n = Math.ceil(a.anzahl) + 3;
    const hell = (da && da !== "luecke" && helligkeiten(da.teil, x0, z0, n, n, 1)) || new Uint8Array(n * n);
    const c = leinwand(n);
    nachtLegen(c.getContext("2d"), hell, n, n);
    g.imageSmoothingEnabled = true;
    g.drawImage(c, (x0 - a.bx0) * a.s, (z0 - a.bz0) * a.s, n * a.s, n * a.s);
    return da === "luecke" || (da && da.luecke()) ? "luecke" : true;
  }

  // ---------- Wo Monster erscheinen koennen: rot auf tragfaehigem Boden ohne jedes Blocklicht (wie in der Mod, core/Glow.java) ----------
  const SPAWNROT = [255, 40, 40, 120];
  async function spawnMalen(g, a, pause = async () => true) {
    const da = await blockdaten(a.dim, a.bx0, a.bz0, a.anzahl, 1, a.stand, pause, null);
    if (da === false) return false;
    if (!da || da === "luecke") return da === null ? true : da;
    const { teil, luecke } = da;
    const x0 = Math.floor(a.bx0), z0 = Math.floor(a.bz0), n = Math.ceil(a.anzahl) + 1;
    const hell = helligkeiten(teil, x0, z0, n, n, 1), bild = new ImageData(n, n);
    const name = (nr) => blockname(nr), nass = (nr) => !!(flagge(nr) & WASSER), laub = (nr) => !!(flagge(nr) & 4);
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const t = teil(x0 + x, z0 + z);
        if (!t || (hell && hell[z * n + x])) continue;
        const q = platzIn(x0 + x, z0 + z);
        if (S26Licht.standfest([t.id[q], t.id[EBENE + q], t.id[2 * EBENE + q]], [t.h[q], t.h[EBENE + q], t.h[2 * EBENE + q]], name, nass, laub)) bild.data.set(SPAWNROT, (z * n + x) * 4);
      }
    }
    const c = leinwand(n);
    c.getContext("2d").putImageData(bild, 0, 0);
    g.imageSmoothingEnabled = a.s < 1;
    g.drawImage(c, (x0 - a.bx0) * a.s, (z0 - a.bz0) * a.s, n * a.s, n * a.s);
    return luecke() ? "luecke" : true;
  }

  // Eine Kachel zeichnen. Bis 2 Bildschirmpunkte je Block sind die fertigen Uebersichtsbilder (2 Pixel je Block) scharf.
  // Die fertigen Bilder des Nethers enthalten noch alte Staende aus einer Ebene unter der Decke. Er wird darum auch herausgezoomt aus den
  // Blockdaten gezeichnet (wenige Kacheln), wo diese Staende wegfallen.
  const mitUebersicht = (a) => !a.nacht && !a.spawn && a.fern && (a.dim !== "nether" || (!!a.stand && !zeitstand(a.stand))) && Object.keys(verzeichnis(a.dim, a.stand).u || {}).length > 0;

  async function malen(g, a) {
    // Ganz weit draussen sind die Aenderungen weniger Tage nicht zu sehen, und alle Kacheln dafuer zu laden waere zu viel.
    if (zeitstand(a.stand) && a.s <= 0.25) a = { ...a, stand: null };
    if (a.nacht) return void await nachtMalen(g, a);
    if (a.spawn) return void await spawnMalen(g, a);
    if (!a.nurNeues) await (mitUebersicht(a) ? ausUebersicht : ausBloecken)(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, undefined, null, null, a.sonne);
    if (mitUebersicht(a) && (!a.stand || zeitstand(a.stand))) await geaendertes(g, a);
  }

  // Ein selbst gezeichnetes Stueck ferner Kacheln. null, wenn etwas fehlte: dann bleibt das Bild darunter stehen.
  async function zellbild(a, schluessel, x0, z0, anzahl, punkte) {
    const c = await merken(zellbilder, schluessel, grenzen.zellbilder, async () => {
      const c = leinwand(anzahl * punkte);
      c.luecke = (await ausBloecken(c.getContext("2d"), a.dim, x0, z0, anzahl, punkte, zeitstand(a.stand) ? a.stand : null)) === "luecke";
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
    const z = zeitstand(a.stand);
    const alle = new Map((!z && ueber.zellen[a.dim]) || []);
    // Ganz weit draussen waeren es zu viele Chunks: dann hat jede eingebaute Kachel (256 x 256 Bloecke) ein eigenes, einmal gezeichnetes Bild.
    const weit = a.anzahl > KANTE;
    // Eingebautes steckt nicht in den Uebersichtsbildern: auch diese Chunks selbst zeichnen.
    // Was schon im vorgerenderten Bild steckt, muss der Browser nicht noch einmal zeichnen.
    const vor = z ? null : vorFuer(a.dim);
    const eingebaute = new Map();   // Kachel -> { teile: [[Stand, geschuetzt]], marke }
    const dazu = (name, v, geschuetzt, marke) => {
      const e = eingebaute.get(name) || { teile: [], marke: "" };
      e.teile.push([v, geschuetzt]);
      e.marke += marke;
      eingebaute.set(name, e);
    };
    if (z) for (const name of Object.keys(z[a.dim] || {})) dazu(name, 1, false, a.stand);
    for (const [name, v] of Object.entries((!z && gk.dims[a.dim]) || {})) {
      const [tx, tz] = name.split("_").map(Number), u = vor && vor.u[`${tx >> 1}_${tz >> 1}`];
      if (!(u && u.k[name] === v)) dazu(name, v, false, `${gk.e}-${v}`);
    }
    // Die geschuetzte Schicht steckt nie in einem Uebersichtsbild.
    for (const [name, v] of Object.entries((!z && !geheimAus && gs && gs.dims[a.dim]) || {})) if (v) dazu(name, v, true, `+s${gs.e}-${v}`);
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
        const liste = await glieder(a.dim, name, v, z ? a.stand : null, geschuetzt);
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
      if (a.nacht && a.fern) return nachtbilder(a).map((p) => p.bild);
      if (mitUebersicht(a)) return uebersichtHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand).map((p) => p.bilder);
      atlasHolen();   // einmal je Helfer, zaehlt nicht mit
      bloeckeHolen();
      if (a.raum) return dateienHolen(a.dim, a.bx0 - RAUMRAND, a.bz0 - RAUMRAND, a.anzahl + 2 * RAUMRAND, a.stand, 1).laden;
      return dateienHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.stand, a.nacht || a.spawn ? 1 : a.s).laden;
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
        if (a.raum) {
          const da = await raumstueck(a, async () => { await atmen(); return !abgesagt.has(nr); }, dauern);
          if (!da || abgesagt.has(nr)) return;
          let c = da.bild;
          if (!c) (c = leinwand(1)).getContext("2d");   // ohne Kontext gibt es kein Bild davon, und das leere Stueck kaeme als Fehler immer wieder
          const bild = await createImageBitmap(c, { premultiplyAlpha: "premultiply" });
          c.width = c.height = 0;
          dauern.helfer = Date.now() - angefangen;
          dauern.gesendet = Date.now();
          self.postMessage({ nr, bild, dauern, luecke: da.luecke, ecken: da.ecken, oben: da.oben, gelaende: da.gelaende, licht: da.licht, hoechste: da.hoechste, zahl: da.zahl || 0, tief: da.tief || 0, durch: da.durch || 0, kacheln: da.kacheln }, da.ecken ? [bild, da.ecken.buffer, da.kacheln.daten.buffer] : [bild]);
          ende = true;
          return;
        }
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
          if (a.nacht) grund = await nachtMalen(g, a, pause);
          else if (a.spawn) grund = await spawnMalen(g, a, pause);
          else if (mitUebersicht(a)) grund = await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, dauern, pause);
          else grund = await ausBloecken(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, pause, dauern, null, a.sonne);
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
      if (data.aus) gruppenSetzen(data.aus);
      else if (data.vor) vorab = data.vor;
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
      else if (data.sl !== undefined) sl = data.sl;
      else if (data.teil) aufnehmen(data.teil);
      else if (data.eintrag) staende[data.stand] = data.eintrag;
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
    const nachreichen = (w) => { for (const stand in staende) w.postMessage({ stand, eintrag: staende[stand] }); };
    for (let i = 0; i < anzahl; i++) {
      const w = new Worker(SELBST);
      w.postMessage({ daten: window.S26_BLOCKS, pfad: new URL(basis(), location.href).href, zahl: anzahl, grenzen });
      nachreichen(w);
      if (window.S26_AUS) w.postMessage({ aus: window.S26_AUS });
      if (window.S26_VOR) w.postMessage({ vor: window.S26_VOR });
      if (gk.e) w.postMessage({ gk });
      if (gs && !geheimAus) w.postMessage({ gs });
      if (sl) w.postMessage({ sl });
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
  window.S26Ausblenden = (liste) => {
    window.S26_AUS = liste;
    gruppenSetzen(liste);
    for (const w of arbeiter || []) w.postMessage({ aus: liste });   // die Helfer laufen oft schon, bevor die Einstellung da ist
  };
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
  // Bildpunkte der Kachel je Bildschirmpunkt. Immer zwei, auch auf einfachen Bildschirmen: Der Zoom ist stufenlos, und mit nur einem
  // waere die Karte zwischen zwei Stufen unscharf. Ganz nah genuegt einer (dort sind die Texturen selbst nur 32 Punkte gross).
  const aufloesung = (punkte) => (punkte >= 32 ? 1 : 2);
  // Welche Kachelstufe zu einem Zoom gehoert: lieber eine feinere verkleinern als eine grobe vergroessern (hoechstens um ein Fuenftel).
  // Zeichnet raum.js nah herangezoomt darueber, genuegt darunter die Stufe davor: Sie steht nur, bis die Netze da sind.
  const kachelstufe = (zoom, hoechste) => Math.min(Math.round(zoom + 0.25), hoechste);
  const flachste = (ebene) => ebene.options.maxNativeZoom;
  const RAUM_AB = 3;   // ab dieser Stufe (8 Bildschirmpunkte je Block) ist die Karte raeumlich

  function vorausPlan(ebene) {
    const map = ebene._map, d = window.S26_BLOCKS, { dim, einheit, meta } = ebene;
    if (!map || ebene.stand || ebene.nacht || ebene.spawn || ebene.raum || !d || d.gemeinsam || !d.dims[dim]) return [];
    const punkte = 2 ** kachelstufe(map.getZoom(), flachste(ebene)) * einheit, s = punkte * aufloesung(punkte);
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
        if (v && !(neu && neu.f && vor.voll)) adressen.push(`${dim}/u/${name}.webp?v=${v}`);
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
    const a = Object.assign({ neu, sonne: sonneFuer(feld.malauftrag) }, feld.malauftrag);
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
          if (feld.raum) feld.raum(antwort);
          else zeige(feld, antwort.bild);
          feld.gezeigt = true;
          if (!antwort.noch) feld.vollstaendig = !antwort.luecke;
        }
        antwort.bild.close();
        if (zeigen && !gemeldetBild) {
          gemeldetBild = true;
          if (mess) {
            // neu = Neuzeichnung nach einer Aenderung: dort zaehlt der Weg von der Leitung bis hierher.
            if (neu) { if (marke && !marke.gemessen) { marke.gemessen = true; mess.live(performance.now() - marke.t); } }
            else if (!a.nacht && !a.spawn && !a.raum) mess.kachel(a.z, performance.now() - t0, !!a.fern);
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
    const kante = a.fern ? 512 : KANTE, rand = a.fern ? 0 : RAND, dim = grunddim(a.dim), liste = neu[dim] && neu[dim][a.fern && dim === a.dim ? "u" : "t"];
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

  // zellen: Dimension -> Chunks "cx_cz". Jeder Name wird nur einmal zerlegt: Beim Oeffnen koennen es ueber hunderttausend sein, und sie
  // je Kachel neu zu zerlegen hielte die Seite spuerbar an.
  function betroffeneNeu(zellen, marke) {
    const zerlegt = new Map();   // Dimension -> [cx, cz, cx, cz, …]
    const chunks = (dim) => {
      let aus = zerlegt.get(dim);
      if (!aus) {
        zerlegt.set(dim, (aus = []));
        for (const name of zellen[dim] || []) {
          const [cx, cz] = name.split("_");
          aus.push(Number(cx), Number(cz));
        }
      }
      return aus;
    };
    for (const ebene of ebenen) {
      if (ebene.stand) continue;
      for (const k in ebene._tiles) {
        const feld = ebene._tiles[k].el, a = feld.malauftrag;
        if (!a) continue;
        const rand = a.fern ? 0 : RAND, x0 = a.bx0 - rand, x1 = a.bx0 + a.anzahl + rand, z0 = a.bz0 - rand, z1 = a.bz0 + a.anzahl + rand;
        const trifft = echteDims(a.dim).some((dim) => {
          const c = chunks(dim);
          for (let i = 0; i < c.length; i += 2) if (c[i] * 16 < x1 && c[i] * 16 + 16 > x0 && c[i + 1] * 16 < z1 && c[i + 1] * 16 + 16 > z0) return true;
          return false;
        });
        if (!trifft) continue;
        if (marke) feld.marke = marke;
        neuZeichnen(feld);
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
    if (neueE) {
      gemeinE = m.e; gemeinR = m.r || 0; gemeinNr = 0;
      saeulenHolenBald();   // auch die Saeulen von vorher koennen weg sein
    }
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
      if (m.saeulen) saeulenMelden(m.saeulen);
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

  // ---------- Blocksaeulen: welche Gegenden es in welchem Stand gibt ----------
  // Einmal geholt, danach melden beide Leitungen das Neue. Angemeldet kommen Raeume und Hoehlen dazu.
  let slLauf = 0, slUhr = 0;
  function saeulenSetzen(neu) {
    const alt = (sl && sl.dims) || {}, dims = (neu && neu.dims) || {}, anders = {};
    for (const dim of new Set([...Object.keys(alt), ...Object.keys(dims)])) {
      for (const name of new Set([...Object.keys(alt[dim] || {}), ...Object.keys(dims[dim] || {})])) {
        if (String((alt[dim] || {})[name]) !== String((dims[dim] || {})[name])) (anders[dim] = anders[dim] || []).push(name.split("_").map(Number));
      }
    }
    sl = neu;
    for (const w of arbeiter || []) w.postMessage({ sl });
    for (const ebene of ebenen) {
      if (ebene.stand || !(ebene.raum || hoehle(ebene.dim))) continue;
      const gegenden = anders[grunddim(ebene.dim)];
      if (!gegenden) continue;
      for (const k in ebene._tiles) {
        const feld = ebene._tiles[k].el, a = feld.malauftrag;
        if (a && !a.nacht && !a.spawn && gegenden.some(([x, z]) => x * 128 < a.bx0 + a.anzahl && x * 128 + 128 > a.bx0 && z * 128 < a.bz0 + a.anzahl && z * 128 + 128 > a.bz0)) neuZeichnen(feld);
      }
    }
  }
  function saeulenHolenBald() {
    clearTimeout(slUhr);
    slUhr = setTimeout(async () => {
      if (!window.S26_GEMEINSCHAFT || ohneAusweisGesperrt()) return;
      const lauf = ++slLauf, ausweis = (gs && !geheimAus && gsAusweis) || zuAusweis || "", adresse = window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "saeulen";
      try {
        const a = await holen(adresse, { cache: "no-store", ...(ausweis ? { headers: { Authorization: "Bearer " + ausweis } } : {}) });
        if (a.status === 429 || a.status >= 500) throw new Error("spaeter");
        const d = a.ok ? await a.json() : { r: {} };   // ein aelterer Kartenserver kennt keine Saeulen
        if (lauf === slLauf) saeulenSetzen({ adresse: adresse + "/", ausweis, dims: d.r || {} });
      } catch (e) {
        if (lauf === slLauf) slUhr = setTimeout(saeulenHolenBald, 20000);
      }
    }, 100);
  }
  function saeulenMelden(neu) {
    if (!sl) return;
    const dims = { ...sl.dims };
    for (const dim in neu) {
      dims[dim] = { ...dims[dim] };
      for (const name in neu[dim]) {
        const [a, i] = neu[dim][name], alt = dims[dim][name] || [0, 0];
        dims[dim][name] = [a || alt[0], gs && !geheimAus ? i || alt[1] : 0];   // die oeffentliche Leitung nennt innen immer 0
      }
    }
    saeulenSetzen({ ...sl, dims });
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
    slGegenden.clear();
    if (sl) sl = { ...sl, ausweis: "", dims: Object.fromEntries(Object.entries(sl.dims).map(([d, r]) => [d, Object.fromEntries(Object.entries(r).map(([n, [a]]) => [n, [a, 0]]))])) };
    saeulenHolenBald();
    for (const ebene of ebenen) ebene.redraw();
    for (const w of alte) auslastung.delete(w);
    abgesagte.clear();
    kachelStandSenden();
  }
  // Nach dem Zurueckholen (ALT+TAB, anderer Reiter) hat der Browser manchmal den Bildspeicher verworfen: Kacheln stehen
  // als graues Gesprenkel da, und ein Zeichenhelfer antwortet nicht mehr. Dann alles frisch: neue Helfer, neu zeichnen.
  let wegSeit = 0, frischUhr = 0;
  function frischZeichnen() {
    frischUhr = 0;
    if (document.hidden) return;
    const alte = arbeiter || [];
    arbeiter = null;
    for (const w of alte) { w.terminate(); auslastung.delete(w); }
    offen.clear();
    dateien.clear();
    vergessen();
    for (const teil of alleTeile()) aufnehmen(teil);
    for (const ebene of ebenen) ebene.redraw();
    abgesagte.clear();   // erst danach: das Abraeumen der alten Kacheln sagt noch Auftraege der beendeten Helfer ab
  }
  const frischBald = () => { frischUhr ||= setTimeout(frischZeichnen, 200); };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) wegSeit = Date.now();
    else if (wegSeit && Date.now() - wegSeit > 20000) { wegSeit = 0; frischBald(); }
  });

  const gsSenden = () => { if (!geheimAus) for (const w of arbeiter || []) w.postMessage({ gs }); };

  function geheimStand(m) {
    if (gs && (m.e !== gs.e || (m.r || 0) !== gs.r)) { gs = null; geheim = []; geheimAusraeumen(); }
    if (!gs) saeulenHolenBald();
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
    ausweis(t) { gsAusweis = t; if (gs) { gs = { ...gs, ausweis: t }; gsSenden(); if (sl && !geheimAus) { sl = { ...sl, ausweis: t }; for (const w of arbeiter || []) w.postMessage({ sl }); } } },
    saeulen(m) { if (gs && !geheimAus) saeulenMelden(m); },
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
      saeulenHolenBald();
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

  // ---------- Nacht auf der Seite: eine Ebene ueber den Kartenbildern, mit der sie malgenommen werden (Marker bleiben hell) ----------
  // In der Ebene liegt zuunterst die gleichmaessige Nachtfarbe (wo noch keine Kachel da ist oder nichts leuchtet), darueber die Kacheln
  // mit dem Licht. Ganz unten, unter den Kartenbildern, liegt der Grund der Karte: Ohne ihn wuerde aus Leere ein graues Feld.
  let dunkelheit = 0;
  // Sonnenstufe der Spielzeit (licht.js, sonnenstufe): Die Schlagschatten fallen wie in der Mod. Die fertigen Uebersichtsbilder weiter
  // draussen, alte Staende, Nether und End behalten die feste Sonne.
  let sonne = 0;
  const mitSonne = (a) => !a.nacht && !a.spawn && !a.fern && !a.stand && /(^|_)overworld$/.test(grunddim(a.dim));
  const sonneFuer = (a) => (sonne && mitSonne(a) ? sonne : 0);
  function nachtFlaechen(map) {
    if (map._s26Nacht) return map._s26Nacht;
    const pane = map.createPane("nacht"), grund = map.createPane("nachtgrund"), flaeche = document.createElement("div"), leer = document.createElement("div");
    pane.style.zIndex = 250;
    grund.style.zIndex = 100;
    flaeche.style.cssText = `position:absolute;background:rgb(${S26Licht.nachtfarbe(0).join(",")})`;
    leer.style.cssText = `position:absolute;background:${getComputedStyle(map.getContainer()).backgroundColor}`;
    pane.prepend(flaeche);
    grund.append(leer);
    // Beide bedecken den Ausschnitt mit viel Rand und wandern mit.
    const legen = () => {
      const g = map.getSize(), ecke = map.containerPointToLayerPoint([-g.x, -g.y]);
      for (const e of [flaeche, leer]) { L.DomUtil.setPosition(e, ecke); e.style.width = 3 * g.x + "px"; e.style.height = 3 * g.y + "px"; }
    };
    map.on("move zoom resize viewreset moveend zoomend", legen);
    legen();
    return (map._s26Nacht = { pane, grund, legen });
  }
  async function nachtPflegen(ebene) {
    if (!ebene._map || (!dunkelheit && !ebene.nachts)) return;
    if (dunkelheit && !ebene.nachts) {
      await lichtHolen();
      if (!ebene._map || !dunkelheit) return;
      const da = nachtFlaechen(ebene._map);
      if (!ebene.nachts) (ebene.nachts = ebene.nachtebene()).addTo(ebene._map);
      da.legen();
      void da.pane.offsetWidth;   // sonst blendet der Browser nicht ueber
    }
    ebene._map.getPane("nacht").style.opacity = dunkelheit;   // die raeumliche Ansicht dunkelt selbst (raum.js): Ihr Licht haengt an den Bloecken
    if (dunkelheit) {
      clearTimeout(ebene.nachtWeg);
      ebene.nachtWeg = 0;
    } else if (!ebene.nachtWeg) {   // am Tag keine Kacheln fuer die Nacht nachladen (erst nach dem Ausblenden)
      ebene.nachtWeg = setTimeout(() => { ebene.nachtWeg = 0; if (ebene.nachts) { ebene.nachts.remove(); ebene.nachts = null; } }, 1000);
    }
  }
  // ---------- "Wo Monster erscheinen": eine eigene Ebene ueber Karte und Nacht (Schalter im Reiter Biome, karte/biome.js) ----------
  // Solange sie an ist, bleibt die Karte flach: Raeumlich kippte Hohes unter dem Rot weg.
  let spawnAn = false;
  async function spawnPflegen(ebene) {
    const map = ebene._map;
    if (!map) return;
    if (!spawnAn || ebene.stand || istNether(grunddim(ebene.dim))) {
      if (ebene.spawns) { ebene.spawns.remove(); ebene.spawns = null; }
      return;
    }
    if (ebene.raumebene) {
      ebene.raumebene.remove();
      ebene.raumebene = null;
      ebene.options.maxNativeZoom = ebene.options.maxZoom;
      ebene._setView(map.getCenter(), map.getZoom());
    }
    await lichtHolen();
    if (!spawnAn || !ebene._map || ebene.spawns) return;
    if (!map.getPane("spawn")) Object.assign(map.createPane("spawn").style, { zIndex: 260, pointerEvents: "none" });
    (ebene.spawns = ebene.spawnebene()).addTo(map);
  }
  window.S26Spawn = (an) => {
    if (an === spawnAn) return;
    spawnAn = an;
    for (const e of [...ebenen]) {
      if (e.nacht || e.spawn || e.raum) continue;
      spawnPflegen(e);
      if (!an) raumPflegen(e);
    }
  };
  // Die raeumliche Ebene zu einer Blockkarte: sobald raum.js da ist und der Browser WebGL 2 kann.
  function raumPflegen(ebene) {
    if (spawnAn || ebene.raumebene || !ebene._map || !window.S26Raum || !S26Raum.moeglich() || !helfer().length) return;
    ebene.raumebene = S26Raum.ebene(ebene, { ab: RAUM_AB - Math.log2(ebene.einheit), auftragen, neuZeichnen, kachelWeg, helferFuer, aufgeschnitten: (dim) => !!hoehle(dim), nacht: () => dunkelheit, zahlen: RAUMZAHL, klein: geraet() !== "rechner" });
    ebene.raumebene.on("add", () => ebenen.add(ebene.raumebene));
    ebene.raumebene.on("remove", () => ebenen.delete(ebene.raumebene));
    ebene.raumebene.addTo(ebene._map);
    ebene.options.maxNativeZoom = Math.min(ebene.options.maxZoom, RAUM_AB - 1 - Math.log2(ebene.einheit));
    ebene._setView(ebene._map.getCenter(), ebene._map.getZoom());
  }
  // Welcher Helfer ein Stueck bekommt: gern der, der die Daten dort schon hat, sonst der mit der kuerzesten Schlange.
  function helferFuer(bx0, bz0) {
    const alle = helfer(), bevorzugt = Math.abs(Math.floor(bx0 / 512) + 7 * Math.floor(bz0 / 512)) % alle.length;
    let beste = bevorzugt, wert = Infinity;
    for (let i = 0; i < alle.length; i++) {
      const hier = (auslastung.get(alle[i]) || 0) * 4 + (i === bevorzugt ? 0 : 1) + i / 100;
      if (hier < wert) { wert = hier; beste = i; }
    }
    return alle[beste];
  }
  function kachelWeg({ tile }) {
    clearTimeout(tile.wartet);
    clearTimeout(tile.nachlegen);
    tile.nochmal = false;
    absagen(tile);
    // iOS Safari zaehlt auch entfernte Leinwaende mit, bis es irgendwann aufraeumt: den Speicher sofort freigeben.
    tile.width = tile.height = 0;
  }

  window.S26Bloecke = {
    // Alle oeffentlichen Kacheln ("x_z") einer Dimension, fuer den Umriss der Karte (karte/umriss.js).
    felder: (dim) => [...Object.keys(window.S26_BLOCKS?.dims?.[dim]?.t || {}), ...Object.keys(gk.dims[dim] || {}), ...(ueber.dims[dim] ? ueber.dims[dim].keys() : [])],
    // Die Bloecke einer Kachel ({ id, h } je drei Ebenen, null: nichts da) und was ein Block ist: fuer inselrand.js.
    spalten: (dim, tx, tz) => Promise.all([bloeckeHolen(), datei(dim, tx, tz, null)]).then(([, t]) => t),
    block: (nummer) => ({ name: (blockname(nummer) || "").split("/")[0], wasser: !!(flagge(nummer) & WASSER) }),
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
      if (stand.startsWith("z:")) {
        const server = window.S26_GEMEINSCHAFT.replace(/^ws/, "http").replace(/\/$/, "");
        const antwort = await fetch(`${server}/geschichte/${stand.slice(2)}/index.json`);
        if (!antwort.ok) return;
        const data = await antwort.json();
        staende[stand] = { zeit: data.dims, basis: `${server}/zeit/${data.e}/` };
        for (const w of helfer()) w.postMessage({ stand, eintrag: staende[stand] });
        return;
      }
      const history = window.S26_GEMEINSCHAFT && window.S26_BLOCKS?.gemeinsam;
      const adresse = history
        ? window.S26_GEMEINSCHAFT.replace(/^ws/, "http").replace(/\/$/, "") + `/geschichte/${stand}/index.json`
        : `${basis()}/alt/${stand.replace(" ", "_").replace(":", "-")}.json`;
      const antwort = await fetch(adresse, zuAusweis && history ? { headers: { Authorization: "Bearer " + zuAusweis } } : {});
      if (!antwort.ok) return;
      const data = await antwort.json();
      staende[stand] = { dims: data.dims, history };
      for (const w of helfer()) w.postMessage({ stand, eintrag: staende[stand] });
    },
    // Gibt es auch fuer ganz weit draussen ein aktuelles Bild?
    vorgerendert: (dim) => !!(vorFuer(dim) || {}).w,
    // Nur fuer tools/vorrendern: ein Uebersichtsbild (512 x 512 Bloecke) ganz aus den Blockdaten, Grundkarte und Eingebautes.
    // Wirft, wenn etwas fehlt: ein unvollstaendiges Bild darf nie als aktuell gelten. stand: { adresse, e, r, k } vom Kartenserver.
    async uebersichtMalen(dim, ux, uz, stand) {
      gk = { adresse: stand.adresse, e: stand.e, r: stand.r, dims: stand.k };
      const c = leinwand(1024), g = c.getContext("2d");
      for (let tz = uz * 2; tz < uz * 2 + 2; tz++) {
        for (let tx = ux * 2; tx < ux * 2 + 2; tx++) {
          const name = `${tx}_${tz}`, stempel = (gk.dims[dim] || {})[name];
          if (!stempel && !verzeichnis(dim).t[name]) continue;
          const t = (!stempel || await glieder(dim, name, stempel)) && (await datei(dim, tx, tz, null));
          if (!t || t.fehlt) throw new Error(`Kachel ${dim} ${name} fehlt`);
          const k = leinwand(512);
          if ((await ausBloecken(k.getContext("2d"), dim, tx * KANTE, tz * KANTE, KANTE, 2, null)) === "luecke") throw new Error(`Kachel ${dim} ${name} unvollstaendig`);
          g.drawImage(k, (tx - ux * 2) * 512, (tz - uz * 2) * 512);
        }
      }
      return c;
    },
    // Dazu das Lichtbild fuer die Nacht (256 Bildpunkte je 512 Bloecke, grau = Helligkeit), null, wenn dort nichts leuchtet.
    async lichtMalen(dim, ux, uz, stand) {
      gk = { adresse: stand.adresse, e: stand.e, r: stand.r, dims: stand.k };
      const da = await blockdaten(dim, ux * 512, uz * 512, 512, 1, null, async () => true, null);
      if (da === "luecke") throw new Error(`Licht ${dim} ${ux}_${uz} unvollstaendig`);
      const hell = da && helligkeiten(da.teil, ux * 512, uz * 512, 256, 256, 2);
      if (!hell) return null;
      const c = leinwand(256), bild = new ImageData(256, 256);
      hell.forEach((h, i) => { bild.data.fill(h, i * 4, i * 4 + 3); bild.data[i * 4 + 3] = 255; });
      c.getContext("2d").putImageData(bild, 0, 0);
      return c;
    },
    // Welche Stelle an diesem Bildpunkt wirklich zu sehen ist: Nah herangezoomt kippt Hohes nach aussen (raum.js). Ohne das: dieselbe Stelle.
    // Ereignisse der Karte (e.latlng) kommen schon so an.
    treffer(latlng) {
      for (const e of ebenen) if (e.raum) return e.treffer(latlng);
      return latlng;
    },
    // Alles ueber der Hoehe y wegschneiden (null: nichts). Jede Kachel zeigt ihr altes Bild, bis das neue fertig ist: Es flackert nichts.
    // Falsch, wenn hier keine Oberwelt gezeigt wird.
    schneiden(y) {
      let da = false;
      for (const e of [...ebenen]) {
        const grund = grunddim(e.dim);
        if (e.stand || !/(^|_)overworld$/.test(grund)) continue;
        da = true;
        const neu = y === null ? grund : `${grund}_h@${y}`;
        if (e.dim === neu) continue;
        e.dim = neu;
        for (const k in e._tiles) {
          const { el, current } = e._tiles[k];
          el.malauftrag.dim = neu;
          if (current) neuZeichnen(el);
          else el.nachholen = true;
        }
        if (e.nachfuehren) e.nachfuehren();
        if (e.raum) e._update();   // aufgeschnitten gehoert ein Stueck mehr Rand dazu
      }
      return da;
    },
    // Die hoechste Stelle im Blick, null: nicht bekannt (weit herausgezoomt).
    hoechste() {
      let h = -Infinity;
      for (const e of ebenen) if (e.raum) for (const k in e._tiles) if (e._tiles[k].current && e._tiles[k].el.hoechste > h) h = e._tiles[k].el.hoechste;
      return h === -Infinity ? null : h;
    },
    // Wie dunkel die Karten sind (0 Tag bis 1 Nacht). false: Hier liegt keine Blockkarte.
    nacht(anteil) {
      dunkelheit = anteil;
      let da = false;
      for (const e of ebenen) if (e.raum) e.nachtWechsel(); else if (!e.nacht && !e.spawn) { nachtPflegen(e); da = true; }
      return da;
    },
    // Die Spielzeit (Takte der Oberwelt, null = unbekannt): Wechselt die Sonnenstufe, werden die sichtbaren Kacheln neu gezeichnet.
    async tageszeit(ticks) {
      await lichtHolen();
      const neu = ticks === null ? 0 : S26Licht.sonnenstufe(ticks);
      if (neu === sonne) return;
      sonne = neu;
      for (const e of ebenen) for (const k in e._tiles) if (e._tiles[k].el.malauftrag && mitSonne(e._tiles[k].el.malauftrag)) neuZeichnen(e._tiles[k].el);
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
      if (!d || (!unterErde && !d.dims[dim]) || !window.DecompressionStream || (stand && !(staende[stand] && (zeitstand(stand) || staende[stand].dims[dim])))) return null;
      const einheit = istNether(dim) ? 8 : 1;
      const Ebene = L.GridLayer.extend({
        // Wie in Leaflet, nur die Kachelstufe waehlen wir selbst (kachelstufe).
        _setView(mitte, zoom, ohneRaeumen, ohneNeues) {
          const gewaehlt = kachelstufe(zoom, flachste(this)), stufe = gewaehlt < this.options.minZoom ? undefined : this._clampZoom(gewaehlt);
          if (!ohneNeues || (this.options.updateWhenZooming && stufe !== this._tileZoom)) {
            this._tileZoom = stufe;
            if (this._abortLoading) this._abortLoading();
            this._updateLevels();
            this._resetGrid();
            if (stufe !== undefined) this._update(mitte);
            if (!ohneRaeumen) this._pruneTiles();
            this._noPrune = !!ohneRaeumen;
          }
          this._setZoomTransforms(mitte, zoom);
        },
        // Leaflets redraw() nimmt den Zoom selbst als Kachelstufe und uebergeht _setView: Beim stufenlosen Zoom entstuenden Kacheln in
        // krummen Stufen (Luecken im Bild). Darum legt es die Kacheln auf demselben Weg neu an wie ein Zoom.
        redraw() {
          if (!this._map) return this;
          this._removeAllTiles();
          this._tileZoom = undefined;
          this._setView(this._map.getCenter(), this._map.getZoom());
          return this;
        },
        createTile(wo, fertig) {
          const feld = document.createElement("canvas");
          const massstab = 2 ** wo.z;
          const punkte = massstab * einheit;                        // Bildschirmpunkte je Block
          // Ganz nah sind es grosse, glatte Flaechen: da genuegt die einfache Aufloesung.
          const nacht = !!this.options.nacht, spawn = !!this.options.spawn, dpr = nacht || spawn ? 1 : aufloesung(punkte);
          feld.width = feld.height = Math.round(256 * dpr);
          const auftrag = {
            dim: ebene.dim, stand, breite: feld.width, s: punkte * dpr, fern: punkte * dpr <= 2, anzahl: 256 / punkte, z: wo.z,
            // Ganz weit draussen (unter Zoom -3) liegt die Grundkarte; die Blockkarte zeigt dort nur, was neuer ist.
            nurNeues: false,
            bx0: ((wo.x * 256) / massstab + meta.x0) / einheit,
            bz0: ((wo.y * 256) / massstab + meta.height + meta.z0) / einheit
          };
          if (nacht) Object.assign(auftrag, { nacht, fern: punkte < 1 });
          else if (spawn) Object.assign(auftrag, { spawn, fern: false });
          if (spawn && punkte >= 1) feld.style.imageRendering = "pixelated";
          else if (punkte >= d.cell / 2) feld.style.imageRendering = "pixelated";
          feld.malauftrag = Object.assign({}, auftrag);
          const g = feld.getContext("2d");
          feld.addEventListener("contextlost", frischBald);
          const alle = helfer();
          if (!alle.length) {
            malen(g, auftrag).then(() => fertig(null, feld), (e) => fertig(e, feld));
            return feld;
          }
          feld.helfer = helferFuer(auftrag.bx0, auftrag.bz0);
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
      let ebene = null;
      const bereich = () => {
        const b = L.latLngBounds(rahmen.getSouthWest(), rahmen.getNorthEast());
        if (stand || geheimAus || !gs) return b;
        const seite = KANTE * einheit;
        for (const d of echteDims(ebene ? ebene.dim : dim)) {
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
      ebene = new Ebene({
        tileSize: 256, minZoom: unterste - 12, maxZoom, maxNativeZoom: maxZoom, noWrap: true, keepBuffer: 1,
        bounds: bereich(), updateWhenZooming: false, zIndex: 100, className: "block-kacheln"
      });
      Object.assign(ebene, { stand, dim, einheit, meta });
      // Neuer Bestand, Anmelden, Abmelden: Waechst der Ausschnitt, kommen nur die neuen Kacheln dazu; wird er kleiner, alles neu.
      const nachfuehren = () => {
        const alt = ebene.options.bounds, neu = bereich();
        if (neu.equals(alt)) return;
        for (const e of [ebene, ebene.nachts, ebene.spawns, ebene.raumebene]) {
          if (!e) continue;
          e.options.bounds = neu;
          if (e._map) { if (neu.contains(alt)) e._update(); else e.redraw(); }
        }
        window.dispatchEvent(new Event("s26bereich"));
      };
      ebene.nachfuehren = nachfuehren;
      const meldungen = ["s26geschuetzt", "s26-kacheln-stand"];
      // Harte Pixel nur beim Vergroessern: Verkleinert liesse der Browser sonst ganze Bildspalten weg (fehlende Kanten, Flimmern).
      const glaetten = () => {
        const map = ebene._map, feld = map && ebene.getContainer();
        if (!feld) return;
        const zoom = map.getZoom(), stufe = kachelstufe(zoom, flachste(ebene));
        feld.classList.toggle("glatt", (window.devicePixelRatio || 1) * 2 ** (zoom - stufe) < aufloesung(2 ** stufe * einheit) * 0.99);
      };
      if (!document.getElementById("block-glatt")) {
        const stil = document.createElement("style");
        stil.id = "block-glatt";
        stil.textContent = ".block-kacheln.glatt .leaflet-tile, .nacht-kacheln .leaflet-tile { image-rendering: auto !important; }" +
          ".leaflet-nacht-pane { mix-blend-mode: multiply; pointer-events: none; opacity: 0; transition: opacity .6s linear; }" +
          "@media (prefers-reduced-motion: reduce) { .leaflet-nacht-pane { transition: none; } }";
        document.head.append(stil);
      }
      // Die Nacht-Ebene dazu, erst wenn es zum ersten Mal dunkel wird. Nur die Oberwelt hat Tag und Nacht.
      ebene.nachtebene = () => {
        const n = new Ebene({
          tileSize: 256, minZoom: unterste - 4, maxZoom, maxNativeZoom: maxZoom, noWrap: true, keepBuffer: 1, bounds: ebene.options.bounds,
          updateWhenZooming: false, pane: "nacht", className: "nacht-kacheln", nacht: true
        });
        Object.assign(n, { stand, dim: ebene.dim, einheit, meta, nacht: true });
        n.on("add", () => ebenen.add(n));
        n.on("remove", () => ebenen.delete(n));
        n.on("tileunload", kachelWeg);
        return n;
      };
      // Die Ebene "Wo Monster erscheinen" dazu, solange der Schalter an ist. Erst ab einem halben Bildschirmpunkt je Block.
      ebene.spawnebene = () => {
        const s = new Ebene({
          tileSize: 256, minZoom: unterste - 2, maxZoom, maxNativeZoom: Math.min(maxZoom, RAUM_AB - 1 - Math.log2(einheit)),
          noWrap: true, keepBuffer: 1, bounds: ebene.options.bounds, updateWhenZooming: false, pane: "spawn", spawn: true
        });
        Object.assign(s, { stand, dim: ebene.dim, einheit, meta, spawn: true });
        s.on("add", () => ebenen.add(s));
        s.on("remove", () => ebenen.delete(s));
        s.on("tileunload", kachelWeg);
        return s;
      };
      ebene.on("add", () => { meldungen.forEach((m) => window.addEventListener(m, nachfuehren)); nachfuehren(); window.dispatchEvent(new Event("s26bereich")); ebenen.add(ebene); ebene._map.on("zoomend", glaetten); glaetten(); raumHolen(); raumPflegen(ebene); nachtPflegen(ebene); spawnPflegen(ebene); setTimeout(livePruefen); setTimeout(leitungPruefen); });
      ebene.on("remove", () => { meldungen.forEach((m) => window.removeEventListener(m, nachfuehren)); ebenen.delete(ebene); if (ebene._map) ebene._map.off("zoomend", glaetten); if (ebene.nachts) { ebene.nachts.remove(); ebene.nachts = null; } if (ebene.spawns) { ebene.spawns.remove(); ebene.spawns = null; } if (ebene.raumebene) { ebene.raumebene.remove(); ebene.raumebene = null; } setTimeout(leitungPruefen); });
      // Was nicht mehr gebraucht wird, muss der Helfer nicht mehr zeichnen.
      ebene.on("tileunload", kachelWeg);
      return ebene;
    }
  };
})();
