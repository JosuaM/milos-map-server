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
  // NASS: Der Block steht voll Wasser (Korallen, Seegras, nasse Treppen): Um ihn wird das Wasser gezeichnet. Wie Pillars.WET.
  const NASS = 32, WASSERSTAND = 0.89, WASSERBLAU = 0x3f76e4;
  const WASSERART = { name: "minecraft:water", flags: WASSER, farbe: WASSERBLAU, quader: [] };
  const nass = (r) => !!(r.art.flags & NASS) || r.art.name.split("/")[0] === "minecraft:water";
  // Liegt flach oder klebt an einer Flaeche: Darunter gehoert der Boden dazu, geneigt wird es nicht (Relief3d.lies).
  const liegt = (art) => /(_petals|wildflowers|leaf_litter|sculk_vein|glow_lichen|vine|resin_clump|redstone_wire)$/.test(art.name.split("/")[0].split("#")[0]);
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
  // Ein Block mit freier Oberseite ist ein Boden: Darueber war Luft. Er zeigt sich in jeder Tiefe, auch wenn seine Decke niemand kennt
  // (Xaeros Hoehlenschichten haben nur Boeden), sonst bliebe von einer Hoehle nur, was dicht unter dem Schnitt liegt (wie Pillars.cut).
  function schnitt(s, y) {
    let ueber = null;
    for (const r of s) {
      if (unterste(r) > y) { ueber = r; continue; }
      if (r.oben >= y) return "block";
      if (r.seiten & OBEN) return "frei";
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
  // Was steht (Pflanzen, Fackeln, Zaeune, Laternen), lehnt sich je Block Hoehe so weit nach Norden: Senkrecht von oben saehe man sonst nur
  // seine Kante, also einen Punkt auf dem Boden. Hoechstens HOECHST Bloecke, damit Bambus nicht quer ueber die Karte liegt. Wie in der Mod
  // (core/Relief3d.java, LEAN und upright).
  const NEIGUNG = 0, HOECHST = 1;   // 0: Nah schaut die Karte wie beim Fliegen, jede Neigung wich vom Spiel ab
  // Ob der Block frei steht; was an einer Wand haengt, nicht (es verschwaende in ihr).
  function steht(art) {
    const name = art.name.split("/")[0].split("#")[0];
    if (liegt(art) || art.flags & NASS) return false;   // unter Wasser gerade: geneigt ragte es heraus
    if (/(wall_torch|wall_sign|wall_banner|wall_hanging_sign|_pane|banner)$/.test(name)) return false;
    if (art.flags & KREUZ) return true;
    const q = art.quader;
    if (!q.length) return false;
    if (/(_fence|_wall|_sign)$/.test(name)) return true;
    return q.every(([x0, , z0, x1, , z1]) => x1 - x0 <= 8 && z1 - z0 <= 8);
  }
  // Ob die Form den ganzen Boden ihres Blocks deckt.
  const deckt = (art) => !(art.flags & KREUZ) && !liegt(art) && (!art.quader.length || art.quader.some(([x0, , z0, x1, , z1]) => x0 <= 1 && z0 <= 1 && x1 >= 15 && z1 >= 15));
  // Kleine Versetzung von Gras und Blumen, aus der Stelle gerechnet wie im Spiel.
  function versatz(x, z, sinkt) {
    let s = BigInt.asIntN(64, BigInt(x) * 3129871n) ^ BigInt.asIntN(64, BigInt(z) * 116129781n);
    s = BigInt.asIntN(64, s * s * 42317861n + s * 11n) >> 16n;
    const teil = (ab) => Number((s >> ab) & 15n) / 15;
    return [(teil(0n) - 0.5) * 0.5, sinkt ? (teil(4n) - 1) * 0.2 : 0, (teil(8n) - 0.5) * 0.5];
  }
  // Vierteldrehungen einer Seerose gegenueber dem Modell (Zufall 42): wie das Spiel aus der Stelle (java.util.Random, nextInt(4)).
  const wurf = (saat) => Number((((BigInt.asUintN(48, saat ^ 0x5deece66dn) * 0x5deece66dn + 0xbn) & 0xffffffffffffn) >> 46n));
  function drehung(x, y, z) {
    let s = BigInt.asIntN(64, BigInt(x) * 3129871n) ^ BigInt.asIntN(64, BigInt(z) * 116129781n) ^ BigInt(y);
    s = BigInt.asIntN(64, s * s * 42317861n + s * 11n) >> 16n;
    return (wurf(s) - wurf(42n)) & 3;
  }
  // Zahlen je Ecke: x, z, Hoehe (Y im Spiel), u, v (in Bloecken), Kachel (-1: das flache Bild), Helligkeit, Hoehe ueber dem Fuss der Wand,
  // Tiefe unter dem Wasserspiegel (negativ: darueber oder im Trockenen). Zur Kachel dazu: VORN deckt ab, was bis einen Block darueber liegt;
  // FERN ist nur weiter herausgezoomt zu sehen (raum.js).
  const ZAHLEN = 9, VORN = 100000, FERN = 200000, TROCKEN = -1000;
  const HELL = { [NORD]: 0.84, [SUED]: 0.84, [OST]: 0.72, [WEST]: 0.72 };   // wie im Spiel
  const SCHATTEN = 0.80, JE_SCHATTEN = 0.04;   // Boden unter einem Dach liegt im Schatten
  const DECKEL = 4, JE_DECKEL = 0.09;   // unter einem Dach: je Block weiter hinein dunkler
  const FREI = 9;                       // kein Fuss in der Naehe
  // Sammelt Vierecke. Die Ecken stehen in der Reihenfolge oben links, oben rechts, unten links, unten rechts, von vorn gesehen.
  function sammler() {
    let feld = new Float32Array(4096), o = 0;
    return {
      ecke(x, z, h, u, v, kachel, hell, fuss, spiegel = TROCKEN) {
        if (o + ZAHLEN > feld.length) { const neu = new Float32Array(feld.length * 2); neu.set(feld); feld = neu; }
        feld[o] = x; feld[o + 1] = z; feld[o + 2] = h; feld[o + 3] = u; feld[o + 4] = v; feld[o + 5] = kachel; feld[o + 6] = hell; feld[o + 7] = fuss; feld[o + 8] = spiegel - h;
        o += ZAHLEN;
      },
      get zahl() { return o / ZAHLEN / 4; },
      werte: () => feld.subarray(0, o)
    };
  }
  // Die Gewaesser einer Saeule von oben nach unten: { spiegel, grund, i }. Darin steht alles mit grund < Y <= spiegel; grund ist die Oberkante
  // des festen Blocks darunter, i das oberste Stueck. Wasser ohne freie Seite fehlt in den Saeulen: Eine Luecke darunter ist wieder Wasser.
  function gewaesser(s) {
    const aus = [];
    for (let i = 0; i < s.length; i++) {
      if (!nass(s[i])) continue;
      const r = s[i], q = r.art.quader, rein = (a) => !(a.art.flags & NASS);
      let j = i;
      const endet = (a) => rein(a) && !!(a.seiten & UNTEN);
      while (j + 1 < s.length && nass(s[j + 1]) && !(endet(s[j]) && unterste(s[j]) > s[j + 1].oben + 1)) j++;
      const unten = unterste(s[j]) - 1, naechstes = s[j + 1];
      aus.push({ spiegel: r.oben - 1 + (rein(r) && q.length ? q[0][4] / 16 : WASSERSTAND), grund: !naechstes || endet(s[j]) ? unten : naechstes.oben, i });
      i = j;
    }
    return aus;
  }
  const RICHTUNGEN = [[NORD, 0, -1], [OST, 1, 0], [SUED, 0, 1], [WEST, -1, 0]];
  const KEINE = [];   // ein ganzer Block ohne eigene Quader

  // n: Kante des Stuecks. saeulen(x, z): die Stuecke der Saeule oder null (dort zeichnet licht.js netz()), auch fuer die Nachbarn ringsum
  // (-1 bis n): Sonst saehe man jede Stueckkante. sicht(x, z): Hoehe, auf die man von oben sieht (auch ein paar Bloecke neben dem Stueck).
  // decke(x, z): dasselbe, aber durchs Wasser hindurch: was Schatten wirft. spiegel(x, z): oberster Wasserblock, wenn das flache Bild dort nur
  // das Wasser zeigt, sonst NaN. glas: durchscheinende Bloecke ausser Wasser, sie werden zuletzt gezeichnet (raum.js). kachel(art, ton, seite): Nummer der Kachel (seite 0 oben, 1 Nord und Sued, 2 Ost und West, 3 das Bild der
  // gekreuzten Flaechen bzw. der Flamme). klar(art): durchscheinend. fest, tief und durch sammeln die Vierecke; gezeichnet werden sie in
  // dieser Reihenfolge (tief: Durchscheinendes unter Wasser).
  // modell(art): die Flaechen des Spielmodells { versetzt, sinkt, flaechen: [[bild, getoent, licht, 12 Ecken, 8 Bildstellen]] } oder null;
  // modellkachel(bild, art, ton): ihre Kachel; ursprung: Weltstelle der Nordwestecke (fuer die Versetzung).
  function netz({ n, saeulen, sicht, decke = sicht, spiegel = () => NaN, kachel, klar, fest, durch, tief = durch, glas = durch, modell = () => null, modellkachel, ursprung = { x: 0, z: 0 } }) {
    const daneben = (x, z) => (x < -1 || z < -1 || x > n || z > n ? null : saeulen(x, z));
    // Die Gewaesser je Saeule, erst beim Gebrauch gelesen; null: unbekannt.
    const wassermerk = new Array((n + 2) * (n + 2));
    const wasserIn = (x, z) => {
      if (x < -1 || z < -1 || x > n || z > n) return null;
      const i = (z + 1) * (n + 2) + x + 1;
      if (wassermerk[i] === undefined) { const s = saeulen(x, z); wassermerk[i] = s ? gewaesser(s) : null; }
      return wassermerk[i];
    };
    // Der Wasserspiegel ueber dem Raum zwischen unter und von, TROCKEN ohne Wasser dort.
    const unterWasser = (x, z, von, unter) => {
      const w = wasserIn(x, z);
      if (w) for (const g of w) if (g.spiegel > unter && g.grund < von) return g.spiegel;
      return TROCKEN;
    };
    // Ganze Bloecke, deren Modell rundum dasselbe Bild traegt (Stein, Sand: gespiegelte oder gedrehte Spielfassungen), sind ganze
    // Bloecke wie alle anderen: Ihre Oberseite kommt aus dem flachen Bild, mit Schatten und Stufenkanten, und sie brauchen weniger Flaechen.
    const schlichte = new Map();
    const quaderVon = (art) => {
      const q = art.quader;
      if (q.length !== 2 || q[0].join() !== "0,0,0,16,16,16") return q;
      let da = schlichte.get(art);
      if (da === undefined) {
        const m = modell(art);
        schlichte.set(art, (da = !!m && m.flaechen.every((f) => f[0] === m.flaechen[0][0])));
      }
      return da ? KEINE : q;
    };
    // Fuer den Block, der gerade gebaut wird: ob er sich neigt und worauf er steht.
    let geneigt = false, stand = 0;
    const neige = (h) => (geneigt ? -NEIGUNG * Math.max(0, Math.min(HOECHST, h - stand)) : 0);
    const oben = (ziel, x0, z0, x1, z1, h, k, hell, nasses = TROCKEN) => {
      const n0 = neige(h);
      ziel.ecke(x0, z0 + n0, h, x0, z0, k, hell, FREI, nasses); ziel.ecke(x1, z0 + n0, h, x1, z0, k, hell, FREI, nasses);
      ziel.ecke(x0, z1 + n0, h, x0, z1, k, hell, FREI, nasses); ziel.ecke(x1, z1 + n0, h, x1, z1, k, hell, FREI, nasses);
    };
    // Von a nach b, von aussen gesehen von links nach rechts.
    const wand = (ziel, ax, az, bx, bz, von, unter, k, hell, fuss, ausgleich, nasses) => {
      const u0 = ausgleich(ax, az), u1 = ausgleich(bx, bz), f0 = von - fuss, f1 = unter - fuss;
      const n0 = neige(von), n1 = neige(unter);
      ziel.ecke(ax, az + n0, von, u0, -von, k, hell, f0, nasses); ziel.ecke(bx, bz + n0, von, u1, -von, k, hell, f0, nasses);
      ziel.ecke(ax, az + n1, unter, u0, -unter, k, hell, f1, nasses); ziel.ecke(bx, bz + n1, unter, u1, -unter, k, hell, f1, nasses);
    };
    const LAENGS = { [SUED]: (x) => x, [NORD]: (x) => -x, [OST]: (x, z) => -z, [WEST]: (x, z) => z };
    const flaeche = (ziel, richtung, x0, z0, x1, z1, von, unter, k, hell, fuss, nasses = TROCKEN) => {
      if (richtung === SUED) wand(ziel, x0, z1, x1, z1, von, unter, k, hell, fuss, LAENGS[SUED], nasses);
      else if (richtung === NORD) wand(ziel, x1, z0, x0, z0, von, unter, k, hell, fuss, LAENGS[NORD], nasses);
      else if (richtung === OST) wand(ziel, x1, z1, x1, z0, von, unter, k, hell, fuss, LAENGS[OST], nasses);
      else wand(ziel, x0, z0, x0, z1, von, unter, k, hell, fuss, LAENGS[WEST], nasses);
    };
    // Wie weit es unter einem Dach ist: 1 im Freien.
    const unterDach = (x, z, y) => {
      if (!(decke(x, z) > y)) return 1;
      let weit = DECKEL;
      for (const [, dx, dz] of RICHTUNGEN) for (let d = 1; d < weit; d++) if (!(decke(x + dx * d, z + dz * d) > y)) { weit = d; break; }
      return SCHATTEN - JE_SCHATTEN * weit;
    };
    const vorDach = (x, z, dx, dz, y) => {
      let d = 0;
      while (d < DECKEL && decke(x + dx * (d + 1), z + dz * (d + 1)) > y) d++;
      return 1 - JE_DECKEL * d;
    };
    // Eine Flaeche von a nach b, einen Block hoch ab unten; sie ist nur von einer Seite zu sehen, darum meist gleich noch einmal zurueck.
    const blatt = (ziel, ax, az, bx, bz, unten, k, hell, nasses) => {
      const n0 = neige(unten + 1), n1 = neige(unten);
      ziel.ecke(ax, az + n0, unten + 1, 0, 0, k, hell, FREI, nasses); ziel.ecke(bx, bz + n0, unten + 1, 1, 0, k, hell, FREI, nasses);
      ziel.ecke(ax, az + n1, unten, 0, 1, k, hell, FREI, nasses); ziel.ecke(bx, bz + n1, unten, 1, 1, k, hell, FREI, nasses);
    };
    const beide = (ziel, ax, az, bx, bz, unten, k, hell, nasses) => { blatt(ziel, ax, az, bx, bz, unten, k, hell, nasses); blatt(ziel, bx, bz, ax, az, unten, k, hell, nasses); };
    const gekreuzt = (ziel, cx, cz, unten, k, hell, nasses) => {
      beide(ziel, cx - ARM, cz - ARM, cx + ARM, cz + ARM, unten, k, hell, nasses);
      beide(ziel, cx - ARM, cz + ARM, cx + ARM, cz - ARM, unten, k, hell, nasses);
    };
    // Was den ganzen Block fuellt (Getreide, Feuer), steht wie im Spiel in Reihen laengs und quer.
    const reihen = (ziel, x, z, unten, k, hell, nasses) => {
      for (const bei of [0.25, 0.75]) {
        beide(ziel, x, z + bei, x + 1, z + bei, unten, k, hell, nasses);
        beide(ziel, x + bei, z + 1, x + bei, z, unten, k, hell, nasses);
      }
    };
    // Das ganze Bild eines Blocks, um die Mitte halb so breit wie halb angegeben.
    // VORN: liegt im Bild vor den gekreuzten Flaechen, wie in der Mod, die es nach ihnen zeichnet (raum.js).
    const darueber = (ziel, cx, cz, halb, h, k, hell, nasses = TROCKEN, dazu = VORN) => {
      const x0 = cx - halb, x1 = cx + halb, z0 = cz - halb, z1 = cz + halb;
      ziel.ecke(x0, z0, h, 0, 0, k + dazu, hell, FREI, nasses); ziel.ecke(x1, z0, h, 1, 0, k + dazu, hell, FREI, nasses);
      ziel.ecke(x0, z1, h, 0, 1, k + dazu, hell, FREI, nasses); ziel.ecke(x1, z1, h, 1, 1, k + dazu, hell, FREI, nasses);
    };
    // Pflanzen aus lauter senkrechten Flaechen sind von oben nur Striche: Weiter herausgezoomt saehe jedes Feld leer aus. Darum liegt auf
    // halber Hoehe ihr Bild der flachen Karte, das beim Heranzoomen verschwindet (raum.js, FERN).
    const vonFern = (x, z, s, i, form, nasses) => {
      const { oben: top, art, ton } = s[i], drueber = s[i - 1];
      if (!(art.flags & KREUZ) || (drueber && unterste(drueber) === top + 1 && drueber.art.flags & KREUZ)) return;
      if (form && form.flaechen.some((f) => Math.abs(f[4] - f[10]) < 1 && Math.abs(f[4] - f[7]) < 1)) return;   // hat selbst etwas Liegendes
      const k = kachel(art, art.flags & NASS ? -1 : ton, 0), q = art.quader[0];
      if (k >= 0) darueber(nasses > TROCKEN ? tief : durch, x + 0.5, z + 0.5, 0.5, top - 1 + (q ? q[4] : 16) / 32, k, 1, nasses, FERN);
    };
    // Wie hell das Spiel die Oberseite von Ackerboden zeigt: frei stehend ganz, im Feld etwas dunkler, einzeln im Boden kaum beleuchtet.
    const ackerlicht = (x, z, y, seiten) => {
      let feld = false;
      for (const [r, dx, dz] of RICHTUNGEN) {
        if (!(seiten & r)) continue;
        const s = daneben(x + dx, z + dz);
        const dort = s && s.find((o) => o.oben >= y && unterste(o) <= y);
        if (!dort || !/^minecraft:(farmland|dirt_path)(\/|$)/.test(dort.art.name)) return 1;
        feld = true;
      }
      return feld ? 0.75 : 0.45;
    };
    // Die Flaechen des Spielmodells je Block der Saeule; was am Rand liegt und verdeckt ist, faellt weg. Wie Relief3d.model().
    const formen = (ziel, m, x, z, { oben: top, zahl, art, seiten, ton }, boden) => {
      const [vx, vy, vz] = m.versetzt ? versatz(ursprung.x + x, ursprung.z + z, m.sinkt) : [0, 0, 0];
      const gedreht = art.name.split("/")[0] === "minecraft:lily_pad";
      for (let y = top - zahl + 1; y <= top; y++) {
        const dreh = gedreht ? drehung(ursprung.x + x, y, ursprung.z + z) : 0;
        const dach = boden !== null && y >= boden ? 1 : unterDach(x, z, top);
        const eigen = Math.max(unterWasser(x, z, y, y - 1), unterWasser(x, z, y + 1, y));
        // Im Boden eingelassener Ackerboden bekommt im Spiel nur wenig Licht.
        const acker = art.name.split("/")[0] === "minecraft:farmland" ? ackerlicht(x, z, top, seiten) : 1;
        for (const f of m.flaechen) {
          const xs = [f[3], f[6], f[9], f[12]], ys = [f[4], f[7], f[10], f[13]], zs = [f[5], f[8], f[11], f[14]];
          for (let t = 0; t < dreh; t++) for (let i = 0; i < 4; i++) { const alt = xs[i]; xs[i] = 16 - zs[i]; zs[i] = alt; }
          const ax = xs[1] - xs[0], ay = ys[1] - ys[0], az = zs[1] - zs[0], bx = xs[2] - xs[0], by = ys[2] - ys[0], bz = zs[2] - zs[0];
          const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, lang = Math.hypot(nx, ny, nz);
          if (lang < 1e-6 || ny / lang < -0.7) continue;   // Unterseiten sieht von oben niemand
          const alle = (v, wert) => v.every((w) => Math.abs(w - wert) < 0.02);
          if (alle(ys, 16) && ny > 0 && !(y === top && seiten & OBEN)) continue;
          if ((alle(xs, 0) && nx < 0 && !(seiten & WEST)) || (alle(xs, 16) && nx > 0 && !(seiten & OST)) ||
              (alle(zs, 0) && nz < 0 && !(seiten & NORD)) || (alle(zs, 16) && nz > 0 && !(seiten & SUED))) continue;
          const k = modellkachel(f[0], art, f[1] ? ton : -1);
          if (k < 0) continue;
          const nasses = alle(xs, 0) ? unterWasser(x - 1, z, y, y - 1) : alle(xs, 16) ? unterWasser(x + 1, z, y, y - 1)
            : alle(zs, 0) ? unterWasser(x, z - 1, y, y - 1) : alle(zs, 16) ? unterWasser(x, z + 1, y, y - 1) : eigen;
          // Die Ecken stehen gegen den Uhrzeigersinn (p0 bis p3); der Sammler will oben links, oben rechts, unten links, unten rechts.
          for (const i of [0, 3, 1, 2]) {
            const wx = x + xs[i] / 16 + vx, wz = z + zs[i] / 16 + vz, h = y - 1 + vy + ys[i] / 16;
            const u = Math.max(0.002, Math.min(0.998, f[15 + 2 * i])), v = Math.max(0.002, Math.min(0.998, f[16 + 2 * i]));
            ziel.ecke(wx, wz + neige(h), h, u, v, k, f[2] * dach * (ny > 0 && alle(ys, 15) ? acker : 1), FREI, nasses);
          }
        }
      }
    };
    // Wo Wasser an Luft grenzt (Relief3d.water): seine Seiten. Jenseits des Bekannten gilt der Nachbar als nass.
    const nassDort = (x, z, y) => {
      const w = wasserIn(x, z);
      return !w || w.some((g) => g.spiegel > y - 1 && g.grund < y);
    };
    const wasserseiten = (x, z, { oben: top, zahl, seiten, ton }) => {
      const farbe = ton < 0 ? WASSERBLAU : ton, bis = unterWasser(x, z, top, top - 1);
      geneigt = false;
      for (const [r, dx, dz] of RICHTUNGEN) {
        if (!(seiten & r)) continue;
        for (let y = top; y > top - zahl; y--) {
          if (nassDort(x + dx, z + dz, y)) continue;
          const k = kachel(WASSERART, farbe, r & (NORD | SUED) ? 1 : 2);
          // Eine Spur weiter innen, wie im Spiel: Was vom Block selbst aussen liegt, bleibt ungetruebt.
          if (k >= 0) flaeche(durch, r, x + 0.003, z + 0.003, x + 0.997, z + 0.997, Math.min(y, bis), y - 1, k, HELL[r], y - 2);
        }
      }
    };
    // Lava an der Oberflaeche und fliessendes Wasser haben eine schraege Oberflaeche wie im Spiel (Relief3d.pour).
    const kurz = (r) => r.art.name.split("/")[0];
    const fliesst = (q) => q.length === 1 && q[0][0] === 0 && q[0][2] === 0 && q[0][3] === 16 && q[0][5] === 16;
    const fluessig = (s, i) => {
      const r = s[i], name = kurz(r), q = r.art.quader;
      if (name === "minecraft:lava") return q.length ? fliesst(q) : !(i > 0 && unterste(s[i - 1]) === r.oben + 1 && kurz(s[i - 1]) === name);
      return name === "minecraft:water" && fliesst(q);
    };
    const standIn = (x, z, y, name, offen) => {
      const s = daneben(x, z);
      if (s) {
        for (let i = 0; i < s.length; i++) {
          const r = s[i];
          if (r.oben < y || unterste(r) > y) continue;
          if (kurz(r) !== name) return quaderVon(r.art).length ? 0 : -1;
          if (r.oben > y || (i > 0 && unterste(s[i - 1]) === y + 1 && kurz(s[i - 1]) === name)) return 1;
          return r.art.quader.length ? r.art.quader[0][4] / 16 : WASSERSTAND;
        }
      }
      return offen ? 0 : -1;
    };
    const eckstand = (eigen, a, b, schraeg) => {
      if (a >= 1 || b >= 1) return 1;
      let summe = 0, gewicht = 0;
      const dazu = (v) => { if (v >= 0) { const g = v >= 0.8 ? 10 : 1; summe += v * g; gewicht += g; } };
      if (a > 0 || b > 0) { if (schraeg >= 1) return 1; dazu(schraeg); }
      dazu(eigen); dazu(a); dazu(b);
      return summe / gewicht;
    };
    const giessen = (ziel, x, z, s, i) => {
      const r = s[i], name = kurz(r), top = r.oben, { seiten, art, ton, zahl } = r;
      const drueber = i > 0 && unterste(s[i - 1]) === top + 1 && kurz(s[i - 1]) === name;
      const eigen = drueber ? 1 : art.quader.length ? art.quader[0][4] / 16 : WASSERSTAND;
      const nord = standIn(x, z - 1, top, name, seiten & NORD), sued = standIn(x, z + 1, top, name, seiten & SUED);
      const west = standIn(x - 1, z, top, name, seiten & WEST), ost = standIn(x + 1, z, top, name, seiten & OST);
      const nw = drueber ? 1 : eckstand(eigen, nord, west, standIn(x - 1, z - 1, top, name, true));
      const no = drueber ? 1 : eckstand(eigen, nord, ost, standIn(x + 1, z - 1, top, name, true));
      const sw = drueber ? 1 : eckstand(eigen, sued, west, standIn(x - 1, z + 1, top, name, true));
      const so = drueber ? 1 : eckstand(eigen, sued, ost, standIn(x + 1, z + 1, top, name, true));
      geneigt = false;
      const grundh = top - 1;
      const seite = (ax, az, bx, bz, von1, von2, unter, k, hell) => {
        ziel.ecke(ax, az, von1, 0, 0, k, hell, FREI); ziel.ecke(bx, bz, von2, 1, 0, k, hell, FREI);
        ziel.ecke(ax, az, unter, 0, 1, k, hell, FREI); ziel.ecke(bx, bz, unter, 1, 1, k, hell, FREI);
      };
      const kanten = [[SUED, x, z + 1, x + 1, z + 1, sw, so], [OST, x + 1, z + 1, x + 1, z, so, no], [NORD, x + 1, z, x, z, no, nw], [WEST, x, z, x, z + 1, nw, sw]];
      for (const [richtung, ax, az, bx, bz, a, b] of kanten) {
        if (!(seiten & richtung)) continue;
        const k = kachel(art, ton, richtung & (NORD | SUED) ? 1 : 2);
        if (k < 0) continue;
        seite(ax, az, bx, bz, grundh + a, grundh + b, grundh, k, HELL[richtung]);
        for (let o = grundh; o > top - zahl; o--) seite(ax, az, bx, bz, o, o, o - 1, k, HELL[richtung]);
      }
      if (!drueber) {
        const k = kachel(art, ton, 0), hell = unterDach(x, z, top);
        if (k >= 0) {
          ziel.ecke(x, z, grundh + nw, x, z, k, hell, FREI); ziel.ecke(x + 1, z, grundh + no, x + 1, z, k, hell, FREI);
          ziel.ecke(x, z + 1, grundh + sw, x, z + 1, k, hell, FREI); ziel.ecke(x + 1, z + 1, grundh + so, x + 1, z + 1, k, hell, FREI);
        }
      }
    };
    for (let z = 0; z < n; z++) {
      let reihe = -1, reiheH = 0;   // Anfang gleich hoher Oberseiten im flachen Bild
      const reiheAus = (x) => { if (reihe >= 0) oben(fest, reihe, z, x, z + 1, reiheH, -1, 1); reihe = -1; };
      let teich = -1, teichH = 0;   // dasselbe fuer die Wasseroberflaeche
      const teichAus = (x) => { if (teich >= 0) oben(durch, teich, z, x, z + 1, teichH, -1, 1); teich = -1; };
      for (let x = 0; x < n; x++) {
        const s = saeulen(x, z);
        if (!s) { reiheAus(x); teichAus(x); continue; }
        // Zeigt das flache Bild hier nur das Wasser, kommt alles andere aus den Bloecken.
        const hell = spiegel(x, z), teichHier = hell === hell, hier = teichHier ? -Infinity : sicht(x, z), wasser = wasserIn(x, z);
        const versunken = (top) => wasser.some((w) => w.spiegel > top && w.grund <= top);
        let flach = false;
        const fuss = {};
        for (const [r] of RICHTUNGEN) fuss[r] = FREI;
        // Steht obenauf eine Form, die den Boden nicht deckt, zeigt das flache Bild sie noch einmal als Fleck darunter: Dann kommt
        // der deckende Block darunter mit seiner Oberseite (Gras unter der Blume, Ackerboden unter dem Weizen).
        let stapel = 0;
        while (stapel < s.length && !deckt(s[stapel].art) && (!stapel || unterste(s[stapel - 1]) === s[stapel].oben + 1)) stapel++;
        const boden = stapel < s.length && s[0].oben >= hier && s[stapel].oben <= hier && (stapel ? s[stapel].seiten & OBEN : quaderVon(s[0].art).length && modell(s[0].art))
          ? s[stapel].oben : null;
        flach = boden !== null;
        // Von unten nach oben: So ist der Fuss jeder Wand bekannt, wenn sie gezeichnet wird.
        for (let i = s.length - 1; i >= 0; i--) {
          // Bei einem Block voll Wasser ist der Ton die Farbe seines Wassers: Er selbst bleibt ungefaerbt.
          const { oben: top, zahl, art, seiten } = s[i], ton = s[i].art.flags & NASS ? -1 : s[i].ton, unter = top - zahl, drunter = s[i + 1], anschluss = !!drunter && drunter.oben === unter;
          // Glas, Eis und Schleim kommen nach Wasser und Pflanzenbildern aller Stuecke: Sonst uebermalen diese das Glas darueber.
          const ziel = klar(art) ? (versunken(top) ? tief : art.flags & WASSER ? durch : glas) : fest, quader = quaderVon(art);
          geneigt = steht(art);
          if (geneigt) {
            stand = unter;
            for (let j = i + 1; j < s.length && s[j].oben === stand && steht(s[j].art); j++) stand = s[j].oben - s[j].zahl;
          }
          // Nur was selbst obenauf liegt, ersetzt das flache Bild: Sonst fehlte ueber Lava tief unten der Boden, und man saehe durch ihn.
          if (fluessig(s, i)) { giessen(ziel, x, z, s, i); if (top === hier) flach = true; continue; }
          if (nass(s[i])) wasserseiten(x, z, s[i]);
          if (nass(s[i]) && !(art.flags & NASS)) continue;   // die Oberflaeche kommt unten
          const haengt = !geneigt, form = quader.length ? modell(art) : null, ueber = unterWasser(x, z, top + 1, top);
          vonFern(x, z, s, i, form, Math.max(ueber, unterWasser(x, z, top, top - 1)));
          if (!form && art.flags & KREUZ && quader.length) {
            const [qx0, qy0, qz0, qx1, qy1, qz1] = quader[0], cx = x + (qx0 + qx1) / 32, cz = z + (qz0 + qz1) / 32, dach = unterDach(x, z, top);
            const zeilen = qx0 === 0 && qx1 === 16 && qz0 === 0 && qz1 === 16, halb = (qx1 - qx0 === 4 && qy1 - qy0 === 10 ? FACKEL : 1) / 2;
            const k = kachel(art, ton, 3), von = haengt ? kachel(art, ton, 0) : -1;
            for (let y = top - zahl + 1; y <= top; y++) {
              const nasses = unterWasser(x, z, y, y - 1);
              if (k >= 0) (zeilen ? reihen(ziel, x, z, y - 1 + qy0 / 16, k, dach, nasses) : gekreuzt(ziel, cx, cz, y - 1 + qy0 / 16, k, dach, nasses));
              if (von >= 0) darueber(ziel, cx, cz, halb, y - 1 + (qy0 + qy1) / 32, von, dach, nasses);
            }
            for (const [r] of RICHTUNGEN) fuss[r] = FREI;
            continue;
          }
          for (const [r, dx, dz] of RICHTUNGEN) {
            if (!(seiten & r)) { fuss[r] = FREI; continue; }
            if (!anschluss || fuss[r] === FREI) fuss[r] = unter;
            if (quader.length) continue;
            const k = kachel(art, ton, r & (NORD | SUED) ? 1 : 2);
            if (k >= 0) flaeche(ziel, r, x, z, x + 1, z + 1, top, unter, k, HELL[r] * vorDach(x, z, dx, dz, top), fuss[r], unterWasser(x + dx, z + dz, top, unter));
          }
          if (form) formen(ziel, form, x, z, ton === s[i].ton ? s[i] : { ...s[i], ton }, boden);
          else if (quader.length) {
            for (const [qx0, qy0, qz0, qx1, qy1, qz1] of quader) {
              const x0 = x + qx0 / 16, x1 = x + qx1 / 16, z0 = z + qz0 / 16, z1 = z + qz1 / 16, durchgehend = qy0 === 0 && qy1 === 16;
              const dach = unterDach(x, z, top);
              for (let y = top; y > unter; y -= durchgehend ? zahl : 1) {
                const von = y - 1 + qy1 / 16, ab = durchgehend ? unter : y - 1 + qy0 / 16;
                const eigen = Math.max(unterWasser(x, z, y, y - 1), y === top ? ueber : TROCKEN);
                for (const [r, dx, dz] of RICHTUNGEN) {
                  const rand = r === NORD ? qz0 === 0 : r === SUED ? qz1 === 16 : r === WEST ? qx0 === 0 : qx1 === 16;
                  if (rand && !(seiten & r)) continue;
                  const k = kachel(art, ton, r & (NORD | SUED) ? 1 : 2);
                  if (k >= 0) flaeche(ziel, r, x0, z0, x1, z1, von, ab, k, HELL[r] * (rand ? vorDach(x, z, dx, dz, top) : dach), qy0 === 0 ? unter : ab - FREI, rand ? unterWasser(x + dx, z + dz, von, ab) : eigen);
                }
                if (qy1 === 16 && !(y === top && seiten & OBEN)) continue;
                if (y === hier && top !== boden) { flach = true; oben(fest, x0, z0, x1, z1, von, -1, 1); }
                else { const k = kachel(art, ton, 0); if (k >= 0) oben(ziel, x0, z0, x1, z1, von, k, top === boden ? 1 : dach, eigen); }
              }
            }
            if (art.flags & FLAMME) {
              const k = kachel(art, -1, 3);
              // Die Flamme steht auch ueber liegenden Scheiten auf.
              if (!geneigt) { geneigt = true; stand = top - 0.75; }
              if (k >= 0) gekreuzt(ziel, x + 0.5, z + 0.5, top - 0.75, k, 1);
            }
          } else if (seiten & OBEN && (top !== hier || top === boden)) {
            const k = kachel(art, ton, 0);
            if (k >= 0) oben(ziel, x, z, x + 1, z + 1, top, k, top === boden ? 1 : unterDach(x, z, top), ueber);
          }
        }
        geneigt = false;
        // Die Oberflaeche jedes Gewaessers, durchscheinend ueber allem darin.
        let teichDa = false;
        for (const w of wasser) {
          const r = s[w.i];
          if (!(r.seiten & OBEN) || fluessig(s, w.i)) continue;
          if (teichHier && r.oben === hell) {
            teichDa = true;
            if (teich >= 0 && teichH !== w.spiegel) teichAus(x);
            if (teich < 0) { teich = x; teichH = w.spiegel; }
          } else {
            const k = kachel(WASSERART, r.ton < 0 ? WASSERBLAU : r.ton, 0);
            if (k >= 0) oben(durch, x, z, x + 1, z + 1, w.spiegel, k, unterDach(x, z, r.oben));
          }
        }
        if (!teichDa) teichAus(x);
        // Die Oberflaeche selbst kommt aus dem flachen Bild; gleich hohe Nachbarn nach Osten teilen sich ein Viereck.
        if (flach || teichHier) { reiheAus(x); continue; }
        if (reihe >= 0 && reiheH !== hier) reiheAus(x);
        if (reihe < 0) { reihe = x; reiheH = hier; }
      }
      reiheAus(n);
      teichAus(n);
    }
  }

  welt.S26Saeulen = { KREUZ, FLAMME, NASS, OBEN, UNTEN, NORD, OST, SUED, WEST, SEITEN, ZAHLEN, FREI, VORN, FERN, TROCKEN, lesen, saeule, unterste, zusammen, schnitt, bis, boden, sammler, gewaesser, netz };
})(typeof self !== "undefined" ? self : globalThis);
