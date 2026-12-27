// Das Konto der Webseite: Knopf oben rechts in der Menueleiste (site.js), auf der Karte auch unten rechts. Ein Fenster mit
// Anmeldung, Profil (Discord und Minecraft), eigenen Markern, CastCrafter-Statistik und den Zahlen aus Milo's Map.
// Braucht s26map/config.js und s26map/account.js. Aufruf: S26Konto.oeffne(knopf).
// Alles Fremde (Namen, Marker) kommt nur ueber textContent auf die Seite, nie als HTML.
(() => {
  "use strict";
  if (window.S26Konto) return;
  const wurzel = new URL("../", document.currentScript.src).href;
  const installation = window.S26_INSTALLATION || null;   // eigene Installation (Server-Baukasten)
  const lokal = ["localhost", "127.0.0.1"].includes(location.hostname);
  const KARTENSERVER = "";
  const KARTE = installation || lokal ? wurzel + "s26map/map.html" : "";
  const konto = () => window.S26Account || { enabled: false, me: null };

  const stil = document.createElement("link");
  stil.rel = "stylesheet";
  stil.href = wurzel + "assets/konto.css?v=7";
  document.head.append(stil);

  const neu = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const knopf = (text, klasse, tun) => {
    const b = neu("button", "sk-knopf" + (klasse ? " " + klasse : ""), text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  };
  const link = (text, adresse, klasse, fremd) => {
    const a = neu("a", klasse || "sk-link", text);
    a.href = adresse;
    if (fremd) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    else a.target = "_top";
    return a;
  };
  // Kopf von vorne, 2D. Erst die UUID (gilt auch nach einem Namenswechsel), sonst der Name.
  const kopfbild = (me, groesse) => {
    const wer = me.uuid || me.mc;
    if (!wer) {
      if (!me.discord?.bild) return null;
      const d = neu("img", "sk-kopfbild rund");
      d.src = me.discord.bild;
      d.alt = "";
      return d;
    }
    const i = neu("img", "sk-kopfbild");
    i.src = "https://minotar.net/helm/" + encodeURIComponent(wer) + "/" + groesse;
    i.alt = "";
    return i;
  };
  const MENSCH = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.4"/><path d="M5.8 19.5c.8-3.6 3-5.4 6.2-5.4s5.4 1.8 6.2 5.4"/></svg>';   // ein Maennchen wie bei den Live-Mitgliedern (dort zwei)
  const VERWALTUNG = wurzel + "s26map/verwalten.html";
  const TEAM = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7.5 3v5.5c0 4.5-3 7.8-7.5 9.5-4.5-1.7-7.5-5-7.5-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg>';
  const BRIEFKASTEN = wurzel + "s26map/briefkasten.html";
  const BRIEF = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="6" width="17" height="12" rx="1.5"/><path d="M4 7.5l8 6 8-6"/></svg>';
  // Hatte dieses Konto je die Mod am Kartenserver? Einmal erfragt und dann gemerkt.
  let modFrage = "";
  function hatteMod(me) {
    if (!me.member || !KARTENSERVER) return false;
    try { if (localStorage.getItem("s26_mod") === String(me.id)) return true; } catch (e) {}
    if (modFrage !== me.id) {
      modFrage = me.id;
      konto().api("/karten-ticket?karte=s26")
        .then((t) => fetch(KARTENSERVER + "/s26/ich", { headers: { Authorization: "Bearer " + t.ticket } }))
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d?.mod) { localStorage.setItem("s26_mod", String(me.id)); alle(); } })
        .catch(() => {});
    }
    return false;
  }
  // Links neben dem Konto: der Briefkasten (wer die Mod je hatte, und das Team) und fuer das Team die Verwaltung,
  // dort ist man schon angemeldet.
  function nebenan(el, me) {
    let halter = el.previousElementSibling?.classList.contains("sk-neben") ? el.previousElementSibling : null;
    if (!halter) {
      halter = neu("span", "sk-neben");
      for (const [klasse, ziel, name, bild] of [["sk-team", VERWALTUNG, "Verwaltung (Team)", TEAM], ["sk-post", BRIEFKASTEN, "Briefkasten", BRIEF]]) {
        const a = neu("a", klasse);
        a.href = ziel;
        a.target = "_top";
        a.title = name;
        a.setAttribute("aria-label", name);
        a.innerHTML = bild;
        halter.append(a);
      }
      el.before(halter);
    }
    halter.children[0].hidden = !me?.stab || !!installation;
    halter.children[1].hidden = !me || !(installation || me.stab || hatteMod(me));
  }
  // Inhalt eines Konto-Knopfes: Minecraft-Kopf, wenn angemeldet, sonst das Mensch-Zeichen.
  function zeichen(el) {
    const me = konto().me, bild = me && kopfbild(me, 64);
    el.hidden = !konto().enabled;   // ohne Anmelde-Server (Baukasten) kein Knopf
    if (bild) el.replaceChildren(bild);
    else el.innerHTML = MENSCH;   // feste Zeichnung von oben
    el.title = me ? "Dein Konto (" + (me.mc || me.name) + ")" : "Anmelden";
    el.setAttribute("aria-label", el.title);
    if (el.classList.contains("top-konto")) nebenan(el, me);
  }

  const datum = (iso) => {
    const d = new Date(iso || "");
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  };

  function abschnitt(titel, quelle) {
    const s = neu("div", "sk-teil"), kopf = neu("div", "sk-teilkopf");
    kopf.append(neu("h3", "", titel));
    if (quelle) kopf.append(quelle);
    s.append(kopf);
    return s;
  }
  function werte(paare) {
    const g = neu("dl", "sk-werte");
    for (const [name, wert] of paare) {
      if (wert === "" || wert === null || wert === undefined) continue;
      const z = neu("div");
      z.append(neu("dt", "", name), neu("dd", "", wert));
      g.append(z);
    }
    return g;
  }

  // ---------- Eigene Marker ----------
  function markerZeile(m) {
    const z = neu("form", "sk-marker");
    const name = neu("input"), x = neu("input"), zz = neu("input"), meldung = neu("p", "sk-klein");
    name.value = m.titel; name.maxLength = 40; name.setAttribute("aria-label", "Name des Markers");
    for (const [feld, wert, text] of [[x, m.x, "X"], [zz, m.z, "Z"]]) {
      feld.type = "number"; feld.step = "1"; feld.required = true; feld.value = Math.round(wert); feld.setAttribute("aria-label", text);
    }
    const lage = neu("div", "sk-lage"), speichern = neu("button", "sk-knopf", "Speichern");
    speichern.type = "submit";
    lage.append(neu("span", "", "X"), x, neu("span", "", "Z"), zz);
    const unten = neu("div", "sk-zeile");
    const zeigen = link("Auf der Karte zeigen", KARTE + "?base=" + encodeURIComponent(m.id));
    // Ist die Karte schon offen, fliegt sie nur hin, statt neu zu laden.
    zeigen.addEventListener("click", (e) => {
      const hin = window.S26Konto.zeigeMarker || window.S26Fern?.basis;
      if (hin?.(m.id)) { e.preventDefault(); schliesse(); }
    });
    unten.append(zeigen, speichern);
    meldung.hidden = true;
    z.append(name, lage, unten, meldung);
    z.addEventListener("submit", async (e) => {
      e.preventDefault();
      speichern.disabled = true;
      const sag = (t) => { meldung.hidden = false; meldung.textContent = t; };
      try {
        await konto().marker(m.id, { name: name.value, x: x.value, z: zz.value });
        sag("Gespeichert.");   // das Fenster wird gleich danach neu gefuellt
      } catch (err) { sag(err.message); }
      speichern.disabled = false;
    });
    return z;
  }

  // ---------- CastCrafter und Mod ----------
  // Je Anmeldung einmal geholt, damit das Fenster beim Neuzeichnen nicht jedes Mal fragt.
  let cc = null, mod = null, fuer = "";
  const MOD_PAUSE = 14 * 86400000;
  function holen(me) {
    if (fuer !== me.id) { fuer = me.id; cc = mod = null; }
    if (!cc) cc = konto().api("/castcrafter").then((d) => { try { localStorage.setItem("s26_cc", JSON.stringify({ u: me.uuid, d })); } catch (e) {} return d; }).catch(() => { cc = null; return null; });
    // Wann war die Mod zuletzt am Kartenserver? Laesst sich das nicht sagen, bleibt der Hinweis weg.
    if (!mod) {
      mod = !KARTENSERVER || !me.member ? Promise.resolve(null) : konto().api("/karten-ticket?karte=s26")
        .then((t) => fetch(KARTENSERVER + "/s26/ich", { headers: { Authorization: "Bearer " + t.ticket } }))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => { mod = null; return null; });
    }
  }
  // Das Clan-Kuerzel hinter dem Namen, in den Farben des CastCrafter-Servers.
  function kuerzel(clan) {
    const s = neu("span", "sk-clan", clan.tag);
    s.title = "Clan " + clan.name;
    if (clan.farbe) s.style.color = clan.farbe;
    if (clan.grund) s.style.background = clan.grund;
    return s;
  }
  function modHinweis() {
    const s = abschnitt("Karten-Mod verbinden");
    const k = knopf("Schlüssel kopieren", "", async () => {
      try {
        zeileMod = zeileMod || (await konto().api("/mod-zeile")).zeile;
        await navigator.clipboard.writeText(zeileMod);
        k.textContent = "Kopiert";
      } catch (e) { k.textContent = e.message; }
    });
    s.append(neu("p", "sk-klein", "Deine Mod war seit über zwei Wochen nicht verbunden. Im Spiel /map connect, Schlüssel einfügen. Nicht weitergeben."), k, link("Mod herunterladen", wurzel + "mod/"));
    return s;
  }

  // ---------- Fenster ----------
  let fenster = null, anker = null, lauf = 0, zeileMod = "";

  function fuellen() {
    if (!fenster) return;
    const me = konto().me, inhalt = [], diesmal = ++lauf;
    if (!me) {
      const s = neu("div", "sk-teil");
      s.append(neu("h3", "", "Dein Konto"), neu("p", "sk-klein", konto().enabled ? "Melde dich mit Discord an: dein Profil, deine Statistik, deine Marker und als Mitglied die ganze Karte." : "Auf dieser Seite ist keine Anmeldung eingerichtet."));
      if (konto().enabled) {
        if (konto().loggedIn) s.append(neu("p", "sk-klein", "Lädt …"));
        else s.append(knopf("Mit Discord anmelden", "sk-discord", () => konto().login()));
      }
      fenster.replaceChildren(s);
      return;
    }
    const kopf = neu("div", "sk-kopf"), wer = neu("div", "sk-wer"), bild = kopfbild(me, 96);
    if (bild) kopf.append(bild);
    wer.append(neu("b", "", me.mc || me.name), neu("span", "sk-klein", "Discord: " + (me.discord?.name || me.name) + (me.discord?.benutzer ? " (@" + me.discord.benutzer + ")" : "")));
    const rollen = neu("div", "sk-rollen");
    const erklaerung = neu("p", "sk-klein sk-erklaerung");   // Handy: antippen statt drueberfahren
    for (const r of me.rollen || []) {
      const chip = neu("span", "sk-rolle", r.name || r);
      if (r.farbe) chip.style.boxShadow = "inset 0 0 0 1px " + r.farbe;
      if (r.text) {
        chip.title = r.text;
        chip.tabIndex = 0;
        chip.addEventListener("click", () => { erklaerung.textContent = erklaerung.textContent.startsWith(r.name + ":") ? "" : r.name + ": " + r.text; });
      }
      rollen.append(chip);
    }
    if (!(me.rollen || []).length) rollen.append(neu("span", "sk-rolle leer", me.member ? "Mitglied" : me.discord?.dabei ? "Auf dem Insel-Discord" : "Gast"));
    wer.append(rollen, erklaerung);
    kopf.append(wer);
    inhalt.push(kopf);

    if (!me.member) inhalt.push(neu("p", "sk-klein", "Du bist nicht als Mitglied der Insel eingetragen: Du siehst, was alle sehen."));

    // Kurz: seit wann dabei, wann zuletzt da. Alles Weitere steht auf der Stats-Seite.
    const platzKurz = neu("div"), mehrStats = neu("div");
    const kurz = (d) => platzKurz.replaceChildren(werte([
      ["Beigetreten", datum(me.discord?.seit) || datum(d?.seit)],
      ["Zuletzt online", d?.online ? "gerade jetzt" : datum(d?.zuletzt)],
      ["Minecraft", me.mc ? "" : "noch nicht eingetragen"],
    ]));
    kurz(null);
    inhalt.push(platzKurz);
    const stats = (d) => {
      const adresse = !installation && me.member && me.uuid ? wurzel + "stats/#/spieler/" + me.uuid.replace(/-/g, "") : d?.link;
      mehrStats.replaceChildren(...(adresse ? [link("Alle Statistiken", adresse, "sk-knopf", !adresse.includes("/stats/"))] : []));
    };
    stats(null);
    inhalt.push(mehrStats);

    if (me.eigene?.length) {
      const s = abschnitt(me.eigene.length === 1 ? "Deine Basis" : "Deine Marker");
      for (const m of me.eigene) s.append(markerZeile(m));
      inhalt.push(s);
    } else if (me.member && !installation) {
      const s = abschnitt("Deine Basis");
      s.append(neu("p", "sk-klein", "Für dich ist noch kein Marker eingetragen. Sag dem Team Bescheid."));
      inhalt.push(s);
    }

    const platzMod = neu("div");
    if (!installation && me.uuid) {
      holen(me);
      const zeigeCc = (d) => {
        wer.firstChild?.querySelector(".sk-clan")?.remove();
        if (d.clan?.tag && wer.firstChild) wer.firstChild.append(kuerzel(d.clan));
        kurz(d);
        stats(d);
      };
      try {   // bis die Antwort da ist: was zuletzt da war
        const alt = JSON.parse(localStorage.getItem("s26_cc") || "null");
        if (alt?.u === me.uuid && alt.d) zeigeCc(alt.d);
      } catch (e) {}
      cc.then((d) => {
        if (diesmal === lauf && d) zeigeCc(d);
      });
      mod.then((d) => { if (diesmal === lauf && d && Date.now() - d.mod > MOD_PAUSE) platzMod.replaceChildren(modHinweis()); });
    }
    inhalt.push(platzMod);

    // Auf karte.example.org: was neben Wegpunkten, Aufgaben und Biomen noch geht (Postfach, Verlauf ...).
    const mehr = window.S26Konto.zusatz?.() || [];
    if (mehr.length) {
      const s = abschnitt("Auf der Karte");
      for (const m of mehr) s.append(knopf(m.name, "", () => { schliesse(); m.tun(); }));
      inhalt.push(s);
    }

    const fuss = neu("div", "sk-fuss");
    if (me.stab && !installation) fuss.append(link("Verwaltung", VERWALTUNG, "sk-knopf"));
    if (!installation) fuss.append(link("Deine Daten", wurzel + "seiten/daten.html", "sk-link"));
    fuss.append(knopf("Abmelden", "", () => { zeileMod = ""; konto().logout(); }));
    inhalt.push(fuss);
    const zu = knopf("×", "sk-zu", schliesse);
    zu.setAttribute("aria-label", "Schließen");
    fenster.replaceChildren(zu, ...inhalt);
  }

  // Unter dem Knopf, oder darueber, wenn er unten sitzt.
  function platz() {
    if (!fenster || !anker?.isConnected) return;
    const r = anker.getBoundingClientRect(), unten = r.top > innerHeight / 2;
    fenster.style.top = unten ? "auto" : Math.round(r.bottom + 10) + "px";
    fenster.style.bottom = unten ? Math.round(innerHeight - r.top + 10) + "px" : "auto";
    fenster.style.right = Math.max(10, Math.round(innerWidth - r.right - 6)) + "px";
    fenster.style.maxHeight = Math.round((unten ? r.top : innerHeight - r.bottom) - 20) + "px";
  }

  function schliesse() {
    if (!fenster) return;
    fenster.remove();
    fenster = null;
    anker?.setAttribute("aria-expanded", "false");
  }
  function oeffne(el) {
    if (fenster && anker === el) return schliesse();
    schliesse();
    anker = el;
    fenster = neu("div", "sk-fenster");
    fenster.setAttribute("role", "dialog");
    fenster.setAttribute("aria-label", "Konto");
    document.body.append(fenster);
    el?.setAttribute("aria-expanded", "true");
    fuellen();
    platz();
    konto().refresh?.();   // frischer Stand (Marker, Rollen)
  }

  document.addEventListener("pointerdown", (e) => { if (fenster && !fenster.contains(e.target) && !anker?.contains(e.target)) schliesse(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") schliesse(); });
  window.addEventListener("resize", platz);

  const knoepfe = new Set();
  function alle() {
    for (const el of knoepfe) zeichen(el);
    // Beim Tippen in einem Marker nicht unter den Fingern neu zeichnen.
    if (fenster && !(fenster.contains(document.activeElement) && document.activeElement.tagName === "INPUT")) { fuellen(); platz(); }
  }
  window.addEventListener("s26konto", alle);

  window.S26Konto = {
    oeffne, schliesse,
    // Ein Knopf, der Kopf oder Mensch zeigt und das Fenster oeffnet.
    knopf(el) {
      knoepfe.add(el);
      zeichen(el);
      el.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); oeffne(el); });
      return el;
    },
  };
  window.dispatchEvent(new Event("s26kontobereit"));
  // Auf Seiten ohne Karte fragt sonst niemand, wer angemeldet ist. Die Karte (map.html) tut es selbst.
  if (!document.getElementById("map")) konto().refresh?.();
})();
