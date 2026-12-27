// Hoehenregler der Hoehlenkarte: nur fuer angemeldete Mitglieder, denn nur sie bekommen die geschuetzte Schicht, in der die
// Hoehlen liegen (server-karte/src/hoehlen.js). Ganz oben die Oberflaeche, darunter stufenlos jede Hoehe: Gezeigt wird je
// Stelle der hoechste Hoehlenboden unter der Hoehe (blockkacheln.js). Nur in der Oberwelt.
(function () {
  const TIEF = -60, HOCH = 99, OBEN = HOCH + 1;   // der oberste Anschlag ist die Oberflaeche
  let app = null, kasten = null, regler = null, schild = null, warten = 0;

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
    const an = da();
    kasten.hidden = !an;
    if (!an) { clearTimeout(warten); regler.value = OBEN; schild.textContent = name(OBEN); zeigen(""); }
  }

  function bauen() {
    const stil = document.createElement("style");
    stil.textContent = `
      #hoehle { position: fixed; left: 12px; top: 50%; transform: translateY(-50%); z-index: 2500; display: flex; flex-direction: column;
        align-items: center; gap: 8px; padding: 10px 6px; width: 56px; color: #fff; font: 700 12px "Roboto", Arial, sans-serif;
        background: rgba(31, 34, 42, .86); border: 1px solid rgba(255, 255, 255, .16); }
      #hoehle[hidden] { display: none; }
      #hoehle input { writing-mode: vertical-lr; direction: rtl; height: min(320px, 45vh); accent-color: #fff; cursor: pointer; margin: 0; }
      #hoehle span { white-space: nowrap; min-height: 14px; }`;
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
    kasten.append(regler, schild);
    document.head.append(stil);
    document.body.append(kasten);
  }

  S26Rahmen.ebene({
    id: "hoehlen",
    zeichne: (_gruppe, a) => { app = a; if (!kasten) bauen(); stand(); },
    aus: stand,
  });
  window.addEventListener("s26geschuetzt", stand);
})();
