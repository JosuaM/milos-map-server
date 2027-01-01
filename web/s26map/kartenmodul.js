// Gemeinsames Karten-Modul: Die Karte ist ein austauschbares Objekt, jede Oberflaeche (oeffentliche Karte, Admin-HTML,
// Dorfplan ...) ist nur ein Rahmen darum und holt sich Kacheln, Blockkarte, Marker und Gebiete von hier.
// So zeigen alle denselben aktuellen Stand aus derselben Kachelquelle.
//
// Ordnung:  Server  >  Karte  >  Gebiete
//   Server  = eine Gruppe von Karten (z. B. der Insel-Event-Server)
//   Karte   = eigene Welt mit Oberwelt, Nether, Markern und Bereichen (Insel Ozean, Projekt Fallschaden, Schloss Neuschwanstein ohne Schwan)
//   Gebiet  = Teil einer Karte mit eigener Seite (Schlossinsel, Inseldorf), die Karte selbst bleibt dieselbe
//
// Gebraucht werden vorher geladen: Leaflet, tiles*/meta.js (S26_REG), tilelayer.js, optional blockkacheln.js, detail/index.js.
(function () {
  // Die Adresse des Kartenservers setzt map.html aus der Einstellung der Installation (config.js).

  // Neue Karten und Gebiete werden nur hier eingetragen, alle Oberflaechen erben sie.
  // Richtlinien: Die Oberwelt einer Karte ist mindestens 1000 x 1000 Bloecke gross (der Nether damit mindestens 125 x 125), und jede Karte
  // hat einen Nether: genau derselbe Ausschnitt, durch 8 geteilt. Eine neue Karte ohne Kartenbild braucht hier nur ihre Mitte (mitte: [X, Z]).
  // "welt" ist der Name des Eintrags in WELTEN des Kartenservers (server-karte/wrangler.jsonc): Das Skript tools/welten.mjs macht aus jeder
  // Karte hier ein Gebiet der Oberwelt der passenden Welt, den Nether leitet der Kartenserver selbst ab.
  // "verborgen": Die Karte wird auf der Webseite nicht gezeigt (karten() laesst sie aus), ihr Gebiet auf dem Kartenserver bleibt bestehen.
  const MINDEST = 1000;
  const SERVER = [];   // Die Karte kommt vom Kartenserver (map.html: Karte aus config.js).

  // Ausschnitt um eine Mitte, mindestens MINDEST x MINDEST Bloecke (Form wie in tiles*/meta.js, ohne Kartenbild).
  function ausschnitt([x, z], breite = MINDEST, hoehe = MINDEST) {
    const width = Math.max(MINDEST, breite), height = Math.max(MINDEST, hoehe);
    return { width, height, tile: 512, levels: [], version: 0, x0: x - Math.floor(width / 2), z0: z - Math.floor(height / 2), date: "" };
  }

  // Alle Karten, die es wirklich gibt (Kachel-Infos geladen oder Mitte angegeben), als { key: Karte } in fester Reihenfolge.
  // world und nether sind in Karteneinheiten gleich (8 Einheiten sind im Nether ein Block): So ist der Nether immer die Oberwelt durch 8.
  // netherBild: das alte Kartenbild des Nethers (nur noch fuer die Zeitleiste).
  function karten() {
    const REG = (window.S26_REG = window.S26_REG || {});
    const alle = {};
    SERVER.forEach((s) => s.karten.forEach((k) => {
      if (k.verborgen) return;
      if (!REG[k.reg] && k.mitte) REG[k.reg] = ausschnitt(k.mitte);
      const world = REG[k.reg];
      if (!world) return;
      alle[k.key] = { ...k, server: s.key, world, nether: { ...world, nether: true }, netherBild: (k.netherReg && REG[k.netherReg]) || null };
    }));
    return alle;
  }

  // Marker und Bereiche einer Karte (rohe Daten aus den Dateien, die die Verwaltung schreibt)
  const markerRoh = (karte) => (Array.isArray(window[karte.markerVar]) ? window[karte.markerVar] : []);
  const bereicheRoh = (karte) => (Array.isArray(window[karte.bereicheVar]) ? window[karte.bereicheVar] : []);

  // Kartenansicht in einer Leaflet-Karte: setzt Kartenbild, feine Ausschnitte und Blockkarte genau so zusammen,
  // egal welche Oberflaeche sie aufruft. zeige() tauscht die Karte (oder den Stand) aus.
  //   opts.maxZoom      hoechste Zoomstufe der Ebenen (Standard 7)
  //   opts.beiAenderung wird nach jedem zeige() aufgerufen
  function ansicht(map, opts = {}) {
    const maxZoom = opts.maxZoom || 7;
    const a = { karte: null, nether: false, version: null, ebenen: { bild: null, details: null, bloecke: null } };

    // o: { karte: Karte, nether?: bool, version?: Eintrag der Zeitleiste (null/current = aktueller Stand), hart?: bool,
    //      zuruecksetzen?: bool }
    a.zeige = function (o) {
      const k = o.karte;
      const nether = !!o.nether;
      const dimension = o.dimension || (nether ? "nether" : "overworld");
      const v = o.version && !o.version.current ? o.version : null;
      const alt = a.ebenen.bild;
      const e = a.ebenen;
      a.karte = k; a.nether = nether; a.version = v;

      const meta = nether ? k.nether : k.world;
      // Der aktuelle Stand besteht nur aus Blockdaten (Mod und Gemeinschaftskarte): Wo es keine gibt, bleibt die Karte schwarz.
      // Das alte, von Hand aus Xaero eingespielte Kartenbild und die feinen Ausschnitte daraus gibt es nur noch fuer alte Staende.
      // Staende des Zeitstrahls (v.zeit) bestehen wie der heutige nur aus Blockdaten.
      e.bild = v && !v.zeit ? window.S26Tiles.create(v.meta, v.dir, 0, nether || !!o.hart) : null;
      e.bild?.addTo(map);

      // Feine Ausschnitte nur bei alten Staenden (sie zeigen, wie es damals war)
      if (e.details) map.removeLayer(e.details);
      e.details = v && v.nah && !v.bloecke && !v.zeit ? window.S26Tiles.details(nether ? k.key + "_nether" : k.key, meta).addTo(map) : null;
      e.details?.eachLayer((l) => { l.options.maxZoom = maxZoom; });

      // Alle Karten liegen in derselben Welt: die Blockkarte (und was Spieler mit der Mod live melden) gilt fuer jede.
      // Alte Staende aus Blockdaten gibt es nur fuer die Insel.
      if (e.bloecke) { map.removeLayer(e.bloecke); e.bloecke = null; }
      if (window.S26Bloecke && (!v || (k.key === "insel" && v.bloecke) || !!v?.eventHistory || !!v?.zeit)) {
        // Hoehlenstufe statt Oberflaeche (karte/hoehlen.js), nur in der Oberwelt und nie bei alten Staenden.
        const hoehle = !v && window.S26Hoehle && /(^|_)overworld$/.test(dimension) ? "_" + window.S26Hoehle : "";
        e.bloecke = window.S26Bloecke.ebene(meta, dimension + hoehle, { maxZoom, stand: v ? (v.eventHistory || v.zeit || v.bloecke) : null }) || null;
        e.bloecke?.addTo(map);
      }

      // Beim Wechsel zu einem alten Stand bleibt das vorige Bild darunter, bis das neue fertig geladen ist (sonst blitzt beim Blaettern Schwarz auf)
      if (alt) {
        if (o.zuruecksetzen || !e.bild) map.removeLayer(alt);
        else {
          e.bild.setZIndex(1); alt.setZIndex(0);   // nicht nach ganz vorn: die Blockkarte muss darueber bleiben
          const weg = () => { if (map.hasLayer(alt)) map.removeLayer(alt); };
          e.bild.once("load", weg);
          setTimeout(weg, 4000);
        }
      }
      opts.beiAenderung?.(a);
      return a;
    };
    return a;
  }

  // Die Spieler mit der Mod, die ihren Ort zeigen, live auf der Karte (Meldung "s26orte" aus blockkacheln.js).
  //   lage() -> { meta: Ausschnitt der gezeigten Ebene, nether: bool } oder null (nichts zeigen, etwa bei einem alten Stand)
  function spieler(map, lage) {
    const ebene = L.layerGroup().addTo(map), marker = new Map();
    const FACH = 46, FREI = { links: 64, rechts: 84, oben: 82, unten: 24 };
    let orte = [], geplant = false;

    // ---------- Zwischenrechnen: der Kopf gleitet von seiner Stelle zur neu gemeldeten ----------
    // Nur bis zum gemeldeten Ort (kein Vorausschaetzen, also kein Ueberschwingen), in der Zeit, die zwischen den beiden
    // Meldungen lag. Teleports, Dimensionswechsel und "weniger Bewegung" setzen direkt.
    const lauf = new Map();   // Name -> { dim, von: [x, z], nach: [x, z], start, dauer, t (Zeit der Meldung) }
    const ruhig = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stelle = (s, jetzt) => {
      const f = s.dauer ? Math.min(1, (jetzt - s.start) / s.dauer) : 1;
      return [s.von[0] + (s.nach[0] - s.von[0]) * f, s.von[1] + (s.nach[1] - s.von[1]) * f];
    };
    function annehmen(liste) {
      const jetzt = performance.now(), da = new Set();
      liste.forEach(([name, dim, x, z], i) => {
        da.add(name);
        const t = jetzt - ((liste.alter && liste.alter[i]) || 0), s = lauf.get(name);
        if (s && s.dim === dim && s.nach[0] === x && s.nach[1] === z) { s.t = Math.max(s.t, t); return; }
        if (s && t < s.t - 50) return;   // aelter als das, was schon gilt
        const dt = s ? t - s.t : 0;
        // Weiter als 80 Bloecke je Sekunde (mindestens 48 Bloecke) laeuft und fliegt niemand.
        const sprung = !s || s.dim !== dim || ruhig.matches || Math.hypot(x - s.nach[0], z - s.nach[1]) > Math.max(48, 0.08 * Math.min(dt, 5000));
        // Lange Pause davor heisst: stand still und ging gerade los. Dann nicht die ganze Pause lang gleiten.
        lauf.set(name, { dim, von: sprung ? [x, z] : stelle(s, jetzt), nach: [x, z], start: jetzt, dauer: sprung ? 0 : dt > 2500 ? 600 : Math.min(2200, Math.max(200, dt)), t });
      });
      for (const name of lauf.keys()) if (!da.has(name)) lauf.delete(name);
    }

    // Kopf und Namen wie bisher, solange der Spieler im sichtbaren Ausschnitt liegt.
    function normalIcon(name, farbe) {
      const inhalt = document.createElement("div"), bild = document.createElement("img"), schild = document.createElement("span");
      inhalt.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:2px;width:120px;pointer-events:none";
      bild.src = "https://minotar.net/helm/" + encodeURIComponent(name) + "/24";
      bild.alt = "";
      bild.style.cssText = "width:24px;height:24px;image-rendering:pixelated;outline:3px solid " + farbe + ";box-shadow:0 0 6px 4px #000c";
      schild.textContent = name;
      schild.style.cssText = "color:#fff;background:#000b;padding:1px 5px;font:600 12px system-ui,sans-serif;white-space:nowrap";
      inhalt.append(bild, schild);
      return { icon: L.divIcon({ html: inhalt, className: "s26-spieler", iconSize: [120, 40], iconAnchor: [60, 12] }), pfeil: null };
    }

    function kopf(name, farbe, breite, css) {
      const bild = document.createElement("img");
      bild.src = "https://minotar.net/helm/" + encodeURIComponent(name) + "/" + breite;
      bild.alt = "";
      bild.style.cssText = "width:" + breite + "px;height:" + breite + "px;image-rendering:pixelated;outline:3px solid " + farbe + ";box-shadow:0 0 5px 3px #000c;" + css;
      return bild;
    }

    // Ausserhalb wird der Kopf auf den Bildrand projiziert. Das kleine Dreieck zeigt von dort weiter in Richtung des Spielers.
    function randIcon(namen, farbe) {
      const inhalt = document.createElement("div"), koepfe = document.createElement("div");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      inhalt.style.cssText = "position:relative;width:44px;height:44px;pointer-events:none";
      svg.setAttribute("viewBox", "0 0 44 44");
      svg.style.cssText = "position:absolute;inset:0;width:44px;height:44px;overflow:visible;filter:drop-shadow(0 0 3px #000)";
      svg.innerHTML = '<path d="M22 3 L29 15 L15 15 Z" fill="' + farbe + '"></path>';
      const pfeil = svg.firstChild;
      koepfe.style.cssText = "position:absolute;left:10px;top:10px;width:24px;height:24px";
      const gezeigt = namen.slice(0, 3);
      gezeigt.forEach((name, i) => {
        const einzeln = namen.length === 1;
        const breite = einzeln ? 24 : 17;
        const versatz = einzeln ? 0 : i * 3;
        koepfe.append(kopf(name, farbe, breite, "position:absolute;left:" + versatz + "px;top:" + (6 - versatz) + "px;"));
      });
      inhalt.append(svg, koepfe);
      if (namen.length > 1) {
        const zahl = document.createElement("span");
        zahl.textContent = namen.length > 99 ? "99+" : String(namen.length);
        zahl.style.cssText = "position:absolute;right:0;bottom:0;min-width:15px;height:15px;border-radius:8px;background:#000d;color:#fff;font:700 10px/15px system-ui,sans-serif;text-align:center;padding:0 3px;box-shadow:0 0 3px #000";
        inhalt.append(zahl);
      }
      return { icon: L.divIcon({ html: inhalt, className: "s26-spieler", iconSize: [44, 44], iconAnchor: [22, 22] }), pfeil };
    }

    // Erster Schnitt des Strahls Kartenmitte -> Spieler mit dem inneren Bildrand.
    function randlage(punkt, groesse) {
      const cx = groesse.x / 2, cy = groesse.y / 2, dx = punkt.x - cx, dy = punkt.y - cy;
      if (!dx && !dy) return null;
      const zx = dx < 0 ? FREI.links : groesse.x - FREI.rechts, zy = dy < 0 ? FREI.oben : groesse.y - FREI.unten;
      const sx = dx ? Math.abs((zx - cx) / dx) : Infinity, sy = dy ? Math.abs((zy - cy) / dy) : Infinity;
      const mass = Math.min(sx, sy), seitlich = sx < sy;
      const rx = cx + dx * mass, ry = cy + dy * mass;
      const seite = seitlich ? (dx < 0 ? "links" : "rechts") : (dy < 0 ? "oben" : "unten");
      const entlang = seitlich ? ry : rx, laenge = seitlich ? groesse.y : groesse.x;
      return { seite, entlang, laenge, seitlich, dx, dy, fach: Math.max(0, Math.floor(entlang / FACH)) };
    }

    function zeichnen() {
      const l = lage(), groesse = map.getSize(), einzeln = [], gruppen = new Map(), jetzt = performance.now();
      let gleitet = false;
      for (const [name, dim, zielX, zielZ, afk] of l ? orte : []) {
        if (dim !== (l.dimension || (l.nether ? "nether" : "overworld"))) continue;
        const s = lauf.get(name), [x, z] = s ? stelle(s, jetzt) : [zielX, zielZ];
        if (s && jetzt < s.start + s.dauer) gleitet = true;
        const f = l.nether ? 8 : 1, punkt = [l.meta.height - (z * f - l.meta.z0), x * f - l.meta.x0];
        const bildpunkt = map.latLngToContainerPoint(punkt);
        if (!Number.isFinite(bildpunkt.x) || !Number.isFinite(bildpunkt.y)) continue;
        const eintrag = { name, afk: afk === true, punkt, bildpunkt };
        if (bildpunkt.x >= 0 && bildpunkt.x <= groesse.x && bildpunkt.y >= 0 && bildpunkt.y <= groesse.y) einzeln.push(eintrag);
        else {
          const r = randlage(bildpunkt, groesse);
          if (!r) continue;
          eintrag.rand = r;
          const schluessel = r.seite + "/" + r.fach;
          if (!gruppen.has(schluessel)) gruppen.set(schluessel, []);
          gruppen.get(schluessel).push(eintrag);
        }
      }

      const zeilen = [];
      for (const e of einzeln) {
        zeilen.push({ schluessel: "s/" + e.name, art: "sichtbar", namen: [e.name], afk: e.afk, latlng: e.punkt, winkel: 0 });
      }
      for (const liste of gruppen.values()) {
        let entlang = 0, dx = 0, dy = 0;
        for (const e of liste) {
          entlang += e.rand.entlang;
          const len = Math.hypot(e.rand.dx, e.rand.dy) || 1;
          dx += e.rand.dx / len; dy += e.rand.dy / len;
        }
        const r = liste[0].rand, laenge = Math.max(1, liste.length), mitte = Math.max(26, Math.min(r.laenge - 26, entlang / laenge));
        const x = r.seitlich ? (r.seite === "links" ? FREI.links : groesse.x - FREI.rechts) : mitte;
        const y = r.seitlich ? mitte : (r.seite === "oben" ? FREI.oben : groesse.y - FREI.unten);
        if (!dx && !dy) { dx = liste[0].rand.dx; dy = liste[0].rand.dy; }
        const amRand = map.containerPointToLatLng(L.point(x, y));
        zeilen.push({
          schluessel: "r/" + liste.map((e) => e.name).sort().join("/"),
          art: "rand",
          namen: liste.map((e) => e.name),
          afk: liste.every((e) => e.afk),
          latlng: window.S26Bloecke?.treffer(amRand) || amRand,   // nah herangezoomt rueckt der Marker mit dem Gelaende
          winkel: Math.atan2(dx, -dy) * 180 / Math.PI
        });
      }

      const da = new Set();
      for (const z of zeilen) {
        da.add(z.schluessel);
        const farbe = z.afk ? "#d9a23a" : "#5ad18a";
        const signatur = z.art + "/" + z.namen.slice(0, 3).join(",") + "/" + z.namen.length + "/" + farbe;
        let m = marker.get(z.schluessel);
        if (!m) {
          const teile = z.art === "sichtbar" ? normalIcon(z.namen[0], farbe) : randIcon(z.namen, farbe);
          m = { teile, signatur, blatt: L.marker(z.latlng, { icon: teile.icon, keyboard: true, interactive: true, zIndexOffset: 2000 }).addTo(ebene) };
          m.blatt.on("click", () => window.S26Fern?.liveZu(z.namen[0]));
          marker.set(z.schluessel, m);
        } else {
          if (m.signatur !== signatur) {
            m.teile = z.art === "sichtbar" ? normalIcon(z.namen[0], farbe) : randIcon(z.namen, farbe);
            m.blatt.setIcon(m.teile.icon);
            m.signatur = signatur;
          }
          if (!m.blatt.getLatLng().equals(z.latlng, 1e-6)) m.blatt.setLatLng(z.latlng);
        }
        if (z.art === "rand" && m.teile.pfeil) m.teile.pfeil.setAttribute("transform", "rotate(" + z.winkel.toFixed(1) + " 22 22)");
        const element = m.blatt.getElement();
        const titel = z.namen.join(", ");
        if (element && element.title !== titel) element.title = titel;
      }
      for (const [name, m] of marker) if (!da.has(name)) { ebene.removeLayer(m.blatt); marker.delete(name); }
      if (gleitet) planen();
    }
    function planen() {
      if (geplant) return;
      geplant = true;
      requestAnimationFrame(() => { geplant = false; zeichnen(); });
    }
    window.addEventListener("s26orte", (e) => { orte = e.detail; annehmen(orte); zeichnen(); });
    map.on("move zoom resize", planen);
    return {
      zeichnen,
      liste: () => orte.slice(),
      position: name => {
        const s = lauf.get(name);
        return s ? [name, s.dim, ...stelle(s, performance.now())] : null;
      }
    };
  }

  window.S26Karte = { SERVER, karten, ausschnitt, markerRoh, bereicheRoh, ansicht, spieler };
})();

