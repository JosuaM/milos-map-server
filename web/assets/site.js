// Gemeinsame Menüleiste oben für alle Seiten.
// Die Links kommen aus dem Seitenmenü in nav.html (menueLaden unten), damit es nur eine Link-Liste gibt.
(function () {
  if (document.getElementById('topbar')) return;
  // Hauptordner der Webseite (site.js liegt in assets/): alle Links in nav.html sind relativ dazu angegeben,
  // so stimmen sie auf der Startseite und auch auf Seiten in Unterordnern (seiten/, s26map/)
  const root = document.currentScript ? new URL('../', document.currentScript.src).href : '';
  const abs = (h) => { try { return new URL(h, root || location.href).href; } catch (e) { return h; } };
  const KARTENHOST = '', SEITENHOST = '';   // eine Adresse fuer alles
  const aufKarte = !!KARTENHOST && location.hostname === KARTENHOST;
  const inselHost = (h) => !!SEITENHOST && (h === SEITENHOST || h === 'www.' + SEITENHOST || h === KARTENHOST);
  // Von der Karte fuehren die Menuepunkte gleich zur Webseite. Ueber die Weiche dort ginge es nur mit Umleitung.
  const ziel = (h) => aufKarte && !/^[a-z]+:/i.test(h) ? new URL(h, 'https://' + SEITENHOST + '/').href : abs(h);

  // ---------- Uebergaenge: Die neue Seite schiebt sich von der Seite herein, auf der ihr Menuepunkt steht ----------
  // Muss vor dem ersten Zeichnen laufen: Deshalb steht site.js ohne "defer" gleich nach <div id="navMount">.
  // Die Bewegung selbst steht in site.css (@view-transition und html[data-richtung]).
  const rang = (adresse) => {
    const u = new URL(adresse, location.href), p = u.pathname.toLowerCase();
    if (u.hostname.startsWith('karte.') || /\/map(\/|$)/.test(p)) return 1;
    if (/\/mod(\/|$)/.test(p)) return 1.5;
    if (p.includes('/stats')) return 2;
    if (p.includes('/seiten/mitglieder')) return 0.5;
    if (p.includes('/seiten/regeln')) return 4;
    if (p.includes('/seiten/galerie')) return 3;
    if (p.includes('/seiten/')) return 3.1;
    return 0;
  };
  const html = document.documentElement;
  // Zwischen zwei Hosts kann der Browser nicht ueberblenden. Dort merkt sich ein kurzes Cookie, von wo man kommt, und die
  // Seite faehrt selbst herein.
  const keks = /(?:^|; )insel_von=([\d.]+)/.exec(document.cookie);
  if (keks) {
    document.cookie = 'insel_von=; max-age=0; path=/; domain=.' + SEITENHOST + '; SameSite=Lax';
    if (rang(location.href) !== 1) html.dataset.ankunft = rang(location.href) < Number(keks[1]) ? 'zurueck' : 'vor';
  } else if (!('onpagereveal' in window) && document.referrer && new URL(document.referrer).host === location.host) {
    // Browser ohne Ueberblenden zwischen Seiten (Firefox): nur die neue Seite faehrt herein.
    if (rang(document.referrer) !== rang(location.href)) html.dataset.ankunft = rang(location.href) < rang(document.referrer) ? 'zurueck' : 'vor';
  }
  if (html.dataset.ankunft) setTimeout(() => delete html.dataset.ankunft, 700);
  addEventListener('pagereveal', (e) => {
    const vt = e.viewTransition, von = window.navigation?.activation?.from;
    if (!vt) return;
    if (!von?.url) return;
    let d = rang(location.href) - rang(von.url);
    if (!d && new URL(von.url).pathname === location.pathname) { vt.skipTransition(); return; }
    if (!d) d = navigation.activation.navigationType === 'traverse' && navigation.activation.entry.index < von.index ? -1 : 1;
    html.dataset.richtung = d < 0 ? 'zurueck' : 'vor';
    vt.finished.finally(() => delete html.dataset.richtung);
  });
  // Klick auf einen Verweis zum anderen Host: Ein Vorhang faehrt herein (zur Karte ist es schon ihr Ladebild), dann geht es los.
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target === '_blank' || a.hasAttribute('download')) return;
    const u = new URL(a.href, location.href);
    if (u.host === location.host || !inselHost(u.hostname) || !inselHost(location.hostname) || window.top !== window) return;
    e.preventDefault();
    document.cookie = 'insel_von=' + rang(location.href) + '; max-age=20; path=/; domain=.' + SEITENHOST + '; SameSite=Lax';
    const karte = u.hostname === KARTENHOST, v = document.createElement('div');
    v.className = 'vorhang ' + (karte ? 'karten-schleier' : 'seiten-schleier') + ' ' + (rang(u.href) < rang(location.href) ? 'zurueck' : 'vor');
    if (karte) v.innerHTML = window.InselSchleier;
    document.body.appendChild(v);
    setTimeout(() => { location.href = u.href; }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380);
  });
  addEventListener('pageshow', (e) => { if (e.persisted) document.querySelectorAll('.vorhang').forEach((v) => v.remove()); });
  // Inhalt des Ladebilds der Karte; map/index.html traegt denselben gleich im Quelltext.
  window.InselSchleier = '<div class="ks-mitte"><svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/></svg><div class="ks-titel">Karte wird geladen</div><div class="ks-balken"><i></i></div></div>';
  // Das zuletzt gezeigte Hintergrundbild steht sofort da, die Diashow blendet von dort aus weiter.
  try {
    const bild = sessionStorage.getItem('insel_bild'), wand = document.getElementById('wallpaper');
    if (bild && wand) Object.assign(wand.style, { backgroundImage: 'url("' + bild + '")', backgroundSize: 'cover', backgroundPosition: 'center' });
  } catch (e) {}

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
  // data-topbar="platz" oder "overlay" entscheidet sofort; ohne Angabe erst, wenn die Seite ganz gelesen ist.
  const platzMachen = () => { if (document.body.dataset.topbar === 'platz' || (document.body.dataset.topbar !== 'overlay' && !startsWithHero())) document.body.classList.add('has-topbar'); };
  if (document.body.dataset.topbar || document.readyState !== 'loading') platzMachen();
  else if (/\/seiten\//.test(location.pathname)) {} // die Unterseiten beginnen alle mit einem Bild
  else document.addEventListener('DOMContentLoaded', platzMachen);

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  // Impressum, Datenschutz und Videos gehoeren dem Betreiber.

  // Zeichen vor den Menuepunkten, nach ihrer Aufschrift.
  const ZEICHEN = {
    'Startseite': '<path d="M3 11L12 3.5l9 7.5"/><path d="M5.5 9.5v11h13v-11"/><path d="M9.5 20.5v-6h5v6"/>',
    'Karte': '<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
    'Stats': '<path d="M5 20v-8M12 20V4M19 20v-5"/>',
    // Der Fotoapparat wie auf der Karte und in der Mod.
    'Galerie': '<path d="M4 7h3.500L9.500 4.500h5L16.500 7H20a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.500"/>',
    'Regeln': '<path d="M6 3.5h9l3.5 3.5v13.500H6z"/><path d="M9 10h6M9 13.500h6M9 17h4"/>',
    'CastCrafter Server': '<rect x="4" y="4.500" width="16" height="6.500" rx="1.500"/><rect x="4" y="13" width="16" height="6.500" rx="1.500"/><path d="M7.500 7.800h.01M7.500 16.300h.01"/>',
  };
  const zeichen = (name) => ZEICHEN[name]
    ? '<svg class="tn-zeichen" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ZEICHEN[name] + '</svg>'
    : '';

  // Unterseiten: das Bild der Seite bleibt beim Scrollen stehen (site.css), darunter erscheint nichts Graues.
  if (/\/seiten\/(?!galerie)/.test(location.pathname)) document.body.classList.add('festes-bild');

  function buildTopbar(sideMenu) {
    const topnav = document.getElementById('topnav');
    if (!topnav || !sideMenu) return;
    // Dieselbe Seite, mit oder ohne "index.html" und ".html" in der Adresse.
    const seite = (adresse) => { const u = new URL(adresse, location.href); return u.host + u.pathname.toLowerCase().replace(/(index)?\.html$/, ''); };
    const here = aufKarte ? seite('https://' + KARTENHOST + '/') : seite(location.href);
    const file = (a) => seite(ziel(a.getAttribute('href')));
    const linkAttrs = (a) => `href="${esc(ziel(a.getAttribute('href')))}"` + (a.target ? ` target="${esc(a.target)}" rel="noopener"` : '');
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
        // Mit data-seite ist das Menue ein Baum (Aeste untereinander) und seine Aufschrift fuehrt selbst zu einer Seite.
        const baum = !!el.dataset.seite;
        const cols = groups.map(g => `<div class="dd-col">${g.label ? `<div class="dd-label">${esc(g.label)}</div>` : ''}${g.links.map(a => `<a ${linkAttrs(a)}>${esc(a.textContent.trim())}</a>`).join('')}</div>`).join('');
        const label = el.querySelector('span')?.textContent.trim() || '';
        const seiteAttr = baum ? ` data-seite="${esc(ziel(el.dataset.seite))}"` : '';
        html += `<div class="tn-item"><button type="button" class="tn-link${isHere || (baum && seite(ziel(el.dataset.seite)) === here) ? ' active' : ''}"${seiteAttr} aria-haspopup="true" aria-expanded="false">${zeichen(label)}${esc(label)}<span class="tn-caret" aria-hidden="true"></span></button><div class="tn-dd glass${baum ? ' tn-baum' : ''}">${cols}</div></div>`;
      }
    });
    topnav.innerHTML = html;

    // Touch/Klick: Aufklappmenüs per Klick öffnen, Klick daneben schließt
    topnav.querySelectorAll('.tn-item').forEach((item) => {
      const btn = item.querySelector('button.tn-link');
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Mit der Maus klappt "Galerie" schon beim Drueberfahren auf, ein Klick fuehrt zur Diashow. Ohne Maus klappt der
        // erste Tipp auf, der zweite fuehrt hin.
        if (btn.dataset.seite && (matchMedia('(hover: hover)').matches || item.classList.contains('open'))) { location.href = btn.dataset.seite; return; }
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
  function menueLaden() {
    const mount = document.querySelector('#navMount[data-menue]');
    if (!mount) return;
    // Gleich aus dem Gedaechtnis des Browsers, damit die Leiste vom ersten Bild an vollstaendig ist. Frisch geholt wird nebenher.
    let gemerkt = '';
    try { gemerkt = localStorage.getItem('insel_nav') || ''; } catch (e) {}
    if (gemerkt) menueEinbauen(mount, gemerkt);
    fetch(abs('assets/nav.html'), { cache: 'no-cache' }).then((antwort) => {
      if (!antwort.ok) throw new Error('nav.html: ' + antwort.status);
      return antwort.text();
    }).then((text) => {
      try { localStorage.setItem('insel_nav', text); } catch (e) {}
      if (!gemerkt) menueEinbauen(mount, text);
    }).catch((e) => console.warn(e));
  }
  function menueEinbauen(mount, text) {
    mount.innerHTML = text;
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
      const klappen = () => {
        const offen = unter.classList.toggle('open');
        b.classList.toggle('open', offen);
        b.setAttribute('aria-expanded', String(offen));
        unter.setAttribute('aria-hidden', String(!offen));
      };
      b.addEventListener('click', (e) => {
        // "Galerie": nur das Feld mit dem Pfeil klappt auf, die Aufschrift fuehrt zur Seite (Tastatur: Pfeiltasten klappen).
        if (b.dataset.seite && !e.target.closest('.caret-feld')) { stelle(false); location.href = ziel(b.dataset.seite); return; }
        klappen();
      });
      if (b.dataset.seite) b.addEventListener('keydown', (e) => {
        const auf = b.classList.contains('open');
        if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && !auf) { e.preventDefault(); klappen(); }
        else if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && auf) { e.preventDefault(); klappen(); }
      });
    });
  }
  menueLaden();

  // Auf das Seitenmenü aus nav.html warten (menueLaden oder die Seite selbst)
  function tryBuild() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return false;
    // Links des Seitenmenues (Hamburger) auf echte Adressen umstellen, egal in welchem Ordner die Seite liegt
    sideMenu.querySelectorAll('a[href]').forEach((a) => a.setAttribute('href', ziel(a.getAttribute('href'))));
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
