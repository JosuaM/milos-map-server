// Symbole der Knoepfe, Groesse, Marker und Bereiche. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
// Weisse Pixel-Icons (Raster aus '#'), scharf skaliert
function pixIcon(rows, px) {
  if (VERWALTUNG) {
    const name = Object.keys(PIX).find((k) => PIX[k] === rows);
    if (GLATT[name]) return glattIcon(GLATT[name], name.startsWith('mini') ? 14 : 24);
  }
  const w = rows[0].length, h = rows.length;
  let r = '';
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; }));
  return `<svg viewBox="0 0 ${w} ${h}" width="${w * px}" height="${h * px}" fill="#fff" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`;
}
// Material Design Icons (Pictogrammers, Apache 2.0), eckige Formen wie in der Mod
const glattIcon = (d, g) => `<svg viewBox="0 0 24 24" width="${g}" height="${g}" fill="#fff" aria-hidden="true"><path d="${d}"/></svg>`;
const GLATT = {
  plus: 'M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z', minus: 'M19,13H5V11H19V13Z',
  miniPlus: 'M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z', miniMinus: 'M19,13H5V11H19V13Z',
  area: 'M2,2V8H4.28L5.57,16H4V22H10V20.06L15,20.05V22H21V16H19.17L20,9H22V3H16V6.53L14.8,8H9.59L8,5.82V2M4,4H6V6H4M18,5H20V7H18M6.31,8H7.11L9,10.59V14H15V10.91L16.57,9H18L17.16,16H15V18.06H10V16H7.6M11,10H13V12H11M6,18H8V20H6M17,18H19V20H17',
  clock: 'M13.5,8H12V13L16.28,15.54L17,14.33L13.5,12.25V8M13,3A9,9 0 0,0 4,12H1L4.96,16.03L9,12H6A7,7 0 0,1 13,5A7,7 0 0,1 20,12A7,7 0 0,1 13,19C11.07,19 9.32,18.21 8.06,16.94L6.64,18.36C8.27,20 10.5,21 13,21A9,9 0 0,0 22,12A9,9 0 0,0 13,3',
  pin: 'M15,19L9,16.89V5L15,7.11M20.5,3C20.44,3 20.39,3 20.34,3L15,5.1L9,3L3.36,4.9C3.15,4.97 3,5.15 3,5.38V20.5A0.5,0.5 0 0,0 3.5,21C3.55,21 3.61,21 3.66,20.97L9,18.9L15,21L20.64,19.1C20.85,19 21,18.85 21,18.62V3.5A0.5,0.5 0 0,0 20.5,3Z',
  portal: 'M12,2C6.48,2 2,6.48 2,12C2,17.52 6.48,22 12,22C17.52,22 22,17.52 22,12C22,6.48 17.52,2 12,2M12,20C7.59,20 4,16.41 4,12C4,7.59 7.59,4 12,4C16.41,4 20,7.59 20,12C20,16.41 16.41,20 12,20M12,7A5,5 0 0,0 7,12A5,5 0 0,0 12,17A5,5 0 0,0 17,12A5,5 0 0,0 12,7Z',
  portalOn: 'M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M12,7A5,5 0 0,1 17,12A5,5 0 0,1 12,17A5,5 0 0,1 7,12A5,5 0 0,1 12,7Z',
  people: 'M12,5.5A3.5,3.5 0 0,1 15.5,9A3.5,3.5 0 0,1 12,12.5A3.5,3.5 0 0,1 8.5,9A3.5,3.5 0 0,1 12,5.5M5,8C5.56,8 6.08,8.15 6.53,8.42C6.38,9.85 6.8,11.27 7.66,12.38C7.16,13.34 6.16,14 5,14A3,3 0 0,1 2,11A3,3 0 0,1 5,8M19,8A3,3 0 0,1 22,11A3,3 0 0,1 19,14C17.84,14 16.84,13.34 16.34,12.38C17.2,11.27 17.62,9.85 17.47,8.42C17.92,8.15 18.44,8 19,8M5.5,18.25C5.5,16.18 8.41,14.5 12,14.5C15.59,14.5 18.5,16.18 18.5,18.25V20H5.5V18.25M0,20V18.5C0,17.11 1.89,15.94 4.45,15.6C3.86,16.28 3.5,17.22 3.5,18.25V20H0M24,20H20.5V18.25C20.5,17.22 20.14,16.28 19.55,15.6C22.11,15.94 24,17.11 24,18.5V20Z',
  tl: 'M3,11H5V13H3V11M11,11H13V13H11V11M19,11H21V13H19V11M5,11.5H11V12.5H5V11.5M13,11.5H19V12.5H13V11.5Z',
};
// Alle Icons: 1 Pixel breite Striche, ein Pixel = 3 Bildschirmpixel (wie die Koordinaten oben)
const PX = 3;
const PIX = {
  plus:  ['....#....', '....#....', '....#....', '....#....', '#########', '....#....', '....#....', '....#....', '....#....'],
  minus: ['#########'],
  // Gebiete: Landesgrenze mit Eckpunkten
  area:  ['...............','.###.......###.','.#.#########.#.','.###.......###.','.###........#..','.#.#........#..','.###.......###.','....#......#.#.','.....#.....###.','......#...#....','.......###.....','.......#.#.....','.......###.....'],
  portal:['#.#####.#','.#######.','##.....##','##.....##','##.....##','##.....##','##.....##','##.....##','##.....##','.#######.','#.#####.#'],
  portalOn:['#.#####.#','.#######.','##.#.#.##','##.#.#.##','##.#.#.##','##.#.#.##','##.#.#.##','##.#.#.##','##.#.#.##','.#######.','#.#####.#'],
  clock: ['..#####..','.#.....#.','#...#...#','#...#...#','#...###.#','#.......#','#.......#','.#.....#.','..#####..'],
  pin:   ['..#####..','.#.....#.','#.......#','#...#...#','#.......#','.#.....#.','..#...#..','...#.#...','....#....'],
  lupe:  ['..####...','.#....#..','#......#.','#......#.','#......#.','.#....#..','..####...','.....##..','......##.'],
  people:['..###.......','.#...#......','.#...#.###..','..###.#...#.','......#...#.','.#####.###..','#...........','#.....#####.','####.#.....#','.....#.....#','.....#######'],
  // Eintrag "Timeline" in der Versionsliste: Linie mit Endstrichen und einem Strich dazwischen
  tl:    ['#.......#','#...#...#','#########','#...#...#','#.......#'],
  miniPlus: ['..#..','..#..','#####','..#..','..#..'],
  miniMinus: ['#####']
};
// Marker-Schalter: Gesicht von Steve, Pixel fuer Pixel aus dem Original-Skin (8 x 8: Haare, Augen, Nase, Bart)
const STEVE = [
  ['332411', '332411', '3f2a15', '3f2a15', '3f2a15', '3f2a15', '332411', '2b1e0d'],
  ['241808', '332411', '332411', '3f2a15', '3f2a15', '332411', '3f2a15', '332411'],
  ['2b1e0d', '9b6349', 'b3795e', 'b7836b', 'b3795e', 'aa7259', '9b6349', '342512'],
  ['9b6349', 'aa7259', 'b3795e', 'b3795e', 'aa7259', 'aa7259', 'aa7259', '9b6349'],
  ['aa7259', 'ffffff', '523d89', 'aa7259', '9b6349', '523d89', 'ffffff', 'aa7259'],
  ['9b6349', 'aa7259', 'aa7259', '6a4030', '6a4030', 'aa7259', 'aa7259', '9b6349'],
  ['90593f', '8f5e3e', '492510', '774235', '774235', '421d0a', '8f5e3e', '815339'],
  ['94603e', '815339', '421d0a', '492510', '421d0a', '492510', '815339', '8f5e3e']
];
function steveIcon(px) {
  let r = '';
  STEVE.forEach((row, y) => row.forEach((c, x) => { r += `<rect x="${x}" y="${y}" width="1" height="1" fill="#${c}"/>`; }));
  return `<svg viewBox="0 0 8 8" width="${8 * px}" height="${8 * px}" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`;
}
document.getElementById('icon-markers').innerHTML = VERWALTUNG
  ? glattIcon('M12,11.5A2.5,2.5 0 0,1 9.5,9A2.5,2.5 0 0,1 12,6.5A2.5,2.5 0 0,1 14.5,9A2.5,2.5 0 0,1 12,11.5M12,2A7,7 0 0,0 5,9C5,14.25 12,22 12,22C12,22 19,14.25 19,9A7,7 0 0,0 12,2Z', 24)
  : steveIcon(4);
