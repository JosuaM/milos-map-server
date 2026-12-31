// Teil von blockkacheln.js, nur auf der Seite: die Leaflet-Ebenen, Nacht und Monster und window.S26Bloecke.
(() => {
  const K = globalThis.S26Kacheln;
  const {
    KANTE, RAUMZAHL, RAUM_AB, WASSER, absagen, aufloesung, auftragen, ausBloecken, auslastung, basis, blockdaten, blockname,
    bloeckeHolen, datei, ebenen, echteDims, flachste, flagge, frischBald, geraet, geschuetzteSchicht, glieder, grunddim,
    helfer, helligkeiten, hoehle, info, istNether, kachelstufe, leinwand, leitungPruefen, lichtHolen, livePruefen, malen,
    neuZeichnen, pruefen, raumHolen, staende, verzeichnis, vorFuer, zeitstand,
  } = K;
  // ---------- Nacht auf der Seite: eine Ebene ueber den Kartenbildern, mit der sie malgenommen werden (Marker bleiben hell) ----------
  // In der Ebene liegt zuunterst die gleichmaessige Nachtfarbe (wo noch keine Kachel da ist oder nichts leuchtet), darueber die Kacheln
  // mit dem Licht. Ganz unten, unter den Kartenbildern, liegt der Grund der Karte: Ohne ihn wuerde aus Leere ein graues Feld.
  let dunkelheit = 0;
  let schnittLaeuft = 0, schnittDanach;   // Hoehenregler (schneiden)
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
      stufenBis(ebene, ebene.options.maxZoom);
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
    stufenBis(ebene, Math.min(ebene.options.maxZoom, RAUM_AB - 1 - Math.log2(ebene.einheit)));
  }
  // Bis zu welcher Stufe flache Kacheln gezeichnet werden. Gilt auch fuer die Nacht: Unter der raeumlichen Ansicht (die selbst
  // dunkelt) saehe sie niemand, und jede Stufe naeher kostete nur.
  function stufenBis(ebene, stufe) {
    for (const e of [ebene, ebene.nachts]) {
      if (!e) continue;
      e.options.maxNativeZoom = stufe;
      if (e._map) e._setView(e._map.getCenter(), e._map.getZoom());
    }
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
    felder: (dim) => [...Object.keys(window.S26_BLOCKS?.dims?.[dim]?.t || {}), ...Object.keys(K.gk.dims[dim] || {}), ...(K.ueber.dims[dim] ? K.ueber.dims[dim].keys() : [])],
    // Die Bloecke einer Kachel ({ id, h } je drei Ebenen, null: nichts da) und was ein Block ist: fuer inselrand.js.
    spalten: (dim, tx, tz) => Promise.all([bloeckeHolen(), datei(dim, tx, tz, null)]).then(([, t]) => (t?.bereit?.(), t)),
    block: (nummer) => ({ name: (blockname(nummer) || "").split("/")[0], wasser: !!(flagge(nummer) & WASSER) }),
    geschuetzt: geschuetzteSchicht,
    zusehenAusweis(t) {
      if (t === K.zuAusweis) return;
      K.zuAusweis = t;
      if (K.gk) { K.gk = { ...K.gk, ausweis: t }; for (const w of helfer()) w.postMessage({ gk: K.gk }); }
      leitungPruefen();
    },
    pruefen,
    livePruefen,
    neuVerbinden() {
      const ws = K.leitung;
      if (!ws) return;
      K.leitung = null;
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
      const antwort = await fetch(adresse, K.zuAusweis && history ? { headers: { Authorization: "Bearer " + K.zuAusweis } } : {});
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
      K.gk = { adresse: stand.adresse, e: stand.e, r: stand.r, dims: stand.k };
      const c = leinwand(1024), g = c.getContext("2d");
      for (let tz = uz * 2; tz < uz * 2 + 2; tz++) {
        for (let tx = ux * 2; tx < ux * 2 + 2; tx++) {
          const name = `${tx}_${tz}`, stempel = (K.gk.dims[dim] || {})[name];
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
      K.gk = { adresse: stand.adresse, e: stand.e, r: stand.r, dims: stand.k };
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
    // Im Raeumlichen wird die naechste Hoehe erst begonnen, wenn die letzte dasteht (raum.js, sammeln): Beim Ziehen am Regler folgt das
    // Bild so schnell, wie die Helfer rechnen, ohne halbe Zwischenstaende.
    schneiden(y) {
      if (schnittLaeuft) { schnittDanach = y; return true; }
      const weiter = () => {
        if (--schnittLaeuft > 0 || schnittDanach === undefined) return;
        const naechste = schnittDanach;
        schnittDanach = undefined;
        this.schneiden(naechste);
      };
      let da = false;
      for (const e of [...ebenen]) {
        const grund = grunddim(e.dim);
        if (e.stand || !/(^|_)overworld$/.test(grund)) continue;
        da = true;
        const neu = y === null ? grund : `${grund}_h@${y}`;
        if (e.dim === neu) continue;
        e.dim = neu;
        if (e.raum && e.sammeln(weiter)) schnittLaeuft++;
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
        if (stand || K.geheimAus || !K.gs) return b;
        const seite = KANTE * einheit;
        for (const d of echteDims(ebene ? ebene.dim : dim)) {
          for (const namen of [Object.keys(K.gs.dims[d] || {}), Object.keys(K.gk.dims[d] || {}), K.ueber.dims[d] ? [...K.ueber.dims[d].keys()] : []]) {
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
          tileSize: 256, minZoom: unterste - 4, maxZoom, maxNativeZoom: ebene.options.maxNativeZoom, noWrap: true, keepBuffer: 1, bounds: ebene.options.bounds,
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

  Object.assign(K, {
    raumPflegen, sonneFuer,
  });
})();
