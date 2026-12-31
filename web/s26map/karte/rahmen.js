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
  const strich = (d) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  // Dieselben Zeichen wie in der Mod (Nadel fuer Wegpunkte, Schild fuer die Verwaltung, Fotoapparat fuer Fotos und Galerie).
  const SYMBOLE = {
    konto: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1-4 3.8-6 7.5-6s6.5 2 7.5 6"/>',
    wegpunkte: '<path d="M9 4h6l-1 6 3.5 3.5V15h-11v-1.5L10 10z"/><path d="M12 15v5.5"/>',
    biome: '<path d="M12 21v-6"/><path d="M12 3l5 7h-2.5l3.5 5H6l3.5-5H7z"/>',
    alles: '<path d="M4 9V4h5"/><path d="M15 4h5v5"/><path d="M20 15v5h-5"/><path d="M9 20H4v-5"/><rect x="9" y="9" width="6" height="6"/>',
    aufgaben: '<path d="M4 6.5l1.5 1.5L8.5 5"/><path d="M4 14.5L5.5 16l3-3"/><path d="M12 7h8"/><path d="M12 15h8"/>',
    postfach: '<rect x="3.5" y="6" width="17" height="12" rx="1.5"/><path d="M4 7.5l8 6 8-6"/>',
    verlauf: '<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
    verwaltung: '<path d="M12 3l8 3v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/>',
    Suche: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    Gebiete: '<path d="M5 6l9-2 6 8-4 8-11-3z"/><path d="M4 4h2v4H4zM19 11h2v2h-2z" fill="currentColor"/>',
    Zeichnen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  };
  function taste(id, titel, an, tun) {
    const b = neu("button", "kr-taste" + (an ? " an" : ""));
    b.type = "button";
    b.title = titel;
    b.setAttribute("aria-label", titel);
    b.dataset.id = id;
    b.innerHTML = strich(SYMBOLE[id] || '<circle cx="12" cy="12" r="4"/>');   // feste Zeichen von oben, keine Eingaben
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
