// Hoehenregler der Hoehlenkarte: nur fuer angemeldete Mitglieder, denn nur sie bekommen die geschuetzte Schicht, in der die
// Hoehlen liegen (server-karte/src/hoehlen.js). Ein Knopf unten links schaltet ihn ein und aus (gemerkt, anfangs aus). Ganz oben die Oberflaeche, darunter stufenlos jede Hoehe: Gezeigt wird je
// Stelle der hoechste Hoehlenboden unter der Hoehe (blockkacheln.js). Nur in der Oberwelt.
(function () {
  const TIEF = -60, HOCH = 99, OBEN = HOCH + 1;   // der oberste Anschlag ist die Oberflaeche
  const SCHLUESSEL = "s26_hoehle_regler";
  let app = null, kasten = null, knopf = null, regler = null, schild = null, warten = 0;
  let an = false;
  try { an = localStorage.getItem(SCHLUESSEL) === "an"; } catch (e) {}

  function da() {
    if (!app || !window.S26Bloecke?.geschuetzt.da()) return false;
    const l = app.lage();
    return l.basis === "overworld" && !l.alt;
  }

  const name = (wert) => (wert === OBEN ? "Oben" : "Y " + wert);

  function zeigen(stufe) {
    if ((window.S26Hoehle || "") === stufe) return;
    window.S26Hoehle = stufe;
    app.neuZeigen();
  }

  function stand() {
    if (!kasten) return;
    const darf = da();
    knopf.hidden = !darf;
    knopf.classList.toggle("an", an);
    knopf.setAttribute("aria-pressed", String(an));
    kasten.hidden = !darf || !an;
    if (!darf || !an) { clearTimeout(warten); regler.value = OBEN; schild.textContent = name(OBEN); zeigen(""); }
  }

  function bauen() {
    const stil = document.createElement("style");
    stil.textContent = `
      #hoehle, #hoehle-knopf { position: fixed; left: 12px; z-index: 2500; color: #fff; font: 600 12px "Roboto", system-ui, Arial, sans-serif;
        background: rgba(46, 54, 70, .56); border: 1px solid rgba(255, 255, 255, .16); box-shadow: 0 12px 40px rgba(0, 0, 0, .35), inset 0 1px 0 rgba(255, 255, 255, .22);
        -webkit-backdrop-filter: blur(20px) saturate(165%) brightness(1.18); backdrop-filter: blur(20px) saturate(165%) brightness(1.18); }
      #hoehle-knopf { bottom: 12px; width: 54px; height: 54px; box-sizing: border-box; padding: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; cursor: pointer; }
      #hoehle-knopf.an { background: rgba(120, 132, 158, .75); }
      #hoehle { bottom: 74px; width: 54px; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 0 10px; border-radius: 26px; }
      #hoehle[hidden], #hoehle-knopf[hidden] { display: none; }
      #hoehle input { writing-mode: vertical-lr; direction: rtl; width: 16px; height: min(260px, 40vh); accent-color: #fff; cursor: pointer; margin: 0; }
      #hoehle span { white-space: nowrap; min-height: 14px; }
      @media (max-width: 900px) { html.eingebettet #hoehle-knopf { bottom: 76px; } html.eingebettet #hoehle { bottom: 138px; } }
      @media (max-width: 700px) { html.eingebettet #hoehle-knopf { bottom: 118px; } html.eingebettet #hoehle { bottom: 180px; } }
      @media (pointer: coarse) { #hoehle, #hoehle-knopf { -webkit-backdrop-filter: none; backdrop-filter: none; background: rgba(46, 54, 70, .94); } }`;
    knopf = document.createElement("button");
    knopf.type = "button";
    knopf.id = "hoehle-knopf";
    knopf.hidden = true;
    knopf.title = "Höhlenkarte: Höhenregler ein- oder ausschalten";
    knopf.setAttribute("aria-label", knopf.title);
    knopf.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 16.5l9 5 9-5"/></svg>';
    knopf.addEventListener("click", () => {
      an = !an;
      try { localStorage.setItem(SCHLUESSEL, an ? "an" : "aus"); } catch (e) {}
      stand();
    });
    kasten = document.createElement("div");
    kasten.id = "hoehle";
    kasten.hidden = true;
    kasten.title = "Höhlenkarte: Höhe wählen (nur für angemeldete Mitglieder)";
    regler = document.createElement("input");
    regler.type = "range";
    regler.min = TIEF;
    regler.max = OBEN;
    regler.step = 1;
    regler.value = OBEN;
    regler.setAttribute("aria-label", "Höhlenkarte: Höhe");
    schild = document.createElement("span");
    schild.textContent = name(OBEN);
    regler.addEventListener("input", () => {
      const wert = Number(regler.value);
      schild.textContent = name(wert);
      // Beim Ziehen nicht fuer jede Hoehe dazwischen die Karte neu aufbauen.
      clearTimeout(warten);
      warten = setTimeout(() => zeigen(wert === OBEN ? "" : "h@" + wert), 150);
    });
    kasten.append(schild, regler);
    document.head.append(stil);
    document.body.append(kasten, knopf);
  }

  S26Rahmen.ebene({
    id: "hoehlen",
    zeichne: (_gruppe, a) => { app = a; if (!kasten) bauen(); stand(); },
    aus: stand,
  });
  window.addEventListener("s26geschuetzt", stand);
})();
