// Protokoll, Schluessel, alle Karten des Servers, Zugang. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
// ---------- Protokoll: Rechte, Team-Einsichten, Fehlerberichte ----------
let protokollArt = "", protokollLauf = 0;
const WAS = {
  "verwaltung.team": "ins Team geholt", "verwaltung.team_weg": "aus dem Team genommen", "verwaltung.besitzer": "Besitzer gesetzt",
  "verwaltung.sperren": "gesperrt", "verwaltung.entsperren": "entsperrt", "verwaltung.zuruecknehmen": "Beiträge zurückgenommen",
  "verwaltung.ausblenden": "Löschzone angelegt", "verwaltung.einblenden": "Löschzone aufgehoben", "verwaltung.altdaten": "Altdaten entfernt", "verwaltung.schluessel": "Schlüssel erneuert",
  "verwaltung.mitglied": "Mitglied geändert", "verwaltung.mitglied_weg": "Mitglied ausgetragen", "verwaltung.helfer": "Helferrecht geändert",
  "verwaltung.webleser_ablehnen": "Webleser abgelehnt oder zurückgeholt", "verwaltung.welten_setzen": "Welten und Gebiete geändert",
  "verwaltung.entdecken": "Automatisches Verbinden geändert", "verwaltung.migration": "Datenumzug", "verwaltung.sicherung": "Sicherung gezogen",
  "zone.anlegen": "Sperrzone angelegt", "zone.aendern": "Sperrzone geändert", "zone.loeschen": "Sperrzone aufgehoben",
  "inbox.loeschen": "Nachricht gelöscht", "drawing.loeschen": "fremde Zeichnung gelöscht", "death.loeschen": "fremden Todespunkt gelöscht",
  "task.loeschen": "fremde Aufgabe gelöscht", "task.freigeben": "Aufgabe freigegeben", "trace.loeschen": "Verlauf gelöscht",
  "verlauf.verdraengt": "alter Verlauf verdrängt", "dienst.faellige": "Nachrichten an Discord weitergereicht",
};
const genauZeit = (z) => new Date(z).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });

function eintrag(oben, rechts, klein) {
  const z = neu("div", "zeile");
  const o = neu("div", "oben");
  o.append(neu("span", "name", oben), neu("span", "wann", rechts));
  z.append(o);
  if (klein) z.append(neu("span", "klein", klein));
  return z;
}

// Was in welchem Teil steht und wie er leer heisst
const PROTOKOLL = {
  rechte: ["Änderungen an Rechten und Zugang: Team, Besitzer, Mitglieder, Helfer, Sperren, Zonen, Welten und Schlüssel. Marker, Orte und Galerie stehen nicht darin.", "Noch keine Änderung an Rechten protokolliert."],
  einsichten: ["Wer aus dem Team den Verlauf oder die Nachrichten eines Spielers angesehen hat.", "Noch niemand hat bei anderen nachgesehen."],
  berichte: ["Fehlerberichte, die Spieler selbst aus der Mod abschicken.", "Noch keine Fehlerberichte."],
};

async function protokollZeigen(art) {
  if (!art) art = darfBesitzer() ? "rechte" : "berichte";
  if (art !== "berichte" && !darfBesitzer()) art = "berichte";
  protokollArt = art;
  const lauf = ++protokollLauf, liste = el("protokollListe");
  for (const b of el("protokollArten").children) b.classList.toggle("an", b.dataset.art === art);
  el("protokollText").textContent = PROTOKOLL[art][0] + (darfBesitzer() ? "" : " Rechte und Einsichten sehen nur Besitzer und Admins.");
  liste.replaceChildren(neu("div", "nichts", "Lade …"));
  let zeilen = [];
  try {
    if (art === "rechte") {
      const a = await frage({ was: "audit" });
      zeilen = (a.audit || []).map((e) => {
        const ziel = e.ziel || {};
        return eintrag(WAS[e.was] || e.was, genauZeit(e.zeit), [e.akteur?.name || "Server", ziel.uuid ? "→ " + (/^[0-9a-f-]{32,36}$/i.test(ziel.uuid) ? nameZu(ziel.uuid) : ziel.uuid) : ""].filter(Boolean).join(" "));
      });
    } else if (art === "einsichten") {
      const a = await frage({ was: "einsichten" });
      zeilen = (a.einsichten || []).map((e) => eintrag(e.wer?.name || "Jemand", genauZeit(e.zeit),
        (e.art === "postfach" ? "Nachrichten angesehen von " : "Verlauf angesehen von ") + (e.wessen === "alle" ? "allen" : (e.wessen || []).map((p) => p.name).join(", "))));
    } else {
      const a = await anfrage(server + "fehlerbericht", { headers: {} });
      if (!a.ok) throw Object.assign(new Error(a.status), { status: a.status });
      const d = await a.json();
      zeilen = (d.berichte || []).slice().reverse().map((b) => {
        const z = eintrag(b.spieler || "Unbekannt", genauZeit(b.zeit), Object.entries(b.diagnose || {}).filter(([, v]) => v !== undefined && v !== "" && typeof v !== "object").map(([k, v]) => k + ": " + v).join(" · "));
        const mehr = neu("pre");
        mehr.hidden = true;
        z.append(reihe("knoepfe", knopf("Ganzer Bericht", "", async () => {
          if (mehr.hidden && !mehr.textContent) {
            try {
              const e = await anfrage(server + "fehlerbericht?id=" + encodeURIComponent(b.id), { headers: {} });
              mehr.textContent = e.ok ? JSON.stringify((await e.json()).bericht, null, 2) : "Der Bericht ist nicht mehr da.";
            } catch (err) { mehr.textContent = "Keine Verbindung zum Kartenserver."; }
          }
          mehr.hidden = !mehr.hidden;
        })), mehr);
        return z;
      });
    }
  } catch (e) {
    // Auch bei 401 etwas sagen: Fehlerberichte bekommt nur, wer im Team der Karte ist, sonst bliebe „Lade …“ stehen.
    if (lauf === protokollLauf) liste.replaceChildren(neu("div", "nichts", e.status === 401 || e.status === 403 ? (art === "berichte" ? "Die Fehlerberichte sieht nur der Besitzer der Karte." : "Dazu fehlt dir das Recht.") : "Nicht erreichbar."));
    return;
  }
  if (lauf !== protokollLauf) return;
  liste.replaceChildren(...zeilen);
  if (!zeilen.length) liste.append(neu("div", "nichts", PROTOKOLL[art][1]));
}
for (const b of el("protokollArten").children) b.addEventListener("click", () => protokollZeigen(b.dataset.art));

