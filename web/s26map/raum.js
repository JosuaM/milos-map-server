// Die Karte nah herangezoomt, raeumlich: Die Kamera steht ueber der Bildmitte, alles Hohe (Haeuser, Baeume, Klippen) kippt von dort nach
// aussen. blockkacheln.js laedt diese Datei nach und liefert je Stueck (32 x 32 Bloecke) ein Netz mit Bild aus den Helfern (licht.js,
// netz()); hier wird es nur gezeichnet (WebGL 2). Die Mod macht dasselbe (Home: apps/minecraft-karte, core/Relief3d.java).
// Ohne WebGL 2 bleibt es bei den flachen Kacheln.
(function () {
  // Die Kamera schaut senkrecht nach unten auf eine waagrechte Ebene: Was auf ihr liegt, bleibt auf seinen Kartenkoordinaten, Hoeheres rueckt
  // von der Bildmitte weg, Tieferes zu ihr hin. Die Ebene gilt fuer das ganze Bild, nur so bleiben Meer, Daecher und Boeden eben.
  // So viele Bloecke darueber steht die Kamera, mindestens und je halber Bilddiagonale.
  // Wer hier eine Zahl aendert, aendert sie in der Mod auch (Relief3d.java).
  const KAMERA_MIN = 72, KAMERA_JE = 2.4;
  const FLACH_BIS = 6, VOLL_AB = 12;   // Bildschirmpunkte je Block: dazwischen richtet sich die Karte auf
  // Nah herangezoomt steht die Kamera dort, wo man beim Fliegen mit demselben Ausschnitt stuende: zwischen ECHT_AB und ECHT_VOLL
  // Punkten je Block geht sie dorthin, nie tiefer als KAMERA_ECHT Bloecke.
  const ECHT_AB = 14, ECHT_VOLL = 28, KAMERA_ECHT = 10, BLICK = 0.6;
  // Ragt im Bild etwas weit auf oder geht es tief hinunter, steigt die Kamera (bei gleichem Ausschnitt, wie mit laengerer Brennweite):
  // Hohes nimmt dann hoechstens etwa HOCH ihrer Hoehe ein, Tiefes TIEF. Sonst zerrt eine Klippe oder ein Loch das ganze Bild.
  const HOCH = 0.36, TIEF = 0.8;
  const PFLANZEN_BIS = 12, PFLANZEN_WEG = 24;   // Punkte je Block: dazwischen verschwindet das Bild der Pflanzen von oben (saeulen.js, FERN)
  const weich = (v) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
  // hoehe: Hoehe des Bildes in Bloecken; hoch, tief: wie weit es im Bild ueber die Ebene hinauf und unter sie hinab geht. Zurueck: 1 / Kamerahoehe.
  const kippung = (punkte, halbeDiagonale, hoehe, hoch = 0, tief = 0) => {
    const fern = Math.max(KAMERA_MIN, KAMERA_JE * halbeDiagonale), echt = Math.max(KAMERA_ECHT, hoehe * BLICK);
    const kamera = fern + (echt - fern) * weich((punkte - ECHT_AB) / (ECHT_VOLL - ECHT_AB));
    return weich((punkte - FLACH_BIS) / (VOLL_AB - FLACH_BIS)) / Math.pow(kamera ** 4 + (hoch / HOCH) ** 4 + (tief / TIEF) ** 4, 0.25);
  };
  // Abstand zur Kamera im Verhaeltnis zur Ebene: Dadurch geteilt rueckt eine Stelle h Bloecke ueber der Ebene nach aussen. Ein einzelner Turm
  // hoeher als die Kamera laege sonst quer ueber der Karte: Ab STEIL laeuft es aus, bis NAECHSTES. Im Shader dasselbe.
  const STEIL = 0.45, NAECHSTES = 0.3, REST = 1 - STEIL - NAECHSTES;
  const abstand = (h, kipp) => {
    const t = h * kipp, d = t - STEIL;
    return d <= 0 ? 1 - t : 1 - STEIL - d / (1 + d / REST);
  };

  // Je Ecke: ort (x, z, Hoehe), bildort (u, v in Bloecken, Kachel), hell (Helligkeit, Hoehe ueber dem Fuss der Wand, Tiefe unter Wasser).
  // Kachel -1: das flache Bild des Stuecks, -2: der dunkle Hintergrund, vor dem steht, was niemand gesehen hat. Ab 100000 (VORN) deckt sie
  // ab, was bis einen Block darueber liegt (Blueten und Flamme ueber ihren gekreuzten Flaechen), ab 200000 (FERN) blendet sie nah aus.
  const ECKEN = `#version 300 es
    in vec3 ort, bildort, hell;
    uniform vec2 ecke, massstab; uniform float kippung, ebene, pflanzen, hoehenton;
    out vec2 uv, stelle; flat out float kachel, deckung; out vec3 licht;
    void main() {
      float fern = step(199999.5, bildort.z), vorn = step(99999.5, bildort.z) - fern;
      float h = bildort.z < -1.5 ? 0.0 : ort.z - ebene, t = h * kippung, d = t - ${STEIL.toFixed(4)};
      float w = d <= 0.0 ? 1.0 - t : ${(1 - STEIL).toFixed(4)} - d / (1.0 + d / ${REST.toFixed(4)});
      gl_Position = vec4((ort.xy + ecke) * massstab, (bildort.z < -1.5 ? 0.999 : -(h + vorn) / 600.0) * w, w);
      if (fern > 0.5 && pflanzen <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      uv = bildort.xy; stelle = ort.xy; kachel = bildort.z - vorn * 100000.0 - fern * 200000.0; licht = hell;
      // Hoehenstufen: Sonst sind Berge und Terrassen aus einem Stein von oben eine einzige graue Flaeche (wie relief.vsh). Ab Y 84
      // ist alle 12 Bloecke eine Stufe heller, ihr unterster Rand dunkel wie eine Hoehenlinie; tieferes Land bleibt, wie es ist.
      float hoch = max(ort.z - 72.0, 0.0), ring = floor(hoch / 12.0);
      licht.x *= 1.0 + hoehenton * (min(ring * 0.14, 0.7) - (ring > 0.0 && hoch - ring * 12.0 < 1.5 ? 0.22 : 0.0));
      deckung = fern > 0.5 ? pflanzen : 1.0;
    }`;
  // Nacht: dieselben Farben wie licht.js, NACHT und HELL.
  const PUNKTE = `#version 300 es
    precision highp float; precision mediump sampler2DArray;
    in vec2 uv, stelle; flat in float kachel, deckung; in vec3 licht;
    uniform sampler2D bild, lampen; uniform sampler2DArray kacheln; uniform float kante, dunkel; uniform bool klar; uniform vec4 rahmen;
    out vec4 farbe;
    void main() {
      // Ausserhalb der Karte ist nichts: Sonst ragt am Rand Gekipptes ueber die weisse Linie.
      if (gl_FragCoord.x < rahmen.x || gl_FragCoord.y < rahmen.y || gl_FragCoord.x > rahmen.z || gl_FragCoord.y > rahmen.w) discard;
      vec2 dx = dFdx(uv), dy = dFdy(uv);
      if (kachel < -1.5) { farbe = vec4(0.075, 0.085, 0.11, 1.0); return; }
      bool flach = kachel < -0.5;   // das flache Bild kommt schon mit seiner Deckung malgenommen
      vec4 f = flach ? textureGrad(bild, uv / kante, dx / kante, dy / kante) : textureGrad(kacheln, vec3(uv, kachel), dx, dy);
      if (!klar) { if (f.a < 0.45) discard; if (flach) f.rgb /= f.a; f.a = 1.0; }
      else { if (!flach) f.rgb *= f.a; f *= deckung; }
      float fuss = 1.0 - 0.16 * (1.0 - smoothstep(0.0, 1.0, licht.y));   // wo eine Wand aufsteht, faellt weniger Licht hin
      vec3 c = f.rgb * licht.x * fuss;
      // Unter Wasser schluckt jeder Block Tiefe Licht, Rot zuerst: So sieht man, wo ein See tiefer wird.
      float tiefe = max(0.0, licht.z);
      c *= vec3(0.24, 0.32, 0.38) + vec3(0.76, 0.68, 0.62) * exp(-tiefe * vec3(0.19, 0.14, 0.11));
      if (dunkel > 0.0) c *= mix(vec3(1.0), mix(vec3(0.42, 0.44, 0.64), vec3(1.0, 0.95, 0.78), texture(lampen, (stelle + 1.0) / (kante + 2.0)).r), dunkel);
      farbe = vec4(c, f.a);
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
    const ort = (n) => g.getUniformLocation(p, n), wo = { ecke: ort("ecke"), massstab: ort("massstab"), kippung: ort("kippung"), ebene: ort("ebene"), pflanzen: ort("pflanzen"), hoehenton: ort("hoehenton"), dunkel: ort("dunkel"), lampen: ort("lampen"), kante: ort("kante"), klar: ort("klar"), bild: ort("bild"), kacheln: ort("kacheln"), rahmen: ort("rahmen") };
    const an = ["ort", "bildort", "hell"].map((n) => g.getAttribLocation(p, n)), fein = g.getExtension("EXT_texture_filter_anisotropic");
    const reihe = g.createBuffer();
    // Wie hell es nachts je Block ist: ein Bildpunkt je Block mit einem Block Rand, dazwischen weich.
    const lampenbild = (daten, kante) => {
      const t = g.createTexture();
      g.activeTexture(g.TEXTURE2);
      g.bindTexture(g.TEXTURE_2D, t);
      g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, kante, kante, 0, g.RED, g.UNSIGNED_BYTE, daten);
      g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
      for (const f of [g.TEXTURE_MAG_FILTER, g.TEXTURE_MIN_FILTER]) g.texParameteri(g.TEXTURE_2D, f, g.LINEAR);
      for (const f of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, f, g.CLAMP_TO_EDGE);
      return t;
    };
    const finster = lampenbild(new Uint8Array(1), 1);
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
      // kacheln: { daten, k, zahl } mit den Blockbildern uebereinander; tief, durch: so viele Vierecke am Ende sind
      // durchscheinend, unter Wasser, darueber und zuletzt Glas.
      stueck({ bild, ecken, zahl, tief, durch, glas = 0, kacheln, kante, licht }) {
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
        [[3, 0], [3, 3], [3, 6]].forEach(([n, ab], i) => { g.enableVertexAttribArray(an[i]); g.vertexAttribPointer(an[i], n, g.FLOAT, false, zahlen * 4, ab * 4); });
        reihenfolge(zahl);
        g.bindVertexArray(null);
        return { flach, stapel, puffer, feld, lampen: licht ? lampenbild(licht, kante + 2) : null, teile: [[zahl - tief - durch - glas, 0], [tief, zahl - tief - durch - glas], [durch, zahl - durch - glas], [glas, zahl - glas]], kante };
      },
      weg(s) { g.deleteTexture(s.flach); if (s.stapel) g.deleteTexture(s.stapel); if (s.lampen) g.deleteTexture(s.lampen); g.deleteBuffer(s.puffer); g.deleteVertexArray(s.feld); },
      // stuecke: [Stueck, x, z, drin] mit der Lage der Nordwestecke zur Bildmitte in Bloecken; punkte: Bildschirmpunkte je Block; lage: { ebene, kipp };
      // rahmen: die Karte als [links, oben, rechts, unten] zur Bildmitte in Bloecken. Stuecke, die in sie ragen (drin), enden dort.
      malen(stuecke, punkte, breite, hoehe, lage, dunkel, rahmen) {
        const jeX = (punkte * leinwand.width) / breite, jeZ = (punkte * leinwand.height) / hoehe, mx = leinwand.width / 2, mz = leinwand.height / 2;
        const karte = [mx + rahmen[0] * jeX, mz - rahmen[3] * jeZ, mx + rahmen[2] * jeX, mz - rahmen[1] * jeZ], offen = [-1e9, -1e9, 1e9, 1e9];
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
        g.uniform1i(wo.lampen, 2);
        g.uniform1f(wo.kippung, lage.kipp);
        g.uniform1f(wo.ebene, lage.ebene);
        g.uniform1f(wo.hoehenton, lage.ton);
        g.uniform1f(wo.dunkel, dunkel);
        g.uniform1f(wo.pflanzen, 1 - weich((punkte - PFLANZEN_BIS) / (PFLANZEN_WEG - PFLANZEN_BIS)));
        // Erst alles Feste, dann das Durchscheinende unter Wasser, dann Wasser darueber, zuletzt Glas: jedes Mal alle Stuecke, denn Tiefes
        // rueckt zur Bildmitte und liegt dann auch unter dem Wasser des Nachbarn, hohes Glas dagegen ueber seinen Pflanzen.
        for (const was of [0, 1, 2, 3]) {
          const klar = was > 0;
          g.uniform1i(wo.klar, klar);
          if (klar) { g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.depthMask(false); } else g.disable(g.BLEND);
          for (const [s, x, z, drin] of stuecke) {
            const [zahl, vorher] = s.teile[was];
            if (!zahl) continue;
            g.bindVertexArray(s.feld);
            g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, reihe);
            g.activeTexture(g.TEXTURE2);
            g.bindTexture(g.TEXTURE_2D, s.lampen || finster);
            g.activeTexture(g.TEXTURE1);
            g.bindTexture(g.TEXTURE_2D_ARRAY, s.stapel);
            g.activeTexture(g.TEXTURE0);
            g.bindTexture(g.TEXTURE_2D, s.flach);
            g.uniform2f(wo.ecke, x, z);
            g.uniform4fv(wo.rahmen, drin ? karte : offen);
            g.uniform1f(wo.kante, s.kante);
            g.drawElements(g.TRIANGLES, zahl * 6, g.UNSIGNED_INT, vorher * 24);
          }
        }
        g.depthMask(true);
        g.bindVertexArray(null);
      }
    };
  }

  // Marker, Linien und die Maus richten sich nach derselben Kamera: Was auf einer Klippe steht, bleibt auch im Bild auf ihr. Leaflet fragt fuer
  // alles latLngToLayerPoint; map._s26raum ist die raeumliche Ebene, solange sie zu sehen ist.
  function kameraAnschliessen(map) {
    if (map._s26kamera) return;
    map._s26kamera = true;
    const gerade = L.Map.prototype.latLngToLayerPoint, zurueck = L.Map.prototype.layerPointToLatLng, melden = map._fireDOMEvent;
    map.latLngToLayerPoint = function (latlng) {
      const p = gerade.call(this, latlng);
      return this._s26raum && !this._s26gerade && !this._animatingZoom ? this._s26raum.versetzt(p, L.latLng(latlng)) : p;
    };
    map._getCenterOffset = function (latlng) { return gerade.call(this, latlng).subtract(this._getCenterLayerPoint()); };
    // Ein Klick meint den Block, der dort zu sehen ist: Leaflet rechnet e.latlng als Erstes aus.
    let maus = false;
    map.layerPointToLatLng = function (punkt) {
      const wo = zurueck.call(this, punkt);
      if (!maus) return wo;
      maus = false;
      return this._s26raum ? this._s26raum.treffer(wo) : wo;
    };
    map._fireDOMEvent = function (e, ...rest) {
      maus = !!this._s26raum && /^(click|dblclick|contextmenu|mouse)/.test(e.type);
      try { return melden.call(this, e, ...rest); } finally { maus = false; }
    };
  }
  const ziehbar = (l) => !!l.dragging?.enabled();   // Leaflet rechnet beim Ziehen gerade zurueck: Solche Marker bleiben gerade

  // Die Ebene haelt sich an Leaflets Kachelverwaltung: Eine Kachel ist ein Stueck, ihr Element bleibt leer und unsichtbar.
  // grund: die flache Blockkarte darunter. h: was blockkacheln.js dafuer hergibt.
  function ebene(grund, h) {
    const { stand, einheit, meta } = grund, ab = h.ab, n = 256 / (2 ** ab * einheit);
    const ox = Math.round(meta.x0 / einheit), oz = Math.round((meta.height + meta.z0) / einheit);   // hier beginnt ein Stueck
    // Die Karte in Bloecken [links, oben, rechts, unten]: Aufgezeichnet wird in ganzen Chunks, die Daten reichen also bis zu deren Kante.
    const [kl, ko] = [meta.x0, meta.z0].map((v) => Math.floor(v / einheit / 16) * 16), [kr, ku] = [meta.x0 + meta.width, meta.z0 + meta.height].map((v) => Math.ceil(v / einheit / 16) * 16);
    const punkt = (x, z) => [meta.height + meta.z0 - z * einheit, x * einheit - meta.x0];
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
      // Leaflets redraw() legt Stuecke auch dann an, wenn weit herausgezoomt gar keine zu sehen sind, und zwar fuer die ganze Karte:
      // Tausende Netze auf einmal. Darum entscheidet auch hier _setView.
      redraw() {
        if (!this._map) return this;
        this._removeAllTiles();
        this._tileZoom = undefined;
        this._setView(this._map.getCenter(), this._map.getZoom());
        return this;
      },
      // Tieferes als die Ebene rueckt vom Rand herein: Ringsum gehoert so viel mehr dazu.
      _getTiledPixelBounds(mitte) {
        const b = L.GridLayer.prototype._getTiledPixelBounds.call(this, mitte), rand = b.getSize().multiplyBy((this._weite - 1) / 2);
        return L.bounds(b.min.subtract(rand), b.max.add(rand));
      },
      onAdd(map) {
        Object.assign(this, { _felder: new Map(), _lage: null, _wuchs: 0, _weite: 1, _dunkel: h.nacht() });
        kameraAnschliessen(map);
        this._leinwand = document.createElement("canvas");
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
        cancelAnimationFrame(this._fahrt);
        this._bald = 0;
        this._tauschen();
        this._gerade(map);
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
        // Wahr: Das Bild wird noch gebraucht und hier geschlossen (sammeln).
        feld.raum = (da, dim) => {
          const s = this._sammel;
          if (!s || !s.warten.has(feld)) return void this._einsetzen(feld, da);
          if (dim !== feld.malauftrag.dim) return;   // noch die Hoehe davor
          s.da.get(feld)?.bild?.close();
          s.da.set(feld, da);
          return true;
        };
        feld.raumEnde = (dim) => {
          const s = this._sammel;
          if (s && dim === feld.malauftrag.dim && s.warten.delete(feld) && !s.warten.size) this._tauschen();
        };
        h.auftragen(feld, false);
        return feld;
      },
      _einsetzen(feld, da) {
        const { bx0, bz0 } = feld.malauftrag;
        this._stueckWeg(feld);
        feld.hoechste = da.hoechste;
        if (da.oben) this._hoehenMerken(feld, da); else this._felder.delete(`${bx0}_${bz0}`);
        if (da.zahl && this._zeichner) feld.stueck = this._zeichner.stueck({ ...da, kante: n });
        this._baldMalen();
      },
      // Beim Aufschneiden wechseln alle Stuecke auf einmal: Stuecke verschiedener Hoehen nebeneinander hatten Fugen und ein schiefes Bild.
      // fertig: sobald getauscht ist. Falsch, wenn nichts dasteht, das warten koennte.
      sammeln(fertig) {
        const warten = new Set();
        for (const name in this._tiles) if (this._tiles[name].current && this._tiles[name].el.gezeigt) warten.add(this._tiles[name].el);
        if (!warten.size || !this._map || this._map.getZoom() < this.options.minZoom) return false;
        this._sammel = { warten, da: new Map(), fertig, uhr: setTimeout(() => this._tauschen(), 4000) };
        return true;
      },
      _tauschen() {
        const s = this._sammel;
        if (!s) return;
        this._sammel = null;
        clearTimeout(s.uhr);
        for (const [feld, da] of s.da) {
          this._einsetzen(feld, da);
          da.bild?.close();
        }
        s.fertig();
      },
      _stueckWeg(feld) {
        if (feld.stueck && this._zeichner) this._zeichner.weg(feld.stueck);
        feld.stueck = null;
      },
      _feldWeg(feld) {
        const { bx0, bz0 } = feld.malauftrag, name = `${bx0}_${bz0}`;
        if (this._felder.get(name)?.feld === feld) this._felder.delete(name);
        this._stueckWeg(feld);
        const s = this._sammel;
        if (!s) return;
        s.da.get(feld)?.bild?.close();
        s.da.delete(feld);
        if (s.warten.delete(feld) && !s.warten.size) this._tauschen();
      },
      // Die Hoehen eines Stuecks: oben je Block, gelaende alle vier Bloecke (mit beiden Raendern), dazu je 4 x 4 Bloecke das Hoechste und Tiefste.
      _hoehenMerken(feld, { oben, gelaende }) {
        const m = n / 4, gipfel = new Float32Array(m * m).fill(-Infinity), tal = new Float32Array(m * m).fill(Infinity), { bx0, bz0 } = feld.malauftrag;
        for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
          const v = oben[z * n + x], i = (z >> 2) * m + (x >> 2);
          if (v > gipfel[i]) gipfel[i] = v;
          if (v < tal[i]) tal[i] = v;
        }
        this._felder.set(`${bx0}_${bz0}`, { feld, bx0, bz0, oben, gelaende, gipfel, tal });
      },
      _feldBei(x, z) {
        const ecke = (v, o) => Math.floor((v - o) / n) * n + o;
        return this._felder.get(`${ecke(x, ox)}_${ecke(z, oz)}`);
      },
      // Hoehe, die man an diesem Block von oben sieht; NaN: unbekannt.
      _hoeheBei(x, z) {
        const f = this._feldBei(x, z);
        return f ? f.oben[(z - f.bz0) * n + x - f.bx0] : NaN;
      },
      // Wo die Kamera steht, wenn die Bildmitte ueber dem Block mx, mz liegt. Alles haengt nur an der Stelle und verlaeuft weich mit ihr:
      // die Ebene ist das Gelaende um die Mitte, die Kamera richtet sich nach dem Hoechsten und Tiefsten im Bild. null: noch nichts bekannt.
      _ziel(mx, mz, punkte, breite, hoehe) {
        // Immer dieselben Stellen um die Mitte, gleich wie weit hinein gezoomt: Sonst verschoeben sich die Hoehen mit dem Zoom.
        const halbX = breite / 2 / punkte, halbZ = hoehe / 2 / punkte, schritt = 4;
        let summe = 0, gewichte = 0;
        for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
          const x = mx + i * schritt, z = mz + j * schritt, f = this._feldBei(x, z);
          if (!f) continue;
          const u = (x - f.bx0) / 4, v = (z - f.bz0) / 4, x0 = Math.floor(u), z0 = Math.floor(v), a = u - x0, b = v - z0, q = z0 * (n / 4 + 1) + x0, g = f.gelaende;
          const hier = (g[q] * (1 - a) + g[q + 1] * a) * (1 - b) + (g[q + n / 4 + 1] * (1 - a) + g[q + n / 4 + 2] * a) * b, gewicht = Math.exp(-(i * i + j * j) / 4.5);
          if (hier === hier) { summe += hier * gewicht; gewichte += gewicht; }
        }
        if (!gewichte) return null;
        const grundebene = summe / gewichte, fenster = (d, halb) => 1 - weich((Math.abs(d) / halb - 0.8) / 0.35);
        let auf = 0, ab = 0, alle = 0, tiefste = grundebene;
        for (const f of this._felder.values()) {
          if (Math.abs(f.bx0 + n / 2 - mx) > 1.15 * halbX + n / 2 || Math.abs(f.bz0 + n / 2 - mz) > 1.15 * halbZ + n / 2) continue;
          for (let q = 0, z = 2; z < n; z += 4) {
            const wz = fenster(f.bz0 + z - mz, halbZ);
            for (let x = 2; x < n; x += 4, q++) {
              const w = wz && wz * fenster(f.bx0 + x - mx, halbX);
              if (!w || f.gipfel[q] === -Infinity) continue;
              alle += w;
              auf += w * Math.max(0, f.gipfel[q] - grundebene) ** 6;
              ab += w * Math.max(0, grundebene - f.tal[q]) ** 6;
              if (f.tal[q] < tiefste) tiefste = f.tal[q];
            }
          }
        }
        const mittel = (v) => (alle ? Math.pow(v / alle, 1 / 6) : 0);
        return { ebene: grundebene, kipp: kippung(punkte, Math.hypot(halbX, halbZ), 2 * halbZ, mittel(auf), mittel(ab)), tiefste };
      },
      // Neu geladene Stuecke und Spruenge des Gelaendes zieht die Kamera weich nach; an einer neuen Stelle steht sie gleich richtig.
      _lageNachfuehren(mx, mz, punkte, breite, hoehe) {
        const ziel = this._ziel(mx, mz, punkte, breite, hoehe), alt = this._lage, jetzt = performance.now(), nacht = h.nacht();
        // Beim Zoomen steht die Kamera sofort richtig; nachgezogen wird nur beim Schieben und wenn Neues geladen ist.
        const t = alt && alt.punkte !== punkte ? 1 : 1 - Math.exp(-Math.min(100, jetzt - (alt?.zeit || 0)) / 110);
        this._dunkel = Math.abs(nacht - this._dunkel) < 0.01 ? nacht : this._dunkel + (nacht - this._dunkel) * t * 0.6;
        const springt = !alt?.bekannt || Math.hypot(mx - alt.mx, mz - alt.mz) > hoehe / punkte;
        // Die Kippung haengt am Zoom: Nachgezogen wird nur, was die Kamera wegen der Hoehen im Bild davon abweicht.
        const frei = kippung(punkte, Math.hypot(breite, hoehe) / 2 / punkte, hoehe / punkte), anteil = ziel && frei > 0 ? ziel.kipp / frei : 1;
        let neu, ruhig = true;
        if (!ziel) neu = { ebene: alt?.ebene ?? 63, anteil: alt?.anteil ?? 1, tiefste: alt?.tiefste ?? 63, bekannt: !springt };
        else {
          neu = { ebene: ziel.ebene, anteil, tiefste: ziel.tiefste, bekannt: true };
          if (!springt) {
            const e = alt.ebene + (ziel.ebene - alt.ebene) * t, a = alt.anteil + (anteil - alt.anteil) * t;
            ruhig = Math.abs(ziel.ebene - e) < 0.02 && Math.abs(anteil - a) < 0.002;
            if (!ruhig) Object.assign(neu, { ebene: e, anteil: a });
          }
        }
        // Frisch erschienen oder an einer noch unbekannten Stelle richtet sich die Karte weich auf, statt umzuspringen.
        if (!neu.bekannt) this._wuchs = 0;
        else if (this._wuchs < 1) this._wuchs = Math.min(1, this._wuchs + Math.min(50, jetzt - (alt?.zeit || jetzt)) / 300);
        neu.kipp = frei * neu.anteil * weich(this._wuchs);
        // Die Hoehenstufen kommen mit dem ersten Raeumlichen; aufgeschnitten und im Nether bleiben sie weg.
        const ton = einheit === 1 && !h.aufgeschnitten(this.dim) ? weich(punkte - FLACH_BIS) : 0;
        this._lage = { ...neu, mx, mz, punkte, ton, zeit: jetzt };
        if (!ruhig || this._dunkel !== nacht || (neu.bekannt && this._wuchs < 1)) this._baldMalen();
        const weite = Math.min(2.2, abstand(Math.min(0, this._lage.tiefste - this._lage.ebene), this._lage.kipp));
        if (Math.abs(weite - this._weite) * Math.max(breite, hoehe) / 2 / punkte > 6) {
          this._weite = weite;
          clearTimeout(this._mehr);
          this._mehr = setTimeout(() => { if (this._map && !this._map._animatingZoom) this._update(); }, 60);
        }
      },
      nachtWechsel() { this._baldMalen(); },
      // Wohin der Kartenpunkt p (gerade gerechnet) im Bild wirklich rueckt.
      versetzt(p, latlng) {
        if (!this._lage?.kipp || latlng.s26eben) return p;
        const oben = this._hoeheBei(Math.floor((latlng.lng + meta.x0) / einheit), Math.floor((meta.height + meta.z0 - latlng.lat) / einheit));
        if (oben !== oben) return p;
        const mitte = this._map._getCenterLayerPoint();
        return mitte.add(p.subtract(mitte).divideBy(abstand(oben - this._lage.ebene, this._lage.kipp)))._round();
      },
      // Marker, Fenster daran und Linien gehen mit der Kamera mit.
      _mitnehmen(map) {
        const rand = map.getBounds().pad(0.6);
        for (const id in map._layers) {
          const l = map._layers[id];
          if (l instanceof L.Marker) { if (l._icon && !ziehbar(l) && rand.contains(l._latlng)) l.update(); }
          else if (l instanceof L.Path) { if (l._path && (l._latlng ? rand.contains(l._latlng) : !l.getBounds().isValid() || rand.intersects(l.getBounds()))) l._reset(); }
          else if (l._latlng && l._container && l._updatePosition) l._updatePosition();
        }
      },
      // Zu weit weg oder ausgeschaltet: alles wieder gerade.
      _gerade(map) {
        if (map._s26raum !== this) return;
        map._s26raum = null;
        this._mitnehmen(map);
      },
      _feinheitPruefen() {
        if (this._tileZoom === undefined) return;
        const k = feinheit(this._map.getZoom());
        for (const name in this._tiles) {
          const { el, current } = this._tiles[name];
          if (current && el.malauftrag.k !== k) { el.malauftrag.k = k; h.neuZeichnen(el); }
        }
      },
      // Waehrend Leaflet animiert zoomt (Doppelklick, Tasten), zeichnet die Ebene jedes Bild selbst, im gleichen Verlauf wie die Kacheln
      // darunter. Nur das Bild zu vergroessern, liesse die Neigung am Ende auf einen Schlag umspringen.
      _mitzoomen(e) {
        const map = this._map;
        cancelAnimationFrame(this._fahrt);
        if (!this._zeichner || this._leinwand.style.display === "none") return;
        const { x: breite, y: hoehe } = map.getSize(), ecke = map.containerPointToLatLng([0, 0]);
        const weg = map._latLngToNewLayerPoint(ecke, e.zoom, e.center).subtract(map.containerPointToLayerPoint([0, 0]));
        const mal = map.getZoomScale(e.zoom, map.getZoom()), punkte = 2 ** map.getZoom() * einheit;
        const mitte = map.containerPointToLatLng([breite / 2, hoehe / 2]);
        const mx = (mitte.lng + meta.x0) / einheit, mz = (meta.height + meta.z0 - mitte.lat) / einheit, seit = performance.now();
        // Leaflets Verlauf: cubic-bezier(0, 0, 0.25, 1) ueber 250 ms.
        const verlauf = (x) => {
          let a = 0, b = 1;
          for (let i = 0; i < 20; i++) { const u = (a + b) / 2; if (u * u * (0.75 + 0.25 * u) < x) a = u; else b = u; }
          return a * a * (3 - 2 * a);
        };
        const bild = () => {
          if (!this._map || !this._zeichner || !map._animatingZoom) return;
          const s = verlauf(Math.min(1, (performance.now() - seit) / 250)), m = 1 + (mal - 1) * s;
          const x = (breite / 2 - weg.x * s) / m, y = (hoehe / 2 - weg.y * s) / m;
          this._zeichnen(mx + (x - breite / 2) / punkte, mz + (y - hoehe / 2) / punkte, punkte * m, breite, hoehe);
          this._fahrt = requestAnimationFrame(bild);
        };
        this._fahrt = requestAnimationFrame(bild);
      },
      // Die Stelle der Karte, die am Punkt latlng zu sehen ist: Was naeher an der Bildmitte liegt und hoch genug ist, verdeckt ihn.
      treffer(latlng) {
        const map = this._map, lage = this._lage;
        if (!map || !this._zeichner || !lage?.kipp || map.getZoom() < this.options.minZoom) return latlng;
        const { x: breite, y: hoehe } = map.getSize(), mitte = L.Map.prototype.layerPointToLatLng.call(map, map.containerPointToLayerPoint([breite / 2, hoehe / 2]));
        const mx = (mitte.lng + meta.x0) / einheit, mz = (meta.height + meta.z0 - mitte.lat) / einheit;
        const fernX = (latlng.lng - mitte.lng) / einheit, fernZ = (mitte.lat - latlng.lat) / einheit;
        const stelle = (x, z) => L.latLng(mitte.lat - (z - mz) * einheit, mitte.lng + (x - mx) * einheit), innen = (v) => Math.max(0.001, Math.min(0.999, v));
        const ende = abstand(Math.min(0, lage.tiefste - lage.ebene), lage.kipp) + 0.05, sx = fernX < 0 ? -1 : 1, sz = fernZ < 0 ? -1 : 1;
        // Der Sehstrahl geht Spalte fuer Spalte (wie Camera3d.pointed): In festen Schritten fiele er am fernen Rand einer hohen Oberseite daneben.
        let t = NAECHSTES, bx = Math.floor(mx + fernX * t), bz = Math.floor(mz + fernZ * t);
        while (t < ende) {
          const naechstX = fernX === 0 ? Infinity : (bx + (sx > 0 ? 1 : 0) - mx) / fernX, naechstZ = fernZ === 0 ? Infinity : (bz + (sz > 0 ? 1 : 0) - mz) / fernZ;
          const raus = Math.min(naechstX, naechstZ), oben = abstand(this._hoeheBei(bx, bz) - lage.ebene, lage.kipp);   // unbekannt: NaN, weiter
          if (oben <= raus) {
            // Auf einer Oberseite die genaue Stelle, an einer Wand der Block, zu dem sie gehoert.
            return oben >= t ? stelle(mx + fernX * oben, mz + fernZ * oben) : stelle(bx + innen(mx + fernX * t - bx), bz + innen(mz + fernZ * t - bz));
          }
          t = raus;
          if (naechstX <= naechstZ) bx += sx;
          else bz += sz;
        }
        return latlng;
      },
      _baldMalen() { if (!this._bald) this._bald = requestAnimationFrame(() => { this._bald = 0; this._malen(); }); },
      _malen() {
        const map = this._map, c = this._leinwand;
        if (!map || !this._zeichner || map._animatingZoom) return;
        const punkte = 2 ** map.getZoom() * einheit, zeigen = map.getZoom() >= this.options.minZoom;
        c.style.display = zeigen ? "" : "none";
        if (!zeigen) { this._lage = null; this._wuchs = 0; this._gerade(map); return; }
        map._s26raum = this;
        const { x: breite, y: hoehe } = map.getSize(), d = dichte(), pw = Math.round(breite * d), ph = Math.round(hoehe * d);
        if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; c.style.width = breite + "px"; c.style.height = hoehe + "px"; }
        L.DomUtil.setTransform(c, map.containerPointToLayerPoint([0, 0]), 1);
        const mitte = map.containerPointToLatLng([breite / 2, hoehe / 2]);
        this._zeichnen((mitte.lng + meta.x0) / einheit, (meta.height + meta.z0 - mitte.lat) / einheit, punkte, breite, hoehe);
        this._mitnehmen(map);
      },
      // mx, mz: der Block in der Bildmitte.
      _zeichnen(mx, mz, punkte, breite, hoehe) {
        const stuecke = [];
        for (const name in this._tiles) {
          const feld = this._tiles[name].el;
          if (!feld.stueck) continue;
          const { bx0, bz0 } = feld.malauftrag;
          stuecke.push([feld.stueck, bx0 - mx, bz0 - mz, bx0 < kr && bx0 + n > kl && bz0 < ku && bz0 + n > ko]);
        }
        this._lageNachfuehren(mx, mz, punkte, breite, hoehe);
        this._zeichner.malen(stuecke, punkte, breite, hoehe, this._lage, this._dunkel, [kl - mx, ko - mz, kr - mx, ku - mz]);
      }
    });
    // Ueber der Nacht der flachen Karte (blockkacheln.js): Diese Ansicht dunkelt selbst.
    if (!grund._map.getPane("raum")) Object.assign(grund._map.createPane("raum").style, { zIndex: 260, pointerEvents: "none" });
    const e = new Ebene({ pane: "raum", tileSize: 256, minZoom: ab - 0.25, maxZoom: grund.options.maxZoom, minNativeZoom: ab, maxNativeZoom: ab, noWrap: true, keepBuffer: 1,
      bounds: L.latLngBounds(punkt(kl, ku), punkt(kr, ko)).extend(grund.options.bounds), updateWhenZooming: false, updateInterval: 100, zIndex: 101, className: "raum-kacheln" });
    Object.assign(e, { raum: true, dim: grund.dim, stand, einheit, meta });
    e.on("tileunload", (weg) => { e._feldWeg(weg.tile); h.kachelWeg(weg); });
    return e;
  }

  window.S26Raum = { moeglich, ebene, kippung, abstand };
})();
