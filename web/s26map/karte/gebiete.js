// Gebiete (server-karte/OBJEKTE.md, Typ "area"): Ebene fuer alle (oeffentliche auch ohne Anmeldung), Werkzeug fuer Mitglieder.
// Gezeigt werden die freien Flaechen; der Dorfplan und der Schlossplan haben ihre eigene Ansicht (planquelle.js), die
// Projektflaechen sind die oeffentlichen Gebiete der Karte. Ein- und ausgeblendet wird mit dem Knopf "Bereiche".
// Ein Gebiet sind Ringe aus Blockecken. Wer was darf, entscheidet der Server; hier wird nur gezeigt, was er annehmen wuerde.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  V.oeffentlicheObjekte();

  const FARBEN = [["#ff5555", "Rot"], ["#ffaa00", "Orange"], ["#ffff55", "Gelb"], ["#55ff55", "Grün"], ["#55ffff", "Türkis"], ["#5599ff", "Blau"], ["#ff55ff", "Pink"], ["#ffffff", "Weiß"]];
  const ECKEN_MAX = 1500;
  const app = () => R.app;
  const el = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const taste = (text, tun, klasse) => {
    const b = el("button", klasse || "zn-taste", text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  };
  const welt = () => (window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null);
  const hier = (o) => {
    const w = welt();
    return w !== undefined && o.dimension === app().lage().basis && (w === null || o.welt === w);
  };
  const gruppen = () => V.objekte("board").filter((b) => welt() === null || b.welt === welt());
  const meine = (b) => !!V.zustand.uuid && (b.daten.leiter?.id === V.zustand.uuid || (b.daten.mitglieder || []).some((m) => m.id === V.zustand.uuid));
  const eigen = (o) => !!V.zustand.uuid && o.erstelltVon?.id === V.zustand.uuid;
  const darfAendern = (o) => V.darf("team") || eigen(o);
  const darfFormen = (o) => darfAendern(o) || (!!V.zustand.uuid && o.daten.zugewiesen?.id === V.zustand.uuid);
  const latlng = (ring) => ring.map(([x, z]) => app().latlng(x, z));
  const block = (wo) => app().block(window.S26Bloecke?.treffer(wo) || wo).map(Math.round);

  let zauber = false, stufe = 1, sucht = false, an = false, gewaehlt = "", neuePunkte = null, leiste = null, meldung = "", farbe = FARBEN[3][0], sehen = "", personen = null;
  let griffe = null, vorschau = null, gehalten = null;   // gehalten: neue Form, bis der Server antwortet

  // Frei ist, was weder zum Dorfplan gehoert noch Projektflaeche ist (auch mit der Form "haus", "feld" usw.).
  const freie = () => V.objekte("area").filter((o) => !o.daten.plan && o.daten.art !== "projekt");
  const bereicheAn = () => typeof areasVisible === "undefined" || areasVisible;   // seite/daten.js
  const ringe = (o) => (gehalten?.id === o.id ? gehalten.ringe : o.daten.ringe);

  // ---------- Ebene ----------
  const flaeche = (ring) => Math.abs(ring.reduce((a, [x, z], i) => { const [u, v] = ring[(i + ring.length - 1) % ring.length]; return a + u * z - x * v; }, 0));
  function mitte(alle) {
    const ring = alle.reduce((a, b) => (flaeche(b) > flaeche(a) ? b : a));
    return [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
  }
  // Ein Gebiet kann zu einem Set gehoeren (Kategorie): Ohne eigene Farbe gilt die des Sets, dazu dessen Linie und Staerke.
  const setVon = (o) => (o.daten.set ? V.objekte("waypoint_set").find((s) => s.id === o.daten.set) : null);
  const farbeVon = (o) => o.daten.farbe || setVon(o)?.daten.farbe || "#ffaa00";
  const STRICHE = { voll: null, gestrichelt: "10 8", gepunktet: "1 7" };   // schraffiert: wie ohne Angabe
  function linie(o, stil) {
    const d = setVon(o)?.daten || {};
    const aus = { ...stil, ...(d.staerke ? { weight: d.staerke } : {}) };
    if (d.linienart in STRICHE) Object.assign(aus, { dashArray: STRICHE[d.linienart], lineCap: d.linienart === "gepunktet" ? "round" : "butt" });
    return aus;
  }
  // "Anna, Ben, Cem +2"
  function leute(o) {
    const alle = (o.daten.mitglieder || []).map((m) => m.name);
    return alle.slice(0, 3).join(", ") + (alle.length > 3 ? ` +${alle.length - 3}` : "");
  }
  function schild(o) {
    const d = el("div", "gb-schild");
    d.append(el("b", "", o.daten.name));
    if (o.daten.zugewiesen?.name) {
      const wem = el("span", "", o.daten.zugewiesen.name);
      wem.style.color = farbeVon(o);
      d.append(wem);
    }
    if (o.daten.mitglieder?.length) d.append(el("span", "", leute(o)));
    return d;
  }
  // Ausserhalb des Werkzeugs: nur die Grenze wie eine Landesgrenze, nicht anklickbar, der Name in der Mitte.
  function ansehen(gruppe, o, alle) {
    const rand = S26Style.areaBorder(farbeVon(o));
    for (const stil of [rand.halo, linie(o, rand.line)]) L.polygon(alle.map(latlng), stil).addTo(gruppe);
    const note = [o.daten.zugewiesen?.name, leute(o)].filter(Boolean).join(" · ");
    const html = `<div class="area-label">${createAreaTooltip({ name: o.daten.name, note, color: farbeVon(o) })}</div>`;
    L.marker(app().latlng(...mitte(alle)), { interactive: false, keyboard: false, zIndexOffset: -500, icon: L.divIcon({ className: "area-icon", iconSize: [0, 0], html }) }).addTo(gruppe);
  }
  const ebene = R.ebene({
    id: "gebiete",
    zeichne(gruppe) {
      R.stil("gebiete.css");
      griffe = null;
      if (welt() === undefined || (!an && !bereicheAn())) return;
      for (const o of freie()) {
        if (!hier(o)) continue;
        const alle = ringe(o), wahl = an && o.id === gewaehlt;
        if (!an) { ansehen(gruppe, o, alle); continue; }
        const form = L.polygon(alle.map(latlng), linie(o, { color: farbeVon(o), weight: wahl ? 4 : 2, fillOpacity: wahl ? 0.3 : 0.14, interactive: !neuePunkte && !zauber, bubblingMouseEvents: false }));
        form.on("click", () => { gewaehlt = o.id; meldung = ""; bauen(); ebene.neu(); });
        form.addTo(gruppe);
        L.marker(app().latlng(...mitte(alle)), { interactive: false, keyboard: false, icon: L.divIcon({ className: "gb-anker", iconSize: [0, 0], html: schild(o) }) }).addTo(gruppe);
        if (wahl && darfFormen(o)) griffeBauen(gruppe, o, alle, form);
      }
    },
    aus() { griffe = null; },
  });

  // Ecken zum Ziehen; kleine Punkte in der Kantenmitte fuegen eine ein, Doppelklick oder Rechtsklick nimmt eine weg.
  function griffeBauen(gruppe, o, alle, form) {
    const kopie = alle.map((r) => r.map((p) => [...p]));
    const punkt = (wo, klasse) => L.marker(app().latlng(...wo), { draggable: true, keyboard: false, icon: L.divIcon({ className: klasse, iconSize: [16, 16] }) }).addTo(gruppe);
    griffe = kopie;
    kopie.forEach((ring, r) => ring.forEach((p, i) => {
      const ecke = punkt(p, "gb-ecke");
      ecke.on("drag", () => { ring[i] = block(ecke.getLatLng()); form.setLatLngs(kopie.map(latlng)); });
      ecke.on("dragend", () => speichernForm(o, kopie));
      const weg = () => { if (ring.length > 3) { ring.splice(i, 1); speichernForm(o, kopie); } };
      ecke.on("contextmenu", weg).on("dblclick", weg);
      const q = ring[(i + 1) % ring.length];
      if (app().map.latLngToContainerPoint(app().latlng(...p)).distanceTo(app().map.latLngToContainerPoint(app().latlng(...q))) < 40) return;
      const halb = punkt([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], "gb-halb");
      let dazu = false;
      halb.on("drag", () => {
        if (!dazu) { ring.splice(i + 1, 0, p); dazu = true; }
        ring[i + 1] = block(halb.getLatLng());
        form.setLatLngs(kopie.map(latlng));
      });
      halb.on("dragend", () => { if (kopie.flat().length <= ECKEN_MAX) speichernForm(o, kopie); else ebene.neu(); });
    }));
  }

  // ---------- Speichern ----------
  const FEHLER = { limit: "Zu viele oder zu große Gebiete.", rate: "Zu schnell. Kurz warten.", kein_recht: "Das darfst du hier nicht.", konflikt: "Gerade von jemand anderem geändert." };
  async function anfrage(inhalt) {
    try {
      const a = await V.anfrage(inhalt);
      meldung = a.ok ? "" : FEHLER[a.fehler] || "Das hat nicht geklappt.";
      return a;
    } catch (e) {
      meldung = e.message;
      return { ok: false };
    }
  }
  const aendern = (o, daten) => anfrage({ aktion: "aendern", typ: "area", objektId: o.id, rev: o.rev, daten }).then((a) => { bauen(); ebene.neu(); return a; });
  async function speichernForm(o, alle) {
    gehalten = { id: o.id, ringe: alle };
    ebene.neu();
    await aendern(o, { ringe: alle });
    gehalten = null;
    ebene.neu();
  }
  function anlegenDaten(name, alle) {
    const w = welt();
    return { ...(w === null ? {} : { welt: w }), dimension: app().lage().basis, name, farbe, ringe: alle,
      ...(sehen && V.objekt(sehen) ? { board: sehen } : { sichtbarkeit: "oeffentlich" }) };
  }
  async function anlegen(alle) {
    if (welt() === -1) { meldung = "Auf dieser Karte geht das gerade nicht."; return bauen(); }
    const a = await anfrage({ aktion: "anlegen", typ: "area", daten: anlegenDaten("Gebiet " + (freie().length + 1), alle) });
    if (a.ok) gewaehlt = a.objekt.id;
    bauen();
    ebene.neu();
  }

  // ---------- Neues Gebiet ----------
  function malen() {
    vorschau?.remove();
    vorschau = null;
    if (!neuePunkte?.length) return;
    vorschau = L.layerGroup([L.polyline(latlng(neuePunkte), { color: "#fff", weight: 2, dashArray: "6 6", interactive: false }),
      ...neuePunkte.map((p, i) => L.circleMarker(app().latlng(...p), { radius: i ? 4 : 7, color: "#fff", weight: 2, interactive: false }))]).addTo(app().map);
  }
  // Zauberstab: ein Klick markiert die Flaeche (inselrand.js, dieselben Regeln wie in der Mod).
  async function zaubern(wo) {
    if (!window.S26Bloecke || !window.S26Inselrand) { meldung = "Hier hat die Karte keine Blockdaten."; return bauen(); }
    if (sucht) return;
    sucht = true;
    meldung = "Suche die Fläche …";
    bauen();
    let ring = null;
    try {
      const [x, z] = app().block(window.S26Bloecke.treffer?.(wo) || wo);
      ring = await window.S26Inselrand.zauberstab(window.S26Inselrand.zellenAus(window.S26Bloecke, app().lage().basis), x, z, stufe);
    } catch (e) { console.warn(e); }
    sucht = false;
    meldung = "";
    if (!an) return;
    if (ring?.length >= 3) return anlegen([ring]);
    meldung = "Hier findet der Zauberstab keine Fläche (Wasser, leer oder zu groß).";
    bauen();
  }
  function klick(e) {
    if (zauber && !neuePunkte) return zaubern(e.latlng);
    if (!neuePunkte) return;
    if (neuePunkte.length >= 3 && app().map.latLngToContainerPoint(e.latlng).distanceTo(app().map.latLngToContainerPoint(app().latlng(...neuePunkte[0]))) < 14) return fertig();
    if (neuePunkte.length < ECKEN_MAX) neuePunkte.push(block(e.latlng));
    malen();
    bauen();
  }
  function fertig() {
    const punkte = neuePunkte;
    neuePunkte = null;
    malen();
    if (punkte?.length >= 3) anlegen([punkte]);
    else bauen();
    ebene.neu();
  }

  // ---------- Leiste ----------
  function farbwahl(aktiv, tun) {
    const d = el("div", "zn-farben");
    for (const [wert, name] of FARBEN) {
      const b = taste("", () => tun(wert), "zn-farbe" + (aktiv === wert ? " an" : ""));
      b.style.background = wert;
      b.title = name;
      b.setAttribute("aria-label", name);
      d.append(b);
    }
    return d;
  }
  function liste(beschriftung, paare, wert, tun) {
    const s = el("select", "zn-gruppe");
    s.setAttribute("aria-label", beschriftung);
    for (const [w, n] of paare) {
      const o = el("option", "", n);
      o.value = w;
      s.append(o);
    }
    s.value = wert;
    s.addEventListener("change", () => tun(s.value));
    return s;
  }
  function bauen() {
    if (!leiste) return;
    // Beim Tippen nicht unter den Fingern neu bauen.
    if (leiste.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
    leiste.replaceChildren();
    const o = gewaehlt ? V.objekt(gewaehlt) : null;
    if (neuePunkte) {
      leiste.append(taste("Schließen", fertig), taste("Ecke zurück", () => { neuePunkte.pop(); malen(); bauen(); }),
        taste("Abbrechen", () => { neuePunkte = null; malen(); bauen(); ebene.neu(); }), farbwahl(farbe, (w) => { farbe = w; bauen(); }),
        el("span", "zn-meldung", neuePunkte.length ? "Weitere Ecken antippen. Erste Ecke = fertig." : "Erste Ecke auf der Karte antippen."));
      return;
    }
    leiste.append(taste("Neues Gebiet", () => { neuePunkte = []; zauber = false; gewaehlt = meldung = ""; bauen(); ebene.neu(); }));
    leiste.append(taste("Zauberstab", () => { zauber = !zauber; gewaehlt = meldung = ""; bauen(); ebene.neu(); }, "zn-taste" + (zauber ? " an" : "")));
    if (zauber) leiste.append(liste("Wie genau", [["0", "Genau"], ["1", "Ähnlich"], ["2", "Ganzes Land"]], String(stufe), (w) => { stufe = Number(w); }), farbwahl(farbe, (w) => { farbe = w; bauen(); }));
    const eigene = gruppen().filter(meine);
    if (eigene.length) leiste.append(liste("Neue Gebiete für", [["", "Für alle"], ...eigene.map((b) => [b.id, "Gruppe: " + b.daten.name])], sehen, (w) => { sehen = w; }));
    if (o && darfAendern(o)) {
      const name = el("input", "gb-name");
      name.value = o.daten.name;
      name.maxLength = 60;
      name.setAttribute("aria-label", "Name");
      name.addEventListener("change", () => { if (name.value.trim()) { name.blur(); aendern(o, { name: name.value }); } });
      leiste.append(name, farbwahl(farbeVon(o), (w) => aendern(o, { farbe: w })));
      if (V.darf("team")) {
        const wem = o.daten.zugewiesen?.id || "";
        const alle = personen || (o.daten.zugewiesen ? [{ uuid: wem, name: o.daten.zugewiesen.name }] : []);
        const wahl = liste("Zugewiesen an", [["", "Niemandem zugewiesen"], ...alle.map((p) => [p.uuid, p.name])], wem, (w) => aendern(o, { zugewiesen: w || null }));
        leiste.append(wahl);
        if (!personen) V.personen().then((a) => { personen = (a.personen || []).sort((x, y) => x.name.localeCompare(y.name, "de")); bauen(); }, () => {});
      }
      leiste.append(taste("Löschen", async () => {
        if (!confirm("„" + o.daten.name + "“ wirklich löschen?")) return;
        const a = await anfrage({ aktion: "loeschen", typ: "area", objektId: o.id, rev: o.rev });
        if (a.ok) gewaehlt = "";
        bauen();
        ebene.neu();
      }, "zn-taste zn-rot"));
    }
    leiste.append(taste("Fertig", ende, "zn-taste zn-fertig"));
    const hinweis = meldung || (zauber && !o ? "Auf eine Fläche tippen." : o ? (darfFormen(o) ? "Ecken ziehen. Doppelklick auf eine Ecke nimmt sie weg." : "Dieses Gebiet gehört jemand anderem.") : "Oder ein Gebiet antippen.");
    leiste.append(el("span", "zn-meldung", hinweis));
  }
  function ende() {
    if (!an) return;
    an = false;
    zauber = false;
    neuePunkte = null;
    gewaehlt = meldung = "";
    malen();
    app().map.off("click", klick);
    app().map.doubleClickZoom.enable();
    leiste.remove();
    leiste = null;
    ebene.neu();
  }
  function beginn() {
    R.schliesse();
    if (an) return;
    an = true;
    R.stil("zeichnen.css");
    R.stil("gebiete.css");
    app().map.on("click", klick);
    app().map.doubleClickZoom.disable();
    leiste = el("div", "zn-leiste");
    leiste.setAttribute("role", "toolbar");
    leiste.setAttribute("aria-label", "Gebiete");
    document.body.append(leiste);
    bauen();
    ebene.neu();
  }

  const schreiben = () => V.kannSchreiben && V.sicht !== "oeffentlich";
  R.werkzeug({ name: "Gebiete", sichtbar: () => schreiben() && !app().lage().alt, tun: beginn });
  document.getElementById("toggle-areas")?.addEventListener("click", () => ebene.neu());
  V.beiAenderung((was) => {
    if (was !== "objekte") { personen = null; if (!schreiben()) ende(); }
    if (gewaehlt && !V.objekt(gewaehlt)) gewaehlt = "";
    bauen();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ende(); });
})();