// Der eine Zugangsschluessel. Der Kartenserver merkt sich nur seinen Abdruck und kann ihn nicht wieder nennen. Fuer die
// Hauptkarte hat ihn der Anmelde-Server (Secret MOD_ZEILE, dieselbe Quelle wie die Mod-Seite) und gibt ihn Mitgliedern.
let frischeZeile = "";   // gerade erzeugt: gilt sicher, der Anmelde-Server kennt ihn noch nicht
async function schluesselLaden() {
  const feld = el("schluesselZeile"), text = el("schluesselText");
  const zeigen = (zeile, hinweis, warnung) => {
    feld.value = zeile;
    el("schluesselKasten").hidden = !zeile;
    text.textContent = hinweis;
    text.classList.toggle("warnung", !!warnung);
    el("schluesselKopieren").textContent = "Kopieren";
  };
  if (frischeZeile) return zeigen(frischeZeile, "Neu erzeugt. Jetzt kopieren und weitergeben: Später lässt er sich hier nicht mehr anzeigen. Damit die Mod-Seite ihn zeigt, muss er beim Anmelde-Server hinterlegt werden (MOD_ZEILE).", true);
  if (installation || karte !== "s26") return zeigen("", "Den Schlüssel dieser Karte kann der Server nur beim Erzeugen nennen.");
  zeigen("", "Lade …");
  if (konto.loggedIn && !konto.me) await konto.refresh();
  if (!konto.me) return zeigen("", "Zum Anzeigen und Kopieren mit Discord anmelden (oben abmelden, dann „Mit Discord anmelden“).");
  let zeile = "";
  try {
    zeile = (await konto.api("/mod-zeile")).zeile || "";
  } catch (e) {
    return zeigen("", e.message || "Der Anmelde-Server ist gerade nicht erreichbar.");
  }
  // Wurde seither ein neuer erzeugt, kann der hinterlegte veraltet sein (das Protokoll sehen nur Besitzer und Admins).
  let erneuert = 0;
  if (darfBesitzer()) {
    try { erneuert = ((await frage({ was: "audit" })).audit || []).find((e) => e.was === "verwaltung.schluessel")?.zeit || 0; } catch (e) {}
  }
  if (erneuert) return zeigen(zeile, `Achtung: Am ${genauZeit(erneuert)} wurde ein neuer Schlüssel erzeugt. Dieser gilt nur, wenn er danach beim Anmelde-Server hinterlegt wurde.`, true);
  zeigen(zeile, "Derselbe wie auf der Mod-Seite.");
}

el("schluesselNeu").addEventListener("click", async () => {
  if (!(await ja("Neuen Zugangsschlüssel erzeugen?", "Der alte geht sofort nicht mehr. Wer ihn benutzt, braucht den neuen.", "Erzeugen"))) return;
  const a = await tue({ was: "schluessel" });
  if (!a || !a.zeile) return;
  frischeZeile = a.zeile;
  schluesselLaden();
});
el("schluesselKopieren").addEventListener("click", async () => {
  const feld = el("schluesselZeile");
  try {
    await navigator.clipboard.writeText(feld.value);
    el("schluesselKopieren").textContent = "Kopiert";
  } catch (e) {
    feld.select();
    el("schluesselKopieren").textContent = "Jetzt Strg+C drücken";
  }
});

