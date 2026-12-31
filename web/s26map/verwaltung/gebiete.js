// Gebiete, Sperr- und Loeschzonen, Welten. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
// ---------- Gebiete: oeffentlich, Sperrzonen, Loeschzonen ----------
// Projektflaechen sind Gebiete (Objektart "area", art "projekt"): Sie stehen an der Stelle des oeffentlichen Gebiets ihrer
// Welt (daten.gebiet) und haben den Schalter "fuer Besucher sichtbar" (server-karte/OBJEKTE.md).
let zonen = [], projekte = [];
async function objekteLaden(typ) {
  const alle = [];
  let nach;
  for (let seite = 0; seite < 10; seite++) {
    const a = await frage({ was: "objekt", aktion: "lesen", typ, ...(nach === undefined ? {} : { filter: { nach } }) });
    alle.push(...(a.objekte || []));
    if (a.weiter === undefined) break;
    nach = a.weiter;
  }
  return alle.filter((o) => !o.geloescht && o.daten);
}
async function zonenLaden() {
  try {
    // Aus alten Gebieten uebernommene Zonen stehen schon bei den Loeschzonen.
    zonen = (await objekteLaden("zone")).filter((z) => z.daten.alt === undefined);
    // In der Reihenfolge der Gebiete ihrer Welt, damit beim Umschalten keine Zeile springt.
    const platz = (p) => (weltZu(p.welt)?.gebiete || []).findIndex((g) => g.name === p.daten.gebiet) >>> 0;
    projekte = (await objekteLaden("area")).filter((o) => o.daten.art === "projekt")
      .sort((a, b) => platz(a) - platz(b) || a.daten.name.localeCompare(b.daten.name, "de"));
  } catch (e) {
    return;
  }
  gebieteZeichnen();
  neuMalen();
}
// Das Rechteck einer Projektflaeche (Ecken) in den Grenzen eines Gebiets (Bloecke, einschliesslich)
function projektRechteck(p) {
  const xs = p.daten.ringe[0].map((e) => e[0]), zs = p.daten.ringe[0].map((e) => e[1]);
  return { x1: Math.min(...xs), z1: Math.min(...zs), x2: Math.max(...xs) - 1, z2: Math.max(...zs) - 1 };
}
const ersetzt = (welt, g) => g.dim === "overworld" && projekte.some((p) => p.welt === welt.id && p.daten.gebiet === g.name);
async function projektSchreiben(p, daten) {
  try {
    await frage({ was: "objekt", typ: "area", aktion: "aendern", objektId: p.id, rev: p.rev, daten });
  } catch (e) {
    if (e.status !== 401) melde(e.status === 403 ? "Dazu fehlt dir das Recht." : e.status === 429 ? "Zu viele Anfragen, gleich noch einmal." : e.fehler ? "Nicht gespeichert: " + e.fehler : "Keine Verbindung zum Kartenserver.", true);
    return false;
  }
  await zonenLaden();
  return true;
}
function projektZeile(p) {
  const g = projektRechteck(p), name = p.daten.name, an = p.sichtbarkeit === "oeffentlich", w = weltZu(p.welt);
  const sichtbar = knopf("Für Besucher sichtbar: " + (an ? "an" : "aus"), an ? "an" : "", async () => {
    if (an && !(await ja(`„${name}“ für Besucher ausblenden?`, "Sie verschwindet für Besucher aus dem Kartenmenü und der Live-Karte. Mitglieder sehen weiter alles, gelöscht wird nichts.", "Ausblenden"))) return;
    projektSchreiben(p, { sichtbarkeit: an ? "geschuetzt" : "oeffentlich" });
  });
  sichtbar.setAttribute("aria-pressed", String(an));
  const zeile = gebietZeile(name, (stand.welten || []).length > 1 && w ? w.name : "", flaechenText(g),
    knopf("Ansehen", "", () => zeige(serverDim(w, "overworld"), g.x1, g.z1, g.x2, g.z2)),
    knopf("Bearbeiten", "", () => bereichFragen(g.x1, g.z1, g.x2, g.z2, null, p)));
  zeile.append(reihe("knoepfe", sichtbar));
  return zeile;
}
async function zoneSchreiben(inhalt) {
  try {
    await frage({ was: "objekt", typ: "zone", ...inhalt });
  } catch (e) {
    if (e.status !== 401) melde(e.status === 403 ? "Dazu fehlt dir das Recht." : e.status === 429 ? "Zu viele Anfragen, gleich noch einmal." : e.fehler ? "Nicht gespeichert: " + e.fehler : "Keine Verbindung zum Kartenserver.", true);
    return false;
  }
  await zonenLaden();
  return true;
}
// Server-Dimension (mit Welten-Praefix) und zurueck
const weltZu = (id) => (stand.welten || []).find((w) => w.id === id);
const serverDim = (welt, d) => (welt && welt.praefix ? welt.praefix + "_" : "") + d;
const zoneDim = (z) => serverDim(weltZu(z.welt), z.dimension);
function ausServerDim(d) {
  const i = d.lastIndexOf("_"), praefix = i < 0 ? "" : d.slice(0, i);
  return { welt: (stand.welten || []).findIndex((w) => (w.praefix || "") === praefix), dimension: i < 0 ? d : d.slice(i + 1) };
}
const flaechenText = (g) => `X ${g.x1} bis ${g.x2}, Z ${g.z1} bis ${g.z2}`;

