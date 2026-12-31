// Anmeldung, eigene Marker-Namen, Zusammenspiel mit dem Rahmen und der Start der Seite. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
// Discord-Anmeldung und eigene Marker-Namen (account.js)
const accountBar = document.getElementById('account');
const renameForm = document.getElementById('rename'), renameInput = document.getElementById('rename-input'), renameError = document.getElementById('rename-error');
let renameId = null;
function addRenameButton(marker) {
  const host = marker.getElement()?.querySelector('.pin-more-inner');
  if (!host || activeSnapshot() || marker.options.eigen || !S26Account.canRename(marker.options.markerId) || host.querySelector('.pin-rename')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pin-rename'; b.textContent = 'Name ändern';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    renameId = marker.options.markerId; renameInput.value = marker.options.markerTitle || ''; renameError.textContent = '';
    renameForm.hidden = false; renameInput.focus();
  });
  host.appendChild(b);
}
function renderAccount() {
  accountBar.hidden = !S26Account.enabled;
  accountBar.innerHTML = '';
  if (!S26Account.enabled) return;
  const me = S26Account.me, text = document.createElement('span'), b = document.createElement('button');
  text.textContent = !me ? 'Eigene Insel umbenennen?' : 'Angemeldet als ' + me.name + (me.member ? '' : ' (noch kein Mitglied? Melde dich im Insel-Discord)');
  b.type = 'button';
  b.textContent = me ? 'Abmelden' : 'Mit Discord anmelden';
  b.addEventListener('click', () => me ? S26Account.logout() : S26Account.login());
  accountBar.append(text, b);
}
// Erst hier zum ersten Mal zeichnen: Dafuer muessen alle Dateien der Seite gelaufen sein (Marker nutzen Funktionen von oben bis unten).
const ANKER_BEIM_OEFFNEN = location.hash;   // applyMap schreibt ihn um, zumOrtAusAdresse braucht den urspruenglichen
applyMap(true);
zeitHolen();

S26Account.onChange(() => {
  S26Rahmen.kontoGeaendert();
  dataKey = null; renderData();
  if (!markersVisible) map.removeLayer(markerLayerGroup);
  if (!areasVisible) map.removeLayer(areaLayerGroup);
  renderAccount();
  if (membersBox.classList.contains('open')) renderMembers();
});
document.getElementById('rename-cancel').addEventListener('click', () => { renameForm.hidden = true; });
renameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  renameError.textContent = '';
  try { await S26Account.rename(renameId, renameInput.value); renameForm.hidden = true; }
  catch (err) { renameError.textContent = err.message; }
});
renderAccount();
S26Account.refresh();

// Verwaltung (verwaltung/) und Verweise: Karte und Dimension zeigen, in denen der Block x, z liegt. false: gibt es hier nicht.
function zeigeBlock(dimension, x, z) {
  const nether = dimensionNether(dimension);
  if (KARTE_ID) {
    if (dimension !== currentDimension()) {
      if (!(MAPS[mapKey].dimensionen || []).some((d) => d.key === dimension)) return false;
      eventDimension = dimension; inNether = nether; version = null; applyMap(false);
    }
  } else {
    if (dimension !== 'overworld' && dimension !== 'nether') return false;
    const f = nether ? 8 : 1;
    const drin = (w) => x * f >= w.x0 && x * f < w.x0 + w.width && z * f >= w.z0 && z * f < w.z0 + w.height;
    const k = drin(MAPS[mapKey].world) ? mapKey : Object.keys(MAPS).find((kk) => drin(MAPS[kk].world)) || mapKey;
    if (k !== mapKey || nether !== inNether || version) { mapKey = k; inNether = nether; version = null; applyMap(true); }
  }
  userMovedMap = true;
  return true;
}

