// Koordinaten einfuegen (Strg+V): Stehen zwei oder drei Zahlen in der Zwischenablage ("-12 64 300", auch "12,5 64 -3,2" oder aus
// einem /tp-Befehl), fuellt ein Einfuegen in eines der Felder alle zusammengehoerigen. Felder: data-koord="x|y|z", was zusammen
// gehoert, steckt in einem Element mit data-koordgruppe. Zwei Zahlen sind X und Z, drei sind X, Y, Z. Hat eine Gruppe zwei Ecken
// (X Z X Z), fuellen vier oder sechs Zahlen beide. Kommazahlen werden auf den Block abgerundet, in dem sie liegen.
(function () {
  if (window.S26Koord) return;
  const ZAHL = /^[xyz]?[:=]?(-?\d+(?:[.,]\d+)?)$/i;
  function zahlen(text) {
    const teile = String(text || "").replace(/−/g, "-").replace(/[()\[\]{}]/g, " ").replace(/\b([xyz])\s*[:=]\s*/gi, "").split(/[\s;|\/]+/).filter(Boolean);
    // Ein Komma zwischen Ziffern ist ein Dezimalkomma, ausser die ganze Zeile ist eine Komma-Liste ("12,64,-300").
    const liste = teile.flatMap((t) => {
      const s = t.replace(/^,+|[,.:]+$/g, "");
      return (s.match(/,/g) || []).length > 1 || /\.\d+,/.test(s) || (teile.length === 1 && /,-/.test(s)) ? s.split(",") : [s];
    });
    return liste.map((t) => ZAHL.exec(t)).filter(Boolean).map((m) => Math.floor(Number(m[1].replace(",", "."))));
  }
  function setzen(feld, wert) {
    if (!feld || feld.readOnly || feld.disabled) return;
    feld.value = wert;
    feld.dispatchEvent(new Event("input", { bubbles: true }));
    feld.dispatchEvent(new Event("change", { bubbles: true }));
  }
  document.addEventListener("paste", (e) => {
    const ziel = e.target, gruppe = ziel?.dataset?.koord && ziel.closest("[data-koordgruppe]");
    if (!gruppe) return;
    const n = zahlen(e.clipboardData?.getData("text"));
    if (n.length < 2) return;   // eine einzelne Zahl wird wie immer eingefuegt
    const achse = (a) => [...gruppe.querySelectorAll('[data-koord="' + a + '"]')];
    const x = achse("x"), y = achse("y"), z = achse("z");
    const beide = x.length > 1 && (n.length === 4 || n.length === 6);
    const je = beide ? n.length / 2 : Math.min(n.length, 3);
    const ab = beide ? 0 : Math.max(0, achse(ziel.dataset.koord).indexOf(ziel));
    e.preventDefault();
    for (let i = 0; i < (beide ? 2 : 1); i++) {
      const w = n.slice(i * je, i * je + je), k = ab + i;
      setzen(x[k], w[0]);
      if (je === 3) setzen(y[k], w[1]);
      setzen(z[k], w[je - 1]);
    }
  }, true);
  window.S26Koord = { zahlen };
})();
