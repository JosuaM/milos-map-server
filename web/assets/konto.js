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
  const STATS = installation ? "" : "";
  const KARTE = installation || lokal ? wurzel + "s26map/map.html" : "";
  const konto = () => window.S26Account || { enabled: false, me: null };

  const stil = document.createElement("link");
  stil.rel = "stylesheet";
  stil.href = wurzel + "assets/konto.css";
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
  const MENSCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12,4A4,4 0 0,1 16,8A4,4 0 0,1 12,12A4,4 0 0,1 8,8A4,4 0 0,1 12,4M12,14C16.42,14 20,15.79 20,18V20H4V18C4,15.79 7.58,14 12,14Z"/></svg>';
  // Inhalt eines Konto-Knopfes: Minecraft-Kopf, wenn angemeldet, sonst das Mensch-Zeichen.
  function zeichen(el) {
    const me = konto().me, bild = me && kopfbild(me, 64);
    el.hidden = !konto().enabled;   // ohne Anmelde-Server (Baukasten) kein Knopf
    if (bild) el.replaceChildren(bild);
    else el.innerHTML = MENSCH;   // feste Zeichnung von oben
    el.title = me ? "Dein Konto (" + (me.mc || me.name) + ")" : "Anmelden";
    el.setAttribute("aria-label", el.title);
  }

  const datum = (iso) => {
    const d = new Date(iso || "");
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  };
  const zahl = (n) => Math.floor(n || 0).toLocaleString("de-DE");
  const dauer = (s) => { const h = Math.floor((s || 0) / 3600), m = Math.floor(((s || 0) % 3600) / 60); return h ? zahl(h) + " h " + m + " min" : m + " min"; };
  const strecke = (cm) => (cm >= 100000 ? (cm / 100000).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " km" : zahl((cm || 0) / 100) + " m");
  const schoen = (s) => String(s).split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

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
    unten.append(link("Auf der Karte zeigen", KARTE + "?base=" + encodeURIComponent(m.id)), speichern);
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

  // ---------- Statistiken ----------
  // Je Anmeldung einmal geholt, damit das Fenster beim Neuzeichnen nicht jedes Mal fragt.
  let cc = null, mod = null, fuer = "";
  function holen(me) {
    if (fuer !== me.id) { fuer = me.id; cc = mod = null; }
    if (!cc) cc = konto().api("/castcrafter").catch((e) => { cc = null; return { fehler: e.message }; });
    if (!mod) {
      const token = () => (/(?:^|; )s26_login=([^;]*)/.exec(document.cookie) || [])[1] || localStorage.getItem("s26_login") || "";
      mod = !STATS || !me.uuid ? Promise.resolve(null) : fetch(STATS + "/spieler/" + me.uuid.replace(/-/g, ""), { headers: { Authorization: "Konto " + token() } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => { mod = null; return null; });
    }
  }

  function ccAbschnitt(d) {
    const s = abschnitt("Statistik", d.link ? link("von CastCrafter ↗", d.link, "sk-quelle", true) : null);
    if (d.fehler) { s.append(neu("p", "sk-klein", d.fehler)); return s; }
    if (!d.bekannt) { s.append(neu("p", "sk-klein", "CastCrafter kennt dich noch nicht. Sobald du auf dem Server warst, steht hier deine Statistik.")); return s; }
    const w = d.werte;
    s.append(werte([
      ["Spielt seit", datum(d.seit)],
      ["Zuletzt online", d.online ? "gerade jetzt" : datum(d.zuletzt)],
      ["Clan", d.clan ? d.clan.name + " [" + d.clan.tag + "]" : ""],
      ...(w ? [["Spielzeit " + (d.server || "Survival"), dauer(w.spielzeit)], ["Blöcke abgebaut", zahl(w.abgebaut)], ["Kreaturen erlegt", zahl(w.erlegt)],
        ["Zurückgelegt", strecke(w.weg)], ["Tode", zahl(w.tode)], ["Skill-Level", w.level ? zahl(w.level) : ""]] : []),
    ]));
    if (d.abgemeldet) s.append(neu("p", "sk-klein", "Du hast die Statistik bei CastCrafter abbestellt, deshalb werden auch hier keine Zahlen geholt."));
    if (d.top?.abgebaut?.length) s.append(neu("p", "sk-klein", "Am meisten abgebaut: " + d.top.abgebaut.slice(0, 3).map(([id, n]) => schoen(id) + " (" + zahl(n) + ")").join(", ")));
    return s;
  }

  function modAbschnitt(d) {
    const s = abschnitt("Aus der Mod", link("Milo’s Map ↗", wurzel + "mod/", "sk-quelle"));
    if (!d) {
      s.append(neu("p", "sk-klein", "Noch keine Zahlen von dir (Beta). Mit der Mod Milo’s Map und /mapstats kommen Zeitverläufe und aktive Spielzeit dazu."));
      s.append(link("Zur Mod", wurzel + "mod/", "sk-knopf"));
      return s;
    }
    s.append(werte([["Aktive Spielzeit (30 Tage)", dauer(d.w?.aktiv30)], ["Aktiv gezählt", dauer(d.w?.aktiv)], ["Spielzeit aller Server", d.playtime ? dauer(d.playtime.sek) : ""]]));
    s.append(neu("p", "sk-klein", "Die Zahlen der Mod sind noch eine Beta."));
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
    for (const r of me.rollen || []) rollen.append(neu("span", "sk-rolle", r));
    if (!(me.rollen || []).length) rollen.append(neu("span", "sk-rolle leer", me.member ? "Mitglied" : me.discord?.dabei ? "Auf dem Insel-Discord" : "Gast"));
    wer.append(rollen);
    kopf.append(wer);
    inhalt.push(kopf);

    const profil = werte([["Minecraft", me.mc || "noch nicht eingetragen"], ["Auf dem Discord seit", datum(me.discord?.seit)]]);
    inhalt.push(profil);
    if (!me.member) inhalt.push(neu("p", "sk-klein", "Du bist nicht als Mitglied der Insel eingetragen: Du siehst, was alle sehen."));

    if (me.eigene?.length) {
      const s = abschnitt(me.eigene.length === 1 ? "Deine Basis" : "Deine Marker");
      for (const m of me.eigene) s.append(markerZeile(m));
      inhalt.push(s);
    } else if (me.member && !installation) {
      const s = abschnitt("Deine Basis");
      s.append(neu("p", "sk-klein", "Für dich ist noch kein Marker eingetragen. Sag dem Team Bescheid."));
      inhalt.push(s);
    }

    const platzCc = neu("div"), platzMod = neu("div");
    inhalt.push(platzCc, platzMod);
    if (!installation && me.uuid) {
      holen(me);
      platzCc.append(neu("p", "sk-klein", "Statistik wird geladen …"));
      cc.then((d) => { if (diesmal === lauf && d) platzCc.replaceChildren(ccAbschnitt(d)); });
      mod.then((d) => { if (diesmal === lauf) platzMod.replaceChildren(modAbschnitt(d)); });
    }

    // Die Verbindungszeile der Mod: nur eingetragene Mitglieder bekommen sie vom Server.
    if (me.member && !installation) {
      const s = abschnitt("Karten-Mod verbinden");
      const k = knopf("Schlüssel kopieren", "", async () => {
        try {
          zeileMod = zeileMod || (await konto().api("/mod-zeile")).zeile;
          await navigator.clipboard.writeText(zeileMod);
          k.textContent = "Kopiert";
        } catch (e) { k.textContent = e.message; }
      });
      s.append(neu("p", "sk-klein", "Im Spiel /map connect, Schlüssel einfügen. Nicht weitergeben."), k);
      inhalt.push(s);
    }

    const fuss = neu("div", "sk-fuss");
    if (me.stab && !installation) fuss.append(link("Verwaltung", wurzel + "s26map/verwalten.html", "sk-knopf"));
    if (!installation) fuss.append(link("Deine Daten", wurzel + "seiten/daten.html", "sk-link"));
    fuss.append(knopf("Abmelden", "", () => { zeileMod = ""; konto().logout(); }));
    inhalt.push(fuss);
    fenster.replaceChildren(...inhalt);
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