function gebietZeile(name, rechts, klein, ...knoepfe) {
  const z = neu("div", "zeile");
  const oben = neu("div", "oben");
  oben.append(neu("span", "name", name));
  if (rechts) oben.append(neu("span", "wann", rechts));
  z.append(oben, neu("span", "klein", klein), reihe("knoepfe", ...knoepfe));
  return z;
}

function gebieteZeichnen() {
  if (!stand) return;
  const offen = el("oeffentlich");
  offen.replaceChildren();
  const welten = stand.welten || [];
  welten.forEach((w, i) => {
    w.gebiete.forEach((g, j) => {
      if (ersetzt(w, g)) return;   // dafuer steht die Projektflaeche in der Liste
      const name = g.name || "Gebiet " + (j + 1), ort = [welten.length > 1 ? w.name : "", g.dim === "overworld" ? "" : dimName(g.dim)].filter(Boolean).join(" · ");
      offen.append(gebietZeile(name, ort, flaechenText(g) + (g.hoehe ? `, Querschnitt Y ${g.hoehe.von} bis ${g.hoehe.bis}` : ""),
        knopf("Ansehen", "", () => zeige(serverDim(w, g.dim), g.x1, g.z1, g.x2, g.z2)),
        knopf("Bearbeiten", "", () => bereichFragen(g.x1, g.z1, g.x2, g.z2, [i, j])),
        knopf("Entfernen", "", async () => {
          if (!(await ja(`„${name}“ entfernen?`, "Das Gebiet ist dann nicht mehr öffentlich.", "Entfernen"))) return;
          const alle = weltenKopie();
          alle[i].gebiete.splice(j, 1);
          weltenSpeichern(alle);
        })));
    });
  });
  for (const p of projekte) offen.append(projektZeile(p));
  if (!offen.children.length) offen.append(neu("div", "nichts", "Kein öffentliches Gebiet."));

  const sperr = el("sperrzonen");
  sperr.replaceChildren();
  for (const z of zonen) {
    const d = z.daten, name = d.name || "Sperrzone";
    const w = weltZu(z.welt), ort = [welten.length > 1 && w ? w.name : "", z.dimension === "overworld" ? "" : dimName(z.dimension), d.aktiv ? "" : "aus"].filter(Boolean).join(" · ");
    sperr.append(gebietZeile(name, ort, flaechenText(d) + grenzenText(d),
      knopf("Ansehen", "", () => zeige(zoneDim(z), d.x1, d.z1, d.x2, d.z2)),
      knopf("Aufheben", "", async () => {
        if (await ja(`„${name}“ aufheben?`, "Von dort wird wieder aufgezeichnet.", "Aufheben")) zoneSchreiben({ aktion: "loeschen", objektId: z.id, rev: z.rev });
      })));
  }
  if (!zonen.length) sperr.append(neu("div", "nichts", "Keine Sperrzone."));

  const gebiete = el("gebiete");
  gebiete.replaceChildren();
  for (const g of stand.gebiete) {
    const name = g.name || "Gebiet " + g.id, pause = g.modus === "pausieren";
    const art = pause ? "pausiert" : g.modus === "karte" ? "alte Stände bleiben" : "";
    gebiete.append(gebietZeile(name, [g.dim === "overworld" ? "" : dimKurz(g.dim), art].filter(Boolean).join(" · "), flaechenText(g) + grenzenText(g),
      knopf("Ansehen", "", () => zeige(g.dim, g.x1, g.z1, g.x2, g.z2)),
      knopf(pause ? "Wieder aufnehmen" : "Wieder zeigen", "", async () => {
        const [frage, text, tat] = pause ? [`„${name}“ wieder aufnehmen?`, "Von dort wird wieder aufgezeichnet.", "Wieder aufnehmen"]
          : [`„${name}“ wieder zeigen?`, "Zu sehen ist, was ab jetzt dort gesendet wird.", "Wieder zeigen"];
        if (await ja(frage, text, tat)) tue({ was: "einblenden", id: g.id }).then(zonenLaden);
      })));
  }
  if (!stand.gebiete.length) gebiete.append(neu("div", "nichts", "Keine Löschzone."));
}