document.getElementById('icon-areas').innerHTML = pixIcon(PIX.area, PX);
document.getElementById('members-btn').innerHTML = pixIcon(PIX.people, PX);
document.getElementById('size-plus').innerHTML = pixIcon(PIX.miniPlus, 2);
document.getElementById('size-minus').innerHTML = pixIcon(PIX.miniMinus, 2);
document.getElementById('map-toggle').innerHTML = pixIcon(PIX.pin, PX);
document.getElementById('hist-toggle').innerHTML = pixIcon(PIX.clock, PX);
const zin = document.querySelector('.leaflet-control-zoom-in'), zout = document.querySelector('.leaflet-control-zoom-out');
if (zin) { zin.innerHTML = pixIcon(PIX.plus, PX); zin.style.display = 'flex'; }
if (zout) { zout.innerHTML = pixIcon(PIX.minus, PX); zout.style.display = 'flex'; }

// Groesse der Marker (+ / - neben dem Marker-Symbol), wird im Browser gemerkt
const sizePlus = document.getElementById('size-plus');
const sizeMinus = document.getElementById('size-minus');
let markerPercent = 100;
if (innerWidth < 700) markerPercent = 70; // auf dem Handy kleiner starten
try { const saved = parseInt(localStorage.getItem('s26_marker_size'), 10); if (saved >= 50 && saved <= 200) markerPercent = saved; } catch (e) {}
function applyMarkerSize(percent) {
  markerPercent = Math.max(50, Math.min(200, percent));
  map.getPane('markerPane').style.setProperty('--pin-scale', markerPercent / 100);
  sizePlus.disabled = markerPercent >= 200;
  sizeMinus.disabled = markerPercent <= 50;
  try { localStorage.setItem('s26_marker_size', String(markerPercent)); } catch (e) {}
}
applyMarkerSize(markerPercent);
sizePlus.addEventListener('click', () => applyMarkerSize(markerPercent + 10));
sizeMinus.addEventListener('click', () => applyMarkerSize(markerPercent - 10));

