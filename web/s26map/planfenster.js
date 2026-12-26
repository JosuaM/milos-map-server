// Dorfplan und Schlossplan oeffnen sich direkt in der Karte: Die Planseite liegt als durchsichtige Ebene (iframe) darueber und
// zieht die Karte beim Schieben und Zoomen mit. So laedt nichts neu und der Zoom bleibt, wie er ist.
// plan.js (in der Ebene) spricht ueber window.parent.S26PlanFenster mit dieser Datei.
(function () {
  const ZOOM = 1.6;            // so weit faehrt die Karte beim Oeffnen mindestens heran
  let map = null, vorher = () => {};
  let rahmen = null, plan = null, offen = false, angekommen = false, zurueck = null, ziel = null, notfall = 0, faehrt = false, verlauf = false, anflug = null;

  const css = document.createElement("style");
  css.textContent = `
.s26-planrahmen { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; z-index: 6000; background: transparent; opacity: 0; pointer-events: none; transition: opacity .25s ease; }
.s26-planrahmen.an { opacity: 1; pointer-events: auto; }
body > :not(#map, iframe, script), .leaflet-control-container, .leaflet-marker-pane, .leaflet-overlay-pane, .leaflet-shadow-pane,
.leaflet-popup-pane, .leaflet-tooltip-pane { transition: opacity .3s ease; }
body.plan-offen > :not(#map, iframe, script), body.plan-offen :is(.leaflet-control-container, .leaflet-marker-pane, .leaflet-overlay-pane,
.leaflet-shadow-pane, .leaflet-popup-pane, .leaflet-tooltip-pane) { opacity: 0 !important; pointer-events: none !important; }`;
  document.head.appendChild(css);

  const starten = () => {
    if (offen || !plan || !angekommen) return;
    offen = true;
    clearTimeout(notfall);
    // Kam die Kamerafahrt nicht durch (Fenster im Hintergrund), gleich ans Ziel: sonst faehrt sie unter dem Plan weiter
    map._stop();
    if (Math.abs(map.getZoom() - anflug.zoom) > 0.01) map.setView(anflug.punkt, anflug.zoom, { animate: false });
    rahmen.classList.add("an");
    rahmen.focus();
    plan.start();
    history.pushState({ s26plan: true }, "");
    verlauf = true;
  };

  // Der Plan: was die Karte gerade zeigt (in Fensterpunkten), damit er deckungsgleich beginnt
  function ansicht(breite, hoehe) {
    const r = map.getContainer().getBoundingClientRect();
    const mitte = map.containerPointToLatLng([breite / 2 - r.left, hoehe / 2 - r.top]);
    return { lat: mitte.lat, lng: mitte.lng, zoom: map.getZoom(), ziel };
  }
  // Die Karte folgt dem Plan (wie beim Mausrad-Zoom: erst nur verschieben und skalieren, in Ruhe nachladen)
  function folge(planKarte) {
    if (!offen) return;
    const r = map.getContainer().getBoundingClientRect();
    const mitte = planKarte.containerPointToLatLng([r.left + r.width / 2, r.top + r.height / 2]);
    if (!faehrt) { faehrt = true; map._stop(); map._moveStart(true, false); }
    map._move(L.latLng(mitte.lat, mitte.lng), planKarte.getZoom(), { pinch: true, round: false });
  }
  function ruhe() {
    if (!faehrt) return;
    faehrt = false;
    map._move(map.getCenter(), map.getZoom());
    map.fire("zoom");
    map._moveEnd(true);
  }

  function schliessen(hinaus, ausVerlauf) {
    if (!rahmen) return;
    const weg = rahmen, zur = zurueck, warOffen = offen;
    ruhe();
    rahmen = plan = null;
    offen = angekommen = false;
    clearTimeout(notfall);
    weg.classList.remove("an");
    setTimeout(() => weg.remove(), 300);
    document.body.classList.remove("plan-offen");
    window.focus();
    if (verlauf && !ausVerlauf) history.back();
    verlauf = false;
    if (hinaus && warOffen && zur) S26Zoom.fly(map, zur.c, zur.z);
  }
  addEventListener("popstate", () => { if (verlauf) { verlauf = false; schliessen(true, true); } });

  function oeffne(seite, punkt) {
    if (rahmen) return;
    vorher();
    zurueck = { c: map.getCenter(), z: map.getZoom() };
    ziel = { lat: punkt.lat, lng: punkt.lng };
    document.body.classList.add("plan-offen");
    rahmen = document.createElement("iframe");
    rahmen.className = "s26-planrahmen";
    rahmen.title = "Plan";
    rahmen.src = seite + "?karte";
    document.body.appendChild(rahmen);
    notfall = setTimeout(() => { location.href = seite; }, 9000);   // Plan laedt nicht: als eigene Seite oeffnen
    let da = false;
    const fertig = () => { if (da || !rahmen) return; da = true; angekommen = true; starten(); };
    map.once("moveend", fertig);
    setTimeout(fertig, 1800);
    anflug = { punkt, zoom: Math.max(map.getZoom(), ZOOM) };
    S26Zoom.fly(map, anflug.punkt, anflug.zoom);
  }

  window.S26PlanFenster = {
    einrichten(karte, davor) { map = karte; vorher = davor || vorher; },
    oeffne, schliessen, ansicht, folge, ruhe,
    bereit(api) { plan = api; starten(); }
  };
})();
