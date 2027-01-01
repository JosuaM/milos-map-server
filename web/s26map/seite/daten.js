// Foto-Ansicht, Ebenen, Marker und Bereiche zeichnen, Liste der Versionen. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
// Foto-Ansicht
const lb = document.getElementById('lightbox'), lbImg = document.getElementById('lb-img'), lbCap = document.getElementById('lb-cap');
let lbPhotos = [], lbTitle = '', lbIdx = 0;
function lbShow() {
  const p = lbPhotos[lbIdx];
  lbImg.src = p.src;
  lbCap.textContent = [lbTitle, S26Style.fmtDate(p.date), lbPhotos.length > 1 ? (lbIdx + 1) + '/' + lbPhotos.length : ''].filter(Boolean).join('  ·  ');
  document.querySelectorAll('.lb-nav').forEach(b => b.style.display = lbPhotos.length > 1 ? '' : 'none');
}
function openLightbox(photos, title, idx) { lbPhotos = photos; lbTitle = title || ''; lbIdx = idx || 0; lbShow(); lb.hidden = false; }
function closeLightbox() { lb.hidden = true; lbImg.removeAttribute('src'); }
document.getElementById('lb-close').addEventListener('click', closeLightbox);
document.getElementById('lb-prev').addEventListener('click', () => { lbIdx = (lbIdx - 1 + lbPhotos.length) % lbPhotos.length; lbShow(); });
document.getElementById('lb-next').addEventListener('click', () => { lbIdx = (lbIdx + 1) % lbPhotos.length; lbShow(); });
lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });
document.addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') document.getElementById('lb-prev').click();
  if (e.key === 'ArrowRight') document.getElementById('lb-next').click();
});

// Layer Groups
const markerLayerGroup = L.layerGroup().addTo(map);
// Wer gerade mit der Mod unterwegs ist (nur beim heutigen Stand)
const spielerEbene = S26Karte.spieler(map, () => (ansicht && !(version && !version.current) ? { meta: shownMeta(), nether: inNether, dimension: currentDimension() } : null));
const areaLayerGroup = L.layerGroup().addTo(map);
let markersVisible = !EINGEBETTET;
// Auch im Rahmen sind frisch geteilte Bereiche direkt zu sehen.
let areasVisible = true;
// Schalter oben in der Mitgliederliste: Mitglieder-Inseln und andere Icons (Dorf, Schloss, Farmen ...) getrennt
const markerGroups = { inseln: L.layerGroup(), icons: L.layerGroup() };
let markerShow = { inseln: true, icons: true };
try { markerShow = Object.assign(markerShow, JSON.parse(localStorage.getItem('s26_marker_gruppen')) || {}); } catch (e) {}
const markerGroupOf = (m) => (m.icon ? 'icons' : 'inseln');
function setMarkerGroup(k, on) {
  markerShow[k] = on;
  try { localStorage.setItem('s26_marker_gruppen', JSON.stringify(markerShow)); } catch (e) {}
  if (on) markerLayerGroup.addLayer(markerGroups[k]); else { closeOpenMarker(); markerLayerGroup.removeLayer(markerGroups[k]); }
  if (on && !markersVisible) toggleMarkersBtn.click();
  const c = document.querySelector('#members-icons input[data-k="' + k + '"]');
  if (c) c.checked = on;
}

