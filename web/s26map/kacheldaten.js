// Teil von blockkacheln.js: die Daten einer Kachel (Grundkarte, Aenderungspakete, Gemeinschaftskarte, Blocksaeulen, Schnitt).
(() => {
  const K = globalThis.S26Kacheln;
  const {
    ARBEITER, BLOCK_AB, KANTE, abgelegt, bilder, blockname, bloeckeHolen, dateien, farbflaeche, flagge, laubgrau, lichtHolen,
    lochdaten, mittelwerte, neueTextur, pixeltexturenLeeren, staende, toene,
  } = K;
  // ---------- Aenderungspakete: Spalten, die seit dem letzten Einbauen dazukamen (hd/live/, Format in mod_live.py) ----------
  // Liegt ueber den Blockdaten. Seite und Zeichen-Helfer fuehren dasselbe, jeder fuer sich.
  const zellbilder = new Map();
  K.ueber = leer();
  let rev = 0;
  function leer() {
    return { dims: {}, zellen: {}, tex: new Map(), laden: [] };
  }
  function vergessen() {
    K.ueber = leer();
    toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear();
    zellbilder.clear();
  }
  function aufnehmen(roh) {
    const sicht = new DataView(roh);
    const laenge = sicht.getUint32(4, true);
    const kopf = JSON.parse(new TextDecoder().decode(new Uint8Array(roh, 8, laenge)));
    for (const t of kopf.tex) {
      if (K.ueber.tex.has(t[0])) continue;
      const eintrag = neueTextur(t);
      K.ueber.tex.set(t[0], eintrag);
      K.ueber.laden.push(eintrag.da);
    }
    const zellen = {};
    let o = 8 + laenge;
    for (const dim in kopf.n) {
      const k = kopf.n[dim];
      const teile = (K.ueber.dims[dim] = K.ueber.dims[dim] || new Map());
      const alle = (K.ueber.zellen[dim] = K.ueber.zellen[dim] || new Map());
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
  K.gk = { adresse: "", e: 0, dims: {} };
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
  K.gs = null;                                   // { adresse, ausweis, e, r, dims }
  K.geheim = []; K.geheimAus = false; K.geheimLauf = 0; K.gsAusweis = "";
  // Karte nur fuer Angemeldete (zusehen.js, verwaltung/): Dann braucht auch die oeffentliche Schicht einen Ausweis.
  K.zuAusweis = "";
  const ohneAusweisGesperrt = () => !!window.S26_INSTALLATION?.nurAngemeldet && !K.zuAusweis;
  const gsGlieder = new Map(), gsNeueste = new Map();
  const geschuetztStand = (dim, name) => (!K.geheimAus && K.gs && K.gs.dims[dim] && K.gs.dims[dim][name]) || 0;

  // Die Glieder einer eingebauten Kachel; null, wenn sie gerade nicht zu bekommen ist.
  // Zeitstrahl (server-karte/src/zeitstrahl.js): Ein Stand ist der Grundstand der Woche und darueber die Stunden seither.
  const zeitstand = (stand) => (stand && staende[stand] && staende[stand].zeit) || null;
  function glieder(dim, name, v, stand = null, geschuetzt = false) {
    const z = zeitstand(stand);
    if (z) {
      const [w, ...stunden] = (z[dim] && z[dim][name]) || [0];
      const basisAdresse = staende[stand].basis;
      const wege = [...(w ? [`${basisAdresse}w/${dim}/${name}/${w}`] : []), ...stunden.map((h) => `${basisAdresse}s/${dim}/${name}/${h}`)];
      return Promise.all(wege.map((adresse) => merken(gkGlieder, adresse, K.grenzen.glieder, () => gliederLaden(gkGlieder, adresse, {}))))
        .then((listen) => (listen.every(Boolean) ? listen.flat() : null));
    }
    const q = geschuetzt ? K.gs : K.gk;
    if (!q) return Promise.resolve(null);
    const speicher = geschuetzt ? gsGlieder : gkGlieder, neueste = geschuetzt ? gsNeueste : gkNeueste;
    const historische = stand && staende[stand] && staende[stand].history;
    const adresse = historische
      ? `${K.gk.adresse.replace(/kachel\/$/, "")}geschichte/${stand}/kachel/${dim}/${name}`
      : `${q.adresse}${dim}/${name}/${q.e}-${v}`;
    // Den ueberholten Stand derselben Kachel nicht weiter im Speicher halten.
    const alt = neueste.get(`${dim}/${name}`);
    if (alt && alt !== adresse) speicher.delete(alt);
    neueste.set(`${dim}/${name}`, adresse);
    return merken(speicher, adresse, K.grenzen.glieder, () =>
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
      ? `gs/${dim}/${tx}_${tz}#${K.gs.e}-${g}@${v || 0}+${roh.marke}`
      : `gk/${dim}/${tx}_${tz}#${stand || K.gk.e}-${g}@${v || 0}`;
    return merken(dateien, schluessel, K.grenzen.dateien, async () => {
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

  const info = () => (ARBEITER ? K.daten : window.S26_BLOCKS);
  const basis = () => (ARBEITER ? K.pfad : window.S26_BLOCKS_BASIS || "hd/daten");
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
  // Was es nicht gibt (404), wird FEHLT_MS lang nicht noch einmal geholt: Sonst fragt jedes neue Zeichnen wieder, und jeder
  // Abruf zaehlt gegen die Aufrufe am Tag (30.12.2026: zehntausende vergebliche Abrufe der Nachtbilder).
  const FEHLT_MS = 300000, nichtDa = new Map();
  // Die Bilder und Datendateien unter /kacheln/ liegen noch einmal in einem oeffentlichen Speicher mit eigener Adresse: Ein
  // Abruf dort zaehlt nicht gegen die Aufrufe am Tag. Fehlt dort etwas (noch nicht hochgeladen), gilt die Adresse der Webseite.
  // Verzeichnisse (.js, .json) kommen immer von der Webseite. Wer hd/ oder archiv/ beschreibt, schreibt in beide Speicher.
  const AUSSEN = "", IM_NETZ = false;
  function draussen(adresse) {
    if (!IM_NETZ) return "";
    const u = new URL(adresse, self.location.href);
    if (!u.pathname.startsWith("/kacheln/") || u.pathname.startsWith("/kacheln/hd/live/") || !/\.(webp|bin|png)$/.test(u.pathname)) return "";
    return AUSSEN + u.pathname.slice("/kacheln".length) + u.search;
  }
  const abruf = (adresse, mehr) => fetch(adresse, AbortSignal.timeout ? { ...mehr, signal: AbortSignal.timeout(30000) } : mehr);
  const holen = async (adresse, mehr = {}) => {
    if (nichtDa.get(adresse) > Date.now()) return new Response(null, { status: 404 });
    const aussen = !mehr.headers && draussen(adresse);
    let antwort = aussen ? await abruf(aussen, mehr).catch(() => null) : null;
    if (!antwort?.ok) antwort = await abruf(adresse, mehr);
    if (antwort.status === 404) {
      if (nichtDa.size > 4000) nichtDa.clear();
      nichtDa.set(adresse, Date.now() + FEHLT_MS);
    }
    return antwort;
  };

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
      K.bildPunkte += eintrag.punkte;
      const grenze = Math.max(8e6, K.grenzen.uebersicht / K.helferZahl);
      for (const [k, e] of bilder) {
        if (K.bildPunkte <= grenze) break;
        if (e === eintrag || !e.punkte) continue;
        bilder.delete(k);
        K.bildPunkte -= e.punkte;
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
  K.sl = null;
  const slGegenden = new Map(), slTex = new Map(), slNummern = new Map();
  const SAEULEN_TEX = 60000;             // Nummern fuer Bloecke, die nur in Saeulen stehen und nicht im Block-Atlas
  function slNummer(art) {
    const i = K.bloecke ? K.bloecke.namen.get(art.name) : undefined;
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
    const v = K.sl && K.sl.dims[dim] && K.sl.dims[dim][`${rx}_${rz}`];
    if (!v) return Promise.resolve(new Map());
    const adresse = `${K.sl.adresse}${dim}/${rx}_${rz}?v=${v[0]}.${v[1]}`, ausweis = K.sl.ausweis;
    return merken(slGegenden, adresse + (ausweis ? "#" : ""), K.grenzen.dateien * 2, async () => {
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
  const slOhne = (dim, stand) => !K.sl || stand || istNether(dim) || !K.sl.dims[dim];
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
    const marken = [oben, ...dims].map((d) => `${verzeichnis(d).t[name] || 0}.${K.ueber.dims[d]?.get(name)?.rev || 0}.${K.gk.dims[d]?.[name] || 0}.${geschuetztStand(d, name)}`);
    if (marken.every((m) => m === "0.0.0.0")) return Promise.resolve(null);
    // Weit herausgezoomt lohnen die Saeulen nicht: Dort sind Zimmer ohnehin nicht zu sehen.
    const gegenden = fein && !slOhne(oben) ? [0, 1, 2, 3].map((i) => (K.sl.dims[oben][`${tx * 2 + (i & 1)}_${tz * 2 + (i >> 1)}`] || [0]).join(".")) : [];
    const schluessel = `${dim}/${name}#${K.gk.e}.${K.gs?.e || 0}#${marken}#${gegenden}`;
    return merken(dateien, schluessel, K.grenzen.dateien, async () => {
      // Ob ein Block durchsichtig ist, steht in den Blocklisten: erst sie, dann zusammensetzen.
      await Promise.all([lichtHolen(), K.atlasHolen(), bloeckeHolen()]);
      const [oberst, saeulen, ...teile] = await Promise.all([datei(oben, tx, tz, null), gegenden.length ? saeulenHolen(oben, tx * KANTE, tz * KANTE, KANTE) : null, ...dims.map((d) => datei(d, tx, tz, null))]);
      const E = KANTE * KANTE, neu = { id: new Uint16Array(3 * E), h: new Int16Array(3 * E), c: new Uint32Array(3 * E) };
      if (saeulen?.luecke || [oberst, ...teile].some((t) => t && t.fehlt)) { dateien.delete(schluessel); neu.fehlt = true; }
      const ungesehen = new Uint8Array(E);   // Fels, in den niemand gesehen hat: bleibt leer
      const hoehlenboden = new Int16Array(E).fill(-32768);   // je Spalte unter der Oberflaeche: ihr Boden
      const spalte = (i) => {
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
          if (tiefstes <= y) { aus(oberst, true); return; }
          if (tiefstes !== tiefstes && !teile.some((t) => t && t.id[i] | t.id[E + i] | t.id[2 * E + i])) return;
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
        else if (!ungesehen[i]) for (let e = 0; e < 3; e++) if (neu.id[e * E + i] && neu.h[e * E + i] < y) hoehlenboden[i] = Math.max(hoehlenboden[i], neu.h[e * E + i]);
      };
      // Den Eckstein eines Zimmers sieht von innen niemand: Er ist, was die Waende daneben sind.
      const wandDa = (j) => !ungesehen[j] && neu.id[2 * E + j] && neu.h[2 * E + j] === y;
      const eckstein = (i) => {
        if (i < KANTE || i >= E - KANTE || !(i % KANTE) || i % KANTE === KANTE - 1) return;
        for (const [dx, dz] of [[-1, -KANTE], [1, -KANTE], [-1, KANTE], [1, KANTE]]) {
          const raum = 2 * E + i + dx + dz;
          if (!wandDa(i + dx) || !wandDa(i + dz) || ungesehen[i + dx + dz] || !neu.id[raum] || neu.h[raum] >= y) continue;
          neu.id[2 * E + i] = neu.id[2 * E + i + dx]; neu.c[2 * E + i] = neu.c[2 * E + i + dx]; neu.h[2 * E + i] = y;
          break;
        }
      };
      // Zusammengesetzt wird nur, wonach gefragt wird, in Feldern (wie die Mod, CutTile): Nah herangezoomt ist das ein kleiner Teil der
      // Kachel, und jeder Helfer und jede Hoehe braucht seine eigene. bereit(x0, z0, x1, z1): Spalten in der Kachel, Grenzen eingeschlossen.
      const roh = new Uint8Array(E), felder = new Uint8Array(FELDER * FELDER);
      const feld = (fx, fz) => {
        const x0 = fx * FELD, z0 = fz * FELD;
        for (let z = Math.max(0, z0 - 1); z <= Math.min(KANTE - 1, z0 + FELD); z++) {
          for (let x = Math.max(0, x0 - 1), i = z * KANTE + x; x <= Math.min(KANTE - 1, x0 + FELD); x++, i++) if (!roh[i]) { roh[i] = 1; spalte(i); }
        }
        for (let z = z0; z < z0 + FELD; z++) for (let x = x0, i = z * KANTE + x; x < x0 + FELD; x++, i++) if (ungesehen[i]) { eckstein(i); wand(i); }
      };
      const wand = waende(neu, ungesehen, hoehlenboden, y);
      neu.bereit = (x0 = 0, z0 = 0, x1 = KANTE - 1, z1 = KANTE - 1) => {
        const bis = (v) => Math.min(FELDER - 1, Math.floor(v / FELD));
        for (let fz = Math.max(0, bis(z0)); fz <= bis(z1); fz++) for (let fx = Math.max(0, bis(x0)); fx <= bis(x1); fx++) {
          if (!felder[fz * FELDER + fx]) { felder[fz * FELDER + fx] = 1; feld(fx, fz); }
        }
      };
      waende(neu, ungesehen, hoehlenboden, y);
      return neu;
    });
  }
  // Um jeden Hoehlenboden steht Fels: eine Reihe davon, so hoch wie ein Raum, als Wand. So liegen die Boeden nicht lose im Schwarzen,
  // es entstehen Raeume. Gesehen hat diese Waende niemand, darum immer schlichter Stein (in der Tiefe Tiefenschiefer); wie in der Mod
  // (MapStore, walls).
  const WAND = 4, WANDTON = 0x808088;   // dunkler als die Boeden, damit man Wand und Boden auseinanderhaelt
  const FELD = 32, FELDER = KANTE / FELD;
  function waende(neu, ungesehen, boden, y) {
    const E = KANTE * KANTE, stein = slNummer({ name: "minecraft:stone", flags: 1, farbe: 0x7d7d7d });
    const tief = slNummer({ name: "minecraft:deepslate", flags: 1, farbe: 0x505053 });
    return (i) => {
      if (neu.id[2 * E + i]) return;
      const spalte = i % KANTE, zeile = i >> 8;
      let hoch = -32768;
      for (let z = Math.max(0, zeile - 1); z <= Math.min(KANTE - 1, zeile + 1); z++) {
        for (let x = Math.max(0, spalte - 1); x <= Math.min(KANTE - 1, spalte + 1); x++) if (boden[z * KANTE + x] > hoch) hoch = boden[z * KANTE + x];
      }
      const h = Math.min(y - 1, hoch + WAND);
      if (hoch === -32768 || h <= hoch) return;
      neu.id[2 * E + i] = h < 0 ? tief : stein; neu.h[2 * E + i] = h; neu.c[2 * E + i] = WANDTON;
    };
  }

  // ---------- Vom Kartenbesitzer ausgeblendete Blockgruppen (verwalten.html): nur das Bild, die Daten bleiben ----------
  const GRUPPEN = {
    chests: /(chest|barrel|shulker_box)$/, signs: /_sign$/, banners: /_banner$/, heads: /^(?!.*piston(_head|_skull)$).*(_head|_skull)$/,   // ohne Lookbehind: den kennt Safari vor 16.4 nicht, die ganze Karte bliebe leer
    switches: /(_button|_pressure_plate|:lever|tripwire|tripwire_hook)$/,
  };
  let ausblenden = [];
  const verborgen = (name) => { const kurz = name && name.split("/")[0]; return !!kurz && ausblenden.some((r) => r.test(kurz)); };
  const gruppenSetzen = (liste) => { ausblenden = (liste || []).map((g) => GRUPPEN[g]).filter(Boolean); };

  // ---------- Wasser nachtragen ----------
  // Aus Xaero übernommene Spalten kennen kein Wasser unter Seerosen (sie lägen auf Sand oder Erde) und keines um Seegras und
  // Tang in Ufernähe: Beides gibt es nur im Wasser. Dieselbe Regel wie in der Mod (core/Waters.java).
  const gewaessert = new WeakMap();
  async function waessern(t) {
    // Aufgeschnittene Kacheln setzen sich aus schon gewaesserten und gefilterten Dateien zusammen, und erst beim Lesen (bereit).
    if (!t || t.bereit || !(await bloeckeHolen())) return t;
    let neu = gewaessert.get(t);
    if (neu) return neu;
    const nummer = K.bloecke.namen.get("minecraft:water");
    if (nummer === undefined) return t;
    const E = KANTE * KANTE, art = new Uint8Array(65536);   // je Blocknummer: 1 nichts, 2 Pflanze im Wasser, 3 Seerose, 4 Wasser oder Eis
    const artVon = (n) => {
      if (art[n]) return art[n];
      const name = (blockname(n) || "").split("/")[0];
      return (art[n] = flagge(n) & 2 || /(^|:|_)ice$/.test(name) ? 4 : /(seagrass|:kelp|:kelp_plant)$/.test(name) ? 2
        : name === "minecraft:lily_pad" ? 3 : 1);
    };
    neu = t;
    let farbe = 0x3f76e4;
    for (let q = 0; q < E; q++) {
      const o = t.id[q];
      if (!o) continue;
      const a = artVon(o), m = t.id[E + q];
      if (a === 4) { if (flagge(o) & 2) farbe = t.c[q]; continue; }
      if ((a !== 2 && a !== 3) || (m && artVon(m) === 4) || (a === 3 && m)) continue;
      if (neu === t) neu = { ...t, id: t.id.slice(), h: t.h.slice(), c: t.c.slice() };
      const h = t.h[q], grund = 2 * E + q, wasser = BLOCK_AB + nummer;
      if (a === 2) {   // Wasser oben, die Pflanze darunter
        neu.id[E + q] = o; neu.h[E + q] = h; neu.c[E + q] = t.c[q];
        neu.id[q] = wasser; neu.c[q] = farbe;
      } else {         // die Seerose liegt auf dem Wasser; wie tief es ist, weiß niemand
        neu.id[E + q] = wasser; neu.h[E + q] = h - 1; neu.c[E + q] = farbe;
        neu.h[grund] = Math.min(t.h[grund], h - 6);
      }
    }
    gewaessert.set(t, neu);
    return neu;
  }

  function datei(dim, tx, tz, stand, fein = true) {
    const roh = dateiMitAllem(dim, tx, tz, stand, fein).then(waessern);
    if (!ausblenden.length) return roh;
    return roh.then(async (t) => {
      if (!t || t.bereit) return t;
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
    const oben = !stand && K.ueber.dims[dim] && K.ueber.dims[dim].get(`${tx}_${tz}`);
    const g = !stand && K.gk.dims[dim] && K.gk.dims[dim][`${tx}_${tz}`];
    const h = stand ? 0 : geschuetztStand(dim, `${tx}_${tz}`);
    const grund = v ? rohdatei(dim, tx, tz, stand, v) : Promise.resolve(null);
    let unten = g ? eingebaut(dim, tx, tz, v, g, grund) : grund;
    if (h) unten = eingebaut(dim, tx, tz, v, h, unten, null, { grund, marke: g ? `${K.gk.e}-${g}` : "" });
    if (!oben) return unten;
    const schluessel = `${dim}/${tx}_${tz}@${v || 0}#${oben.rev}#${g ? `${K.gk.e}-${g}` : ""}#${h ? `${K.gs.e}-${h}` : ""}`;
    return merken(dateien, schluessel, K.grenzen.dateien, async () => {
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
    return merken(dateien, adresse, K.grenzen.dateien, async () => {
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

  Object.assign(K, {
    aufnehmen, basis, bild, datei, echteDims, entpacken, flaeche, geschuetztStand, gkTex, glieder, grunddim, gruppenSetzen,
    gsGlieder, gsNeueste, hoehle, holen, info, istNether, leinwand, merken, ohneAusweisGesperrt, saeulenHolen, slGegenden,
    slNummer, slTex, uebersichtsbild, vergessen, verzeichnis, zeitstand, zellbilder,
  });
})();
