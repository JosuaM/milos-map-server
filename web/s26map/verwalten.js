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

  let stand = null, offen = false, uhr = 0, map = null, dim = "overworld", meta = null, ebene = null, rechtecke = null, zeiger = null;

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
      if (installation?.nurAngemeldet) zusage().then((z) => window.S26Bloecke?.zusehenAusweis(z)).catch(() => {});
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
    // Karte nur fuer Angemeldete: Die Kartenansicht braucht denselben Ausweis.
    if (installation?.nurAngemeldet) window.S26Bloecke?.zusehenAusweis(await zusage());
    el("tor").hidden = true;
    el("alles").hidden = false;
    el("probeMarke").hidden = karte === (installation ? installation.karte : "s26");
    el("probeMarke").textContent = karte === "probe" ? "Probekarte" : karte;
    await karteInfo();
    zeichnen();
    planen();
    webkarteLaden();
    // Orte, Mitglieder und Galerie pflegen die Insel-Webseite: eigene Installationen haben sie nicht.
    for (const b of el("bereiche").children) if (b.dataset.bereich !== "karte") el("bereiche").hidden = !!installation;
    if (aktiverReiter) reiterOeffnen(aktiverReiter);
  }

  // ---------- Bereiche oben: Karte, Orte, Mitglieder, Galerie ----------
  // Der Reiter Karte zeigt die volle Webkarte (map.html) mit ihren Modulen, Orte und Mitglieder die Karten-Verwaltung (admin.html).
  function webkarteLaden() {
    const andere = karte !== (installation ? installation.karte : "s26");
    el("webkarte").src = "map.html?verwaltung" + (andere ? "&karte=" + encodeURIComponent(karte) : "");
    el("zurKarte").href = "map.html" + (andere ? "?karte=" + encodeURIComponent(karte) : "");
  }
  let bereich = "karte";
  function adminAnsicht() {
    try { el("adminSeite").contentWindow.S26Ansicht?.(bereich); } catch (e) {}
  }
  el("adminSeite").addEventListener("load", () => { if (bereich === "orte" || bereich === "mitglieder") adminAnsicht(); });
  function bereichOeffnen(name) {
    bereich = name;
    for (const b of el("bereiche").children) b.classList.toggle("an", b.dataset.bereich === name);
    const admin = name === "orte" || name === "mitglieder";
    el("ansichtKarte").hidden = name !== "karte";
    el("ansichtAdmin").hidden = !admin;
    el("ansichtGalerie").hidden = name !== "galerie";
    // Erst beim ersten Besuch laden, danach bleibt die Seite stehen (ungespeicherte Aenderungen gehen nicht verloren).
    if (admin) {
      if (!el("adminSeite").getAttribute("src")) el("adminSeite").src = "../admin/admin.html?ansicht=" + name;
      else adminAnsicht();
    }
    if (name === "karte" && map && !el("kartenbereich").hidden) map.invalidateSize();
  }
  for (const b of el("bereiche").children) b.addEventListener("click", () => bereichOeffnen(b.dataset.bereich));

  // Die Karte der Verwaltung (Rechtecke, Aufziehen, Alter) liegt ueber der Webkarte, solange sie gebraucht wird.
  function verwaltungsKarte(an) {
    el("kartenbereich").hidden = !an;
    el("webkarte").style.visibility = an ? "hidden" : "";
    if (!an) return zeichnenEnde();
    if (!map) karteBauen();
    else map.invalidateSize();
  }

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
    neues.append(zahlen, ueberschrift("Letzte Änderungen"));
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
    el("kartenTeil").hidden = !betreiber();
    for (const b of el("protokollArten").children) b.hidden = b.dataset.art !== "berichte" && !darfBesitzer();
    rechteckeZeichnen();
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

  function spielerZeichnen() {
    const spieler = el("spielerListe");
    spieler.replaceChildren();
    const liste = alleSpieler();
    if (!liste.length) spieler.append(neu("div", "nichts", "Noch keine Spieler."));
    for (const s of liste) {
      const z = neu("div", "zeile");
      z.title = s.uuid;
      const oben = neu("button", "oben kopf");
      oben.type = "button";
      if (s.online) oben.append(neu("span", "punkt"));
      oben.append(neu("span", "name", wer(s)));
      const istBesitzer = !!(stand.besitzer && s.uuid === stand.besitzer.uuid);
      if (istBesitzer) oben.append(neu("span", "rolle besitzer", "Besitzer"));
      else if (s.team) oben.append(neu("span", "rolle", "Team"));
      else if (s.helfer) oben.append(neu("span", "rolle", "Helfer"));
      if (s.gesperrt) oben.append(neu("span", "gesperrt", "gesperrt"));
      oben.append(neu("span", "wann", s.online ? "sendet gerade" : wann(s.zuletzt)));
      const mehr = neu("div", "mehr");
      mehr.hidden = !offeneSpieler.has(s.uuid);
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
        knopf(s.helfer ? "Kein Helfer" : "Helfer", "", () => tue({ was: "helfer", uuid: s.uuid, an: !s.helfer })),
      ];
      oft[1].title = "Helfer dürfen im Spiel Aufgaben anlegen.";
      if (darfBesitzer()) {
        const team = knopf(s.team ? "Aus dem Team" : "Ins Team", "", () => tue({ was: s.team ? "team_weg" : "team", uuid: s.uuid }));
        team.title = "Das Team darf die Karte verwalten, nur nicht Team und Schlüssel.";
        oft.push(team);
      }
      if (betreiber()) {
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
        if (await ja(`${wer(s)} sperren?`, "Kann sofort nichts mehr senden.", "Sperren")) tue({ was: "sperren", uuid: s.uuid });
      }));
      gefahr.push(knopf("Zurücknehmen", "", async () => {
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
    el("mName").value = "";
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
    if (mitgliedOffen.uuid) befehl.uuid = mitgliedOffen.uuid;
    else befehl.name = el("mName").value.trim();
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
        : err.fehler === "Spieler unbekannt" ? "Diesen Spieler kennt die Karte noch nicht. Stimmt der Minecraft-Name?"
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
    rechteckeZeichnen();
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
          knopf("Höhe", "", () => {
            hoeheOffen = [i, j];
            el("hoeheTitel").textContent = "Höhenbereich von „" + name + "“";
            el("hVon").value = g.hoehe ? g.hoehe.von : "";
            el("hBis").value = g.hoehe ? g.hoehe.bis : "";
            el("hoeheDialog").showModal();
          }),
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
  let hoeheOffen = null;   // was der offene Dialog gerade aendert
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
      z.append(oben, neu("span", "klein", (w.kennung ? "Kennung " + w.kennung : "Jede Welt dieses Servers") + " · " + flaechen),
        reihe("knoepfe gefahr", knopf("Welt entfernen", "", async () => {
          if (!(await ja(`„${w.name}“ entfernen?`, "Aus dieser Welt kommt dann nichts Neues mehr auf die Karte.", "Entfernen"))) return;
          weltenSpeichern(weltenKopie().filter((_, n) => n !== i));
        })));
      kasten.append(z);
    });
  }

  el("weltNeu").addEventListener("click", () => {
    el("weltTitel").textContent = "Neue Welt";
    for (const id of ["wName", "wAdresse", "wKennung"]) el(id).value = "";
    el("weltDialog").showModal();
  });
  // Was /map world kopiert, ist "Server  Kennung": In eines der beiden Felder eingefuegt, verteilt es sich von selbst.
  for (const id of ["wAdresse", "wKennung"]) {
    el(id).addEventListener("paste", (e) => {
      const t = /^\s*(\S+)\s+(-?\d+\|\S+)\s*$/.exec(e.clipboardData.getData("text"));
      if (!t) return;
      e.preventDefault();
      el("wAdresse").value = t[1];
      el("wKennung").value = t[2];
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
  el("bereichForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const alle = weltenKopie(), zahl = (id) => Math.round(Number(el(id).value));
    const hoehe = hoeheAusFeldern("bYVon", "bYBis");
    if (hoehe === false) return melde("Y von und Y bis müssen ganze Zahlen sein, von nicht größer als bis (oder beide leer).", true);
    alle[Number(el("bWelt").value)].gebiete.push({ name: el("bName").value.trim(), dim: el("bDim").value, x1: zahl("bX1"), z1: zahl("bZ1"), x2: zahl("bX2"), z2: zahl("bZ2"), ...(hoehe ? { hoehe } : {}) });
    if (await weltenSpeichern(alle)) el("bereichDialog").close();
  });
  el("hoeheForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const hoehe = hoeheAusFeldern("hVon", "hBis");
    if (hoehe === false) return melde("Y von und Y bis müssen ganze Zahlen sein, von nicht größer als bis (oder beide leer).", true);
    const alle = weltenKopie(), g = alle[hoeheOffen[0]].gebiete[hoeheOffen[1]];
    if (hoehe) g.hoehe = hoehe;
    else delete g.hoehe;
    if (await weltenSpeichern(alle)) el("hoeheDialog").close();
  });
  for (const b of document.querySelectorAll('dialog button[value="zu"]')) b.addEventListener("click", () => b.closest("dialog").close());

  let aktiverReiter = "";   // "" = Seitenfeld zu, nur die Karte
  function reiterOeffnen(name) {
    aktiverReiter = name;
    el("seite").hidden = !name;
    for (const c of el("leiste").children) {
      c.classList.toggle("an", c.dataset.tab === name);
      c.setAttribute("aria-pressed", String(c.dataset.tab === name));
      el("t-" + c.dataset.tab).hidden = c.dataset.tab !== name;
      if (c.dataset.tab === name) el("seitenTitel").textContent = c.textContent;
    }
    if (name !== "zugang") {
      el("schluesselKasten").hidden = true;
      el("schluesselZeile").value = "";
    }
    if (!offen) return;
    verwaltungsKarte(name === "gebiete");
    if (name === "gebiete") zonenLaden();
    if (name === "zugang") webleserLaden();
    if (name === "welten" && betreiber() && !kartenGeladen) kartenZeigen();
    if (name === "protokoll") protokollZeigen(protokollArt);
  }
  for (const b of el("leiste").children) b.addEventListener("click", () => reiterOeffnen(b.dataset.tab === aktiverReiter ? "" : b.dataset.tab));
  el("seiteZu").addEventListener("click", () => reiterOeffnen(""));
  // Direktlink auf einen Reiter: verwalten.html?tab=welten (usw.), alte Namen gelten weiter
  const tabWunsch = new URLSearchParams(location.search).get("tab");
  const tabName = { schluessel: "zugang", karten: "welten" }[tabWunsch] || tabWunsch;
  if (tabName && [...el("leiste").children].some((b) => b.dataset.tab === tabName)) aktiverReiter = tabName;

  // Wer mit Discord liest und noch nicht verknuepft ist
  async function webleserLaden() {
    const liste = el("webleser");
    let a;
    try { a = await frage({ was: "webleser" }); } catch (e) { return; }
    const offene = (a.webleser || []).filter((w) => w.status !== "eingetragen").sort((x, y) => (y.letzt || 0) - (x.letzt || 0));
    liste.replaceChildren();
    for (const w of offene) {
      const abgelehnt = w.status === "abgelehnt", name = w.name || w.discord;
      liste.append(gebietZeile(name, wann(w.letzt), abgelehnt ? "Abgelehnt" : "Liest mit, noch keinem Spieler zugeordnet",
        knopf("Zuordnen", "", () => mitgliedFragen({ discord: w.discord, discordName: w.name })),
        knopf(abgelehnt ? "Doch nicht ablehnen" : "Ablehnen", "", async () => {
          await tue({ was: "webleser_ablehnen", discord: w.discord, an: !abgelehnt });
          webleserLaden();
        })));
    }
    if (!offene.length) liste.append(neu("div", "nichts", "Niemand wartet."));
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

  async function protokollZeigen(art) {
    if (!art) art = darfBesitzer() ? "rechte" : "berichte";
    if (art !== "berichte" && !darfBesitzer()) art = "berichte";
    protokollArt = art;
    const lauf = ++protokollLauf, liste = el("protokollListe");
    for (const b of el("protokollArten").children) b.classList.toggle("an", b.dataset.art === art);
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
      if (lauf === protokollLauf && e.status !== 401) liste.replaceChildren(neu("div", "nichts", e.status === 401 || e.status === 403 ? "Dazu fehlt dir das Recht." : "Nicht erreichbar."));
      return;
    }
    if (lauf !== protokollLauf) return;
    liste.replaceChildren(...zeilen);
    if (!zeilen.length) liste.append(neu("div", "nichts", "Noch nichts."));
  }
  for (const b of el("protokollArten").children) b.addEventListener("click", () => protokollZeigen(b.dataset.art));

  el("schluesselNeu").addEventListener("click", async () => {
    if (!(await ja("Neuen Verbindungsschlüssel erzeugen?", "Die alte Zeile geht sofort nicht mehr. Jeder Spieler braucht dann die neue.", "Erzeugen"))) return;
    const a = await tue({ was: "schluessel" });
    if (!a || !a.zeile) return;
    el("schluesselZeile").value = a.zeile;
    el("schluesselKopieren").textContent = "Kopieren";
    el("schluesselKasten").hidden = false;
  });
  el("schluesselKopieren").addEventListener("click", async () => {
    const feld = el("schluesselZeile");
    try {
      await navigator.clipboard.writeText(feld.value);
      el("schluesselKopieren").textContent = "Kopiert";
    } catch (e) {
      feld.type = "text";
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
      ansehen.addEventListener("click", () => { location.href = k.id === "s26" ? "map.html" : "map.html?karte=" + encodeURIComponent(k.id); });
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

  // ---------- Karte ----------
  const faktor = () => (istNether(dim) ? 8 : 1);
  const zuKarte = (x, z) => [meta.height - (z * faktor() - meta.z0), x * faktor() - meta.x0];
  const zuWelt = (p) => ({ x: Math.floor((meta.x0 + p.lng) / faktor()), z: Math.floor((meta.z0 + meta.height - p.lat) / faktor()) });

  function ausschnitt(d) {
    const namen = Object.keys(window.S26_BLOCKS.dims[d].t || {}).map((n) => n.split("_").map(Number));
    const f = istNether(d) ? 8 : 1, rand = 2048 * f;
    // Die ganze Grundkarte, der Ursprung und alles, wo schon etwas gemeldet oder ausgeblendet ist.
    const orte = [...stand.verlauf.map((v) => [v.dim, v.x, v.z]), ...stand.gebiete.flatMap((g) => [[g.dim, g.x1, g.z1], [g.dim, g.x2, g.z2]])]
      .filter((o) => o[0] === d).map((o) => [o[1] * f, o[2] * f]).concat([[-16384, -16384], [16384, 16384]]);
    const xs = namen.map((n) => n[0] * 256 * f).concat(orte.map((o) => o[0])), zs = namen.map((n) => n[1] * 256 * f).concat(orte.map((o) => o[1]));
    const x0 = Math.min(...xs) - rand, z0 = Math.min(...zs) - rand;
    return { x0, z0, width: Math.max(...xs) + 256 * f + rand - x0, height: Math.max(...zs) + 256 * f + rand - z0 };
  }

  // Ohne Meldungen faengt die Karte mitten auf der Grundkarte an.
  function grundmitte(d) {
    const namen = Object.keys(window.S26_BLOCKS.dims[d].t || {}).map((n) => n.split("_").map(Number));
    if (!namen.length) return { x: 0, z: 0 };
    const mitte = (i) => namen.map((n) => n[i]).sort((a, b) => a - b)[namen.length >> 1] * 256 + 128;
    return { x: mitte(0), z: mitte(1) };
  }

  function dimSetzen(d) {
    dim = d;
    const mitte = meta && map._loaded ? null : true;
    meta = ausschnitt(d);
    if (ebene) ebene.remove();
    ebene = window.S26Bloecke.ebene(meta, d, { maxZoom: 6 });
    const ziel = stand.verlauf.find((v) => v.dim === d) || grundmitte(d);
    map.setView(zuKarte(ziel.x, ziel.z), mitte ? -1 : map.getZoom(), { animate: false });
    if (ebene) ebene.addTo(map);
    for (const b of el("dims").children) b.classList.toggle("an", b.dataset.dim === d);
    rechteckeZeichnen();
    alterZeichnen();
  }

  // ---------- Alter: wann wurde ein Chunk zuletzt gesehen? ----------
  let alterAn = false, alterEbene = null;
  const ALTER = [[24, "#5ad18a", "heute"], [7 * 24, "#f0c14b", "diese Woche"], [30 * 24, "#f08a3c", "diesen Monat"], [Infinity, "#ef6b6b", "älter"]];

  async function alterZeichnen() {
    if (alterEbene) alterEbene.remove();
    alterEbene = null;
    el("legende").hidden = !alterAn;
    if (!alterAn || !map) return;
    const fuer = dim, a = await frage({ was: "alter", dim: fuer }).catch(() => null);
    if (!a || !alterAn || fuer !== dim) return;
    if (alterEbene) alterEbene.remove();
    alterEbene = L.layerGroup().addTo(map);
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
      L.imageOverlay(flaeche.toDataURL(), [zuKarte(x, z + 512), zuKarte(x + 512, z)], { opacity: 0.6, className: "alter", interactive: false }).addTo(alterEbene);
    }
  }

  function alterBauen() {
    const knopf = neu("button", "", "Alter");
    knopf.id = "alterKnopf";
    knopf.addEventListener("click", () => {
      alterAn = !alterAn;
      knopf.classList.toggle("an", alterAn);
      alterZeichnen();
    });
    el("dims").append(knopf);
    for (const [, farbe, text] of ALTER) {
      const eintrag = neu("span", "", text), feld = neu("i");
      feld.style.background = farbe;
      eintrag.prepend(feld);
      el("legende").append(eintrag);
    }
  }

  // ---------- Karten ohne eigene Grundkarte (Event-Karten) ----------
  // s26 und die lokale Probekarte haben eine Basis (hd/daten). Alle anderen zeigen nur die
  // Gemeinschaftsdaten des Kartenservers: S26_BLOCKS bekommt leere Verzeichnisse je Server-Dimension,
  // Texturen und Atlas bleiben die gemeinsamen. cardDims: Server-Dimension -> Anzeigename.
  const selbstBasis = !installation && (karte === "s26" || karte === "probe");
  let cardDims = null, cardInfoGeholt = false;
  async function karteInfo() {
    if (selbstBasis || cardInfoGeholt) return;
    cardInfoGeholt = true;
    let info = null;
    try {
      const a = await fetch(server + "info", { cache: "no-store", headers: installation?.nurAngemeldet ? { Authorization: "Bearer " + (await zusage()) } : {} });
      if (a.ok) info = await a.json();
    } catch (e) {}
    if (!info || !window.S26_BLOCKS) return;
    const serverDim = (g) => (g.praefix ? g.praefix + "_" : "") + g.dim;
    const dims = {}, namen = new Map();
    for (const g of info.gebiete || []) {
      const d = serverDim(g);
      dims[d] = dims[d] || { t: {}, u: {} };
      if (!namen.has(d)) namen.set(d, (g.welt ? g.welt + " (" : "") + dimName(g.dim) + (g.welt ? ")" : ""));
    }
    for (const d of ["overworld", "nether", "end"]) { dims[d] = dims[d] || { t: {}, u: {} }; namen.set(d, namen.get(d) || dimName(d)); }
    cardDims = namen;
    window.S26_BLOCKS = Object.assign({}, window.S26_BLOCKS, { dims, versionen: [], v: 0, date: "", gemeinsam: true });
  }

  function karteBauen() {
    if (map || !window.L || !window.S26_BLOCKS || !window.S26Bloecke) return;
    window.S26_BLOCKS_BASIS = "/kacheln/hd/daten";
    // Die Karte zeigt, was auch alle Zusehenden bekommen: dieselbe offene Leitung zum Kartenserver.
    window.S26_GEMEINSCHAFT = server.replace(/^http/, "ws");
    map = L.map("karte", { crs: L.CRS.Simple, minZoom: -5, maxZoom: 6, zoomSnap: 0.25, attributionControl: false });
    rechtecke = L.layerGroup().addTo(map);
    const dims = Object.keys(window.S26_BLOCKS.dims);
    if (dims.length > 1) {
      for (const d of dims) {
        const b = neu("button", "", (cardDims && cardDims.get(d)) || dimName(d));
        b.dataset.dim = d;
        b.addEventListener("click", () => dimSetzen(d));
        el("dims").append(b);
      }
    }
    alterBauen();
    el("alterKnopf").hidden = !betreiber();
    dimSetzen(dims.includes("overworld") ? "overworld" : dims[0]);
  }

  const FARBE = { loesch: "#ef6b6b", sperre: "#f0c14b", oeffentlich: "#5ad18a" };
  function rechteckeZeichnen() {
    if (!map || !stand) return;
    rechtecke.clearLayers();
    const male = (g, farbe, fuellung) => L.rectangle([zuKarte(g.x1, g.z2 + 1), zuKarte(g.x2 + 1, g.z1)], { color: farbe, weight: 2, fillOpacity: fuellung, interactive: false }).addTo(rechtecke);
    for (const w of stand.welten || []) for (const g of w.gebiete) if (serverDim(w, g.dim) === dim) male(g, FARBE.oeffentlich, 0);
    for (const z of zonen) if (z.daten.aktiv && zoneDim(z) === dim) male(z.daten, FARBE.sperre, 0.2);
    for (const g of stand.gebiete) if (g.dim === dim) male(g, FARBE.loesch, 0.25);
  }

  function zeige(d, x1, z1, x2, z2) {
    verwaltungsKarte(true);
    if (!map) return;
    if (d !== dim && window.S26_BLOCKS.dims[d]) dimSetzen(d);
    if (zeiger) zeiger.remove();
    zeiger = null;
    if (x1 === x2 && z1 === z2) {
      zeiger = L.circleMarker(zuKarte(x1 + 0.5, z1 + 0.5), { radius: 16, color: "#f0c14b", weight: 2, fill: false, interactive: false }).addTo(map);
      map.setView(zuKarte(x1, z1), 1, { animate: false });
    } else {
      map.fitBounds([zuKarte(x1, z2 + 1), zuKarte(x2 + 1, z1)], { padding: [60, 60], maxZoom: 3, animate: false });
    }
  }

  // ---------- Rechteck auf der Karte aufziehen oder eintippen ----------
  let zeichnet = null;
  const FRAGEN = { loesch: loeschFragen, sperre: sperrFragen, oeffentlich: bereichFragen };

  function zeichnenEnde() {
    if (!zeichnet) return;
    zeichnet.abbruch.abort();
    if (zeichnet.form) zeichnet.form.remove();
    zeichnet = null;
    map.dragging.enable();
    el("karte").classList.remove("zeichnet");
    el("karte").style.touchAction = "";
    el("hinweis").hidden = true;
  }

  function zeichnenStarten(art) {
    if (!map) return FRAGEN[art]();
    zeichnenEnde();
    zeichnet = { abbruch: new AbortController(), von: null, form: null };
    const fleck = el("karte"), opt = { signal: zeichnet.abbruch.signal, capture: true };
    map.dragging.disable();
    fleck.classList.add("zeichnet");
    fleck.style.touchAction = "none";
    el("hinweis").hidden = false;
    const punkt = (e) => map.mouseEventToLatLng(e);
    fleck.addEventListener("pointerdown", (e) => {
      if (e.button || e.target.closest(".leaflet-control")) return;
      fleck.setPointerCapture(e.pointerId);
      zeichnet.von = punkt(e);
      zeichnet.form = L.rectangle([zeichnet.von, zeichnet.von], { color: FARBE[art], weight: 2, fillOpacity: 0.25, interactive: false }).addTo(map);
    }, opt);
    fleck.addEventListener("pointermove", (e) => {
      if (zeichnet.von) zeichnet.form.setBounds(L.latLngBounds(zeichnet.von, punkt(e)));
    }, opt);
    fleck.addEventListener("pointerup", (e) => {
      if (!zeichnet.von) return;
      const a = zuWelt(zeichnet.von), b = zuWelt(punkt(e));
      zeichnenEnde();
      FRAGEN[art](Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z));
    }, opt);
  }
  el("zeichnenAus").addEventListener("click", zeichnenEnde);
  for (const b of document.querySelectorAll("button[data-neu]")) {
    b.addEventListener("click", () => {
      if (b.dataset.wie === "karte") zeichnenStarten(b.dataset.neu);
      else { if (map) zeichnenEnde(); FRAGEN[b.dataset.neu](); }
    });
  }

  // Welt-Auswahl im Dialog, vorgewaehlt die Welt der gezeigten Dimension
  function weltenWahl(feld, wert) {
    const welten = stand.welten || [], hier = ausServerDim(dim);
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
    tue({ was: "ausblenden", dim, name: el("gName").value, x1: zahl("gX1"), z1: zahl("gZ1"), x2: zahl("gX2"), z2: zahl("gZ2"), ...wahl });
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

  function bereichFragen(x1 = "", z1 = "", x2 = "", z2 = "") {
    if (!(stand.welten || []).length) return melde("Zuerst im Reiter Welten eine Welt eintragen.", true);
    for (const id of ["bName", "bYVon", "bYBis"]) el(id).value = "";
    el("bDim").value = weltenWahl(el("bWelt"), (w, i) => i);
    [el("bX1").value, el("bZ1").value, el("bX2").value, el("bZ2").value] = [x1, z1, x2, z2];
    el("bereichDialog").showModal();
  }

  // Nach der Discord-Anmeldung zurueck auf die Karte, die vorher offen war
  let zurueck = "";
  try { zurueck = sessionStorage.getItem("s26verwaltenKarte") || ""; sessionStorage.removeItem("s26verwaltenKarte"); } catch (e) {}
  if (/^[a-z0-9]{1,24}$/.test(zurueck) && !kParam && konto.loggedIn) return location.replace("verwalten.html?karte=" + zurueck);

  erinnern();
})();