// ---------- Welten und Gebiete, aus denen die Karte annimmt ----------
const weltenKopie = () => JSON.parse(JSON.stringify(stand.welten || []));
// Hoehenbereich aus zwei Feldern: beide leer = keiner (null), sonst { von, bis } oder false bei Unsinn
function hoeheAusFeldern(vonId, bisId) {
  const v = el(vonId).value.trim(), b = el(bisId).value.trim();
  if (!v && !b) return null;
  const von = Number(v), bis = Number(b);
  if (!v || !b || !Number.isInteger(von) || !Number.isInteger(bis) || von > bis) return false;
  return { von, bis };
}

async function weltenSpeichern(welten) {
  if (await tue({ was: "welten_setzen", welten })) return true;
  melde("Das wurde nicht gespeichert. Stimmen die Angaben?", true);
  return false;
}

function weltenZeichnen() {
  const kasten = el("welten");
  kasten.replaceChildren();
  const welten = stand.welten || [];
  if (!welten.length) kasten.append(neu("div", "nichts", "Noch keine Welt eingetragen."));
  welten.forEach((w, i) => {
    const z = neu("div", "zeile");
    const oben = neu("div", "oben");
    oben.append(neu("span", "name", w.name), neu("span", "wann", w.adressen.join(", ")));
    const flaechen = w.gebiete.length === 1 ? "1 öffentliches Gebiet" : w.gebiete.length + " öffentliche Gebiete";
    z.append(oben, neu("span", "klein", (w.kennung ? "Kennung " + w.kennung : "Jede Welt dieses Servers") + " · " + flaechen));
    if (darfBesitzer()) {
      const auto = knopf("Von selbst verbinden: " + (w.entdecken ? "an" : "aus"), w.entdecken ? "an" : "", () => {
        const adresse = w.adressen[0] || (w.server || [])[0];
        if (adresse && w.kennung) entdecken(adresse, w.kennung, !w.entdecken);
        else ortFragen("Von selbst verbinden " + (w.entdecken ? "aus" : "an"), adresse, (a, k) => entdecken(a, k, !w.entdecken));
      });
      auto.title = "Mitglieder verbinden sich auf diesem Server ohne eingefügte Zeile.";
      auto.setAttribute("aria-pressed", String(!!w.entdecken));
      z.append(reihe("knoepfe", auto));
    }
    z.append(
      reihe("knoepfe gefahr", knopf("Welt entfernen", "", async () => {
        if (!(await ja(`„${w.name}“ entfernen?`, "Aus dieser Welt kommt dann nichts Neues mehr auf die Karte.", "Entfernen"))) return;
        weltenSpeichern(weltenKopie().filter((_, n) => n !== i));
      })));
    kasten.append(z);
  });
}

