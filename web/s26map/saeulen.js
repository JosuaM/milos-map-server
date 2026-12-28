// Blocksaeulen: je Chunk die echten Bloecke mit freier Seite (Waende, Fenster, Ueberhaenge, Raeume, Hoehlen), von der Mod erfasst und vom
// Kartenserver geliefert (server-karte/src/saeulen.js). Daraus zeichnet die Karte nah herangezoomt die Welt, wie sie ist, und schneidet sie
// auf jeder Hoehe auf. Dieselbe Form und Rechnung hat die Mod (Home: apps/minecraft-karte, core/Pillars.java): Wer hier etwas aendert,
// aendert es dort auch. Laeuft in den Zeichen-Helfern (importScripts), auf der Seite und unter Node (server-karte/test/saeulenbild.test.mjs).
(function (welt) {
  const OBEN = 1, UNTEN = 2, NORD = 4, OST = 8, SUED = 16, WEST = 32, SEITEN = NORD | OST | SUED | WEST;
  const DECKT = 1, WASSER = 2;
  // KREUZ: Kleinzeug ohne feste Form (Blumen, Saat, Fackeln), gezeichnet als gekreuzte Flaechen mit seinem Bild; sein Quader nennt nur Platz
  // und Hoehe. FLAMME: Ueber den Quadern brennt ein Feuer. Wie in der Mod (core/Pillars.java).
  const KREUZ = 8, FLAMME = 16;
  const ARM = 0.45, FACKEL = 2.5;   // Ausladung der gekreuzten Flaechen; so viel groesser ist eine stehende Fackel von oben
  const LEER = [];

  // Ein ausgepackter Chunk. Die Saeulen werden erst beim Gebrauch gelesen: So bleibt er klein im Speicher.
  function lesen(roh) {
    const b = new Uint8Array(roh.buffer || roh, roh.byteOffset || 0, roh.byteLength), text = new TextDecoder();
    let o = 0;
    const zwei = () => b[o++] | (b[o++] << 8), farbe = () => (b[o++] << 16) | (b[o++] << 8) | b[o++];
    if (b[o++] !== 1) return null;
    const arten = [], toene = [], ab = new Uint32Array(256);
    for (let n = zwei(); n > 0; n--) {
      const laenge = b[o++], name = text.decode(b.subarray(o, (o += laenge))), flags = b[o++], c = farbe(), zahl = b[o++], quader = [];
      for (let i = 0; i < zahl; i++, o += 6) quader.push([...b.subarray(o, o + 6)]);
      arten.push({ name, flags, farbe: c, quader });
    }
    for (let n = zwei(); n > 0; n--) toene.push(farbe());
    for (let i = 0; i < 256; i++) { ab[i] = o; o += 1 + b[o] * 8; }
    return o > b.length ? null : { b, ab, arten, toene };
  }
  // Die Saeule x, z eines Chunks von oben nach unten: Stuecke { oben, zahl, art, seiten, ton } (ton -1: ohne Biomfarbe).
  function saeule(chunk, x, z) {
    if (!chunk) return LEER;
    const { b, ab, arten, toene } = chunk, aus = [];
    let o = ab[((x & 15) << 4) | (z & 15)];
    for (let n = b[o++]; n > 0; n--, o += 8) {
      const ton = b[o + 6] | (b[o + 7] << 8);
      aus.push({ oben: ((b[o] | (b[o + 1] << 8)) << 16) >> 16, zahl: b[o + 2] + 1, art: arten[b[o + 3] | (b[o + 4] << 8)], seiten: b[o + 5], ton: ton ? toene[ton - 1] : -1 });
    }
    return aus;
  }
  const unterste = (s) => s.oben - s.zahl + 1;
  const gleich = (a, b) => a === b || (a.name === b.name && a.flags === b.flags && a.quader.length === b.quader.length);

  // Aussen und innen zusammen: Ein Block kann in beiden stehen, mit verschiedenen freien Seiten.
  function zusammen(a, b) {
    if (!a.length) return b;
    if (!b.length) return a;
    const aus = [];
    let i = 0, j = 0, y = Infinity;
    while (i < a.length || j < b.length) {
      const p = a[i], q = b[j], von = Math.max(p ? Math.min(p.oben, y) : -Infinity, q ? Math.min(q.oben, y) : -Infinity);
      const inP = !!p && Math.min(p.oben, y) === von, inQ = !!q && Math.min(q.oben, y) === von;
      let bis = -Infinity, seiten = 0;
      if (p) bis = Math.max(bis, inP ? unterste(p) : p.oben + 1);
      if (q) bis = Math.max(bis, inQ ? unterste(q) : q.oben + 1);
      for (const s of [inP && p, inQ && q]) if (s) seiten |= (s.seiten & SEITEN) | (von === s.oben ? s.seiten & OBEN : 0) | (bis === unterste(s) ? s.seiten & UNTEN : 0);
      const s = inP ? p : q, letztes = aus[aus.length - 1], zahl = von - bis + 1;
      if (letztes && unterste(letztes) === von + 1 && gleich(letztes.art, s.art) && letztes.ton === s.ton && letztes.zahl + zahl <= 256 &&
          (letztes.seiten & SEITEN) === (seiten & SEITEN) && !(letztes.seiten & UNTEN) && !(seiten & OBEN)) {
        letztes.zahl += zahl;
        letztes.seiten |= seiten;
      } else aus.push({ oben: von, zahl, art: s.art, seiten, ton: s.ton });
      y = bis - 1;
      if (p && unterste(p) > y) i++;
      if (q && unterste(q) > y) j++;
    }
    return aus;
  }

  // Was auf der Hoehe y steht: "frei", "block" oder "fels" (unbekannt, niemand hat hineingesehen).
  // So hoch ueber einem Boden, dessen Decke niemand kennt (aus Xaeros Hoehlenschichten), gilt die Stelle als frei (Pillars.java, HEADROOM).
  const LUFT = 16;
  function schnitt(s, y) {
    let ueber = null;
    for (const r of s) {
      if (unterste(r) > y) { ueber = r; continue; }
      if (r.oben >= y) return "block";
      if (r.seiten & OBEN && r.oben >= y - LUFT) return "frei";
      break;
    }
    return !ueber || ueber.seiten & UNTEN || !(ueber.art.flags & DECKT) ? "frei" : "fels";
  }
  // Die Saeule bis zur Hoehe y; ein durchgeschnittener Block zeigt seine Schnittflaeche.
  function bis(s, y) {
    let i = 0;
    while (i < s.length && unterste(s[i]) > y) i++;
    if (i === s.length) return LEER;
    const aus = s.slice(i), r = aus[0];
    if (r.oben >= y) aus[0] = { ...r, oben: y, zahl: y - unterste(r) + 1, seiten: r.seiten | OBEN };
    return aus;
  }
  // Der Boden, auf den man von der Hoehe y aus sieht; null: keiner bekannt.
  const boden = (s, y) => bis(s, y).find((r) => r.seiten & OBEN && r.art.flags & DECKT) || null;

  // ---------- Das Netz ----------
  // Zahlen je Ecke: x, z, Hoehe ueber dem Grund, u, v (in Bloecken), Kachel (-1: das flache Bild), Helligkeit, Hoehe ueber dem Fuss der Wand.
  const ZAHLEN = 8;
  const HELL = { [NORD]: 0.8, [SUED]: 0.8, [OST]: 0.62, [WEST]: 0.62 };   // wie im Spiel
  const SCHATTEN = 0.74, JE_SCHATTEN = 0.05;   // Boden unter einem Dach liegt im Schatten
  const DECKEL = 4, JE_DECKEL = 0.09;   // unter einem Dach: je Block weiter hinein dunkler
  const FREI = 9;                       // kein Fuss in der Naehe
  // Sammelt Vierecke. Die Ecken stehen in der Reihenfolge oben links, oben rechts, unten links, unten rechts, von vorn gesehen.
  function sammler() {
    let feld = new Float32Array(4096), o = 0;
    return {
      ecke(x, z, h, u, v, kachel, hell, fuss) {
        if (o + ZAHLEN > feld.length) { const neu = new Float32Array(feld.length * 2); neu.set(feld); feld = neu; }
        feld[o] = x; feld[o + 1] = z; feld[o + 2] = h; feld[o + 3] = u; feld[o + 4] = v; feld[o + 5] = kachel; feld[o + 6] = hell; feld[o + 7] = fuss;
        o += ZAHLEN;
      },
      get zahl() { return o / ZAHLEN / 4; },
      werte: () => feld.subarray(0, o)
    };
  }
  const RICHTUNGEN = [[NORD, 0, -1], [OST, 1, 0], [SUED, 0, 1], [WEST, -1, 0]];

  // n: Kante des Stuecks. saeulen(x, z): die Stuecke der Saeule oder null (dort zeichnet licht.js netz()). sicht(x, z): Hoehe, auf die man
  // von oben sieht (auch ein paar Bloecke neben dem Stueck). grund: Hoehen an den Blockecken (licht.js grundhoehe). kachel(art, ton, seite):
  // Nummer der Kachel (seite 0 oben, 1 Nord und Sued, 2 Ost und West, 3 das Bild der gekreuzten Flaechen bzw. der Flamme). klar(art): durchscheinend. fest und durch sammeln die Vierecke.
  function netz({ n, saeulen, sicht, grund, kachel, klar, fest, durch }) {
    const g = (x, z) => {
      const x0 = Math.min(n - 1, Math.floor(x)), z0 = Math.min(n - 1, Math.floor(z)), u = x - x0, v = z - z0, i = z0 * (n + 1) + x0;
      return (grund[i] * (1 - u) + grund[i + 1] * u) * (1 - v) + (grund[i + n + 1] * (1 - u) + grund[i + n + 2] * u) * v;
    };
    const oben = (ziel, x0, z0, x1, z1, h, k, hell) => {
      ziel.ecke(x0, z0, h - g(x0, z0), x0, z0, k, hell, FREI); ziel.ecke(x1, z0, h - g(x1, z0), x1, z0, k, hell, FREI);
      ziel.ecke(x0, z1, h - g(x0, z1), x0, z1, k, hell, FREI); ziel.ecke(x1, z1, h - g(x1, z1), x1, z1, k, hell, FREI);
    };
    // Von a nach b, von aussen gesehen von links nach rechts.
    const wand = (ziel, ax, az, bx, bz, von, unter, k, hell, fuss, ausgleich) => {
      const g0 = g(ax, az), g1 = g(bx, bz), u0 = ausgleich(ax, az), u1 = ausgleich(bx, bz), f0 = von - fuss, f1 = unter - fuss;
      ziel.ecke(ax, az, von - g0, u0, -von, k, hell, f0); ziel.ecke(bx, bz, von - g1, u1, -von, k, hell, f0);
      ziel.ecke(ax, az, unter - g0, u0, -unter, k, hell, f1); ziel.ecke(bx, bz, unter - g1, u1, -unter, k, hell, f1);
    };
    const LAENGS = { [SUED]: (x) => x, [NORD]: (x) => -x, [OST]: (x, z) => -z, [WEST]: (x, z) => z };
    const flaeche = (ziel, richtung, x0, z0, x1, z1, von, unter, k, hell, fuss) => {
      if (richtung === SUED) wand(ziel, x0, z1, x1, z1, von, unter, k, hell, fuss, LAENGS[SUED]);
      else if (richtung === NORD) wand(ziel, x1, z0, x0, z0, von, unter, k, hell, fuss, LAENGS[NORD]);
      else if (richtung === OST) wand(ziel, x1, z1, x1, z0, von, unter, k, hell, fuss, LAENGS[OST]);
      else wand(ziel, x0, z0, x0, z1, von, unter, k, hell, fuss, LAENGS[WEST]);
    };
    // Wie weit es unter einem Dach ist: 1 im Freien.
    const unterDach = (x, z, y) => {
      if (!(sicht(x, z) > y)) return 1;
      let weit = DECKEL;
      for (const [, dx, dz] of RICHTUNGEN) for (let d = 1; d < weit; d++) if (!(sicht(x + dx * d, z + dz * d) > y)) { weit = d; break; }
      return SCHATTEN - JE_SCHATTEN * weit;
    };
    const vorDach = (x, z, dx, dz, y) => {
      let d = 0;
      while (d < DECKEL && sicht(x + dx * (d + 1), z + dz * (d + 1)) > y) d++;
      return 1 - JE_DECKEL * d;
    };
    // Eine Flaeche von a nach b, einen Block hoch ab unten; sie ist nur von einer Seite zu sehen, darum meist gleich noch einmal zurueck.
    const blatt = (ziel, ax, az, bx, bz, unten, k, hell) => {
      const g0 = g(ax, az), g1 = g(bx, bz);
      ziel.ecke(ax, az, unten + 1 - g0, 0, 0, k, hell, FREI); ziel.ecke(bx, bz, unten + 1 - g1, 1, 0, k, hell, FREI);
      ziel.ecke(ax, az, unten - g0, 0, 1, k, hell, FREI); ziel.ecke(bx, bz, unten - g1, 1, 1, k, hell, FREI);
    };
    const beide = (ziel, ax, az, bx, bz, unten, k, hell) => { blatt(ziel, ax, az, bx, bz, unten, k, hell); blatt(ziel, bx, bz, ax, az, unten, k, hell); };
    const gekreuzt = (ziel, cx, cz, unten, k, hell) => {
      beide(ziel, cx - ARM, cz - ARM, cx + ARM, cz + ARM, unten, k, hell);
      beide(ziel, cx - ARM, cz + ARM, cx + ARM, cz - ARM, unten, k, hell);
    };
    // Was den ganzen Block fuellt (Getreide, Feuer), steht wie im Spiel in Reihen laengs und quer.
    const reihen = (ziel, x, z, unten, k, hell) => {
      for (const bei of [0.25, 0.75]) {
        beide(ziel, x, z + bei, x + 1, z + bei, unten, k, hell);
        beide(ziel, x + bei, z + 1, x + bei, z, unten, k, hell);
      }
    };
    // Das ganze Bild eines Blocks, um die Mitte halb so breit wie halb angegeben.
    // k + 100000: liegt im Bild vor den gekreuzten Flaechen, wie in der Mod, die es nach ihnen zeichnet (raum.js).
    const darueber = (ziel, cx, cz, halb, h, k, hell) => {
      const x0 = cx - halb, x1 = cx + halb, z0 = cz - halb, z1 = cz + halb;
      ziel.ecke(x0, z0, h - g(x0, z0), 0, 0, k + 100000, hell, FREI); ziel.ecke(x1, z0, h - g(x1, z0), 1, 0, k + 100000, hell, FREI);
      ziel.ecke(x0, z1, h - g(x0, z1), 0, 1, k + 100000, hell, FREI); ziel.ecke(x1, z1, h - g(x1, z1), 1, 1, k + 100000, hell, FREI);
    };
    const eben = (a, x, z) => Math.abs(grund[z * (n + 1) + a] - grund[z * (n + 1) + x]) < 0.02 && Math.abs(grund[(z + 1) * (n + 1) + a] - grund[(z + 1) * (n + 1) + x]) < 0.02;

    for (let z = 0; z < n; z++) {
      let reihe = -1, reiheH = 0;   // Anfang gleich hoher Oberseiten im flachen Bild
      const reiheAus = (x) => { if (reihe >= 0) oben(fest, reihe, z, x, z + 1, reiheH, -1, 1); reihe = -1; };
      for (let x = 0; x < n; x++) {
        const s = saeulen(x, z);
        if (!s) { reiheAus(x); continue; }
        const hier = sicht(x, z);
        let flach = false;
        const fuss = {};
        for (const [r] of RICHTUNGEN) fuss[r] = FREI;
        // Von unten nach oben: So ist der Fuss jeder Wand bekannt, wenn sie gezeichnet wird.
        for (let i = s.length - 1; i >= 0; i--) {
          const { oben: top, zahl, art, seiten, ton } = s[i], unter = top - zahl, drunter = s[i + 1], anschluss = !!drunter && drunter.oben === unter;
          const ziel = klar(art) ? durch : fest, quader = art.quader;
          if (art.flags & KREUZ && quader.length) {
            const [qx0, qy0, qz0, qx1, qy1, qz1] = quader[0], cx = x + (qx0 + qx1) / 32, cz = z + (qz0 + qz1) / 32, dach = unterDach(x, z, top);
            const zeilen = qx0 === 0 && qx1 === 16 && qz0 === 0 && qz1 === 16, halb = (qx1 - qx0 === 4 && qy1 - qy0 === 10 ? FACKEL : 1) / 2;
            const k = kachel(art, ton, 3), von = kachel(art, ton, 0);
            for (let y = top - zahl + 1; y <= top; y++) {
              if (k >= 0) (zeilen ? reihen(ziel, x, z, y - 1 + qy0 / 16, k, dach) : gekreuzt(ziel, cx, cz, y - 1 + qy0 / 16, k, dach));
              if (von >= 0) darueber(ziel, cx, cz, halb, y - 1 + (qy0 + qy1) / 32, von, dach);
            }
            for (const [r] of RICHTUNGEN) fuss[r] = FREI;
            continue;
          }
          for (const [r, dx, dz] of RICHTUNGEN) {
            if (!(seiten & r)) { fuss[r] = FREI; continue; }
            if (!anschluss || fuss[r] === FREI) fuss[r] = unter;
            if (quader.length) continue;
            const k = kachel(art, ton, r & (NORD | SUED) ? 1 : 2);
            if (k >= 0) flaeche(ziel, r, x, z, x + 1, z + 1, top, unter, k, HELL[r] * vorDach(x, z, dx, dz, top), fuss[r]);
          }
          if (quader.length) {
            for (const [qx0, qy0, qz0, qx1, qy1, qz1] of quader) {
              const x0 = x + qx0 / 16, x1 = x + qx1 / 16, z0 = z + qz0 / 16, z1 = z + qz1 / 16, durchgehend = qy0 === 0 && qy1 === 16;
              const dach = unterDach(x, z, top);
              for (let y = top; y > unter; y -= durchgehend ? zahl : 1) {
                const von = y - 1 + qy1 / 16, ab = durchgehend ? unter : y - 1 + qy0 / 16;
                for (const [r, dx, dz] of RICHTUNGEN) {
                  const rand = r === NORD ? qz0 === 0 : r === SUED ? qz1 === 16 : r === WEST ? qx0 === 0 : qx1 === 16;
                  if (rand && !(seiten & r)) continue;
                  const k = kachel(art, ton, r & (NORD | SUED) ? 1 : 2);
                  if (k >= 0) flaeche(ziel, r, x0, z0, x1, z1, von, ab, k, HELL[r] * (rand ? vorDach(x, z, dx, dz, top) : dach), qy0 === 0 ? unter : ab - FREI);
                }
                if (qy1 === 16 && !(y === top && seiten & OBEN)) continue;
                if (y === hier) { flach = true; oben(fest, x0, z0, x1, z1, von, -1, 1); }
                else { const k = kachel(art, ton, 0); if (k >= 0) oben(ziel, x0, z0, x1, z1, von, k, dach); }
              }
            }
            if (art.flags & FLAMME) {
              const k = kachel(art, -1, 3);
              if (k >= 0) { gekreuzt(ziel, x + 0.5, z + 0.5, top - 0.75, k, 1); darueber(ziel, x + 0.5, z + 0.5, 0.32, top - 0.3, k, 1); }
            }
          } else if (seiten & OBEN && top !== hier) {
            const k = kachel(art, ton, 0);
            if (k >= 0) oben(ziel, x, z, x + 1, z + 1, top, k, unterDach(x, z, top));
          }
        }
        // Die Oberflaeche selbst kommt aus dem flachen Bild; gleich hohe Nachbarn nach Osten teilen sich ein Viereck.
        if (flach) { reiheAus(x); continue; }
        if (reihe >= 0 && (reiheH !== hier || !eben(x, reihe, z) || !eben(x + 1, reihe, z))) reiheAus(x);
        if (reihe < 0) { reihe = x; reiheH = hier; }
      }
      reiheAus(n);
    }
  }

  welt.S26Saeulen = { KREUZ, FLAMME, OBEN, UNTEN, NORD, OST, SUED, WEST, SEITEN, ZAHLEN, FREI, lesen, saeule, unterste, zusammen, schnitt, bis, boden, sammler, netz };
})(typeof self !== "undefined" ? self : globalThis);
