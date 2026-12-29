// Die Karte nah herangezoomt, raeumlich: Die Kamera steht ueber der Bildmitte, alles Hohe (Haeuser, Baeume, Klippen) kippt von dort nach
// aussen. blockkacheln.js laedt diese Datei nach und liefert je Stueck (32 x 32 Bloecke) ein Netz mit Bild aus den Helfern (licht.js,
// netz()); hier wird es nur gezeichnet (WebGL 2). Die Mod macht dasselbe (Home: apps/minecraft-karte, core/Relief3d.java).
// Ohne WebGL 2 bleibt es bei den flachen Kacheln.
(function () {
  // Wie stark gekippt wird: So viele Bloecke ueber dem Boden scheint die Kamera zu stehen, mindestens und je halber Bilddiagonale.
  // Wer hier eine Zahl aendert, aendert sie in der Mod auch (Relief3d.java).
  const KAMERA_MIN = 72, KAMERA_JE = 2.4;
  const FLACH_BIS = 6, VOLL_AB = 12;   // Bildschirmpunkte je Block: dazwischen richtet sich die Karte auf
  // Nah herangezoomt steht die Kamera dort, wo man beim Fliegen mit demselben Ausschnitt stuende: zwischen ECHT_AB und ECHT_VOLL
  // Punkten je Block geht sie dorthin, nie tiefer als KAMERA_ECHT Bloecke.
  const ECHT_AB = 14, ECHT_VOLL = 28, KAMERA_ECHT = 10, BLICK = 0.6;
  const weich = (v) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
  // hoehe: Hoehe des Bildes in Bloecken.
  const kippung = (punkte, halbeDiagonale, hoehe) => {
    const fern = Math.max(KAMERA_MIN, KAMERA_JE * halbeDiagonale), echt = Math.max(KAMERA_ECHT, hoehe * BLICK);
    return weich((punkte - FLACH_BIS) / (VOLL_AB - FLACH_BIS)) / (fern + (echt - fern) * weich((punkte - ECHT_AB) / (ECHT_VOLL - ECHT_AB)));
  };
  // Ein Turm hoeher als die Kamera laege sonst quer ueber der Karte: Ab STEIL laeuft die Neigung aus.
  const STEIL = 0.45;

  // Was unter dem Grund liegt (Keller, Hoehlen, Aufgeschnittenes), rueckt zur Bildmitte, und zwar wie bei einer echten Kamera: Es kann nie
  // ueber die Mitte hinaus. Am Grund gehen beide Formeln glatt ineinander ueber.
  const rueckt = (h, kipp) => {
    const t = h * kipp;
    return h < 0 ? 1 / (1 - t) : 1 + (t <= STEIL ? t : STEIL + (t - STEIL) / (1 + (t - STEIL) / STEIL));
  };

  // Je Ecke: ort (x, z, Hoehe ueber dem Grund), bildort (u, v in Bloecken, Kachel), hell (Helligkeit, Hoehe ueber dem Fuss der Wand).
  // Kachel -1: das flache Bild des Stuecks, -2: der dunkle Hintergrund, vor dem steht, was niemand gesehen hat.
  const ECKEN = `#version 300 es
    in vec3 ort, bildort; in vec2 hell;
    uniform vec2 ecke, massstab; uniform float kippung;
    out vec2 uv; flat out float kachel; out vec2 licht;
    void main() {
      float t = ort.z * kippung, w = ort.z < 0.0 ? 1.0 - t : 1.0;
      if (t > 0.45) t = 0.45 + (t - 0.45) / (1.0 + (t - 0.45) / 0.45);
      vec2 p = (ort.xy + ecke) * (ort.z < 0.0 ? 1.0 : 1.0 + t);
      // Kachel ab 100000: Sie deckt ab, was bis einen Block darueber liegt (Blueten und Flamme ueber ihren gekreuzten Flaechen, saeulen.js).
      float vorn = step(99999.5, bildort.z);
      gl_Position = vec4(p * massstab, (bildort.z < -1.5 ? 0.999 : -(ort.z + vorn) / 600.0) * w, w);
      uv = bildort.xy; kachel = bildort.z - vorn * 100000.0; licht = hell;
    }`;
  const PUNKTE = `#version 300 es
    precision highp float; precision mediump sampler2DArray;
    in vec2 uv; flat in float kachel; in vec2 licht;
    uniform sampler2D bild; uniform sampler2DArray kacheln; uniform float kante; uniform bool klar;
    out vec4 farbe;
    void main() {
      vec2 dx = dFdx(uv), dy = dFdy(uv);
      if (kachel < -1.5) { farbe = vec4(0.075, 0.085, 0.11, 1.0); return; }
      vec4 f = kachel < -0.5 ? textureGrad(bild, uv / kante, dx / kante, dy / kante) : textureGrad(kacheln, vec3(uv, kachel), dx, dy);
      if (!klar) { if (f.a < 0.45) discard; f.a = 1.0; }
      float fuss = 1.0 - 0.24 * (1.0 - smoothstep(0.0, 1.0, licht.y));   // wo eine Wand aufsteht, faellt weniger Licht hin
      farbe = vec4(f.rgb * licht.x * fuss * f.a, f.a);
    }`;

  let kann = null;
  function moeglich() {
    if (kann === null) {
      try {
        const g = document.createElement("canvas").getContext("webgl2");
        kann = !!g;
        g?.getExtension("WEBGL_lose_context")?.loseContext();
      } catch (e) { kann = false; }
    }
    return kann;
  }

  // Ein Zeichner je Leinwand: Programm, gemeinsame Reihenfolge der Ecken, Stuecke.
  function zeichner(leinwand, zahlen) {
    const g = leinwand.getContext("webgl2", { antialias: true, alpha: true, depth: true, powerPreference: "high-performance" });
    if (!g) return null;
    const teil = (art, text) => { const s = g.createShader(art); g.shaderSource(s, text); g.compileShader(s); return s; };
    const p = g.createProgram();
    g.attachShader(p, teil(g.VERTEX_SHADER, ECKEN));
    g.attachShader(p, teil(g.FRAGMENT_SHADER, PUNKTE));
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) { console.warn("raum.js:", g.getProgramInfoLog(p)); return null; }
    const ort = (n) => g.getUniformLocation(p, n), wo = { ecke: ort("ecke"), massstab: ort("massstab"), kippung: ort("kippung"), kante: ort("kante"), klar: ort("klar"), bild: ort("bild"), kacheln: ort("kacheln") };
    const an = ["ort", "bildort", "hell"].map((n) => g.getAttribLocation(p, n)), fein = g.getExtension("EXT_texture_filter_anisotropic");
    const reihe = g.createBuffer();
    let reicht = 0;
    // Je Viereck zwei Dreiecke, fuer alle Stuecke dieselbe Liste.
    function reihenfolge(zahl) {
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, reihe);
      if (zahl <= reicht) return;
      reicht = Math.max(zahl, reicht * 2, 4096);
      const r = new Uint32Array(reicht * 6);
      for (let i = 0; i < reicht; i++) r.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
      g.bufferData(g.ELEMENT_ARRAY_BUFFER, r, g.STATIC_DRAW);
    }
    return {
      g,
      lagen: g.getParameter(g.MAX_ARRAY_TEXTURE_LAYERS),
      // kacheln: { daten, k, zahl } mit den Blockbildern uebereinander; durch: so viele Vierecke am Ende sind durchscheinend.
      stueck({ bild, ecken, zahl, durch, kacheln, kante }) {
        const puffer = g.createBuffer(), feld = g.createVertexArray(), flach = g.createTexture(), stapel = kacheln.zahl ? g.createTexture() : null;
        const einstellen = (art, rand) => {
          g.generateMipmap(art);
          g.texParameteri(art, g.TEXTURE_MAG_FILTER, g.NEAREST);
          g.texParameteri(art, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
          g.texParameteri(art, g.TEXTURE_WRAP_S, rand);
          g.texParameteri(art, g.TEXTURE_WRAP_T, rand);
          if (fein) g.texParameteri(art, fein.TEXTURE_MAX_ANISOTROPY_EXT, 4);
        };
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, flach);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, bild);
        einstellen(g.TEXTURE_2D, g.CLAMP_TO_EDGE);
        if (stapel) {   // jedes Blockbild fuer sich: Es wiederholt sich ohne Naht, und keins mischt sich verkleinert ins naechste
          g.activeTexture(g.TEXTURE1);
          g.bindTexture(g.TEXTURE_2D_ARRAY, stapel);
          g.texImage3D(g.TEXTURE_2D_ARRAY, 0, g.RGBA, kacheln.k, kacheln.k, kacheln.zahl, 0, g.RGBA, g.UNSIGNED_BYTE, kacheln.daten);
          einstellen(g.TEXTURE_2D_ARRAY, g.REPEAT);
        }
        g.bindVertexArray(feld);
        g.bindBuffer(g.ARRAY_BUFFER, puffer);
        g.bufferData(g.ARRAY_BUFFER, ecken, g.STATIC_DRAW);
        [[3, 0], [3, 3], [2, 6]].forEach(([n, ab], i) => { g.enableVertexAttribArray(an[i]); g.vertexAttribPointer(an[i], n, g.FLOAT, false, zahlen * 4, ab * 4); });
        reihenfolge(zahl);
        g.bindVertexArray(null);
        return { flach, stapel, puffer, feld, fest: zahl - durch, durch, kante };
      },
      weg(s) { g.deleteTexture(s.flach); if (s.stapel) g.deleteTexture(s.stapel); g.deleteBuffer(s.puffer); g.deleteVertexArray(s.feld); },
      // stuecke: [Stueck, x, z] mit der Lage der Nordwestecke zur Bildmitte in Bloecken; punkte: Bildschirmpunkte je Block.
      malen(stuecke, punkte, breite, hoehe) {
        g.viewport(0, 0, leinwand.width, leinwand.height);
        g.clearColor(0, 0, 0, 0);
        g.depthMask(true);
        g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
        g.enable(g.DEPTH_TEST);
        g.depthFunc(g.LEQUAL);
        g.enable(g.CULL_FACE);
        g.frontFace(g.CW);
        g.useProgram(p);
        g.uniform1i(wo.bild, 0);
        g.uniform1i(wo.kacheln, 1);
        g.uniform2f(wo.massstab, (2 * punkte) / breite, (-2 * punkte) / hoehe);
        g.uniform1f(wo.kippung, kippung(punkte, Math.hypot(breite, hoehe) / 2 / punkte, hoehe / punkte));
        // Erst alles Feste, dann Glas und Wasser darueber.
        for (const klar of [false, true]) {
          g.uniform1i(wo.klar, klar);
          if (klar) { g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.depthMask(false); } else g.disable(g.BLEND);
          for (const [s, x, z] of stuecke) {
            const zahl = klar ? s.durch : s.fest;
            if (!zahl) continue;
            g.bindVertexArray(s.feld);
            g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, reihe);
            g.activeTexture(g.TEXTURE1);
            g.bindTexture(g.TEXTURE_2D_ARRAY, s.stapel);
            g.activeTexture(g.TEXTURE0);
            g.bindTexture(g.TEXTURE_2D, s.flach);
            g.uniform2f(wo.ecke, x, z);
            g.uniform1f(wo.kante, s.kante);
            g.drawElements(g.TRIANGLES, zahl * 6, g.UNSIGNED_INT, klar ? s.fest * 24 : 0);
          }
        }
        g.depthMask(true);
        g.bindVertexArray(null);
      }
    };
  }

  // Die Ebene haelt sich an Leaflets Kachelverwaltung: Eine Kachel ist ein Stueck, ihr Element bleibt leer und unsichtbar.
  // grund: die flache Blockkarte darunter. h: was blockkacheln.js dafuer hergibt.
  function ebene(grund, h) {
    const { stand, einheit, meta } = grund, ab = h.ab, n = 256 / (2 ** ab * einheit);
    const dichte = () => Math.min(window.devicePixelRatio || 1, h.klein ? 1.5 : 2);
    const feinheit = (zoom) => (2 ** zoom * einheit * dichte() >= (h.klein ? 48 : 24) ? 32 : 16);
    const Ebene = L.GridLayer.extend({
      _setView(mitte, zoom, ohneRaeumen, ohneNeues) {
        const stufe = zoom >= this.options.minZoom ? ab : undefined;
        if (!ohneNeues || stufe !== this._tileZoom) {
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
      // Aufgeschnitten rueckt Tiefes vom Rand herein: ein Stueck mehr ringsum.
      _getTiledPixelBounds(mitte) {
        const b = L.GridLayer.prototype._getTiledPixelBounds.call(this, mitte), rand = h.aufgeschnitten(this.dim) ? 256 : 0;
        return L.bounds(b.min.subtract([rand, rand]), b.max.add([rand, rand]));
      },
      onAdd(map) {
        this._leinwand = document.createElement("canvas");
        this._leinwand.className = "leaflet-zoom-animated";
        this._leinwand.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:1000";
        this._leinwand.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this._zeichner = null; });
        this._leinwand.addEventListener("webglcontextrestored", () => { this._zeichner = zeichner(this._leinwand, h.zahlen); this.redraw(); });
        this._zeichner = zeichner(this._leinwand, h.zahlen);
        L.GridLayer.prototype.onAdd.call(this, map);
        this._container.appendChild(this._leinwand);
        map.on("move viewreset resize zoomend moveend", this._malen, this);
        map.on("zoomend", this._feinheitPruefen, this);
        map.on("zoomanim", this._mitzoomen, this);
        this._malen();
      },
      onRemove(map) {
        map.off("move viewreset resize zoomend moveend", this._malen, this);
        map.off("zoomend", this._feinheitPruefen, this);
        map.off("zoomanim", this._mitzoomen, this);
        cancelAnimationFrame(this._bald);
        this._bald = 0;
        L.GridLayer.prototype.onRemove.call(this, map);
        const g = this._zeichner?.g;
        this._zeichner = null;
        g?.getExtension("WEBGL_lose_context")?.loseContext();
        this._leinwand.width = this._leinwand.height = 0;
      },
      createTile(wo, fertig) {
        const feld = document.createElement("div");
        feld.style.display = "none";
        const bx0 = Math.round((wo.x * 256 / 2 ** ab + meta.x0) / einheit), bz0 = Math.round((wo.y * 256 / 2 ** ab + meta.height + meta.z0) / einheit);
        feld.malauftrag = { raum: true, dim: this.dim, stand, anzahl: n, bx0, bz0, lagen: this._zeichner?.lagen, k: feinheit(this._map.getZoom()), z: wo.z, fern: false };
        feld.helfer = h.helferFuer(bx0, bz0);
        feld.fertig = fertig;
        feld.raum = (da) => {
          this._stueckWeg(feld);
          feld.ueberGrund = da.ueberGrund;
          feld.hoechste = da.hoechste;
          if (da.zahl && this._zeichner) feld.stueck = this._zeichner.stueck({ ...da, kante: n });
          this._baldMalen();
        };
        h.auftragen(feld, false);
        return feld;
      },
      _stueckWeg(feld) {
        if (feld.stueck && this._zeichner) this._zeichner.weg(feld.stueck);
        feld.stueck = null;
      },
      _feinheitPruefen() {
        if (this._tileZoom === undefined) return;
        const k = feinheit(this._map.getZoom());
        for (const name in this._tiles) {
          const { el, current } = this._tiles[name];
          if (current && el.malauftrag.k !== k) { el.malauftrag.k = k; h.neuZeichnen(el); }
        }
      },
      _mitzoomen(e) {
        const map = this._map, ecke = map.containerPointToLatLng([0, 0]);
        L.DomUtil.setTransform(this._leinwand, map._latLngToNewLayerPoint(ecke, e.zoom, e.center), map.getZoomScale(e.zoom, map.getZoom()));
      },
      // Die Stelle der Karte, die am Punkt latlng zu sehen ist: Was naeher an der Bildmitte liegt und hoch genug ist, verdeckt ihn.
      treffer(latlng) {
        const map = this._map;
        if (!map || !this._zeichner || map.getZoom() < this.options.minZoom) return latlng;
        const { x: breite, y: hoehe } = map.getSize(), punkte = 2 ** map.getZoom() * einheit, kipp = kippung(punkte, Math.hypot(breite, hoehe) / 2 / punkte, hoehe / punkte);
        const mitte = map.containerPointToLatLng([breite / 2, hoehe / 2]), weitX = latlng.lng - mitte.lng, weitY = latlng.lat - mitte.lat;
        const mx = (mitte.lng + meta.x0) / einheit, mz = (meta.height + meta.z0 - mitte.lat) / einheit;
        const weit = Math.hypot(weitX, weitY) / einheit, schritt = 0.2 / Math.max(weit, 0.2), felder = new Map();
        const ende = h.aufgeschnitten(this.dim) ? rueckt(200, kipp) : 1.05;   // Tiefes liegt weiter aussen, als es zu sehen ist
        const ox = Math.round(meta.x0 / einheit), oz = Math.round((meta.height + meta.z0) / einheit), ecke = (v, o) => Math.floor((v - o) / n) * n + o;
        for (const name in this._tiles) { const f = this._tiles[name].el; if (f.ueberGrund) felder.set(`${f.malauftrag.bx0}_${f.malauftrag.bz0}`, f.ueberGrund); }
        for (let t = 1 / (1 + 200 * kipp); t < ende; t += schritt) {
          const x = Math.floor(mx + (weitX * t) / einheit), z = Math.floor(mz - (weitY * t) / einheit), x0 = ecke(x, ox), z0 = ecke(z, oz);
          const f = felder.get(`${x0}_${z0}`);
          if (f && t * rueckt(f[(z - z0) * n + x - x0], kipp) >= 1) return L.latLng(mitte.lat + weitY * t, mitte.lng + weitX * t);
        }
        return latlng;
      },
      _baldMalen() { if (!this._bald) this._bald = requestAnimationFrame(() => { this._bald = 0; this._malen(); }); },
      _malen() {
        const map = this._map, c = this._leinwand;
        if (!map || !this._zeichner || map._animatingZoom) return;
        const punkte = 2 ** map.getZoom() * einheit, zeigen = map.getZoom() >= this.options.minZoom;
        c.style.display = zeigen ? "" : "none";
        if (!zeigen) return;
        const { x: breite, y: hoehe } = map.getSize(), d = dichte(), pw = Math.round(breite * d), ph = Math.round(hoehe * d);
        if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; c.style.width = breite + "px"; c.style.height = hoehe + "px"; }
        L.DomUtil.setTransform(c, map.containerPointToLayerPoint([0, 0]), 1);
        const mitte = map.containerPointToLatLng([breite / 2, hoehe / 2]);
        const mx = (mitte.lng + meta.x0) / einheit, mz = (meta.height + meta.z0 - mitte.lat) / einheit, stuecke = [];
        for (const name in this._tiles) {
          const feld = this._tiles[name].el;
          if (feld.stueck) stuecke.push([feld.stueck, feld.malauftrag.bx0 - mx, feld.malauftrag.bz0 - mz]);
        }
        this._zeichner.malen(stuecke, punkte, breite, hoehe);
      }
    });
    const e = new Ebene({ tileSize: 256, minZoom: ab - 0.25, maxZoom: grund.options.maxZoom, minNativeZoom: ab, maxNativeZoom: ab, noWrap: true, keepBuffer: 1,
      bounds: grund.options.bounds, updateWhenZooming: false, updateInterval: 100, zIndex: 101, className: "raum-kacheln" });
    Object.assign(e, { raum: true, dim: grund.dim, stand, einheit, meta });
    e.on("tileunload", (weg) => { e._stueckWeg(weg.tile); h.kachelWeg(weg); });
    return e;
  }

  window.S26Raum = { moeglich, ebene, kippung, rueckt };
})();
