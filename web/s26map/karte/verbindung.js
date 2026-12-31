// Anmeldung und Mitglieder-Kanal der Kartenseite (server-karte/OBJEKTE.md). Ohne Anmelde-Server (config.js) oder ohne Anmeldung
// tut diese Datei nichts Geschuetztes: Alles, was nur Angemeldete sehen, kommt ueber den Kanal "mitglieder", steht nur im
// Arbeitsspeicher und wird beim Abmelden, Rechtewechsel und Verbindungsende sofort verworfen. Rechte entscheidet nur der Server.
//
// Fuer die Ebenen (karte/*.js): siehe den Abschnitt "Was die anderen Dateien benutzen" ganz unten.
(function () {
  const SCHREIBER = ["mitglied", "team", "besitzer"];
  const RANG = { besucher: 0, webleser: 1, mitglied: 2, helfer: 3, team: 4, besitzer: 5 };
  const ANFRAGE_MS = 15000;      // so lange warten wir auf eine Antwort
  const WEG_MS = 60000;          // verdeckte Seite: nach einer Minute auflegen
  const VOR_ABLAUF_MS = 60000;   // so frueh vor Ablauf der Zusage kommt eine neue

  const konto = () => window.S26Account || { enabled: false, me: null };
  const basis = () => window.S26_GEMEINSCHAFT || "";
  const karteId = () => (/\/([a-z0-9-]+)\/$/.exec(basis()) || [])[1] || "";
  // Passwort-Anmeldungen (Dorfplan) sind keine pruefbare Person: Dafuer gibt es kein Ticket.
  const person = () => {
    const me = konto().enabled && konto().me;
    return me && /^\d{5,20}$/.test(String(me.id)) ? String(me.id) : "";
  };

  const leer = () => ({ angemeldet: false, rolle: "besucher", helfer: false, uuid: "", welten: null, spielerquelle: null, postfach: { ungelesen: 0 }, bis: null });
  let zustand = leer();
  let leitung = null, wer = "", gesperrt = "", hinweis = "";
  let ausweis = "";   // das Ticket der laufenden Leitung, fuer Bilder an geschuetzten Aufgaben
  let pause = 1000, uhr = 0, erneuernUhr = 0, wegUhr = 0, versuch = 0;
  let nummer = 0;
  const offen = new Map();                   // id -> { art, fertig, nein, uhr }
  let verwaltenReihe = Promise.resolve(), verwaltenOffen = null;

  const mitglieder = new Map();              // Objekt-ID -> Objekt (nur angemeldet)
  const oeffentlich = new Map();             // Objekt-ID -> Objekt (ohne Anmeldung, ueber "zusehen?objekte=1")
  let oeffentlichNeu = true;

  // Die ganze Karte bekommt nur, wer als Mitglied eingetragen ist: Das sagt der Server (angemeldet.voll) und gibt
  // allen anderen gar nichts Geschuetztes. Einen Umschalter gibt es nicht.
  const sicht = () => (zustand.angemeldet && zustand.voll ? "mitglieder" : "oeffentlich");
  try { localStorage.removeItem("s26_sicht"); } catch (e) {}

  // ---------- Bescheid sagen ----------
  const hoerer = new Set();
  const gesammelt = new Set();
  function melden(was) {
    if (!gesammelt.size) queueMicrotask(() => {
      const liste = [...gesammelt];
      gesammelt.clear();
      for (const w of liste) for (const fn of hoerer) try { fn(w); } catch (e) { console.warn(e); }
    });
    gesammelt.add(was);
  }

  // ---------- Spielerorte ----------
  // Orte liefert nur der Kanal "mitglieder", und nur an Mitglieder. Wer sie zeigen will, hoert auf "s26orte"
  // ([[Name, Dimension, x, z], ...]; alter[i]: vor wie vielen Millisekunden Eintrag i gemeldet wurde).
  let orte = null;
  function orteZeigen(liste, alter) {
    window.dispatchEvent(new CustomEvent("s26orte", { detail: Object.assign([...liste], { alter }) }));
  }
  function orteNeu() {
    if (zustand.angemeldet && orte) orteZeigen(orte.orte, orte.alter);
    else orteZeigen([]);
  }

  // ---------- Objekte ----------
  function uebernehmen(ablage, o) {
    if (!o || !o.id) return;
    const alt = ablage.get(o.id);
    if (alt && alt.rev > o.rev) return;
    ablage.set(o.id, o);
  }
  function ereignis(ablage, n) {
    const typ = (n.objekt || ablage.get(n.objektId) || {}).typ;
    if (n.geloescht) ablage.delete(n.objektId);
    else if (n.objekt) uebernehmen(ablage, n.objekt);
    else if (n.anhang) {
      const o = ablage.get(n.objektId);
      if (!o) return;
      ablage.set(o.id, { ...o, rev: n.rev, daten: { ...o.daten, punkte: (o.daten.punkte || []).concat(n.anhang.punkte || []) } });
    }
    // Die Uhrzeit im Spiel kommt jede Minute und wird von der Uhr laufend gelesen (zeit.js): dafuer nicht alle Ebenen neu
    // zeichnen, sonst schloesse sich jedes offene Fensterchen auf der Karte.
    if (typ !== "time") melden("objekte");
  }
  // Von blockkacheln.js: die oeffentlichen Objekte der Leitung "zusehen?objekte=1".
  window.addEventListener("s26objekte", (e) => {
    const m = e.detail;
    if (m.neu) { oeffentlichNeu = true; return; }
    if (m.objektStand) {
      if (oeffentlichNeu) { oeffentlich.clear(); oeffentlichNeu = false; }
      for (const o of m.objektStand.objekte || []) uebernehmen(oeffentlich, o);
      melden("objekte");
    } else if (m.objektNeu) ereignis(oeffentlich, m.objektNeu);
  });

  // Die geschuetzte Kartenschicht zeichnet blockkacheln.js; von hier bekommt sie Ausweis, Bestand und Teile.
  const schicht = () => window.S26Bloecke?.geschuetzt;

  // ---------- Kanal ----------
  function abgemeldet(grund) {
    for (const [, a] of offen) { clearTimeout(a.uhr); a.nein(new Error(grund || "Nicht verbunden.")); }
    offen.clear();
    if (verwaltenOffen) { verwaltenOffen.nein(new Error(grund || "Nicht verbunden.")); verwaltenOffen = null; }
    const war = zustand.angemeldet;
    zustand = leer();
    ausweis = "";
    schicht()?.weg();
    mitglieder.clear();
    orte = null;
    if (war) { orteNeu(); melden("objekte"); melden("zustand"); }
  }

  function zu(grund) {
    clearTimeout(uhr);
    clearTimeout(erneuernUhr);
    versuch++;   // ein laufender Verbindungsaufbau zaehlt nicht mehr
    const ws = leitung;
    leitung = null;
    abgemeldet(grund);
    if (ws) try { ws.close(); } catch (e) {}
  }

  async function ticket() {
    return (await konto().api("/karten-ticket?karte=" + encodeURIComponent(karteId()))).ticket;
  }

  // Kein Ticket fuer diese Person (nicht eingerichtet, nicht Mitglied): nicht weiter fragen, bis sich die Anmeldung aendert.
  function ticketFehler(e) {
    if (e.status === 401) { konto().logout(); return false; }
    if (e.status === 403 || e.status === 404 || e.status === 503) {
      gesperrt = wer;
      hinweis = e.status === 403 ? e.message : "";
      melden("zustand");
      return false;
    }
    return true;   // Netz weg: spaeter noch einmal
  }

  function spaeter() {
    clearTimeout(uhr);
    uhr = setTimeout(pruefen, pause + Math.random() * 1000);
    pause = Math.min(120000, pause * 2);
  }

  async function auf() {
    const nr = ++versuch;
    let t;
    try { t = await ticket(); }
    catch (e) { if (nr === versuch && ticketFehler(e)) spaeter(); return; }
    if (nr !== versuch || leitung) return;
    const ws = (leitung = new WebSocket(basis() + "mitglieder"));
    const seit = Date.now();
    let puls = 0, antwortUhr = 0;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      if (leitung !== ws) return;
      ausweis = t;
      schicht()?.ausweis(t);
      schicht()?.zeigen(true);
      ws.send(JSON.stringify({ anmelden: { ticket: t, objektformat: 1, schichten: !!schicht(), objekte: true } }));
      // Kommt auf "ping" nichts zurueck (Netz gewechselt, Rechner geschlafen), ist die Leitung tot.
      const ping = (frist) => {
        if (ws.readyState !== 1) return;
        ws.send("ping");
        clearTimeout(antwortUhr);
        antwortUhr = setTimeout(() => { if (leitung === ws) { ws.onclose(); ws.close(); } }, frist);
      };
      ws.probe = () => ping(6000);
      puls = setInterval(() => ping(20000), 50000);
    };
    ws.onmessage = ({ data }) => {
      clearTimeout(antwortUhr);
      if (leitung !== ws || data === "pong") return;
      if (typeof data === "string") empfang(data);
      else if (new Uint8Array(data, 0, 1)[0] === 2) schicht()?.teil(new DataView(data).getUint32(1, true), data.slice(5));   // 1 ist oeffentlich
    };
    ws.onclose = () => {
      clearInterval(puls);
      clearTimeout(antwortUhr);
      if (leitung !== ws) return;
      leitung = null;
      clearTimeout(erneuernUhr);
      abgemeldet("Verbindung getrennt.");
      // Nur was eine Weile hielt, beginnt wieder kurz: Legt der Server gleich wieder auf (auch mit 1012), wird es sonst eine Schleife.
      if (Date.now() - seit > 30000) pause = 1000;
      spaeter();
    };
  }

  function erneuern(bis) {
    clearTimeout(erneuernUhr);
    const ws = leitung;
    erneuernUhr = setTimeout(async () => {
      if (leitung !== ws) return;
      try {
        const t = await ticket();
        if (leitung === ws && ws.readyState === 1) {
          ausweis = t;
          schicht()?.ausweis(t);
          ws.send(JSON.stringify({ anmelden: { ticket: t, objektformat: 1, schichten: false } }));   // der Bestand ist schon da
        }
      } catch (e) {
        if (leitung !== ws) return;
        if (ticketFehler(e)) erneuernSpaeter(ws, bis);
        else zu("Anmeldung abgelaufen.");
      }
    }, Math.max(30000, bis - Date.now() - VOR_ABLAUF_MS));
  }
  // Netz kurz weg: bis zum Ablauf noch einmal versuchen, danach schliesst der Server ohnehin.
  function erneuernSpaeter(ws, bis) {
    if (leitung === ws && bis - Date.now() > 10000) erneuernUhr = setTimeout(() => erneuern(bis), 10000);
  }

  function empfang(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (m.angemeldet) {
      const a = m.angemeldet;
      const vorher = JSON.stringify({ ...zustand, bis: null });
      zustand = {
        angemeldet: true, voll: !!a.voll, rolle: a.rolle || "webleser", helfer: !!a.helfer, uuid: a.uuid || "", welten: a.welten || null,
        spielerquelle: a.spielerquelle || null, postfach: a.postfach || { ungelesen: 0 }, bis: a.bis,
      };
      erneuern(Date.parse(a.bis));
      // Orte bekommen nur Mitglieder: Wer keines (mehr) ist, behaelt auch keine alten Punkte.
      if (!a.voll && orte) { orte = null; orteNeu(); }
      // Die blosse Verlaengerung (alle paar Minuten) ist keine Aenderung: ein offenes Feld bliebe sonst nicht stehen.
      if (JSON.stringify({ ...zustand, bis: null }) !== vorher) melden("zustand");
    } else if (m.objektStand) {
      for (const o of m.objektStand.objekte || []) uebernehmen(mitglieder, o);
      for (const g of m.objektStand.geloescht || []) mitglieder.delete(g.objektId);
      melden("objekte");
    } else if (m.objektNeu) ereignis(mitglieder, m.objektNeu);
    else if (m.orte) {
      orte = { orte: m.orte, alter: m.alter };
      orteNeu();
    } else if (m.objektAntwort) antwort("objekt", m.objektAntwort);
    else if (m.personenAntwort) antwort("personen", m.personenAntwort);
    else if (m.verwaltet && verwaltenOffen) { verwaltenOffen.fertig(m.verwaltet); verwaltenOffen = null; }
    else if (m.kartenbestand) {
      const g = m.kartenbestand.schichten?.geschuetzt;
      if (g) schicht()?.stand(g);
    } else if (m.kartenstand?.schicht === "geschuetzt") schicht()?.stand(m.kartenstand);
    else if (m.saeulen) schicht()?.saeulen(m.saeulen);
  }

  function antwort(art, a) {
    const o = offen.get(a.id);
    if (!o || o.art !== art) return;
    offen.delete(a.id);
    clearTimeout(o.uhr);
    o.fertig(a);
  }

  function frage(art, inhalt) {
    return new Promise((fertig, nein) => {
      if (!zustand.angemeldet || !leitung || leitung.readyState !== 1) return nein(new Error("Nicht verbunden."));
      const id = ++nummer;
      offen.set(id, { art, fertig, nein, uhr: setTimeout(() => { offen.delete(id); nein(new Error("Der Kartenserver antwortet nicht.")); }, ANFRAGE_MS) });
      leitung.send(JSON.stringify({ [art]: { ...inhalt, id } }));
    });
  }

  // "verwalten" hat keine Nummer: immer nur eines gleichzeitig.
  function verwalten(befehl) {
    const lauf = () => new Promise((fertig, nein) => {
      if (!zustand.angemeldet || !leitung || leitung.readyState !== 1) return nein(new Error("Nicht verbunden."));
      const u = setTimeout(() => { verwaltenOffen = null; nein(new Error("Der Kartenserver antwortet nicht.")); }, ANFRAGE_MS);
      verwaltenOffen = { fertig: (a) => { clearTimeout(u); fertig(a); }, nein: (e) => { clearTimeout(u); nein(e); } };
      leitung.send(JSON.stringify({ verwalten: befehl }));
    });
    const p = verwaltenReihe.then(lauf, lauf);
    verwaltenReihe = p.catch(() => {});
    return p;
  }

  // ---------- Wann wird verbunden? ----------
  function pruefen() {
    clearTimeout(uhr);
    const jetzt = person();
    if (jetzt !== wer) {   // andere Person oder abgemeldet: alles weg
      zu("Abgemeldet.");
      wer = jetzt;
      gesperrt = ""; hinweis = ""; pause = 1000;
      melden("zustand");
    }
    const kann = !!wer && wer !== gesperrt && !!basis() && !!karteId() && !!window.WebSocket;
    if (!kann) { if (leitung) zu(); return; }
    if (document.hidden) return;
    if (!leitung) auf();
    else if (leitung.probe) leitung.probe();   // nach Standby oder Netzwechsel gleich fragen, ob sie noch lebt
  }
  window.addEventListener("online", () => { if (leitung) pruefen(); });
  document.addEventListener("visibilitychange", () => {
    clearTimeout(wegUhr);
    if (document.hidden) wegUhr = setTimeout(() => { if (document.hidden) zu(); }, WEG_MS);
    else pruefen();
  });

  // ---------- Was die anderen Dateien benutzen ----------
  window.S26Verbindung = {
    get zustand() { return zustand; },
    get ausweis() { return ausweis; },   // fuer Lesewege mit Anmeldung (Biome)
    get hinweis() { return hinweis; },   // warum es trotz Anmeldung keinen Zugang gibt (Text des Servers) oder ""
    // stufe: "webleser" | "mitglied" | "helfer" | "team" | "besitzer" (nur fuer die Anzeige, der Server prueft selbst)
    darf(stufe) {
      if (stufe === "helfer") return zustand.helfer || RANG[zustand.rolle] >= RANG.team;
      return RANG[zustand.rolle] >= (RANG[stufe] ?? 99);
    },
    get kannSchreiben() { return zustand.angemeldet && SCHREIBER.includes(zustand.rolle); },

    // "mitglieder" (ganze Karte) oder "oeffentlich"
    get sicht() { return sicht(); },

    // Ohne Anmeldung gibt es oeffentliche Objekte nur, wenn eine Ebene sie verlangt (beim Laden der Datei aufrufen).
    oeffentlicheObjekte() {
      if (window.S26_OBJEKTE) return;
      window.S26_OBJEKTE = true;
      window.S26Bloecke?.neuVerbinden?.();
    },
    // Alle gerade sichtbaren Objekte einer Art ("waypoint", "waypoint_set", "task", "zone", "drawing", ...).
    objekte(typ) {
      const aus = [];
      for (const o of (zustand.angemeldet ? mitglieder : oeffentlich).values()) if (o.typ === typ) aus.push(o);
      return aus;
    },
    objekt(id) { return (zustand.angemeldet ? mitglieder : oeffentlich).get(id) || null; },

    // {aktion, typ, objektId?, rev?, ab?, filter?, daten?} -> objektAntwort ({ok, objekt?, fehler?, ...}). Lehnt nur ab, wenn
    // keine Verbindung steht oder keine Antwort kommt.
    anfrage: (inhalt) => frage("objekt", inhalt),
    personen: () => frage("personen", {}),
    // Auf hoechstens "kante" Punkte und unter die Grenze des Servers (700 KB) verkleinern, immer als JPEG.
    async verkleinern(datei, kante) {
      const bild = await createImageBitmap(datei, { imageOrientation: "from-image" });
      let mass = Math.min(1, kante / Math.max(bild.width, bild.height)), guete = 0.85;
      for (;;) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(bild.width * mass));
        c.height = Math.max(1, Math.round(bild.height * mass));
        const g = c.getContext("2d");
        g.fillStyle = "#fff";   // durchsichtige PNGs sonst schwarz
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(bild, 0, 0, c.width, c.height);
        const aus = await new Promise((r) => c.toBlob(r, "image/jpeg", guete));
        if (!aus) throw new Error("Das Bild ließ sich nicht umwandeln.");
        if (aus.size <= 700 * 1024) { bild.close(); return aus; }
        if (guete > 0.5) guete -= 0.15;
        else mass *= 0.75;
      }
    },
    // Ein Bild hochladen (zweck "task": Bild an einer Aufgabe, "foto": Spielerfoto): erst anbieten, dann mit der Freigabe
    // schicken. Liefert die Bild-Kennung.
    async hochladen(bild, zweck = "task") {
      const pruefsumme = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await bild.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const a = await this.anfrage({ typ: zweck, aktion: "blob_anbieten", daten: { zweck, mime: bild.type, bytes: bild.size, sha256: pruefsumme } });
      if (!a.ok) throw new Error(a.fehler === "limit" ? "Kein Platz mehr für Bilder (oder zu viele heute)." : "Der Server nimmt das Bild nicht an.");
      const r = await fetch(basis().replace(/^ws/, "http") + "blobs", { method: "POST", headers: { Authorization: "Bearer " + a.uploadToken, "Content-Type": bild.type }, body: bild }).catch(() => null);
      const d = r?.ok ? await r.json() : null;
      if (!d?.ok) throw new Error("Das Bild kam nicht an.");
      return d.blob.id;
    },
    // Bild an einer Aufgabe als Objekt-URL (wer es nicht mehr braucht, gibt sie frei). Ohne Anmeldung nur oeffentliche.
    bild(id) {
      const adresse = basis().replace(/^ws/, "http") + "blobs/" + encodeURIComponent(id);
      return fetch(adresse, ausweis ? { headers: { Authorization: "Bearer " + ausweis } } : {})
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("Bild nicht da."))))
        .then((b) => URL.createObjectURL(b));
    },
    verwalten,

    // fn(was) mit was = "zustand" | "objekte"
    beiAenderung(fn) { hoerer.add(fn); return () => hoerer.delete(fn); },
    // Aufrufen, wenn sich die Anmeldung geaendert haben kann (map.html tut das ueber S26Account.onChange).
    konto: pruefen,
  };
})();
