// Eckfeld unten rechts, Seitenfeld, Kartenebenen und Rechtsklick-Eintraege der Kartenseite. Die Dateien in karte/ melden sich hier an,
// map.html muss dafuer nicht mehr geaendert werden. Das Eckfeld sehen nur Angemeldete (angemeldet wird ueber die Menueleiste).
// Wer ein Recht nicht hat, sieht den Eintrag gar nicht.
//
//   S26Rahmen.bereich({ id, name, platz, ab, sichtbar?(), versteckt?, zeige(feld, app) -> { neu?(was), weg?() } | { link(app) })
//       Reiter, im Eckfeld als Symbol (SYMBOLE, nach id). platz: Reihenfolge (Wegpunkte 10, Aufgaben 20, Postfach 30, Verwaltung 90). ab: Stufe
//       ("webleser" | "mitglied" | "helfer" | "team" | "besitzer"), weglassen = auch ohne Anmeldung. zeige fuellt das leere
//       Feld beim Oeffnen und nach der Anmeldung neu; neu(was) kommt bei geaenderten Objekten, weg() beim Schliessen.
//       sichtbar(): Reiter nur zeigen, solange es etwas zu zeigen gibt (S26Rahmen.leisteNeu() danach). versteckt: kein
//       Reiter, nur ueber oeffne(id).
//   S26Rahmen.ebene({ id, name?, ab, zeichne(gruppe, app), aus?() }) -> { neu() }
//       Leaflet-Gruppe auf der Karte. Wird geleert und neu gezeichnet bei Kartenwechsel, Dimensionswechsel und neuen Daten.
//       Mit name bekommt sie einen Schalter, oben im Feld des Reiters "reiter" (ohne Angabe im Konto-Feld). Bei alten
//       Kartenstaenden ist sie aus.
//   S26Rahmen.werkzeug({ name, platz, ab, tun(app) })   eigener Knopf im Eckfeld (Suche, Zeichnen)
//   S26Rahmen.kontext((ort, app) => [{ name, tun() }])  Eintraege im Rechtsklick-Menue; ort: { x, z, latlng }
//   S26Rahmen.oeffne(id) / schliesse() / stil("name.css")
//
// app: { map, verbindung (S26Verbindung), lage() -> { karte, dimension, basis, praefix, nether, alt, gemeinschaft },
//        latlng(x, z) (Blockkoordinaten der gezeigten Dimension), block(latlng) -> [x, z],
//        markerNeu(), gehe(karte, markerId), treffer(q), zeigeTreffer(t), mitglieder(), allesZeigen() (alle aus map.html) }
(function () {
  const ordner = document.currentScript ? document.currentScript.src.replace(/[^/]*$/, "") : "karte/";
  const V = window.S26Verbindung;
  const datenseite = new URL("../../seiten/daten.html", ordner || location.href).href;
  const bereiche = [], ebenen = [], werkzeuge = [], kontexte = [];
  let app = null, haken = null, leiste = null, feld = null, inhalt = null, titel = null, schalterKasten = null;
  let offen = null, ansicht = null, geplant = false;

  const neu = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const darf = (e) => (!e.ab || V.darf(e.ab)) && (!e.sichtbar || !!(app && e.sichtbar()));
  const nachPlatz = (liste) => liste.filter(darf).sort((a, b) => (a.platz || 50) - (b.platz || 50));

  function stil(datei) {
    if (document.querySelector('link[data-karte="' + datei + '"]')) return;
    const l = neu("link");
    l.rel = "stylesheet";
    l.href = ordner + datei;
    l.dataset.karte = datei;
    document.head.append(l);
  }

  // ---------- Ebenen ----------
  // vorgabeAus: die Ebene ist erst an, wenn sie jemand einschaltet.
  const gemerkt = (id, vorgabeAus) => {
    try { const w = localStorage.getItem("s26_ebene_" + id); return vorgabeAus ? w === "an" : w !== "aus"; } catch (e) { return !vorgabeAus; }
  };
  function zeichnen() {
    geplant = false;
    if (!app) return;
    const alt = app.lage().alt;
    for (const e of ebenen) {
      e.gruppe.clearLayers();
      if (alt || !e.an || !darf(e)) { app.map.removeLayer(e.gruppe); e.aus?.(); continue; }
      if (!app.map.hasLayer(e.gruppe)) e.gruppe.addTo(app.map);
      try { e.zeichne(e.gruppe, app); } catch (x) { console.warn(e.id, x); }
    }
  }
  function planen() {
    if (geplant) return;
    geplant = true;
    requestAnimationFrame(zeichnen);
  }

  // ---------- Seitenfeld ----------
  function leeren() {
    if (ansicht?.weg) try { ansicht.weg(); } catch (e) { console.warn(e); }
    ansicht = null;
    inhalt?.replaceChildren();
    schalterKasten?.replaceChildren();
  }
  function schalterBauen() {
    if (!schalterKasten) return;
    schalterKasten.replaceChildren();
    for (const e of ebenen) {
      if (!e.name || (e.reiter || "konto") !== offen || !darf(e)) continue;
      const zeile = neu("label", "kr-schalter"), knopf = neu("input");
      knopf.type = "checkbox";
      knopf.checked = e.an;
      knopf.addEventListener("change", () => {
        e.an = knopf.checked;
        try { localStorage.setItem("s26_ebene_" + e.id, e.an ? "an" : "aus"); } catch (x) {}
        planen();
      });
      zeile.append(neu("span", "", e.name), knopf);
      schalterKasten.append(zeile);
    }
  }
  function fuellen() {
    leeren();
    const b = bereiche.find((x) => x.id === offen);
    if (!b || !darf(b)) return schliesse();
    titel.textContent = b.name;
    schalterBauen();
    try { ansicht = b.zeige(inhalt, app) || null; } catch (e) { console.warn(b.id, e); }
  }
  function schliesse() {
    if (!offen) return;
    leeren();
    offen = null;
    feld.classList.remove("offen");
    document.body.classList.remove("kr-offen");
    leisteBauen();
  }
  function oeffne(id) {
    const b = bereiche.find((x) => x.id === id);
    if (!app || !b || !darf(b)) return;
    if (b.link) { window.open(b.link(app), "_blank", "noopener"); return; }
    haken.andereSchliessen();
    offen = id;
    leisteBauen();
    feld.classList.add("offen");
    document.body.classList.add("kr-offen");
    fuellen();
  }

  // ---------- Konto ----------
  bereiche.push({
    id: "konto", name: "Konto", versteckt: true,
    zeige(el) {
      const k = window.S26Account;
      if (k?.me) el.append(neu("p", "kr-name", k.me.name));
      const hinweis = V.hinweis || (V.zustand.angemeldet && !V.zustand.voll ? "Nur eingetragene Mitglieder sehen die ganze Karte." : "");
      if (hinweis) el.append(neu("p", "kr-hinweis", hinweis));
      const a = neu("a", "kr-knopf kr-daten", "Deine Daten");
      a.href = datenseite;
      a.target = "_blank";
      a.rel = "noopener";
      el.append(a);
      if (k?.me) {
        const b = neu("button", "kr-knopf", "Abmelden");
        b.type = "button";
        b.addEventListener("click", () => { schliesse(); k.logout(); });
        el.append(b);
      }
    },
  });

  // ---------- Eckfeld unten rechts (nur angemeldet) ----------
  const zeichen = (d) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + d + "</svg>";
  // Material Design Icons, dieselben wie in der Mod (tools/karte/symbole.mjs)
  const SYMBOLE = {
    konto: '<path d="M12,4A4,4 0 0,1 16,8A4,4 0 0,1 12,12A4,4 0 0,1 8,8A4,4 0 0,1 12,4M12,14C16.42,14 20,15.79 20,18V20H4V18C4,15.79 7.58,14 12,14Z"/>',
    wegpunkte: '<path d="M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12M8.8,14L10,12.8V4H14V12.8L15.2,14H8.8Z"/>',
    biome: '<path d="M17.9,17.39C17.64,16.59 16.89,16 16,16H15V13A1,1 0 0,0 14,12H8V10H10A1,1 0 0,0 11,9V7H13A2,2 0 0,0 15,5V4.59C17.93,5.77 20,8.64 20,12C20,14.08 19.2,15.97 17.9,17.39M11,19.93C7.05,19.44 4,16.08 4,12C4,11.38 4.08,10.78 4.21,10.21L9,15V16A2,2 0 0,0 11,18M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2Z"/>',
    alles: '<path d="M17 4H20C21.1 4 22 4.9 22 6V8H20V6H17V4M4 8V6H7V4H4C2.9 4 2 4.9 2 6V8H4M20 16V18H17V20H20C21.1 20 22 19.1 22 18V16H20M7 18H4V16H2V18C2 19.1 2.9 20 4 20H7V18M16 10V14H8V10H16M18 8H6V16H18V8Z"/>',
    aufgaben: '<path d="M3,5H9V11H3V5M5,7V9H7V7H5M11,7H21V9H11V7M11,15H21V17H11V15M5,20L1.5,16.5L2.91,15.09L5,17.17L9.59,12.59L11,14L5,20Z"/>',
    postfach: '<path d="M2,4H22V20H2V4M4,8V9L12,14L20,9V6L12,11L4,6V8Z"/>',
    verlauf: '<path d="M13.5,8H12V13L16.28,15.54L17,14.33L13.5,12.25V8M13,3A9,9 0 0,0 4,12H1L4.96,16.03L9,12H6A7,7 0 0,1 13,5A7,7 0 0,1 20,12A7,7 0 0,1 13,19C11.07,19 9.32,18.21 8.06,16.94L6.64,18.36C8.27,20 10.5,21 13,21A9,9 0 0,0 22,12A9,9 0 0,0 13,3"/>',
    verwaltung: '<path d="M10,17L6,13L7.41,11.59L10,14.17L16.59,7.58L18,9M12,1L3,5V11C3,16.55 6.84,21.74 12,23C17.16,21.74 21,16.55 21,11V5L12,1Z"/>',
    Suche: '<path d="M9.5,3A6.5,6.5 0 0,1 16,9.5C16,11.11 15.41,12.59 14.44,13.73L14.71,14H15.5L20.5,19L19,20.5L14,15.5V14.71L13.73,14.44C12.59,15.41 11.11,16 9.5,16A6.5,6.5 0 0,1 3,9.5A6.5,6.5 0 0,1 9.5,3M9.5,5C7,5 5,7 5,9.5C5,12 7,14 9.5,14C12,14 14,12 14,9.5C14,7 12,5 9.5,5Z"/>',
    Zeichnen: '<path d="M20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18,2.9 17.35,2.9 16.96,3.29L15.12,5.12L18.87,8.87M3,17.25V21H6.75L17.81,9.93L14.06,6.18L3,17.25Z"/>',
  };
  function taste(id, titel, an, tun) {
    const b = neu("button", "kr-taste" + (an ? " an" : ""));
    b.type = "button";
    b.title = titel;
    b.setAttribute("aria-label", titel);
    b.dataset.id = id;
    b.innerHTML = zeichen(SYMBOLE[id] || '<path d="M3,10H7V14H3V10M10,10H14V14H10V10M17,10H21V14H17V10Z"/>');   // feste Zeichen von oben, keine Eingaben
    b.addEventListener("click", () => tun(b));
    return b;
  }
  const umschalten = (id) => (offen === id ? schliesse() : oeffne(id));
  function leisteBauen() {
    if (!leiste) return;
    const me = window.S26Account?.enabled ? window.S26Account.me : null;
    // Ohne Anmeldung steht hier nur der Weg dorthin, alles andere erst danach.
    leiste.hidden = !window.S26Account?.enabled;
    leiste.replaceChildren();
    if (leiste.hidden) return;
    window.dispatchEvent(new Event("s26-eck"));
    // Konto (ganz rechts): das Fenster aus assets/konto.js, ohne das das eigene Seitenfeld
    const kontoTaste = (taste("konto", me ? "Konto (" + me.name + ")" : "Anmelden", offen === "konto", (b) => {
      if (window.S26Konto?.oeffne) { schliesse(); window.S26Konto.oeffne(b); } else if (me) umschalten("konto"); else window.S26Account.login();
    }));
    for (const e of eintraege()) {
      const t = taste(e.id, e.titel, e.an, () => eckTun(e.id));
      if (e.zahl) t.append(neu("span", "kr-zahl", e.zahl));
      leiste.append(t);
    }
    leiste.append(kontoTaste);
  }
  // Von links: alles Weitere, dann Wegpunkte, Aufgaben, Biome (das Konto steht rechts daneben).
  const HAUPT = ["wegpunkte", "aufgaben", "biome"];
  function eintraege() {
    if (!window.S26Account?.me) return [];
    const aus = nachPlatz(bereiche).filter((b) => !b.versteckt).map((b) => {
      const zahl = /\s*\((\d+)\)$/.exec(b.name);   // z. B. ungelesene Nachrichten
      return { id: b.id, titel: b.id === "biome" ? "Biome suchen" : zahl ? b.name.slice(0, zahl.index) : b.name, zahl: zahl?.[1] || "", an: offen === b.id };
    });
    if (app) for (const w of nachPlatz(werkzeuge)) aus.push({ id: w.name, titel: w.name, zahl: "", an: false });
    return aus.sort((a, b) => HAUPT.indexOf(a.id) - HAUPT.indexOf(b.id));
  }
  function eckTun(id) {
    const w = werkzeuge.find((x) => x.name === id);
    if (w) { if (app) w.tun(app); } else umschalten(id);
  }

  function einrichten(h) {
    haken = h;
    const { andereSchliessen, ...karte } = h;
    app = { ...karte, verbindung: V };
    stil("rahmen.css?v=3");
    leiste = neu("nav");
    leiste.id = "kr-eck";
    leiste.setAttribute("aria-label", "Bereiche der Karte");
    leiste.hidden = true;
    feld = neu("aside");
    feld.id = "kr-feld";
    const kopf = neu("div", "kr-kopf"), x = neu("button", "kr-zu", "×");
    x.type = "button";
    x.setAttribute("aria-label", "Schließen");
    x.addEventListener("click", schliesse);
    titel = neu("h2");
    kopf.append(titel, x);
    inhalt = neu("div", "kr-inhalt");
    schalterKasten = neu("div", "kr-schalterkasten");
    feld.append(kopf, schalterKasten, inhalt);
    document.body.append(leiste, feld);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") schliesse(); });
    V.beiAenderung((was) => {
      if (was === "objekte") { planen(); schalterBauen(); ansicht?.neu?.(was); return; }
      zeichnen();   // sofort, nicht erst beim naechsten Bild: nach dem Abmelden darf nichts Geschuetztes stehen bleiben
      leisteBauen();
      if (offen) fuellen();   // Anmeldung oder Sicht anders: nichts vom alten Stand stehen lassen
    });
    for (const e of ebenen) e.gruppe = L.layerGroup();
    leisteBauen();
    planen();
  }

  window.S26Rahmen = {
    einrichten,
    bereich(b) { bereiche.push(b); leisteBauen(); },
    ebene(e) {
      const eintrag = { ...e, an: !e.name || gemerkt(e.id, e.vorgabeAus), gruppe: app ? L.layerGroup() : null };
      ebenen.push(eintrag);
      leisteBauen();
      planen();
      return { neu: planen };
    },
    werkzeug(w) { werkzeuge.push(w); leisteBauen(); },
    kontext(fn) { kontexte.push(fn); },
    oeffne, schliesse, stil, datenseite,
    // ---- fuer die untere Leiste von karte.example.org ----
    eck: () => (window.S26Account?.enabled ? eintraege() : null),
    eckTun,
    schalter: (reiter) => ebenen.filter((e) => e.name && e.reiter === reiter && darf(e)).map((e) => ({ id: e.id, name: e.name, an: e.an })),
    schalten(id, an) {
      const e = ebenen.find((x) => x.id === id);
      if (!e) return;
      e.an = an;
      try { localStorage.setItem("s26_ebene_" + e.id, an ? "an" : "aus"); } catch (x) {}
      planen();
    },
    get app() { return app; },
    leisteNeu: leisteBauen,
    // ---- von map.html ----
    ansichtGeaendert() { planen(); leisteBauen(); },
    kontoGeaendert() { V.konto(); leisteBauen(); if (offen) fuellen(); },
    // Fuellt das Rechtsklick-Menue um die angemeldeten Eintraege.
    kontextFuellen(menue, latlng, schliessen) {
      menue.querySelectorAll(".kr-eintrag").forEach((e) => e.remove());
      if (!app) return;
      const [x, z] = app.block(latlng), ort = { x, z, latlng };
      for (const fn of kontexte) {
        for (const e of fn(ort, app) || []) {
          const b = neu("button", "kr-eintrag", e.name);
          b.type = "button";
          b.addEventListener("click", () => { schliessen(); e.tun(); });
          menue.append(b);
        }
      }
    },
  };

  // Die Verwaltung ist eine eigene Seite (verwalten.html); hier nur der Weg dorthin fuers Team.
  if (!/[?&]verwaltung\b/.test(location.search)) bereiche.push({
    id: "verwaltung", name: "Verwaltung", platz: 90, ab: "team",
    link: () => {
      const id = (/\/([a-z0-9-]+)\/$/.exec(window.S26_GEMEINSCHAFT || "") || [])[1] || "s26";
      return new URL("../verwalten.html" + (id === "s26" ? "" : "?karte=" + encodeURIComponent(id)), ordner).href;
    },
  });
})();
