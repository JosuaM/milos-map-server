// Anmeldung, Verbindung zum Kartenserver und das Tor. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
const lokal = ["localhost", "127.0.0.1"].includes(location.hostname);
const kParam = new URLSearchParams(location.search).get("karte") || "";
const installation = window.S26_INSTALLATION || null;   // eigene Installation (Server-Baukasten): alles unter derselben Adresse
// Die Insel meldet nur mit Discord an. Ein Feld fuer Passwort oder Schluessel gibt es nur am eigenen PC und in eigenen Installationen.
const mitFeld = lokal || !!installation;
const karte = /^[a-z0-9]{1,24}$/.test(kParam) ? kParam : installation ? installation.karte : "s26";   // ?karte=<id> zeigt eine andere Karte des Kartenservers
const wurzel = installation ? location.origin + "/" : lokal ? "http://127.0.0.1:8787/" : location.origin + "/";
const server = wurzel + karte + "/";
const registry = wurzel + "karten/verwalten";
const el = (id) => document.getElementById(id);
const neu = (art, klasse, text) => {
  const e = document.createElement(art);
  if (klasse) e.className = klasse;
  if (text !== undefined) e.textContent = text;
  return e;
};

let schluessel = "";
// Wer ohne Betreiber-Schluessel kommt: Discord-Anmeldung. Die Zusage (Ticket) gilt kurz und wird nachgeholt.
const konto = window.S26Account || { enabled: false, me: null };
let perDiscord = false, ticket = "", ticketZeit = 0, rolle = "betreiber";
const betreiber = () => rolle === "betreiber";
const darfBesitzer = () => rolle === "betreiber" || rolle === "besitzer";
async function zusage(frisch) {
  if (!perDiscord) return schluessel;
  if (frisch || !ticket || Date.now() - ticketZeit > 10 * 60000) {
    ticket = (await konto.api("/karten-ticket?karte=" + karte)).ticket;
    ticketZeit = Date.now();
  }
  return ticket;
}
async function anfrage(url, optionen) {
  const los = async (frisch) => fetch(url, { ...optionen, cache: "no-store", headers: { ...optionen.headers, Authorization: "Bearer " + (await zusage(frisch)) } });
  const a = await los(false);
  return a.status === 401 && perDiscord ? los(true) : a;
}
try { localStorage.removeItem("s26verwalten"); } catch (e) {}   // frueher blieb der Schluessel fuer immer gespeichert
window.addEventListener("hashchange", () => { if (location.hash.length > 1) location.reload(); });

// Beim Oeffnen: Schluessel aus der Adresse, sonst was in dieser Browser-Sitzung gemerkt ist
async function erinnern() {
  if (location.hash.length > 1) {
    schluessel = decodeURIComponent(location.hash.slice(1));
    history.replaceState(null, "", location.pathname + location.search);
    await S26Anmeldung.merke({ betreiber: schluessel });
  } else {
    const s = await S26Anmeldung.lies();
    schluessel = s.betreiber || "";
  }
  if (!schluessel && konto.enabled) {
    await konto.refresh();
    perDiscord = !!konto.me;
  }
  await auf();
}

let stand = null, offen = false, uhr = 0;

async function frage(befehl) {
  const antwort = await anfrage(server + "verwalten", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(befehl) });
  if (antwort.status === 401) {
    if (!perDiscord) S26Anmeldung.merke({ betreiber: "" });
    tor("Der Kartenserver nimmt diese Anmeldung nicht an.");
    throw Object.assign(new Error("401"), { status: 401 });
  }
  if (!antwort.ok) {
    const d = await antwort.json().catch(() => null);
    throw Object.assign(new Error(antwort.status), { status: antwort.status, fehler: d && d.fehler });
  }
  return antwort.json();
}

function melde(text, fehler) {
  const m = el("meldung");
  m.hidden = !text;
  m.textContent = text || "";
  m.classList.toggle("fehler", !!fehler);
}

// Ein Befehl, danach zeigt die Seite, was der Server antwortet. Solange er aufraeumt, wird weitergefragt.
async function tue(befehl) {
  clearTimeout(uhr);
  document.body.style.cursor = "progress";
  try {
    const a = await frage(befehl);
    if (a.spieler) { stand = a; rolle = a.rolle || "betreiber"; zeichnen(); }
    if (installation?.nurAngemeldet) ausweisGeben();
    return a;
  } catch (e) {
    if (e.status === 401) return null;
    if (e.status === 403 && (befehl.was === "stand" || befehl.was === "weiter")) tor("Dafür bist du nicht im Team.");
    else if (e.status === 403) melde("Dazu fehlt dir das Recht.", true);
    else if (e.fehler) melde("Nicht gespeichert: " + e.fehler, true);
    else melde("Keine Verbindung zum Kartenserver.", true);
    return null;
  } finally {
    document.body.style.cursor = "";
    planen();
  }
}

function planen() {
  clearTimeout(uhr);
  if (!offen || document.hidden) return;
  const laeuft = stand && stand.offen && stand.wartet !== "voll";
  uhr = setTimeout(() => tue({ was: laeuft ? "weiter" : "stand" }), laeuft ? 2500 : 20000);
}
document.addEventListener("visibilitychange", () => { if (offen && !document.hidden) tue({ was: "stand" }); });

function tor(fehler) {
  offen = false;
  clearTimeout(uhr);
  el("alles").hidden = true;
  el("tor").hidden = false;
  el("torFehler").hidden = !fehler;
  el("torFehler").textContent = fehler || "";
  // Ohne Feld bleibt der Knopf stehen: Neu anmelden holt die aktuellen Discord-Rollen.
  el("torDiscord").hidden = !konto.enabled || (mitFeld && !!konto.me);
  el("torDiscord").textContent = konto.me ? "Neu mit Discord anmelden" : "Mit Discord anmelden";
  el("torFeld").hidden = !mitFeld;
  el("torForm").querySelector("button:not([type])").hidden = !mitFeld;
}

async function auf() {
  if (!schluessel && !perDiscord) return tor("");
  let a;
  try {
    a = await frage({ was: "stand" });
  } catch (e) {
    // 403/503 ohne Server-Antwort kommen auch vom Ticket (kein Mitglied, nicht eingerichtet)
    if (e.status === 403) tor("Dafür bist du nicht im Team.");
    else if (e.status !== 401) tor(e.status && !/^\d+$/.test(e.message) ? e.message : "Keine Verbindung zum Kartenserver.");
    return;
  }
  stand = a;
  rolle = a.rolle || "betreiber";
  offen = true;
  el("tor").hidden = true;
  el("alles").hidden = false;
  el("abmelden").hidden = perDiscord;   // mit Discord meldet man sich oben rechts beim Kopf ab
  el("probeMarke").hidden = karte === (installation ? installation.karte : "s26");
  el("probeMarke").textContent = karte === "probe" ? "Probekarte" : karte;
  zeichnen();
  planen();
  webkarteLaden();
  // Orte, Mitglieder und Galerie pflegen die Insel-Webseite: eigene Installationen haben sie nicht.
  for (const b of el("bereiche").children) if (b.dataset.bereich !== "karte") el("bereiche").hidden = !!installation;
  if (aktiverReiter) reiterOeffnen(aktiverReiter);
  let gemerkt = "";
  try { gemerkt = sessionStorage.getItem("s26verwaltenBereich") || ""; } catch (e) {}
  if (!installation && [...el("bereiche").children].some((b) => b.dataset.bereich === gemerkt)) bereichOeffnen(gemerkt);
}
