// Suche und Mitgliederliste. Teil von map.html (mit den anderen Dateien in seite/ ein gemeinsames Skript: globale Namen).
// Suche (im Mitglieder-Fenster): findet Marker ueber Anzeigename, Titel, Minecraft-Name und Beschreibung (alle Karten)
function searchMarkers(q) {
  q = q.trim().toLowerCase();
  const out = [];
  Object.keys(MAPS).forEach(k => getMarkers(k).forEach(m => {
    if (typeof m.x !== 'number' || typeof m.y !== 'number') return;
    const hay = [m.title, S26Style.markerUsers(m).join(' '), m.description].join(' ').toLowerCase();
    if (!q || hay.includes(q)) out.push({ m, k, starts: (m.title || '').toLowerCase().startsWith(q) || S26Style.markerUsers(m).some(u => u.toLowerCase().startsWith(q)) });
  }));
  return out.sort((a, b) => (b.starts - a.starts) || String(a.m.title).localeCompare(String(b.m.title))).slice(0, 30);
}
function goToMarker(m, k) {
  if (k !== mapKey) { mapKey = k; inNether = false; version = null; applyMap(true); }
  else if (activeSnapshot()) { version = null; applyMap(false); }   // Suche und Mitgliederliste zeigen den aktuellen Stand
  if (!markersVisible) toggleMarkersBtn.click();
  if (!markerShow[markerGroupOf(m)]) setMarkerGroup(markerGroupOf(m), true);
  userMovedMap = true;   // ab hier gilt diese Ansicht, auch wenn sich danach das Fenster aendert
  const marker = markerById[m.id];
  const openIt = () => {
    if (!marker) return;
    closeOpenMarker();
    openMarker = marker;
    setMarkerState(marker, 'open', true);
    marker.setZIndexOffset(1000);
  };
  // sanft hinzoomen/fliegen statt springen, Marker oeffnet sich nach Ankunft
  map.once('moveend', openIt);
  map.flyTo(marker ? marker.getLatLng() : [m.y, m.x], Math.max(map.getZoom(), 0), { duration: 1.4, easeLinearity: 0.25 });
}