// Reiter, Seitenfeld und Ebenen aus karte/*.js
S26Rahmen.einrichten({
  map,
  lage: () => {
    const dimension = currentDimension(), basis = (/(?:^|_)(overworld|nether|end)$/.exec(dimension) || [])[1] || 'overworld';
    return {
      karte: mapKey, dimension, basis, praefix: dimension.slice(0, Math.max(0, dimension.length - basis.length - 1)),
      nether: inNether, alt: !!(version && !version.current), gemeinschaft: !!KARTE_ID,
    };
  },
  latlng: (x, z) => { const f = inNether ? 8 : 1; return toLatLng(shownMeta(), x * f, z * f); },
  block: worldCoords,
  zeigen: zeigeBlock,
  andereSchliessen: () => { setMembers(false); closeCtx(); },
  allesZeigen,
  neuZeigen: () => applyMap(false),
  // Die Wegpunkte haben sich geaendert: Marker neu, ein offener bleibt offen
  markerNeu: () => {
    const offen = openMarker?.options.markerId;
    renderData();
    if (!markersVisible) map.removeLayer(markerLayerGroup);
    if (!areasVisible) map.removeLayer(areaLayerGroup);
    const m = offen && markerById[offen];
    if (m) { openMarker = m; setMarkerState(m, 'open', true); m.setZIndexOffset(1000); }
    if (membersBox.classList.contains('open')) renderMembers();
  },
  gehe: (karte, wpId) => {
    const m = getMarkers(karte).find((x) => x.wp === wpId);
    if (m) goToMarker(m, karte);
  },
  // Fuer die Suche (karte/suche.js): Basen und Wegpunkte aller Karten, und die Mitgliederliste
  treffer: (q) => searchMarkers(q).map(({ m, k }) => ({ m, k, name: m.title, karte: MAPS[k].name })),
  zeigeTreffer: (t) => goToMarker(t.m, t.k),
  mitglieder: async () => {
    if (!memberData.length) await loadMembers();
    return memberData.filter((x) => !isNomc(x) && !memHidden.has(String(x.id))).map((x) => {
      const name = memMc(x);
      return { name, uuid: memUuid(x), basen: memberBases(name).map((b) => ({ m: b.m, k: b.k })) };
    });
  },
});

// Zum Dorf- oder Schlossplan: Er oeffnet sich direkt hier in der Karte (planfenster.js)
S26PlanFenster.einrichten(map, () => {
  userMovedMap = true;
  closeCtx();
  if (timeline.visible) timeline.hide();
  if (version) selectVersion(versionList().find(e => e.current));
});
function zumPlan(marker) {
  S26PlanFenster.oeffne(marker.options.plan, marker.getLatLng());
}
// Zurueck vom Plan: dort beginnen, wo man war, und wieder auf die ganze Karte hinausfahren
{
  const von = S26Zoom.abholen && S26Zoom.abholen("karte");
  if (!von) S26Zoom.enthuellen?.(map, () => {});
  if (von) setTimeout(() => {
    if (!map.getSize().x) return;
    const meta = shownMeta(), ziel = { c: map.getCenter(), z: map.getZoom() };
    userMovedMap = true;
    map.setView([meta.height - (von.z - meta.z0), von.x - meta.x0], von.zoom, { animate: false });
    S26Zoom.enthuellen(map, () => S26Zoom.fly(map, ziel.c, ziel.z));
  }, 100);
}

// Direktlink von der Mitgliederseite: map.html?base=<Marker-ID> fliegt zu dieser Base und oeffnet sie
{
  const id = new URLSearchParams(location.search).get('base');
  if (id) {
    for (const k of Object.keys(MAPS)) {
      const m = getMarkers(k).find(x => x.id === id);
      if (m) { setTimeout(() => goToMarker(m, k), 400); break; }
    }
  }
}

// Verweis aus der Galerie: ?ort=X,Z zeigt diese Stelle statt des Startausschnitts (Bloecke der Dimension, die der Anker
// am Ende nennt). Gemeinschaftskarten rufen das erst, wenn ihre Angaben vom Server da sind (karte.js).
function zumOrtAusAdresse() {
  const ziel = /^(-?\d{1,8}),(-?\d{1,8})$/.exec(new URLSearchParams(location.search).get('ort') || '');
  if (!ziel) return;
  const x = Number(ziel[1]), z = Number(ziel[2]);
  if (!KARTE_ID && !zeigeBlock(/nether$/.test(ANKER_BEIM_OEFFNEN) ? 'nether' : 'overworld', x, z)) return;
  const f = inNether ? 8 : 1;
  userMovedMap = true;
  map.setView(toLatLng(shownMeta(), x * f, z * f), 1, { animate: false });
}
if (!KARTE_ID) zumOrtAusAdresse();