// Marker und Bereiche der gewaehlten Karte zeichnen
let dataKey = null;
const markerById = {};
const dataShift = () => cropShift(sourceMeta(mapKey, activeSnapshot()), shownMeta());
const wantedDataKey = () => mapKey + (KARTE_ID ? '|' + currentDimension() : '') + (activeSnapshot() ? '|' + version.marker : '') + '|' + dataShift() + (window.S26Wegpunkte ? '|' + S26Wegpunkte.stand() : '');
function renderData() {
  dataKey = wantedDataKey();
  Object.keys(markerById).forEach(k => delete markerById[k]);
  closeOpenMarker();
  markerLayerGroup.clearLayers();
  Object.keys(markerGroups).forEach(k => { markerGroups[k].clearLayers(); if (markerShow[k]) markerLayerGroup.addLayer(markerGroups[k]); });
  areaLayerGroup.clearLayers();
  const [dx, dy] = dataShift();
  getAreas().forEach(areaData => {
    if (KARTE_ID && areaData.dimension && areaData.dimension !== currentDimension()) return;
    if (!Array.isArray(areaData.points) || areaData.points.length < 3) return;
    const renderPoints = getAreaRenderPoints(areaData);
    // Nur die Grenze (wie eine Landesgrenze), nicht interaktiv; der Name steht als Beschriftung in der Mitte
    const border = S26Style.areaBorder(areaData.color || "#6fb1ff");
    const latlngs = renderPoints.map(([y, x]) => [y + dy, x + dx]);
    [border.halo, border.line].forEach(o => areaLayerGroup.addLayer(L.polygon(latlngs, Object.assign({ interactive: false }, o))));
    const c = polygonCenter(areaData.points);
    areaLayerGroup.addLayer(L.marker([c[0] + dy, c[1] + dx], {
      icon: L.divIcon({ className: "area-icon", iconSize: [0, 0], html: `<div class="area-label">${createAreaTooltip(areaData)}</div>` }),
      keyboard: false,
      zIndexOffset: -500
    }));
  });

  // Marker rendern
  getMarkers(mapKey, activeSnapshot()).forEach(markerData => {
    if (typeof markerData.x !== "number" || typeof markerData.y !== "number") return;
    const photos = Array.isArray(markerData.photos) ? markerData.photos.filter(p => p && p.src) : [];
    const marker = L.marker([markerData.y + dy, markerData.x + dx], {
      markerId: markerData.id,
      markerTitle: markerData.title,
      icon: createMarkerIcon(markerData),
      photos: photos.length ? photos : undefined,
      photoTitle: markerData.title,
      wp: markerData.wp,
      eigen: markerData.eigen,   // erst im Kartenserver angelegt: kein eigener Name ueber account.js
      plan: mapKey === 'insel' ? ({ dorf: 'dorf.html', schloss: 'schloss.html' })[markerData.icon] : undefined,
      title: mapKey === 'insel' && markerData.icon === 'dorf' ? 'Zum Dorfplan' : mapKey === 'insel' && markerData.icon === 'schloss' ? 'Zum Schlossplan' : undefined
    });
    bindMarkerEvents(marker);
    markerGroups[markerGroupOf(markerData)].addLayer(marker);
    if (markerData.id) markerById[markerData.id] = marker;
  });
}

