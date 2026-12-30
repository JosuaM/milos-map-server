// Verkehr des Kartenservers als Liniendiagramm in der Uebersicht. Teil der Verwaltungsseite (verwalten.html): die Dateien in
// verwaltung/ teilen sich globale Namen. Die Zahlen sammelt der Server je Stunde (server-karte/src/verkehr.js).
const VK_WERTE = { anfragen: ["Anfragen", 1], daten: ["Daten", 2], besucher: ["Besucher", 3] };
const VK_ZEITEN = { tag: ["24 Std.", 24, 1], woche: ["7 Tage", 168, 1], monat: ["30 Tage", 30, 24] };
const vkWahl = { wert: "anfragen", zeit: "tag" };
let vkDaten = null, vkGeholt = 0, vkKasten = null, vkBild = null;

const vkZahl = (n, wert) => wert !== "daten" ? Math.round(n).toLocaleString("de-DE")
  : n >= 1e9 ? (n / 1e9).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " GB"
  : n >= 1e6 ? (n / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " MB"
  : Math.round(n / 1000).toLocaleString("de-DE") + " KB";

// Die Punkte des gewaehlten Zeitraums, luecken als 0: [{ zeit (ms), n }]
function vkPunkte() {
  const [, anzahl, je] = VK_ZEITEN[vkWahl.zeit], spalte = VK_WERTE[vkWahl.wert][1];
  // Tage beginnen um Mitternacht hier, Stunden an der vollen Stunde.
  const jetzt = new Date();
  const schluessel = (ms) => { const d = new Date(ms); return je === 24 ? d.toDateString() : Math.floor(ms / 3600000); };
  const summe = new Map();
  for (const z of vkDaten || []) summe.set(schluessel(z[0] * 3600000), (summe.get(schluessel(z[0] * 3600000)) || 0) + z[spalte]);
  return Array.from({ length: anzahl }, (_, i) => {
    const zurueck = anzahl - 1 - i;
    const zeit = je === 24 ? new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate() - zurueck).getTime() : (Math.floor(jetzt.getTime() / 3600000) - zurueck) * 3600000;
    return { zeit, n: summe.get(schluessel(zeit)) || 0 };
  });
}

const vkWann = (ms) => new Date(ms).toLocaleString("de-DE", vkWahl.zeit === "monat" ? { day: "2-digit", month: "2-digit" }
  : vkWahl.zeit === "woche" ? { weekday: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });

function vkZeichnen() {
  if (!vkBild) return;
  vkBild.replaceChildren();
  if (!vkDaten) { vkBild.append(neu("div", "nichts", "Lädt …")); return; }
  const p = vkPunkte(), B = 320, H = 130, L = 4, R = 4, O = 16, U = 18;
  const hoch = Math.max(1, ...p.map((x) => x.n));
  const px = (i) => L + (i / (p.length - 1)) * (B - L - R), py = (n) => O + (1 - n / hoch) * (H - O - U);
  const s = (art, werte, text) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", art);
    for (const [k, v] of Object.entries(werte)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const bild = s("svg", { viewBox: `0 0 ${B} ${H}`, class: "vk-bild", role: "img", "aria-label": VK_WERTE[vkWahl.wert][0] + " je " + (vkWahl.zeit === "monat" ? "Tag" : "Stunde") });
  for (const y of [py(hoch), py(hoch / 2), py(0)]) bild.append(s("line", { x1: L, x2: B - R, y1: y, y2: y, class: "vk-gitter" }));
  bild.append(s("text", { x: L, y: 10, class: "vk-achse" }, vkZahl(hoch, vkWahl.wert)),
    s("text", { x: L, y: H - 4, class: "vk-achse" }, vkWann(p[0].zeit)),
    s("text", { x: B - R, y: H - 4, class: "vk-achse", "text-anchor": "end" }, vkWann(p.at(-1).zeit)),
    s("polyline", { points: p.map((x, i) => px(i).toFixed(1) + "," + py(x.n).toFixed(1)).join(" "), class: "vk-linie" }));
  const strich = s("line", { y1: O, y2: py(0), class: "vk-zeiger", visibility: "hidden" }), punkt = s("circle", { r: 4, class: "vk-punkt", visibility: "hidden" });
  bild.append(strich, punkt);
  const gesamt = vkZahl(p.reduce((n, x) => n + x.n, 0), vkWahl.wert) + " in " + VK_ZEITEN[vkWahl.zeit][0].replace("Std.", "Stunden");
  const unten = neu("span", "klein", gesamt);
  const zeigen = (e) => {
    const r = bild.getBoundingClientRect();
    const i = Math.max(0, Math.min(p.length - 1, Math.round(((e.clientX - r.left) / r.width * B - L) / (B - L - R) * (p.length - 1))));
    strich.setAttribute("x1", px(i));
    strich.setAttribute("x2", px(i));
    punkt.setAttribute("cx", px(i));
    punkt.setAttribute("cy", py(p[i].n));
    for (const x of [strich, punkt]) x.setAttribute("visibility", "visible");
    unten.textContent = vkWann(p[i].zeit) + ": " + vkZahl(p[i].n, vkWahl.wert);
  };
  bild.addEventListener("pointermove", zeigen);
  bild.addEventListener("pointerdown", zeigen);
  bild.addEventListener("pointerleave", () => {
    for (const x of [strich, punkt]) x.setAttribute("visibility", "hidden");
    unten.textContent = gesamt;
  });
  vkBild.append(bild, unten);
}

function vkSchalter(art, liste) {
  const w = neu("div", "wahl");
  for (const [id, [name]] of Object.entries(liste)) {
    const b = knopf(name, vkWahl[art] === id ? "an" : "", () => {
      vkWahl[art] = id;
      for (const x of w.children) x.classList.toggle("an", x === b);
      vkZeichnen();
    });
    w.append(b);
  }
  return w;
}

// Der Kasten bleibt ueber das Neuzeichnen der Uebersicht hinweg derselbe; geholt wird hoechstens alle fuenf Minuten.
function verkehrKasten() {
  if (!vkKasten) {
    vkKasten = neu("div", "zeile");
    vkBild = neu("div", "vk-flaeche");
    vkKasten.append(neu("span", "name", "Verkehr"), vkSchalter("wert", VK_WERTE), vkBild, vkSchalter("zeit", VK_ZEITEN));
  }
  if (Date.now() - vkGeholt > 300000 && aktiverReiter === "neues") {
    vkGeholt = Date.now();
    frage({ was: "verkehr" }).then((a) => { vkDaten = a.verkehr || []; vkZeichnen(); })
      .catch(() => { vkDaten = null; vkBild.replaceChildren(neu("div", "nichts", "Gerade nicht abrufbar.")); });
  }
  vkZeichnen();
  return vkKasten;
}
