// Teil von blockkacheln.js: eine Kachel zeichnen (Bloecke, Uebersichtsbilder, Nacht, Monster).
(() => {
  const K = globalThis.S26Kacheln;
  const {
    ARBEITER, FLACH_BIS, KANTE, NETHER_DECKE, RAND, WASSER, abgelegt, basis, bild, bildLegen, blockname, bloeckeHolen, datei,
    echteDims, farbeLegen, flachton, flagge, gemischt, geschuetztStand, gleichfoermig, glieder, hatLoecher, info, istNether,
    laubfarbe, laubgrau, leinwand, leuchtet, lichtHolen, lochdaten, lochfarbe, merken, mittel, mittelwerte, pixelTextur,
    pixeltexturenLeeren, rgbZerlegen, toene, uebersichtsbild, verzeichnis, zeitstand, zellbilder,
  } = K;
  async function atlasHolen() {
    if (!K.atlas) K.atlas = bild(`${basis()}/atlas.png?v=${info().atlas}`);
    if (!K.atlas.then) return K.atlas;
    const laeuft = K.atlas, da = await laeuft;
    if (K.atlas === laeuft) K.atlas = da;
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
        const erwartet = !stand && echteDims(dim).some((d) => verzeichnis(d).t[name] || (K.gk.dims[d] && K.gk.dims[d][name]) || geschuetztStand(d, name));
        laden.push(datei(dim, tx, tz, stand, s >= 1).then((t) => {
          // Aufgeschnittene Kacheln setzen nur den Ausschnitt zusammen, den dieses Bild liest (kacheldaten.js, hoehlendatei).
          if (t?.bereit) t.bereit(x1 - RAND * mal - tx * 256, z1 - RAND * mal - tz * 256, x2 + RING * mal - tx * 256, z2 + RING * mal - tz * 256);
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
    if (K.bloeckeLuecke && Date.now() - K.bloeckeStand > 60000) {
      K.bloeckeLuecke = false;
      K.bloecke = null;
      toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear();
      zellbilder.clear();
      await bloeckeHolen();
    }
    const { da, laden, luecke } = dateienHolen(dim, bx0, bz0, anzahl, stand, s);
    if (!stand && K.ueber.laden.length) laden.push(...K.ueber.laden);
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
  const eis = (nummer) => /(^|:|_)ice$/.test(blockname(nummer) || "");
  function oberflaeche(teil, x, z) {
    const t = teil(x, z);
    if (!t) return NaN;
    const q = platzIn(x, z);
    // Wasser und eine Eisdecke liegen obenauf: ihre Hoehe zaehlt, nicht die des Grunds darunter.
    if (t.id[q] && (flagge(t.id[q]) & WASSER || eis(t.id[q]))) return t.h[q];
    if (t.id[EBENE + q] && flagge(t.id[EBENE + q]) & WASSER) return t.h[EBENE + q];   // unter einer Seerose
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

  // Vorgerenderte Bilder mit dem Eingebauten (tools/vorrendern, Verzeichnis unter hd/vor/). Hat der Betreiber seither etwas
  // zurueckgenommen (e oder r), gelten sie nicht mehr.
  const vorGilt = { m: null, grund: null, dims: {} };
  function vorFuer(dim) {
    const m = ARBEITER ? K.vorab : window.S26_VOR;
    // Eigene Karten (gemeinsam) haben nichts Vorgerendertes: das Verzeichnis gehoert zur Hauptwelt.
    if (!m || info().gemeinsam || (K.gk.e && (K.gk.e !== m.e || (K.gk.r || 0) !== m.r))) return null;
    let d = m.dims[dim];
    // Ab rv 5 stehen in den Bildern alle Bloecke, auch die der Grundkarte (g: deren Fassung). Kam seither eine neue, gilt wieder das Grundbild.
    if (d && m.rv >= 5) {
      const grund = verzeichnis(dim).u || {};
      if (vorGilt.m !== m || vorGilt.grund !== grund) { vorGilt.m = m; vorGilt.grund = grund; vorGilt.dims = {}; }
      d = vorGilt.dims[dim] || (vorGilt.dims[dim] = { ...d, voll: true, u: Object.fromEntries(Object.entries(d.u).filter(([name, e]) => (e.g || 0) === (grund[name] || 0))) });
    }
    // weit: Die ganz weiten Bilder enthalten die Grundbilder ihres Laufs. Sie gelten nur, solange seither keine neue Grundkarte kam.
    // wp: Kantenlaenge der ganz weiten Bilder (aeltere Laeufe: 512). wk: dieselben mit 512 Punkten daneben (nicht in aelteren Laeufen).
    // Ganz weite Bilder hat nicht jede Dimension (der Nether ist dafuer zu klein): dann keine leere Liste.
    return d ? { u: d.u, voll: !!d.voll, n: d.n || null, wp: m.wp || 512, wk: d.wk || null, w: m.rv >= 2 && m.atlas === info().atlas && Date.parse(m.t) >= (info().v || 0) * 1000 && Object.keys(d.w || {}).length ? d.w : null } : null;
  }
  // Reichen die ganz weiten Bilder bei s Bildpunkten je Block? Eines ersetzt 16 Uebersichtsbilder, das wiegt eine leichte
  // Vergroesserung (bis anderthalbfach) auf.
  const reichtWeit = (vor, s) => !!(vor && vor.w) && s <= (vor.wp / 2048) * 1.5;

  // Die Uebersichtsbilder unter einer Flaeche holen: je Platz das Versprechen auf die Bilder uebereinander.
  // grob: die weiten Bilder auch dann, wenn sie fuer s zu grob sind (Vorschau, bis die scharfen da sind).
  function uebersichtHolen(dim, bx0, bz0, anzahl, s, stand, grob = false) {
    const da = verzeichnis(dim, stand).u || {}, plaetze = [], vor = stand ? null : vorFuer(dim);
    // Ganz weit: ein Bild je 2048 statt je 512 Bloecke (schon mit Grundbild und Eingebautem).
    const weit = grob ? !!(vor && vor.w) : reichtWeit(vor, s);
    const kante = weit ? 2048 : 512;
    // Herausgezoomt braucht ein Bild weniger Punkte als seine 1024: gleich so klein dekodieren (naechste Zweierpotenz darueber).
    const voll = weit ? vor.wp : 1024;
    const punkte = 2 ** Math.ceil(Math.log2(Math.max(64, kante * s)));
    for (let uz = Math.floor(bz0 / kante); uz * kante < bz0 + anzahl; uz++) {
      for (let ux = Math.floor(bx0 / kante); ux * kante < bx0 + anzahl; ux++) {
        const name = `${ux}_${uz}`, v = da[name], neu = vor && !weit && vor.u[name];
        // Das Vorgerenderte zeigt alles (ab rv 5). Aeltere Bilder zeigen nur das Eingebaute: Dann gehoert das Grundbild darunter.
        const adressen = [];
        if (weit) {
          // Reichen 512 Punkte (Handy weit draussen, oder die grobe Vorschau), genuegt das kleine Bild: ein Drittel der Daten.
          const klein = vor.wk && vor.wk[name] && (grob || punkte <= 512);
          if (klein) adressen.push(`../vor/${dim}/wk/${name}-${vor.wk[name]}.webp`);
          else if (vor.w[name]) adressen.push(`../vor/${dim}/w/${name}-${vor.w[name]}.webp`);
        }
        else {
          // Die Grundbilder des Nethers zeigen noch Ebenen unter der Decke: heute gelten dort nur die vorgerenderten.
          if (v && !(neu && neu.f && vor.voll) && !(istNether(dim) && !stand)) adressen.push(stand && !zeitstand(stand) ? `alt/${v}.webp` : `${dim}/u/${name}.webp?v=${v}`);
          if (neu && neu.f) adressen.push(`../vor/${dim}/u/${name}-${neu.f}.webp`);
        }
        if (!adressen.length) continue;
        const hat = (adresse) => (adresse.includes("/wk/") ? 512 : voll);   // so viele Punkte hat die Datei
        plaetze.push({ ux, uz, kante, bilder: Promise.all(adressen.map((adresse) => uebersichtsbild(adresse, punkte < hat(adresse) ? punkte : 0))) });
      }
    }
    return plaetze;
  }

  async function ausUebersicht(g, dim, bx0, bz0, anzahl, s, stand, mess = null, pause = async () => true, grob = false) {
    const datenT = Date.now();
    let luecke = false;
    const laden = uebersichtHolen(dim, bx0, bz0, anzahl, s, stand, grob).map(({ ux, uz, kante, bilder: warten }) => warten.then((bs) => {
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

  // Hat der Nether unter dieser Flaeche fuer alles, was es dort gibt, ein vorgerendertes Bild?
  function netherBilder(a) {
    const vor = vorFuer(a.dim);
    if (!vor || !vor.voll) return false;
    const listen = [verzeichnis(a.dim).t, K.gk.dims[a.dim] || {}], neu = K.ueber.dims[a.dim];
    const da = (name) => listen.some((l) => l[name]) || !!neu?.has(name);
    for (let uz = Math.floor(a.bz0 / 512); uz * 512 < a.bz0 + a.anzahl; uz++) {
      for (let ux = Math.floor(a.bx0 / 512); ux * 512 < a.bx0 + a.anzahl; ux++) {
        if (vor.u[`${ux}_${uz}`]?.f) continue;
        if ([0, 1, 2, 3].some((i) => da(`${ux * 2 + (i & 1)}_${uz * 2 + (i >> 1)}`))) return false;
      }
    }
    return true;
  }

  // Eine Kachel zeichnen. Bis 2 Bildschirmpunkte je Block sind die fertigen Uebersichtsbilder (2 Pixel je Block) scharf.
  // Die Grundbilder des Nethers enthalten noch alte Staende aus einer Ebene unter der Decke. Heute zaehlen dort darum nur die
  // vorgerenderten (ohne diese Staende); fehlt eines, wird aus den Blockdaten gezeichnet.
  function mitUebersicht(a) {
    if (a.nacht || a.spawn || !a.fern) return false;
    if (a.dim === "nether" && (!a.stand || zeitstand(a.stand))) return !a.stand && netherBilder(a);
    return Object.keys(verzeichnis(a.dim, a.stand).u || {}).length > 0;
  }

  async function malen(g, a) {
    // Ganz weit draussen sind die Aenderungen weniger Tage nicht zu sehen, und alle Kacheln dafuer zu laden waere zu viel.
    if (zeitstand(a.stand) && a.s <= 0.25) a = { ...a, stand: null };
    if (a.nacht) return void await nachtMalen(g, a);
    if (a.spawn) return void await spawnMalen(g, a);
    // Getrennt aufrufen: Die beiden nehmen nach stand Verschiedenes. Gemeinsam bekam ausUebersicht null als pause, und ohne
    // Zeichen-Helfer (Browser ohne OffscreenCanvas) blieb die herausgezoomte Karte schwarz.
    if (!a.nurNeues) {
      if (mitUebersicht(a)) await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand);
      else await ausBloecken(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, undefined, null, null, a.sonne);
    }
    if (mitUebersicht(a) && (!a.stand || zeitstand(a.stand))) await geaendertes(g, a);
  }

  // Ein selbst gezeichnetes Stueck ferner Kacheln. null, wenn etwas fehlte: dann bleibt das Bild darunter stehen.
  async function zellbild(a, schluessel, x0, z0, anzahl, punkte) {
    const c = await merken(zellbilder, schluessel, K.grenzen.zellbilder, async () => {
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
    const alle = new Map((!z && K.ueber.zellen[a.dim]) || []);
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
    for (const [name, v] of Object.entries((!z && K.gk.dims[a.dim]) || {})) {
      const [tx, tz] = name.split("_").map(Number), u = vor && vor.u[`${tx >> 1}_${tz >> 1}`];
      if (!(u && u.k[name] === v)) dazu(name, v, false, `${K.gk.e}-${v}`);
    }
    // Die geschuetzte Schicht steckt nie in einem Uebersichtsbild.
    for (const [name, v] of Object.entries((!z && !K.geheimAus && K.gs && K.gs.dims[a.dim]) || {})) if (v) dazu(name, v, true, `+s${K.gs.e}-${v}`);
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

  Object.assign(K, {
    EBENE, atlasHolen, ausBloecken, ausUebersicht, blockdaten, dateienHolen, geaendertes, helligkeiten, malen, mitUebersicht,
    nachtMalen, nachtbilder, oberflaeche, platzIn, reichtWeit, spawnMalen, uebersichtHolen, vorFuer,
  });
})();