// Mitgliederliste: kommt alle paar Minuten frisch vom Discord-Bot (members.json, siehe members_sync.py).
// Der Minecraft-Name ist der Discord-Name, ausser er wurde im Admin anders zugeordnet (members_map.js).
const membersBox = document.getElementById('members-box');
const membersList = document.getElementById('members-list');
const membersSearch = document.getElementById('members-search');
const MEM_GROUPS = [['admin', 'Admin', '#972222'], ['mod', 'Moderator', '#1266d3'], ['support', 'Supporter', '#5297c5'], ['dev', 'Developer', '#660ff1'], ['member', 'Mitglied', '#ffffff']];
let memberData = [];
let openMemberId = null;
const memHidden = new Set((window.S26_MEMBER_HIDDEN || []).map(String));
const memNomc = new Set((window.S26_MEMBER_NOMC || []).map(String));
const isNomc = (mem) => !!mem.nomc || memNomc.has(String(mem.id));
// Name aus dem Admin (members_map.js) hat Vorrang und gilt sofort; sonst der Name aus members.json, zuletzt der Discord-Name
const memOverride = (mem) => String((window.S26_MEMBER_MAP || {})[mem.id] || '').trim();
const memMc = (mem) => isNomc(mem) ? String(mem.name || '') : memOverride(mem) || String(mem.mc || '').trim() || String(mem.name || '').split('|')[0].trim();
// Die UUID in members.json gehoert zum alten Namen: bei geaendertem Namen erst nach dem naechsten Abgleich wieder gueltig
const MEM_UUIDS = window.S26_MEMBER_UUIDS || {};   // Namen -> UUID, vom Admin beim Speichern ermittelt
const memUuid = (mem) => isNomc(mem) ? null : MEM_UUIDS[memMc(mem).toLowerCase()] || (memMc(mem).toLowerCase() === String(mem.mc || '').toLowerCase() ? mem.uuid : null) || null;
function memberBases(name) {
  const n = name.toLowerCase(), out = [];
  Object.keys(MAPS).forEach(k => getMarkers(k).forEach(m => {
    if (typeof m.x === 'number' && typeof m.y === 'number' && S26Style.markerUsers(m).some(u => u.toLowerCase() === n)) out.push({ m, k });
  }));
  return out;
}
// Wer noch einen Marker hat, aber nicht (mehr) in der Mitgliederliste steht: als "Ehemalige" weiter auffindbar.
function ehemalige() {
  const bekannt = new Set(memberData.flatMap(x => [memMc(x), String(x.mc || ''), String(x.name || '').split('|')[0].trim()]).map(n => n.toLowerCase()));
  const namen = new Map();
  Object.keys(MAPS).forEach(k => getMarkers(k).forEach(m => S26Style.markerUsers(m).forEach(u => {
    const n = u.toLowerCase();
    if (!bekannt.has(n) && !namen.has(n)) namen.set(n, u);
  })));
  return [...namen.values()].map(n => ({ id: 'ex-' + n.toLowerCase(), name: n, group: 'ehemalig', nomc: false, ex: true }));
}
const alleLeute = () => memberData.length ? memberData.concat(ehemalige()) : memberData;
function renderMembers() {
  membersList.innerHTML = '';
  const q = membersSearch.value.trim().toLowerCase();
  if (!memberData.length) { membersList.innerHTML = '<div class="mem-empty">Liste wird geladen ...</div>'; return; }
  const leute = alleLeute();
  MEM_GROUPS.concat([['ehemalig', 'Ehemalige', '#8b919c']]).forEach(([g, label, color]) => {
    // Mit Base zuerst, ohne Base unten mit etwas Abstand; jeweils nach Minecraft-Name sortiert
    const list = leute.filter(x => x.group === g && !memHidden.has(String(x.id))).map(x => ({ x, mc: memMc(x) })).filter(({ mc }) => mc)
      .filter(({ x, mc }) => !q || (mc + ' ' + (x.name || '') + ' ' + (x.username || '')).toLowerCase().includes(q))
      .map(e => Object.assign(e, { bases: isNomc(e.x) ? [] : memberBases(e.mc) }))
      .sort((a, b) => ((b.bases.length > 0) - (a.bases.length > 0)) || a.mc.localeCompare(b.mc, 'de', { sensitivity: 'base' }));
    if (!list.length) return;
    const h = document.createElement('div');
    h.className = 'mem-group';
    h.textContent = label + ' (' + list.length + ')';
    membersList.appendChild(h);
    list.forEach(({ x, mc, bases }, idx) => {
      const item = document.createElement('div');
      item.className = 'mem-item' + (x.id === openMemberId ? ' open' : '') + (bases.length ? '' : ' nobase');
      item.dataset.id = x.id;
      if (!bases.length && (idx === 0 || list[idx - 1].bases.length)) { const sh = document.createElement('div'); sh.className = 'mem-sub'; sh.textContent = 'Mitglieder ohne Base'; membersList.appendChild(sh); }
      item.style.setProperty('--gc', color);
      const link = memUuid(x) ? '<a class="mem-link" href="about:blank#' + encodeURIComponent(memUuid(x)) + '" target="_blank" rel="noopener" title="Statistiken von ' + escapeHtml(mc) + '" aria-label="Statistiken von ' + escapeHtml(mc) + '"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14L21 3M21 3h-6M21 3v6M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6"/></svg></a>' : '';
      const dc = !x.discordId ? '' : '<a class="mem-link" href="https://discord.com/users/' + encodeURIComponent(x.discordId) + '" target="_blank" rel="noopener" title="Auf Discord ansehen / anschreiben" aria-label="' + escapeHtml(x.name) + ' auf Discord anschreiben"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg></a>';
      item.innerHTML = '<div class="mem-top"><img class="mem-head" src="https://minotar.net/helm/' + encodeURIComponent(memUuid(x) || (isNomc(x) ? 'MHF_Steve' : mc)) + '/24" width="24" height="24" alt="" loading="lazy" onerror="this.onerror=null;this.src=&#39;https://minotar.net/helm/MHF_Steve/24&#39;"><button type="button" class="mem-name">' + escapeHtml(mc) + '</button>' + dc + link + '</div><div class="mem-detail">' +
        (isNomc(x) ? '' : '<div><span class="lbl">Minecraft:</span> ' + escapeHtml(mc) + '</div>') +
        (!x.discordId ? '' : '<div><span class="lbl">Discord:</span> <a class="mem-dc" href="https://discord.com/users/' + encodeURIComponent(x.discordId) + '" target="_blank" rel="noopener">' + escapeHtml(x.name) + '</a></div>') +
        (bases.length ? '<div><span class="lbl">' + (bases.length > 1 ? 'Basen:' : 'Base:') + '</span></div>' : '<div><span class="lbl">Base:</span> noch keine eingetragen</div>') +
        '</div>';
      item.querySelectorAll('.mem-link, .mem-dc').forEach(a => a.addEventListener('click', (e) => e.stopPropagation()));
      const detail = item.querySelector('.mem-detail');
      bases.forEach(b => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mem-base';
        btn.textContent = b.m.title || 'Base';
        btn.addEventListener('click', (e) => { e.stopPropagation(); goToMarker(b.m, b.k); });
        detail.appendChild(btn);
      });
      item.querySelector('.mem-name').addEventListener('click', () => {
        const wasOpen = x.id === openMemberId;
        membersList.querySelectorAll('.mem-item.open').forEach(el => el.classList.remove('open'));
        openMemberId = wasOpen ? null : x.id;
        if (wasOpen) return;
        item.classList.add('open');
        if (bases.length) {
          const pick = bases[Math.floor(Math.random() * bases.length)];   // mehrere Basen: zufaellige
          goToMarker(pick.m, pick.k);
          if (innerWidth < 700) setMembers(false);                  // am Handy sonst verdeckt die Liste die Karte
        }
      });
      membersList.appendChild(item);
    });
  });
  if (q) {
    const res = searchMarkers(q);
    if (res.length) {
      const h = document.createElement('div');
      h.className = 'mem-group';
      h.textContent = 'Basen (' + res.length + ')';
      membersList.appendChild(h);
      res.forEach(({ m, k }) => {
        const users = S26Style.markerUsers(m).join(', ');
        const sub = [users && users !== m.title ? users : '', k !== mapKey ? MAPS[k].name : ''].filter(Boolean).join(' · ');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mem-result';
        b.innerHTML = escapeHtml(m.title || 'Base') + (sub ? '<span class="sub">' + escapeHtml(sub) + '</span>' : '');
        b.addEventListener('click', () => { goToMarker(m, k); if (innerWidth < 700) setMembers(false); });
        membersList.appendChild(b);
      });
    }
    if (!membersList.children.length) membersList.innerHTML = '<div class="mem-empty">Nichts gefunden</div>';
  }
}
async function loadMembers() {
  try {
    const res = await fetch('members.json?r=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (Array.isArray(data.members)) {
      // Discord-Namen gibt es nur angemeldet; oeffentlich stehen in der Liste nur Minecraft-Namen.
      const A = window.S26Account;
      const discord = A && A.loggedIn ? await A.api('/mitglieder').catch(() => null) : null;
      memberData = data.members.filter(m => m.aktiv !== false).map(m => Object.assign({}, m, discord && discord[m.id]));
      if (membersBox.classList.contains('open')) renderMembers();
    }
  } catch (e) { console.warn('Mitglieder konnten nicht geladen werden', e); }
}
// Aus dem Marker heraus: Liste oeffnen und genau dieses Mitglied aufgeklappt zeigen (ohne die Karte zu bewegen)
async function openMemberByName(name) {
  if (!memberData.length) await loadMembers();
  const n = name.toLowerCase();
  const mem = alleLeute().find(x => memMc(x).toLowerCase() === n);
  if (!mem) return false;
  setMembers(true);
  membersSearch.value = '';
  openMemberId = mem.id;
  renderMembers();
  membersList.querySelector('.mem-item[data-id="' + mem.id + '"]')?.scrollIntoView({ block: 'center' });
  return true;
}
function setMembers(on) {
  if (on) S26Rahmen.schliesse();
  membersBox.classList.toggle('open', on);
  document.body.classList.toggle('members-open', on);
  if (on) { membersSearch.value = ''; renderMembers(); loadMembers(); setTimeout(() => membersSearch.focus(), 60); }   // Cursor steht sofort im Suchfeld
  else membersSearch.blur();
}
document.getElementById('members-btn').addEventListener('click', (e) => { e.stopPropagation(); setMembers(!membersBox.classList.contains('open')); });
membersSearch.addEventListener('input', renderMembers);
membersSearch.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') (membersList.querySelector('.mem-name, .mem-result') || {}).click?.();
});
document.getElementById('members-close').addEventListener('click', () => setMembers(false));
document.querySelectorAll('#members-icons input').forEach(c => {
  c.checked = markerShow[c.dataset.k];
  c.addEventListener('change', () => setMarkerGroup(c.dataset.k, c.checked));
});
L.DomEvent.disableClickPropagation(membersBox);
L.DomEvent.disableScrollPropagation(membersBox);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMembers(false); });
setInterval(loadMembers, 5 * 60 * 1000);
let memAngemeldet = !!window.S26Account?.loggedIn;
addEventListener('s26konto', () => { const jetzt = !!window.S26Account?.loggedIn; if (jetzt !== memAngemeldet) { memAngemeldet = jetzt; loadMembers(); } });
loadMembers();

// Toggle Buttons
const toggleMarkersBtn = document.getElementById('toggle-markers');
const toggleAreasBtn = document.getElementById('toggle-areas');
toggleMarkersBtn.classList.toggle('off', !markersVisible);
toggleAreasBtn.classList.toggle('off', !areasVisible);

toggleMarkersBtn.addEventListener('click', () => {
  markersVisible = !markersVisible;
  if (markersVisible) {
    map.addLayer(markerLayerGroup);
    toggleMarkersBtn.classList.remove('off');
  } else {
    map.removeLayer(markerLayerGroup);
    toggleMarkersBtn.classList.add('off');
    closeOpenMarker();
  }
  umriss?.neu();
});

toggleAreasBtn.addEventListener('click', () => {
  areasVisible = !areasVisible;
  if (!viewingOld) areasPref = areasVisible;
  if (areasVisible) {
    map.addLayer(areaLayerGroup);
    toggleAreasBtn.classList.remove('off');
  } else {
    map.removeLayer(areaLayerGroup);
    toggleAreasBtn.classList.add('off');
  }
});
