// Teil von blockkacheln.js: das raeumliche Stueck fuer raum.js und die Auftragsschlangen im Zeichen-Helfer (Worker).
(() => {
  const K = globalThis.S26Kacheln;
  const {
    ARBEITER, BLOCK_AB, EBENE, NETHER_DECKE, RAUMRAND, WASSER, atlasHolen, aufnehmen, ausBloecken, ausUebersicht, blockdaten,
    blockname, bloeckeHolen, dateienHolen, flagge, formbild, formenHolen, freigeben, geaendertes, gemischt, gkTex,
    gruppenSetzen, hatLoecher, helligkeiten, hoehle, istNether, laubfarbe, laubgrau, leinwand, lochdaten, lochfarbe,
    mitUebersicht, mittelwerte, modellFuer, nachtMalen, nachtbilder, oberflaeche, pixelTextur, pixeltexturenLeeren, platzIn,
    reichtWeit, vorFuer, rgbZerlegen, saeulenHolen, seitentextur, slNummer, spawnMalen, staende, texturMessung, toene, uebersichtHolen, vergessen,
    zellbilder,
  } = K;
  // ---------- Raum: ein Stueck der Karte als Netz mit Bildern, fuers nahe Heranzoomen (gezeichnet in raum.js) ----------
  // Wo Blocksaeulen da sind, stehen die echten Bloecke (saeulen.js netz()), sonst wird der oberste Block nach unten verlaengert (licht.js
  // netz()). Das flache Bild traegt die Oberflaeche (n x n Bloecke mit k Bildpunkten), die Kacheln alles andere: je Block und Seite ein Bild.
  // Zurueck: false (nicht mehr gebraucht) oder { bild, ecken, zahl, durch, kacheln, luecke … }; bild null: Hier gibt es nichts.
  const RAUMZAHL = 9;   // Zahlen je Ecke, siehe saeulen.js
  const KACHELN_HOECHSTENS = 250;   // so viele Bilder uebereinander kann jede Grafikkarte
  const DURCHSICHTIG = /glass|(^|:|_)ice$|slime_block|honey_block/;
  // Ein voller Wuerfel: ohne eigene Quader, oder einer, dem nur ein Merkzeichen fuer sein Aussehen beiliegt (wie Pillars.cube).
  const wuerfel = (q) => !q.length || q.length === 2 && q[0].join() === "0,0,0,16,16,16";
  // Aufgeschnitten reicht das Raeumliche hoechstens so weit unter den Schnitt: Tiefere Schaechte zoegen ihre Waende sonst als lange Striche
  // quer ueber das Bild (wie CUT_DEPTH in MapPiece.java). Die Schattierung des flachen Bildes bleibt, wie sie ist.
  const SCHNITT_TIEF = 24;
  const kuerzen = (s, grenze) => s.filter((r) => r.oben >= grenze).map((r) => (r.oben - r.zahl + 1 < grenze ? { ...r, zahl: r.oben - grenze + 1 } : r));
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
        const x = bx0 - m + i, z = bz0 - m + j, q = j * w + i, da = oberflaeche(teil, x, z), h = unter && da < unter.y - SCHNITT_TIEF ? unter.y - SCHNITT_TIEF : da;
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
      const s = unter ? kuerzen(S26Saeulen.bis(ganz, unter.y), unter.y - SCHNITT_TIEF) : ganz;
      const fels = unter && hier === unter.y && S26Saeulen.schnitt(ganz, unter.y) === "fels";
      if (s.some((r) => r.art.flags & 1 && r.oben > hier) || !(fels || s.some((r) => r.oben === hier && r.seiten & S26Saeulen.OBEN))) continue;
      // Aufgeschnitten: Von einem Boden, dessen Seiten niemand kennt, stuenden nur lose Flaechen da. Ihn zeichnet licht.js, mit Waenden
      // hinab zu allem, was daneben tiefer liegt (wie floorOnly in PillarStore.java).
      if (unter && s.length && s[0].seiten === S26Saeulen.OBEN && !(s[0].art.flags & WASSER) && wuerfel(s[0].art.quader)) continue;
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
      if (tiefe < 1 || !K.bloecke) return nummer;
      const schluessel = nummer * 8 + Math.min(tiefe, 4);
      let da = nach.get(schluessel);
      if (da === undefined) {
        da = nummer;
        for (const name of S26Licht.darunter(blockname(nummer), tiefe)) {
          const i = K.bloecke.namen.get(name);
          if (i !== undefined) { da = BLOCK_AB + i; break; }
        }
        nach.set(schluessel, da);
      }
      return da;
    };
    const kachel = (dx, dz, welche, tiefe) => {
      const x = bx0 + dx, z = bz0 + dz, t = teil(x, z), s = platzIn(x, z);
      let e = 2;
      if (art[(dz + m) * w + dx + m] === S26Licht.NASS || (t.id[s] && /(^|:|_)ice$/.test(blockname(t.id[s]) || ""))) e = 0;
      else while (e > 0 && !t.id[e * EBENE + s]) e--;
      const eigen = t.id[e * EBENE + s];
      if (!eigen) return null;
      let nummer = eigen, farbe = 0xffffff, seite = 1;
      if (welche === "stamm") {
        const i = K.bloecke ? K.bloecke.namen.get(S26Licht.stamm(blockname(eigen))) : undefined;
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
    let fest, tief, durch, glas;
    for (;;) {
      stellen = new Map(); kacheln = []; fest = S26Saeulen.sammler(); tief = S26Saeulen.sammler(); durch = S26Saeulen.sammler(); glas = S26Saeulen.sammler();
      const vierecke = S26Licht.netz(hoehen, art, n, kachel, steht);
      for (let q = 0; q < vierecke.length; q += 9) {
        const [x0, z0, x1, z1, oben, unten, i, hell, bloeckeBreit] = vierecke.slice(q, q + 9);
        const [u0, v0, u1, v1] = bloeckeBreit ? [x0, z0, x1, z1] : [0, -oben, 1, -unten], zu = bloeckeBreit ? z0 : z1;
        fest.ecke(x0, z0, oben, u0, v0, i, hell, F); fest.ecke(x1, zu, oben, u1, v0, i, hell, F);
        fest.ecke(x0, bloeckeBreit ? z1 : z0, unten, u0, v1, i, hell, F); fest.ecke(x1, z1, unten, u1, v1, i, hell, F);
      }
      S26Saeulen.netz({ n, saeulen: steht, sicht, decke: obendrauf, spiegel: teich, kachel: ausSaeule, klar: durchscheinend, fest, tief, durch, glas,
        modell: modellFuer, modellkachel: ausForm, ursprung: { x: bx0, z: bz0 } });
      if (kacheln.length <= hoechstens || maske === 0x800000) break;
      maske = maske === 0xf8f8f8 ? 0xe0e0e0 : maske === 0xe0e0e0 ? 0xc0c0c0 : 0x800000;
    }
    if (!fest.zahl) return { bild: null, luecke: da.luecke() || saeulen.luecke };
    // Dahinter ist es dunkel: Durch ein Fenster, in einen Schacht oder neben Gekipptem sieht man sonst auf das flache Kartenbild, alles ein
    // zweites Mal (Kachel -2 liegt immer auf der Ebene des Bildes, raum.js).
    for (let z = 0; z < n; z++) for (let x = 0; x < n;) {
      if (sicht(x, z) !== sicht(x, z)) { x++; continue; }
      let bis = x + 1;
      while (bis < n && sicht(bis, z) === sicht(bis, z)) bis++;
      for (const [ex, ez] of [[x, z], [bis, z], [x, z + 1], [bis, z + 1]]) fest.ecke(ex, ez, 0, 0, 0, -2, 1, F);
      x = bis;
    }
    if (!(await pause())) return false;
    const teich0 = (x, z) => teich(x - bx0, z - bz0);
    const c = leinwand(n * k), flach = await ausBloecken(c.getContext("2d"), dim, bx0, bz0, n, k, stand, pause, null, weglassen, a.sonne, teich0);
    if (flach === false) return false;
    const zahl = Math.min(kacheln.length, hoechstens), daten = new Uint8Array(Math.max(1, zahl) * k * k * 4);
    for (let i = 0; i < zahl; i++) kachelbild(daten.subarray(i * k * k * 4), k, ...kacheln[i]);
    const klare = tief.zahl + durch.zahl + glas.zahl, ecken = new Float32Array((fest.zahl + klare) * 4 * Z);
    ecken.set(fest.werte());
    ecken.set(tief.werte(), fest.zahl * 4 * Z);
    ecken.set(durch.werte(), (fest.zahl + tief.zahl) * 4 * Z);
    ecken.set(glas.werte(), (fest.zahl + tief.zahl + durch.zahl) * 4 * Z);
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
    return { bild: c, ecken, zahl: fest.zahl + klare, tief: tief.zahl, durch: durch.zahl, glas: glas.zahl, kacheln: { daten, k, zahl }, oben, gelaende, licht, hoechste, luecke: flach === "luecke" || da.luecke() || saeulen.luecke };
  }
  // Ein Blockbild mit k x k Punkten nach z. seite: 0 oben, 1 Nord und Sued, 2 Ost und West, 3 das Bild der gekreuzten Flaechen oder der Flamme
  // (seiten.json "Name|k", geschrieben von texturen.mjs; fehlt es, das Bild von oben). Loecher bleiben Loecher, ausser im Laub.
  function kachelbild(z, k, nummer, farbe, seite, ersatz) {
    if (seite === 4) return formbild(z, k, nummer, farbe);
    const tr = (farbe >> 16) & 255, tg = (farbe >> 8) & 255, tb = farbe & 255, name = blockname(nummer), da = K.bloecke && K.bloecke.seiten && K.bloecke.seiten.seiten;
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
    if ((seite || scheibe) && seite !== 3 && name && !(flagge(nummer) & 1) && K.bloecke) {
      for (const n of name.includes("glass_pane") ? [name.split("/")[0].replace("_pane", "")] : S26Licht.darunter(name, 1)) {
        const i = K.bloecke.namen.get(n);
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

  if (ARBEITER) {
    // Zwei Schlangen: neue Kacheln, dann Neuzeichnungen und die Nacht. Abgesagtes verschwindet.
    const neue = new Map(), wieder = new Map(), laufend = new Set(), abgesagt = new Set();
    let laeuft = false;
    const atmen = () => new Promise((r) => setTimeout(r));   // Nachrichten (Absagen, neue Auftraege) zu Wort kommen lassen
    // Fast die ganze Zeit eines Auftrags ist Warten auf Daten. Darum holen die naechsten wartenden Auftraege ihre Daten schon,
    // waehrend gezeichnet wird, und wer seine hat, kommt zuerst dran. Begrenzt nach Dateien, nicht nach Auftraegen: Ferne Kacheln
    // brauchen bis zu 32 Bilder, und alle gleichzeitig geholt teilten sie sich die Leitung - die erste erschiene erst spaet.
    let wecken = null, unterwegs = 0;
    const geweckt = () => new Promise((r) => { wecken = r; });
    const wach = () => { if (wecken) { wecken(); wecken = null; } };
    // Nah wird aus den Bloecken gezeichnet, und das dauert (Daten holen, rechnen). Damit nicht so lange nichts dasteht, kommt
    // zuerst das fertige Uebersichtsbild vergroessert, das scharfe Bild dahinter in die Schlange.
    const vorabFaellig = (a) => !a.vorabDa && !a.fern && !a.neu && !a.stand && !a.nacht && !a.spawn && !a.raum && !a.nurNeues && !!vorFuer(a.dim)?.voll;
    const vorabBilder = (a) => uebersichtHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.s, null).map((p) => p.bilder);
    function vorladen(a) {
      if (a.nurNeues) return [];
      if (vorabFaellig(a)) return vorabBilder(a);
      if (a.nacht && a.fern) return nachtbilder(a).map((p) => p.bild);
      if (mitUebersicht(a)) {
        const scharf = uebersichtHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand).map((p) => p.bilder);
        // Gibt es eine grobe Vorschau, ist der Auftrag schon mit ihr an der Reihe (zeichnen).
        const vor = !a.neu && !a.stand && vorFuer(a.dim);
        return vor && vor.w && !reichtWeit(vor, a.s) ? uebersichtHolen(a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, true).map((p) => p.bilder) : scharf;
      }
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
          if (laedtSchon && unterwegs >= K.grenzen.holen) return;
          let teile = [];
          try { teile = vorladen(a); } catch (e) { /* das Zeichnen meldet den Fehler selbst */ }
          a.laedt = laedtSchon = true;
          unterwegs += teile.length;
          const da = () => { unterwegs -= teile.length; a.bereit = true; a.bereitUm = Date.now(); wach(); };   // auch nach einem Fehler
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
        vorab: Math.max(0, (a.bereitUm || angefangen) - (a.angekommen || angefangen)),   // Daten geholt, noch bevor er dran war
        schlange: angefangen - (a.bereitUm || a.angekommen || angefangen),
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
          self.postMessage({ nr, bild, dauern, luecke: da.luecke, ecken: da.ecken, oben: da.oben, gelaende: da.gelaende, licht: da.licht, hoechste: da.hoechste, zahl: da.zahl || 0, tief: da.tief || 0, durch: da.durch || 0, glas: da.glas || 0, kacheln: da.kacheln }, da.ecken ? [bild, da.ecken.buffer, da.kacheln.daten.buffer] : [bild]);
          ende = true;
          return;
        }
        const c = leinwand(a.breite), g = c.getContext("2d");
        // Waehrend langer Zeichnungen wirken Absagen spaetestens an der naechsten Unterbrechung.
        const pause = async () => {
          await atmen();
          return !abgesagt.has(nr);
        };
        if (vorabFaellig(a)) {
          // Ohne Bild an dieser Stelle nichts zeigen: Ein leeres ersetzte die groberen Kacheln, die noch dort liegen.
          if (vorabBilder(a).length && (await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, null, dauern, pause)) === true && !abgesagt.has(nr)) await schicken(nr, c, true, dauern);
          c.width = c.height = 0;
          if (abgesagt.has(nr)) return;
          // Hinten angestellt: Erst bekommen alle wartenden Kacheln ihr Vorabbild, dann wird scharf gezeichnet.
          a.vorabDa = true;
          a.laedt = a.bereit = false;
          neue.set(nr, a);
          ende = true;
          return;
        }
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
          else if (mitUebersicht(a)) {
            // Die scharfen Bilder sind gross: Vorab das weite, grobe zeigen (wenige kleine Abrufe fuer den ganzen Ausschnitt).
            const vor = !a.neu && !a.stand && vorFuer(a.dim);
            if (vor && vor.w && !reichtWeit(vor, a.s) && (await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, dauern, pause, true)) === true) await schicken(nr, c, true, dauern);
            grund = await ausUebersicht(g, a.dim, a.bx0, a.bz0, a.anzahl, a.s, a.stand, dauern, pause);
          }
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
      else if (data.vor) K.vorab = data.vor;
      else if (data.daten) {
        if (K.daten && K.daten.atlas !== data.daten.atlas) { K.atlas = null; toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); }   // neue Texturen
        K.daten = data.daten;
        K.pfad = data.pfad;
        K.helferZahl = data.zahl || K.helferZahl;
        K.grenzen = data.grenzen || K.grenzen;
        zellbilder.clear();
      }
      else if (data.vorrat === "texturen") { atlasHolen(); bloeckeHolen(); }   // wann, sagt die Seite (kachelseite.js)
      else if (data.vorrat === "formen") formenHolen();
      else if (data.vergessen) vergessen();
      else if (data.gk) {
        if (data.gk.e !== K.gk.e) { gkTex.clear(); toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); zellbilder.clear(); }
        K.gk = data.gk;
      }
      else if (data.gs !== undefined) K.gs = data.gs;
      else if (data.sl !== undefined) K.sl = data.sl;
      else if (data.teil) aufnehmen(data.teil);
      else if (data.eintrag) staende[data.stand] = data.eintrag;
      else if (data.absage) {
        const wartete = neue.delete(data.absage) || wieder.delete(data.absage);
        if (wartete) { self.postMessage({ nr: data.absage, abgesagt: true }); wach(); }
        if (laufend.has(data.absage)) abgesagt.add(data.absage);
      }
      else {
        data.angekommen = Date.now();
        // Nachtbilder nach der Karte selbst: Bis sie da sind, liegt dort schon die gleichmaessige Nachtfarbe.
        (data.neu || data.nacht ? wieder : neue).set(data.nr, data);
        vorbereiten();
        wach();
        abarbeiten();
      }
    };
    return;
  }

  Object.assign(K, {
    RAUMZAHL,
  });
})();
