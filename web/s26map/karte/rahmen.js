// Reiterleiste, Seitenfeld, Kartenebenen und Rechtsklick-Eintraege der Kartenseite. Die Dateien in karte/ melden sich hier an,
// map.html muss dafuer nicht mehr geaendert werden. Solange sich nichts anmeldet und die Anmeldung aus ist (config.js), ist
// von alledem nichts zu sehen. Wer ein Recht nicht hat, sieht den Eintrag gar nicht.
//
//   S26Rahmen.bereich({ id, name, platz, ab, sichtbar?(), versteckt?, zeige(feld, app) -> { neu?(was), weg?() } | { link(app) })
//       Reiter. platz: Reihenfolge (Wegpunkte 10, Aufgaben 20, Postfach 30, Verwaltung 90). ab: Stufe
//       ("webleser" | "mitglied" | "helfer" | "team" | "besitzer"), weglassen = auch ohne Anmeldung. zeige fuellt das leere
//       Feld beim Oeffnen und nach der Anmeldung neu; neu(was) kommt bei geaenderten Objekten, weg() beim Schliessen.
//       sichtbar(): Reiter nur zeigen, solange es etwas zu zeigen gibt (S26Rahmen.leisteNeu() danach). versteckt: kein
//       Reiter, nur ueber oeffne(id).
//   S26Rahmen.ebene({ id, name?, ab, zeichne(gruppe, app), aus?() }) -> { neu() }
//       Leaflet-Gruppe auf der Karte. Wird geleert und neu gezeichnet bei Kartenwechsel, Dimensionswechsel und neuen Daten.
//       Mit name bekommt sie einen Schalter, oben im Feld des Reiters "reiter" (ohne Angabe im Konto-Feld). Bei alten
//       Kartenstaenden ist sie aus.
//   S26Rahmen.werkzeug({ name, platz, ab, tun(app) })   eigener Knopf in der Leiste (Suche, Zeichnen)
//   S26Rahmen.kontext((ort, app) => [{ name, tun() }])  Eintraege im Rechtsklick-Menue; ort: { x, z, latlng }
//   S26Rahmen.oeffne(id) / schliesse() / stil("name.css")
//
// app: { map, verbindung (S26Verbindung), lage() -> { karte, dimension, basis, praefix, nether, alt, gemeinschaft },
//        latlng(x, z) (Blockkoordinaten der gezeigten Dimension), block(latlng) -> [x, z],
//        markerNeu(), gehe(karte, markerId), treffer(q), zeigeTreffer(t), mitglieder() (alle aus map.html) }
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
    feld.style.top = Math.round(leiste.getBoundingClientRect().bottom + 8) + "px";
  }

  // ---------- Konto ----------
  bereiche.push({
    id: "konto", name: "Konto", versteckt: true,
    zeige(el) {
      const k = window.S26Account;
      if (k?.me) el.append(neu("p", "kr-name", k.me.name));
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

  // ---------- Leiste ----------
  function knopf(text, klasse, tun) {
    const b = neu("button", "kr-reiter" + (klasse ? " " + klasse : ""), text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  }
  function leisteBauen() {
    if (!leiste) return;
    const konto = window.S26Account || { enabled: false };
    const reiter = nachPlatz(bereiche).filter((b) => !b.versteckt);
    const tasten = app ? nachPlatz(werkzeuge) : [];
    const sichtbar = konto.enabled || reiter.length > 0 || tasten.length > 0;
    leiste.hidden = !sichtbar;
    document.body.classList.toggle("hat-reiter", sichtbar);
    leiste.replaceChildren();
    if (!sichtbar) return;
    for (const b of reiter) {
      leiste.append(knopf(b.name, offen === b.id ? "an" : "", () => (offen === b.id ? schliesse() : oeffne(b.id))));
    }
    for (const w of tasten) leiste.append(knopf(w.name, "", () => w.tun(app)));
    if (konto.enabled) {
      const me = konto.me;
      const a = me
        ? knopf("Konto", "kr-konto" + (offen === "konto" ? " an" : ""), () => (offen === "konto" ? schliesse() : oeffne("konto")))
        : knopf("Anmelden", "kr-konto", () => konto.login());
      a.title = me ? "Angemeldet als " + me.name : "Mit Discord anmelden";
      leiste.append(a);
      const hinweis = V.hinweis || (V.zustand.angemeldet && !V.zustand.voll ? "Nur eingetragene Mitglieder sehen die ganze Karte." : "");
      if (me && hinweis) leiste.append(neu("span", "kr-hinweis", hinweis));
    }
  }

  function einrichten(h) {
    haken = h;
    const { andereSchliessen, ...karte } = h;
    app = { ...karte, verbindung: V };
    stil("rahmen.css");
    leiste = neu("nav");
    leiste.id = "kr-leiste";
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
  if (!document.documentElement.classList.contains("verwaltung")) bereiche.push({
    id: "verwaltung", name: "Verwaltung", platz: 90, ab: "team",
    link: () => {
      const id = (/\/([a-z0-9-]+)\/$/.exec(window.S26_GEMEINSCHAFT || "") || [])[1] || "s26";
      return new URL("../verwalten.html" + (id === "s26" ? "" : "?karte=" + encodeURIComponent(id)), ordner).href;
    },
  });
})();
