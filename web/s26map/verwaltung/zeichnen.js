// Auf der Webkarte: Rechtecke, Zeiger, Kachelalter und Aufziehen. Zuletzt: Hier startet die Seite. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
// ---------- Auf der Webkarte: Rechtecke, Zeiger, Kachelalter ----------
const FARBE = { loesch: "#d96c75", sperre: "#f4c95d", oeffentlich: "#6fb1ff", altdaten: "#8f7cf0", bild: "#ffffff" };
let alterAn = false, alterDaten = null;
const ALTER = [[24, "#5ad18a", "heute"], [7 * 24, "#f0c14b", "diese Woche"], [30 * 24, "#f08a3c", "diesen Monat"], [Infinity, "#ef6b6b", "älter"]];
// Stunde 1 und 2 sind keine Zeiten (server-karte/src/alter.js): aus Xaero und seither ungesehen, bzw. vom Team entfernt.
const HERKUNFT = { 1: ["#8f7cf0", "aus Xaero"], 2: ["#8a8f98", "entfernt"] };
for (const [, farbe, text] of [...ALTER, [0, ...HERKUNFT[1]], [0, ...HERKUNFT[2]]]) {
  const eintrag = neu("span", "", text), feld = neu("i");
  feld.style.background = farbe;
  eintrag.prepend(feld);
  el("legende").append(eintrag);
}

// Block-Rechteck (beide Ecken eingeschlossen) in Kartenpositionen der gezeigten Dimension
const ecken = (app, g) => [app.latlng(g.x1, g.z2 + 1), app.latlng(g.x2 + 1, g.z1)];

// Wird von der Karte gerufen: bei neuem Stand, Dimensionswechsel und neuMalen().
function malen(gruppe, app) {
  if (!stand || !offen) return;
  const L = fenster().L, dim = app.lage().dimension;
  if (alterAn) {
    if (alterDaten?.dim !== dim) alterLaden(dim);
    else for (const b of alterDaten.bilder) L.imageOverlay(b.url, ecken(app, b), { opacity: 0.6, className: "alter", interactive: false }).addTo(gruppe);
  }
  if (aktiverReiter === "gebiete") {
    // Gezeichnet wie die Bereiche der Karte: durchscheinender Saum, Strich-Punkt-Linie, Namensschild in der Mitte (mapstyle.js)
    const S = fenster().S26Style;
    // Öffentliche Gebiete beschriftet die Karte selbst: kein zweites Schild darüber
    const schonDa = new Set([...fenster().document.querySelectorAll(".area-icon:not(.vw) .area-title")].map((e) => e.textContent));
    const male = (g, farbe, name) => {
      const [sw, no] = ecken(app, g).map((p) => L.latLng(p));
      const punkte = [[sw.lat, sw.lng], [sw.lat, no.lng], [no.lat, no.lng], [no.lat, sw.lng]];
      const rand = S.areaBorder(farbe);
      for (const o of [rand.halo, rand.line]) L.polygon(punkte, o).addTo(gruppe);
      if (farbe === FARBE.oeffentlich && schonDa.has(name)) return;
      const schild = S.areaLabelIcon({ name, color: farbe });
      schild.options.className += " vw";
      L.marker(S.polygonCenter(punkte), { icon: schild, interactive: false, keyboard: false, zIndexOffset: -500 }).addTo(gruppe);
    };
    for (const w of stand.welten || []) w.gebiete.forEach((g, j) => { if (serverDim(w, g.dim) === dim && !ersetzt(w, g)) male(g, FARBE.oeffentlich, g.name || "Gebiet " + (j + 1)); });
    for (const p of projekte) if (serverDim(weltZu(p.welt), "overworld") === dim) male(projektRechteck(p), FARBE.oeffentlich, p.daten.name);
    for (const z of zonen) if (z.daten.aktiv && zoneDim(z) === dim) male(z.daten, FARBE.sperre, z.daten.name || "Sperrzone");
    for (const g of stand.gebiete) if (g.dim === dim) male(g, FARBE.loesch, g.name || "Gebiet " + g.id);
  }
  if (zeiger && zeiger.dim === dim) L.circleMarker(app.latlng(zeiger.x + 0.5, zeiger.z + 0.5), { radius: 16, color: FARBE.sperre, weight: 2, fill: false, interactive: false }).addTo(gruppe);
}

