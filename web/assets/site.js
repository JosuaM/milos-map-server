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
  if (window.S26Konto) kontoDa();
  else {
    addEventListener('s26kontobereit', kontoDa, { once: true });
    const fehlt = [!('S26_API' in window) && 's26map/config.js', !window.S26Account && 's26map/account.js', 'assets/konto.js'];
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

  function buildTopbar(sideMenu) {
    const topnav = document.getElementById('topnav');
    if (!topnav || !sideMenu) return;
    const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
    const file = (a) => a.getAttribute('href').split(/[?#]/)[0].split('/').pop().toLowerCase();
    const linkAttrs = (a) => `href="${esc(abs(a.getAttribute('href')))}"` + (a.target ? ` target="${esc(a.target)}" rel="noopener"` : '');
    let html = '';

    [...sideMenu.children].forEach((el) => {
      if (el.classList.contains('menu-item')) {
        const active = file(el) === here ? ' active' : '';
        html += `<div class="tn-item"><a class="tn-link${active}" ${linkAttrs(el)}>${esc(el.textContent.trim())}</a></div>`;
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
        html += `<div class="tn-item"><button type="button" class="tn-link${isHere ? ' active' : ''}" aria-haspopup="true" aria-expanded="false">${esc(label)}<span class="tn-caret" aria-hidden="true"></span></button><div class="tn-dd glass">${cols}</div></div>`;
      }
    });
    topnav.innerHTML = html;

    // Touch/Klick: Aufklappmenüs per Klick öffnen, Klick daneben schließt
    topnav.querySelectorAll('.tn-item').forEach((item) => {
      const btn = item.querySelector('button.tn-link');
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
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
    return true;
  }
  if (!tryBuild()) {
    const observer = new MutationObserver(() => { if (tryBuild()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
