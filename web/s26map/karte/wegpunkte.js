// Geteilte Wegpunkte vom Kartenserver (server-karte/OBJEKTE.md). Auf der Karte sind sie ganz normale Marker (map.html fragt
// in getMarkers() hier nach: Damit gelten Suche, Basen der Mitglieder und der Marker-Schalter auch fuer sie), dazu kommt der
// Reiter "Wegpunkte". Das Team bearbeitet per Rechtsklick wie in der Mod; ob es darf, entscheidet allein der Server.
// Was Spieler eingegeben haben, steht hier nur als textContent in der Seite. Geschuetztes bleibt im Arbeitsspeicher.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  R.stil("wegpunkte.css");
  V.oeffentlicheObjekte();   // auch ohne Anmeldung: oeffentliche Sets

  // Welches uebernommene Set welche Markerdateien der Webseite ersetzt (server-karte/migration.mjs). Solange der Server das
  // Set nicht zeigt, kommen die Marker weiter aus den Dateien.
  const UEBERNOMMEN = { waypoint_set_alt_s26: ["markers", "markers_lule", "markers_lotterkiwi", "markers_vyt3xx"] };
  const SICHT = { oeffentlich: "Öffentlich", geschuetzt: "Mitglieder", teamintern: "Team" };
  const DIM = { overworld: "Oberwelt", nether: "Nether", end: "Ende" };
  const FARBEN = [["#e04a4a", "Rot"], ["#ffaa00", "Orange"], ["#ffff55", "Gelb"], ["#55ff55", "Grün"], ["#55ffff", "Türkis"],
    ["#8ab6e8", "Hellblau"], ["#5555ff", "Blau"], ["#ff55ff", "Pink"], ["#aa00aa", "Violett"]];
  const FEHLER = {
    konflikt: "Inzwischen hat jemand anderes etwas geändert. Bitte noch einmal.", kein_recht: "Dafür fehlt dir das Recht.",
    nicht_gefunden: "Das gibt es nicht mehr.", limit: "Die Grenze ist erreicht.", rate: "Zu schnell. Kurz warten.",
  };

  const app = () => R.app;
  const team = () => V.darf("team") && V.sicht !== "oeffentlich";
  // Mitglieder sind ein Text ("A, B") oder die Liste der Mod [{id, name}].
  const namen = (v) => (Array.isArray(v) ? v.map((m) => m.name).join(", ") : v || "");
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
  const schmal = () => window.matchMedia("(max-width: 700px)").matches;

  // ---------- Welten ----------
  let welten, weltenVon = "", weltenAb = 0;   // undefined: noch nicht bekannt, null: diese Karte nimmt jede Welt
  function weltenHolen() {
    const von = String(window.S26_GEMEINSCHAFT || "").replace(/^ws/, "http");
    if (!von || von === weltenVon || Date.now() < weltenAb) return;
    weltenVon = von;
    (window.S26Zusehen ? window.S26Zusehen.kopf() : Promise.resolve(undefined)).then((kopf) => fetch(von + "weltkarte", kopf)).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => { welten = d.welten ?? null; pruefen(); })
      .catch(() => { weltenVon = ""; weltenAb = Date.now() + 20000; });   // die Karte fragt sehr oft: nach einem Fehler erst einmal warten
  }
  // Die gezeigte Welt. Ohne sicheres Wissen (undefined) zeigt die Seite keine Wegpunkte, sonst stuende Event auf der Insel.
  function weltId() {
    const liste = V.zustand.angemeldet ? V.zustand.welten : welten;
    if (!liste) return liste;
    const praefix = app().lage().praefix, haupt = window.S26Karte?.SERVER?.[0]?.welt;
    const passend = liste.filter((w) => (w.praefix || "") === praefix);
    return (passend.find((w) => w.name === haupt) || passend[0])?.id ?? -1;
  }

  // Gemerkt, weil die Karte sehr oft fragt (je Mitglied fuer dessen Basen). Ein neuer Anmeldezustand gilt sofort, damit
  // nach dem Abmelden nichts Geschuetztes aus dem Merker kommt.
  let merker = null, lauf = 0;
  function daten() {
    const welt = app() ? weltId() : undefined;
    if (welt === undefined) return { sets: [], punkte: [] };
    if (merker && merker.welt === welt && merker.lauf === lauf && merker.zustand === V.zustand && merker.sicht === V.sicht) return merker;
    const sets = V.objekte("waypoint_set").filter((s) => welt === null || s.welt === welt)
      .sort((a, b) => (a.daten.ordnung ?? 0) - (b.daten.ordnung ?? 0) || a.daten.name.localeCompare(b.daten.name, "de"));
    const ids = new Set(sets.map((s) => s.id));
    const punkte = V.objekte("waypoint").filter((w) => ids.has(w.daten.set)).sort((a, b) => a.daten.titel.localeCompare(b.daten.titel, "de"));
    return (merker = { sets, punkte, welt, lauf, zustand: V.zustand, sicht: V.sicht });
  }

  // ---------- Orte ----------
  // Gekoppelt ist nur eine Seite gespeichert, die andere wird wie beim Portal gerechnet.
  function ort(wp, dim) {
    const p = wp.daten.positionen || {};
    if (p[dim]) return p[dim];
    if (wp.daten.kopplung === "entkoppelt") return null;
    if (dim === "nether" && p.overworld) return { x: Math.floor(p.overworld.x / 8), z: Math.floor(p.overworld.z / 8), y: p.overworld.y };
    if (dim === "overworld" && p.nether) return { x: p.nether.x * 8, z: p.nether.z * 8, y: p.nether.y };
    return null;
  }
  // Neue Positionen: Gekoppelt bleibt nur die gerade gesetzte Seite gespeichert, die andere folgt ihr.
  function gesetzt(wp, neu) {
    const p = { ...wp.daten.positionen, ...neu };
    if (wp.daten.kopplung !== "entkoppelt") {
      if (neu.nether) delete p.overworld;
      else if (neu.overworld) delete p.nether;
    }
    return p;
  }
  // Auf welcher Karte der Webseite ein Punkt liegt: in deren Ausschnitt, sonst die naechste.
  let ausschnitte = null;
  function karteVon(wp) {
    if (app().lage().gemeinschaft) return app().lage().karte;
    const o = ort(wp, "overworld") || { x: 0, z: 0 };
    ausschnitte ||= Object.entries(window.S26Karte.karten()).map(([k, v]) => [k, v.world]);
    let beste = "insel", weite = Infinity;
    for (const [k, w] of ausschnitte) {
      const dx = Math.max(w.x0 - o.x, 0, o.x - w.x0 - w.width), dz = Math.max(w.z0 - o.z, 0, o.z - w.z0 - w.height);
      if (dx * dx + dz * dz < weite) { weite = dx * dx + dz * dz; beste = k; }
    }
    return beste;
  }

  // ---------- Befehle der Mod ----------
  // Set-Namen mit Leerzeichen stehen in Anfuehrungszeichen, der Name des Punkts ist der Rest der Zeile.
  const wort = (s) => (/^[A-Za-z0-9_.+-]+$/.test(s) ? s : '"' + s.replace(/["\\]/g, "\\$&") + '"');
  const befehlPunkt = (set, wp) => "/map coords " + wort(set.daten.name) + " " + wp.daten.titel;
  const befehlSet = (set) => "/map waypoints " + wort(set.daten.name);

  function kopieren(text, knopf) {
    const alt = knopf.textContent;
    const fertig = () => { knopf.textContent = "Kopiert!"; setTimeout(() => { knopf.textContent = alt; }, 1500); };
    navigator.clipboard.writeText(text).then(fertig).catch(() => {
      const ta = el("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      fertig();
    });
  }
  const koordText = (o) => [o.x, o.y, o.z].filter((v) => v !== undefined && v !== null).join(" ");

  // ---------- Marker der Karte ----------
  const teil = (id) => String(id ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 40);
  let symbole = null;
  function marker(key, statisch, meta) {
    const { sets, punkte } = daten();
    if (!sets.length) return statisch;
    const datei = "markers" + (key === "insel" ? "" : "_" + key);
    const ersetzt = sets.some((s) => UEBERNOMMEN[s.id]?.includes(datei));
    const dim = app().lage().basis, f = dim === "nether" ? 8 : 1;
    const setVon = new Map(sets.map((s) => [s.id, s]));
    const alt = new Map(statisch.map((m) => [teil(m.id), m]));
    symbole ||= new Set(S26Style.iconList().map((i) => i.key));
    const aus = [];
    for (const wp of punkte) {
      const o = ort(wp, dim);
      if (!o || karteVon(wp) !== key) continue;
      const d = wp.daten;
      // Uebernommene Marker behalten ihre alte Nummer: eigene Namen (account.js) und Fotodaten haengen daran.
      const herkunft = /^wp_alt_markers(?:_(?:lule|lotterkiwi|vyt3xx))?_(.+)$/.exec(wp.id)?.[1];
      const vorher = herkunft ? alt.get(herkunft) : null;
      aus.push({
        id: vorher?.id || herkunft || wp.id, wp: wp.id, eigen: !herkunft,
        title: d.titel, description: d.beschreibung || "", color: d.farbe || setVon.get(d.set)?.daten.farbe, user: namen(d.mitglieder),
        icon: symbole.has(d.icon) || /^mc-[a-z0-9_]+$/.test(d.icon || "") ? d.icon : undefined,
        photos: (d.fotos || []).map((src) => ({ src, date: vorher?.photos?.find((p) => p.src === src)?.date })),
        x: o.x * f - meta.x0, y: meta.height - (o.z * f - meta.z0), coordX: o.x, coordZ: o.z,
        befehl: befehlPunkt(setVon.get(d.set), wp),
      });
    }
    return ersetzt ? aus : statisch.concat(aus);
  }

  // Nur wenn sich an den Wegpunkten etwas geaendert hat, zeichnet die Karte ihre Marker neu.
  let stand = "";
  function pruefen() {
    if (!app()) return;
    weltenHolen();
    const { sets, punkte } = daten();
    const neu = sets.concat(punkte).map((o) => o.id + "." + o.rev).join();
    if (neu === stand) return;
    stand = neu;
    menueZu();
    app().markerNeu();
    R.leisteNeu();
  }

  // ---------- Meldung ----------
  let meldung = null, meldungUhr = 0;
  function melde(text) {
    meldung?.remove();
    meldung = el("div", "wp-meldung", text);
    meldung.setAttribute("role", "status");
    document.body.append(meldung);
    clearTimeout(meldungUhr);
    meldungUhr = setTimeout(() => meldung.remove(), 5000);
  }

  async function senden(inhalt) {
    const a = await V.anfrage(inhalt);
    if (!a.ok) throw new Error(FEHLER[a.fehler] || a.hinweis || "Das hat nicht geklappt.");
    return a;
  }
  const tun = (inhalt) => senden(inhalt).catch((e) => melde(e.message));
  const aendern = (o, felder) => tun({ aktion: "aendern", typ: o.typ, objektId: o.id, rev: o.rev, daten: felder });

  // Loeschen erst beim zweiten Druck.
  function loeschTaste(frage, wirklich, klasse) {
    const b = taste("Löschen", () => {
      if (b.dataset.sicher) { wirklich(); return; }
      b.dataset.sicher = "1";
      b.textContent = frage;
    }, klasse + " wp-rot");
    return b;
  }

  // ---------- Verschieben ----------
  let zug = null;
  function zugEnde() {
    if (!zug) return;
    app().map.off("click", zug.klick);
    zug.leiste.remove();
    zug = null;
  }
  function verschieben(id) {
    zugEnde();
    R.schliesse();
    const leiste = el("div", "wp-meldung", "Neue Stelle anklicken");
    leiste.append(taste("Abbrechen", zugEnde, "wp-klein"));
    document.body.append(leiste);
    const klick = (e) => {
      const wp = V.objekt(id), dim = app().lage().basis;
      const [x, z] = app().block(e.latlng), y = wp ? ort(wp, dim)?.y : undefined;   // die Hoehe bleibt
      zugEnde();
      if (wp && team()) aendern(wp, { positionen: gesetzt(wp, { [dim]: { ...(y === undefined ? {} : { y }), x, z } }) });
    };
    zug = { klick, leiste };
    app().map.once("click", klick);
  }

  function koppeln(wp) {
    const dim = app().lage().basis, p = wp.daten.positionen;
    if (wp.daten.kopplung === "entkoppelt") {
      // Die andere Seite wird neu aus der gerechnet, auf der man gerade steht.
      const positionen = { ...p };
      delete positionen[dim === "nether" ? "overworld" : "nether"];
      aendern(wp, { positionen, kopplung: "gekoppelt" });
    } else {
      aendern(wp, { positionen: { ...p, overworld: ort(wp, "overworld"), nether: ort(wp, "nether") }, kopplung: "entkoppelt" });
    }
  }

  // ---------- Menue auf einem Wegpunkt ----------
  let menue = null;
  function menueZu() {
    menue?.remove();
    menue = null;
  }
  function menueAuf(id, x, y) {
    const wp = app() && V.objekt(id);
    if (!wp) return false;
    menueZu();
    menue = el("div", "wp-menue");
    menue.append(el("strong", "", wp.daten.titel));
    const dim = app().lage().basis, o = ort(wp, dim), set = V.objekt(wp.daten.set);
    if (o) {
      const b = taste("Koordinaten kopieren", () => kopieren(koordText(o), b));
      menue.append(b);
    }
    if (set) {
      const b = taste("Befehl kopieren", () => kopieren(befehlPunkt(set, wp), b));
      menue.append(b);
    }
    if (team()) {
      menue.append(taste("Bearbeiten", () => { menueZu(); bearbeite(wp); }));
      menue.append(taste("Verschieben", () => { menueZu(); verschieben(id); }));
      if (dim !== "end" && ort(wp, "overworld") && ort(wp, "nether")) {
        menue.append(taste(wp.daten.kopplung === "entkoppelt" ? "Nether koppeln" : "Nether entkoppeln", () => { menueZu(); koppeln(wp); }));
      }
      menue.append(loeschTaste("Wirklich löschen?", () => { menueZu(); tun({ aktion: "loeschen", typ: "waypoint", objektId: wp.id, rev: wp.rev }); }, "kr-knopf"));
    }
    document.body.append(menue);
    menue.style.left = Math.max(8, Math.min(x, innerWidth - menue.offsetWidth - 8)) + "px";
    menue.style.top = Math.max(8, Math.min(y, innerHeight - menue.offsetHeight - 8)) + "px";
    return true;
  }
  document.addEventListener("pointerdown", (e) => { if (menue && !menue.contains(e.target)) menueZu(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { menueZu(); zugEnde(); } });

  // ---------- Formulare (im Seitenfeld) ----------
  let entwurf = null;   // { art: "punkt"|"set", id?, ... }: was gerade bearbeitet wird
  const ich = () => String(window.S26Account?.me?.id || "");

  function bearbeite(wp) {
    const d = wp.daten, dim = app().lage().basis, seiten = {};
    if (d.kopplung === "entkoppelt") for (const s of ["overworld", "nether"]) seiten[s] = { ...(ort(wp, s) || {}) };
    else if (ort(wp, dim)) seiten[dim] = { ...ort(wp, dim) };
    else for (const [s, p] of Object.entries(d.positionen)) seiten[s] = { ...p };
    entwurf = {
      art: "punkt", id: wp.id, rev: wp.rev, wer: ich(), set: d.set, titel: d.titel, beschreibung: d.beschreibung || "",
      mitglieder: namen(d.mitglieder), mitgliederAnfang: namen(d.mitglieder), icon: d.icon || "", farbe: d.farbe || "", hatIcon: !!d.icon, hatFarbe: !!d.farbe,
      seiten, anfang: JSON.stringify(seiten),
    };
    R.oeffne("wegpunkte");
  }
  let letztesSet = "";
  function neuerPunkt(x, z) {
    const { sets } = daten(), dim = app().lage().basis;
    entwurf = {
      art: "punkt", wer: ich(), set: (sets.find((s) => s.id === letztesSet) || sets[0])?.id || "", titel: "", beschreibung: "",
      mitglieder: "", icon: "", farbe: "", seiten: { [dim]: { x, z } }, setName: "", setSicht: "geschuetzt",
    };
    R.oeffne("wegpunkte");
  }

  function feld(form, name, eingabe, halter, schluessel) {
    const zeile = el("label", "wp-feld");
    eingabe.value = halter[schluessel] ?? "";
    eingabe.addEventListener("input", () => { halter[schluessel] = eingabe.value; });
    zeile.append(el("span", "", name), eingabe);
    form.append(zeile);
    return eingabe;
  }
  const eingabe = (art, max) => {
    const e = el(art === "textarea" ? "textarea" : "input");
    if (art === "textarea") e.rows = 3;
    else e.type = art;
    if (max) e.maxLength = max;
    return e;
  };
  const auswahl = (liste) => {
    const s = el("select");
    for (const [wert, text] of liste) {
      const o = el("option", "", text);
      o.value = wert;
      s.append(o);
    }
    return s;
  };
  const sichtAuswahl = () => auswahl(Object.entries(SICHT));

  async function setAnlegen(name, sichtbarkeit, farbe) {
    const welt = weltId();
    if (welt === -1 || welt === undefined) throw new Error("Diese Welt ist im Kartenserver noch nicht angelegt.");
    const a = await senden({ aktion: "anlegen", typ: "waypoint_set", daten: { name, sichtbarkeit, ...(farbe ? { farbe } : {}), ...(welt === null ? {} : { welt }) } });
    return a.objekt.id;
  }

  async function speicherSet(e) {
    const name = e.name.trim();
    if (!e.id) { await setAnlegen(name, e.sichtbarkeit, e.farbe); return; }
    const felder = { name, sichtbarkeit: e.sichtbarkeit, beschreibung: e.beschreibung };
    if (e.farbe !== (V.objekt(e.id)?.daten.farbe || "")) felder.farbe = e.farbe || null;   // null nimmt die Farbe weg
    await senden({ aktion: "aendern", typ: "waypoint_set", objektId: e.id, rev: e.rev, daten: felder });
  }

  async function speicherPunkt(e) {
    const positionen = {};
    for (const [dim, p] of Object.entries(e.seiten)) {
      const y = String(p.y ?? "").trim();
      positionen[dim] = { x: Math.round(Number(p.x)), z: Math.round(Number(p.z)), ...(y ? { y: Math.round(Number(y)) } : {}) };
    }
    const felder = { titel: e.titel.trim(), beschreibung: e.beschreibung, mitglieder: e.mitglieder.trim() };
    // Die Mitgliederliste der Mod (mit UUIDs) nicht durch den gleichen Text ersetzen.
    if (e.id && felder.mitglieder === e.mitgliederAnfang) delete felder.mitglieder;
    if (e.icon) felder.icon = e.icon;
    if (e.farbe) felder.farbe = e.farbe;
    if (!e.id) {
      // Die Nummer eines gleich mit angelegten Sets wird gemerkt: Ein zweiter Versuch legt kein zweites an.
      if (!e.set) e.set = await setAnlegen(e.setName.trim(), e.setSicht);
      letztesSet = e.set;
      await senden({ aktion: "anlegen", typ: "waypoint", daten: { set: e.set, positionen, kopplung: "gekoppelt", ...felder } });
      return;
    }
    // Unveraenderte Orte bleiben, wie sie gespeichert sind (sonst wechselt bei gekoppelten Punkten die gefuehrte Seite).
    const wp = V.objekt(e.id);
    if (wp && JSON.stringify(e.seiten) !== e.anfang) felder.positionen = gesetzt(wp, positionen);
    await senden({ aktion: "aendern", typ: "waypoint", objektId: e.id, rev: e.rev, daten: felder });
  }

  function formular(halter, zurueck) {
    const e = entwurf, form = el("form", "wp-form"), fehler = el("p", "wp-fehler");
    if (e.art === "punkt") {
      if (!e.id) {
        const s = feld(form, "Set", auswahl(daten().sets.map((x) => [x.id, x.daten.name]).concat([["", "Neues Set …"]])), e, "set");
        const neu = el("div");
        const name = feld(neu, "Set-Name", eingabe("text", 60), e, "setName");
        feld(neu, "Sichtbar für", sichtAuswahl(), e, "setSicht");
        const zeigen = () => { neu.hidden = !!s.value; name.required = !s.value; };
        s.addEventListener("change", zeigen);
        zeigen();
        form.append(neu);
      }
      feld(form, "Name", eingabe("text", 80), e, "titel").required = true;
      for (const [dim, p] of Object.entries(e.seiten)) {
        const reihe = el("fieldset", "wp-reihe");
        reihe.append(el("legend", "", DIM[dim]));
        reihe.dataset.koordgruppe = "";   // drei Zahlen einfuegen fuellt X, Y, Z (assets/koordinaten.js)
        for (const achse of ["x", "y", "z"]) {
          const i = feld(reihe, achse.toUpperCase(), eingabe("number"), p, achse);
          i.step = "1";
          i.dataset.koord = achse;
          i.required = achse !== "y";
        }
        form.append(reihe);
      }
      feld(form, "Beschreibung", eingabe("textarea", 1000), e, "beschreibung");
      feld(form, "Mitglieder", eingabe("text", 200), e, "mitglieder").placeholder = "Minecraft-Namen, mit Komma";
      // "Ohne" und "Automatisch" nur, solange nichts gewaehlt ist: Der Server kann beides noch nicht wieder entfernen.
      feld(form, "Symbol", auswahl((e.hatIcon ? [] : [["", "Ohne"]]).concat(S26Style.iconList().map((i) => [i.key, i.label]))), e, "icon");
      const eigene = e.farbe && !FARBEN.some((f) => f[0] === e.farbe) ? [[e.farbe, "Wie bisher"]] : [];
      feld(form, "Farbe", auswahl((e.hatFarbe ? [] : [["", "Automatisch"]]).concat(FARBEN, eigene)), e, "farbe");
    } else {
      feld(form, "Set-Name", eingabe("text", 60), e, "name").required = true;
      feld(form, "Sichtbar für", sichtAuswahl(), e, "sichtbarkeit");
      const sonst = e.farbe && !FARBEN.some((f) => f[0] === e.farbe) ? [[e.farbe, "Wie bisher"]] : [];
      feld(form, "Farbe", auswahl([["", "Automatisch"], ...FARBEN, ...sonst]), e, "farbe");
      feld(form, "Beschreibung", eingabe("textarea", 500), e, "beschreibung");
    }
    const speichern = el("button", "kr-knopf wp-haupt", "Speichern");
    speichern.type = "submit";
    form.append(fehler, speichern, taste("Abbrechen", () => { entwurf = null; zurueck(); }));
    form.addEventListener("submit", async (x) => {
      x.preventDefault();
      speichern.disabled = true;
      fehler.textContent = "";
      try {
        await (e.art === "punkt" ? speicherPunkt(e) : speicherSet(e));
        if (entwurf === e) entwurf = null;
        if (form.isConnected) zurueck();
      } catch (f) {
        fehler.textContent = f.message;
        speichern.disabled = false;
        // Nach einem Konflikt gilt der neue Stand als Ausgang fuer den naechsten Versuch.
        if (e.id) e.rev = V.objekt(e.id)?.rev ?? e.rev;
      }
    });
    halter.replaceChildren(form);
  }

  // ---------- Reiter ----------
  const zugeklappt = new Set();
  function zeige(halter) {
    let liste = null;   // null, solange ein Formular offen ist: Es bleibt stehen, sonst gingen die Eingaben verloren.
    const oeffneFormular = (neu) => {
      entwurf = { wer: ich(), ...neu };
      liste = null;
      formular(halter, zeichneListe);
    };
    function zeichneListe() {
      liste = el("div");
      const { sets, punkte } = daten();
      if (team()) liste.append(taste("Neues Set", () => oeffneFormular({ art: "set", name: "", sichtbarkeit: "geschuetzt", farbe: "", beschreibung: "" })));
      if (!sets.length) liste.append(el("p", "wp-leer", "Noch keine Wegpunkte."));
      for (const set of sets) {
        const meine = punkte.filter((w) => w.daten.set === set.id);
        const block = el("details", "wp-set"), kopf = el("summary");
        block.open = !zugeklappt.has(set.id);
        block.addEventListener("toggle", () => { if (block.open) zugeklappt.delete(set.id); else zugeklappt.add(set.id); });
        if (set.daten.farbe) {
          const punkt = el("i", "wp-farbe");
          punkt.style.background = set.daten.farbe;
          kopf.append(punkt);
        }
        kopf.append(el("span", "wp-name", set.daten.name));
        if (set.sichtbarkeit !== "oeffentlich") kopf.append(el("span", "wp-marke", SICHT[set.sichtbarkeit] || set.sichtbarkeit));
        kopf.append(el("small", "", String(meine.length)));
        block.append(kopf);
        const leiste = el("div", "wp-tasten");
        const b = taste("Set-Befehl kopieren", () => kopieren(befehlSet(set), b), "wp-klein");
        b.title = befehlSet(set);
        leiste.append(b);
        if (team()) {
          leiste.append(taste("Bearbeiten", () => oeffneFormular({ art: "set", id: set.id, rev: set.rev, name: set.daten.name,
            sichtbarkeit: set.sichtbarkeit, farbe: set.daten.farbe || "",
            beschreibung: set.daten.beschreibung || "" }), "wp-klein"));
          leiste.append(loeschTaste(meine.length ? "Set und " + meine.length + " Wegpunkte löschen?" : "Wirklich löschen?",
            () => tun({ aktion: "loeschen", typ: "waypoint_set", objektId: set.id, rev: set.rev }), "wp-klein"));
        }
        block.append(leiste);
        for (const wp of meine) block.append(zeileVon(set, wp));
        liste.append(block);
      }
      halter.replaceChildren(liste);
    }
    if (entwurf && entwurf.wer !== ich()) entwurf = null;
    if (entwurf && team()) formular(halter, zeichneListe);
    else zeichneListe();
    return { neu: () => { if (liste) zeichneListe(); } };
  }

  function zeileVon(set, wp) {
    const zeile = el("div", "wp-zeile");
    const name = taste(wp.daten.titel, () => {
      const key = karteVon(wp);
      // Auf einer anderen Karte beginnt die Ansicht in der Oberwelt.
      if (!ort(wp, key === app().lage().karte ? app().lage().basis : "overworld")) { melde("Dieser Wegpunkt liegt in einer anderen Dimension."); return; }
      if (schmal()) R.schliesse();
      app().gehe(key, wp.id);
    }, "wp-ziel");
    name.addEventListener("contextmenu", (e) => { e.preventDefault(); menueAuf(wp.id, e.clientX, e.clientY); });
    zeile.append(name);
    const o = ort(wp, app().lage().basis);
    if (o) {
      const b = taste("Kopieren", () => kopieren(koordText(o), b), "wp-klein");
      b.title = koordText(o);
      zeile.append(b);
    }
    const c = taste("Befehl", () => kopieren(befehlPunkt(set, wp), c), "wp-klein");
    c.title = befehlPunkt(set, wp);
    zeile.append(c);
    if (team()) {
      const m = taste("⋯", () => { const r = m.getBoundingClientRect(); menueAuf(wp.id, r.left, r.bottom + 4); }, "wp-klein");
      m.setAttribute("aria-label", "Mehr zu " + wp.daten.titel);
      zeile.append(m);
    }
    return zeile;
  }

  // ---------- Anschliessen ----------
  R.bereich({ id: "wegpunkte", name: "Wegpunkte", platz: 10, sichtbar: () => team() || daten().sets.length > 0, zeige });
  R.kontext((o) => (team() ? [{ name: "Wegpunkt hier", tun: () => neuerPunkt(o.x, o.z) }] : []));
  // Ohne Namen (kein Schalter): Die Ebene dient nur dazu, nach dem Start und bei Kartenwechsel nachzusehen.
  let ansicht = "";
  R.ebene({ id: "wegpunkte", zeichne: () => {
    const l = app().lage(), jetzt = l.karte + " " + l.dimension;
    if (jetzt !== ansicht) { ansicht = jetzt; menueZu(); zugEnde(); }
    pruefen();
  } });
  let rechte = "";
  V.beiAenderung((was) => {
    lauf++;
    // Menue und Verschieben nur bei anderer Person, Rolle oder Sicht abbrechen, nicht beim blossen Erneuern der Anmeldung.
    const jetzt = V.zustand.angemeldet + " " + V.zustand.rolle + " " + V.sicht;
    if (jetzt !== rechte) { rechte = jetzt; menueZu(); zugEnde(); }
    if (was === "zustand" && !window.S26Account?.me) entwurf = null;
    pruefen();
  });

  window.S26Wegpunkte = {
    weltId: () => (app() ? (weltenHolen(), weltId()) : undefined),
    marker: (key, statisch, meta) => (app() ? marker(key, statisch, meta) : statisch),
    stand: () => (app() ? stand + "|" + app().lage().basis : ""),
    menue: menueAuf,
  };
})();