// Marker: Hover zeigt den Namen, Klick klappt das Feld nach oben auf (Koordinaten + Kopieren).
// Klick auf die Karte oder auf denselben Marker schliesst es wieder.
let openMarker = null;

function setMarkerState(marker, cls, on) {
  marker.getElement()?.querySelector('.label-marker')?.classList.toggle(cls, on);
}

function closeOpenMarker() {
  if (!openMarker) return;
  setMarkerState(openMarker, 'open', false);
  openMarker.setZIndexOffset(0);
  openMarker = null;
}

function copyCoords(text, btn) {
  const vorher = btn.classList.contains('copied') ? null : btn.textContent;
  const done = () => {
    if (vorher === null) return;
    btn.textContent = 'Kopiert!';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = vorher; btn.classList.remove('copied'); }, 2000);
  };
  navigator.clipboard.writeText(text).then(done).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    done();
  });
}

map.on('click', closeOpenMarker);

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function createMarkerIcon(markerData) {
  return S26Style.markerIcon(markerData);
}

function createAreaTooltip(areaData) {
  const title = escapeHtml(areaData.name || "Gebiet");
  const note = escapeHtml(areaData.note || "");
  return `
        <div class="area-card" style="--mc:${escapeHtml(areaData.color || "#6fb1ff")}">
          <div class="area-title">${title}</div>
          ${note ? `<div class="area-description">${note}</div>` : ""}
        </div>
      `;
}

// Schwerpunkt der Flaeche (Punkte als [y, x])
function polygonCenter(pts) {
  let a = 0, cy = 0, cx = 0;
  for (let i = 0; i < pts.length; i++) {
    const [y1, x1] = pts[i], [y2, x2] = pts[(i + 1) % pts.length];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-6) return pts[0];
  return [cy / (3 * a), cx / (3 * a)];
}

function getAreaRenderPoints(areaData) {
  return S26Style.areaOutline(areaData);
}

