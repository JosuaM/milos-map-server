// Aufgaben-Reiter, Aufgaben- und Todespunkt-Ebene (server-karte/OBJEKTE.md, Typen "task", "event", "death").
// Gleiches Verhalten wie in der Mod: Offen/Übernommen/Erledigt, "Ich mach das", "Abhaken", Material haken nur Helfer,
// Löschen nur das Team. Oeffentliche Aufgaben sieht jeder, Todespunkte nur Angemeldete. Rechte entscheidet der Server.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  V.oeffentlicheObjekte();   // auch ohne Anmeldung: oeffentliche Aufgaben
  R.stil("aufgaben.css");

  const FILTER = [["offen", "Offen"], ["uebernommen", "Übernommen"], ["erledigt", "Erledigt"]];
  const BEREICH = { karte: "Karte", dorf: "Dorf", schloss: "Schloss", event: "Event" };
  const KATEGORIE = { "": "Ohne", ressourcen: "Ressourcen farmen", bauen: "Bauen", erkunden: "Erkunden", farm: "Farm" };
  const BAUART = { "": "Offen", frei: "Frei", vorlage: "Vorlage", schematic: "Schematic" };
  const uebernehmer = (d) => d.uebernommen ?? (d.uebernommenVon ? [d.uebernommenVon] : []);
  const namen = (d) => uebernehmer(d).map((p) => p.name || "?").join(", ");
  const FEHLER = {
    kein_recht: "Dafür fehlt dir das Recht.", konflikt: "Inzwischen geändert. Bitte noch einmal.", limit: "Es sind zu viele Aufgaben.",
    rate: "Zu viele Änderungen auf einmal. Kurz warten.", nicht_gefunden: "Die Aufgabe gibt es nicht mehr.",
  };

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
  const ich = () => V.zustand.uuid || "";
  const team = () => V.sicht === "mitglieder" && V.darf("team");
  const helfer = () => V.sicht === "mitglieder" && V.darf("helfer");
  const mitmachen = () => V.sicht === "mitglieder" && V.kannSchreiben;

  // ---------- Daten ----------
  // undefined: Welt noch nicht bekannt, null: diese Karte nimmt jede Welt.
  const welt = () => (window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null);
  const dieseWelt = (o) => { const w = welt(); return w === undefined || w === null || o.welt == null || o.welt === w; };
  const RANG = { uebernommen: 0, offen: 1, erledigt: 2 };
  const aufgaben = () => V.objekte("task").filter(dieseWelt)
    .sort((a, b) => RANG[a.daten.status] - RANG[b.daten.status] || String(b.erstelltAm).localeCompare(String(a.erstelltAm)));
  const laufend = () => V.objekte("event").filter((o) => o.daten.zustand === "aktiv" && dieseWelt(o))
    .sort((a, b) => String(b.erstelltAm).localeCompare(String(a.erstelltAm)))[0] || null;

  // Materialliste <-> Textfeld: eine Zeile je Material, vorne darf eine Menge stehen ("64 Stein", "2x64 Glas").
  function materialAus(text, alt) {
    const haken = new Map((alt || []).map((m) => [m.text, m.done === true]));
    return String(text).split("\n").map((z) => z.trim()).filter(Boolean).slice(0, 60).map((zeile) => {
      const m = /^(\d[\d.,x*+]{0,19})\s+(.*)$/.exec(zeile);
      const name = (m ? m[2] : zeile).slice(0, 80);
      return { text: name, anzahl: m ? m[1] : "", done: haken.get(name) || false };
    });
  }
  const materialText = (liste) => (liste || []).map((m) => (m.anzahl ? m.anzahl + " " : "") + m.text).join("\n");

  // ---------- Zustand der Ansicht ----------
  let filter = "offen", gewaehlt = "", form = null, meldung = "", feld = null, lauf = 0;
  let eventName = null;       // Text im Feld "Event starten"; null: das Feld ist zu
  const bilder = new Map();   // Blob-ID -> Objekt-URL, nur solange das Feld offen ist
  function bilderWeg() {
    document.querySelector(".au-vollbild")?.remove();
    for (const u of bilder.values()) if (u) URL.revokeObjectURL(u);
    bilder.clear();
  }
  function vergessen() { lauf++; gewaehlt = meldung = ""; form = null; eventName = null; bilderWeg(); }

  async function senden(inhalt) {
    const stand = lauf, a = await V.anfrage({ typ: "task", ...inhalt });
    if (stand !== lauf) throw new Error("");
    if (!a.ok) throw new Error(FEHLER[a.fehler] || a.hinweis || "Das hat nicht geklappt.");
    return a;
  }
  const scheitern = (e) => { if (!e.message) return; meldung = e.message; zeichne(); };
  const tun = (o, aktion, daten) => {
    meldung = "";
    senden({ aktion, objektId: o.id, rev: o.rev, ...(daten ? { daten } : {}) }).then(() => zeichne(), scheitern);
  };

  // ---------- Karte ----------
  const app = () => R.app;
  function zeigeAufKarte(dimension, x, z) {
    const a = app();
    if (a.lage().basis !== dimension) { meldung = dimension === "nether" ? "Liegt im Nether: dafür die Dimension wechseln." : "Liegt in einer anderen Dimension."; return zeichne(); }
    a.map.setView(a.latlng(x, z), Math.max(a.map.getZoom(), 2));
  }
  function oeffneAufgabe(id) {
    const o = V.objekt(id);
    if (!o) return;
    R.oeffne("aufgaben");
    gewaehlt = id; filter = o.daten.status; form = null; meldung = "";
    zeichne();
  }

  const SYMBOL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,3H5C3.89,3 3,3.89 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5C21,3.89 20.1,3 19,3M19,5V19H5V5H19M10,17L6,13L7.41,11.59L10,14.17L16.59,7.58L18,9"/></svg>';
  const TOD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12,2A9,9 0 0,0 3,11C3,14.03 4.53,16.82 7,18.47V22H9V19H11V22H13V19H15V22H17V18.46C19.47,16.81 21,14 21,11A9,9 0 0,0 12,2M8,11A2,2 0 0,1 10,13A2,2 0 0,1 8,15A2,2 0 0,1 6,13A2,2 0 0,1 8,11M16,11A2,2 0 0,1 18,13A2,2 0 0,1 16,15A2,2 0 0,1 14,13A2,2 0 0,1 16,11M12,14L13.5,17H10.5L12,14Z"/></svg>';
  const zeichen = (klasse, svg) => L.divIcon({ className: "", iconSize: [28, 28], iconAnchor: [14, 14], html: `<div class="au-zeichen ${klasse}">${svg}</div>` });

  R.ebene({
    id: "aufgaben", name: "Aufgaben", reiter: "aufgaben", sichtbar: () => V.objekte("task").length > 0,
    zeichne(gruppe, a) {
      const dim = a.lage().basis;
      if (welt() === undefined) return;
      for (const o of aufgaben()) {
        if (o.daten.status === "erledigt" || !o.ort || o.dimension !== dim) continue;
        const eigen = o.daten.icon && S26Style.iconSvg(o.daten.icon, 18);   // eigenes Symbol: der Rahmen zeigt, dass es eine Aufgabe ist
        L.marker(a.latlng(o.ort.x, o.ort.z), { icon: zeichen((o.daten.status === "uebernommen" ? "au-nimmt" : "au-offen") + (eigen ? " au-symbol" : ""), eigen || SYMBOL), zIndexOffset: 500, keyboard: false })
          .bindTooltip(el("span", "", o.daten.titel), { direction: "top", offset: [0, -14] })
          .on("click", (e) => { L.DomEvent.stopPropagation(e); oeffneAufgabe(o.id); })
          .addTo(gruppe);
      }
    },
  });

  R.ebene({
    id: "tode", name: "Todespunkte", reiter: "aufgaben", ab: "webleser", sichtbar: () => V.objekte("death").length > 0,
    zeichne(gruppe, a) {
      const dim = a.lage().basis;
      if (welt() === undefined) return;
      for (const o of V.objekte("death")) {
        if (o.dimension !== dim || !dieseWelt(o)) continue;
        const d = o.daten, box = el("div", "au-tod-info");
        box.append(el("b", "", d.spieler?.name || "?"), el("div", "", zeit(o.erstelltAm)), el("div", "", `${d.x} ${d.y} ${d.z}`));
        if (team() || (mitmachen() && d.spieler?.id === ich())) {
          const weg = taste("Todespunkt löschen", () => {
            V.anfrage({ typ: "death", aktion: "loeschen", objektId: o.id, rev: o.rev })
              .then((x) => { if (!x.ok) weg.textContent = FEHLER[x.fehler] || "Nicht gelöscht."; }, () => {});
          }, "au-klein au-rot");
          box.append(weg);
        }
        L.marker(a.latlng(d.x, d.z), { icon: zeichen("au-tod", TOD), keyboard: false }).bindPopup(box).addTo(gruppe);
      }
    },
  });

  R.kontext((ort, a) => (helfer() && !a.lage().alt
    ? [{ name: "Aufgabe hier", tun: () => { R.oeffne("aufgaben"); neuesFormular(ort.x, ort.z); zeichne(); } }] : []));

  // ---------- Formular ----------
  function neuesFormular(x, z) {
    const a = app();
    if (x === undefined) [x, z] = a.block(a.map.getCenter());
    meldung = ""; gewaehlt = "";
    form = { id: "", titel: "", beschreibung: "", material: "", kategorie: "", bauart: "", vorlage: "", notizen: "", plaetze: 1, bereich: laufend() ? "event" : "karte", x, z, offen: false, dimension: a.lage().basis };
  }
  function bearbeiten(o) {
    meldung = "";
    form = { id: o.id, rev: o.rev, titel: o.daten.titel, beschreibung: o.daten.beschreibung || "", material: materialText(o.daten.material),
      kategorie: o.daten.kategorie || "", bauart: o.daten.bauart || "", vorlage: o.daten.vorlage || "", notizen: o.daten.notizen || "", plaetze: o.daten.plaetze ?? 1,
      bereich: o.daten.bereich, x: o.ort?.x ?? "", z: o.ort?.z ?? "", offen: o.sichtbarkeit === "oeffentlich", vorher: o, dimension: o.dimension };
    zeichne();
  }

  function speichern(knopf) {
    const f = form, ev = laufend(), alt = f.vorher;
    const scheiter = (text) => { meldung = text; zeichne(); };
    if (!f.titel.trim()) return scheiter("Die Aufgabe braucht einen Titel.");
    const ohneOrt = alt && !alt.ort && f.x === "" && f.z === "";
    const x = Math.round(Number(f.x)), z = Math.round(Number(f.z));
    if (!ohneOrt && (f.x === "" || f.z === "" || !Number.isFinite(x) || !Number.isFinite(z))) return scheiter("Bitte X und Z als Zahlen angeben.");
    const daten = { titel: f.titel.trim(), beschreibung: f.beschreibung.trim(), material: materialAus(f.material, alt?.daten.material), bereich: f.bereich };
    const plaetze = Math.round(Number(f.plaetze));
    Object.assign(daten, { kategorie: f.kategorie || null, bauart: f.kategorie === "bauen" ? f.bauart || null : null,
      vorlage: f.kategorie === "bauen" && f.vorlage.trim() ? f.vorlage.trim() : null, notizen: f.notizen.trim() || null,
      plaetze: f.plaetze === "" || !(plaetze >= 0 && plaetze <= 20) ? 1 : plaetze });
    if (f.bereich === "event") daten.event = alt?.daten.event || ev?.id || null;
    else if (alt?.daten.event) daten.event = null;
    if (!ohneOrt && (!alt || x !== alt.ort?.x || z !== alt.ort?.z)) daten.ort = { x, y: alt?.ort?.y ?? null, z };
    // Teamintern bleibt teamintern; die Sichtbarkeit aendert nur das Team.
    if (team() && f.offen !== (alt?.sichtbarkeit === "oeffentlich")) daten.sichtbarkeit = f.offen ? "oeffentlich" : "geschuetzt";
    if (!alt) {
      const w = welt();
      if (w === -1 || w === undefined) return scheiter("Die Welt ist der Karte noch nicht bekannt.");
      Object.assign(daten, { ...(w === null ? {} : { welt: w }), dimension: f.dimension });
    }
    knopf.disabled = true;
    senden(alt ? { aktion: "aendern", objektId: f.id, rev: f.rev, daten } : { aktion: "anlegen", daten }).then((a) => {
      form = null; meldung = "";
      gewaehlt = a.objekt?.id || f.id;
      filter = a.objekt?.daten.status || "offen";
      zeichne();
    }, (e) => { knopf.disabled = false; scheitern(e); });
  }

  function formular() {
    const f = form, box = el("form", "au-form");
    box.addEventListener("submit", (e) => e.preventDefault());
    const reihe = (name, feldEl) => { const l = el("label", "au-feld"); l.append(el("span", "", name), feldEl); return l; };
    const eingabe = (schluessel, art, max) => {
      const i = el(art === "area" ? "textarea" : "input");
      if (art === "area") i.rows = 4; else i.type = art;
      if (max) i.maxLength = max;
      i.value = f[schluessel];
      i.addEventListener("input", () => { f[schluessel] = i.value; });
      return i;
    };
    const bereich = el("select");
    for (const [wert, name] of Object.entries(BEREICH)) {
      if (wert === "event" && !laufend() && f.bereich !== "event") continue;
      const o = el("option", "", name);
      o.value = wert;
      bereich.append(o);
    }
    bereich.value = f.bereich;
    bereich.addEventListener("change", () => { f.bereich = bereich.value; });
    const wahl = (schluessel, liste) => {
      const s = el("select");
      for (const [wert, name] of Object.entries(liste)) {
        const o = el("option", "", name);
        o.value = wert;
        s.append(o);
      }
      s.value = f[schluessel];
      return s;
    };
    const kategorie = wahl("kategorie", KATEGORIE), bauart = wahl("bauart", BAUART), bauen = el("div");
    bauen.append(reihe("Bauart", bauart), reihe("Vorlage oder Schematic", eingabe("vorlage", "text", 80)));
    bauen.hidden = f.kategorie !== "bauen";
    kategorie.addEventListener("change", () => { f.kategorie = kategorie.value; bauen.hidden = f.kategorie !== "bauen"; });
    bauart.addEventListener("change", () => { f.bauart = bauart.value; });
    const plaetze = eingabe("plaetze", "number");
    plaetze.min = "0";
    plaetze.max = "20";
    const orte = el("div", "au-ort");
    const ox = eingabe("x", "number"), oz = eingabe("z", "number");
    orte.dataset.koordgruppe = "";
    ox.dataset.koord = "x";
    oz.dataset.koord = "z";
    orte.append(reihe("X", ox), reihe("Z", oz));
    box.append(reihe("Titel", eingabe("titel", "text", 80)), reihe("Beschreibung", eingabe("beschreibung", "area", 2000)),
      reihe("Material (je Zeile eines, z. B. „64 Stein“)", eingabe("material", "area", 4000)), reihe("Bereich", bereich), reihe("Art", kategorie), bauen,
      reihe("Personen (0 = beliebig viele)", plaetze), reihe("Notizen", eingabe("notizen", "area", 500)), orte);
    if (team()) {
      const l = el("label", "kr-schalter"), k = el("input");
      k.type = "checkbox";
      k.checked = f.offen;
      k.addEventListener("change", () => { f.offen = k.checked; });
      l.append(el("span", "", "Auch ohne Anmeldung sichtbar"), k);
      box.append(l);
    }
    const sichern = taste(f.id ? "Speichern" : "Anlegen", () => speichern(sichern), "kr-knopf au-haupt");
    box.append(sichern, taste("Abbrechen", () => { form = null; meldung = ""; zeichne(); }));
    return box;
  }

  // ---------- Liste und Einzelansicht ----------
  function bild(id) {
    const img = el("img", "au-bild");
    img.alt = "Bild zur Aufgabe";
    const da = bilder.get(id);
    if (da) img.src = da;
    else if (da === undefined) {
      bilder.set(id, "");
      const stand = lauf;
      V.bild(id).then((u) => { if (stand !== lauf || !bilder.has(id)) return URL.revokeObjectURL(u); bilder.set(id, u); zeichne(); }, () => {});
    }
    img.addEventListener("click", () => {
      if (!img.src) return;
      const alles = el("div", "au-vollbild"), gross = el("img");
      gross.src = img.src;
      gross.alt = img.alt;
      alles.append(gross);
      alles.addEventListener("click", () => alles.remove());
      document.body.append(alles);
    });
    return img;
  }

  // Auf hoechstens 1600 Punkte und unter die Grenze des Servers (700 KB) verkleinern, immer als JPEG.
  async function verkleinern(datei) {
    const bild = await createImageBitmap(datei, { imageOrientation: "from-image" });
    let mass = Math.min(1, 1600 / Math.max(bild.width, bild.height)), guete = 0.85;
    for (;;) {
      const c = el("canvas");
      c.width = Math.max(1, Math.round(bild.width * mass));
      c.height = Math.max(1, Math.round(bild.height * mass));
      const g = c.getContext("2d");
      g.fillStyle = "#fff";   // durchsichtige PNGs sonst schwarz
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bild, 0, 0, c.width, c.height);
      const aus = await new Promise((r) => c.toBlob(r, "image/jpeg", guete));
      if (!aus) throw new Error("Das Bild ließ sich nicht umwandeln.");
      if (aus.size <= 700 * 1024) { bild.close(); return aus; }
      if (guete > 0.5) guete -= 0.15;
      else mass *= 0.75;
    }
  }

  async function bildAnhaengen(o, datei) {
    const stand = lauf;
    meldung = "Bild wird hochgeladen …";
    zeichne();
    try {
      const klein = await verkleinern(datei).catch(() => { throw new Error("Das ist kein lesbares Bild."); });
      const id = await V.hochladen(klein);
      if (stand !== lauf) return;
      const jetzt = V.objekt(o.id);   // inzwischen vielleicht geaendert
      if (!jetzt) throw new Error(FEHLER.nicht_gefunden);
      await senden({ aktion: "aendern", objektId: jetzt.id, rev: jetzt.rev, daten: { bilder: [...(jetzt.daten.bilder || []), id] } });
      meldung = "";
      zeichne();
    } catch (e) { if (stand === lauf) scheitern(e); }
  }

  function bildWahl(o) {
    const l = el("label", "kr-knopf au-bildwahl", "Bild hinzufügen"), i = el("input");
    i.type = "file";
    i.accept = "image/*";
    i.hidden = true;
    i.addEventListener("change", () => { if (i.files[0]) bildAnhaengen(o, i.files[0]); });
    l.append(i);
    return l;
  }

  // ---------- Event starten und beenden (nur Team, wie /map event in der Mod) ----------
  function eventSenden(inhalt) {
    const stand = lauf;
    meldung = "";
    V.anfrage({ typ: "event", ...inhalt }).then((a) => {
      if (stand !== lauf) return;
      if (a.ok) eventName = null;
      else meldung = a.fehler === "limit" ? "Zu viele Events." : FEHLER[a.fehler] || "Das hat nicht geklappt.";
      zeichne();
    }, (e) => { if (stand === lauf) scheitern(e); });
  }

  function eventStarten() {
    const name = (eventName || "").trim(), w = welt();
    if (!name) return;
    if (w === -1 || w === undefined) { meldung = "Die Welt ist der Karte noch nicht bekannt."; return zeichne(); }
    eventSenden({ aktion: "anlegen", daten: { name, ...(w === null ? {} : { welt: w }) } });
  }

  function eventZeile(ev) {
    if (ev) {
      const z = el("div", "au-event");
      z.append(el("span", "", `Event „${ev.daten.name}“ läuft.`));
      if (team()) {
        const ende = taste("Beenden", () => {
          if (!ende.dataset.sicher) { ende.dataset.sicher = "1"; ende.textContent = "Wirklich beenden?"; return; }
          eventSenden({ aktion: "aendern", objektId: ev.id, rev: ev.rev, daten: { zustand: "beendet" } });
        }, "au-klein au-rot");
        z.append(ende);
      }
      return z;
    }
    if (!team() || app().lage().alt) return null;
    if (eventName === null) return taste("Event starten", () => { eventName = ""; meldung = ""; zeichne(); });
    const box = el("form", "au-form au-eventform"), i = el("input");
    i.type = "text";
    i.maxLength = 60;
    i.placeholder = "Name des Events";
    i.setAttribute("aria-label", "Name des Events");
    i.value = eventName;
    i.addEventListener("input", () => { eventName = i.value; });
    box.addEventListener("submit", (e) => { e.preventDefault(); eventStarten(); });
    const feldBox = el("div", "au-feld");
    feldBox.append(i);
    box.append(feldBox, taste("Starten", eventStarten, "kr-knopf au-haupt"), taste("Abbrechen", () => { eventName = null; zeichne(); }));
    return box;
  }

  function einzeln(o) {
    const d = o.daten, box = el("div"), nimmt = d.uebernommenVon;
    box.append(taste("‹ Zurück zur Liste", () => { gewaehlt = ""; meldung = ""; zeichne(); }, "au-klein"), el("h3", "au-titel", d.titel));
    const info = [BEREICH[d.bereich] || d.bereich];
    if (o.ort) info.push(`X ${o.ort.x}, Z ${o.ort.z}`);
    if (d.kategorie) info.push(KATEGORIE[d.kategorie] + (d.bauart ? " (" + BAUART[d.bauart] + ")" : "") + (d.vorlage ? ": " + d.vorlage : ""));
    if (d.status === "uebernommen" && nimmt) info.push("übernommen von " + namen(d));
    if (d.plaetze !== undefined && d.plaetze !== 1) info.push(d.plaetze === 0 ? "beliebig viele Personen" : `${uebernehmer(d).length}/${d.plaetze} Personen`);
    if (d.status === "erledigt") info.push("erledigt" + (d.erledigtVon?.name ? " von " + d.erledigtVon.name : ""));
    box.append(el("div", "au-info", info.join(" · ")));
    if (d.beschreibung) box.append(el("p", "au-text", d.beschreibung));
    if (d.notizen) box.append(el("p", "au-text", d.notizen));
    for (const id of d.bilder || []) box.append(bild(id));
    if (helfer() && !app().lage().alt && (d.bilder?.length || 0) < 8) box.append(bildWahl(o));
    if (d.material?.length) {
      const liste = el("div", "au-material");
      liste.append(el("div", "au-info", `Material ${d.material.filter((m) => m.done).length}/${d.material.length}`));
      d.material.forEach((m, i) => {
        const z = el("label", "au-posten"), k = el("input");
        k.type = "checkbox";
        k.checked = m.done === true;
        k.disabled = !helfer();
        k.addEventListener("change", () => tun(o, "aendern", { material: d.material.map((x, j) => (j === i ? { ...x, done: k.checked } : x)) }));
        z.append(k, el("span", "", (m.anzahl ? m.anzahl + " " : "") + m.text));
        liste.append(z);
      });
      box.append(liste);
    }
    if (mitmachen()) {
      const mein = d.status === "uebernommen" && uebernehmer(d).some((p) => p.id === ich());
      const platz = (d.plaetze ?? 1) === 0 || uebernehmer(d).length < (d.plaetze ?? 1);
      if (d.status === "offen" || (d.status === "uebernommen" && !mein && platz)) box.append(taste("Ich mach das", () => tun(o, "uebernehmen"), "kr-knopf au-haupt"));
      if (mein || (d.status === "uebernommen" && team())) box.append(taste("Freigeben", () => tun(o, "freigeben")));
      box.append(taste(d.status === "erledigt" ? "Wieder offen" : "Abhaken", () => tun(o, "abhaken", { erledigt: d.status !== "erledigt" })));
    }
    if (o.ort) box.append(taste("Auf der Karte zeigen", () => zeigeAufKarte(o.dimension, o.ort.x, o.ort.z)));
    if (helfer()) box.append(taste("Bearbeiten", () => bearbeiten(o)));
    if (team()) {
      const weg = taste("Löschen", () => {
        if (!weg.dataset.sicher) { weg.dataset.sicher = "1"; weg.textContent = "Wirklich löschen?"; return; }
        gewaehlt = "";
        tun(o, "loeschen");
      }, "kr-knopf au-rot");
      box.append(weg);
    }
    return box;
  }

  function zeile(o) {
    const d = o.daten, b = taste("", () => {
      gewaehlt = o.id; meldung = ""; zeichne();
      if (o.ort && o.dimension === app().lage().basis) zeigeAufKarte(o.dimension, o.ort.x, o.ort.z);
    }, "au-zeile");
    const unten = [];
    if (d.status === "uebernommen" && d.uebernommenVon) unten.push(namen(d));
    if (d.material?.length) unten.push(`Material ${d.material.filter((m) => m.done).length}/${d.material.length}`);
    else if (o.ort) unten.push(`${o.ort.x} ${o.ort.z}`);
    if (d.bereich !== "karte") unten.push(BEREICH[d.bereich] || d.bereich);
    b.append(el("b", "", d.titel), el("small", "", unten.join(" · ")));
    return b;
  }

  function zeichne() {
    if (!feld || !feld.isConnected) return;
    feld.replaceChildren();
    const ev = laufend();
    const zeileEvent = !ev && (form || gewaehlt) ? null : eventZeile(ev);   // Starten nur ueber der Liste
    if (zeileEvent) feld.append(zeileEvent);
    if (meldung) feld.append(el("div", "au-meldung", meldung));
    if (form && helfer()) return feld.append(formular());
    const o = gewaehlt && V.objekt(gewaehlt);
    // Eine eben angelegte Aufgabe kommt manchmal erst nach der Antwort an: die Wahl bleibt, bis dahin steht die Liste da.
    if (o && o.typ === "task") return feld.append(einzeln(o));
    const alle = aufgaben(), reiter = el("div", "au-karten");
    for (const [wert, name] of FILTER) {
      const n = alle.filter((x) => x.daten.status === wert).length;
      reiter.append(taste(n ? `${name} ${n}` : name, () => { filter = wert; gewaehlt = meldung = ""; zeichne(); }, "au-karte" + (filter === wert ? " an" : "")));
    }
    feld.append(reiter);
    if (helfer() && !app().lage().alt) feld.append(taste("Neue Aufgabe", () => { neuesFormular(); zeichne(); }, "kr-knopf au-haupt"));
    const liste = alle.filter((x) => x.daten.status === filter);
    for (const x of liste) feld.append(zeile(x));
    if (!liste.length) feld.append(el("div", "au-leer", "Keine Aufgaben."));
  }

  window.S26Aufgaben = { oeffne: oeffneAufgabe };

  // Schalter "Aufgaben" neben Marker und Bereichen (rechts in der Mitte); die Leiste von karte.example.org hat ihren eigenen.
  const spalte = document.getElementById("layer-toggle");
  const schalter = el("button", "layer-btn tasks-btn");
  schalter.type = "button";
  schalter.id = "toggle-tasks";
  schalter.title = "Aufgaben";
  schalter.setAttribute("aria-label", "Aufgaben ein oder aus");
  schalter.innerHTML = '<span class="icon"><svg viewBox="0 0 24 24" width="24" height="24" fill="#fff" aria-hidden="true">' + SYMBOL.replace(/^<svg[^>]*>|<\/svg>$/g, "") + "</svg></span>";
  const stand = () => R.schalter("aufgaben").find((e) => e.id === "aufgaben");
  const schalterZeigen = () => { const s = stand(); schalter.hidden = !s; schalter.classList.toggle("off", !!s && !s.an); };
  schalter.addEventListener("click", () => { const s = stand(); if (s) R.schalten("aufgaben", !s.an); schalterZeigen(); });
  if (spalte) spalte.append(schalter);
  schalterZeigen();
  V.beiAenderung(() => queueMicrotask(schalterZeigen));

  R.bereich({
    id: "aufgaben", name: "Aufgaben", platz: 20, sichtbar: () => V.zustand.angemeldet || V.objekte("task").length > 0,
    zeige(el_) {
      feld = el_;
      zeichne();
      // Ein offenes Formular wird bei Aenderungen von aussen nicht neu gebaut, sonst verschwindet die Eingabe.
      return { neu: () => { if (!form && eventName === null) zeichne(); }, weg: () => { feld = null; eventName = null; bilderWeg(); } };
    },
  });

  // "zustand" kommt auch bei jeder Verlaengerung der Anmeldung: nur wenn sich Person, Rechte oder Sicht aendern,
  // wird nichts vom alten Stand behalten (sonst verschwaende alle paar Minuten die offene Eingabe).
  const werJetzt = () => [V.zustand.angemeldet, V.zustand.uuid, V.zustand.rolle, V.zustand.helfer, V.sicht].join();
  let wer = werJetzt();
  V.beiAenderung((was) => {
    if (was !== "objekte" && werJetzt() !== wer) { wer = werJetzt(); vergessen(); zeichne(); }
    R.leisteNeu();
  });
})();
