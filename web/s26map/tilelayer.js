// Kachel-Ebenen fuer die Karten (Daten kommen aus <ordner>/meta.js, erzeugt von neue_karte.py / make_tiles.py).
// Zoom 0 = volle Aufloesung; Zoom -1, -2, ... = kleinere Stufen; ab Zoom 1 wird die volle Stufe vergroessert.
// shift verschiebt die Zoomstufen, pixelated erzwingt harte Pixel (Nether).
(function () {
  // Kacheln immer relativ zu dieser Datei laden, damit auch Seiten in anderen Ordnern (z.B. admin/) funktionieren
  const BASE = document.currentScript ? document.currentScript.src.replace(/[^/]*$/, "") : "";
  // Am eigenen PC (karte_testen.bat, admin.bat) gibt es den R2-Speicher nicht: dann von der echten Seite holen
  const R2 = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "" : "";
  // Alte Staende kommen auf der Insel-Seite aus dem oeffentlichen Speicher (kacheldaten.js, AUSSEN).
  const AUSSEN = "";
  const EMPTY = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

  const S26TileLayer = L.TileLayer.extend({
    createTile(coords, done) {
      const tile = L.TileLayer.prototype.createTile.call(this, coords, done);
      tile.decoding = "async"; // Kacheln abseits des Hauptthreads dekodieren
      return tile;
    },
    // Leaflet setzt die Kachelgroesse erst hier (nach createTile). Kacheln ueberlappen ca. 2 Bildschirmpixel mit ihren Nachbarn,
    // damit bei gebrochenen Zoomstufen keine Nahtlinien entstehen.
    _initTile(tile) {
      L.TileLayer.prototype._initTile.call(this, tile);
      const scale = this._map ? this._map.getZoomScale(this._map.getZoom(), this._tileZoom) : 1;
      const size = this.options.tileSize + Math.min(32, Math.ceil(2 / Math.max(scale, 0.05)));
      tile.style.width = size + "px";
      tile.style.height = size + "px";
    },
    createTile(coords, done) {
      const bild = L.TileLayer.prototype.createTile.call(this, coords, done);
      // Fehlt ein alter Stand im oeffentlichen Speicher noch, liefert ihn die Webseite.
      if (AUSSEN) L.DomEvent.on(bild, "error", () => { if (bild.src.startsWith(AUSSEN)) bild.src = bild.src.replace(AUSSEN, "/kacheln"); });
      return bild;
    },
    getTileUrl(coords) {
      const meta = this.options.meta;
      const level = -coords.z - this.options.shift;
      const info = meta.levels[level];
      const row = info ? info.rows + coords.y : -1; // Leaflet-y ist negativ, Kachel unten = -1
      if (!info || coords.x < 0 || coords.x >= info.cols || row < 0 || row >= info.rows) return EMPTY;
      // Alte Staende (archiv/...) liegen nicht im Repo, sondern im R2-Speicher (archiv_hochladen.py)
      const ordner = this.options.dir.startsWith("archiv/") ? (AUSSEN ? `${AUSSEN}/${this.options.dir}` : `${R2}/kacheln/${this.options.dir}`) : `${BASE}${this.options.dir}`;
      return `${ordner}/${level}/${coords.x}_${row}.webp?v=${meta.version}`;
    }
  });

  function create(meta, dir, shift, pixelated) {
    const layer = new S26TileLayer("", {
      meta, dir, shift,
      tileSize: meta.tile,
      minNativeZoom: -(meta.levels.length - 1) - shift,
      maxNativeZoom: -shift,
      minZoom: -(meta.levels.length + 2) - shift,
      maxZoom: 4,
      noWrap: true,
      keepBuffer: 2,
      updateWhenZooming: false, // beim Mausrad-Zoom nicht fuer jede Zwischenstufe Kacheln laden
      updateInterval: 150,
      errorTileUrl: EMPTY
    });
    if (pixelated) layer.on("tileload", (e) => { e.tile.style.imageRendering = "pixelated"; }); // Nether: harte Pixel
    return layer;
  }
  // Feine Ausschnitte der Karten-Mod ueber der Grundkarte (Liste aus detail/index.js). Ihre Kacheln laden erst beim
  // Hineinzoomen und nur dort, wo man hinsieht.
  function details(key, meta) {
    const list = ((window.S26_DETAIL || {})[key] || []).filter((e) => e.anchor.x0 === meta.x0 && e.anchor.z0 === meta.z0 && e.anchor.height === meta.height);
    return L.layerGroup(list.sort((a, b) => (a.date < b.date ? -1 : 1)).map((e, i) => {
      const layer = L.tileLayer(`${BASE}${e.dir}/{z}/{x}_{y}.webp`, {
        tileSize: 512, bounds: e.bounds, minZoom: e.min - 0.5, maxZoom: 4, minNativeZoom: e.min, maxNativeZoom: e.max,
        noWrap: true, keepBuffer: 2, updateWhenZooming: false, errorTileUrl: EMPTY, zIndex: 2 + i
      });
      layer.on("tileload", (ev) => { ev.target._map && (ev.tile.style.imageRendering = "pixelated"); });
      return layer;
    }));
  }
  window.S26Tiles = { create, details };
})();