// Marker und Bereiche je Karte: Insel = markers.js / areas.js, die anderen markers_<karte>.js / areas_<karte>.js
function dataVar(name) { return 'S26_' + name + (mapKey === 'insel' ? '' : '_' + mapKey.toUpperCase()); }
// Alte Versionen bringen ihren eigenen Stand mit (marker.json im Archiv-Ordner, siehe neue_karte.py)
const snapshots = {};
function activeSnapshot() { return version && !version.current && snapshots[version.marker] || null; }
async function loadSnapshot(v) {
  if (!v.marker || snapshots[v.marker]) return;
  try {
    const res = await fetch(v.marker);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (Array.isArray(data.markers)) snapshots[v.marker] = data;
  } catch (e) { console.warn('Marker dieser Version konnten nicht geladen werden', e); }
}
// Ausschnitt, auf den sich die Pixelpositionen eines Stands beziehen
function sourceMeta(key, snap) {
  if (!snap) return MAPS[key].world;
  return snap.karte || (inNether ? MAPS[key].world : version.meta);
}
// snap: Marker aus einer alten Version; ohne snap der aktuelle Stand
function getMarkers(key, snap) {
  key = key || mapKey;
  const v = snap ? snap.markers : window['S26_MARKERS' + (key === 'insel' ? '' : '_' + key.toUpperCase())];
  if (!Array.isArray(v)) return [];
  // Koordinaten immer aus der Kartenposition berechnen (1 Pixel = 1 Block, y zaehlt von unten)
  // Ohne Titel wird der Name aus dem Minecraft-Namen ("user") gebildet: "<user>'s Insel"
  const meta = sourceMeta(key, snap);
  // Wegpunkte vom Kartenserver (karte/wegpunkte.js) kommen dazu bzw. ersetzen die uebernommenen Dateien
  const liste = snap || !window.S26Wegpunkte ? v : S26Wegpunkte.marker(key, v, meta);
  return liste.map(m => {
    const name = S26Style.markerName(m);
    const o = Object.assign({}, m, { title: snap ? name : S26Account.title(m.id, name) });
    if (!m.wp && typeof m.x === 'number' && typeof m.y === 'number') {
      Object.assign(o, { coordX: Math.floor(meta.x0 + m.x), coordZ: Math.floor(meta.z0 + (meta.height - m.y)), coordY: undefined });
    }
    // Von Mitgliedern verschobene Marker (account.js): Blockkoordinaten der Oberwelt
    const p = !snap && typeof S26Account.pos === 'function' ? S26Account.pos(m.id) : null;
    if (p) {
      const f = m.wp && inNether ? 8 : 1;
      Object.assign(o, { x: p.x - meta.x0, y: meta.height - (p.z - meta.z0), coordX: Math.floor(p.x / f), coordZ: Math.floor(p.z / f), coordY: undefined });
    }
    return o;
  });
}

function getAreas() {
  const snap = activeSnapshot();
  const v = snap ? snap.areas : window[dataVar('AREAS')];
  return Array.isArray(v) ? v : [];
}

function bindMarkerEvents(marker) {
  marker.on("add", () => {
    marker.getElement()?.querySelectorAll(".pin-copy").forEach(btn =>
      btn.addEventListener("click", (e) => { e.stopPropagation(); copyCoords(btn.dataset.copy, btn); }));
    addRenameButton(marker);
    marker.getElement()?.querySelectorAll(".pin-user").forEach(u => {
      u.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await openMemberByName(u.dataset.user))) u.classList.add("plain");   // kein Mitglied dazu gefunden
      });
      u.addEventListener("dblclick", (e) => e.stopPropagation());
    });
  });
  marker.on("mouseover", () => { setMarkerState(marker, "show", true); marker.setZIndexOffset(1000); });
  marker.on("mouseout", () => {
    setMarkerState(marker, "show", false);
    if (marker !== openMarker) marker.setZIndexOffset(0);
  });
  marker.on("dblclick", (e) => L.DomEvent.stopPropagation(e));
  marker.on("contextmenu", (e) => {   // Wegpunkt vom Kartenserver: eigenes Menue statt dem der Karte
    const o = e.originalEvent;
    if (marker.options.wp && S26Wegpunkte.menue(marker.options.wp, o.clientX, o.clientY)) { L.DomEvent.stop(e); closeCtx(); }
  });
  marker.on("click", (e) => {
    L.DomEvent.stopPropagation(e);
    if (marker.options.plan) { zumPlan(marker); return; }   // Dorf-/Schloss-Symbol: mit Kamerafahrt zum Plan
    if (marker.options.photos) { openLightbox(marker.options.photos, marker.options.photoTitle); return; }
    const wasOpen = openMarker === marker;
    closeOpenMarker();
    window.S26Orte?.zu();
    if (wasOpen) return;
    if (marker.options.wp) window.S26Orte?.oeffne(marker.options.wp);
    openMarker = marker;
    setMarkerState(marker, "open", true);
    marker.setZIndexOffset(1000);
  });
}
