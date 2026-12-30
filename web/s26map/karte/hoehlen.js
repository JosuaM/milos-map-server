// Hoehenregler: schneidet die Karte auf einer Hoehe auf. Alles darueber ist weg, man sieht von oben in Haeuser, Keller und Hoehlen
// (blockkacheln.js, hoehlendatei). Nur fuer angemeldete Mitglieder, denn nur sie bekommen Raeume und Hoehlen (server-karte/src/hoehlen.js
// und saeulen.js). Ein Knopf unten links schaltet ihn ein und aus (gemerkt, anfangs aus). Ganz oben die Oberflaeche. Nur in der Oberwelt.
(function () {
  const TIEF = -60, HOCH = 160;
  let oben = HOCH + 1;                            // der oberste Anschlag ist die Oberflaeche; er folgt der hoechsten Stelle im Blick
  const SCHLUESSEL = "s26_hoehle_regler";
  let app = null, kasten = null, knopf = null, regler = null, schild = null, warten = 0;
  let an = false;
  try { an = localStorage.getItem(SCHLUESSEL) === "an"; } catch (e) {}

  function da() {
    if (!app || !window.S26Bloecke?.geschuetzt.da()) return false;
    const l = app.lage();
    return l.basis === "overworld" && !l.alt;
  }

  const name = (wert) => (wert >= oben ? "Oben" : "Y " + wert);

  function zeigen(stufe) {
    if ((window.S26Hoehle || "") === stufe) return;
    window.S26Hoehle = stufe;
    if (!window.S26Bloecke.schneiden(stufe ? Number(stufe.slice(2)) : null)) app.neuZeigen();
  }
  // Solange nichts abgeschnitten ist: oben endet der Regler knapp ueber dem Hoechsten im Blick, so ist jeder Block ein spuerbarer Weg.
  function messen() {
    if (kasten.hidden || Number(regler.value) < oben) return;
    const h = window.S26Bloecke?.hoechste();
    oben = (h === null || h === undefined ? HOCH : Math.max(70, Math.min(318, Math.ceil(h)))) + 1;
    regler.max = oben;
    regler.value = oben;
  }
  function setzen(wert) {
    regler.value = wert;
    wert = Number(regler.value);
    schild.textContent = name(wert);
    // Beim Ziehen hoechstens alle 80 ms, das Letzte immer.
    if (!warten) warten = setTimeout(() => { warten = 0; const w = Number(regler.value); zeigen(w >= oben ? "" : "h@" + w); }, 80);
  }

  function stand() {
    if (!kasten) return;
    const darf = da();
    knopf.hidden = !darf;
    knopf.classList.toggle("an", an);
    knopf.setAttribute("aria-pressed", String(an));
    kasten.hidden = !darf || !an;
    if (!darf || !an) { clearTimeout(warten); warten = 0; regler.value = oben; schild.textContent = name(oben); zeigen(""); }
    else messen();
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
    knopf.title = "Karte aufschneiden: Höhenregler ein- oder ausschalten";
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
    kasten.title = "Höhe wählen: Alles darüber ist weg (nur für angemeldete Mitglieder)";
    regler = document.createElement("input");
    regler.type = "range";
    regler.min = TIEF;
    regler.max = oben;
    regler.step = 1;
    regler.value = oben;
    regler.setAttribute("aria-label", "Karte aufschneiden: Höhe");
    schild = document.createElement("span");
    schild.textContent = name(oben);
    regler.addEventListener("input", () => setzen(Number(regler.value)));
    kasten.addEventListener("pointerenter", messen);
    // Mausrad ueber dem Regler: Block fuer Block.
    kasten.addEventListener("wheel", (e) => { e.preventDefault(); setzen(Number(regler.value) + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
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
