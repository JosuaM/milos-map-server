// Hoehenregler der Hoehlenkarte: nur fuer angemeldete Mitglieder, denn nur sie bekommen die geschuetzte Schicht, in der die
// Stufen liegen (server-karte/src/hoehlen.js). Ganz oben die Oberflaeche, darunter die festen Stufen. Nur in der Oberwelt.
(function () {
  const STUFEN = [["", "Oben"], ["ha", "Y 40"], ["hb", "Y 0"], ["hc", "Y -40"]];
  let app = null, kasten = null, regler = null, schild = null;

  function da() {
    if (!app || !window.S26Bloecke?.geschuetzt.da()) return false;
    const l = app.lage();
    return l.basis === "overworld" && !l.alt;
  }

  function zeigen(stufe) {
    if ((window.S26Hoehle || "") === stufe) return;
    window.S26Hoehle = stufe;
    app.neuZeigen();
  }

  function stand() {
    if (!kasten) return;
    const an = da();
    kasten.hidden = !an;
    if (!an) { regler.value = STUFEN.length - 1; schild.textContent = STUFEN[0][1]; zeigen(""); }
  }

  function bauen() {
    const stil = document.createElement("style");
    stil.textContent = `
      #hoehle { position: fixed; left: 12px; top: 50%; transform: translateY(-50%); z-index: 2500; display: flex; flex-direction: column;
        align-items: center; gap: 8px; padding: 10px 6px; width: 56px; color: #fff; font: 700 12px "Roboto", Arial, sans-serif;
        background: rgba(31, 34, 42, .86); border: 1px solid rgba(255, 255, 255, .16); }
      #hoehle[hidden] { display: none; }
      #hoehle input { writing-mode: vertical-lr; direction: rtl; height: 140px; accent-color: #fff; cursor: pointer; margin: 0; }
      #hoehle span { white-space: nowrap; }`;
    kasten = document.createElement("div");
    kasten.id = "hoehle";
    kasten.hidden = true;
    kasten.title = "Höhlenkarte: Höhe wählen (nur für angemeldete Mitglieder)";
    regler = document.createElement("input");
    regler.type = "range";
    regler.min = 0;
    regler.max = STUFEN.length - 1;
    regler.step = 1;
    regler.value = STUFEN.length - 1;       // oben = Oberflaeche
    regler.setAttribute("aria-label", "Höhlenkarte: Höhe");
    schild = document.createElement("span");
    schild.textContent = STUFEN[0][1];
    regler.addEventListener("input", () => {
      const [stufe, name] = STUFEN[STUFEN.length - 1 - Number(regler.value)];
      schild.textContent = name;
      zeigen(stufe);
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
