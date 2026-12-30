// Verwaltungsseite der Gemeinschaftskarte. Team, Besitzer und die Discord-Rollen Admin, Mod und Supporter kommen mit der Discord-Anmeldung herein (Web-Ticket, der Kartenserver prueft die
// Rolle). Passwoerter gibt es nicht. Seinen Schluessel bringt der Betreiber nur noch im Notfall mit (hinter # in der Adresse; ein Feld
// dafuer haben nur der eigene PC und eigene Installationen). Jede Funktion prueft der Kartenserver (server-karte/src/verwaltung.js). Lokal verwaltet ?karte=probe die Probekarte.
// Spielernamen sind frei gemeldet: Alles von dort kommt nur ueber textContent auf die Seite, nie als HTML.
(() => {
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

  // ---------- Spieler: wer sendet, wer Mitglied, Helfer oder im Team ist ----------
  const offeneSpieler = new Set();

  function alleSpieler() {
    const alle = new Map();
    const nimm = (uuid, daten) => alle.set(uuid, { uuid, name: "", zuletzt: 0, online: false, gesperrt: false, ...alle.get(uuid), ...daten });
    for (const s of stand.spieler) nimm(s.uuid, s);
    for (const m of stand.mitglieder || []) nimm(m.uuid, { mitglied: m, ...(alle.get(m.uuid)?.name ? {} : { name: m.name }) });
    for (const h of stand.helfer || []) nimm(h.uuid, { helfer: true, ...(alle.get(h.uuid)?.name ? {} : { name: h.name }) });
    for (const t of stand.team || []) nimm(t.uuid, { team: true, ...(alle.get(t.uuid)?.name ? {} : { name: t.name }) });
    return [...alle.values()].sort((a, b) => b.online - a.online || wer(a).localeCompare(wer(b), "de"));
  }

  // UUID zu einem Namen aus der Spielersuche des Servers, "" wenn sie ihn nicht kennt.
  async function uuidVon(name) {
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return "";
    try {
      const a = await fetch(server + "spielersuche?q=" + encodeURIComponent(name));
      const t = a.ok && ((await a.json()).treffer || []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
      return t ? String(t.uuid).replace(/-/g, "") : "";
    } catch (e) { return ""; }
  }
  // Ein Befehl zu einem Spieler. Steht er noch in keiner Liste, gehen Name und (wenn gefunden) UUID mit.
  async function fuer(s, befehl) {
    if (s.uuid) return tue({ ...befehl, uuid: s.uuid });
    const uuid = await uuidVon(s.name);
    return tue({ ...befehl, name: s.name, ...(uuid ? { uuid } : {}) });
  }
  el("bloeckeTeil").addEventListener("change", () => tue({ was: "bloecke_aus", gruppen: [...el("bloeckeTeil").querySelectorAll("input:checked")].map((h) => h.value) }));
  el("spielerSuche").addEventListener("input", () => { if (stand) spielerZeichnen(); });

  function spielerZeichnen() {
    const spieler = el("spielerListe");
    spieler.replaceChildren();
    const alle = alleSpieler(), suche = el("spielerSuche").value.trim(), klein = suche.toLowerCase();
    const liste = alle.filter((s) => wer(s).toLowerCase().includes(klein));
    if (/^[A-Za-z0-9_]{1,16}$/.test(suche) && !alle.some((s) => s.name.toLowerCase() === klein)) liste.unshift({ uuid: "", name: suche, zuletzt: 0, online: false, gesperrt: false });
    if (!liste.length) spieler.append(neu("div", "nichts", suche ? "Niemand gefunden." : "Noch keine Spieler."));
    for (const s of liste) {
      const z = neu("div", "zeile");
      z.title = s.uuid || "Noch in keiner Liste";
      const oben = neu("button", "oben kopf");
      oben.type = "button";
      if (s.online) oben.append(neu("span", "punkt"));
      oben.append(neu("span", "name", wer(s)));
      const istBesitzer = !!(stand.besitzer && s.uuid === stand.besitzer.uuid);
      if (!s.uuid) oben.append(neu("span", "rolle", "nicht in der Liste"));
      if (istBesitzer) oben.append(neu("span", "rolle besitzer", "Besitzer"));
      else if (s.team) oben.append(neu("span", "rolle", "Team"));
      else if (s.helfer) oben.append(neu("span", "rolle", "Helfer"));
      if (s.gesperrt) oben.append(neu("span", "gesperrt", "gesperrt"));
      oben.append(neu("span", "wann", s.online ? "sendet gerade" : wann(s.zuletzt)));
      const mehr = neu("div", "mehr");
      mehr.hidden = !!s.uuid && !offeneSpieler.has(s.uuid);
      oben.setAttribute("aria-expanded", String(!mehr.hidden));
      oben.addEventListener("click", () => {
        mehr.hidden = !mehr.hidden;
        oben.setAttribute("aria-expanded", String(!mehr.hidden));
        offeneSpieler[mehr.hidden ? "delete" : "add"](s.uuid);
      });
      const m = s.mitglied;
      if (m) {
        const info = [m.discord ? "Discord " + (m.discordName || m.discord) : "Ohne Discord", m.basis ? "Basis: " + m.basis : ""];
        mehr.append(neu("span", "klein", info.filter(Boolean).join(" · ")));
      }

      const oft = [
        knopf(m ? "Bearbeiten" : "Als Mitglied", "", () => mitgliedFragen(s)),
        knopf(s.helfer ? "Kein Helfer" : "Helfer", "", () => fuer(s, { was: "helfer", an: !s.helfer })),
      ];
      oft[1].title = "Helfer dürfen im Spiel Aufgaben anlegen.";
      if (darfBesitzer()) {
        const team = knopf(s.team ? "Aus dem Team" : "Ins Team", "", () => fuer(s, { was: s.team ? "team_weg" : "team" }));
        team.title = "Das Team darf die Karte verwalten, nur nicht Team und Schlüssel.";
        oft.push(team);
      }
      if (betreiber() && s.uuid) {
        const b = knopf(istBesitzer ? "Besitzer weg" : "Zum Besitzer", "", async () => {
          const frage = istBesitzer
            ? [`${wer(s)} ist nicht mehr Besitzer?`, "Dann kann im Spiel niemand mehr Team und Schlüssel verwalten, bis ein Neuer gesetzt ist."]
            : [`${wer(s)} zum Besitzer der Karte machen?`, stand.besitzer ? `Löst ${stand.besitzer.name || "den bisherigen Besitzer"} ab.` : "Darf danach im Spiel alles (/map team)."];
          if (!(await ja(frage[0], frage[1], istBesitzer ? "Entfernen" : "Zum Besitzer"))) return;
          tue({ was: "besitzer", uuid: istBesitzer ? "" : s.uuid });
        });
        b.title = "Der Besitzer ernennt das Team und erzeugt neue Mitgliederschlüssel, im Spiel und hier.";
        oft.push(b);
      }
      if (s.gesperrt) oft.push(knopf("Entsperren", "", () => tue({ was: "entsperren", uuid: s.uuid })));

      const gefahr = [];
      if (!s.gesperrt) gefahr.push(knopf("Sperren", "", async () => {
        if (await ja(`${wer(s)} sperren?`, "Kann sofort nichts mehr senden.", "Sperren")) fuer(s, { was: "sperren" });
      }));
      if (s.uuid) gefahr.push(knopf("Zurücknehmen", "", async () => {
        if (await ja(`Alles von ${wer(s)} von der Karte nehmen?`, "Das lässt sich nicht rückgängig machen.", "Zurücknehmen")) tue({ was: "zuruecknehmen", uuid: s.uuid });
      }));
      if (m || s.helfer) gefahr.push(knopf("Austragen", "", async () => {
        if (await ja(`${wer(s)} als Mitglied austragen?`, "Die Verknüpfung mit Discord, die Basis und das Helferrecht gehen weg.", "Austragen")) tue({ was: "mitglied_weg", uuid: s.uuid });
      }));
      mehr.append(reihe("knoepfe", ...oft), reihe("knoepfe gefahr", ...gefahr));
      z.append(oben, mehr);
      spieler.append(z);
    }
  }

  // Mitglied eintragen oder aendern. s: Zeile aus der Liste, leer (neu) oder ein Webleser ({discord, discordName}).
  let mitgliedOffen = null;
  function mitgliedFragen(s = {}) {
    const m = s.mitglied || {};
    mitgliedOffen = { uuid: s.uuid || "", discord: m.discord || "", vorhanden: !!s.mitglied };
    el("mitgliedTitel").textContent = s.uuid ? wer(s) : "Mitglied eintragen";
    el("mName").value = s.uuid ? "" : s.name || "";
    el("mName").hidden = !!s.uuid;
    el("mName").required = !s.uuid;
    el("mDiscord").value = m.discord || s.discord || "";
    el("mDiscordName").value = m.discordName || s.discordName || "";
    el("mBasis").value = m.basis || "";
    el("mFehler").hidden = true;
    el("mitgliedDialog").showModal();
  }
  el("mitgliedNeu").addEventListener("click", () => mitgliedFragen());
  el("mitgliedForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const discord = el("mDiscord").value.trim();
    const befehl = { was: "mitglied" };
    const eingabe = el("mName").value.trim(), alsUuid = eingabe.replace(/-/g, "").toLowerCase();
    if (mitgliedOffen.uuid) befehl.uuid = mitgliedOffen.uuid;
    else if (/^[0-9a-f]{32}$/.test(alsUuid)) befehl.uuid = alsUuid;
    else befehl.name = eingabe;
    // Leere Felder nur mitschicken, wenn sie die Werte dieses Mitglieds zeigen: Sonst loeschten sie, was schon eingetragen ist.
    for (const [feld, id] of [["discordName", "mDiscordName"], ["basis", "mBasis"]]) {
      const wert = el(id).value.trim();
      // Mit einer neuen Discord-ID geht auch ein leerer Name mit, sonst bliebe der alte stehen.
      if (wert || mitgliedOffen.vorhanden || (feld === "discordName" && discord)) befehl[feld] = wert;
    }
    const bisher = befehl.name && (stand.mitglieder || []).find((m) => (m.name || "").toLowerCase() === befehl.name.toLowerCase());
    if (bisher && bisher.discord && discord && bisher.discord !== discord &&
        !(await ja(`${bisher.name} neu verknüpfen?`, `Bisher mit ${bisher.discordName || "Discord " + bisher.discord} verknüpft. Diese Verknüpfung entfällt.`, "Ersetzen"))) return;
    // Die Verknuepfung nur mitschicken, wenn sie sich aendert: Sonst gilt sie als neu von mir gesetzt.
    if (discord !== mitgliedOffen.discord) befehl.discord = discord;
    let text = "";
    if (befehl.name && !befehl.uuid) {
      const uuid = await uuidVon(befehl.name);
      if (uuid) befehl.uuid = uuid;
    }
    try {
      const a = await frage(befehl);
      if (a.spieler) { stand = a; rolle = a.rolle || "betreiber"; zeichnen(); }
      el("mitgliedDialog").close();
      planen();
      if (aktiverReiter === "zugang") webleserLaden();
      return;
    } catch (err) {
      if (err.status === 401) return el("mitgliedDialog").close();
      text = err.status === 403 ? "Die Verknüpfung dieses Spielers darf nur der Besitzer ändern."
        : err.fehler === "Spieler unbekannt" ? "Diesen Namen findet die Karte nicht. Stimmt er? Sonst geht auch die UUID."
        : err.fehler ? "Nicht gespeichert: " + err.fehler : "Keine Verbindung zum Kartenserver.";
    }
    el("mFehler").textContent = text;
    el("mFehler").hidden = false;
  });

  // ---------- Gebiete: oeffentlich, Sperrzonen, Loeschzonen ----------
  let zonen = [];
  async function zonenLaden() {
    const alle = [];
    let nach;
    for (let seite = 0; seite < 10; seite++) {
      let a;
      try {
        a = await frage({ was: "objekt", aktion: "lesen", typ: "zone", ...(nach === undefined ? {} : { filter: { nach } }) });
      } catch (e) {
        return;
      }
      alle.push(...(a.objekte || []));
      if (a.weiter === undefined) break;
      nach = a.weiter;
    }
    // Aus alten Gebieten uebernommene Zonen stehen schon bei den Loeschzonen.
    zonen = alle.filter((z) => !z.geloescht && z.daten && z.daten.alt === undefined);
    gebieteZeichnen();
    neuMalen();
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
      const name = g.name || "Gebiet " + g.id;
      gebiete.append(gebietZeile(name, g.dim === "overworld" ? "" : dimKurz(g.dim), flaechenText(g) + grenzenText(g),
        knopf("Ansehen", "", () => zeige(g.dim, g.x1, g.z1, g.x2, g.z2)),
        knopf("Wieder zeigen", "", async () => {
          if (await ja(`„${name}“ wieder zeigen?`, "Zu sehen ist, was ab jetzt dort gesendet wird.", "Wieder zeigen")) tue({ was: "einblenden", id: g.id }).then(zonenLaden);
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
  el("bereichForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const alle = weltenKopie(), zahl = (id) => Math.round(Number(el(id).value));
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

  // ---------- Protokoll: Rechte, Team-Einsichten, Fehlerberichte ----------
  let protokollArt = "", protokollLauf = 0;
  const WAS = {
    "verwaltung.team": "ins Team geholt", "verwaltung.team_weg": "aus dem Team genommen", "verwaltung.besitzer": "Besitzer gesetzt",
    "verwaltung.sperren": "gesperrt", "verwaltung.entsperren": "entsperrt", "verwaltung.zuruecknehmen": "Beiträge zurückgenommen",
    "verwaltung.ausblenden": "Löschzone angelegt", "verwaltung.einblenden": "Löschzone aufgehoben", "verwaltung.schluessel": "Schlüssel erneuert",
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

  // ---------- Auf der Webkarte: Rechtecke, Zeiger, Kachelalter ----------
  const FARBE = { loesch: "#d96c75", sperre: "#f4c95d", oeffentlich: "#6fb1ff", bild: "#ffffff" };
  let alterAn = false, alterDaten = null;
  const ALTER = [[24, "#5ad18a", "heute"], [7 * 24, "#f0c14b", "diese Woche"], [30 * 24, "#f08a3c", "diesen Monat"], [Infinity, "#ef6b6b", "älter"]];
  for (const [, farbe, text] of ALTER) {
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
      for (const w of stand.welten || []) w.gebiete.forEach((g, j) => { if (serverDim(w, g.dim) === dim) male(g, FARBE.oeffentlich, g.name || "Gebiet " + (j + 1)); });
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
        g.fillStyle = ALTER.find((s) => jetzt - stunde < s[0])[1];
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
  const FRAGEN = { loesch: loeschFragen, sperre: sperrFragen, oeffentlich: bereichFragen, bild: bildSpeichern };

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
    loesch: ["gebiete", "Von hier wird alles gelöscht und nicht mehr gezeigt."],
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
    el("aufziehen").parentElement.classList.toggle("gefahr", art === "loesch");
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

  function loeschFragen(x1 = "", z1 = "", x2 = "", z2 = "") {
    el("gName").value = "";
    grenzenLeeren("g");
    // Loeschzonen kennen keine Welt: Die Dimension traegt sie als Vorsatz.
    const hier = karteApp()?.lage().dimension || "overworld";
    const dims = [...new Set([hier, ...(stand.welten || []).flatMap((w) => ["overworld", "nether", "end"].map((d) => serverDim(w, d))), "overworld", "nether", "end"])];
    el("gDim").replaceChildren(...dims.map((d) => {
      const w = (stand.welten || []).find((x) => x.praefix && d.startsWith(x.praefix + "_"));
      const o = neu("option", "", (w ? w.name + " · " : "") + dimKurz(d));
      o.value = d;
      return o;
    }));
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
    tue({ was: "ausblenden", dim: el("gDim").value, name: el("gName").value, x1: zahl("gX1"), z1: zahl("gZ1"), x2: zahl("gX2"), z2: zahl("gZ2"), ...wahl });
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

  function bereichFragen(x1 = "", z1 = "", x2 = "", z2 = "", alt = null) {
    if (!(stand.welten || []).length) return melde("Zuerst unter Welten eine Welt eintragen.", true);
    bereichAlt = alt;
    const g = alt ? stand.welten[alt[0]].gebiete[alt[1]] : null;
    el("bereichTitel").textContent = g ? "Gebiet bearbeiten" : "Öffentliches Gebiet";
    el("bName").value = g?.name || "";
    el("bYVon").value = g?.hoehe ? g.hoehe.von : "";
    el("bYBis").value = g?.hoehe ? g.hoehe.bis : "";
    el("bDim").value = weltenWahl(el("bWelt"), (w, i) => i);
    el("bWelt").disabled = !!g;
    if (g) { el("bWelt").value = alt[0]; el("bDim").value = g.dim; }
    [el("bX1").value, el("bZ1").value, el("bX2").value, el("bZ2").value] = [x1, z1, x2, z2];
    el("bereichDialog").showModal();
  }

  // Nach der Discord-Anmeldung zurueck auf die Karte, die vorher offen war
  let zurueck = "";
  try { zurueck = sessionStorage.getItem("s26verwaltenKarte") || ""; sessionStorage.removeItem("s26verwaltenKarte"); } catch (e) {}
  if (/^[a-z0-9]{1,24}$/.test(zurueck) && !kParam && konto.loggedIn) return location.replace("verwalten.html?karte=" + zurueck);

  erinnern();
})();
