// Die Karte aus Blockdaten zeichnen (hd/daten/, geschrieben von mod_kacheln.py): Der Browser setzt das Bild selbst aus den
// Texturen zusammen, mit Relief und Schatten. Weit herausgezoomt kommen fertige Uebersichtsbilder.
// Gezeichnet wird in Hintergrund-Arbeitern (diese Datei noch einmal als Worker), damit Schieben und Zoomen nicht stocken.
// Die Teile teilen sich window.S26Kacheln (K); veraenderliche Werte stehen dort. In dieser Reihenfolge geladen:
//   blockkacheln.js  Umgebung, Block-Atlas, Texturen und Malen einzelner Bildpunkte
//   kacheldaten.js   Daten einer Kachel: Grundkarte, Aenderungspakete, Gemeinschaftskarte, Blocksaeulen, Schnitt
//   kachelmalen.js   eine Kachel zeichnen: Bloecke, Uebersichtsbilder, Nacht, Monster
//   kachelhelfer.js  das raeumliche Stueck und die Schlangen im Arbeiter
//   kachelseite.js   nur die Seite: Helfer, Auftraege, Vorausladen, Live-Leitung, geschuetzte Schicht
//   kachelebene.js   nur die Seite: Leaflet-Ebenen, Nacht und window.S26Bloecke
(() => {
  const K = (globalThis.S26Kacheln = {});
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
    s.onload = () => { for (const e of [...K.ebenen]) if (!e.nacht && !e.spawn && !e.raum) K.raumPflegen(e); };
    document.head.append(s);
  };
  K.daten = null; K.pfad = ""; K.vorab = null;   // im Arbeiter: was die Seite in window.S26_BLOCKS und S26_VOR hat
  const staende = {};            // Wochenstaende der Zeitleiste: Datum -> { dims }
  const KANTE = 256, RAND = 24, RAUMRAND = 76, WASSER = 2, NETHER_DECKE = 120;   // Decke und Dach des Nethers liegen bei Y 123 bis 127
  const dateien = new Map(), bilder = new Map(), toene = new Map();
  K.bildPunkte = 0; K.helferZahl = 1;   // belegte Bildpunkte in bilder; so viele Helfer teilen sich den Speicher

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
  K.grenzen = ARBEITER ? GRENZEN.rechner : GRENZEN[geraet()];   // Helfer bekommen ihre mit der ersten Nachricht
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
  K.atlas = null;

  // ---------- Block-Atlas: die Bilder der Bloecke, einmal fuer alle (bloecke/bloecke.json + bloecke/atlas.png, geschrieben von texturen.mjs) ----------
  // Die Mod schickt nie Bilder, nur Blocknamen. Nummern von BLOCK_AB an sind Stellen in dieser Liste, 40000 und mehr nennt der Server selbst
  // (Bloecke, die er noch nicht kennt: sie kommen mit Namen und Farbe und werden als einfache Farbflaeche gezeigt).
  const BLOCK_AB = 20000, BLOCK_BIS = 40000;
  K.bloecke = null; let bloeckeLaeuft = null; K.bloeckeStand = 0; K.bloeckeLuecke = false;
  function bloeckeHolen() {
    if (K.bloecke) return Promise.resolve(K.bloecke);
    if (!bloeckeLaeuft) {
      bloeckeLaeuft = (async () => {
        try {
          const basis = new URL("bloecke/", ARBEITER ? self.location.href : SELBST || location.href).href;
          const antwort = await fetch(`${basis}bloecke.json`, { cache: "no-cache" });   // nie eine alte Liste aus dem Browser-Speicher: Nummern jenseits davon waren graue Flaechen
          if (!antwort.ok) return null;
          const d = await antwort.json();
          // Seitenansichten und die Namen der Grundkarte (geschrieben von texturen.mjs): Fehlen sie, gilt die Oberseite.
          const dazu = async (name) => { try { const a = await fetch(`${basis}${name}?v=${d.v}`); return a.ok ? await a.json() : null; } catch (e) { return null; } };
          const [bildAtlas, seiten, seitenbild, grund] = await Promise.all([K.bild(`${basis}atlas.png?v=${d.v}`), dazu("seiten.json"), K.bild(`${basis}seiten.png?v=${d.v}`), dazu("grund.json")]);
          K.bloeckeStand = Date.now();
          if (!bildAtlas || !Array.isArray(d.bloecke)) return null;
          K.bloecke = { ab: d.ab, cols: d.cols, cell: d.cell, liste: d.bloecke, bild: bildAtlas, namen: new Map(d.bloecke.map((b, i) => [b[0], i])),
            seiten: seiten && seitenbild ? { ...seiten, bild: seitenbild } : null, grund };
          seitentexturen.clear();
          leuchten.fill(255);
          return K.bloecke;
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
    const c = K.leinwand(32), g = c.getContext("2d");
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
          const antwort = await K.holen(`${basis}modelle.json`, { cache: "no-cache" });
          if (!antwort.ok) return;
          const d = await antwort.json(), bogen = await K.bild(`${basis}modelle.png?v=${d.v}`);
          if (!bogen) throw new Error("modelle.png fehlt");
          const c = K.flaeche(bogen.width, bogen.height), g = c.getContext("2d", { willReadFrequently: true });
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
  const imAtlas = (eigen) => (eigen && eigen.name !== undefined && K.bloecke ? K.bloecke.namen.get(eigen.name) : undefined);
  // Stelle im Block-Atlas zu dieser Nummer; undefined, wenn sie nicht darin liegt.
  const stelle = (nummer, eigen) => {
    const i = imAtlas(eigen);
    return i !== undefined ? i : !eigen && nummer < BLOCK_BIS ? nummer - BLOCK_AB : undefined;
  };
  // Bild und Stelle darin nach der Nummer. Nummern vor BLOCK_AB stehen im Atlas der Grundkarte.
  function quelle(nummer) {
    if (nummer < BLOCK_AB) {
      const { cols, cell } = K.info();
      return [K.atlas, (nummer % cols) * cell, Math.floor(nummer / cols) * cell];
    }
    const eigen = K.ueber.tex.get(nummer) || K.gkTex.get(nummer) || K.slTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) {
      if (!K.bloecke || i >= K.bloecke.liste.length) { K.bloeckeLuecke = true; return [grau(), 0, 0]; }
      return [K.bloecke.bild, (i % K.bloecke.cols) * K.bloecke.cell, Math.floor(i / K.bloecke.cols) * K.bloecke.cell];
    }
    return [eigen && eigen.bild ? eigen.bild : grau(), 0, 0];
  }
  function flagge(nummer) {
    if (nummer < BLOCK_AB) return K.info().flags[nummer];
    const eigen = K.ueber.tex.get(nummer) || K.gkTex.get(nummer) || K.slTex.get(nummer);
    const i = stelle(nummer, eigen);
    if (i !== undefined) return K.bloecke && i < K.bloecke.liste.length ? K.bloecke.liste[i][1] : 1;
    return eigen ? eigen.flags : 1;
  }

  // Name des Blocks zu dieser Nummer, oder null. Die Nummern der Grundkarte stehen in grund.json (nur fuer ihren Atlas).
  function blockname(nummer) {
    if (nummer < BLOCK_AB) return (K.bloecke && K.bloecke.grund && K.bloecke.grund.atlas === K.info().atlas && K.bloecke.grund.namen[nummer]) || null;
    const eigen = K.ueber.tex.get(nummer) || K.gkTex.get(nummer) || K.slTex.get(nummer);
    if (eigen) return eigen.name || null;
    const b = K.bloecke && K.bloecke.liste[nummer - BLOCK_AB];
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
    const s = K.bloecke && K.bloecke.seiten, i = s && name ? s.seiten[name] : undefined;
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

  // Mittlere Farbe einer Textur (nicht vorvervielfacht, Deckung getrennt), fuer Bloecke mit nur ein, zwei Bildpunkten: dann zaehlt nur der Durchschnitt.
  const mittelwerte = new Map();
  function mittel(nummer) {
    let m = mittelwerte.get(nummer);
    if (m) return m;
    const [bogen, x, y] = quelle(nummer), zelle = K.info().cell;
    let von = bogen, vx = x, vy = y, c = null;
    for (let n = zelle; n > 4; n /= 2) {
      c = K.leinwand(n / 2);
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
      c = K.flaeche(von.width / 2, von.height / 2);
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
      const g = K.leinwand(zelle).getContext("2d", { willReadFrequently: true });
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
      const [bogen, qx, qy] = quelle(nummer), daten = ausschnitt(bogen, qx, qy, kante, K.info().cell);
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
      if (pixelPunkte <= K.grenzen.pixel) break;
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
    const zelle = K.info().cell, [bildquelle, qx, qy] = quelle(nummer);
    const g = K.leinwand(zelle).getContext("2d", { willReadFrequently: true });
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
    return K.merken(toene, `loch/${nummer}/${farbe}`, K.grenzen.toene, () => {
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

  Object.assign(K, {
    ARBEITER, BLOCK_AB, FLACH_BIS, KANTE, NETHER_DECKE, RAND, RAUMRAND, SELBST, WASSER, abgelegt, bildLegen, bilder,
    blockname, bloeckeHolen, dateien, farbeLegen, farbflaeche, flachton, flagge, formbild, formenHolen, freigeben, gemischt,
    geraet, gleichfoermig, hatLoecher, laubfarbe, laubgrau, leuchtet, lichtHolen, lochdaten, lochfarbe, mittel, mittelwerte,
    modellFuer, neueTextur, pixelTextur, pixeltexturenLeeren, raumHolen, rgbZerlegen, seitentextur, staende, texturMessung,
    toene,
  });
  if (ARBEITER) importScripts(...["kacheldaten.js", "kachelmalen.js", "kachelhelfer.js"].map(daneben));
})();
