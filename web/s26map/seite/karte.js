// Die Karte selbst: welche Karten und Dimensionen es gibt, Leaflet, Startansicht und Zoom. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
const EINGEBETTET = document.documentElement.classList.contains('eingebettet');

// Mausposition -> Minecraft-Koordinaten (1 Pixel = 1 Block, y der Karte zaehlt von unten)
const FONT = Object.assign({}, S26Style.font, {
  ':': [0, 4, 4, 0, 4, 4, 0], '-': [0, 0, 0, 31, 0, 0, 0], ' ': [0, 0, 0, 0, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12], '>': [16, 24, 28, 30, 28, 24, 16]
});
// Pixeltext: jede Zeile der Schrift ist ein 5-Bit-Wert, ein Pixel = px Bildschirmpixel (Strichstaerke)
const VERWALTUNG = document.documentElement.classList.contains('verwaltung');   // dort glatte Schrift und Symbole statt Pixel
function pixText(text, px) {
  if (VERWALTUNG) return `<span class="vw-text">${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`;
  let x = 0, r = '';
  for (const raw of String(text).toUpperCase()) {
    const ch = S26Style.umlaut[raw] || raw;
    const g = FONT[ch] || FONT['?'];
    g.forEach((bits, y) => { for (let i = 0; i < 5; i++) if (bits & (16 >> i)) r += `<rect x="${x + i}" y="${y}" width="1" height="1"/>`; });
    x += ch === ' ' ? 3 : ch === ':' || ch === '.' ? 4 : 6;
  }
  return `<svg viewBox="0 0 ${x - 1} 7" width="${(x - 1) * px}" height="${7 * px}" fill="#fff" shape-rendering="crispEdges">${r}</svg>`;
}
// Die Karten. Jede hat eine Oberwelt und einen Nether (derselbe Ausschnitt durch 8).
const MAPS = S26Karte.karten();   // Karten, Server und Gebiete: kartenmodul.js (gemeinsam mit der Admin-HTML)
let mapKey = 'insel';
let inNether = false;
let eventDimension = null;
let ansicht = null;   // Kartenansicht aus dem gemeinsamen Modul (Kartenbild, feine Ausschnitte, Blockkarte)
let viewingOld = false;
let areasPref = !EINGEBETTET;   // auf karte.example.org sind Bereiche zunaechst aus; die Wahl bleibt beim Ausflug in alte Versionen erhalten
let version = null;   // null = aktueller Stand, sonst ein Eintrag aus archiv/versions.js
let imageWidth = 0, imageHeight = 0;

// ---------- Andere Karte des Kartenservers: map.html?karte=<id> ----------
// Zeigt eine Event-Karte mit derselben Oberflaeche. Dimensionen und Ausschnitt kommen
// aus den tatsaechlich vorhandenen Kacheln; Gebietsgrenzen bleiben nur Rueckfallwerte.
// Eigene Installation (Server-Baukasten): config.js nennt ihre Karte, der Kartenserver liefert diese Seite selbst aus.
const INSTALLATION = window.S26_INSTALLATION || null;
const KARTE_PARAM = new URLSearchParams(location.search).get('karte') || (INSTALLATION && INSTALLATION.karte);
// "s26" ist die Hauptwelt. Trifft die Adresse den Namen oder die Schreibweise einer Karte
// der Hauptwelt (projekt-fallschaden ...), wird gleich diese Karte gezeigt; alles andere
// ist eine Gemeinschaftskarte des Kartenservers.
const START_KARTE = KARTE_PARAM && KARTE_PARAM !== 's26'
  ? Object.keys(MAPS).find((kk) => kk === KARTE_PARAM || MAPS[kk].slug === KARTE_PARAM) || null
  : null;