// Diagnose: map.html?debug zeigt FPS und erlaubt, Teile der Karte testweise abzuschalten
if (new URLSearchParams(location.search).has("debug")) {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:99999;background:#000c;color:#0f0;font:13px monospace;padding:8px 12px;border-radius:8px;white-space:pre";
  document.body.appendChild(box);
  let frames = 0, last = performance.now(), fps = 0;
  const tick = (t) => { frames++; if (t - last >= 500) { fps = Math.round(frames * 1000 / (t - last)); frames = 0; last = t; } requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const ui = ".hamburger,#layer-toggle,.update-box,.leaflet-control-container";
  const tilePane = () => document.querySelector(".leaflet-tile-pane");
  let pixelated = false;
  const pixStyle = document.createElement("style");
  document.head.appendChild(pixStyle);
  const show = () => {
    box.textContent = `FPS: ${fps}   Zoom: ${map.getZoom().toFixed(1)}   Kacheln: ${document.querySelectorAll(".leaflet-tile").length}   DPR: ${devicePixelRatio}   Fenster: ${innerWidth}x${innerHeight}\n` +
      `Tasten:  1 Marker   2 Bereiche   3 Menue/Knoepfe   4 Kacheln   5 harte Pixel (ohne Glaetten)   6 nur ganze Zoomstufen\n` +
      `5: ${pixelated ? "AN" : "aus"}   6: ${map.options.zoomSnap === 1 ? "AN" : "aus"}`;
  };
  setInterval(show, 500); show();
  const flip = (sel, prop, off, on) => document.querySelectorAll(sel).forEach(e => e.style[prop] = e.style[prop] === off ? on : off);
  addEventListener("keydown", (e) => {
    if (e.key === "1") toggleMarkersBtn.click();
    if (e.key === "2") toggleAreasBtn.click();
    if (e.key === "3") flip(ui, "display", "none", "");
    if (e.key === "4") { const p = tilePane(); p.style.display = p.style.display === "none" ? "" : "none"; }
    if (e.key === "5") { pixelated = !pixelated; pixStyle.textContent = pixelated ? ".leaflet-tile{image-rendering:pixelated!important}" : ""; }
    if (e.key === "6") {
      const on = map.options.zoomSnap !== 1;
      map.options.zoomSnap = on ? 1 : 0.1;
      map.options.zoomDelta = 1;
      if (on) map.setZoom(Math.round(map.getZoom()), { animate: false });
    }
  });
}

// Versionen: aktueller Stand + alle archivierten Staende der gewaehlten Karte (Oberwelt bzw. Nether), neueste zuerst
const dimKey = () => mapKey + (KARTE_ID ? '_' + currentDimension() : (inNether ? '_nether' : ''));
function versionList() {
  const cfg = MAPS[mapKey];
  const cm = inNether ? cfg.nether : cfg.world;
  const list = ((window.S26_VERSIONS || {})[dimKey()] || []).map(e => ({ date: e.date, dir: e.dir, meta: e.meta, marker: e.marker, current: false }));
  if (KARTE_ID && cfg.dimensionMeta) {
    for (const e of eventHistoryEntries) {
      const t = e.dims[currentDimension()];
      if (!t || !t.t || !Object.keys(t.t).length) continue;
      const meta = cfg.metaAusKacheln(currentDimension(), t.t) || cfg.dimensionMeta[currentDimension()];
      list.push({ date: e.datum, dir: null, meta, current: false, eventHistory: e.stempel });
    }
  }
  const bild = (inNether && cfg.netherBild) || cm;   // das alte Kartenbild hat im Nether seinen eigenen Ausschnitt
  const dir = inNether ? cfg.netherDir : cfg.dir, stand = blockStand();
  if (stand) {
    // Heute ist die Karte aus Blockdaten; das Kartenbild darunter und die Wochenstaende stehen mit ihrem Datum in der Zeitleiste.
    list.push({ date: bild.date, dir, meta: bild, current: false, nah: true });
    S26Bloecke.versionen().filter(d => d !== stand).forEach(d => list.push({ date: d, dir, meta: cm, current: false, nah: true, bloecke: d }));
    list.push({ date: stand, dir, meta: cm, current: true });
  } else list.push({ date: cm.date || '9999', dir, meta: cm, current: true });
  if (!KARTE_ID && window.S26Bloecke) for (const e of zeitEintraege) list.push({ date: e.date, dir, meta: cm, current: false, nah: true, zeit: 'z:' + e.stempel });
  return list.sort((a, b) => (!a.current === !b.current ? (a.date < b.date ? 1 : -1) : a.current ? -1 : 1));
}
// Zeitstrahl des Kartenservers: jede Stunde, in der sich etwas geaendert hat (Zeiten hier in Ortszeit).
let zeitEintraege = [];
const zeitHolen = () => {
  if (KARTE_ID || !window.S26_GEMEINSCHAFT) return;
  fetch(window.S26_GEMEINSCHAFT.replace(/^ws/, 'http') + 'geschichte', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    const zwei = (n) => String(n).padStart(2, '0');
    zeitEintraege = ((d && d.stunden) || []).map((e) => {
      const t = new Date(e.datum.replace(' ', 'T') + 'Z');
      return { stempel: e.stempel, date: `${t.getFullYear()}-${zwei(t.getMonth() + 1)}-${zwei(t.getDate())} ${zwei(t.getHours())}:${zwei(t.getMinutes())}` };
    });
    if (ansicht) applyMap(false);
  }).catch(() => {});
};
setInterval(() => { if (!document.hidden) zeitHolen(); }, 10 * 60 * 1000);
// Datum der Blockkarte, wenn es fuer die gezeigte Karte eine gibt (nur die Insel)
const blockStand = () => (mapKey === 'insel' && window.S26Bloecke?.datum(inNether ? 'nether' : 'overworld')) || null;
const datumEl = document.querySelector('.update-date');
let live = false, datumText = datumEl.textContent;
const setDatum = (d) => { if (d) datumText = d; datumEl.textContent = live ? 'Live' : datumText; datumEl.style.color = live ? '#5ad18a' : ''; };
const niceDate = (d) => (/^\d{4}-/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)} ${d.slice(11, 16)}` : 'AKTUELL');

// Die Mod hat neue Bloecke hochgeladen (die Kacheln zeichnen sich selbst neu): Datum oben nachfuehren
window.addEventListener('s26-bloecke', () => { const s = blockStand(); if (s && !version) setDatum(niceDate(s).slice(0, 10)); });
// Mindestens ein Spieler mit der Mod ist mit dem Kartenserver verbunden: oben "Live", sonst das Datum des letzten Stands
window.addEventListener('s26orte', (e) => { live = Array.isArray(e.detail) && e.detail.length > 0; setDatum(); });