// Server und Kennung einer Welt, wie /map world sie im Spiel kopiert
let ortWeiter = null;
function ortFragen(titel, adresse, weiter) {
  ortWeiter = weiter;
  el("ortTitel").textContent = titel;
  el("aAdresse").value = adresse || "";
  el("aKennung").value = "";
  el("ortDialog").showModal();
}
el("ortForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (await ortWeiter(el("aAdresse").value.trim(), el("aKennung").value.trim())) el("ortDialog").close();
});
async function entdecken(adresse, kennung, an) {
  const a = await tue({ was: "entdecken", adresse, kennung, an });
  if (!a) return false;
  await tue({ was: "stand" });
  return true;
}
el("lobbyNeu").addEventListener("click", () => ortFragen("Lobby melden", (stand.welten || [])[0]?.adressen[0], async (adresse, kennung) => {
  const a = await tue({ was: "lobby", adresse, kennung });
  if (a) melde("Lobby gemeldet. Von dort wird nichts geteilt.");
  return !!a;
}));
el("weltNeu").addEventListener("click", () => {
  el("weltTitel").textContent = "Neue Welt";
  for (const id of ["wName", "wAdresse", "wKennung"]) el(id).value = "";
  el("weltDialog").showModal();
});
// Was /map world kopiert, ist "Server  Kennung": In eines der beiden Felder eingefuegt, verteilt es sich von selbst.
for (const [adresse, kennung] of [["wAdresse", "wKennung"], ["aAdresse", "aKennung"]]) for (const id of [adresse, kennung]) {
  el(id).addEventListener("paste", (e) => {
    const t = /^\s*(\S+)\s+(-?\d+\|\S+)\s*$/.exec(e.clipboardData.getData("text"));
    if (!t) return;
    e.preventDefault();
    el(adresse).value = t[1];
    el(kennung).value = t[2];
  });
}
el("weltForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const alle = weltenKopie(), name = el("wName").value.trim();
  // Jede weitere Welt bekommt ihren eigenen Platz auf dem Server, damit sie sich nicht unter die Insel mischt.
  const zufall = [...crypto.getRandomValues(new Uint8Array(6))].map((n) => String.fromCharCode(97 + (n % 26))).join("");
  alle.push({ name, praefix: alle.length ? "w" + zufall : "", kennung: el("wKennung").value.trim(), adressen: [el("wAdresse").value.trim()], gebiete: [] });
  if (await weltenSpeichern(alle)) el("weltDialog").close();
});
let bereichAlt = null;   // [Welt, Gebiet], solange ein vorhandenes Gebiet bearbeitet wird
let bereichProjekt = null;   // die Projektflaeche, solange eine bearbeitet wird
el("bereichForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const alle = weltenKopie(), zahl = (id) => Math.round(Number(el(id).value));
  if (bereichProjekt) {
    const xs = [zahl("bX1"), zahl("bX2")].sort((a, b) => a - b), zs = [zahl("bZ1"), zahl("bZ2")].sort((a, b) => a - b);
    const ringe = [[[xs[0], zs[0]], [xs[1] + 1, zs[0]], [xs[1] + 1, zs[1] + 1], [xs[0], zs[1] + 1]]];
    if (await projektSchreiben(bereichProjekt, { name: el("bName").value.trim() || bereichProjekt.daten.name, ringe })) el("bereichDialog").close();
    return;
  }
  const hoehe = hoeheAusFeldern("bYVon", "bYBis");
  if (hoehe === false) return melde("Y von und Y bis müssen ganze Zahlen sein, von nicht größer als bis (oder beide leer).", true);
  const g = { name: el("bName").value.trim(), dim: el("bDim").value, x1: zahl("bX1"), z1: zahl("bZ1"), x2: zahl("bX2"), z2: zahl("bZ2"), ...(hoehe ? { hoehe } : {}) };
  const welt = alle[Number(el("bWelt").value)];
  if (bereichAlt) welt.gebiete[bereichAlt[1]] = g;
  else welt.gebiete.push(g);
  if (await weltenSpeichern(alle)) el("bereichDialog").close();
});
for (const b of document.querySelectorAll('dialog button[value="zu"]')) b.addEventListener("click", () => b.closest("dialog").close());

