// Verwaltung → Galerie → Spielerfotos: Fotos prüfen und in Ordner ziehen. Ein Ja ("In die Galerie") stellt ein Foto auf
// seiten/survival2026.html, ein Ordner stellt es zusätzlich als eigenes Album auf die Galerie. Ablehnen eines wartenden
// Fotos und Löschen entfernen die Bilddatei sofort.
// Alles von Spielern (Namen) kommt nur über textContent auf die Seite. Server: server-karte/src/galerie.js.
window.S26Fotos = ({ wurzel, frage, anfrage, box }) => {
  const PRUEFEN = "pruefen", OHNE = "ohne", INSEL = "insel";
  const GALERIE = "";
  const neu = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const knopf = (text, klick, klasse) => {
    const b = neu("button", klasse, text);
    b.type = "button";
    b.addEventListener("click", klick);
    return b;
  };
  // Erst beim zweiten Klick: Löschen lässt sich nicht zurücknehmen.
  const sicher = (text, rueckfrage, tun) => {
    const b = knopf(text, () => {
      if (b.dataset.sicher) return tun();
      b.dataset.sicher = "1";
      b.textContent = rueckfrage;
    }, "rot");
    return b;
  };

  const bilder = new Map();   // blob -> Promise auf eine Objekt-Adresse
  function quelle(id) {
    if (!bilder.has(id)) {
      const p = anfrage(wurzel + "blobs/" + encodeURIComponent(id), { headers: {} })
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then((b) => URL.createObjectURL(b));
      p.catch(() => bilder.delete(id));
      bilder.set(id, p);
    }
    return bilder.get(id);
  }

  let stand = null, wahl = PRUEFEN, fehler = "";

  async function tue(...befehle) {
    fehler = "";
    try {
      let a;
      for (const b of befehle) a = await frage(b);
      stand = a.galerie || (await frage({ was: "galerie" })).galerie;
    } catch (e) {
      fehler = e.status === 403 ? "Dazu fehlt dir das Recht." : "Hat nicht geklappt" + (e.fehler ? ": " + e.fehler : ".");
      try { stand = (await frage({ was: "galerie" })).galerie; } catch (e2) {}
    }
    zeichnen();
  }

  const freigeben = (f) => ({ was: "objekt", aktion: "aendern", typ: "foto", objektId: f.id, rev: f.rev, daten: { zustand: "frei" } });
  const loeschen = (f) => ({ was: "objekt", aktion: "loeschen", typ: "foto", objektId: f.id, rev: f.rev });
  const galerie = (f, ja) => ({ was: "objekt", aktion: "aendern", typ: "foto", objektId: f.id, rev: f.rev, daten: { galerie: ja } });
  // Auf der Karte, aber für die Galerie noch nicht entschieden.
  const offen = (f) => !!GALERIE && f.zustand !== "wartet" && f.galerie == null;
  // Ein noch nicht geprüftes Foto in einen Ordner zu ziehen, gibt es zugleich frei.
  function ablegen(f, ziel) {
    if (ziel === PRUEFEN) return;
    if (ziel === INSEL) return tue(f.zustand === "wartet" ? freigeben(f) : galerie(f, true));
    const befehle = f.zustand === "wartet" ? [freigeben(f)] : [];
    befehle.push({ was: "galerie_ablegen", foto: f.id, ordner: ziel === OHNE ? null : ziel });
    return tue(...befehle);
  }

  const inWahl = (f, w) => w === PRUEFEN ? f.zustand === "wartet" || offen(f)
    : w === INSEL ? f.zustand !== "wartet" && f.galerie === true
      : f.zustand !== "wartet" && (w === OHNE ? !f.ordner : f.ordner === w);

  function ziel(id, name) {
    const b = knopf(name, () => { wahl = id; zeichnen(); }, "gf-ordner" + (wahl === id ? " an" : ""));
    b.append(neu("span", "gf-zahl", String(stand.fotos.filter((f) => inWahl(f, id)).length)));
    if (id === PRUEFEN) return b;
    b.addEventListener("dragover", (e) => { e.preventDefault(); b.classList.add("ziel"); });
    b.addEventListener("dragleave", () => b.classList.remove("ziel"));
    b.addEventListener("drop", (e) => {
      e.preventDefault();
      b.classList.remove("ziel");
      const f = stand.fotos.find((x) => x.id === e.dataTransfer.getData("text/plain"));
      if (f) ablegen(f, id);
    });
    return b;
  }

  function neuerOrdner() {
    const form = neu("form", "gf-neu"), feld = neu("input");
    feld.placeholder = "Neuer Ordner";
    feld.maxLength = 40;
    feld.required = true;
    feld.setAttribute("aria-label", "Name des neuen Ordners");
    const ok = neu("button", "haupt", "+");
    ok.title = "Ordner anlegen";
    form.append(feld, ok);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      tue({ was: "galerie_ordner", aktion: "anlegen", titel: feld.value });
    });
    return form;
  }

  function karte(f) {
    const k = neu("figure", "gf-karte"), bild = neu("img");
    k.draggable = true;
    k.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", f.id));
    bild.alt = "Foto von " + f.von;
    bild.draggable = false;
    quelle(f.blob).then((u) => { bild.src = u; }, () => { bild.alt = "Bild nicht ladbar"; });
    bild.addEventListener("click", () => gross(bild.src));
    const zeit = new Date(f.aufgenommen).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
    const unter = neu("figcaption", null, [f.von, zeit].filter(Boolean).join(" · "));
    const reihe = neu("div", "gf-reihe");
    if (f.zustand === "wartet") {
      reihe.append(knopf("Freigeben", () => tue(freigeben(f)), "haupt"), sicher("Ablehnen", "Wirklich?", () => tue(loeschen(f))));
    } else if (wahl === PRUEFEN) {
      // Schon auf der Karte: Ablehnen nimmt nur die Galerie weg, das Foto bleibt.
      reihe.append(knopf("In die Galerie", () => tue(galerie(f, true)), "haupt"), knopf("Nicht in die Galerie", () => tue(galerie(f, false))));
    } else if (wahl === INSEL) {
      reihe.append(knopf("Aus der Galerie", () => tue(galerie(f, false))), sicher("Löschen", "Wirklich?", () => tue(loeschen(f))));
    } else {
      // Auswahl zusätzlich zum Ziehen: am Handy gibt es kein Ziehen.
      const sel = neu("select");
      sel.setAttribute("aria-label", "Ordner");
      sel.append(new Option("Ohne Ordner", OHNE), ...stand.ordner.map((o) => new Option(o.name, o.id)));
      sel.value = f.ordner || OHNE;
      sel.addEventListener("change", () => ablegen(f, sel.value));
      reihe.append(sel, sicher("Löschen", "Wirklich?", () => tue(loeschen(f))));
    }
    k.append(bild, unter, reihe);
    return k;
  }

  function gross(src) {
    if (!src) return;
    const d = neu("dialog", "gf-gross"), img = neu("img");
    img.src = src;
    img.alt = "Großansicht";
    d.append(img);
    d.addEventListener("click", () => d.close());
    d.addEventListener("close", () => d.remove());
    box.append(d);
    d.showModal();
  }

  function kopf() {
    const zeile = neu("div", "gf-kopf"), ordner = stand.ordner.find((o) => o.id === wahl);
    if (!ordner) {
      zeile.append(neu("b", null, wahl === PRUEFEN ? "Zur Prüfung" : wahl === INSEL ? GALERIE : "Ohne Ordner"));
      if (wahl === INSEL) zeile.append(neu("span", "gf-hinweis", "Öffentlich in der Galerie"));
      return zeile;
    }
    const name = neu("input");
    name.value = ordner.name;
    name.maxLength = 40;
    name.setAttribute("aria-label", "Name des Ordners");
    name.addEventListener("change", () => tue({ was: "galerie_ordner", aktion: "umbenennen", ordner: ordner.id, titel: name.value }));
    zeile.append(name, neu("span", "gf-hinweis", "Öffentlich in der Galerie"),
      sicher("Ordner löschen", "Fotos bleiben. Wirklich?", () => { wahl = OHNE; tue({ was: "galerie_ordner", aktion: "loeschen", ordner: ordner.id }); }));
    return zeile;
  }

  function zeichnen() {
    if (!stand) {
      box.replaceChildren(neu("div", "leer-ansicht", fehler || "Lädt …"));
      return;
    }
    if (wahl !== PRUEFEN && wahl !== OHNE && wahl !== INSEL && !stand.ordner.some((o) => o.id === wahl)) wahl = OHNE;
    const liste = neu("nav", "gf-liste");
    liste.append(ziel(PRUEFEN, "Zur Prüfung"), ...(GALERIE ? [ziel(INSEL, GALERIE)] : []), ziel(OHNE, "Ohne Ordner"), ...stand.ordner.map((o) => ziel(o.id, o.name)), neuerOrdner());
    const rechts = neu("div", "gf-rechts"), raster = neu("div", "gf-raster");
    const hier = stand.fotos.filter((f) => inWahl(f, wahl));
    raster.append(...hier.map(karte));
    rechts.append(kopf(), ...(fehler ? [neu("div", "gf-fehler", fehler)] : []), hier.length ? raster : neu("div", "gf-leer", "Keine Fotos"));
    box.replaceChildren(liste, rechts);
  }

  return {
    oeffnen() {
      zeichnen();
      tue({ was: "galerie" });
    },
  };
};
