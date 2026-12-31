// Infotafel links zu besonderen Orten (Wegpunkte mit Ortsart, Kurztext, Plan oder Bildern) und die Fotos der Mitglieder
// (server-karte/OBJEKTE.md, Typ "foto") als eigene Marker. Was Spieler eingegeben haben, steht nur als textContent da;
// Bilder kommen mit Anmeldung als Objekt-URL. Ob jemand freigeben oder loeschen darf, entscheidet allein der Server.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  R.stil("orte.css");

  const el = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const taste = (text, tun, klasse) => {
    const b = el("button", klasse || "kr-knopf", text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  };
  const app = () => R.app;
  const team = () => V.sicht === "mitglieder" && V.darf("team");
  const GALERIE = "";   // hier gibt es keine Galerie-Seite

  // ---------- Bilder ----------
  const urls = new Map();   // Blob-ID -> Versprechen auf die Objekt-URL
  function urlVon(id) {
    if (!urls.has(id)) urls.set(id, V.bild(id).catch((e) => { urls.delete(id); throw e; }));
    return urls.get(id);
  }
  function vergessen() {
    for (const p of urls.values()) p.then((u) => URL.revokeObjectURL(u), () => {});
    urls.clear();
  }
  function gross(src, alt) {
    const alles = el("div", "or-vollbild"), img = el("img");
    img.src = src;
    img.alt = alt;
    alles.append(img);
    alles.addEventListener("click", () => alles.remove());
    document.body.append(alles);
  }
  function bildAus(src, alt) {
    const img = el("img", "or-bild");
    img.alt = alt;
    img.src = src;
    img.addEventListener("click", () => gross(img.src, alt));
    return img;
  }
  function blobBild(id, alt) {
    const img = el("img", "or-bild");
    img.alt = alt;
    urlVon(id).then((u) => { img.src = u; }, () => img.remove());
    img.addEventListener("click", () => img.src && gross(img.src, alt));
    return img;
  }

  // ---------- Infotafel ----------
  let tafel = null, offen = "";
  const ortsart = (d) => d.ortsart || (/inseldorf/i.test(d.titel) ? "dorf" : /schloss/i.test(d.titel) ? "schloss" : "");
  const besonders = (d) => !!(ortsart(d) || d.kurztext || d.plan || d.bilder?.length);

  function zu() {
    tafel?.remove();
    tafel = null;
    offen = "";
  }
  function zeichneTafel() {
    const wp = offen && V.objekt(offen);
    if (!wp) return zu();
    const d = wp.daten, art = ortsart(d);
    const box = el("aside", "or-tafel");
    const kopf = el("div", "or-kopf"), x = taste("×", zu, "or-zu");
    x.setAttribute("aria-label", "Schließen");
    kopf.append(el("h2", "", d.titel), x);
    box.append(kopf);
    if (d.kurztext || d.beschreibung) box.append(el("p", "or-text", d.kurztext || d.beschreibung));
    const dim = app().lage().basis;
    const p = d.positionen?.[dim] || d.positionen?.overworld || d.positionen?.nether || d.positionen?.end;
    if (p) box.append(el("div", "or-info", [`X ${p.x}`, p.y === undefined ? "" : `Y ${p.y}`, `Z ${p.z}`].filter(Boolean).join(", ")));
    // Text ("A, B") oder die Liste der Mod [{id, name}].
    const leute = Array.isArray(d.mitglieder) ? d.mitglieder.map((m) => m.name) : (d.mitglieder || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (leute.length) box.append(el("div", "or-info", "Mitglieder: " + leute.join(", ")));
    if (d.plan) box.append(bildAus(d.plan, "Plan von " + d.titel));
    for (const id of d.bilder || []) box.append(blobBild(id, "Bild von " + d.titel));
    if (art) {
      const liste = V.objekte("task").filter((t) => t.daten.bereich === art && t.daten.status !== "erledigt" && (t.welt == null || t.welt === wp.welt));
      if (liste.length) {
        box.append(el("h3", "", "Aufgaben"));
        for (const t of liste) box.append(taste(t.daten.titel, () => { zu(); window.S26Aufgaben?.oeffne(t.id); }, "or-aufgabe"));
      }
    }
    tafel?.remove();
    tafel = box;
    document.body.append(box);
  }
  function oeffne(id) {
    const wp = V.objekt(id);
    if (!wp || !besonders(wp.daten)) return false;
    offen = id;
    zeichneTafel();
    return true;
  }

  // ---------- Fotos ----------
  // Dasselbe Zeichen und dieselbe Groessenregel wie in der Mod (PhotoFeature.markSize): nur der Fotoapparat (MDI camera).
  const KAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4,4H7L9,2H15L17,4H20A2,2 0 0,1 22,6V18A2,2 0 0,1 20,20H4A2,2 0 0,1 2,18V6A2,2 0 0,1 4,4M12,7A5,5 0 0,0 7,12A5,5 0 0,0 12,17A5,5 0 0,0 17,12A5,5 0 0,0 12,7M12,9A3,3 0 0,1 15,12A3,3 0 0,1 12,15A3,3 0 0,1 9,12A3,3 0 0,1 12,9Z"/></svg>';
  const GROSS = 16;
  // zoom wie bei Leaflet: 2^zoom Bildpunkte je Block. Nie groesser als GROSS, herausgezoomt bis auf die Haelfte, ganz weit weg (0).
  const groesse = (zoom) => (zoom < -2.4 ? 0 : Math.round(GROSS * Math.max(0.5, Math.min(1, 1 + zoom / 4))));
  const zeichen = (d, px) => L.divIcon({ className: "", iconSize: [px + 6, px + 6], iconAnchor: [(px + 6) / 2, (px + 6) / 2],
    html: `<div class="or-foto${d.zustand === "wartet" ? " wartet" : ""}" style="--or-px:${px}px">${KAMERA}</div>` });

  // ---------- Vollbild eines Fotos ----------
  let schau = null;   // { id, box, fuss, sicher, hinweis }
  function schliesseFoto() {
    schau?.box.remove();
    schau = null;
  }
  function zeigeFoto(o) {
    zu();
    schliesseFoto();
    const box = el("div", "or-schau"), img = el("img"), fuss = el("div", "or-schau-fuss"), x = taste("×", schliesseFoto, "or-schau-zu");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Foto");
    x.setAttribute("aria-label", "Schließen");
    img.alt = "Foto";
    urlVon(o.daten.blob).then((u) => { img.src = u; }, () => { img.alt = "Bild nicht ladbar"; });
    box.addEventListener("click", (e) => { if (e.target === box) schliesseFoto(); });
    box.append(x, img, fuss);
    document.body.append(box);
    schau = { id: o.id, box, fuss, sicher: "", hinweis: "" };
    zeichneFuss();
    x.focus();
  }
  async function senden(inhalt) {
    const mein = schau;
    mein.hinweis = "Einen Moment …";
    zeichneFuss();
    let gut = false;
    try { gut = !!(await V.anfrage(inhalt)).ok; } catch (e) {}
    if (schau !== mein) return;
    if (gut && inhalt.aktion === "loeschen") {
      offene = offene.filter((o) => o.id !== inhalt.objektId);
      schliesseFoto();
      fotos.neu();
      return;
    }
    mein.hinweis = gut ? "" : "Hat nicht geklappt.";
    zeichneFuss();
  }
  async function herunterladen(o) {
    try {
      const a = el("a");
      a.href = await urlVon(o.daten.blob);
      a.download = "foto-" + String(o.daten.aufgenommen).slice(0, 16).replace(/[^0-9]+/g, "-") + ".jpg";
      document.body.append(a);
      a.click();
      a.remove();
    } catch (e) {
      if (schau) { schau.hinweis = "Bild nicht ladbar."; zeichneFuss(); }
    }
  }
  // Teilen und zuruecknehmen nur beim eigenen Bild; die Verwaltung darf jedes zurueckziehen oder loeschen. Geprueft wird
  // auf dem Server (server-karte/src/objekte/rechte.js).
  function zeichneFuss() {
    const o = schau && alleFotos().find((f) => f.id === schau.id);
    if (!o) return schliesseFoto();
    const d = o.daten, eigen = !!V.zustand.uuid && o.erstelltVon?.id === V.zustand.uuid;
    // Auf der Karte, aber fuer die Galerie noch nicht entschieden (nur das Team sieht das).
    const offenGalerie = !!GALERIE && team() && d.zustand === "frei" && d.galerie === undefined;
    const info = el("div", "or-info", [o.erstelltVon?.name, new Date(d.aufgenommen).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }),
      o.ort ? `X ${o.ort.x}, Z ${o.ort.z}` : "", d.zustand === "wartet" ? "wartet auf die Prüfung" : offenGalerie ? "noch nicht in der Galerie" : "", schau.hinweis]
      .filter(Boolean).join(" · "));
    const reihe = el("div", "or-schau-tasten");
    const befehl = (aktion, daten) => ({ aktion, typ: "foto", objektId: o.id, rev: o.rev, ...(daten ? { daten } : {}) });
    // Erst der zweite Klick zaehlt.
    const sicher = (wort, inhalt) => {
      const b = taste(schau.sicher === wort ? "Wirklich " + wort.toLowerCase() + "?" : wort, () => {
        if (schau.sicher !== wort) { schau.sicher = wort; zeichneFuss(); return; }
        schau.sicher = "";
        senden(inhalt);
      }, "kr-knopf or-rot");
      return b;
    };
    reihe.append(taste("Herunterladen", () => herunterladen(o)));
    if (GALERIE && d.galerie === true && d.zustand === "frei") {
      const link = el("a", "kr-knopf", "In der Galerie");
      link.href = GALERIE + "#foto=" + encodeURIComponent(o.id);
      link.target = "_top";   // die Karte steckt in einem Rahmen
      reihe.append(link);
    }
    if (team() && d.zustand === "wartet") reihe.append(taste("Freigeben", () => senden(befehl("aendern", { zustand: "frei" }))));
    if (GALERIE && team() && d.zustand === "frei") {
      const galerie = (wert) => () => senden(befehl("aendern", { galerie: wert }));
      if (d.galerie !== true) reihe.append(taste("In die Galerie", galerie(true)));
      if (d.galerie !== false) reihe.append(taste(d.galerie ? "Aus der Galerie" : "Nicht in die Galerie", galerie(false)));
    }
    if (eigen) reihe.append(sicher("Zurücknehmen", befehl("loeschen")));
    else if (team()) {
      // Zurueckziehen nimmt das Bild nur aus der Oeffentlichkeit; es wartet dann wieder auf die Pruefung.
      if (d.zustand === "frei") reihe.append(taste("Zurückziehen", () => senden(befehl("aendern", { zustand: "wartet" }))));
      reihe.append(sicher(d.zustand === "wartet" ? "Ablehnen" : "Löschen", befehl("loeschen")));
    }
    schau.fuss.replaceChildren(info, reihe);
  }

  // ---------- Foto von der Webseite ----------
  // Wer als Mitglied angemeldet ist, haengt per Rechtsklick ein Bild an diese Stelle. Es geht denselben Weg wie aus der Mod.
  let meldung = null, meldungZu = 0;
  function melde(text, bleibt) {
    clearTimeout(meldungZu);
    meldung?.remove();
    meldung = null;
    if (!text) return;
    meldung = el("div", "or-meldung", text);
    meldung.setAttribute("role", "status");
    document.body.append(meldung);
    if (!bleibt) meldungZu = setTimeout(() => melde(""), 7000);
  }
  function fotoWaehlen(ort) {
    const wahl = el("input");
    wahl.type = "file";
    wahl.accept = "image/*";
    wahl.addEventListener("change", () => { if (wahl.files[0]) fotoHochladen(wahl.files[0], ort); });
    wahl.click();
  }
  async function fotoHochladen(datei, ort) {
    const welt = window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null, dimension = app().lage().basis;
    if (welt === -1) return melde("Diese Welt ist im Kartenserver noch nicht angelegt.");
    melde("Foto wird hochgeladen …", true);
    try {
      const klein = await V.verkleinern(datei, 1920).catch(() => { throw new Error("Das ist kein lesbares Bild."); });
      const blob = await V.hochladen(klein, "foto");
      const a = await V.anfrage({ aktion: "anlegen", typ: "foto", daten: {
        ...(welt === null ? {} : { welt }), dimension, ort: { x: ort.x, z: ort.z }, blob, richtung: 0, neigung: 0,
        // Bei einem Bildschirmfoto ist das Datum der Datei der Zeitpunkt der Aufnahme.
        aufgenommen: new Date(Math.min(datei.lastModified || Date.now(), Date.now())).toISOString(),
      } });
      if (!a.ok) throw new Error(a.fehler === "limit" ? "Gerade sind keine weiteren Fotos möglich." : "Das Foto wurde nicht angenommen.");
      melde(a.objekt?.daten.zustand === "wartet" ? "Danke! Das Foto erscheint, sobald das Team zustimmt."
        : GALERIE && a.objekt?.daten.galerie !== true ? "Das Foto ist auf der Karte. In die Galerie kommt es, sobald das Team zustimmt."
          : "Das Foto ist auf der Karte.");
    } catch (e) { melde(e.message || "Das Foto kam nicht an."); }
  }
  R.kontext((ort, a) => (V.sicht === "mitglieder" && V.zustand.uuid && V.darf("mitglied") && !a.lage().alt
    ? [{ name: "Foto hier hinzufügen", tun: () => fotoWaehlen(ort) }] : []));

  // Freigegebene Fotos sieht jeder, auch ohne Anmeldung (GET fotos). Wer angemeldet ist, bekommt dieselben (und eigene, die noch
  // warten) ueber die Leitung: die gehen vor.
  let offene = [];
  function alleFotos() {
    const eigene = V.objekte("foto"), da = new Set(eigene.map((o) => o.id));
    return eigene.concat(offene.filter((o) => !da.has(o.id)));
  }
  async function offeneHolen() {
    const basis = String(window.S26_GEMEINSCHAFT || "").replace(/^ws/, "http");
    if (!basis || document.hidden) return;
    const d = await fetch(basis + "fotos").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d || !Array.isArray(d.fotos) || JSON.stringify(d.fotos) === JSON.stringify(offene)) return;
    offene = d.fotos;
    fotos.neu();
    R.leisteNeu();
  }

  let karte = null;
  const fotos = R.ebene({
    id: "fotos", name: "Fotos", reiter: "wegpunkte", sichtbar: () => alleFotos().length > 0,
    zeichne(gruppe, a) {
      const w = window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null, lage = a.lage();
      if (karte !== a.map) { karte = a.map; karte.on("zoomend", () => fotos.neu()); }
      const px = groesse(a.map.getZoom());
      if (w === undefined || !px) return;
      for (const o of alleFotos()) {
        if (!o.ort || o.dimension !== lage.basis || (w !== null && o.welt !== w)) continue;
        L.marker(a.latlng(o.ort.x, o.ort.z), { icon: zeichen(o.daten, px), keyboard: false, zIndexOffset: 400 })
          .on("click", () => zeigeFoto(o)).addTo(gruppe);
      }
    },
  });

  offeneHolen();
  setInterval(offeneHolen, 300000);
  document.addEventListener("visibilitychange", offeneHolen);

  let wer = "";
  V.beiAenderung((was) => {
    const jetzt = [V.zustand.angemeldet, V.zustand.uuid, V.zustand.rolle, V.sicht].join();
    if (was !== "objekte" && jetzt !== wer) { wer = jetzt; zu(); schliesseFoto(); vergessen(); }
    else {
      if (offen) zeichneTafel();
      if (schau) zeichneFuss();
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { zu(); schliesseFoto(); } });

  window.S26Orte = { oeffne, zu };
})();
