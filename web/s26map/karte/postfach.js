// Postfach-Reiter (server-karte/OBJEKTE.md, Typ "inbox"). Nur fuer verknuepfte Mitglieder, nur in der Sicht "Mitglieder".
// Nachrichten stehen nur im Arbeitsspeicher und hier nur als textContent in der Seite. Fremde Postfaecher ("Alle") holt das
// Team erst auf Knopfdruck, der Server vermerkt jede Einsicht.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;

  const ZEICHEN = 500, JE_STUNDE = 3;
  const FEHLER = {
    kein_recht: "Diese Person nimmt von dir keine Nachrichten an, oder dir fehlt das Recht.",
    rate: "Höchstens " + JE_STUNDE + " Nachrichten je Stunde.", limit: "Das Postfach ist voll.",
    konflikt: "Inzwischen geändert. Bitte noch einmal.", nicht_gefunden: "Das gibt es nicht mehr.",
  };

  const el = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const taste = (text, tun, klasse) => {
    const b = el("button", klasse || "kr-knopf", text);
    b.type = "button";
    b.addEventListener("click", tun);
    return b;
  };
  const ich = () => V.zustand.uuid || "";
  const zeit = (iso) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  // Was zuletzt offen war; beim Abmelden und Sichtwechsel wird alles vergessen.
  let karte = "eingang", an = "", text = "", personen = null, stumm = null, alle = null, wen = "", meldung = "", suche = "";
  let feld = null, lauf = 0;
  const laedt = {}, NOCHMAL_MS = 5000;   // nach einem Fehler nicht sofort wieder fragen: zeichne() fragt sonst ohne Ende
  function vergessen() {
    lauf++;   // was noch unterwegs ist, wird nicht mehr eingetragen
    karte = "eingang"; an = text = wen = meldung = suche = ""; personen = stumm = alle = null;
    laedt.personen = laedt.stumm = false;
  }

  const nachrichten = () => V.objekte("inbox").sort((a, b) => Date.parse(b.erstelltAm) - Date.parse(a.erstelltAm));
  // Ohne eigene Kennung (aelterer Kartenserver) laesst sich nicht sagen, was Eingang und was Gesendet ist.
  const eingang = (o) => !o.daten.globalGeloeschtAm && (!ich() || (o.daten.empfaenger?.id === ich() && !o.daten.verborgenEmpfaengerAm));
  const gesendet = (o) => !o.daten.globalGeloeschtAm && o.daten.sender?.id === ich() && !o.daten.verborgenSenderAm;
  const ungelesen = () => (ich() ? nachrichten().filter((o) => eingang(o) && !o.daten.gelesenAm).length : V.zustand.postfach.ungelesen);

  async function senden(inhalt) {
    const stand = lauf, a = await V.anfrage({ typ: "inbox", ...inhalt });
    if (stand !== lauf) throw new Error("");
    if (!a.ok) throw new Error(FEHLER[a.fehler] || a.hinweis || "Das hat nicht geklappt.");
    return a;
  }
  const scheitern = (e) => { if (!e.message) return; meldung = e.message; zeichne(); };

  // ---------- Daten nachladen ----------
  const spaeter = (was, stand) => setTimeout(() => { if (stand === lauf) laedt[was] = false; }, NOCHMAL_MS);
  function holePersonen() {
    if (personen || laedt.personen) return;
    laedt.personen = true;
    const stand = lauf;
    V.personen().then((a) => {
      if (stand !== lauf) return;
      laedt.personen = false;
      personen = (a.personen || []).sort((x, y) => x.name.localeCompare(y.name, "de"));
      zeichne();
    }, (e) => { if (stand === lauf) { spaeter("personen", stand); scheitern(e); } });
  }
  const stummDa = (a) => { stumm = a.stumm || []; zeichne(); };
  function holeStumm() {
    if (stumm || laedt.stumm) return;
    laedt.stumm = true;
    const stand = lauf;
    senden({ aktion: "stumm" }).then(stummDa, (e) => { spaeter("stumm", stand); scheitern(e); });
  }
  const stummSetzen = (uuid, an) => senden({ aktion: "stumm", daten: { uuid, an } }).then(stummDa, scheitern);

  // Mehrere Seiten auf einmal, damit die Suche alles findet; bei sehr viel gibt es "Mehr laden".
  async function holeAlle(nach) {
    try {
      let liste = nach != null && alle ? alle.liste : [], weiter = nach ?? null;
      for (let i = 0; i < 20; i++) {
        const a = await senden({ aktion: "lesen", filter: { moderation: true, ...(wen ? { spieler: wen } : {}), ...(weiter != null ? { nach: weiter } : {}) } });
        liste = liste.concat(a.objekte || []);
        weiter = a.weiter ?? null;
        if (weiter === null) break;
      }
      alle = { liste, weiter };
      zeichne();
    } catch (e) { scheitern(e); }
  }

  // Suchfeld ueber einer Liste: alle Woerter muessen in Absender, Empfaenger oder Text vorkommen.
  function suchliste(halter, liste, art) {
    const feldSuche = el("input", "po-suche");
    feldSuche.type = "search";
    feldSuche.placeholder = "Nachrichten durchsuchen (Text, Name) …";
    feldSuche.setAttribute("aria-label", "Nachrichten durchsuchen");
    feldSuche.value = suche;
    const kasten = el("div");
    const fuellen = () => {
      const woerter = suche.toLowerCase().split(/\s+/).filter(Boolean);
      const treffer = liste.filter((o) => {
        const alles = [o.daten.sender?.name, o.daten.empfaenger?.name, o.daten.globalGeloeschtAm ? "" : o.daten.text].join(" ").toLowerCase();
        return woerter.every((w) => alles.includes(w));
      });
      kasten.replaceChildren(...treffer.map((o) => zeile(o, art)));
      if (!treffer.length) kasten.append(el("p", "po-leer", liste.length ? "Nichts gefunden" : "Keine Nachrichten"));
    };
    feldSuche.addEventListener("input", () => { suche = feldSuche.value; fuellen(); });
    fuellen();
    halter.append(feldSuche, kasten);
  }

  // ---------- Eine Nachricht ----------
  function zeile(o, art) {
    const neu = art === "eingang" && !!ich() && !o.daten.gelesenAm;
    const box = el("article", "po-nachricht" + (neu ? " po-neu" : ""));
    const kopf = el("div", "po-kopf");
    const von = o.daten.sender?.name || "?", zu = o.daten.empfaenger?.name || "?";
    kopf.append(el("strong", "", art === "eingang" && ich() ? von : art === "gesendet" ? "An " + zu : von + " an " + zu), el("small", "", zeit(o.erstelltAm)));
    box.append(kopf, el("p", "po-text", o.daten.globalGeloeschtAm ? "Gelöscht" : o.daten.text || ""));
    const tasten = el("div", "po-tasten");
    const tun = (inhalt) => senden({ objektId: o.id, rev: o.rev, ...inhalt });
    if (art === "eingang" && ich()) {
      if (neu) tasten.append(taste("Gelesen", () => tun({ aktion: "gelesen" }).catch(scheitern), "po-klein"));
      tasten.append(taste("Antworten", () => { karte = "schreiben"; an = o.daten.sender.id; meldung = ""; zeichne(); }, "po-klein"));
      tasten.append(taste("Absender stummschalten", () => { karte = "schreiben"; meldung = ""; stummSetzen(o.daten.sender.id, true); zeichne(); }, "po-klein"));
    }
    if (art === "alle") {
      if (!o.daten.globalGeloeschtAm) tasten.append(loeschTaste("Für alle löschen", () => tun({ aktion: "loeschen" }).then(() => holeAlle(), scheitern)));
    } else if (ich()) tasten.append(loeschTaste("Für mich löschen", () => tun({ aktion: "ausblenden" }).catch(scheitern)));
    box.append(tasten);
    return box;
  }
  // Erst der zweite Druck loescht.
  function loeschTaste(name, wirklich) {
    const b = taste(name, () => {
      if (b.dataset.sicher) return wirklich();
      b.dataset.sicher = "1";
      b.textContent = "Wirklich?";
    }, "po-klein po-rot");
    return b;
  }

  // ---------- Schreiben ----------
  function schreiben(halter) {
    holePersonen();
    holeStumm();
    const form = el("form", "po-form");
    const wahl = el("select");
    wahl.required = true;
    wahl.setAttribute("aria-label", "Empfänger");
    wahl.append(new Option(personen ? "Empfänger wählen …" : "Lädt …", ""));
    for (const p of personen || []) if (p.uuid !== ich()) wahl.append(new Option(p.name + (p.online ? " · online" : ""), p.uuid));
    wahl.value = an;
    if (wahl.value !== an) wahl.value = "";
    wahl.addEventListener("change", () => { an = wahl.value; });
    const eingabe = el("textarea");
    eingabe.rows = 5;
    eingabe.maxLength = ZEICHEN;
    eingabe.required = true;
    eingabe.placeholder = "Nachricht";
    eingabe.setAttribute("aria-label", "Nachricht");
    eingabe.value = text;
    const zaehler = el("small", "po-zaehler", text.length + " / " + ZEICHEN);
    eingabe.addEventListener("input", () => { text = eingabe.value; zaehler.textContent = text.length + " / " + ZEICHEN; });
    const los = el("button", "kr-knopf po-haupt", "Senden");
    form.append(wahl, eingabe, zaehler);
    // Helfer und Team duerfen beliebig oft; alle anderen sehen, wie viele noch gehen. Entscheiden tut der Server.
    if (ich() && !V.darf("helfer")) {
      const eben = nachrichten().filter((o) => o.daten.sender?.id === ich() && Date.now() - Date.parse(o.erstelltAm) < 3600000).length;
      form.append(el("small", "po-zaehler", "Noch " + Math.max(0, JE_STUNDE - eben) + " in dieser Stunde"));
    }
    form.append(los);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!an || !text.trim()) return;
      los.disabled = true;
      try {
        await senden({ aktion: "anlegen", daten: { empfaenger: an, text: text.trim() } });
        text = "";
        meldung = "Gesendet.";
        zeichne();
      } catch (x) { scheitern(x); }
    });
    halter.append(form);
    if (stumm?.length) {
      halter.append(el("h3", "po-titel", "Stummgeschaltet"));
      for (const s of stumm) {
        const z = el("div", "po-stumm");
        z.append(el("span", "", s.name || "?"), taste("Aufheben", () => stummSetzen(s.uuid, false), "po-klein"));
        halter.append(z);
      }
    }
  }

  function moderation(halter) {
    holePersonen();
    halter.append(el("p", "po-hinweis", "Einsicht wird vermerkt."));
    const wahl = el("select", "po-wahl");
    wahl.setAttribute("aria-label", "Spieler");
    wahl.append(new Option("Alle Spieler", ""));
    for (const p of personen || []) wahl.append(new Option(p.name, p.uuid));
    wahl.value = wen;
    wahl.addEventListener("change", () => { wen = wahl.value; alle = null; zeichne(); });
    halter.append(wahl);
    if (!alle) return void halter.append(taste("Nachrichten anzeigen", () => holeAlle()));
    suchliste(halter, alle.liste.slice().sort((a, b) => Date.parse(b.erstelltAm) - Date.parse(a.erstelltAm)), "alle");
    if (alle.weiter !== null) halter.append(taste("Mehr laden", () => holeAlle(alle.weiter)));
  }

  function zeichne() {
    if (!feld) return;
    const tippte = feld.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA";
    const suchte = feld.contains(document.activeElement) && document.activeElement.classList.contains("po-suche");
    feld.replaceChildren();
    const karten = [["eingang", "Eingang"], ...(ich() ? [["gesendet", "Gesendet"]] : []), ["schreiben", "Schreiben"], ...(V.darf("team") ? [["alle", "Alle"]] : [])];
    if (!karten.some(([id]) => id === karte)) karte = "eingang";
    const nav = el("div", "po-karten");
    for (const [id, name] of karten) nav.append(taste(name, () => { karte = id; meldung = ""; zeichne(); }, "po-karte" + (id === karte ? " an" : "")));
    feld.append(nav);
    if (meldung) {
      const m = el("p", "po-meldung", meldung);
      m.setAttribute("role", "status");
      feld.append(m);
    }
    if (karte === "schreiben") schreiben(feld);
    else if (karte === "alle") moderation(feld);
    else {
      suchliste(feld, nachrichten().filter(karte === "gesendet" ? gesendet : eingang), karte);
    }
    const daten = el("a", "po-daten", "Wer was sieht");
    daten.href = R.datenseite;
    daten.target = "_blank";
    daten.rel = "noopener";
    feld.append(daten);
    if (tippte) feld.querySelector("textarea")?.focus();
    if (suchte) feld.querySelector(".po-suche")?.focus();
  }

  const bereich = {
    id: "postfach", name: "Postfach", platz: 30, ab: "mitglied",
    sichtbar: () => V.sicht !== "oeffentlich",
    zeige(halter) {
      R.stil("postfach.css");
      feld = halter;
      zeichne();
      // Wer gerade tippt, behaelt sein Feld.
      return { neu: () => { if (!(karte === "schreiben" && feld?.contains(document.activeElement))) zeichne(); }, weg: () => { feld = null; } };
    },
  };
  R.bereich(bereich);

  // Zahl am Reiter; beim Abmelden, Rechte- und Sichtwechsel alles vergessen.
  let wer = "";
  V.beiAenderung((was) => {
    const jetzt = V.zustand.angemeldet + " " + V.zustand.rolle + " " + V.sicht;
    if (jetzt !== wer) { wer = jetzt; vergessen(); zeichne(); }
    const n = V.zustand.angemeldet && (was === "objekte" || was === "zustand" || was === "sicht") ? ungelesen() : 0;
    const name = n ? "Postfach (" + n + ")" : "Postfach";
    if (name !== bereich.name) { bereich.name = name; R.leisteNeu(); }
  });
})();
