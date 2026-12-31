// Karte, Dimension und Version wechseln, Zeitleiste, Menues, Koordinaten. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
// Karte / Dimension wechseln
const dimBtn = document.getElementById('dim-toggle');
const mapBtn = document.getElementById('map-toggle');
const mapMenu = document.getElementById('map-menu');
const histBtn = document.getElementById('hist-toggle');
const histMenu = document.getElementById('hist-menu');
const verLabel = document.getElementById('ver-label');
const toggleAreasEl = document.getElementById('toggle-areas');

function applyMap(resetView) {
  const cfg = MAPS[mapKey];
  if (KARTE_ID && cfg.dimensionMeta) cfg.world = cfg.dimensionMeta[currentDimension()] || cfg.world;
  const v = version && !version.current ? version : null;
  // Bei einem alten Stand ohne eigene Marker-Sicherung passen die heutigen Bereiche nicht: zunaechst ausgeblendet.
  // (Die Einstellung des Nutzers bleibt in areasPref erhalten.)
  const unsaved = !!v && !v.nah && !activeSnapshot();
  if (unsaved !== viewingOld) { viewingOld = unsaved; areasVisible = unsaved ? false : areasPref; }
  toggleAreasEl.classList.toggle('off', !areasVisible);
  if (dataKey !== wantedDataKey()) renderData();
  (ansicht = ansicht || S26Karte.ansicht(map, { maxZoom: MAX_ZOOM })).zeige({ karte: cfg, nether: inNether, dimension: currentDimension(), version, zuruecksetzen: resetView });
  spielerEbene.zeichnen();
  umriss = umriss || S26Umriss.einrichten(map, { marker: () => markersVisible, waehlen: (key) => { mapKey = key; version = null; if (!MAPS[key].netherReg) inNether = false; applyMap(true); } });
  umriss.zeige({ meta: shownMeta(), dim: currentDimension(), karten: MAPS, aktiv: mapKey });
  const stand = blockStand();
  if (stand) setDatum(niceDate(stand).slice(0, 10));
  imageWidth = cfg.world.width;
  imageHeight = cfg.world.height;
  if (resetView) { userMovedMap = false; map.invalidateSize(); applyStartView(); }
  [[markerLayerGroup, markersVisible], [areaLayerGroup, areasVisible]].forEach(([g, vis]) => {
    if (vis) map.addLayer(g); else map.removeLayer(g);
  });
  dimBtn.innerHTML = pixIcon(inNether ? PIX.portalOn : PIX.portal, PX);
  const dimOption = KARTE_ID && cfg.dimensionen ? cfg.dimensionen.find((d) => d.key === currentDimension()) : null;
  dimBtn.title = KARTE_ID ? 'Dimension wechseln (' + ((dimOption && dimOption.label) || currentDimension()) + ')' : (inNether ? 'Zur Oberwelt wechseln' : 'Zum Nether wechseln');
  dimBtn.setAttribute('aria-label', dimBtn.title);
  document.title = cfg.name + (KARTE_ID ? ' (' + ((dimOption && dimOption.label) || currentDimension()) + ')' : inNether ? ' (Nether)' : '') + (KARTE_ID ? '' : ' – Survival Server 2026');
  mapBtn.title = 'Karte wechseln (' + cfg.name + ')';
  mapMenu.hidden = true;
  document.getElementById('ctx-menu').style.display = 'none';
  const kartenHash = '#' + (cfg.slug || mapKey) + (KARTE_ID ? '-' + encodeURIComponent(currentDimension()) : inNether ? '-nether' : '');
  try { history.replaceState(null, '', kartenHash); } catch (e) {}
  // Eingebettet: auch die sichtbare Adresse des Rahmens nachfuehren (/s26#projekt-fallschaden ...)
  try { if (document.documentElement.classList.contains('eingebettet') && parent && parent !== window) parent.history.replaceState(null, '', kartenHash); } catch (e) {}
  showCoords(map.getCenter());
  // Verlaufs-Knopf: nur aktiv, wenn es alte Versionen gibt; Beschriftung bei altem Stand
  const n = versionList().length;
  histBtn.disabled = n < 2;
  histBtn.classList.toggle('off', n < 2);
  histBtn.title = n < 2 ? 'Keine alten Versionen vorhanden' : 'Alte Versionen der Karte (' + (n - 1) + ')';
  verLabel.hidden = !v;
  if (v) verLabel.innerHTML = pixText(niceDate(v.date), 3);
  histMenu.hidden = true;
  if (n < 2) timeline.hide(); else if (timeline.visible) timeline.refresh();
  window.S26Rahmen.ansichtGeaendert();
}
// Block-Koordinaten <-> Kartenposition (Leaflet CRS.Simple, y zaehlt von unten) im Ausschnitt meta
const toWorld = (meta, ll) => ({ x: meta.x0 + ll.lng, z: meta.z0 + (meta.height - ll.lat) });
const toLatLng = (meta, x, z) => [meta.height - (z - meta.z0), x - meta.x0];
// Version wechseln (Liste hinter der Uhr, Zeitleiste: Strich anklicken oder Pfeiltasten). Die Mitte des Bildschirms bleibt am selben Block.
let switching = 0;
let wantedVer = null;   // Ziel eines Wechsels, der noch laedt: schnelles Blaettern (Pfeiltasten) zaehlt von dort weiter
async function selectVersion(e) {
  const where = dimKey(), my = ++switching;
  wantedVer = e;
  if (!e.current) await loadSnapshot(e);
  if (e.bloecke) await S26Bloecke.lade(e.bloecke).catch(() => {});
  if (e.eventHistory) await S26Bloecke.lade(e.eventHistory).catch(() => {});
  if (e.zeit) await S26Bloecke.lade(e.zeit).catch(() => {});
  if (my !== switching) return;   // inzwischen eine andere Version gewaehlt
  wantedVer = null;
  if (where !== dimKey()) return;   // inzwischen Karte gewechselt
  const before = shownMeta(), w = toWorld(before, map.getCenter());
  version = e.current ? null : e;
  applyMap(false);
  if (shownMeta() !== before) map.setView(toLatLng(shownMeta(), w.x, w.z), map.getZoom(), { animate: false });
}
// Zeitleiste unten: vom Serverstart bis heute, ein Strich pro Aufnahme der Karte
const timeline = S26Timeline.create({
  start: '2026-03-22',
  className: 'mc',
  entries: versionList,
  // Die Staende des Zeitstrahls: auf der Linie ein Strich je Tag, darueber die Stunden des gewaehlten Tags.
  gruppe: (e) => (e.zeit ? e.date.slice(0, 10) : null),
  isSelected: (e) => { const t = wantedVer || version; return t && !t.current ? t.date === e.date : e.current; },
  onSelect: selectVersion,
  keysActive: () => lb.hidden,
  onToggle: (on) => {
    histBtn.classList.toggle('on', on);
    document.body.classList.toggle('tl-on', on);
    // dem Rahmen auf karte.example.org melden (er laesst dafuer seinen Koordinaten-Kasten verschwinden)
    if (document.documentElement.classList.contains('eingebettet') && window.S26Fern) window.dispatchEvent(new CustomEvent('s26-karte', { detail: window.S26Fern.zustand() }));
  }
});
// Die Zeitleiste laesst sich nur im Live-Stand schliessen. Wer sie bei einer alten Version
// schliessen will, kommt stattdessen wieder nach vorn auf "live" – sie bleibt dabei offen.
function zeitleisteUmschalten() {
  if (!timeline.visible) { timeline.show(); return; }
  const ziel = wantedVer || version;
  if (!ziel || ziel.current) { timeline.hide(); return; }
  const liveEintrag = versionList().find((e) => e.current);
  if (liveEintrag) selectVersion(liveEintrag);
}
// Liste hinter der Uhr: alle Versionen (neueste unten, auf Hoehe des Knopfes), darunter der Knopf "Timeline"
function buildHistMenu() {
  histMenu.innerHTML = '';
  // In der Liste vom Zeitstrahl nur der letzte Stand je Tag, die Stunden stehen in der Zeitleiste.
  versionList().filter((e, i, l) => !e.zeit || !l.slice(0, i).some((x) => x.zeit && x.date.slice(0, 10) === e.date.slice(0, 10))).reverse().forEach(e => {
    const sel = version ? version.date === e.date : e.current;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'map-item';
    b.innerHTML = '<span class="mark">' + (sel ? pixText('>', 3) : '') + '</span>' + pixText(e.current ? 'LIVE' : niceDate(e.date), 2);
    b.addEventListener('click', (ev) => { ev.stopPropagation(); histMenu.hidden = true; selectVersion(e); });
    histMenu.appendChild(b);
  });
  const t = document.createElement('button');
  t.type = 'button';
  t.className = 'map-item tl-item' + (timeline.visible ? ' on' : '');
  t.title = timeline.visible ? 'Zeitleiste ausblenden (Esc)' : 'Zeitleiste unten einblenden: durch alle Versionen blättern (Pfeiltasten links/rechts)';
  t.innerHTML = '<span class="mark">' + pixIcon(PIX.tl, 2) + '</span>' + pixText('TIMELINE', 2);
  t.addEventListener('click', (ev) => { ev.stopPropagation(); histMenu.hidden = true; zeitleisteUmschalten(); });
  histMenu.appendChild(t);
}
function buildMapMenu() {
  mapMenu.innerHTML = '';
  // Eine abgeschaltete Projektflaeche steht fuer Besucher nicht im Menue (Mitglieder sehen weiter alles).
  const aus = window.S26Verbindung?.sicht === 'mitglieder' ? [] : window.S26_AUSGEBLENDET || [];
  Object.keys(MAPS).filter(k => k === mapKey || !aus.includes(MAPS[k].name)).forEach(k => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'map-item';
    b.innerHTML = '<span class="mark">' + (k === mapKey ? pixText('>', 3) : '') + '</span>' + pixText(MAPS[k].name, 2);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (k !== mapKey) { mapKey = k; inNether = false; version = null; applyMap(true); }
      mapMenu.hidden = true;
    });
    mapMenu.appendChild(b);
  });
  // In der Ansicht einer Event-Karte: die uebrigen Karten des Kartenservers als Direktwechsel.
  if (KARTE_ID) { const bau = ++karteMenuBau; karteAnders().then((liste) => {
    if (bau !== karteMenuBau || mapMenu.hidden) return;
    for (const k of liste) {
      if (k.id === KARTE_ID) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'map-item';
      b.innerHTML = '<span class="mark"></span>' + pixText(k.name || k.id, 2);
      b.addEventListener('click', () => { location.href = 'map.html?' + (document.documentElement.classList.contains('verwaltung') ? 'verwaltung&' : '') + 'karte=' + encodeURIComponent(k.id); });
      mapMenu.appendChild(b);
    }
  }); }
}
// Menue neben dem Knopf oeffnen und so verschieben, dass es ganz auf den Bildschirm passt (die Knoepfe sitzen unten links)
function openDockMenu(menu, btn, build, up) {
  const was = !menu.hidden;
  mapMenu.hidden = true; histMenu.hidden = true;
  if (was) return;
  build();
  menu.style.maxHeight = (innerHeight - 90) + 'px';
  menu.style.overflowY = 'auto';
  menu.hidden = false;
  if (up) {
    // waechst nach oben: der letzte Eintrag (Aktuell) liegt auf Hoehe des Knopfes
    menu.style.top = (btn.offsetTop + btn.offsetHeight - menu.offsetHeight) + 'px';
    menu.scrollTop = menu.scrollHeight;
  } else {
    menu.style.top = btn.offsetTop + 'px';
    const over = menu.getBoundingClientRect().bottom - (innerHeight - 12);
    if (over > 0) menu.style.top = (btn.offsetTop - over) + 'px';
  }
}
mapBtn.addEventListener('click', (e) => { e.stopPropagation(); openDockMenu(mapMenu, mapBtn, buildMapMenu); });
histBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!histBtn.disabled) openDockMenu(histMenu, histBtn, buildHistMenu, true); });
// Esc blendet die Zeitleiste wieder aus
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && timeline.visible && lb.hidden) zeitleisteUmschalten(); });
document.addEventListener('click', () => { mapMenu.hidden = true; histMenu.hidden = true; });
dimBtn.addEventListener('click', () => {
  if (KARTE_ID) {
    const dims = (MAPS[mapKey].dimensionen || []).filter((d) => endErlaubt(d.key)), i = dims.findIndex((d) => d.key === currentDimension());
    if (dims.length) eventDimension = dims[(i + 1) % dims.length].key;
    inNether = dimensionNether(eventDimension);
    version = null;
    applyMap(true);
  } else {
    inNether = !inNether; version = null; applyMap(false);
  }
});
map.on('zoomend', () => map.getContainer().classList.toggle('px', map.getZoom() > 0.05));
{
  const h = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  if (KARTE_ID && h.startsWith(KARTE_ID + '-')) {
    const d = h.slice(KARTE_ID.length + 1);
    if ((MAPS[KARTE_ID].dimensionen || []).some((x) => x.key === d)) eventDimension = d;
    inNether = dimensionNether(eventDimension);
  } else {
    const name = h.replace(/-nether$/, '');
    const k = Object.keys(MAPS).find(k => k === name || MAPS[k].slug === name);   // alte Links (#lule) gelten weiter
    if (k) { mapKey = k; inNether = name !== h; }
  }
}
window.addEventListener('s26-kacheln-stand', (ev) => {
  if (!KARTE_ID) return;
  const cfg = MAPS[KARTE_ID], tiles = ev.detail && ev.detail.dims;
  if (!cfg || !tiles || !cfg.metaAusKacheln) return;
  cfg.dimensionMeta = cfg.dimensionMeta || {};
  cfg.dimensionen = cfg.dimensionen || [];
  let changedCurrent = false;
  for (const [dim, entries] of Object.entries(tiles)) {
    let option = cfg.dimensionen.find((d) => d.key === dim);
    if (!option) {
      const basis = dim.match(/(?:^|_)(overworld|nether|end)$/)?.[1] || 'overworld';
      const praefix = dim === basis ? '' : dim.slice(0, -(basis.length + 1));
      const label = basis === 'nether' ? 'Nether' : basis === 'end' ? 'End' : 'Oberwelt';
      option = { key: dim, label: (praefix ? praefix + ' · ' : '') + label, praefix, basis };
      cfg.dimensionen.push(option);
    }
    const meta = cfg.metaAusKacheln(dim, entries);
    if (!meta) continue;
    const old = cfg.dimensionMeta[dim];
    if (!old || old.x0 !== meta.x0 || old.z0 !== meta.z0 || old.width !== meta.width || old.height !== meta.height) {
      const dx = old ? old.x0 - meta.x0 : 0, dy = old ? (meta.z0 + meta.height) - (old.z0 + old.height) : 0;
      const areas = window['S26_AREAS_' + KARTE_ID.toUpperCase()];
      if (Array.isArray(areas)) for (const area of areas) {
        if (area.dimension === dim && Array.isArray(area.points)) area.points = area.points.map(([y, x]) => [y + dy, x + dx]);
      }
      cfg.dimensionMeta[dim] = meta;
      if (dim === currentDimension()) changedCurrent = true;
    }
  }
  if (changedCurrent) {
    const before = shownMeta(), world = toWorld(before, map.getCenter());
    cfg.world = cfg.dimensionMeta[currentDimension()];
    inNether = dimensionNether(currentDimension());
    cfg.nether = Object.assign({ nether: inNether }, cfg.world);
    dataKey = null;
    if (!userMovedMap) applyMap(true);
    else {
      applyMap(false);
      map.setView(toLatLng(shownMeta(), world.x, world.z), map.getZoom(), { animate: false });
    }
  }
});

