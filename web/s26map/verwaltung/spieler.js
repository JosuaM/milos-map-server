// Spieler: wer sendet, wer Mitglied, Helfer oder im Team ist. Teil der Verwaltungsseite (verwalten.html): die Dateien in verwaltung/ teilen sich globale Namen.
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
