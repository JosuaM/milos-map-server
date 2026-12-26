// Tag/Nacht (server-karte/OBJEKTE.md, Typ "time"): oben links die Uhr der Oberwelt im Spiel. Ein Klick schaltet Tag/Nacht auf
// der Karte an (nachts wird sie dunkler) oder aus (Uhr durchgestrichen). Ohne frische Meldung eines Spielers ist nichts zu
// sehen, die Seite raet keine Uhrzeit.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  V.oeffentlicheObjekte();

  const TAG = 24000, FRISCH = 600000;   // wie der Server: aelter als zehn Minuten gilt nicht mehr
  const SPRUNG = 1000;                  // groessere Abweichung (Schlafen, Befehl) sofort uebernehmen statt nachziehen
  const SCHLUESSEL = "s26_tagnacht";
  const SONNE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#ffd54a" d="M8 8h8v8H8zM11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4zM3.5 5 5 3.5 7.8 6.3 6.3 7.8zM16.2 17.7l1.5-1.5 2.8 2.8-1.5 1.5zM17.7 7.8 16.2 6.3 19 3.5 20.5 5zM5 20.5 3.5 19l2.8-2.8 1.5 1.5z"/></svg>';
  const MOND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#cfd8ff" d="M9 2h6v3h-3v3h-2v8h2v3h3v3H9v-3H6v-3H3V8h3V5h3z"/></svg>';
  let knopf = null, takt = 0;
  let gezeigt = null, stand = 0;        // angezeigte Ticks und wann sie galten
  let dunkel = 0, anzeige = "";
  let an = true;
  try { an = localStorage.getItem(SCHLUESSEL) !== "aus"; } catch (e) {}

  // Abdunkeln: nur die Kartenbilder, Marker und Koepfe bleiben hell. Daemmerung wie im Spiel (12000 bis 13800, 22200 bis 24000).
  const nachtAnteil = (t) => (t < 12000 ? 0 : t < 13800 ? (t - 12000) / 1800 : t < 22200 ? 1 : (TAG - t) / 1800);
  function abdunkeln(anteil) {
    const stufe = Math.round(anteil * 50) / 50;
    if (stufe === dunkel) return;
    dunkel = stufe;
    const bilder = R.app?.map.getPane("tilePane");
    if (bilder) bilder.style.filter = stufe ? "brightness(" + (1 - 0.42 * stufe).toFixed(3) + ") saturate(" + (1 - 0.22 * stufe).toFixed(3) + ")" : "";
  }

  function weg() {
    clearInterval(takt);
    takt = 0;
    knopf?.remove();
    knopf = null;
    gezeigt = null;
    anzeige = "";
    abdunkeln(0);
  }

  function meldung() {
    const app = R.app, lage = app.lage();
    const welt = window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null;
    if (lage.basis !== "overworld" || welt === undefined) return null;
    return V.objekte("time").find((t) => t.daten.dimension === "overworld" && (welt === null || t.daten.welt === welt) && Date.now() - t.daten.gemeldetAm < FRISCH);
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

  function bauen() {
    R.stil("zeit.css");
    knopf = document.createElement("button");
    knopf.type = "button";
    knopf.className = "tz-zeichen";
    knopf.addEventListener("click", () => {
      an = !an;
      try { localStorage.setItem(SCHLUESSEL, an ? "an" : "aus"); } catch (e) {}
      anzeige = "";
      zeige();
    });
    document.body.append(knopf);
  }

  // Oben links. Liegt dort die Reiterleiste (schmale Geraete), rutscht die Uhr darunter.
  function platz() {
    const leiste = document.getElementById("kr-leiste");
    const r = leiste && !leiste.hidden ? leiste.getBoundingClientRect() : null;
    const eingebettet = document.documentElement.classList.contains("eingebettet");
    const oben = !r ? (eingebettet ? 12 : 104) : r.left > 130 ? Math.round(r.top) : Math.round(r.bottom + 8);
    knopf.style.top = oben + "px";
  }

  function zeige() {
    if (!R.app) return;
    const o = meldung();
    if (!o) { knopf?.remove(); knopf = null; gezeigt = null; anzeige = ""; abdunkeln(0); return; }
    const t = ticks(o);
    abdunkeln(an ? nachtAnteil(t) : 0);
    const nacht = t >= 12542 && t < 23460;               // wie in der Mod: solange man schlafen kann
    const minuten = Math.floor((t * 0.06 + 360) % 1440);   // Tick 0 ist 06:00
    const text = String(Math.floor(minuten / 60)).padStart(2, "0") + ":" + String(minuten % 60).padStart(2, "0");
    if (!knopf) bauen();
    platz();
    const neu = text + nacht + an;
    if (neu === anzeige) return;
    anzeige = neu;
    knopf.innerHTML = nacht ? MOND : SONNE;   // feste Zeichen von oben, keine Eingaben
    knopf.append(text);
    knopf.classList.toggle("aus", !an);
    knopf.setAttribute("aria-pressed", String(an));
    knopf.title = (nacht ? "Nacht" : "Tag") + " im Spiel. Tag/Nacht auf der Karte: " + (an ? "an" : "aus");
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