// ---------- Karten (Baukasten): alle Karten des Kartenservers anlegen, umbenennen, ansehen ----------
// Nur der Betreiber-Schluessel oder die Discord-Rolle Admin darf das; der Kartenserver prueft das bei jedem Befehl.
const kdialog = el("karteDialog");
let kAktion = null, kartenGeladen = false;

async function reg(befehl) {
  let a;
  try {
    a = await fetch(registry, {
      method: "POST", cache: "no-store",
      headers: { Authorization: "Bearer " + (perDiscord ? (await konto.api("/karten-ticket?karte=s26")).ticket : schluessel), "Content-Type": "application/json" },
      body: JSON.stringify(befehl),
    });
  } catch (e) {
    melde("Keine Verbindung zum Kartenserver.", true);
    return null;
  }
  let d = null;
  try { d = await a.json(); } catch (e) {}
  if (a.status === 401) { melde("Der Kartenserver nimmt diese Anmeldung nicht an.", true); return null; }
  if (!a.ok) { melde((d && d.fehler) || "Fehler " + a.status, true); return null; }
  return d;
}

async function kartenZeigen() {
  const liste = el("kartenListe");
  liste.replaceChildren(neu("div", "nichts", "Lade …"));
  const a = await reg({ was: "liste" });
  if (!a || !Array.isArray(a.karten)) {
    liste.replaceChildren(neu("div", "nichts", a ? "Ungueltige Antwort des Kartenservers." : "Karten nicht erreichbar."));
    return;
  }
  kartenGeladen = true;
  liste.replaceChildren();
  for (const k of a.karten) {
    const zeile = neu("div", "zeile");
    const oben = neu("div", "oben");
    oben.append(neu("span", "name", k.name || k.id), neu("span", "wann", k.id));
    const info = [];
    if (k.welten === null) info.push("nimmt alles an");
    else if (k.welten) info.push(k.welten + (k.welten === 1 ? " Welt" : " Welten"));
    if (k.zuletzt) info.push("zuletzt " + new Date(k.zuletzt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }));
    zeile.append(oben, neu("span", "klein", info.join(" · ") || "Noch nichts gemeldet"));
    const knoepfe = neu("div", "knoepfe");
    const ansehen = neu("button", "", "Ansehen");
    ansehen.addEventListener("click", () => { location.href = kartenLink(k.id); });
    const verwalten = neu("button", "", "Verwalten");
    verwalten.addEventListener("click", () => { location.href = "verwalten.html?karte=" + encodeURIComponent(k.id); });
    const umbenennen = neu("button", "", "Umbenennen");
    umbenennen.addEventListener("click", () => {
      kAktion = { art: "umbenennen", id: k.id };
      el("karteTitel").textContent = "Karte umbenennen";
      el("karteText").textContent = "";
      el("kName").value = k.name || k.id;
      kdialog.showModal();
    });
    knoepfe.append(ansehen, verwalten, umbenennen);
    zeile.append(knoepfe);
    liste.append(zeile);
  }
  if (!a.karten.length) liste.append(neu("div", "nichts", "Noch keine Karten."));
}

// ---------- Zugang: nur die Original-Mod oder auch veränderte (eine Einstellung für den ganzen Server) ----------
const fassungWahl = () => [...el("fassungenTeil").querySelectorAll("input")];
function fassungZeigen(a) {
  el("fassungenTeil").hidden = !a?.pruefbar;
  for (const k of fassungWahl()) k.checked = k.value === a?.erlaubt;
}
async function fassungenLaden() {
  if (!betreiber()) return fassungZeigen(null);
  fassungZeigen(await reg({ was: "fassungen" }));
}
el("fassungenTeil").addEventListener("change", async (e) => {
  const erlaubt = e.target.value;
  if (erlaubt === "original" && !(await ja("Nur noch die Original-Mod zulassen?", "Veränderte und veraltete Mods werden bei der nächsten Verbindung abgewiesen. Wer eine alte Mod hat, muss sie zuerst aktualisieren.", "Umstellen"))) return fassungenLaden();
  fassungZeigen(await reg({ was: "fassungen", erlaubt }));
});

el("karteNeu").addEventListener("click", () => {
  kAktion = { art: "anlegen" };
  el("karteTitel").textContent = "Neue Karte";
  el("karteText").textContent = "Aus dem Namen wird die Kennung in der Adresse: map.html?karte=<id>.";
  el("kName").value = "";
  kdialog.showModal();
});
el("karteForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!kAktion) return;
  const knopf = e.target.querySelector("button.haupt");
  knopf.disabled = true;
  const name = el("kName").value.trim();
  const a = kAktion.art === "anlegen"
    ? await reg({ was: "anlegen", name })
    : await reg({ was: "umbenennen", id: kAktion.id, name });
  knopf.disabled = false;
  if (a) {
    kdialog.close();
    kartenZeigen();
  }
});
