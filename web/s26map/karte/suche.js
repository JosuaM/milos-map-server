// Suche der Kartenseite: ein Feld fuer Spieler (Mitgliederliste, fuer Mitglieder alle auf dieser Karte Bekannten und ab drei
// Zeichen alle Spieler des Servers, ../spielersuche.js) und fuer Basen und Wegpunkte. Die fremde Statistikseite fragt nur der
// Kartenserver; welche das ist, sagt er (spielerquelle). Namen stehen nur als textContent in der Seite, die Personenliste
// bleibt im Arbeitsspeicher.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  R.stil("suche.css");

  const el = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const schmal = () => window.matchMedia("(max-width: 700px)").matches;
  const klein = (s) => String(s).toLowerCase();
  const nurHex = (uuid) => klein(uuid || "").replace(/-/g, "");
  const mitStrichen = (uuid) => {
    const h = nurHex(uuid);
    return /^[0-9a-f]{32}$/.test(h) ? h.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-") : "";
  };

  // Ohne Anmeldung steht die Spielerquelle unter /entdecken.
  let offeneQuelle, quelleGefragt = false;
  const quelle = () => V.zustand.spielerquelle || offeneQuelle || null;
  async function quelleHolen() {
    const von = String(window.S26_GEMEINSCHAFT || "").replace(/^ws/, "http");
    if (quelleGefragt || V.zustand.angemeldet || !von) return false;
    quelleGefragt = true;
    try {
      const r = await fetch(von + "entdecken");
      offeneQuelle = r.ok ? (await r.json()).spielerquelle : null;
    } catch (e) { quelleGefragt = false; }
    return !!offeneQuelle;
  }
  const extern = (adresse, text) => {
    const a = el("a", "su-link", text);
    a.href = adresse;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  const https = (s) => (/^https:\/\//.test(s || "") ? s : "");

  // Spieler aus beiden Listen, je Person einmal.
  function zusammen(mitglieder, personen) {
    const aus = new Map(), nachName = new Map();
    for (const p of personen) {
      const eintrag = { name: p.name, uuid: p.uuid, clan: p.clan, online: p.online, basis: p.basis, basen: [] };
      aus.set(nurHex(p.uuid), eintrag);
      nachName.set(klein(p.name), eintrag);
    }
    for (const m of mitglieder) {
      const da = (m.uuid && aus.get(nurHex(m.uuid))) || nachName.get(klein(m.name));
      if (da) Object.assign(da, { clan: true, basen: m.basen });
      else aus.set(nurHex(m.uuid) || "n:" + klein(m.name), { name: m.name, uuid: m.uuid, clan: true, online: false, basen: m.basen });
    }
    return [...aus.values()];
  }

  let gesucht = "";

  function zeige(halter, app) {
    const feld = el("input", "su-feld"), ergebnis = el("div");
    feld.type = "search";
    feld.placeholder = "Spieler oder Wegpunkt";
    feld.setAttribute("aria-label", "Spieler oder Wegpunkt suchen");
    feld.autocomplete = "off";
    feld.spellcheck = false;
    feld.value = gesucht;
    halter.replaceChildren(feld, ergebnis);
    let spieler = [], weg = false, server = null, serverFuer = "", uhr = 0;

    function fragen() {
      const q = feld.value.trim();
      clearTimeout(uhr);
      uhr = setTimeout(() => window.S26Spielersuche?.suchen(window.S26_GEMEINSCHAFT, q).then((a) => {
        if (weg || !a || feld.value.trim() !== q) return;
        server = a;
        serverFuer = klein(q);
        zeichne();
      }), 300);
    }

    function zeichne() {
      const q = klein(feld.value.trim());
      const aus = [];
      const namen = q
        ? spieler.filter((s) => klein(s.name).includes(q)).sort((a, b) => klein(b.name).startsWith(q) - klein(a.name).startsWith(q) || b.online - a.online || a.name.localeCompare(b.name, "de"))
        : spieler.filter((s) => s.online).sort((a, b) => a.name.localeCompare(b.name, "de"));
      if (namen.length) aus.push(el("h3", "su-titel", q ? "Spieler" : "Gerade online"));
      const vomServer = new Map((q && serverFuer === q ? server.treffer : []).map((t) => [klein(t.name), t]));
      for (const s of namen.slice(0, 12)) {
        aus.push(spielerZeile(s, vomServer.get(klein(s.name))));
        vomServer.delete(klein(s.name));
      }
      if (vomServer.size && !namen.length) aus.push(el("h3", "su-titel", "Spieler"));
      for (const t of vomServer.values()) aus.push(spielerZeile({ name: t.name, uuid: t.uuid, basen: [] }, t));
      if (q) {
        const orte = app.treffer(q);
        if (orte.length) aus.push(el("h3", "su-titel", "Basen und Wegpunkte"));
        for (const t of orte.slice(0, 12)) {
          const b = el("button", "kr-knopf", t.name || "Ohne Namen");
          b.type = "button";
          if (t.k !== app.lage().karte) b.append(el("small", "su-karte", t.karte));
          b.addEventListener("click", () => { if (schmal()) R.schliesse(); app.zeigeTreffer(t); });
          aus.push(b);
        }
        const wo = quelle(), antwort = serverFuer === q ? server : null;
        if (antwort?.weitersuchen) aus.push(extern(antwort.weitersuchen, "Bei NameMC weitersuchen"));
        if (antwort && !antwort.erreichbar && https(wo?.suche)) aus.push(extern(wo.suche, "Spieler bei " + wo.name + " suchen"));
        if (!aus.length) aus.push(el("p", "su-leer", "Nichts gefunden."));
      }
      ergebnis.replaceChildren(...aus);
    }

    function spielerZeile(s, t) {
      const zeile = el("div", "su-spieler");
      const kopf = el("img");
      kopf.alt = "";
      kopf.width = kopf.height = 24;
      kopf.src = "https://minotar.net/helm/" + encodeURIComponent(nurHex(s.uuid) || s.name) + "/24";
      const ziel = s.basen[0];
      const name = el(ziel ? "button" : "span", "su-name", s.name);
      if (ziel) {
        name.type = "button";
        name.title = "Zur Base";
        name.addEventListener("click", () => { if (schmal()) R.schliesse(); app.zeigeTreffer(ziel); });
      }
      zeile.append(kopf, name);
      if (s.online) {
        const punkt = el("span", "su-online");
        punkt.title = "online";
        zeile.append(punkt);
      }
      if (t?.tag) zeile.append(window.S26Spielersuche.kuerzel(t));
      else if (s.clan) zeile.append(el("span", "su-clan", "Clan"));
      const wo = quelle(), uuid = mitStrichen(s.uuid), profil = t?.link || (uuid && https(wo?.profil) ? wo.profil.replace("{uuid}", uuid) : "");
      if (profil) zeile.append(extern(profil, "Profil"));
      return zeile;
    }

    async function laden() {
      const [mitglieder, antwort] = await Promise.all([
        app.mitglieder().catch(() => []),
        V.darf("mitglied") && V.sicht === "mitglieder" ? V.personen().catch(() => null) : null,
        quelleHolen(),
      ]);
      if (weg) return;
      spieler = zusammen(mitglieder, antwort?.ok ? antwort.personen : []);
      zeichne();
    }

    feld.addEventListener("input", () => { gesucht = feld.value; zeichne(); fragen(); });
    zeichne();
    if (gesucht) fragen();
    laden();
    if (!schmal()) feld.focus({ preventScroll: true });
    return { neu: zeichne, weg: () => { weg = true; } };
  }

  // Ohne Anmelde-Server und ohne Wegpunkte bleibt die Seite, wie sie war (die Mitgliederliste hat ihre eigene Suche).
  const sichtbar = () => !!window.S26Account?.enabled || V.objekte("waypoint").length > 0;
  R.bereich({ id: "suche", name: "Suche", versteckt: true, zeige });
  // Eingebettet (karte.example.org) sucht die Leiste unten; ein zweiter Such-Knopf oben waere doppelt.
  if (!document.documentElement.classList.contains("eingebettet")) R.werkzeug({ name: "Suche", platz: 10, sichtbar, tun: () => R.oeffne("suche") });
  let war = false;
  V.beiAenderung((was) => {
    if (was === "zustand" && !V.zustand.angemeldet) gesucht = "";
    if (sichtbar() !== war) { war = !war; R.leisteNeu(); }
  });
})();
