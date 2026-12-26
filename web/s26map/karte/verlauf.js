// Verlauf-Reiter (server-karte/OBJEKTE.md, Typ "trace"): der eigene Weg, gesetzte und abgebaute Bloecke und was aus Kisten
// bewegt wurde. Nur fuer verknuepfte Mitglieder, nur in der Sicht "Mitglieder". Fremde Verlaeufe holt das Team erst auf
// Knopfdruck, der Server vermerkt jede Einsicht. Alles steht nur im Arbeitsspeicher und nur als textContent in der Seite;
// auf der Karte liegt es nur, solange der Reiter offen ist.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;

  const HOECHSTENS = 20000;                       // Eintraege eines Stuecks
  const SPRUNG = 512, NACH_PAUSE = 64, PAUSE_MS = 600000;
  const FARBE = { block_setzen: "#55ff55", block_entfernen: "#ff5555", aktion: "#ffd040" };
  const FEHLER = { kein_recht: "Dazu fehlt dir das Recht.", rate: "Zu viele Anfragen. Gleich noch einmal.",
    konflikt: "Inzwischen geändert. Bitte noch einmal.", nicht_gefunden: "Das gibt es nicht mehr." };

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
  const zeit = (iso) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const app = () => R.app;

  // wen: "" = man selbst. offen: das gezeigte Stueck.
  let wen = "", personen = null, stuecke = null, weiter = null, offen = null, eintraege = null, meldung = "", zahl = 30;
  let feld = null, lauf = 0, laedt = false;
  function vergessen() {
    lauf++;   // was noch unterwegs ist, wird nicht mehr eingetragen
    stuecke = weiter = offen = eintraege = null;
    meldung = ""; laedt = false; zahl = 30;
    ebene.neu();
  }

  async function fragen(inhalt) {
    const stand = lauf, a = await V.anfrage({ typ: "trace", ...inhalt });
    if (stand !== lauf) throw new Error("");
    if (!a.ok) throw new Error(FEHLER[a.fehler] || a.hinweis || "Das hat nicht geklappt.");
    return a;
  }
  const scheitern = (e) => { if (!e.message) return; laedt = false; meldung = e.message; zeichne(); };
  const filter = (nach) => ({ ...(wen ? { moderation: true, spieler: wen } : {}), ...(nach != null ? { nach } : {}) });

  async function liste(nach) {
    laedt = true; meldung = "";
    zeichne();
    try {
      const a = await fragen({ aktion: "lesen", filter: filter(nach) });
      stuecke = (nach != null && stuecke ? stuecke : []).concat(a.objekte || []);
      weiter = a.weiter ?? null;
      laedt = false;
      zeichne();
    } catch (e) { scheitern(e); }
  }

  async function lesen(stueck) {
    lauf++;
    offen = stueck; eintraege = null; meldung = ""; zahl = 30;
    ebene.neu();
    zeichne();
    try {
      const alle = [];
      let nach = null;
      do {
        const a = await fragen({ aktion: "lesen", objektId: stueck.id, filter: filter(nach) });
        alle.push(...(a.eintraege || []));
        nach = a.weiter ?? null;
      } while (nach !== null && alle.length < HOECHSTENS);
      eintraege = alle;
      ebene.neu();
      zeichne();
      const letzter = [...alle].reverse().find(hier);
      if (letzter && app()) app().map.panTo(app().latlng(letzter.x, letzter.z));
    } catch (e) { offen = null; scheitern(e); }
  }

  async function loeschen(stueck) {
    try {
      await fragen({ aktion: "loeschen", objektId: stueck.id, rev: stueck.rev });
      vergessen();
      liste();
    } catch (e) { scheitern(e); }
  }

  // ---------- Karte ----------
  const welt = () => (window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null);
  function hier(e) {
    if (e.x === undefined || !app()) return false;
    const w = welt();
    return e.dimension === app().lage().basis && (w === undefined || w === null || e.welt == null || e.welt === w);
  }
  const uhr = (e) => Date.parse(e.clientZeit || e.zeit);

  // Die Wege: neu nach einem Sprung, nach langer Pause mit Abstand und wo die Aufzeichnung eine Luecke hat.
  function wege(alle) {
    const aus = [];
    let weg = null, letzter = null;
    for (const e of alle) {
      if (e.typ !== "bewegen") {
        if (e.typ === "luecke" || e.typ === "positionsmodus" || e.typ === "verbinden") letzter = null;
        continue;
      }
      const weit = letzter ? Math.hypot(e.x - letzter.x, e.z - letzter.z) : 0;
      if (!letzter || letzter.dimension !== e.dimension || letzter.welt !== e.welt || weit > SPRUNG || (weit > NACH_PAUSE && uhr(e) - uhr(letzter) > PAUSE_MS)) aus.push((weg = []));
      weg.push(e);
      letzter = e;
    }
    return aus;
  }

  const blockname = (b) => (b || "").replace(/^minecraft:/, "");
  function worte(e) {
    const was = e.typ === "block_setzen" ? blockname(e.block) + " gesetzt"
      : e.typ === "block_entfernen" ? blockname(e.block) + " abgebaut" : blockname(e.block);
    return was + (e.details ? ": " + e.details : "") + (e.sicherheit === "unsicher" ? " (unsicher)" : "");
  }

  let flaeche = null;
  const ebene = R.ebene({
    id: "verlauf", ab: "mitglied",
    zeichne(gruppe, a) {
      if (!feld || !eintraege || V.sicht === "oeffentlich") return;
      for (const weg of wege(eintraege)) {
        if (!hier(weg[0])) continue;
        const punkte = weg.map((e) => a.latlng(e.x + 0.5, e.z + 0.5));
        if (punkte.length === 1) L.circleMarker(punkte[0], { radius: 3, color: "#40c8ff", weight: 2 }).addTo(gruppe);
        else L.polyline(punkte, { color: "#40c8ff", weight: 3, interactive: false }).addTo(gruppe);
      }
      const punkte = eintraege.filter((e) => e.typ !== "bewegen" && hier(e));
      // Tausende einzelne Elemente machten die Seite zaeh: viele Punkte kommen auf eine gemeinsame Zeichenflaeche.
      const viele = punkte.length > 800 ? { renderer: (flaeche ??= L.canvas({ padding: 0.3 })) } : {};
      for (const e of punkte) {
        // Unsicheres nur als Ring.
        const sicher = e.sicherheit !== "unsicher", farbe = FARBE[e.typ] || "#ffffff";
        const tipp = () => el("span", "", zeit(e.clientZeit || e.zeit) + " " + worte(e));
        L.circleMarker(a.latlng(e.x + 0.5, e.z + 0.5), { ...viele, radius: 5, color: sicher ? "#000" : farbe, weight: sicher ? 1 : 2, fillColor: farbe, fillOpacity: sicher ? 1 : 0 })
          .bindTooltip(tipp).addTo(gruppe);
      }
    },
  });

  // ---------- Reiter ----------
  function werWahl(halter) {
    if (!V.darf("team")) return;
    if (!personen) {
      personen = [];
      V.personen().then((a) => {
        personen = (a.personen || []).filter((p) => p.uuid !== V.zustand.uuid && p.name).sort((x, y) => x.name.localeCompare(y.name, "de"));
        zeichne();
      }, () => { personen = null; });
    }
    const wahl = el("select", "vl-wahl");
    wahl.append(new Option("Ich", ""), ...personen.map((p) => new Option(p.name, p.uuid)));
    wahl.value = wen;
    wahl.setAttribute("aria-label", "Spieler");
    wahl.addEventListener("change", () => { wen = wahl.value; vergessen(); zeichne(); });
    halter.append(wahl);
  }

  function ereignisse(box) {
    const alle = eintraege.filter((e) => e.typ !== "bewegen" && e.x !== undefined).reverse();
    for (const e of alle.slice(0, zahl)) {
      const b = taste("", () => {
        if (!hier(e)) { meldung = "Liegt in einer anderen Dimension oder Welt."; return zeichne(); }
        app().map.panTo(app().latlng(e.x, e.z));
      }, "vl-eintrag");
      const punkt = el("span", "vl-punkt");
      punkt.style.background = FARBE[e.typ] || "#fff";
      b.append(punkt, el("small", "", zeit(e.clientZeit || e.zeit)), el("span", "", worte(e)));
      box.append(b);
    }
    if (alle.length > zahl) box.append(taste("Mehr", () => { zahl += 60; zeichne(); }, "vl-klein"));
  }

  function stueck(o) {
    const d = o.daten, z = d.zaehler || {}, gewaehlt = offen?.id === o.id;
    const box = el("article", "vl-stueck" + (gewaehlt ? " an" : ""));
    const kopf = taste("", () => {
      if (!gewaehlt) return void lesen(o);
      lauf++;
      offen = eintraege = null;
      ebene.neu();
      zeichne();
    }, "vl-kopf");
    kopf.setAttribute("aria-expanded", gewaehlt);
    kopf.append(el("strong", "", zeit(d.startAm) + " – " + (d.endeAm ? zeit(d.endeAm) : "läuft")),
      el("small", "", "Punkte: " + (z.bewegen || 0) + " · Blöcke: " + (z.block || 0) + " · Kisten: " + (z.aktion || 0)));
    box.append(kopf);
    if (!gewaehlt) return box;
    if (!eintraege) { box.append(el("p", "vl-leer", "Lädt …")); return box; }
    if (z.luecken) box.append(el("p", "vl-hinweis", "Lücken: " + z.luecken));
    ereignisse(box);
    if (V.darf("team")) {
      // Erst der zweite Druck loescht.
      const b = taste("Aufzeichnung löschen", () => {
        if (b.dataset.sicher) return void loeschen(o);
        b.dataset.sicher = "1";
        b.textContent = "Wirklich?";
      }, "vl-klein vl-rot");
      box.append(b);
    }
    return box;
  }

  function zeichne() {
    if (!feld) return;
    feld.replaceChildren();
    werWahl(feld);
    if (meldung) {
      const m = el("p", "vl-hinweis", meldung);
      m.setAttribute("role", "status");
      feld.append(m);
    }
    if (!stuecke) {
      if (wen) {
        // Erst der Knopfdruck fragt: Jede Einsicht wird vermerkt.
        feld.append(el("p", "vl-hinweis", "Einsicht wird vermerkt."));
        const b = taste("Verlauf anzeigen", () => liste());
        b.disabled = laedt;
        feld.append(b);
      } else if (laedt) feld.append(el("p", "vl-leer", "Lädt …"));
      else if (!meldung) liste();
    } else {
      if (!stuecke.length) feld.append(el("p", "vl-leer", "Noch nichts aufgezeichnet."));
      for (const o of stuecke) feld.append(stueck(o));
      if (weiter !== null) feld.append(taste("Ältere", () => liste(weiter), "vl-klein"));
    }
    feld.append(el("p", "vl-leer", "Du siehst deinen Verlauf, das Team alle. Standort aus stoppt nur die Wege. Löschen kann nur das Team."));
    const daten = el("a", "vl-daten", "Wer was sieht");
    daten.href = R.datenseite;
    daten.target = "_blank";
    daten.rel = "noopener";
    feld.append(daten);
  }

  R.bereich({
    id: "verlauf", name: "Verlauf", platz: 40, ab: "mitglied",
    sichtbar: () => V.sicht !== "oeffentlich",
    zeige(halter) {
      R.stil("verlauf.css");
      feld = halter;
      zeichne();
      ebene.neu();
      return { weg: () => { feld = null; ebene.neu(); } };
    },
  });

  // Beim Abmelden, Rechte-, Sicht- und Kartenwechsel alles vergessen.
  let wer = "";
  V.beiAenderung(() => {
    const jetzt = [V.zustand.angemeldet, V.zustand.rolle, V.zustand.uuid, V.sicht, window.S26_GEMEINSCHAFT].join(" ");
    if (jetzt === wer) return;
    wer = jetzt;
    wen = ""; personen = null;
    vergessen();
    zeichne();
  });
})();
