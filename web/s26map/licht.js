// Beleuchtung der Karte und Licht bei Nacht: dieselbe Rechnung wie in der Mod (Home: apps/minecraft-karte, core/Light.java und
// core/Glow.java; Beschreibung in Home: docs/insel-minecraft-karte.md, „Beleuchtung“). Wer hier eine Zahl aendert, aendert sie dort auch.
// Laeuft auf der Seite, in den Zeichen-Helfern (importScripts) und zum Pruefen unter Node (tools/karte/licht-abgleich.mjs in Home).
//
// Drei Dinge, die sich nicht ueberlagern sollen:
// 1. Gelaende: das Relief aus einem geglaetteten Gelaende ohne Baeume und Kleinkram, beleuchtet von Nordwesten.
// 2. Umgebung: was tiefer liegt als ringsum, wird etwas dunkler, was herausragt, etwas heller.
// 3. Schlagschatten der Sonne.
// Weit herausgezoomt ist das eine Landkarte mit Relief. Nah herangezoomt (nah()) sind wie im Spiel alle Oberseiten gleich hell;
// die Tiefe kommt dort aus den Ecken neben hoeheren Bloecken und den sichtbaren Blockseiten (core/Sides.java).
(function (welt) {
  const FELD = 11;                       // so weit schaut das Gelaende um einen Block
  const OEFFNEN = 3;                     // Baeume und Schmaleres (bis 2·3+1 Bloecke) zaehlen nicht zum Gelaende
  const STUFE = 2;                       // mehr Hoehenunterschied zwischen Nachbarn ist eine Wand, kein Hang
  const SONNE_SEITE = 0.5, SONNE_HOCH = 0.70711;
  const HANG_HELL = 0.42, HANG_DUNKEL = 0.85, HANG_MIN = 0.6, HANG_MAX = 1.16;
  const GRUBE = 0.035, GRUBE_MAX = 0.14, KUPPE = 0.018, KUPPE_MAX = 0.07;
  const FUSS_SONNE = 0.16, FUSS_AB = 0.08;
  const KANTE_SONNE = 1.1, KANTE_AB = 0.86;
  const WURF_AB = 0.75;                  // Schlagschatten wirft erst, was so weit ueber die Sonnenlinie ragt
  const NAH_RELIEF = 0.85, NAH_SCHATTEN = 0.35, NAH_ECKE = 0.8;   // ganz nah: so viel entfaellt, so stark zaehlen die Ecken
  const VERDECKT = 0.2;                  // so viel Licht laesst ein Block neben einer Ecke durch, wie im Spiel
  const nah = (s) => (s >= 16 ? 1 : s >= 8 ? 0.7 : s >= 4 ? 0.3 : 0);
  // Die Blockseiten: so breit erscheint ein Block Hoehe nach Sueden und Osten, hoechstens so viele, so hell, ab so vielen Bildpunkten.
  const SEITE_SUED = 0.15, SEITE_OST = 0.10, SEITE_MAX = 3, SEITE_HELL_SUED = 0.80, SEITE_HELL_OST = 0.62, SEITE_TIEFER = 0.07, SEITEN_AB = 8;
  const klemme = (v, a, b) => (v < a ? a : v > b ? b : v);
  const reichweite = (laenge) => klemme(Math.round((20 * laenge) / 100), 3, 48);
  const rand = (laenge) => Math.max(FELD, reichweite(laenge)) + 1;

  // Kleinster oder groesster Wert im Umkreis r laengs einer Achse; Unbekanntes (NaN) wird ausgelassen.
  function aeusserster(von, nach, w, hoch, r, kleinster, laengs) {
    const schritt = laengs ? 1 : w, anzahl = laengs ? w : hoch, zeilen = laengs ? hoch : w, zeile = laengs ? w : 1;
    for (let l = 0; l < zeilen; l++) {
      for (let k = 0; k < anzahl; k++) {
        const i = l * zeile + k * schritt;
        if (von[i] !== von[i]) { nach[i] = NaN; continue; }
        let bester = von[i];
        for (let d = Math.max(-r, -k); d <= r && k + d < anzahl; d++) {
          const v = von[i + d * schritt];
          if (kleinster ? v < bester : v > bester) bester = v;
        }
        nach[i] = bester;
      }
    }
  }
  // Mittel im Umkreis r laengs einer Achse, zur Mitte hin staerker gewichtet.
  function glaetten(von, nach, w, hoch, r, laengs) {
    const schritt = laengs ? 1 : w, anzahl = laengs ? w : hoch, zeilen = laengs ? hoch : w, zeile = laengs ? w : 1;
    for (let l = 0; l < zeilen; l++) {
      for (let k = 0; k < anzahl; k++) {
        const i = l * zeile + k * schritt;
        if (von[i] !== von[i]) { nach[i] = NaN; continue; }
        let summe = 0, gewichte = 0;
        for (let d = Math.max(-r, -k); d <= r && k + d < anzahl; d++) {
          const v = von[i + d * schritt];
          if (v !== v) continue;
          const gewicht = r + 1 - Math.abs(d);
          summe += v * gewicht;
          gewichte += gewicht;
        }
        nach[i] = summe / gewichte;
      }
    }
  }

  // Grundhelligkeit je Feld (Relief mal Umgebung). h: Float32Array der Breite w, NaN = unbekannt. zelle: Bloecke je Feld.
  function gelaende(h, w, zelle) {
    const hoch = h.length / w, n = h.length;
    const oeffnen = zelle <= 1 ? OEFFNEN : zelle === 2 ? 1 : 0;
    const frei = new Float32Array(n);
    let boden = h;
    if (oeffnen > 0) {
      boden = new Float32Array(n);
      aeusserster(h, frei, w, hoch, oeffnen, true, true);
      aeusserster(frei, boden, w, hoch, oeffnen, false, true);
      aeusserster(boden, frei, w, hoch, oeffnen, true, false);
      aeusserster(frei, boden, w, hoch, oeffnen, false, false);
    }
    const gefaelle = (i, j) => (j < 0 || boden[j] !== boden[j] ? 0 : klemme(boden[i] - boden[j], -STUFE, STUFE));
    const ost = new Float32Array(n), sued = new Float32Array(n);
    for (let z = 0; z < hoch; z++) {
      for (let x = 0; x < w; x++) {
        const i = z * w + x;
        if (boden[i] !== boden[i]) { ost[i] = sued[i] = NaN; continue; }
        ost[i] = (gefaelle(i, x > 0 ? i - 1 : -1) - gefaelle(i, x < w - 1 ? i + 1 : -1)) / 2;
        sued[i] = (gefaelle(i, z > 0 ? i - w : -1) - gefaelle(i, z < hoch - 1 ? i + w : -1)) / 2;
      }
    }
    for (const hang of [ost, sued]) {
      glaetten(hang, frei, w, hoch, 2, true);
      glaetten(frei, hang, w, hoch, 2, false);
    }
    const ringsum = new Float32Array(n);
    glaetten(h, frei, w, hoch, 2, true);
    glaetten(frei, ringsum, w, hoch, 2, false);
    glaetten(ringsum, frei, w, hoch, 2, true);
    glaetten(frei, ringsum, w, hoch, 2, false);
    const basis = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (h[i] !== h[i]) { basis[i] = 1; continue; }
      const gx = ost[i], gz = sued[i];
      const hang = (SONNE_SEITE * (gx + gz) + SONNE_HOCH) / Math.sqrt(gx * gx + gz * gz + 1) / SONNE_HOCH - 1;
      const relief = klemme(1 + hang * (hang > 0 ? HANG_HELL : HANG_DUNKEL), HANG_MIN, HANG_MAX);
      const ueber = h[i] - ringsum[i];
      const nah = ueber >= 0 ? Math.min(KUPPE_MAX, ueber * KUPPE) : Math.max(-GRUBE_MAX, ueber * GRUBE);
      basis[i] = relief * (1 + nah);
    }
    return basis;
  }

  // h: Float32Array der Breite w mit NaN fuer Unbekanntes; der Rand um die gezeichneten Bloecke muss reichen (rand()).
  // s: Bildpunkte je Block. at(q, wasser, weich) stellt auf eine Saeule, licht(u, v, kante) und schatten(u, v) liefern die Werte fuer einen Punkt darin.
  function beleuchtung(h, w, staerke, laenge, zelle = 1, s = 1) {
    const weit = reichweite(laenge), steigung = 70 / Math.max(10, laenge), dunkel = (0.65 * klemme(staerke, 0, 100)) / 100;
    const hoch = h.length / w, feld = gelaende(h, w, zelle), nahe = nah(s), fern = 1 - nahe;
    if (nahe) for (let i = 0; i < feld.length; i++) feld[i] = 1 + (feld[i] - 1) * (1 - NAH_RELIEF * nahe);
    let hoechste = -Infinity;
    for (let i = 0; i < h.length; i++) if (h[i] > hoechste) hoechste = h[i];
    const schritte = [0, 1, 2].map((lx) => [0, 1, 2].map((lz) => {
      const aus = new Int32Array((weit + 1) * 2);
      for (let s = 1; s <= weit; s++) { aus[s * 2] = Math.floor(0.25 * (lx + 1) - 0.8 * s); aus[s * 2 + 1] = Math.floor(0.25 * (lz + 1) - 0.6 * s); }
      return aus;
    }));
    let h0 = 0, x0 = 0, z0 = 0, west = 0, ost = 0, nord = 0, sued = 0, basis = 1, wasser = false, eben = true;
    let s00 = 0, s10 = 0, s01 = 0, s11 = 0, c00 = 1, c10 = 1, c01 = 1, c11 = 1;
    let ecke = false, a00 = 1, a10 = 1, a01 = 1, a11 = 1, seiteNord = 0, seiteWest = 0;
    const b9 = new Float32Array(9);
    const hoehe = (x, z) => (x < 0 || z < 0 || x >= w || z >= hoch ? NaN : h[z * w + x]);
    const bekannt = (x, z) => { const v = hoehe(x, z); return v !== v ? h0 : v; };
    function wurf(lx, lz) {
      const weg = schritte[lx][lz];
      let staerkste = 0;
      for (let s = 1; s <= weit; s++) {
        const rest = 1 - (0.45 * s) / weit, boden = h0 + s * steigung;
        if (staerkste >= rest || boden + WURF_AB >= hoechste) break;
        const n = hoehe(x0 + weg[s * 2], z0 + weg[s * 2 + 1]);
        if (n !== n) continue;
        const drueber = n - boden - WURF_AB;
        if (drueber > 0) staerkste = Math.max(staerkste, Math.min(1, drueber + 0.25) * rest);
      }
      return staerkste;
    }
    const stufe = (n) => Math.min(3, n - h0) / 3;
    const offen = (eins, zwei, zwischen) => (1 + (eins ? VERDECKT : 1) + (zwei ? VERDECKT : 1) + (zwischen || (eins && zwei) ? VERDECKT : 1)) / 4;
    // Weiche Ecken wie im Spiel: Neben hoeheren Bloecken faellt weniger Licht auf die Ecke, gleich wie hoch sie sind.
    function verdeckt() {
      const n = nord > h0, s = sued > h0, w = west > h0, o = ost > h0;
      const nw = hoehe(x0 - 1, z0 - 1) > h0, no = hoehe(x0 + 1, z0 - 1) > h0, sw = hoehe(x0 - 1, z0 + 1) > h0, so = hoehe(x0 + 1, z0 + 1) > h0;
      ecke = n || s || w || o || nw || no || sw || so;
      if (!ecke) return;
      a00 = offen(n, w, nw); a10 = offen(n, o, no); a01 = offen(s, w, sw); a11 = offen(s, o, so);
      seiteNord = nahe >= 0.7 && n ? Math.min(SEITE_MAX, nord - h0) * SEITE_SUED : 0;
      seiteWest = nahe >= 0.7 && w ? Math.min(SEITE_MAX, west - h0) * SEITE_OST : 0;
    }
    const q2 = (v) => (v <= 0 ? 0 : v * v);
    return {
      at(q, nass, weich) {
        h0 = h[q];
        x0 = q % w;
        z0 = (q - x0) / w;
        wasser = nass;
        west = bekannt(x0 - 1, z0); ost = bekannt(x0 + 1, z0); nord = bekannt(x0, z0 - 1); sued = bekannt(x0, z0 + 1);
        basis = 1;
        eben = true;
        ecke = false;
        if (!wasser) {
          basis = feld[q];
          if (weich) {
            let anders = false;
            for (let dz = -1; dz <= 1; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                const n = (dz + 1) * 3 + dx + 1, hn = dx === 0 && dz === 0 ? h0 : hoehe(x0 + dx, z0 + dz);
                b9[n] = hn !== hn || Math.abs(hn - h0) > 2 ? basis : feld[(z0 + dz) * w + x0 + dx];
                if (b9[n] !== basis) anders = true;
              }
            }
            eben = !anders;
            if (eben) c00 = c10 = c01 = c11 = basis;
            else {
              c00 = (b9[0] + b9[1] + b9[3] + b9[4]) / 4;
              c10 = (b9[1] + b9[2] + b9[4] + b9[5]) / 4;
              c01 = (b9[3] + b9[4] + b9[6] + b9[7]) / 4;
              c11 = (b9[4] + b9[5] + b9[7] + b9[8]) / 4;
            }
            if (nahe > 0) verdeckt();
          }
        }
        if (dunkel <= 0) s00 = s10 = s01 = s11 = 0;
        else if (weich) { s00 = wurf(0, 0); s10 = wurf(2, 0); s01 = wurf(0, 2); s11 = wurf(2, 2); }
        else s00 = s10 = s01 = s11 = wurf(1, 1);
      },
      // kante: Breite der Kantenstriche in Bloecken, 0 bei einem Bildpunkt je Block.
      licht(u, v, kante) {
        if (wasser || kante <= 0) return basis;
        let f = basis;
        if (!eben) {
          const oben = c00 + (c10 - c00) * u, unten = c01 + (c11 - c01) * u;
          f = oben + (unten - oben) * v;
        }
        if (fern > 0) {
          if (west > h0 + 1) f *= 1 - fern * FUSS_SONNE * stufe(west) * q2(1 - u / 0.6);
          if (nord > h0 + 1) f *= 1 - fern * FUSS_SONNE * stufe(nord) * q2(1 - v / 0.6);
          if (ost > h0 + 1) f *= 1 - fern * FUSS_AB * stufe(ost) * q2(1 - (1 - u) / 0.45);
          if (sued > h0 + 1) f *= 1 - fern * FUSS_AB * stufe(sued) * q2(1 - (1 - v) / 0.45);
          if ((h0 > west + 1 && u < kante) || (h0 > nord + 1 && v < kante)) f *= 1 + fern * (KANTE_SONNE - 1);
          if ((h0 > ost + 1 && u > 1 - kante) || (h0 > sued + 1 && v > 1 - kante)) f *= 1 + fern * (KANTE_AB - 1);
        }
        if (ecke) {
          // Der Boden beginnt erst hinter den Blockseiten, die in den Block ragen.
          const a = Math.max(0, (u - seiteWest) / (1 - seiteWest)), b = Math.max(0, (v - seiteNord) / (1 - seiteNord));
          const oben = a00 + (a10 - a00) * a, unten = a01 + (a11 - a01) * a;
          f *= 1 - nahe * NAH_ECKE * (1 - (oben + (unten - oben) * b));
        }
        return f;
      },
      schatten(u, v) {
        const a = klemme((u - 0.25) * 2, 0, 1), b = klemme((v - 0.25) * 2, 0, 1);
        const oben = s00 + (s10 - s00) * a, unten = s01 + (s11 - s01) * a;
        return (oben + (unten - oben) * b) * dunkel * (1 - NAH_SCHATTEN * nahe) * (wasser ? 0.6 : 1);
      },
      // Ueberall im Block gleich? Dann genuegt ein Punkt.
      gleich: () => (wasser || (eben && !ecke && !(fern > 0 && (Math.abs(west - h0) > 1 || Math.abs(nord - h0) > 1 || Math.abs(ost - h0) > 1 || Math.abs(sued - h0) > 1)))) &&
        s00 === s10 && s00 === s01 && s00 === s11
    };
  }

  // Die Anteile fuer Rot, Gruen und Blau: Licht leicht warm, Schatten leicht blaeulich. Schreibt nach aus[0..2].
  function anteile(f, sch, aus) {
    const mehr = Math.max(0, f - 1);
    aus[0] = (f + mehr * 0.15) * (1 - sch * 1.12);
    aus[1] = f * (1 - sch);
    aus[2] = (f - mehr * 0.25) * (1 - sch * 0.72);
  }
  // Ein Farbwert (0 bis 255) mit seinem Anteil: Abdunkeln multipliziert, Aufhellen naehert sich Weiss nur an (Schnee brennt nicht aus).
  const beleuchtet = (wert, anteil) => (anteil <= 1 ? wert * anteil : wert + (255 - wert) * (1 - 1 / anteil));

  // ---------- Blockseiten (core/Sides.java) ----------
  // Die Karte blickt nah herangezoomt ganz leicht von Suedosten: Hoehere Bloecke zeigen ihre Sued- und Ostseite ueber dem Rand des
  // tieferen Blocks daneben. Welche Seite am Punkt u, v zu sehen ist: false oder aus = [dx, dz, Ostseite, Tiefe, Stelle laengs].
  // nord, west, ecke: um wie viel die Nachbarn im Norden, Westen und Nordwesten hoeher sind (0: nicht).
  function seite(u, v, nord, west, ecke, aus) {
    const tiefeSued = v / SEITE_SUED, tiefeOst = u / SEITE_OST;
    for (let mal = 0; mal < 2; mal++) {
      const ost = (mal === 0) === (tiefeOst < tiefeSued), tiefe = ost ? tiefeOst : tiefeSued;
      if (tiefe >= SEITE_MAX) return false;
      const laengs = ost ? v - SEITE_SUED * tiefe : u - SEITE_OST * tiefe;
      if ((laengs < 0 ? ecke : ost ? west : nord) <= tiefe) continue;
      aus[0] = ost || laengs < 0 ? -1 : 0;
      aus[1] = !ost || laengs < 0 ? -1 : 0;
      aus[2] = ost ? 1 : 0;
      aus[3] = tiefe;
      aus[4] = laengs < 0 ? laengs + 1 : laengs;
      return true;
    }
    return false;
  }
  const seitenlicht = (ost, tiefe) => (ost ? SEITE_HELL_OST : SEITE_HELL_SUED) * (1 - SEITE_TIEFER * tiefe);
  // Bewuchs nur auf der Oberseite: Darunter liegt Erde, nicht noch einmal derselbe Block.
  const ERDE = new Set(["grass_block", "podzol", "mycelium", "dirt_path", "farmland", "crimson_nylium", "warped_nylium"]);
  const kurzname = (name) => { const s = name.indexOf("/"); return name.slice(name.indexOf(":") + 1, s < 0 ? name.length : s); };
  const erde = (name) => !!name && ERDE.has(kurzname(name));

  // ---------- Licht bei Nacht (core/Glow.java) ----------
  const HELLSTES = 15;
  // Was nachts von den Farben bleibt, ohne Licht und im vollen Licht (Rot, Gruen, Blau): Damit wird die Karte malgenommen.
  const NACHT = [0.42, 0.44, 0.64], HELL = [1, 0.95, 0.78];
  const STUFEN = {
    torch: 14, wall_torch: 14, lantern: 15, glowstone: 15, sea_lantern: 15, shroomlight: 15, jack_o_lantern: 15, lava: 15, fire: 15,
    campfire: 15, beacon: 15, conduit: 15, end_rod: 14, ochre_froglight: 15, verdant_froglight: 15, pearlescent_froglight: 15,
    lava_cauldron: 15, end_gateway: 15, end_portal: 15, nether_portal: 11, crying_obsidian: 10, soul_torch: 10, soul_wall_torch: 10,
    soul_lantern: 10, soul_fire: 10, soul_campfire: 10, copper_torch: 14, copper_wall_torch: 14, copper_lantern: 15, redstone_torch: 7,
    redstone_wall_torch: 7, glow_lichen: 7, magma_block: 3, enchanting_table: 7, ender_chest: 7, amethyst_cluster: 5, sea_pickle: 6
  };
  // Wie hell ein Block leuchtet (0 bis 15), nach seinem Namen ("minecraft:torch", auch mit Zusatz "/v-...").
  function leuchtet(name) {
    if (!name) return 0;
    const kurz = kurzname(name), stufe = STUFEN[kurz];
    if (stufe !== undefined) return stufe;
    if (kurz.endsWith("copper_lantern")) return 15;
    if (kurz.endsWith("copper_torch") || kurz.endsWith("copper_wall_torch")) return 14;
    return 0;
  }
  // Lichtstufe je Feld einer Flaeche (breit x hoch Felder ab x0, z0; zelle Bloecke je Feld). hoehe(x, z): Oberflaeche oder NaN.
  // quelle(x, z): 0 oder [Stufe, Hoehe] als Stufe * 4096 + Hoehe + 2048. null: dort leuchtet nichts.
  function lichtstufen(hoehe, quelle, x0, z0, breit, hoch, zelle) {
    let aus = null;
    const weit = HELLSTES - 1;
    for (let z = z0 - weit; z < z0 + hoch * zelle + weit; z++) {
      for (let x = x0 - weit; x < x0 + breit * zelle + weit; x++) {
        const e = quelle(x, z);
        if (!e) continue;
        if (!aus) aus = new Float32Array(breit * hoch);
        const stufe = Math.floor(e / 4096), y = (e % 4096) - 2048;
        const vonX = Math.max(0, Math.floor((x - weit - x0) / zelle)), bisX = Math.min(breit - 1, Math.floor((x + weit - x0) / zelle));
        const vonZ = Math.max(0, Math.floor((z - weit - z0) / zelle)), bisZ = Math.min(hoch - 1, Math.floor((z + weit - z0) / zelle));
        for (let cz = vonZ; cz <= bisZ; cz++) {
          for (let cx = vonX; cx <= bisX; cx++) {
            const bx = x0 + cx * zelle + (zelle >> 1), bz = z0 + cz * zelle + (zelle >> 1);
            const flach = Math.abs(bx - x) + Math.abs(bz - z);
            if (flach >= stufe) continue;
            const boden = hoehe(bx, bz);
            if (boden !== boden) continue;
            const rest = flach === 0 ? stufe : stufe - flach - Math.abs(boden + 1 - y);
            if (rest > aus[cz * breit + cx]) aus[cz * breit + cx] = rest;
          }
        }
      }
    }
    return aus;
  }
  const helligkeit = (stufe) => { const l = klemme(stufe / HELLSTES, 0, 1); return Math.min(1, (2 * l) / (4 - 3 * l)); };
  // Die Farbe (0 bis 255), mit der die Karte nachts an einer Stelle mit dieser Helligkeit (0 bis 1) malgenommen wird.
  const nachtfarbe = (hell) => NACHT.map((n, i) => 255 - Math.round((1 - n - (HELL[i] - n) * hell) * 255));

  welt.S26Licht = { FELD, HELLSTES, SEITEN_AB, nah, rand, reichweite, gelaende, beleuchtung, anteile, beleuchtet, seite, seitenlicht, erde, leuchtet, lichtstufen, helligkeit, nachtfarbe };
})(typeof self !== "undefined" ? self : globalThis);
