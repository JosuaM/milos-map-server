// Infotafel links zu besonderen Orten (Wegpunkte mit Ortsart, Kurztext, Plan oder Bildern) und die Fotos der Mitglieder
// (server-karte/OBJEKTE.md, Typ "foto") als eigene Marker. Was Spieler eingegeben haben, steht nur als textContent da;
// Bilder kommen mit Anmeldung als Objekt-URL. Ob jemand freigeben oder loeschen darf, entscheidet allein der Server.
(function () {
  const V = window.S26Verbindung, R = window.S26Rahmen;
  if (!V || !R) return;
  R.stil("orte.css");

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
  const app = () => R.app;
  const team = () => V.sicht === "mitglieder" && V.darf("team");

  // ---------- Bilder ----------
  const urls = new Map();   // Blob-ID -> Versprechen auf die Objekt-URL
  function urlVon(id) {
    if (!urls.has(id)) urls.set(id, V.bild(id).catch((e) => { urls.delete(id); throw e; }));
    return urls.get(id);
  }
  function vergessen() {
    for (const p of urls.values()) p.then((u) => URL.revokeObjectURL(u), () => {});
    urls.clear();
  }
  function gross(src, alt) {
    const alles = el("div", "or-vollbild"), img = el("img");
    img.src = src;
    img.alt = alt;
    alles.append(img);
    alles.addEventListener("click", () => alles.remove());
    document.body.append(alles);
  }
  function bildAus(src, alt) {
    const img = el("img", "or-bild");
    img.alt = alt;
    img.src = src;
    img.addEventListener("click", () => gross(img.src, alt));
    return img;
  }
  function blobBild(id, alt) {
    const img = el("img", "or-bild");
    img.alt = alt;
    urlVon(id).then((u) => { img.src = u; }, () => img.remove());
    img.addEventListener("click", () => img.src && gross(img.src, alt));
    return img;
  }

  // ---------- Infotafel ----------
  let tafel = null, offen = "";
  const ortsart = (d) => d.ortsart || (/inseldorf/i.test(d.titel) ? "dorf" : /schloss/i.test(d.titel) ? "schloss" : "");
  const besonders = (d) => !!(ortsart(d) || d.kurztext || d.plan || d.bilder?.length);

  function zu() {
    tafel?.remove();
    tafel = null;
    offen = "";
  }
  function zeichneTafel() {
    const wp = offen && V.objekt(offen);
    if (!wp) return zu();
    const d = wp.daten, art = ortsart(d);
    const box = el("aside", "or-tafel");
    const kopf = el("div", "or-kopf"), x = taste("×", zu, "or-zu");
    x.setAttribute("aria-label", "Schließen");
    kopf.append(el("h2", "", d.titel), x);
    box.append(kopf);
    if (d.kurztext || d.beschreibung) box.append(el("p", "or-text", d.kurztext || d.beschreibung));
    const dim = app().lage().basis;
    const p = d.positionen?.[dim] || d.positionen?.overworld || d.positionen?.nether || d.positionen?.end;
    if (p) box.append(el("div", "or-info", [`X ${p.x}`, p.y === undefined ? "" : `Y ${p.y}`, `Z ${p.z}`].filter(Boolean).join(", ")));
    if (d.mitglieder) box.append(el("div", "or-info", "Mitglieder: " + d.mitglieder.split(",").map((s) => s.trim()).filter(Boolean).join(", ")));
    if (d.plan) box.append(bildAus(d.plan, "Plan von " + d.titel));
    for (const id of d.bilder || []) box.append(blobBild(id, "Bild von " + d.titel));
    if (art) {
      const liste = V.objekte("task").filter((t) => t.daten.bereich === art && t.daten.status !== "erledigt" && (t.welt == null || t.welt === wp.welt));
      if (liste.length) {
        box.append(el("h3", "", "Aufgaben"));
        for (const t of liste) box.append(taste(t.daten.titel, () => { zu(); window.S26Aufgaben?.oeffne(t.id); }, "or-aufgabe"));
      }
    }
    tafel?.remove();
    tafel = box;
    document.body.append(box);
  }
  function oeffne(id) {
    const wp = V.objekt(id);
    if (!wp || !besonders(wp.daten)) return false;
    offen = id;
    zeichneTafel();
    return true;
  }

  // ---------- Fotos ----------
  const KAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3L7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/></svg>';
  // richtung wie im Spiel: 0 = Sueden, 90 = Westen; auf der Karte ist Norden oben.
  const zeichen = (d) => L.divIcon({ className: "", iconSize: [28, 28], iconAnchor: [14, 14],
    html: `<div class="or-foto${d.zustand === "wartet" ? " wartet" : ""}"><i style="transform:rotate(${(Number(d.richtung) + 180) % 360}deg)"></i>${KAMERA}</div>` });

  async function senden(inhalt, knopf) {
    knopf.disabled = true;
    try {
      const a = await V.anfrage(inhalt);
      if (!a.ok) throw new Error();
    } catch (e) {
      knopf.disabled = false;
      knopf.textContent = "Hat nicht geklappt";
    }
  }
  function fotoFenster(o) {
    const d = o.daten, box = el("div", "or-fenster");
    const bild = blobBild(d.blob, "Foto");
    box.append(bild);
    box.append(el("div", "or-info", [o.erstelltVon?.name, new Date(d.aufgenommen).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }),
      o.ort ? `X ${o.ort.x}, Z ${o.ort.z}` : ""].filter(Boolean).join(" · ")));
    if (d.zustand === "wartet") box.append(el("div", "or-info", "Wartet auf die Prüfung durchs Team."));
    if (team() && d.zustand === "wartet") {
      const frei = taste("Freigeben", () => senden({ aktion: "aendern", typ: "foto", objektId: o.id, rev: o.rev, daten: { zustand: "frei" } }, frei));
      box.append(frei);
    }
    if (team() || (!!V.zustand.uuid && o.erstelltVon?.id === V.zustand.uuid)) {
      // Vor der Freigabe heisst Loeschen "Ablehnen"; die Bilddatei ist in beiden Faellen sofort weg.
      const wort = team() && d.zustand === "wartet" ? "Ablehnen" : "Löschen";
      const weg = taste(wort, () => {
        if (!weg.dataset.sicher) { weg.dataset.sicher = "1"; weg.textContent = "Wirklich " + wort.toLowerCase() + "?"; return; }
        senden({ aktion: "loeschen", typ: "foto", objektId: o.id, rev: o.rev }, weg);
      }, "kr-knopf or-rot");
      box.append(weg);
    }
    return box;
  }

  // Freigegebene Fotos sieht jeder, auch ohne Anmeldung (GET fotos). Wer angemeldet ist, bekommt dieselben (und eigene, die noch
  // warten) ueber die Leitung: die gehen vor.
  let offene = [];
  function alleFotos() {
    const eigene = V.objekte("foto"), da = new Set(eigene.map((o) => o.id));
    return eigene.concat(offene.filter((o) => !da.has(o.id)));
  }
  async function offeneHolen() {
    const basis = String(window.S26_GEMEINSCHAFT || "").replace(/^ws/, "http");
    if (!basis || document.hidden) return;
    const d = await fetch(basis + "fotos").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d || !Array.isArray(d.fotos) || JSON.stringify(d.fotos) === JSON.stringify(offene)) return;
    offene = d.fotos;
    fotos.neu();
    R.leisteNeu();
  }

  const fotos = R.ebene({
    id: "fotos", name: "Fotos", reiter: "wegpunkte", sichtbar: () => alleFotos().length > 0,
    zeichne(gruppe, a) {
      const w = window.S26Wegpunkte ? window.S26Wegpunkte.weltId() : null, lage = a.lage();
      if (w === undefined) return;
      for (const o of alleFotos()) {
        if (!o.ort || o.dimension !== lage.basis || (w !== null && o.welt !== w)) continue;
        L.marker(a.latlng(o.ort.x, o.ort.z), { icon: zeichen(o.daten), keyboard: false, zIndexOffset: 400 })
          .bindPopup(() => fotoFenster(o), { minWidth: 240, maxWidth: 320 }).addTo(gruppe);
      }
    },
  });

  offeneHolen();
  setInterval(offeneHolen, 300000);
  document.addEventListener("visibilitychange", offeneHolen);

  let wer = "";
  V.beiAenderung((was) => {
    const jetzt = [V.zustand.angemeldet, V.zustand.uuid, V.zustand.rolle, V.sicht].join();
    if (was !== "objekte" && jetzt !== wer) { wer = jetzt; zu(); vergessen(); }
    else if (offen) zeichneTafel();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") zu(); });

  window.S26Orte = { oeffne, zu };
})();
