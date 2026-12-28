// Tag/Nacht (server-karte/OBJEKTE.md, Typ "time"): oben rechts wie in der Mod die Koordinaten (unter der Maus, sonst Mitte;
// nicht im Rahmen von karte.example.org, dort stehen sie ueber der unteren Leiste),
// "Tag" oder "Nacht" und die Uhrzeit der Oberwelt im Spiel. Die Karte folgt der Spielzeit (nachts wird sie dunkler). Ein Klick
// auf Tag/Nacht schaltet die Ansicht um und haelt sie fest; weicht sie von der echten Tageszeit ab, ist das Wort
// durchgestrichen. Ein Klick auf die Uhrzeit haelt die Ansicht, wie sie ist (Uhrzeit durchgestrichen), noch einer folgt wieder.
// Ohne frische Meldung eines Spielers wird von der letzten weitergerechnet ("≈"), Tag oder Nacht steht immer da.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  V.oeffentlicheObjekte();

  const TAG = 24000, FRISCH = 600000;   // wie der Server: aelter als zehn Minuten gilt nicht mehr
  const SPRUNG = 1000;                  // groessere Abweichung (Schlafen, Befehl) sofort uebernehmen statt nachziehen
  const SCHLUESSEL = "s26_uhr_ansicht";   // "" = der Spielzeit folgen, sonst die festgehaltene Dunkelheit 0 bis 1
  const VERWALTUNG = document.documentElement.classList.contains("verwaltung");   // dort stehen die Koordinaten schon oben
  let uhr = null, ort = null, wort = null, zeit = null, takt = 0, maus = null;
  let gezeigt = null, stand = 0;        // angezeigte Ticks und wann sie galten
  let dunkel = 0, licht = false;
  let fest = null;
  try {
    const w = localStorage.getItem(SCHLUESSEL);
    if (w) fest = Math.max(0, Math.min(1, Number(w) || 0));
    else if (w === null && localStorage.getItem("s26_tagnacht") === "aus") fest = 0;   // der fruehere Schalter "Nacht aus"
  } catch (e) {}
  function festhalten(wert) {
    fest = wert;
    try { localStorage.setItem(SCHLUESSEL, wert === null ? "" : String(wert)); } catch (e) {}
    zeige();
  }

  // Abdunkeln: nur die Kartenbilder, Marker und Koepfe bleiben hell. Die Blockkarte legt eine Nacht mit dem Licht von Fackeln und
  // Laternen darueber (blockkacheln.js, nacht); alte Kartenbilder ohne Blockdaten werden nur dunkler. Daemmerung wie im Spiel (12000 bis 13800, 22200 bis 24000).
  const nachtAnteil = (t) => (t < 12000 ? 0 : t < 13800 ? (t - 12000) / 1800 : t < 22200 ? 1 : (TAG - t) / 1800);
  function abdunkeln(anteil) {
    const stufe = Math.round(anteil * 50) / 50;
    // Jedes Mal melden: Eine neue Blockkarte (andere Karte, alter Stand) soll die Nacht gleich mitbekommen.
    const mitLicht = !!window.S26Bloecke?.nacht?.(stufe);
    if (stufe === dunkel && mitLicht === licht) return;
    dunkel = stufe;
    licht = mitLicht;
    const bilder = R.app?.map.getPane("tilePane");
    if (bilder) bilder.style.filter = stufe && !licht ? "brightness(" + (1 - 0.42 * stufe).toFixed(3) + ") saturate(" + (1 - 0.22 * stufe).toFixed(3) + ")" : "";
  }

  function weg() {
    clearInterval(takt);
    takt = 0;
    uhr?.remove();
    uhr = null;
    R.app?.map.off("mousemove", bewegt);
    R.app?.map.off("move", zeigeOrt);
    gezeigt = null;
    abdunkeln(0);
  }

  function meldung() {
    const app = R.app, lage = app.lage();
    const welt = window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null;
    if (lage.basis !== "overworld" || welt === undefined) return null;
    // Die neueste Meldung, auch eine alte: dann wird geschaetzt.
    return V.objekte("time").filter((t) => t.daten.dimension === "overworld" && (welt === null || t.daten.welt === welt)).sort((a, b) => b.daten.gemeldetAm - a.daten.gemeldetAm)[0] || null;
  }

  // Die Uhr laeuft gleichmaessig mit 20 Ticks je Sekunde. Neue Meldungen weichen um ein paar Ticks ab: das wird
  // hoechstens halb so schnell bzw. anderthalb mal so schnell nachgezogen, nie gesprungen.
  function ticks(o) {
    const soll = o.daten.ticks + (Date.now() - o.daten.gemeldetAm) / 50;
    const jetzt = performance.now();
    if (gezeigt === null) gezeigt = soll;
    else {
      const lauf = (jetzt - stand) / 50;
      const ab = ((((soll - gezeigt - lauf) % TAG) + TAG * 1.5) % TAG) - TAG / 2;
      gezeigt = Math.abs(ab) > SPRUNG ? soll : gezeigt + lauf + Math.max(-lauf / 2, Math.min(lauf / 2, ab));
    }
    stand = jetzt;
    return ((gezeigt % TAG) + TAG) % TAG;
  }

  // ---------- Anzeige ----------
  function zeigeOrt() {
    if (!ort || !R.app) return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const [x, z] = R.app.block(maus && !touch ? maus : R.app.map.getCenter());
    const text = "X " + x + "  Z " + z;
    if (ort.textContent !== text) ort.textContent = text;
  }
  function bewegt(e) {
    maus = e.latlng;
    zeigeOrt();
  }

  const spanne = (klasse) => {
    const e = document.createElement("span");
    e.className = klasse;
    return e;
  };
  function bauen() {
    R.stil("zeit.css");
    uhr = document.createElement("div");
    uhr.className = "tz-uhr";
    ort = spanne("tz-ort");
    wort = document.createElement("button");
    zeit = document.createElement("button");
    wort.type = zeit.type = "button";
    wort.className = "tz-wort";
    zeit.className = "tz-zeit";
    wort.addEventListener("click", () => festhalten(wort.textContent === "Nacht" ? 0 : 1));
    zeit.addEventListener("click", () => festhalten(fest === null ? dunkel : null));
    if (!VERWALTUNG && !document.documentElement.classList.contains("eingebettet")) uhr.append(ort);
    uhr.append(wort, zeit);
    document.body.append(uhr);
    R.app.map.on("mousemove", bewegt);
    R.app.map.on("move", zeigeOrt);
  }

  function zeige() {
    if (!R.app) return;
    if (!uhr) bauen();
    zeigeOrt();
    const oberwelt = R.app.lage().basis === "overworld";
    const o = meldung(), alt = !!o && Date.now() - o.daten.gemeldetAm >= FRISCH;
    if (!o || alt) gezeigt = null;
    // t: die gemeldete Spielzeit. Ist die Meldung alt, wird von ihr weitergerechnet (ungefaehr); die Karte folgt auch dann.
    const t = o && !alt ? ticks(o) : null;
    const etwa = alt ? (((o.daten.ticks + (Date.now() - o.daten.gemeldetAm) / 50) % TAG) + TAG) % TAG : t;
    const nacht = etwa !== null && etwa >= 12542 && etwa < 23460;   // wie in der Mod: solange man schlafen kann
    abdunkeln(!oberwelt ? 0 : fest !== null ? fest : etwa !== null ? nachtAnteil(etwa) : 0);
    window.S26Bloecke?.tageszeit?.(oberwelt ? etwa : null);   // die Schatten folgen immer der Spielzeit, auch bei festgehaltener Ansicht
    const gewaehlt = fest !== null ? fest >= 0.5 : nacht;
    wort.hidden = !oberwelt;
    zeit.hidden = !oberwelt || etwa === null;
    uhr.hidden = !ort.isConnected && wort.hidden && zeit.hidden;
    wort.textContent = gewaehlt ? "Nacht" : "Tag";
    wort.classList.toggle("tz-ab", etwa !== null && gewaehlt !== nacht);
    wort.title = "Ansicht der Karte: " + wort.textContent + ". Klick schaltet um und hält die Ansicht fest.";
    if (etwa !== null) {
      const minuten = Math.floor((etwa * 0.06 + 360) % 1440);   // Tick 0 ist 06:00
      const text = (alt ? "≈ " : "") + String(Math.floor(minuten / 60)).padStart(2, "0") + ":" + String(minuten % 60).padStart(2, "0");
      if (zeit.textContent !== text) zeit.textContent = text;
    }
    zeit.classList.toggle("tz-ab", fest !== null);
    zeit.setAttribute("aria-pressed", String(fest === null));
    zeit.title = fest === null && alt ? "Geschätzt: gerade meldet niemand mit der Mod die Spielzeit." : fest === null ? "Die Karte folgt der Spielzeit. Klick hält die Ansicht fest." : "Die Ansicht ist festgehalten. Klick folgt wieder der Spielzeit.";
  }

  R.ebene({
    id: "zeit",
    zeichne() {
      if (!takt) takt = setInterval(zeige, 200);   // eine Spielminute dauert 0,83 Sekunden
      zeige();
    },
    aus: weg,
  });
})();