// Rahmen um die Karte und Wegweiser zu den anderen Orten.
//   Umriss: eine duenne weisse Linie um alles, was die gezeigte Karte hat (Kachel an Kachel), nach aussen weiss verlaufend.
//   Der Schein liegt UNTER den Kacheln, deshalb ist von ihm nur die aeussere Haelfte zu sehen.
//   Wegweiser: Sind die Marker an und ist so weit herausgezoomt, dass um die Karte Schwarz ist, zeigt am Bildrand je ein Schild in die Richtung der anderen Karten derselben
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
    const namen = window.S26Bloecke?.felder(dim) || [];
    const e = /(^|_)nether$/.test(dim) ? 8 : 1, seite = KANTE * e, aus = new Set();
    for (const name of namen) {
      const [x, z] = name.split("_").map(Number);
      if ((x + 1) * seite > meta.x0 && x * seite < meta.x0 + meta.width && (z + 1) * seite > meta.z0 && z * seite < meta.z0 + meta.height) aus.add(name);
    }
    return { felder: aus, seite };
  }

  function einrichten(map, { waehlen, marker }) {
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
      // Am Rand des Ausschnitts enden die Bloecke mitten in einer Kachel: dort laeuft die Linie mit, und zwar an der Chunkkante, denn
      // aufgezeichnet wird in ganzen Chunks. s26eben: Die Linie bleibt auch raeumlich flach (raum.js schneidet dort ab).
      const chunk = (16 * seite) / KANTE;
      const in_ = (w, von, weit) => Math.min(Math.ceil((von + weit) / chunk) * chunk, Math.max(Math.floor(von / chunk) * chunk, w));
      const ll = ([x, z]) => Object.assign(L.latLng(meta.height + meta.z0 - in_(z * seite, meta.z0, meta.height), in_(x * seite, meta.x0, meta.width) - meta.x0), { s26eben: true });
      const linien = kanten(felder).map((k) => k.map(ll));
      const art = { interactive: false, color: "#fff", lineCap: "round", smoothFactor: 0 };
      for (const [weight, opacity] of SCHEIN) L.polyline(linien, { ...art, pane: "s26schein", renderer: unten, weight, opacity }).addTo(ebene);
      L.polyline(linien, { ...art, pane: "s26umriss", renderer: oben, weight: 1.5, opacity: 0.85 }).addTo(ebene);
    }

    function wegweiser() {
      schilder.replaceChildren();
      // Vor dem ersten setView kann die Karte noch nicht rechnen; dann meldet sie sich danach selbst mit "move".
      if (!lage || !map._loaded || !marker()) return;
      const { meta, karten, aktiv } = lage, groesse = map.getSize(), massstab = 2 ** map.getZoom();
      // Nur mit angeschalteten Markern und erst, wenn man so weit draussen ist, dass um die Karte Schwarz zu sehen ist
      if (meta.width * massstab >= groesse.x && meta.height * massstab >= groesse.y) return;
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
        // Lange Namen nicht ueber den Rand ragen lassen
        const halb = b.offsetWidth / 2 + 8;
        b.style.left = Math.round(Math.min(groesse.x - halb, Math.max(halb, cx + dx * mass))) + "px";
      }
    }

    map.on("move zoomend resize", wegweiser);
    // Der Bestand waechst auch ohne Kartenwechsel (die Gemeinschaftskarte meldet sich erst nach dem Laden).
    window.addEventListener("s26bereich", () => { if (lage) umriss(); });
    setInterval(() => { if (lage && !document.hidden) umriss(); }, 5000);
    return {
      // nach dem An- oder Ausschalten der Marker
      neu: wegweiser,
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
