// Biome auf der Karte: Grenzen und Namen (getrennt schaltbar, beide zuerst aus) und eine Suche nach der naechsten Stelle.
// Sind die Grenzen an, steht an der Maus der Name des Bioms darunter.
// Die Werte meldet die Karten-Mod (je 4 x 4 Bloecke), der Kartenserver gibt sie heraus (server-karte/src/biome.js):
// ohne Anmeldung nur, was in den Gebieten liegt. Geladen wird erst, wenn ein Schalter an ist oder gesucht wird.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  const SEITE = 128, BLOCK = 512, MEIST = 150, INDEX_MS = 300000;
  const NAMEN = {
    plains: "Ebene", sunflower_plains: "Sonnenblumenebene", snowy_plains: "Verschneite Ebene", ice_spikes: "Eiszapfentundra",
    desert: "Wüste", swamp: "Sumpf", mangrove_swamp: "Mangrovensumpf", forest: "Wald", flower_forest: "Blumenwald",
    birch_forest: "Birkenwald", dark_forest: "Dunkler Wald", pale_garden: "Bleicher Garten", old_growth_birch_forest: "Alter Birkenwald",
    old_growth_pine_taiga: "Alte Kieferntaiga", old_growth_spruce_taiga: "Alte Fichtentaiga", taiga: "Taiga",
    snowy_taiga: "Verschneite Taiga", savanna: "Savanne", savanna_plateau: "Savannenhochebene", windswept_hills: "Zerzauste Hügel",
    windswept_gravelly_hills: "Zerzauste Geröllhügel", windswept_forest: "Zerzauster Wald", windswept_savanna: "Zerzauste Savanne",
    jungle: "Dschungel", sparse_jungle: "Lichter Dschungel", bamboo_jungle: "Bambusdschungel", badlands: "Tafelberge",
    eroded_badlands: "Abgetragene Tafelberge", wooded_badlands: "Bewaldete Tafelberge", meadow: "Alm", cherry_grove: "Kirschhain",
    grove: "Hain", snowy_slopes: "Verschneite Hänge", frozen_peaks: "Vereiste Gipfel", jagged_peaks: "Zerklüftete Gipfel",
    stony_peaks: "Steinige Gipfel", river: "Fluss", frozen_river: "Vereister Fluss", beach: "Strand", snowy_beach: "Verschneiter Strand",
    stony_shore: "Steinige Küste", warm_ocean: "Warmer Ozean", lukewarm_ocean: "Lauwarmer Ozean", deep_lukewarm_ocean: "Lauwarme Tiefsee",
    ocean: "Ozean", deep_ocean: "Tiefsee", cold_ocean: "Kalter Ozean", deep_cold_ocean: "Kalte Tiefsee", frozen_ocean: "Vereister Ozean",
    deep_frozen_ocean: "Vereiste Tiefsee", mushroom_fields: "Pilzland", dripstone_caves: "Tropfsteinhöhlen", lush_caves: "Üppige Höhlen",
    deep_dark: "Tiefes Dunkel", nether_wastes: "Netherödland", warped_forest: "Wirrwald", crimson_forest: "Karmesinwald",
    soul_sand_valley: "Seelensandtal", basalt_deltas: "Basaltdeltas", the_end: "Das Ende", end_highlands: "End-Hochland",
    end_midlands: "End-Mittelland", small_end_islands: "Kleine End-Inseln", end_barrens: "End-Ödland", the_void: "Leere",
  };
  const name = (b) => { const k = b.slice(b.indexOf(":") + 1); return NAMEN[k] || k.replace(/_/g, " "); };

  const adresse = () => String(window.S26_GEMEINSCHAFT || "").replace(/^ws/, "http");
  // Nur, wo die gezeigte Karte die des Kartenservers ist.
  const passt = (app) => !!adresse() && (app.lage().gemeinschaft || app.lage().karte === "insel");
  const serverDim = (app) => { const l = app.lage(); return (l.praefix ? l.praefix + "_" : "") + l.basis; };
  const kopf = () => (V.ausweis && V.sicht === "mitglieder" ? { headers: { Authorization: "Bearer " + V.ausweis } } : {});

  let index = null, indexZeit = 0, indexLaeuft = null, fuer = "";
  const kacheln = new Map();   // "dim/rx_rz" -> { stand, zellen (Uint8Array), bild, namen } oder eine laufende Zusage

  // Anmeldung oder Sicht gewechselt: nichts vom alten Stand stehen lassen.
  function frisch() {
    const jetzt = adresse() + (kopf().headers ? "m" : "o");
    if (jetzt === fuer) return;
    fuer = jetzt;
    index = null;
    indexZeit = 0;
    indexLaeuft = null;
    kacheln.clear();
  }
  function indexHolen() {
    frisch();
    if (index && Date.now() - indexZeit < INDEX_MS) return Promise.resolve(index);
    const von = fuer;
    indexLaeuft ||= fetch(adresse() + "biome", kopf()).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      if (von !== fuer) return null;   // inzwischen ab- oder angemeldet: Das hier gehoert zur alten Sicht
      indexLaeuft = null;
      if (d) { index = d; indexZeit = Date.now(); }
      return index;
    });
    return indexLaeuft;
  }
  async function kachelHolen(dim, ab) {
    const stand = index?.r?.[dim]?.[ab];
    if (stand === undefined) return null;
    const schluessel = dim + "/" + ab, da = kacheln.get(schluessel);
    if (da && da.stand === stand) return da.warten || da;
    const eintrag = { stand };
    eintrag.warten = fetch(adresse() + "biome/" + schluessel + "?v=" + stand, kopf()).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      delete eintrag.warten;
      if (!d) { if (kacheln.get(schluessel) === eintrag) kacheln.delete(schluessel); return null; }
      eintrag.zellen = Uint8Array.from(atob(d.c), (z) => z.charCodeAt(0));
      return eintrag;
    });
    kacheln.set(schluessel, eintrag);
    return eintrag.warten;
  }

  // Wo eine Zelle links oder darueber ein anderes Biom hat, liegt eine Grenze. Als Strecken (in Bloecken, gerade Stuecke
  // zusammengefasst) statt als Bild: so bleiben die Linien auch ganz nah scharf.
  function grenzen(k) {
    if (k.linien) return k.linien;
    const z = k.zellen, aus = [];
    const anders = (i, j) => z[i] && z[j] && z[i] !== z[j];
    for (let x = 1; x < SEITE; x++) {
      for (let y = 0, von = -1; y <= SEITE; y++) {
        const da = y < SEITE && anders(y * SEITE + x, y * SEITE + x - 1);
        if (da && von < 0) von = y;
        if (!da && von >= 0) { aus.push([[x * 4, von * 4], [x * 4, y * 4]]); von = -1; }
      }
    }
    for (let y = 1; y < SEITE; y++) {
      for (let x = 0, von = -1; x <= SEITE; x++) {
        const da = x < SEITE && anders(y * SEITE + x, (y - 1) * SEITE + x);
        if (da && von < 0) von = x;
        if (!da && von >= 0) { aus.push([[von * 4, y * 4], [x * 4, y * 4]]); von = -1; }
      }
    }
    return (k.linien = aus);
  }

  // Je zusammenhaengende Flaeche eine Stelle fuer den Namen (in der Flaeche, moeglichst mittig).
  function flaechen(k, rx, rz) {
    if (k.namen) return k.namen;
    const z = k.zellen, gesehen = new Uint8Array(z.length), stapel = new Int32Array(z.length), aus = [];
    for (let start = 0; start < z.length; start++) {
      const nr = z[start];
      if (!nr || gesehen[start]) continue;
      const zellen = [];
      let oben = 0, sx = 0, sy = 0;
      stapel[oben++] = start;
      gesehen[start] = 1;
      while (oben) {
        const i = stapel[--oben], x = i % SEITE, y = (i / SEITE) | 0;
        zellen.push(i);
        sx += x;
        sy += y;
        for (const n of [x ? i - 1 : -1, x < SEITE - 1 ? i + 1 : -1, y ? i - SEITE : -1, y < SEITE - 1 ? i + SEITE : -1]) {
          if (n >= 0 && !gesehen[n] && z[n] === nr) { gesehen[n] = 1; stapel[oben++] = n; }
        }
      }
      if (zellen.length < 24) continue;
      const mx = sx / zellen.length, my = sy / zellen.length;
      let innen = start, beste = Infinity;
      for (const i of zellen) {
        const d = Math.hypot((i % SEITE) - mx, ((i / SEITE) | 0) - my);
        if (d < beste) { beste = d; innen = i; }
      }
      aus.push({ nr, groesse: zellen.length, x: rx * BLOCK + (innen % SEITE) * 4 + 2, z: rz * BLOCK + ((innen / SEITE) | 0) * 4 + 2 });
    }
    return (k.namen = aus);
  }

  async function imBlick(app) {
    if (!passt(app) || !(await indexHolen())) return [];
    const grenze = app.map.getBounds(), a = app.block(grenze.getNorthWest()), b = app.block(grenze.getSouthEast());
    const x1 = Math.floor(Math.min(a[0], b[0]) / BLOCK), x2 = Math.floor(Math.max(a[0], b[0]) / BLOCK);
    const z1 = Math.floor(Math.min(a[1], b[1]) / BLOCK), z2 = Math.floor(Math.max(a[1], b[1]) / BLOCK);
    if ((x2 - x1 + 1) * (z2 - z1 + 1) > MEIST) return [];
    const dim = serverDim(app), warten = [];
    for (let rz = z1; rz <= z2; rz++) {
      for (let rx = x1; rx <= x2; rx++) warten.push(kachelHolen(dim, rx + "_" + rz).then((k) => k && { k, rx, rz }));
    }
    return (await Promise.all(warten)).filter(Boolean);
  }

  let linienLauf = 0, namenLauf = 0, zeichner = null, grenzenAn = false;
  const linien = R.ebene({
    id: "biomgrenzen", name: "Biomgrenzen", reiter: "biome", vorgabeAus: true,
    async zeichne(gruppe, app) {
      grenzenAn = true;
      anhaengen(app);
      const lauf = ++linienLauf, liste = await imBlick(app);
      if (lauf !== linienLauf) return;
      gruppe.clearLayers();
      const strecken = liste.flatMap(({ k, rx, rz }) => grenzen(k).map((s) => s.map(([x, z]) => app.latlng(rx * BLOCK + x, rz * BLOCK + z))));
      if (!strecken.length) return;
      zeichner ||= L.canvas({ padding: 0.5 });
      const art = { renderer: zeichner, interactive: false, lineCap: "square" };
      L.polyline(strecken, { ...art, color: "#101418", weight: 3, opacity: 0.85 }).addTo(gruppe);
      L.polyline(strecken, { ...art, color: "#ffffff", weight: 1, opacity: 0.6 }).addTo(gruppe);
    },
    aus() { linienLauf++; grenzenAn = false; mausWeg(); },
  });
  const schilder = R.ebene({
    id: "biomnamen", name: "Biomnamen", reiter: "biome", vorgabeAus: true,
    async zeichne(gruppe, app) {
      const lauf = ++namenLauf, liste = await imBlick(app);
      if (lauf !== namenLauf || !index) return;
      gruppe.clearLayers();
      const alle = liste.flatMap(({ k, rx, rz }) => flaechen(k, rx, rz)).sort((a, b) => b.groesse - a.groesse);
      const belegt = [];
      let anzahl = 0;
      for (const f of alle) {
        const ort = app.latlng(f.x, f.z), punkt = app.map.latLngToContainerPoint(ort);
        const breite = app.map.latLngToContainerPoint(app.latlng(f.x + Math.sqrt(f.groesse) * 4, f.z)).x - punkt.x;
        const text = name(index.n[f.nr - 1] || "");
        if (breite < 40 || !text) continue;
        // Nichts uebereinander, und dasselbe Biom nicht alle paar Zentimeter.
        const w = text.length * 4 + 6;
        if (belegt.some((b) => (b.text === text ? Math.abs(b.x - punkt.x) < 220 && Math.abs(b.y - punkt.y) < 160
          : Math.abs(b.x - punkt.x) < w + b.w && Math.abs(b.y - punkt.y) < 18))) continue;
        belegt.push({ x: punkt.x, y: punkt.y, w, text });
        const schild = document.createElement("span");
        schild.textContent = text;
        schild.style.cssText = "position:absolute;transform:translate(-50%,-50%);white-space:nowrap;color:#fff;font:600 13px/1 Roboto,sans-serif;text-shadow:0 0 3px #000,0 0 3px #000,0 1px 2px #000";
        L.marker(ort, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [0, 0], html: schild }) }).addTo(gruppe);
        if (++anzahl >= 80) break;
      }
    },
    aus() { namenLauf++; },
  });

  // Wo Monster erscheinen koennen (dunkle Stellen): gehoert nicht zu den Biomen, liegt aber unauffaellig bei ihren Schaltern.
  // Gezeichnet wird in blockkacheln.js; hier nur an und aus.
  const mitReiter = () => !!R.app && passt(R.app) && !!index && Object.keys(index.r).length > 0;
  // Sichtbar genau dann, wenn der Schalter erreichbar ist (den Reiter gibt es nur angemeldet): Nach dem Abmelden
  // liesse sich das Rot sonst nicht mehr abschalten.
  const spawn = R.ebene({
    id: "spawn", name: "Wo Monster spawnen", reiter: "biome", vorgabeAus: true,
    sichtbar: () => !!window.S26Account?.me && mitReiter(),
    zeichne() { window.S26Spawn?.(true); },
    aus() { window.S26Spawn?.(false); },
  });

  window.S26Account?.onChange?.(() => spawn.neu());

  // ---------- Der Name an der Maus, solange die Grenzen an sind ----------
  let maus = null, mausLauf = 0;
  function mausWeg() {
    mausLauf++;
    if (maus) maus.hidden = true;
  }
  async function beiMaus(app, e) {
    if (!grenzenAn || !passt(app) || app.lage().alt) return mausWeg();
    const lauf = ++mausLauf, [x, z] = app.block(e.latlng), rx = Math.floor(x / BLOCK), rz = Math.floor(z / BLOCK);
    if (!(await indexHolen())) return;
    const k = await kachelHolen(serverDim(app), rx + "_" + rz);
    if (lauf !== mausLauf) return;   // die Maus ist schon weiter
    const nr = k?.zellen?.[Math.floor((z - rz * BLOCK) / 4) * SEITE + Math.floor((x - rx * BLOCK) / 4)];
    const text = nr ? name(index.n[nr - 1] || "") : "";
    if (!text) return mausWeg();
    if (!maus) {
      maus = document.createElement("div");
      maus.id = "biom-maus";
      maus.style.cssText = "position:absolute;left:0;top:0;z-index:700;pointer-events:none;white-space:nowrap;padding:5px 9px;border-radius:999px;background:rgba(30,36,48,.82);border:1px solid rgba(255,255,255,.18);color:#fff;font:600 13px/1.2 Roboto,system-ui,sans-serif";
      app.map.getContainer().append(maus);
    }
    maus.textContent = text;
    maus.hidden = false;
    // Rechts unter der Maus, am rechten oder unteren Rand auf die andere Seite.
    const p = e.containerPoint, raum = app.map.getSize();
    const links = p.x + 16 + maus.offsetWidth > raum.x ? p.x - 12 - maus.offsetWidth : p.x + 16;
    const oben = p.y + 20 + maus.offsetHeight > raum.y ? p.y - 12 - maus.offsetHeight : p.y + 20;
    maus.style.transform = "translate(" + Math.round(links) + "px," + Math.round(oben) + "px)";
  }

  let haengt = false;
  function anhaengen(app) {
    if (haengt) return;
    haengt = true;
    app.map.on("moveend", () => { linien.neu(); schilder.neu(); });
    app.map.on("mousemove", (e) => beiMaus(app, e));
    app.map.on("mouseout movestart zoomstart", mausWeg);
  }

  // Je Biom die naechste Stelle zur Kartenmitte.
  async function suchen(app, wort) {
    if (!(await indexHolen())) return [];
    const q = wort.toLowerCase();
    const gesucht = new Set(index.n.flatMap((b, i) => (name(b).toLowerCase().includes(q) || b.includes(q) ? [i + 1] : [])));
    if (!gesucht.size) return [];
    const dim = serverDim(app), mitte = app.block(app.map.getCenter()), beste = new Map();
    const regionen = Object.keys(index.r[dim] || {}).map((ab) => {
      const [rx, rz] = ab.split("_").map(Number);
      return { ab, rx, rz, fern: Math.hypot(rx * BLOCK + 256 - mitte[0], rz * BLOCK + 256 - mitte[1]) };
    }).sort((a, b) => a.fern - b.fern).slice(0, MEIST);
    for (let i = 0; i < regionen.length; i += 8) {
      // Weiter draussen kann nichts Naeheres mehr liegen als das, was fuer jedes Biom schon gefunden ist.
      if (beste.size === gesucht.size && [...beste.values()].every((t) => t.fern < regionen[i].fern - 362)) break;
      await Promise.all(regionen.slice(i, i + 8).map(async (r) => {
        const k = await kachelHolen(dim, r.ab);
        if (!k) return;
        for (let j = 0; j < k.zellen.length; j++) {
          const nr = k.zellen[j];
          if (!gesucht.has(nr)) continue;
          const x = r.rx * BLOCK + (j % SEITE) * 4 + 2, z = r.rz * BLOCK + ((j / SEITE) | 0) * 4 + 2, fern = Math.hypot(x - mitte[0], z - mitte[1]);
          if (!beste.has(nr) || fern < beste.get(nr).fern) beste.set(nr, { x, z, fern, name: name(index.n[nr - 1]) });
        }
      }));
    }
    return [...beste.values()].sort((a, b) => a.fern - b.fern).slice(0, 8);
  }

  let wort = "";
  R.bereich({
    id: "biome", name: "Biome", platz: 25, sichtbar: mitReiter,
    zeige(el, app) {
      anhaengen(app);
      const feld = document.createElement("input"), liste = document.createElement("div");
      feld.type = "search";
      feld.placeholder = "Biom suchen";
      feld.setAttribute("aria-label", "Biom suchen");
      feld.autocomplete = "off";
      feld.value = wort;
      feld.style.cssText = "width:100%;box-sizing:border-box;margin-bottom:8px";
      el.append(feld, liste);
      let uhr = 0;
      const los = () => {
        clearTimeout(uhr);
        uhr = setTimeout(async () => {
          const q = wort.trim();
          const treffer = q.length < 2 ? [] : await suchen(app, q);
          if (q !== wort.trim()) return;
          liste.replaceChildren(...treffer.map((t) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "kr-knopf";
            b.textContent = t.name + "  " + t.x + " / " + t.z;
            b.addEventListener("click", () => app.map.setView(app.latlng(t.x, t.z), Math.max(app.map.getZoom(), 0)));
            return b;
          }));
          if (!treffer.length && q.length >= 2) liste.textContent = "Nichts gefunden.";
        }, 300);
      };
      feld.addEventListener("input", () => { wort = feld.value; los(); });
      los();
    },
  });

  // Das Suchfeld der unteren Leiste von karte.example.org.
  window.S26Biome = {
    suchen: (q) => (R.app ? suchen(R.app, q) : Promise.resolve([])),
    zeige: (t) => R.app?.map.setView(R.app.latlng(t.x, t.z), Math.max(R.app.map.getZoom(), 0)),
  };

  // Nach dem Anmelden gibt es vielleicht mehr zu sehen als vorher.
  V.beiAenderung((was) => { if (was === "zustand" && R.app && passt(R.app)) indexHolen().then(() => { R.leisteNeu(); spawn.neu(); }); });

  // Die Schalter stehen im Reiter "Biome"; sind sie schon an, muss auch ohne ihn nachgezeichnet werden.
  const warte = setInterval(() => {
    if (!R.app) return;
    clearInterval(warte);
    anhaengen(R.app);
    // Den Reiter gibt es erst, wenn der Kartenserver Biome hat.
    if (passt(R.app)) indexHolen().then(() => { R.leisteNeu(); spawn.neu(); });
  }, 500);
})();
