// Die Reiter oben und die eingebettete Webkarte. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
// ---------- Bereiche oben: Karte, Orte, Mitglieder, Galerie ----------
// Der Reiter Karte zeigt die volle Webkarte (map.html) mit ihren Modulen, Orte, Mitglieder und Galerie die Seite admin.html.
function webkarteLaden() {
  const andere = karte !== (installation ? installation.karte : "s26");
  const zusatz = andere ? "&karte=" + encodeURIComponent(karte) : "";
  // Im Rahmen laeuft genau die oeffentliche Karte (map/index.html); eigene Installationen haben nur map.html.
  el("webkarte").src = (installation ? "map.html?verwaltung" : "../map/?verwaltung") + zusatz;
  el("zurKarte").href = kartenLink(karte);
}
const kartenLink = (id) => !installation ? "https://karte.example.org/" + encodeURIComponent(id)
  : "map.html" + (id === installation.karte ? "" : "?karte=" + encodeURIComponent(id));
let bereich = "karte", galerieTeil = "fotos", fotos = null;
function adminAnsicht() {
  try { el("adminSeite").contentWindow.S26Ansicht?.(bereich); } catch (e) {}
}
el("adminSeite").addEventListener("load", () => { if (bereich !== "karte") adminAnsicht(); });
function bereichOeffnen(name) {
  bereich = name;
  zeichnenEnde();   // ein begonnenes Aufziehen bleibt nicht hinter dem anderen Reiter stehen
  // "Orte bearbeiten" gehoert zur Karte, oben bleibt deshalb Karte hervorgehoben
  for (const b of el("bereiche").children) b.classList.toggle("an", b.dataset.bereich === (name === "orte" ? "karte" : name));
  const admin = name !== "karte";
  // Nach der Discord-Anmeldung oder dem Neuladen wieder im selben Reiter
  try { sessionStorage.setItem("s26verwaltenBereich", name); } catch (e) {}
  el("ansichtKarte").hidden = name !== "karte";
  el("ansichtAdmin").hidden = !admin;
  el("galerieWahl").hidden = name !== "galerie";
  el("ansichtFotos").hidden = true;
  if (name === "galerie" && galerieTeil === "fotos") {
    el("ansichtAdmin").hidden = true;
    el("ansichtFotos").hidden = false;
    fotos ??= S26Fotos({ wurzel: server, frage, anfrage, box: el("ansichtFotos") });
    fotos.oeffnen();
    return;
  }
  // Erst beim ersten Besuch laden, danach bleibt die Seite stehen (ungespeicherte Aenderungen gehen nicht verloren).
  if (admin) {
    if (!el("adminSeite").getAttribute("src")) el("adminSeite").src = "../admin/admin.html?ansicht=" + name;
    else adminAnsicht();
  }
}
for (const b of el("bereiche").children) b.addEventListener("click", () => bereichOeffnen(b.dataset.bereich));
for (const b of el("galerieWahl").children) b.addEventListener("click", () => {
  galerieTeil = b.dataset.teil;
  for (const x of el("galerieWahl").children) x.classList.toggle("an", x === b);
  bereichOeffnen("galerie");
});

// ---------- Die Webkarte: die Verwaltung zeichnet direkt auf ihr ----------
// Zugriff ueber den Rahmen (gleiche Herkunft): S26Rahmen.app ist die Schnittstelle, die auch die Module in karte/ benutzen.
// Die eigentliche Karte liegt noch eine Ebene tiefer (im Rahmen der oeffentlichen Seite).
const rahmen = () => el("webkarte").contentWindow;
const fenster = () => (installation ? rahmen() : rahmen()?.document.getElementById("kartenbild")?.contentWindow);
const karteApp = () => { try { return fenster()?.S26Rahmen?.app || null; } catch (e) { return null; } };
let flaechen = null, zeiger = null;
const neuMalen = () => flaechen?.neu();

// Karte nur fuer Angemeldete (eigene Installationen): Wer mit dem Schluessel kommt, gibt ihr seinen Ausweis mit.
function ausweisGeben() {
  zusage().then((z) => fenster()?.S26Bloecke?.zusehenAusweis(z)).catch(() => {});
}