// Wann wurde ein Chunk zuletzt gesehen? Ein Bild je Region, ein Punkt je Chunk.
async function alterLaden(dim) {
  alterDaten = { dim, bilder: [] };
  const daten = alterDaten;
  const a = await frage({ was: "alter", dim }).catch(() => null);
  if (!a || alterDaten !== daten) return;
  const jetzt = Math.floor(Date.now() / 3600000) - a.stunde0;
  for (const name in a.regionen) {
    const [rx, rz] = name.split("_").map(Number), roh = atob(a.regionen[name]);
    const flaeche = document.createElement("canvas");
    flaeche.width = flaeche.height = 32;
    const g = flaeche.getContext("2d");
    for (let i = 0; i < 1024; i++) {
      const stunde = roh.charCodeAt(2 * i) | (roh.charCodeAt(2 * i + 1) << 8);
      if (!stunde) continue;
      g.fillStyle = HERKUNFT[stunde]?.[0] || ALTER.find((s) => jetzt - stunde < s[0])[1];
      g.fillRect(i & 31, i >> 5, 1, 1);
    }
    const x = rx * 512, z = rz * 512;
    daten.bilder.push({ url: flaeche.toDataURL(), x1: x, z1: z, x2: x + 511, z2: z + 511 });
  }
  neuMalen();
}

function zeige(d, x1, z1, x2, z2) {
  const app = karteApp();
  if (!app) return melde("Die Karte lädt noch.", true);
  if (!app.zeigen(d, Math.round((x1 + x2) / 2), Math.round((z1 + z2) / 2))) return melde("Diese Dimension zeigt die Karte nicht.", true);
  if (x1 === x2 && z1 === z2) {
    zeiger = { dim: d, x: x1, z: z1 };
    app.map.setView(app.latlng(x1 + 0.5, z1 + 0.5), 1, { animate: false });
  } else app.map.fitBounds(ecken(app, { x1, z1, x2, z2 }), { padding: [60, 60], maxZoom: 3, animate: false });
  neuMalen();
}

// ---------- Rechteck auf der Karte aufziehen oder eintippen ----------
let zeichnet = null;
const FRAGEN = { loesch: loeschFragen, sperre: sperrFragen, oeffentlich: bereichFragen, altdaten: altFragen, bild: bildSpeichern };

