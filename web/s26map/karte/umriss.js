// Rahmen um die Karte und Wegweiser zu den anderen Orten.
//   Umriss: eine duenne weisse Linie um alles, was die gezeigte Karte hat (Kachel an Kachel), nach aussen weiss verlaufend.
//   Der Schein liegt UNTER den Kacheln, deshalb ist von ihm nur die aeussere Haelfte zu sehen.
//   Wegweiser: Ist die Karte ganz herausgezoomt, zeigt am Bildrand je ein Schild in die Richtung der anderen Karten derselben
//   Welt (Name und Entfernung); ein Klick wechselt dorthin.
(function () {
  const KANTE = 256;
  // Breite (Bildschirmpunkte) und Deckung der Linien, von aussen nach innen
  const SCHEIN = [[56, 0.025], [40, 0.035], [28, 0.05], [18, 0.07], [10, 0.11], [5, 0.18]];

  // Aussenkanten einer Menge von Feldern "x_z", gerade Stuecke zusammengefasst, in Feldern: [[x1, z1], [x2, z2]]
  function kanten(felder) {
    const waagrecht = new Map(), senkrecht = new Map();
    const merke = (wo, linie, ab) => (wo.get(linie) || wo.set(linie, []).get(linie)).push(ab);
    for (const name of felder) {
      const [x, z] = name.split("_").map(Number);
      if (!felder.has(`${x}_${z - 1}`)) merke(waagrecht, z, x);
      if (!felder.has(`${x}_${z + 1}`)) merke(waagrecht, z + 1, x);
      if (!felder.has(`${x - 1}_${z}`)) merke(senkrecht, x, z);
      if (!felder.has(`${x + 1}_${z}`)) merke(senkrecht, x + 1, z);
    }
    const aus = [];
    const zusammen = (wo, punkt) => {
      for (const [linie, abschnitte] of wo) {
        abschnitte.sort((a, b) => a - b);
        for (let i = 0; i < abschnitte.length; i++) {
          const von = abschnitte[i];
          while (abschnitte[i + 1] === abschnitte[i] + 1) i++;
          aus.push([punkt(von, linie), punkt(abschnitte[i] + 1, linie)]);
        }
      }
    };
    zusammen(waagrecht, (entlang, linie) => [entlang, linie]);
    zusammen(senkrecht, (entlang, linie) => [linie, entlang]);
    return aus;
  }

  // Die Felder der gezeigten Karte: alle Kacheln des Bestands, die in ihren Ausschnitt ragen.
  function felderVon(meta, dim) {
    const t = window.S26_BLOCKS?.dims?.[dim]?.t || {};
    const e = /(^|_)nether$/.test(dim) ? 8 : 1, seite = KANTE * e, aus = new Set();
    for (const name of Object.keys(t)) {
      const [x, z] = name.split("_").map(Number);
      if ((x + 1) * seite > meta.x0 && x * seite < meta.x0 + meta.width && (z + 1) * seite > meta.z0 && z * seite < meta.z0 + meta.height) aus.add(name);
    }
    return { felder: aus, seite };
  }

  function einrichten(map, { waehlen }) {
    const ebene = L.layerGroup().addTo(map);
    const pane = (name, z) => {
      const p = map.getPane(name) || map.createPane(name);
      p.style.zIndex = z;
      p.style.pointerEvents = "none";
      return L.svg({ pane: name, padding: 0.3 });
    };
    const unten = pane("s26schein", 150), oben = pane("s26umriss", 350);
    let lage = null, stand = "";

    const stil = document.createElement("style");
    stil.textContent = ".s26-weg{position:absolute;z-index:900;transform:translate(-50%,-50%);display:flex;align-items:center;gap:8px;padding:7px 12px;border:1px solid rgba(255,255,255,.22);border-radius:999px;background:rgba(24,28,36,.82);color:#fff;font:600 13px/1.2 Roboto,system-ui,sans-serif;white-space:nowrap;cursor:pointer}" +
      ".s26-weg:hover{background:rgba(54,62,80,.92)}.s26-weg i{flex:none;width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:11px solid #fff}" +
      ".s26-weg small{display:block;font-weight:400;font-size:11px;opacity:.7}";
    document.head.append(stil);
    const schilder = document.createElement("div");
    map.getContainer().append(schilder);

    function umriss() {
      const { meta, dim } = lage;
      const { felder, seite } = felderVon(meta, dim);
      const neu = [dim, meta.x0, meta.z0, meta.width, meta.height, felder.size].join();
      if (neu === stand) return;
      stand = neu;
      ebene.clearLayers();
      if (!felder.size) return;
      const ll = ([x, z]) => [meta.height + meta.z0 - z * seite, x * seite - meta.x0];
      const linien = kanten(felder).map((k) => k.map(ll));
      const art = { interactive: false, color: "#fff", lineCap: "round", smoothFactor: 0 };
      for (const [weight, opacity] of SCHEIN) L.polyline(linien, { ...art, pane: "s26schein", renderer: unten, weight, opacity }).addTo(ebene);
      L.polyline(linien, { ...art, pane: "s26umriss", renderer: oben, weight: 1.5, opacity: 0.85 }).addTo(ebene);
    }

    function wegweiser() {
      schilder.replaceChildren();
      if (!lage) return;
      const { meta, karten, aktiv } = lage, groesse = map.getSize(), massstab = 2 ** map.getZoom();
      // Erst wenn man so weit draussen ist, dass die Karte das Bild nicht mehr fuellt
      if (meta.width * massstab > groesse.x * 1.1 && meta.height * massstab > groesse.y * 1.1) return;
      const hier = karten[aktiv];
      const mitte = (m) => [m.x0 + m.width / 2, m.z0 + m.height / 2];
      const [hx, hz] = mitte(hier.world);
      for (const [key, k] of Object.entries(karten)) {
        if (key === aktiv || k.server !== hier.server) continue;
        const [x, z] = mitte(k.world);
        const punkt = map.latLngToContainerPoint([meta.height - (z - meta.z0), x - meta.x0]);
        const cx = groesse.x / 2, cy = groesse.y / 2, dx = punkt.x - cx, dy = punkt.y - cy;
        if (!dx && !dy) continue;
        // Liegt der Ort im Bild, steht das Schild dort, sonst am Rand in seiner Richtung.
        const mass = Math.min(1, dx ? Math.max(0, cx - 110) / Math.abs(dx) : Infinity, dy ? Math.max(0, cy - 110) / Math.abs(dy) : Infinity);
        const b = document.createElement("button"), pfeil = document.createElement("i"), text = document.createElement("span"), weit = document.createElement("small");
        b.type = "button";
        b.className = "s26-weg";
        b.style.left = Math.round(cx + dx * mass) + "px";
        b.style.top = Math.round(cy + dy * mass) + "px";
        pfeil.style.transform = `rotate(${Math.round(Math.atan2(dx, -dy) * 180 / Math.PI)}deg)`;
        const bloecke = Math.hypot(x - hx, z - hz);
        weit.textContent = bloecke >= 1000 ? (bloecke / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " km" : Math.round(bloecke) + " Blöcke";
        text.textContent = k.name;
        text.append(weit);
        b.append(pfeil, text);
        L.DomEvent.disableClickPropagation(b);
        b.addEventListener("click", () => waehlen(key));
        schilder.append(b);
      }
    }

    map.on("move zoomend resize", wegweiser);
    window.addEventListener("s26bereich", () => { if (lage) umriss(); });
    return {
      // neu: { meta: Ausschnitt der gezeigten Karte, dim, karten: MAPS, aktiv: Schluessel der gezeigten Karte }
      zeige(neu) {
        lage = neu;
        umriss();
        wegweiser();
      },
    };
  }

  window.S26Umriss = { einrichten, kanten };
})();