// Die eingebettete Karte bringt in der Verwaltung noch den eckigen Stil mit (karte/verwaltung.css). Darueber liegt hier das
// helle Glas von karte.example.org, dazu dieselben Strich-Symbole auf den Knoepfen fuer Marker, Bereiche und Zoom.
const GLAS = `
    html.verwaltung { --v-glas: rgba(46,54,70,.56); --v-rand: rgba(255,255,255,.16); }
    html.verwaltung body, html.verwaltung button, html.verwaltung input, html.verwaltung select, html.verwaltung textarea { font-family: "Roboto", system-ui, sans-serif !important; }
    html.verwaltung :is(#kr-leiste, #kr-feld, #members-box, #ctx-menu, .zn-leiste, .wp-menue, .wp-meldung, #hoehle, .tz-zeichen, .s26-tl, #rename-panel, .dock-menu, #coords) {
      background: var(--v-glas) !important; border: 1px solid var(--v-rand) !important; border-radius: 16px !important;
      box-shadow: 0 12px 40px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.22) !important;
      -webkit-backdrop-filter: blur(20px) saturate(165%) brightness(1.18) !important; backdrop-filter: blur(20px) saturate(165%) brightness(1.18) !important;
    }
    html.verwaltung :is(#kr-leiste, #coords, .zn-leiste, .s26-tl) { border-radius: 999px !important; }
    html.verwaltung :is(.kr-reiter, .kr-knopf, .kr-zu, .zn-taste, .au-karte, .po-karte, .wp-klein, .au-klein, .po-klein, .vl-klein, #ctx-menu button, #account button) {
      background: transparent !important; border: 1px solid transparent !important; border-radius: 999px !important;
    }
    html.verwaltung :is(.kr-reiter, .kr-knopf, .kr-zu, .zn-taste, .au-karte, .po-karte, .wp-klein, .au-klein, .po-klein, .vl-klein, #ctx-menu button, #account button):hover { background: rgba(255,255,255,.1) !important; border-color: transparent !important; }
    html.verwaltung :is(.kr-reiter.an, .zn-taste.an, .au-karte.an, .po-karte.an, .zn-fertig, .wp-haupt, .au-haupt, .po-haupt) { background: rgba(255,255,255,.18) !important; border-color: var(--v-rand) !important; }
    html.verwaltung :is(.wp-set, .au-zeile, .po-nachricht, .vl-stueck, .su-spieler, .mem-item) { background: rgba(255,255,255,.07) !important; border: 0 !important; border-radius: 12px !important; }
    html.verwaltung :is(input, select, textarea):not([type="range"]):not([type="checkbox"]):not([type="color"]) { background: rgba(255,255,255,.11) !important; border: 1px solid var(--v-rand) !important; border-radius: 999px !important; }
    html.verwaltung textarea { border-radius: 12px !important; }
    html.verwaltung :is(#dock, #layer-toggle) :is(.dock-btn, .layer-btn), html.verwaltung .leaflet-control-zoom a {
      width: 40px !important; height: 40px !important; border-radius: 50% !important; border: 1px solid var(--v-rand) !important; background: var(--v-glas) !important;
      -webkit-backdrop-filter: blur(20px) saturate(165%) brightness(1.18); backdrop-filter: blur(20px) saturate(165%) brightness(1.18); color: #fff !important;
    }
    html.verwaltung .leaflet-bar { border: 0 !important; }
    /* Eckfeld der Karte (Anmelden, Bereiche): in der Verwaltung ist man schon angemeldet */
    html.verwaltung #kr-eck { display: none !important; }
    /* Schilder der Bereiche wie auf der oeffentlichen Karte */
    html.verwaltung :is(.area-card, .area-title, .area-description):not(#_#_) { font-family: "Monocraft", "Lucida Console", Consolas, monospace !important; }
    html.verwaltung #coords .vw-text { font-family: "Roboto Mono", ui-monospace, Consolas, monospace; font-weight: 500; }
    html.seite-offen :is(#coords, #layer-toggle, #kr-feld, .leaflet-right) { margin-right: 378px; }
    html.verwaltung .s26-tl { margin-bottom: 80px; }
    @media (max-width: 1100px) { html.verwaltung #dock { margin-bottom: 80px; } }
    @media (max-width: 760px) { html.seite-offen :is(#coords, #layer-toggle, #kr-feld, .leaflet-right) { margin-right: 0; } }
  `;