// Die Kartenbilder, die gerade zu sehen sind, zu einem PNG zusammensetzen (ohne Marker und Schilder).
// Ohne Ecken: der ganze sichtbare Ausschnitt.
function bildSpeichern(x1, z1, x2, z2) {
  const app = karteApp();
  if (!app) return melde("Die Karte lädt noch.", true);
  const karteEl = app.map.getContainer(), rand = karteEl.getBoundingClientRect();
  let links = 0, oben = 0, breite = rand.width, hoehe = rand.height;
  if (x1 !== undefined) {
    const a = app.map.latLngToContainerPoint(app.latlng(x1, z1)), b = app.map.latLngToContainerPoint(app.latlng(x2 + 1, z2 + 1));
    links = Math.max(0, a.x); oben = Math.max(0, a.y);
    breite = Math.min(rand.width, b.x) - links; hoehe = Math.min(rand.height, b.y) - oben;
  }
  if (breite < 2 || hoehe < 2) return melde("Der Ausschnitt ist zu klein.", true);
  const mass = Math.max(2, window.devicePixelRatio || 1);
  const bild = document.createElement("canvas");
  bild.width = Math.round(breite * mass);
  bild.height = Math.round(hoehe * mass);
  const g = bild.getContext("2d");
  g.imageSmoothingEnabled = false;
  g.fillStyle = "#0f1115";
  g.fillRect(0, 0, bild.width, bild.height);
  const lage = (e) => Number(e.closest(".leaflet-layer")?.style.zIndex || 0) + (e.matches(".leaflet-image-layer") ? 1000 : 0);
  const teile = [...karteEl.querySelectorAll("img.leaflet-tile, canvas.leaflet-tile, img.leaflet-image-layer")].sort((a, b) => lage(a) - lage(b));
  if (teile.some((t) => t.classList.contains("leaflet-tile") && !t.classList.contains("leaflet-tile-loaded"))) return melde("Die Karte lädt noch, gleich noch einmal.", true);
  for (const t of teile) {
    if (t.tagName === "IMG" && !(t.complete && t.naturalWidth)) continue;
    const r = t.getBoundingClientRect();
    g.globalAlpha = t.matches(".alter") ? 0.6 : 1;
    g.drawImage(t, (r.left - rand.left - links) * mass, (r.top - rand.top - oben) * mass, r.width * mass, r.height * mass);
  }
  try {
    bild.toBlob((blob) => {
      if (!blob) return melde("Das Bild ließ sich nicht erzeugen.", true);
      const a = document.createElement("a");
      const [x, z] = app.block(app.map.containerPointToLatLng([links, oben]));
      a.href = URL.createObjectURL(blob);
      a.download = `karte ${x} ${z}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      melde("Bild gespeichert.");
    }, "image/png");
  } catch (e) {
    melde("Das Bild ließ sich nicht erzeugen.", true);
  }
}
el("bildZiehen").addEventListener("click", () => zeichnenStarten("bild"));
el("bildSichtbar").addEventListener("click", () => bildSpeichern());

function zeichnenEnde() {
  if (!zeichnet) return;
  zeichnet.flaeche.remove();
  zeichnet.form?.remove();
  zeichnet.map.dragging.enable();
  zeichnet = null;
  el("hinweis").hidden = true;
  document.body.classList.remove("zeichnet");
}

// Eine durchsichtige Flaeche ueber der Karte faengt das Ziehen ab, damit dabei kein Marker aufgeht.
function zeichnenStarten(art) {
  const app = karteApp();
  if (!app) return FRAGEN[art]();
  zeichnenEnde();
  if (app.lage().alt) return melde("Zum Aufziehen erst zurück auf den heutigen Stand der Karte.", true);
  fenster().S26Rahmen.schliesse();
  const L = fenster().L, map = app.map, flaeche = fenster().document.createElement("div");
  flaeche.style.cssText = "position:absolute;inset:0;z-index:1000;cursor:crosshair;touch-action:none";
  map.getContainer().append(flaeche);
  L.DomEvent.disableClickPropagation(flaeche);
  map.dragging.disable();
  zeichnet = { flaeche, map, von: null, form: null };
  el("hinweis").hidden = false;
  document.body.classList.add("zeichnet");
  const punkt = (e) => map.mouseEventToLatLng(e);
  flaeche.addEventListener("pointerdown", (e) => {
    if (e.button || zeichnet?.von) return;   // ein zweiter Finger beginnt kein zweites Rechteck
    e.stopPropagation();
    flaeche.setPointerCapture(e.pointerId);
    zeichnet.von = punkt(e);
    zeichnet.form = L.rectangle([zeichnet.von, zeichnet.von], { color: FARBE[art], weight: 2, fillOpacity: 0.25, interactive: false }).addTo(map);
  });
  flaeche.addEventListener("pointermove", (e) => {
    if (zeichnet?.von) zeichnet.form.setBounds(L.latLngBounds(zeichnet.von, punkt(e)));
  });
  flaeche.addEventListener("pointerup", (e) => {
    if (!zeichnet?.von) return;
    const [ax, az] = app.block(zeichnet.von), [bx, bz] = app.block(punkt(e));
    zeichnenEnde();
    FRAGEN[art](Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
  });
}
el("zeichnenAus").addEventListener("click", zeichnenEnde);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") zeichnenEnde(); });

// Gebiete: wie in der Mod erst die Art waehlen, darunter anlegen und die Vorhandenen
const ARTEN = {
  oeffentlich: ["oeffentlich", "Was hier liegt, sehen alle."],
  sperre: ["sperrzonen", "Von hier wird nichts mehr aufgezeichnet. Was schon da ist, bleibt."],
  loesch: ["gebiete", "Nichts Neues von hier, auf Wunsch wird auch gelöscht."],
  altdaten: ["altdaten", "Falsch aus Xaero übernommene Gegenden entfernen. Derselbe Import bringt sie nicht zurück, echte Besuche füllen sie wieder."],
};
let art = "oeffentlich";
function artWaehlen(neueArt) {
  art = neueArt;
  for (const b of el("zonenArt").children) {
    b.classList.toggle("an", b.dataset.art === art);
    b.setAttribute("aria-pressed", String(b.dataset.art === art));
    el(ARTEN[b.dataset.art][0]).hidden = b.dataset.art !== art;
  }
  el("artText").textContent = ARTEN[art][1];
  el("aufziehen").parentElement.classList.toggle("gefahr", art === "loesch" || art === "altdaten");
  el("altUeberallTeil").hidden = !darfBesitzer();
}
for (const b of el("zonenArt").children) b.addEventListener("click", () => { zeichnenEnde(); artWaehlen(b.dataset.art); });
el("aufziehen").addEventListener("click", () => zeichnenStarten(art));
el("koordinaten").addEventListener("click", () => { zeichnenEnde(); FRAGEN[art](); });
artWaehlen(art);

// Welt-Auswahl im Dialog, vorgewaehlt die Welt der gezeigten Dimension
function weltenWahl(feld, wert) {
  const welten = stand.welten || [], hier = ausServerDim(karteApp()?.lage().dimension || "overworld");
  feld.replaceChildren(...welten.map((w, i) => {
    const o = neu("option", "", w.name);
    o.value = wert(w, i);
    return o;
  }));
  feld.hidden = welten.length < 2;
  feld.selectedIndex = Math.max(0, hier.welt);
  return hier.dimension;
}

// Was eine Sperr- oder Loeschzone trifft (Dialoge und Listen). Leere Hoehe: alles unter der Erde.
function grenzenLeeren(p) {
  el(p + "Ober").checked = true;
  el(p + "YVon").value = el(p + "YBis").value = "";
}
function grenzen(p) {
  const hoehe = hoeheAusFeldern(p + "YVon", p + "YBis");
  if (hoehe === false) { melde("Höhe: beide Zahlen oder keine.", true); return null; }
  return { ...(el(p + "Ober").checked ? {} : { oberflaeche: false }), ...(hoehe ? { hoehe } : {}) };
}
const grenzenText = (g) => (g.hoehe ? `, Y ${g.hoehe.von} bis ${g.hoehe.bis}` : "") + (g.oberflaeche === false ? ", ohne Oberfläche" : "");

// Loeschzonen und Altdaten kennen keine Welt: Die Dimension traegt sie als Vorsatz.
function dimensionen(wahl) {
  const hier = karteApp()?.lage().dimension || "overworld";
  const dims = [...new Set([hier, ...(stand.welten || []).flatMap((w) => ["overworld", "nether", "end"].map((d) => serverDim(w, d))), "overworld", "nether", "end"])];
  el(wahl).replaceChildren(...dims.map((d) => {
    const w = (stand.welten || []).find((x) => x.praefix && d.startsWith(x.praefix + "_"));
    const o = neu("option", "", (w ? w.name + " · " : "") + dimKurz(d));
    o.value = d;
    return o;
  }));
}

// Altdaten: erst zaehlt der Server, dann wird mit genau dieser Zahl und einem Haken bestaetigt.
let altGezaehlt = null;
function altNeu() {
  altGezaehlt = null;
  el("aJaZeile").hidden = true;
  el("aJa").checked = false;
  el("aWeiter").textContent = "Zählen";
  el("aErgebnis").textContent = "Erst wird gezählt, dann entfernt.";
}
function altFragen(x1 = "", z1 = "", x2 = "", z2 = "", ueberall = false) {
  dimensionen("aDim");
  [el("aX1").value, el("aZ1").value, el("aX2").value, el("aZ2").value] = [x1, z1, x2, z2];
  el("aEcken").hidden = el("aAllesZeile").hidden = ueberall;
  for (const id of ["aX1", "aZ1", "aX2", "aZ2"]) el(id).required = !ueberall;
  el("altForm").aUmfang.value = "xaero";
  altNeu();
  el("altDialog").showModal();
}
el("altUeberall").addEventListener("click", () => { zeichnenEnde(); altFragen("", "", "", "", true); });
el("aAbbrechen").addEventListener("click", () => el("altDialog").close());
el("altForm").addEventListener("input", (e) => { if (e.target.id !== "aJa") altNeu(); });
el("altForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const zahl = (id) => Math.round(Number(el(id).value));
  const befehl = { was: "altdaten", dim: el("aDim").value, umfang: el("altForm").aUmfang.value,
    ...(el("aEcken").hidden ? {} : { x1: zahl("aX1"), z1: zahl("aZ1"), x2: zahl("aX2"), z2: zahl("aZ2") }) };
  if (altGezaehlt === null) {
    try {
      altGezaehlt = (await frage(befehl)).altdaten.chunks;
    } catch (fehler) {
      el("aErgebnis").textContent = "Geht nicht: " + (fehler.fehler || "keine Verbindung zum Kartenserver");
      return;
    }
    el("aErgebnis").textContent = altGezaehlt ? `${altGezaehlt.toLocaleString("de-DE")} Kartenstücke (16 × 16 Blöcke) wären weg. Zurück geht es nur über die Sicherung.` : "Hier gibt es nichts zu entfernen.";
    el("aJaZeile").hidden = !altGezaehlt;
    if (altGezaehlt) el("aWeiter").textContent = "Entfernen";
    else altGezaehlt = null;
    return;
  }
  if (!el("aJa").checked) return void (el("aErgebnis").textContent = "Bitte zuerst den Haken setzen.");
  el("altDialog").close();
  tue({ ...befehl, trocken: false, anzahl: altGezaehlt });
});

// Was die drei Arten der Loeschzone tun (server-karte/OBJEKTE.md, verwalten.js "ausblenden")
const LOESCH_HINWEIS = {
  pausieren: "Von hier wird nichts Neues angenommen. Was schon auf der Karte ist, bleibt.",
  karte: "Die Karte hier wird gelöscht und nimmt nichts mehr an. Alte Stände in der Zeitleiste bleiben.",
  alles: "Wie oben, dazu verschwindet jeder alte Stand dieser Gegend aus der Zeitleiste. Endgültig.",
};
function loeschWahl() {
  const modus = el("gebietForm").gModus.value;
  el("gHinweis").textContent = LOESCH_HINWEIS[modus];
  el("gWeiter").textContent = modus === "pausieren" ? "Pausieren" : "Löschen";
}
el("gebietForm").addEventListener("change", loeschWahl);
function loeschFragen(x1 = "", z1 = "", x2 = "", z2 = "") {
  el("gName").value = "";
  el("gebietForm").gModus.value = "karte";
  loeschWahl();
  grenzenLeeren("g");
  dimensionen("gDim");
  [el("gX1").value, el("gZ1").value, el("gX2").value, el("gZ2").value] = [x1, z1, x2, z2];
  el("gebietDialog").showModal();
}
el("gAbbrechen").addEventListener("click", () => el("gebietDialog").close());
el("gebietForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const zahl = (id) => Math.round(Number(el(id).value));
  const wahl = grenzen("g");
  if (!wahl) return;
  el("gebietDialog").close();
  tue({ was: "ausblenden", modus: el("gebietForm").gModus.value, dim: el("gDim").value, name: el("gName").value, x1: zahl("gX1"), z1: zahl("gZ1"), x2: zahl("gX2"), z2: zahl("gZ2"), ...wahl });
});

function sperrFragen(x1 = "", z1 = "", x2 = "", z2 = "") {
  el("sName").value = "";
  grenzenLeeren("s");
  el("sDim").value = weltenWahl(el("sWelt"), (w) => w.id);
  [el("sX1").value, el("sZ1").value, el("sX2").value, el("sZ2").value] = [x1, z1, x2, z2];
  el("sperrDialog").showModal();
}
el("sperrForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const zahl = (id) => Math.round(Number(el(id).value));
  const welt = el("sWelt").value;
  const daten = { name: el("sName").value.trim(), dimension: el("sDim").value, x1: zahl("sX1"), z1: zahl("sZ1"), x2: zahl("sX2"), z2: zahl("sZ2") };
  if (welt) daten.welt = Number(welt);
  const wahl = grenzen("s");
  if (!wahl) return;
  Object.assign(daten, wahl);
  el("sperrDialog").close();
  await zoneSchreiben({ aktion: "anlegen", daten });
});

function bereichFragen(x1 = "", z1 = "", x2 = "", z2 = "", alt = null, projekt = null) {
  if (!(stand.welten || []).length) return melde("Zuerst unter Welten eine Welt eintragen.", true);
  bereichAlt = alt;
  bereichProjekt = projekt;
  const g = alt ? stand.welten[alt[0]].gebiete[alt[1]] : null;
  el("bereichTitel").textContent = projekt ? "Projektfläche bearbeiten" : g ? "Gebiet bearbeiten" : "Öffentliches Gebiet";
  el("bName").value = g?.name || "";
  el("bYVon").value = g?.hoehe ? g.hoehe.von : "";
  el("bYBis").value = g?.hoehe ? g.hoehe.bis : "";
  el("bDim").value = weltenWahl(el("bWelt"), (w, i) => i);
  el("bWelt").disabled = !!g;
  if (g) { el("bWelt").value = alt[0]; el("bDim").value = g.dim; }
  if (projekt) {
    el("bName").value = projekt.daten.name;
    el("bDim").value = "overworld";
    el("bWelt").value = stand.welten.findIndex((w) => w.id === projekt.welt);
    el("bWelt").disabled = true;
  }
  // Eine Projektflaeche ist ein Rechteck der Oberwelt ohne Hoehenbereich.
  for (const id of ["bDim", "bYVon", "bYBis"]) el(id).disabled = !!projekt;
  [el("bX1").value, el("bZ1").value, el("bX2").value, el("bZ2").value] = [x1, z1, x2, z2];
  el("bereichDialog").showModal();
}

// Nach der Discord-Anmeldung zurueck auf die Karte, die vorher offen war
let zurueck = "";
try { zurueck = sessionStorage.getItem("s26verwaltenKarte") || ""; sessionStorage.removeItem("s26verwaltenKarte"); } catch (e) {}
if (/^[a-z0-9]{1,24}$/.test(zurueck) && !kParam && konto.loggedIn) location.replace("verwalten.html?karte=" + zurueck);
else erinnern();