let aktiverReiter = "";   // "" = Seitenfeld zu, nur die Karte
function reiterOeffnen(name) {
  aktiverReiter = name;
  el("seite").hidden = !name;
  seiteMelden();
  for (const c of el("leiste").querySelectorAll("[data-tab]")) {
    c.classList.toggle("an", c.dataset.tab === name);
    c.setAttribute("aria-pressed", String(c.dataset.tab === name));
    el("t-" + c.dataset.tab).hidden = c.dataset.tab !== name;
    if (c.dataset.tab === name) el("seitenTitel").textContent = c.textContent;
  }
  // Die Karte eines offenen Feldes und das Feld der Verwaltung liegen nie nebeneinander.
  if (name) karteApp() && fenster().S26Rahmen.schliesse();
  zeichnenEnde();
  if (name !== "neues") zeiger = null;
  neuMalen();
  if (!offen) return;
  if (name === "neues") verkehrKasten();
  if (name === "gebiete") zonenLaden();
  if (name === "zugang") { webleserLaden(); schluesselLaden(); fassungenLaden(); }
  if (name === "welten" && betreiber() && !kartenGeladen) kartenZeigen();
  if (name === "protokoll") protokollZeigen(protokollArt);
}
el("orteKnopf").hidden = !!installation;
el("orteKnopf").addEventListener("click", () => bereichOeffnen("orte"));
if (installation) el("logo").src = "../assets/favicon.svg";
window.S26Konto?.knopf(el("topKonto"));
for (const b of el("leiste").querySelectorAll("[data-tab]")) b.addEventListener("click", () => reiterOeffnen(b.dataset.tab === aktiverReiter ? "" : b.dataset.tab));
el("seiteZu").addEventListener("click", () => reiterOeffnen(""));
// Direktlink auf einen Reiter: verwalten.html?tab=welten (usw.), alte Namen gelten weiter
const tabWunsch = new URLSearchParams(location.search).get("tab");
const tabName = { schluessel: "zugang", karten: "welten" }[tabWunsch] || tabWunsch;
if (tabName && [...el("leiste").querySelectorAll("[data-tab]")].some((b) => b.dataset.tab === tabName)) aktiverReiter = tabName;

// Wer mit Discord liest und noch nicht verknuepft ist
async function webleserLaden() {
  const liste = el("webleser");
  let a;
  try { a = await frage({ was: "webleser" }); } catch (e) { return; }
  const offene = (a.webleser || []).filter((w) => w.status !== "eingetragen").sort((x, y) => (y.letzt || 0) - (x.letzt || 0));
  liste.replaceChildren();
  for (const w of offene) {
    const abgelehnt = w.status === "abgelehnt", name = w.name || w.discord;
    liste.append(gebietZeile(name, wann(w.letzt), abgelehnt ? "Abgelehnt" : "Noch keinem Mitglied zugeordnet",
      knopf("Zuordnen", "", () => mitgliedFragen({ discord: w.discord, discordName: w.name })),
      knopf(abgelehnt ? "Doch nicht ablehnen" : "Ablehnen", "", async () => {
        await tue({ was: "webleser_ablehnen", discord: w.discord, an: !abgelehnt });
        webleserLaden();
      })));
  }
  if (!offene.length) liste.append(neu("div", "nichts", "Niemand wartet auf Zuordnung."));
}