const strich = (innen) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innen}</svg>`;
const SYMBOLE = {
  "#icon-markers": '<path d="M12 21s-6.5-5.4-6.5-10a6.5 6.5 0 0 1 13 0c0 4.6-6.5 10-6.5 10z"/><circle cx="12" cy="10.5" r="2.3"/>',
  "#icon-areas": '<path d="M12 3l7 3.5v5c0 4.4-3 7.6-7 9.5-4-1.9-7-5.1-7-9.5v-5z"/>',
};
// Ist rechts eine Tafel offen, ruecken Uhr und Fenster der Karte daneben.
const PLATZ = `@media (min-width: 761px) { html.seite-offen :is(.tz-uhr, #members-box, #kr-feld, .leaflet-right) { margin-right: 378px; } }
    @media (max-width: 760px) { .tz-uhr { top: 64px !important; } }`;
function karteKleiden(w) {
  const stil = w.document.createElement("style");
  if (!installation) {
    stil.textContent = PLATZ;
    w.document.head.append(stil);
    return;
  }
  stil.textContent = GLAS;
  w.document.head.append(stil);
  for (const [wo, innen] of Object.entries(SYMBOLE)) {
    const ziel = w.document.querySelector(wo);
    if (ziel) ziel.innerHTML = strich(innen);
  }
}
function seiteMelden() {
  try { fenster().document.documentElement.classList.toggle("seite-offen", !!aktiverReiter); } catch (e) {}
}

function anbinden() {
  zeichnenEnde();
  flaechen = null;
  const w = fenster();
  if (!w?.S26Rahmen) return;
  karteKleiden(w);
  seiteMelden();
  if (installation?.nurAngemeldet) ausweisGeben();
  flaechen = w.S26Rahmen.ebene({ id: "verwaltung", zeichne: malen });
  // Oeffnet die Karte ihr eigenes Feld (Wegpunkte, Aufgaben ...), macht die Verwaltung Platz.
  new w.MutationObserver(() => { if (w.document.body.classList.contains("kr-offen")) reiterOeffnen(""); })
    .observe(w.document.body, { attributes: true, attributeFilter: ["class"] });
  w.document.addEventListener("keydown", (e) => { if (e.key === "Escape") zeichnenEnde(); });
}
el("webkarte").addEventListener("load", () => {
  if (!installation) rahmen().document.getElementById("kartenbild")?.addEventListener("load", anbinden);
  anbinden();
});

el("torDiscord").addEventListener("click", () => {
  // Der Rueckweg kennt nur die Seite, nicht ?karte=: merken.
  try { sessionStorage.setItem("s26verwaltenKarte", kParam); } catch (e) {}
  konto.login();
});
if (konto.onChange) konto.onChange(() => { if (perDiscord && !konto.me) location.reload(); });

el("torForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const feld = el("torFeld").value, knopf = e.target.querySelector("button");
  if (!feld || knopf.disabled) return;
  knopf.disabled = true;
  el("torFehler").hidden = true;
  perDiscord = false;
  // Der Schluessel selbst oder die ganze Zeile aus der Textdatei.
  const wert = feld.trim();
  const direkt = wert.includes("#") ? wert.slice(wert.indexOf("#") + 1) : wert;
  if (!/^[\x21-\x7e]{32,}$/.test(direkt)) {
    knopf.disabled = false;
    return tor("Das ist kein Schlüssel.");
  }
  schluessel = direkt;
  await S26Anmeldung.merke({ betreiber: direkt });
  el("torFeld").value = "";
  await auf();
  knopf.disabled = false;
});
el("abmelden").addEventListener("click", () => {
  if (perDiscord) konto.logout();
  S26Anmeldung.vergessen();
  location.reload();
});

function ja(titel, text, knopf) {
  const d = el("frage");
  el("frageTitel").textContent = titel;
  el("frageText").textContent = text;
  el("frageText").hidden = !text;
  el("frageJa").textContent = knopf;
  el("frageJa").classList.add("rot");
  d.returnValue = "";
  d.showModal();
  return new Promise((r) => d.addEventListener("close", () => r(d.returnValue === "ja"), { once: true }));
}

function wann(zeit) {
  if (!zeit) return "";
  const s = (Date.now() - zeit) / 1000;
  if (s < 90) return "gerade eben";
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  return new Date(zeit).toLocaleDateString("de-DE", { day: "numeric", month: "long" });
}
const dimName = (d) => ({ overworld: "Oberwelt", nether: "Nether", end: "End" })[d] || d;
// Server-Dimensionen eigener Welten tragen den Welten-Praefix: "<praefix>_nether" ist auch ein Nether.
const istNether = (d) => d === "nether" || d.endsWith("_nether");
const dimKurz = (d) => dimName(d.includes("_") ? d.slice(d.lastIndexOf("_") + 1) : d);
const wer = (s) => s.name || "Spieler " + s.uuid.slice(0, 8);

const ueberschrift = (text, klasse) => neu("h3", klasse || "", text);
const knopf = (text, klasse, tun) => {
  const b = neu("button", klasse || "", text);
  b.type = "button";
  b.addEventListener("click", tun);
  return b;
};
const reihe = (klasse, ...knoepfe) => {
  const r = neu("div", klasse);
  r.append(...knoepfe);
  return r;
};
// Name zu einer uuid, soweit der Stand ihn kennt
function nameZu(uuid) {
  const alle = [stand.spieler, stand.mitglieder, stand.helfer, stand.team];
  for (const liste of alle) {
    const e = (liste || []).find((x) => x.uuid === uuid && x.name);
    if (e) return e.name;
  }
  return "Spieler " + String(uuid).slice(0, 8);
}

function zeichnen() {
  el("altUeberallTeil").hidden = !darfBesitzer();
  if (stand.wartet === "voll") melde("Für heute ist Schluss. Der Server räumt später von allein weiter auf.");
  else if (stand.offen) melde("Wird aufgeräumt …");
  else melde("");

  el("alterKnopf") && (el("alterKnopf").hidden = !betreiber());

  const neues = el("t-neues");
  neues.replaceChildren();
  const online = stand.spieler.filter((s) => s.online).length;
  const zahlen = neu("div", "zeile");
  zahlen.append(
    neu("span", "name", online === 1 ? "1 Spieler sendet gerade" : online + " Spieler senden gerade"),
    neu("span", "klein", `Team ${(stand.team || []).length} · Helfer ${(stand.helfer || []).length} · Mitglieder ${(stand.mitglieder || []).length}`),
    neu("span", "klein", stand.offen ? `Aufräumen: ${stand.offen} offen` : "Aufräumen: nichts offen"));
  const namen = (liste) => liste.map(wer).join(", ") || "–";
  zahlen.append(
    neu("span", "klein", "Besitzer: " + (stand.besitzer ? wer(stand.besitzer) : "–")),
    neu("span", "klein", "Team: " + namen(stand.team || [])));
  neues.append(zahlen);
  if (stand.wartet) neues.append(knopf("Weiter aufräumen", "haupt", () => tue({ was: "weiter" })));
  if (betreiber()) {
    const alter = knopf("Kachelalter auf der Karte", alterAn ? "an" : "", () => {
      alterAn = !alterAn;
      alter.classList.toggle("an", alterAn);
      alter.setAttribute("aria-pressed", String(alterAn));
      el("legende").hidden = !alterAn;
      alterDaten = null;
      neuMalen();
    });
    alter.setAttribute("aria-pressed", String(alterAn));
    neues.append(alter);
  }
  neues.append(verkehrKasten());
  neues.append(ueberschrift("Letzte Änderungen"));
  if (!stand.verlauf.length) neues.append(neu("div", "nichts", "Noch nichts gesendet."));
  for (const v of stand.verlauf) {
    const b = neu("button", "zeile");
    const oben = neu("div", "oben");
    oben.append(neu("span", "name", wer(v)), neu("span", "wann", wann(v.zeit)));
    b.append(oben, neu("span", "klein", `${v.bloecke === 1 ? "1 Block" : v.bloecke.toLocaleString("de-DE") + " Blöcke"} bei X ${v.x}, Z ${v.z}${v.dim === "overworld" ? "" : " (" + dimName(v.dim) + ")"}`));
    b.addEventListener("click", () => zeige(v.dim, v.x, v.z, v.x, v.z));
    neues.append(b);
  }

  spielerZeichnen();
  gebieteZeichnen();
  weltenZeichnen();
  el("schluesselTeil").hidden = !darfBesitzer();
  el("bloeckeTeil").hidden = !darfBesitzer();
  for (const haken of el("bloeckeTeil").querySelectorAll("input")) haken.checked = (stand.bloeckeAus || []).includes(haken.value);
  el("kartenTeil").hidden = !betreiber();
  for (const b of el("protokollArten").children) b.hidden = b.dataset.art !== "berichte" && !darfBesitzer();
  neuMalen();
}
