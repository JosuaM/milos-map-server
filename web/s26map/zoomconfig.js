// Gemeinsame Zoom-Einstellungen fuer die Besucher-Karte (map.html), den Dorfplan (dorf.html) und die Verwaltung (admin.html).
// Alles, was das Zoomen betrifft, steht nur hier: stufenloser Zoom (zoomSnap 0), eigene Mausrad-/Touchpad-Behandlung (Pinch = Strg+Rad), maxZoom 4.
(function () {
  const options = { zoomSnap: 0, maxZoom: 4, scrollWheelZoom: false, fadeAnimation: false };   // scrollWheelZoom aus: install() uebernimmt das Rad
  // Leaflet laedt neue Kacheln standardmaessig von der Bildschirmmitte nach aussen.
  // Beim Rad-Zoom nehmen wir fuer dieselbe Sortierung den Punkt unter dem Mauszeiger.
  function kachelPrioritaetEinrichten() {
    const ebene = L.GridLayer.prototype;
    if (ebene._s26Prioritaet) return;
    const standard = ebene._addTilesFromCenterOut;
    if (!standard) return;
    ebene._addTilesFromCenterOut = function (bounds) {
      const map = this._map;
      const punkt = map && map._s26TilePriorityPoint;
      if (!punkt || Date.now() > map._s26TilePriorityUntil || this._tileZoom === undefined) return standard.call(this, bounds);
      const mitte = map.project(map.containerPointToLatLng(punkt), this._tileZoom);
      const fokussiert = Object.create(bounds);
      fokussiert.getCenter = () => mitte;
      return standard.call(this, fokussiert);
    };
    ebene._s26Prioritaet = true;
  }
  function install(map) {
      kachelPrioritaetEinrichten();
      // Zoom per Mausrad und Touchpad: stufenlos und proportional zur Scroll-Staerke (Leaflets Standard reagiert auf die kleinen
      // Werte eines Touchpads kaum). Pinch auf dem Touchpad kommt als Strg+Rad und zoomt staerker.
      // Wie Leaflets Fingerzoom: waehrend der Geste werden die vorhandenen Kacheln nur skaliert, erst danach werden die scharfen
      // nachgeladen. (setZoom ohne Animation wuerde bei jedem Rad-Schritt alle Kacheln wegwerfen und neu laden.)
      {
        let acc = 0, pos = null, anker = null, frame = 0, zuletzt = 0, endTimer = 0, zooming = false;
        const step = (jetzt) => {
          if (map._animatingZoom) { frame = requestAnimationFrame(step); return; } // Zoom-Knopf laeuft noch
          frame = 0;
          // Ein Mausrad liefert grosse Schritte: Jedes Bild nimmt nur einen Teil davon, so gleitet die Karte hin statt zu springen
          // (nah herangezoomt ruettelte es sonst, weil sich mit jeder Raste auch die 3D-Ansicht schlagartig neigte).
          const rest = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + acc)) - map.getZoom();
          const dt = zuletzt ? Math.min(50, jetzt - zuletzt) : 16;
          const teil = ruhig() || Math.abs(rest) < 0.005 ? rest : rest * (1 - Math.exp(-dt / 50));
          acc = rest - teil;
          zuletzt = acc ? jetzt : 0;
          if (!teil) return;
          const z = map.getZoom() + teil;
          // Der Punkt unter dem Mauszeiger bleibt stehen
          const half = map.getSize().divideBy(2);
          const center = map.unproject(map.project(anker, z).subtract(pos.subtract(half)), z);
          if (!zooming) { zooming = true; map._stop(); map._moveStart(true, false); }
          map._move(center, z, { pinch: true, round: false });
          clearTimeout(endTimer);
          // Nach einer kurzen Pause die scharfen Kacheln anfordern; bei langen Pausen
          // bleiben die alten Kacheln sonst unnoetig lange vergroessert stehen.
          endTimer = setTimeout(finish, 120);
          if (acc) frame = requestAnimationFrame(step);
        };
        const finish = () => {
          zooming = false;
          map._move(map.getCenter(), map.getZoom());
          // _move meldet "zoom" nur, wenn sich die Zahl aendert. Ohne dieses Ereignis bleibt die Kachel-Ebene auf der groben Stufe haengen.
          map.fire('zoom');
          map._moveEnd(true);
        };
        map.getContainer().addEventListener('wheel', (e) => {
          e.preventDefault();
          let d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
          d = Math.max(-300, Math.min(300, d));
          acc += -d * (e.ctrlKey ? 0.012 : 0.004);
          pos = map.mouseEventToContainerPoint(e);
          anker = map.containerPointToLatLng(pos);
          map._s26TilePriorityPoint = pos;
          map._s26TilePriorityUntil = Date.now() + 1800;
          if (!frame) frame = requestAnimationFrame(step);
        }, { passive: false });
        // Safari am Mac meldet die Zwei-Finger-Geste nicht als Strg+Rad, sondern als eigene Ereignisse, und zoomte sonst die ganze Seite.
        // Auf Beruehrbildschirmen (iPhone, iPad) zoomt Leaflet selbst.
        if (!navigator.maxTouchPoints) {
          let weite = 1;
          map.getContainer().addEventListener('gesturestart', (e) => { e.preventDefault(); weite = 1; });
          map.getContainer().addEventListener('gesturechange', (e) => {
            e.preventDefault();
            acc += Math.log2(e.scale / weite);
            weite = e.scale;
            pos = map.mouseEventToContainerPoint(e);
            anker = map.containerPointToLatLng(pos);
            if (!frame) frame = requestAnimationFrame(step);
          });
        }
        // Wer zugreift, will nicht, dass die Karte unter der Hand weitergleitet
        map.getContainer().addEventListener('pointerdown', () => { acc = 0; zuletzt = 0; }, true);
      }

  }
  // Kamerafahrt beim Wechsel zwischen Karte und Plaenen (statt hinzuspringen). Wer weniger Bewegung eingestellt hat, springt.
  const ruhig = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function fly(map, center, zoom) {
    if (ruhig()) map.setView(center, zoom, { animate: false });
    else map.flyTo(center, zoom, { duration: 1.3, easeLinearity: 0.25 });
  }
  // Ueber den Seitenwechsel hinweg: wo die Kamera zuletzt war (Minecraft-Koordinaten), damit die naechste Seite dort beginnt
  const MERKER = "S26_FLUG";
  function merke(ziel, x, z, zoom) { try { sessionStorage.setItem(MERKER, JSON.stringify({ ziel, x, z, zoom, zeit: Date.now() })); } catch {} }
  function abholen(ziel) {
    try {
      const m = JSON.parse(sessionStorage.getItem(MERKER));
      if (!m || m.ziel !== ziel) return null;
      sessionStorage.removeItem(MERKER);
      return Date.now() - m.zeit < 20000 ? m : null;
    } catch { return null; }
  }
  // Weicher Seitenwechsel: Das Kartenbild wird mitgenommen und liegt ueber der neuen Seite, bis deren Kacheln da sind
  // (sonst ist es dazwischen kurz schwarz). Das passiert schon beim Laden dieser Datei.
  const BILD = "S26_BILD";
  let vorhang = null;
  try {
    const b = JSON.parse(sessionStorage.getItem(BILD));
    sessionStorage.removeItem(BILD);
    if (b && Date.now() - b.zeit < 20000 && b.breite === innerWidth && b.hoehe === innerHeight && !ruhig()) {
      vorhang = document.createElement("img");
      vorhang.src = b.url;
      vorhang.alt = "";
      vorhang.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:3000;pointer-events:none;transition:opacity .4s ease";
      document.body.appendChild(vorhang);
      setTimeout(() => vorhang && vorhang.remove(), 6000);
    }
  } catch {}
  function bild(map) {
    try {
      const rahmen = map.getContainer().getBoundingClientRect(), k = 0.75;
      const c = document.createElement("canvas");
      c.width = Math.round(innerWidth * k);
      c.height = Math.round(innerHeight * k);
      const g = c.getContext("2d");
      g.fillStyle = getComputedStyle(map.getContainer()).backgroundColor || "#000";
      g.fillRect(0, 0, c.width, c.height);
      const ebenen = [...map.getPane("tilePane").children].sort((a, b) => (+a.style.zIndex || 0) - (+b.style.zIndex || 0));
      for (const ebene of ebenen) {
        for (const t of ebene.querySelectorAll(".leaflet-tile-loaded")) {
          const r = t.getBoundingClientRect();
          if (r.right < rahmen.left || r.bottom < rahmen.top || r.left > rahmen.right || r.top > rahmen.bottom) continue;
          g.drawImage(t, r.left * k, r.top * k, r.width * k, r.height * k);
        }
      }
      sessionStorage.setItem(BILD, JSON.stringify({ url: c.toDataURL("image/jpeg", 0.8), breite: innerWidth, hoehe: innerHeight, zeit: Date.now() }));
    } catch {}
  }
  // Den Vorhang wegblenden, sobald die Kacheln stehen; danach "dann" ausfuehren.
  function enthuellen(map, dann) {
    if (!vorhang) { dann(); return; }
    const seit = Date.now();
    const pruefen = () => {
      const offen = map.getContainer().querySelector(".leaflet-tile:not(.leaflet-tile-loaded)");
      if ((offen || Date.now() - seit < 250) && Date.now() - seit < 2500) { setTimeout(pruefen, 80); return; }
      const weg = vorhang;
      vorhang = null;
      weg.style.opacity = "0";
      setTimeout(() => { weg.remove(); dann(); }, 400);
    };
    pruefen();
  }
  window.S26Zoom = { options, install, fly, merke, abholen, bild, enthuellen, ruhig };
})();
