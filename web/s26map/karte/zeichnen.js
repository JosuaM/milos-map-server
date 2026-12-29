// Zeichnungen (server-karte/OBJEKTE.md, Typ "drawing"): Ebene fuer alle Angemeldeten, Werkzeug fuer Mitglieder mit Stift,
// Linie, Rechteck, Farbe und Loeschen (eigene; Team alle). Geschuetzt: nur im Arbeitsspeicher. Ob es darf, entscheidet der Server.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;

  const FARBEN = [["#ff5555", "Rot"], ["#ffaa00", "Orange"], ["#ffff55", "Gelb"], ["#55ff55", "Grün"], ["#55ffff", "Türkis"], ["#5599ff", "Blau"], ["#ff55ff", "Pink"], ["#ffffff", "Weiß"]];
  const WERKZEUGE = [["freihand", "Stift"], ["linie", "Linie"], ["rechteck", "Rechteck"], ["loeschen", "Löschen"]];
  // Wie in der Mod: gespeichert wird 2, 4 oder 6; auf der Karte ist die Linie dreimal so breit.
  const BREITEN = [[2, "Dünn"], [4, "Mittel"], [6, "Dick"]], FAKTOR = 3, HOECHSTENS = 500;
  const TAKT = 400, JE_STRICH = 1800;   // so oft gehen neue Punkte hinaus; der Server nimmt 2000 je Zeichnung
  const app = () => R.app;
  const el = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const taste = (text, tun, klasse) => {
    const b = el("button", klasse, text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  };

  let werkzeug = "", farbe = FARBEN[0][0], leiste = null, flaeche = null, gewaehlt = "", meldung = "";
  let strich = null, vorschau = null;
  let breite = BREITEN[0][0], gruppeWahl = "", fremde = false;
  const gruppen = () => V.objekte("board").filter((b) => welt() === null || b.welt === welt());
  const meine = (b) => !!V.zustand.uuid && (b.daten.leiter?.id === V.zustand.uuid || (b.daten.mitglieder || []).some((m) => m.id === V.zustand.uuid));
  // Fremde Gruppen sieht auch das Team erst, wenn es sie einschaltet.
  const gezeigt = (o) => {
    if (!o.daten.board) return true;
    const b = V.objekt(o.daten.board);
    return !!b && (meine(b) || (fremde && V.darf("team")));
  };
  const darfLoeschen = (o) => V.darf("team") || (!!V.zustand.uuid && o.erstelltVon?.id === V.zustand.uuid);
  const welt = () => (window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null);

  // ---------- Ebene ----------
  const punkteLatLng = (o) => {
    const p = o.daten.punkte || [];
    if (o.daten.form === "rechteck" && p.length >= 2) {
      const [[x1, z1], [x2, z2]] = p;
      return [[x1, z1], [x2, z1], [x2, z2], [x1, z2], [x1, z1]].map(([x, z]) => app().latlng(x, z));
    }
    return p.map(([x, z]) => app().latlng(x, z));
  };
  const ebene = R.ebene({
    id: "zeichnungen", name: "Zeichnungen", ab: "webleser",
    zeichne(gruppe) {
      const w = welt(), dim = app().lage().basis;
      if (w === undefined) return;
      for (const o of V.objekte("drawing")) {
        if (o.dimension !== dim || (w !== null && o.welt !== w) || !gezeigt(o)) continue;
        const linie = punkteLatLng(o);
        if (!linie.length) continue;
        const wahl = werkzeug === "loeschen" && darfLoeschen(o);
        L.polyline(linie, { color: o.daten.farbe, weight: (o.daten.breite || BREITEN[0][0]) * FAKTOR + (o.id === gewaehlt ? 5 : 0), opacity: 0.9,
          dashArray: o.id === gewaehlt ? "8 8" : null, interactive: false }).addTo(gruppe);
        if (!wahl) continue;
        // Breite unsichtbare Linie darueber: auch mit dem Finger zu treffen.
        L.polyline(linie, { color: "#000", opacity: 0, weight: 22, bubblingMouseEvents: false }).on("click", () => { gewaehlt = o.id; meldung = ""; bauen(); ebene.neu(); }).addTo(gruppe);
      }
    },
  });

  // ---------- Malen ----------
  // Nah herangezoomt kippt Hohes nach aussen (raum.js): die Stelle, die an diesem Bildpunkt zu sehen ist
  const unter = (punkt) => { const wo = app().map.containerPointToLatLng(punkt); return window.S26Bloecke?.treffer(wo) || wo; };
  const bloeckeVon = (liste) => liste.map((p) => app().block(unter(p)).map(Math.round));
  const neueZeichnung = (form, punkte, zustand) => {
    const w = welt();
    if (w === undefined || w === -1) return Promise.reject(new Error("Auf dieser Karte geht das gerade nicht."));
    return V.anfrage({ aktion: "anlegen", typ: "drawing", daten: {
      ...(w === null ? {} : { welt: w }), dimension: app().lage().basis, form, farbe, breite, punkte, zustand, ...(gruppeWahl && V.objekt(gruppeWahl) ? { board: gruppeWahl } : {}) } });
  };

  // Stift: sobald zwei Punkte da sind, gibt es die Zeichnung als "offen" beim Server, neue Punkte gehen im Takt hinterher.
  function livestarten(s) {
    s.live = { gesendet: s.punkte.length, kette: null, takt: 0 };
    s.live.kette = neueZeichnung("freihand", bloeckeVon(s.punkte), "offen").then((a) => (a.ok ? a.objekt : null), () => null);
    s.live.takt = setInterval(() => nachschicken(s, false), TAKT);
  }
  function nachschicken(s, fertig) {
    const l = s.live, neu = s.punkte.slice(l.gesendet, JE_STRICH);
    if (!neu.length && !fertig) return l.kette;
    l.gesendet += neu.length;
    const punkte = neu.length ? bloeckeVon(neu) : [];
    l.kette = l.kette.then(async (o) => {
      if (!o) return null;
      const a = await V.anfrage({ aktion: "fortschreiben", typ: "drawing", objektId: o.id, daten: { punkte, ...(fertig ? { fertig: true } : {}) } });
      return a.ok ? { ...o, rev: a.rev } : null;
    }).catch(() => null);
    return l.kette;
  }
  // Abgebrochener Strich (zweiter Finger): auch beim Server wieder weg.
  function verwerfen(l) {
    clearInterval(l.takt);
    l.kette.then((o) => o && V.anfrage({ aktion: "loeschen", typ: "drawing", objektId: o.id, rev: o.rev })).catch(() => {});
  }

  function abbrechen() {
    if (strich?.live) verwerfen(strich.live);
    strich = null;
    vorschau?.remove();
    vorschau = null;
  }
  const bild = (e) => app().map.mouseEventToContainerPoint(e);
  const ecken = (form, a, b) => (form === "rechteck" ? [a, L.point(b.x, a.y), b, L.point(a.x, b.y), a] : [a, b]);
  function runter(e) {
    if (e.button) return;
    if (strich) return abbrechen();   // zweiter Finger: kein Strich
    e.preventDefault();
    flaeche.setPointerCapture?.(e.pointerId);
    strich = { id: e.pointerId, form: werkzeug, punkte: [bild(e)] };
    vorschau = L.polyline([], { color: farbe, weight: breite * FAKTOR, interactive: false }).addTo(app().map);
  }
  function ziehen(e) {
    if (!strich || e.pointerId !== strich.id) return;
    const p = bild(e), liste = strich.punkte;
    if (strich.form === "freihand") { if (p.distanceTo(liste[liste.length - 1]) >= 3) liste.push(p); }
    else liste[1] = p;
    const zeigen = strich.form === "freihand" || liste.length < 2 ? liste : ecken(strich.form, liste[0], liste[1]);
    vorschau.setLatLngs(zeigen.map(unter));
    // Erst ab ein paar Bildpunkten: ein Antippen oder der Anfang einer Zwei-Finger-Geste soll nichts anlegen.
    if (strich.form === "freihand" && !strich.live && liste.length >= 5) livestarten(strich);
  }
  async function hoch(e) {
    if (!strich || e.pointerId !== strich.id) return;
    const s = strich, { form, punkte } = s;
    strich = null;
    if (s.live) {
      clearInterval(s.live.takt);
      const mein = vorschau;
      vorschau = null;
      const da = await nachschicken(s, true);
      mein?.remove();
      if (!da) { meldung = "Der Strich kam nicht ganz an."; bauen(); }
      return;
    }
    let liste = punkte;
    if (form === "freihand") {
      for (let grob = 1.5; ; grob *= 2) {
        liste = L.LineUtil.simplify(punkte, grob);
        if (liste.length <= HOECHSTENS) break;
      }
    }
    if (liste.length < 2 || (liste.length === 2 && liste[0].distanceTo(liste[1]) < 4)) return abbrechen();
    const bloecke = bloeckeVon(liste), mein = vorschau;
    vorschau = null;
    try {
      const a = await neueZeichnung(form, bloecke, "fertig");
      if (!a.ok) throw new Error(a.fehler === "limit" ? "Zu viele Zeichnungen. Lösche erst eine." : a.fehler === "rate" ? "Zu schnell. Kurz warten." : "Das hat nicht geklappt.");
      meldung = "";
    } catch (x) { meldung = x.message; bauen(); }
    mein?.remove();
  }

  async function loesche() {
    const o = V.objekt(gewaehlt);
    gewaehlt = "";
    if (o) {
      try {
        const a = await V.anfrage({ aktion: "loeschen", typ: "drawing", objektId: o.id, rev: o.rev });
        meldung = a.ok ? "" : "Das hat nicht geklappt.";
      } catch (x) { meldung = x.message; }
    }
    bauen();
    ebene.neu();
  }

  // ---------- Werkzeugleiste ----------
  function nehmen(w) {
    abbrechen();
    werkzeug = w;
    gewaehlt = meldung = "";
    bauen();
    ebene.neu();
  }
  function bauen() {
    if (!leiste) return;
    leiste.replaceChildren();
    for (const [id, name] of WERKZEUGE) leiste.append(taste(name, () => nehmen(werkzeug === id ? "" : id), "zn-taste" + (werkzeug === id ? " an" : "")));
    const farben = el("div", "zn-farben");
    for (const [wert, name] of FARBEN) {
      const b = taste("", () => { farbe = wert; bauen(); }, "zn-farbe" + (farbe === wert ? " an" : ""));
      b.style.background = wert;
      b.setAttribute("aria-label", name);
      b.title = name;
      farben.append(b);
    }
    const dicken = el("div", "zn-farben");
    for (const [wert, name] of BREITEN) {
      const b = taste("", () => { breite = wert; bauen(); }, "zn-dicke" + (breite === wert ? " an" : ""));
      b.setAttribute("aria-label", name);
      b.title = name;
      const linie = el("i");
      linie.style.height = wert * FAKTOR / 2 + 1 + "px";
      b.append(linie);
      dicken.append(b);
    }
    leiste.append(farben, dicken);
    const eigene = gruppen().filter((b) => meine(b) || (fremde && V.darf("team")));
    if (gruppeWahl && !eigene.some((b) => b.id === gruppeWahl)) gruppeWahl = "";
    if (eigene.length) {
      const wahl = el("select", "zn-gruppe");
      wahl.setAttribute("aria-label", "Für wen");
      for (const [wert, name] of [["", "Für alle"], ...eigene.map((b) => [b.id, "Gruppe: " + b.daten.name])]) {
        const o = el("option", "", name);
        o.value = wert;
        wahl.append(o);
      }
      wahl.value = gruppeWahl;
      wahl.addEventListener("change", () => { gruppeWahl = wahl.value; });
      leiste.append(wahl);
    }
    if (V.darf("team") && gruppen().some((b) => !meine(b))) {
      leiste.append(taste("Fremde Gruppen", () => { fremde = !fremde; bauen(); ebene.neu(); }, "zn-taste" + (fremde ? " an" : "")));
    }
    leiste.append(taste("Fertig", ende, "zn-taste zn-fertig"));
    if (gewaehlt) leiste.append(taste("Markierte löschen", loesche, "zn-taste zn-rot"));
    if (meldung) leiste.append(el("span", "zn-meldung", meldung));
    else if (werkzeug === "loeschen" && !gewaehlt) leiste.append(el("span", "zn-meldung", "Zeichnung antippen"));
    // Zum Verschieben der Karte: Werkzeug noch einmal antippen.
    flaeche.hidden = !werkzeug || werkzeug === "loeschen";
  }

  function ende() {
    if (!leiste) return;
    abbrechen();
    leiste.remove();
    flaeche.remove();
    leiste = flaeche = null;
    werkzeug = gewaehlt = meldung = "";
    ebene.neu();
  }

  function beginn() {
    R.schliesse();
    if (leiste) return;
    R.stil("zeichnen.css");
    const karte = app().map;
    flaeche = el("div", "zn-flaeche");
    flaeche.addEventListener("pointerdown", runter);
    flaeche.addEventListener("pointermove", ziehen);
    flaeche.addEventListener("pointerup", hoch);
    flaeche.addEventListener("pointercancel", abbrechen);
    flaeche.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (!strich) karte.setZoomAround(karte.mouseEventToContainerPoint(e), karte.getZoom() + (e.deltaY < 0 ? 0.5 : -0.5));
    }, { passive: false });
    leiste = el("div", "zn-leiste");
    leiste.setAttribute("role", "toolbar");
    leiste.setAttribute("aria-label", "Zeichnen");
    document.body.append(flaeche, leiste);
    nehmen("freihand");
  }

  R.werkzeug({ name: "Zeichnen", sichtbar: () => V.kannSchreiben && V.sicht !== "oeffentlich" && !app().lage().alt, tun: beginn });

  V.beiAenderung((was) => {
    if (was !== "objekte" && !(V.kannSchreiben && V.sicht !== "oeffentlich")) ende();
    else if (gewaehlt && !V.objekt(gewaehlt)) { gewaehlt = ""; bauen(); }
    if (was !== "objekte" && !V.zustand.angemeldet) { fremde = false; gruppeWahl = ""; }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ende(); });
})();
