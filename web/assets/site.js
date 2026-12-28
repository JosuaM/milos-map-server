// Gemeinsame Menüleiste oben für alle Seiten.
// Die Links kommen aus dem Seitenmenü in nav.html (menueLaden unten), damit es nur eine Link-Liste gibt.
(function () {
  if (document.getElementById('topbar')) return;
  // Hauptordner der Webseite (site.js liegt in assets/): alle Links in nav.html sind relativ dazu angegeben,
  // so stimmen sie auf der Startseite und auch auf Seiten in Unterordnern (seiten/, s26map/)
  const root = document.currentScript ? new URL('../', document.currentScript.src).href : '';
  const abs = (h) => { try { return new URL(h, root || location.href).href; } catch (e) { return h; } };

  // Tab-Symbol: dasselbe Logo wie in der Menüleiste
  if (!document.querySelector('link[rel~="icon"]')) {
    const fav = document.createElement('link');
    fav.rel = 'icon';
    fav.type = 'image/svg+xml';
    fav.href = abs('assets/favicon.svg');
    document.head.appendChild(fav);
  }

  // Leiste einfügen
  const header = document.createElement('header');
  header.id = 'topbar';
  header.className = 'glass';
  header.innerHTML =
    '<div class="topbar-inner">' +
      '<a class="brand" href="' + abs('index.html') + '"><img src="' + abs('assets/favicon.svg') + '" alt="" /> ' + String(window.S26_INSTALLATION?.name || 'Karte').replace(/[&<>"]/g, '') + '</a>' +
      '<nav id="topnav" class="topnav" aria-label="Hauptnavigation"></nav>' +
      '<button type="button" id="topKonto" class="top-konto" aria-label="Konto" aria-haspopup="dialog" aria-expanded="false"></button>' +
    '</div>';
  document.body.insertBefore(header, document.body.firstChild);
  // Konto oben rechts: Anmelden, Profil und Statistik (konto.js). Was die Seite noch nicht selbst laedt, kommt hier dazu.
  const kontoDa = () => window.S26Konto.knopf(document.getElementById('topKonto'));
  try {
    const me = /(?:^|; )s26_login=|^/.test(document.cookie) && localStorage.getItem('s26_login') && JSON.parse(localStorage.getItem('s26_me') || 'null')?.me;
    const wer = me && (me.uuid || me.mc), knopf = document.getElementById('topKonto');
    if (wer && knopf && !knopf.firstChild) knopf.innerHTML = '<img class="sk-kopfbild" style="width:32px;height:32px;border-radius:6px;image-rendering:pixelated" alt="" src="https://minotar.net/helm/' + encodeURIComponent(wer) + '/64">';
  } catch (e) {}
  if (window.S26Konto) kontoDa();
  else {
    addEventListener('s26kontobereit', kontoDa, { once: true });
    const fehlt = [!('S26_API' in window) && 's26map/config.js', !window.S26Account && 's26map/account.js', 'assets/konto.js?v=10'];
    for (const pfad of fehlt.filter(Boolean)) {
      const s = document.createElement('script');
      s.src = abs(pfad);
      s.async = false;   // in dieser Reihenfolge ausfuehren
      document.head.appendChild(s);
    }
  }

  // Beginnt die Seite mit einem (fast) bildschirmfuellenden Bild, liegt die Leiste darueber, sonst bekommt die Seite oben Platz.
  function startsWithHero() {
    const skip = new Set(['SCRIPT', 'STYLE', 'LINK', 'HEADER', 'NAV']);
    for (const el of document.body.children) {
      if (skip.has(el.tagName) || el.id === 'navMount') continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.position === 'absolute' || cs.display === 'none') continue;
      const h = el.getBoundingClientRect().height;
      if (h < 5) continue;
      return h >= innerHeight * 0.85;
    }
    return false;
  }
  const overlay = document.body.dataset.topbar === 'overlay' || startsWithHero();
  if (!overlay) document.body.classList.add('has-topbar');

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  // Zeichen vor den Menuepunkten, nach ihrer Aufschrift.
  const ZEICHEN = {
    'Startseite': '<path d="M3 11L12 3.5l9 7.5"/><path d="M5.5 9.5v11h13v-11"/><path d="M9.5 20.5v-6h5v6"/>',
    'Karte': '<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
    'Stats': '<path d="M5 20v-8M12 20V4M19 20v-5"/>',
    'Galerie': '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 17l4.5-4.5 3.5 3.5 2.5-2.5 4 4"/>',
    'Regeln': '<path d="M6 3.5h9l3.5 3.5v13.500H6z"/><path d="M9 10h6M9 13.500h6M9 17h4"/>',
    'CastCrafter Server': '<rect x="4" y="4.500" width="16" height="6.500" rx="1.500"/><rect x="4" y="13" width="16" height="6.500" rx="1.500"/><path d="M7.500 7.800h.01M7.500 16.300h.01"/>',
  };
  const zeichen = (name) => ZEICHEN[name]
    ? '<svg class="tn-zeichen" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ZEICHEN[name] + '</svg>'
    : '';

  // Unterseiten: das Bild der Seite bleibt beim Scrollen stehen (site.css), darunter erscheint nichts Graues.
  if (/\/seiten\/(?!galerie)/.test(location.pathname)) document.addEventListener('DOMContentLoaded', () => document.body.classList.add('festes-bild'));

  function buildTopbar(sideMenu) {
    const topnav = document.getElementById('topnav');
    if (!topnav || !sideMenu) return;
    // Dieselbe Seite, mit oder ohne "index.html" und ".html" in der Adresse.
    const seite = (adresse) => { const u = new URL(adresse, location.href); return u.host + u.pathname.toLowerCase().replace(/(index)?\.html$/, ''); };
    const here = seite(location.href);
    const file = (a) => seite(abs(a.getAttribute('href')));
    const linkAttrs = (a) => `href="${esc(abs(a.getAttribute('href')))}"` + (a.target ? ` target="${esc(a.target)}" rel="noopener"` : '');
    let html = '';

    [...sideMenu.children].forEach((el) => {
      if (el.classList.contains('menu-item')) {
        const active = file(el) === here ? ' active' : '';
        html += `<div class="tn-item"><a class="tn-link${active}" ${linkAttrs(el)}>${zeichen(el.textContent.trim())}${esc(el.textContent.trim())}</a></div>`;
      } else if (el.classList.contains('menu-toggle')) {
        const sub = document.getElementById(el.dataset.target);
        if (!sub) return;
        const groups = [];
        const loose = [];
        [...sub.children].forEach((c) => {
          if (c.tagName === 'A') loose.push(c);
          else if (c.classList.contains('menu-toggle')) {
            const nested = document.getElementById(c.dataset.target);
            if (nested) groups.push({ label: c.querySelector('span')?.textContent.trim() || '', links: [...nested.children].filter(x => x.tagName === 'A') });
          }
        });
        if (loose.length) groups.unshift({ label: '', links: loose });
        // Menüpunkt "aktiv", wenn eine Unterseite geöffnet ist
        const isHere = groups.some(g => g.links.some(a => file(a) === here));
        const cols = groups.map(g => `<div class="dd-col">${g.label ? `<div class="dd-label">${esc(g.label)}</div>` : ''}${g.links.map(a => `<a ${linkAttrs(a)}>${esc(a.textContent.trim())}</a>`).join('')}</div>`).join('');
        const label = el.querySelector('span')?.textContent.trim() || '';
        html += `<div class="tn-item"><button type="button" class="tn-link${isHere ? ' active' : ''}" aria-haspopup="true" aria-expanded="false">${zeichen(label)}${esc(label)}<span class="tn-caret" aria-hidden="true"></span></button><div class="tn-dd glass">${cols}</div></div>`;
      }
    });
    topnav.innerHTML = html;

    // Touch/Klick: Aufklappmenüs per Klick öffnen, Klick daneben schließt
    topnav.querySelectorAll('.tn-item').forEach((item) => {
      const btn = item.querySelector('button.tn-link');
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Mit der Maus klappt "Galerie" schon beim Drueberfahren auf, ein Klick fuehrt zur Uebersicht.
        if (btn.textContent.trim() === 'Galerie' && matchMedia('(hover: hover)').matches) { location.href = abs('seiten/galerie.html'); return; }
        const open = !item.classList.contains('open');
        topnav.querySelectorAll('.tn-item.open').forEach(x => x.classList.remove('open'));
        item.classList.toggle('open', open);
        btn.setAttribute('aria-expanded', String(open));
      });
    });
    document.addEventListener('click', () => topnav.querySelectorAll('.tn-item.open').forEach(x => x.classList.remove('open')));
  }

  // Das Seitenmenü (Hamburger) aus nav.html holen und bedienbar machen,
  // auf Seiten mit <div id="navMount" data-menue>.
  async function menueLaden() {
    const mount = document.querySelector('#navMount[data-menue]');
    if (!mount) return;
    try {
      const antwort = await fetch(abs('assets/nav.html'), { cache: 'no-store' });
      if (!antwort.ok) throw new Error('nav.html: ' + antwort.status);
      mount.innerHTML = await antwort.text();
    } catch (e) { console.warn(e); return; }
    const el = (id) => document.getElementById(id);
    const knopf = el('hamburger'), menue = el('sideMenu'), hinten = el('menuBackdrop');
    const stelle = (offen) => {
      menue.classList.toggle('open', offen);
      hinten.classList.toggle('open', offen);
      knopf.setAttribute('aria-expanded', String(offen));
      knopf.style.display = offen ? 'none' : '';
      document.body.style.overflow = offen ? 'hidden' : '';
    };
    knopf.addEventListener('click', () => stelle(true));
    hinten.addEventListener('click', () => stelle(false));
    el('menuClose').addEventListener('click', () => stelle(false));
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && menue.classList.contains('open')) stelle(false); });
    menue.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => stelle(false)));
    menue.querySelectorAll('.menu-toggle').forEach((b) => {
      const unter = el(b.dataset.target);
      if (!unter) return;
      b.addEventListener('click', () => {
        const offen = unter.classList.toggle('open');
        b.classList.toggle('open', offen);
        b.setAttribute('aria-expanded', String(offen));
        unter.setAttribute('aria-hidden', String(!offen));
      });
    });
  }
  menueLaden();

  // Auf das Seitenmenü aus nav.html warten (menueLaden oder die Seite selbst)
  function tryBuild() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return false;
    // Links des Seitenmenues (Hamburger) auf echte Adressen umstellen, egal in welchem Ordner die Seite liegt
    sideMenu.querySelectorAll('a[href]').forEach((a) => a.setAttribute('href', abs(a.getAttribute('href'))));
    buildTopbar(sideMenu);
    sideMenu.querySelectorAll(':scope > .menu-item').forEach((a) => { if (!a.querySelector('svg')) a.insertAdjacentHTML('afterbegin', zeichen(a.textContent.trim())); });
    sideMenu.querySelectorAll(':scope > .menu-toggle > span:first-child').forEach((s) => { if (!s.querySelector('svg')) s.insertAdjacentHTML('afterbegin', zeichen(s.textContent.trim())); });
    return true;
  }
  if (!tryBuild()) {
    const observer = new MutationObserver(() => { if (tryBuild()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