// Mausbewegungen kommen oft haeufiger als ein Bild pro Frame. Nur die letzte
// Position anzeigen, damit das Koordinaten-SVG beim Ziehen/Zoomen nicht bremst.
let coordsFrame = 0, coordsLatLng = null;
map.on('mousemove', (e) => {
  coordsLatLng = e.latlng;
  if (coordsFrame) return;
  coordsFrame = requestAnimationFrame(() => {
    coordsFrame = 0;
    if (coordsLatLng) showCoords(coordsLatLng);
  });
});
// Ohne Maus (Handy) gibt es kein mousemove: beim Verschieben der Karte die Mitte nehmen
map.on('moveend', () => { if (!coordsLatLng || matchMedia('(pointer: coarse)').matches) showCoords(map.getCenter()); });

// Rechtsklick: Fenster mit den Koordinaten an der Mausposition zum Kopieren
const ctxMenu = document.getElementById('ctx-menu');
const ctxBtn = ctxMenu.querySelector('button');
let ctxText = '';
function closeCtx() { ctxMenu.style.display = 'none'; }
map.on('contextmenu', (e) => {
  const [x, z] = worldCoords(e.latlng);
  ctxText = `${x} ${z}`;
  ctxMenu.querySelector('.ctx-coords').textContent = `X: ${x}  Z: ${z}`;
  ctxBtn.textContent = 'Kopieren';
  ctxBtn.classList.remove('copied');
  S26Rahmen.kontextFuellen(ctxMenu, e.latlng, closeCtx);
  ctxMenu.style.display = 'block';
  const o = e.originalEvent;
  ctxMenu.style.left = Math.min(o.clientX, innerWidth - ctxMenu.offsetWidth - 8) + 'px';
  ctxMenu.style.top = Math.min(o.clientY, innerHeight - ctxMenu.offsetHeight - 8) + 'px';
});
ctxBtn.addEventListener('click', () => copyCoords(ctxText, ctxBtn));
map.on('movestart zoomstart click', closeCtx);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtx(); });
document.addEventListener('mousedown', (e) => { if (!ctxMenu.contains(e.target)) closeCtx(); });