if (START_KARTE) mapKey = START_KARTE;
const KARTE_ID = KARTE_PARAM && !START_KARTE && (INSTALLATION || KARTE_PARAM !== 's26') && /^[a-z0-9][a-z0-9-]{0,30}$/.test(KARTE_PARAM) ? KARTE_PARAM : null;
const KARTE_SERVER = !KARTE_ID ? null : INSTALLATION ? location.origin + "/"
  : ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://127.0.0.1:8787/" : location.origin + "/";
let karteAndersCache = null, karteMenuBau = 0, eventHistoryEntries = [];
function karteAnders() {
  if (!karteAndersCache) karteAndersCache = fetch(KARTE_SERVER + "karten", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => (d && d.karten) || []).catch(() => []);
  return karteAndersCache;
}
// Die Seite ist auf mehrere Dateien verteilt: Antworten aus dem Netz duerfen erst wirken, wenn alle gelaufen sind.
const SEITE_BEREIT = new Promise((fertig) => addEventListener('DOMContentLoaded', fertig, { once: true }));
if (KARTE_ID) {
  for (const k of Object.keys(MAPS)) delete MAPS[k];
  mapKey = KARTE_ID;
  const karteMeta = (x0, z0, x1, z1) => {
    const rand = 1024;
    const width = Math.max(1000, x1 - x0 + 2 * rand), height = Math.max(1000, z1 - z0 + 2 * rand);
    return { x0: Math.floor((x0 - rand) - (width - (x1 - x0 + 2 * rand)) / 2), z0: Math.floor((z0 - rand) - (height - (z1 - z0 + 2 * rand)) / 2), width, height, tile: 512, levels: [], version: 0, date: '' };
  };
  const karteMetaAusKacheln = (dim, tiles) => {
    const faktor = /(?:^|_)nether$/.test(dim) ? 8 : 1, namen = Object.keys(tiles || {});
    if (!namen.length) return null;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const name of namen) {
      const [x, z] = name.split('_').map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      x0 = Math.min(x0, x * 256 * faktor); z0 = Math.min(z0, z * 256 * faktor);
      x1 = Math.max(x1, (x + 1) * 256 * faktor); z1 = Math.max(z1, (z + 1) * 256 * faktor);
    }
    return Number.isFinite(x0) ? karteMeta(x0, z0, x1, z1) : null;
  };
  let karteWelt = karteMeta(-500, -500, 500, 500);
  MAPS[KARTE_ID] = { key: KARTE_ID, name: KARTE_ID, server: 'karte', slug: KARTE_ID, world: karteWelt, nether: Object.assign({ nether: true }, karteWelt), netherBild: null, gebiete: [] };
  MAPS[KARTE_ID].metaAusKacheln = karteMetaAusKacheln;
  window.S26_GEMEINSCHAFT = KARTE_SERVER.replace(/^http/, 'ws') + KARTE_ID + '/';
  // Keine eigene Grundkarte: nur die Gemeinschaftsdaten, Texturen und Atlas bleiben die gemeinsamen.
  const dimsLeer = {};
  for (const d of ['overworld', 'nether', 'end']) dimsLeer[d] = { t: {}, u: {} };
  if (window.S26_BLOCKS) window.S26_BLOCKS = Object.assign({}, window.S26_BLOCKS, { dims: dimsLeer, versionen: [], v: 0, date: '', gemeinsam: true });
  window.S26_BLOCKS_BASIS = '/kacheln/hd/daten';
  // Zusaetzliche Marker und Bereiche der Karte, falls sie eigene Dateien hat (markers_<id>.js, areas_<id>.js).
  const karteAreasKey = 'S26_AREAS_' + KARTE_ID.toUpperCase();
  let karteAreas = null;
  function karteAreasSetzen() {
    // Laeuft mehrmals (je Datei und nach /info): die eigenen Gebiete vom letzten Mal zaehlen nicht zur Datei.
    const datei = (Array.isArray(window[karteAreasKey]) ? window[karteAreasKey] : []).filter((a) => !(karteAreas || []).includes(a));
    window[karteAreasKey] = datei.concat(karteAreas || []);
    if (karteAreas) { dataKey = null; renderData(); }
  }
  for (const datei of ['markers_' + KARTE_ID + '.js', 'areas_' + KARTE_ID + '.js']) {
    const s = document.createElement('script');
    s.src = datei + '?r=' + Math.floor(Date.now() / 60000);
    s.onload = () => SEITE_BEREIT.then(karteAreasSetzen);
    document.body.append(s);
  }
  // Name, Gebiete und Ausschnitt kommen von der oeffentlichen Schnittstelle des Kartenservers.
  // Karte nur fuer Angemeldete (zusehen.js): erst nach der Anmeldung fragen, mit Ausweis.
  const zusehKopf = () => (window.S26Zusehen ? window.S26Zusehen.kopf() : Promise.resolve({}));
  let hinweis = null;
  const hinweisen = (text) => {
    if (!hinweis) {
      hinweis = document.createElement('div');
      hinweis.style.cssText = 'position:fixed;inset:0;z-index:6000;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;background:#0f1115;color:#fff;font:16px "Roboto",system-ui,sans-serif';
      document.body.append(hinweis);
    }
    hinweis.textContent = text;
  };
  // Nur "nicht gefunden" heisst, dass es die Karte nicht gibt. Alles andere (kein Netz, Server gestoert) gleich noch einmal.
  const infoHolen = (warten = 3000) => zusehKopf()
    .then((kopf) => fetch(KARTE_SERVER + KARTE_ID + '/info', { cache: 'no-store', ...kopf }))
    .then((r) => (r.ok ? r.json() : r.status === 404 ? null : Promise.reject(new Error('Status ' + r.status))))
    .catch(() => {
      hinweisen('Der Kartenserver ist gerade nicht erreichbar. Neuer Versuch läuft …');
      return new Promise((weiter) => setTimeout(weiter, warten)).then(() => infoHolen(Math.min(60000, warten * 2)));
    });
  Promise.all([infoHolen(), SEITE_BEREIT]).then(([info]) => {
    if (!info) { hinweisen('Diese Karte gibt es nicht: ' + KARTE_ID); return; }
    hinweis?.remove();
    window.S26Ausblenden?.(info.bloeckeAus || []);
    const gebiete = Array.isArray(info.gebiete) ? info.gebiete : [];
    const dimensionen = new Map();
    const dimName = (d) => d === 'nether' ? 'Nether' : d === 'end' ? 'End' : 'Oberwelt';
    const welten = new Map();
    for (const g of gebiete) {
      const dim = (g.praefix ? g.praefix + '_' : '') + g.dim;
      if (!dimensionen.has(dim)) dimensionen.set(dim, { key: dim, label: (g.praefix ? g.welt + ' · ' : '') + dimName(g.dim), praefix: g.praefix || '', basis: g.dim });
      welten.set(g.praefix || '', g.welt || g.praefix || 'Hauptwelt');
    }
    for (const [praefix, welt] of welten) {
      for (const basis of ['overworld', 'nether', 'end']) {
        const dim = (praefix ? praefix + '_' : '') + basis;
        if (!dimensionen.has(dim)) dimensionen.set(dim, { key: dim, label: (praefix ? welt + ' · ' : '') + dimName(basis), praefix, basis });
      }
    }
    for (const dim of Object.keys(info.kacheln || {})) {
      if (!dimensionen.has(dim)) {
        const basis = dim.match(/(?:^|_)(overworld|nether|end)$/)?.[1] || 'overworld';
        const praefix = dim.slice(0, Math.max(0, dim.length - basis.length - (dim === basis ? 0 : 1)));
        dimensionen.set(dim, { key: dim, label: (praefix ? praefix + ' · ' : '') + dimName(basis), praefix, basis });
      }
    }
    if (!dimensionen.size) dimensionen.set('overworld', { key: 'overworld', label: 'Oberwelt', praefix: '', basis: 'overworld' });
    MAPS[KARTE_ID].dimensionen = [...dimensionen.values()];
    MAPS[KARTE_ID].dimensionMeta = {};
    for (const d of MAPS[KARTE_ID].dimensionen) {
      let meta = karteMetaAusKacheln(d.key, info.kacheln?.[d.key]);
      if (!meta) {
        const passende = gebiete.filter((g) => (g.praefix || '') === d.praefix && g.dim === d.basis);
        if (passende.length) {
          const f = d.basis === 'nether' ? 8 : 1;
          const x0 = Math.min(...passende.map((g) => g.x1 * f)), z0 = Math.min(...passende.map((g) => g.z1 * f));
          const x1 = Math.max(...passende.map((g) => g.x2 * f)), z1 = Math.max(...passende.map((g) => g.z2 * f));
          // Ohne erkundete Kacheln nicht die riesige erlaubte Welt zeigen, sondern
          // einen kleinen Startausschnitt um die Mitte des konfigurierten Gebiets.
          const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
          meta = karteMeta(cx - 1024, cz - 1024, cx + 1024, cz + 1024);
        }
      }
      MAPS[KARTE_ID].dimensionMeta[d.key] = meta || karteWelt;
    }
    const hash = decodeURIComponent((location.hash || '').replace(/^#/, ''));
    const hashDimension = hash.startsWith(KARTE_ID + '-') ? hash.slice(KARTE_ID.length + 1) : '';
    eventDimension = dimensionen.has(hashDimension) ? hashDimension : dimensionen.has('overworld') ? 'overworld' : MAPS[KARTE_ID].dimensionen[0].key;
    inNether = /(?:^|_)nether$/.test(eventDimension);
    karteWelt = MAPS[KARTE_ID].dimensionMeta[eventDimension];
    MAPS[KARTE_ID].world = karteWelt;
    MAPS[KARTE_ID].nether = Object.assign({ nether: inNether }, karteWelt);
    // Ohne eigenen Namen in der Registry gilt in einer eigenen Installation der Name aus config.js.
    MAPS[KARTE_ID].name = INSTALLATION && KARTE_ID === INSTALLATION.karte && (!info.name || info.name === KARTE_ID) ? INSTALLATION.name : info.name || KARTE_ID;
    // Bereiche aus den Gebieten: Rechtecke in Kartenpixeln (y zaehlt von oben). Abgeleitete
    // Nether-Gebiete (Name "… (Nether)") decken sich mit ihrem Oberwelt-Pendant und werden weggelassen.
    const oben = new Set(gebiete.filter((g) => g.dim !== 'nether').map((g) => `${g.praefix || ''}|${g.welt}`));
    const FARBE = ['#6fb1ff', '#7da3c0', '#5ad18a', '#f0c14b', '#ef6b6b', '#c98bff'];
    karteAreas = gebiete.map((g, i) => {
      if (g.dim === 'nether' && oben.has(`${g.praefix || ''}|${g.welt}`)) return null;
      const f = g.dim === 'nether' ? 8 : 1, key = (g.praefix ? g.praefix + '_' : '') + g.dim, m = MAPS[KARTE_ID].dimensionMeta[key] || karteWelt;
      const eck = (bx, bz) => [m.z0 + m.height - bz * f, bx * f - m.x0];
      return { id: 'gebiet' + i, name: g.name || g.welt || 'Gebiet', note: g.welt && g.name ? g.welt : '', color: FARBE[i % FARBE.length],
        dimension: key, points: [eck(g.x1, g.z1), eck(g.x2, g.z1), eck(g.x2, g.z2), eck(g.x1, g.z2)], exact: true };
    }).filter(Boolean);
    karteAreasSetzen();
    // Kein Snapshot-Datum: die Zeile oben zeigt stattdessen, ob jemand live schickt.
    datumEl.textContent = 'Bereit';
    datumText = 'Bereit';
    document.querySelector('.update-title').textContent = 'Status';
    applyMap(true);
    zumOrtAusAdresse();
    zusehKopf().then((kopf) => fetch(KARTE_SERVER + KARTE_ID + '/geschichte', { cache: 'no-store', ...kopf })).then((r) => r.ok ? r.json() : null).then((d) => {
      eventHistoryEntries = (d && Array.isArray(d.versionen) ? d.versionen : []).filter((e) => e && e.stempel && e.dims);
      if (mapKey === KARTE_ID) applyMap(false);
    }).catch(() => {});
  });
}
// Marker stehen als Pixel der aktuellen Oberwelt in den Dateien. Hat die gezeigte Ebene einen anderen Ausschnitt
// (alte Version, noch nicht neu gebauter Nether), wird umgerechnet. Nether-Hoehen sind auf 8 Bloecke aufgerundet.
const sameCrop = (a, b) => a.x0 === b.x0 && a.z0 === b.z0 && (a.height === b.height || (!!(a.nether || b.nether) && Math.abs(a.height - b.height) < 8));
// Die End-Dimension sieht im Web nur, wer angemeldet ist.
const endErlaubt = (d) => !/(^|_)end$/.test(d) || !!window.S26Account?.me;
const currentDimension = () => (eventDimension && endErlaubt(eventDimension) ? eventDimension : inNether ? 'nether' : 'overworld');
const dimensionNether = (d) => /(?:^|_)nether$/.test(d || '');
function shownMeta() {
  const cfg = MAPS[mapKey], world = cfg.world;
  const layer = version && !version.current ? version.meta : (KARTE_ID && cfg.dimensionMeta ? cfg.dimensionMeta[currentDimension()] : inNether ? cfg.nether : world);
  return sameCrop(layer, world) ? world : layer;
}
// Verschiebung, um Pixel aus dem Ausschnitt "from" im Ausschnitt "to" an derselben Weltposition zu zeigen
function cropShift(from, to) {
  return sameCrop(from, to) ? [0, 0] : [from.x0 - to.x0, (to.z0 + to.height) - (from.z0 + from.height)];
}
// Minecraft-Koordinaten einer Kartenposition (im Nether durch 8 geteilt)
function worldCoords(latlng) {
  const meta = shownMeta();
  const x = meta.x0 + latlng.lng;
  const z = meta.z0 + (meta.height - latlng.lat);
  return inNether ? [Math.floor(x / 8), Math.floor(z / 8)] : [Math.floor(x), Math.floor(z)];
}
function showCoords(latlng) {
  const [x, z] = worldCoords(latlng);
  document.getElementById('coords-text').innerHTML = pixText(`X: ${x}   Z: ${z}`, 3);
  // Eingebettet: der Rahmen um die Karte zeigt die Koordinaten in seinem Kasten ueber der Leiste
  if (document.documentElement.classList.contains('eingebettet')) window.dispatchEvent(new CustomEvent('s26-koordinaten', { detail: { x, z } }));
}

// Zoom-Einstellungen (zoomSnap, maxZoom, Mausrad, Kacheln ohne Einblenden) kommen aus zoomconfig.js
// Die Karte aus Blockdaten (Karten-Mod) zeigt jeden Block mit Textur, bis 128 Pixel je Block.
const MAX_ZOOM = 7;
const map = L.map("map", Object.assign({
  crs: L.CRS.Simple,
  minZoom: -4,
  attributionControl: false,
  zoomControl: true
}, S26Zoom.options, { maxZoom: MAX_ZOOM }));
// Verdeckt geladen (Verwaltung, anderer Reiter offen): Ohne Groesse gibt es noch keine Startansicht, getCenter wuerfe dann
// und der Rest der Seite liefe nie. Der ResizeObserver unten setzt die richtige Ansicht, sobald die Karte zu sehen ist.
if (!map.getSize().x) map.setView([0, 0], 0, { animate: false });

// Startansicht: Die Karte fuellt den ganzen Bildschirm (kein Rand links/rechts), zentriert.
// Herauszoomen geht bis eine Stufe ueber "ganze Karte sichtbar" hinaus.
let userMovedMap = false, umriss = null;
function applyStartView() {
  const viewSize = map.getSize();
  if (!imageWidth || !viewSize.x || !viewSize.y) return;   // noch nicht angezeigt (Groesse 0): spaeter ueber den ResizeObserver
  const fitAllZoom = Math.log2(Math.min(viewSize.x / imageWidth, viewSize.y / imageHeight));
  const fillZoom = Math.log2(Math.max(viewSize.x / imageWidth, viewSize.y / imageHeight));
  const minZ = Math.floor((fitAllZoom - 1) * 10) / 10;
  // Reihenfolge ist wichtig: Setzt man zuerst den neuen Mindest-Zoom, zoomt Leaflet (wenn die alte Karte weiter herausgezoomt war)
  // per Animation dorthin und setzt die Ansicht im naechsten Frame auf den alten Mittelpunkt zurueck - die neue Karte wirkt dann leer.
  // Deshalb: Grenze erst weit oeffnen, Ansicht ohne Animation setzen, dann die neue Grenze eintragen (der Zoom liegt dann schon darueber).
  map.stop();
  map.setMinZoom(-30);
  map.setView([imageHeight / 2, imageWidth / 2], Math.ceil(fillZoom * 10) / 10, { animate: false });
  map.setMinZoom(minZ);
  startMin = minZ;
  mindestZoom();
}
// Alles, was gerade zu sehen sein kann: die Grundkarte und bei Mitgliedern auch, was ausserhalb davon liegt (blockkacheln.js)
function allesBereich() {
  const b = L.latLngBounds([[0, 0], [imageHeight, imageWidth]]), bloecke = ansicht?.ebenen.bloecke;
  if (bloecke) b.extend(bloecke.options.bounds);
  return b;
}
// Herauszoomen geht so weit, dass auch ein groesserer Bereich ganz zu sehen ist
let startMin = null;
function mindestZoom() {
  const groesse = map.getSize();
  if (startMin === null || !groesse.x || !groesse.y) return;
  const b = allesBereich();
  const passt = Math.log2(Math.min(groesse.x / (b.getEast() - b.getWest()), groesse.y / (b.getNorth() - b.getSouth())));
  const neu = Math.min(startMin, Math.floor((passt - 1) * 10) / 10);
  if (neu !== map.getMinZoom()) map.setMinZoom(neu);
}
function allesZeigen() {
  mindestZoom();
  userMovedMap = true;
  map.flyToBounds(allesBereich(), { padding: [24, 24], duration: 1.2 });
}
window.addEventListener('s26bereich', mindestZoom);
// Aendert sich die Fenstergroesse (oder wird die Karte erst spaeter sichtbar), passt sich die Startansicht an, solange die Karte nicht bewegt wurde
["mousedown", "wheel", "touchstart", "keydown"].forEach(ev => map.getContainer().addEventListener(ev, () => { userMovedMap = true; }, { passive: true }));
new ResizeObserver(() => { map.invalidateSize(); if (!userMovedMap) applyStartView(); }).observe(map.getContainer());

// Zoom per Mausrad und Touchpad: gemeinsame Einstellungen in zoomconfig.js (auch Dorfplan und Verwaltung)
S26Zoom.install(map);

// Layer Toggle Position (unter Zoom-Buttons)
// Zoom-Buttons sind bei top: 68px, jeder Button 40px, also ca. 68+40+40+8 = 156px
{
  // Zoom-Knoepfe oben in die Icon-Spalte rechts mitte
  const col = document.getElementById('layer-toggle');
  const z = document.querySelector('.leaflet-control-zoom');
  if (z) col.insertBefore(z, col.firstChild);
}
