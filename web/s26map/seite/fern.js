// Steuer-Bruecke fuer den eingebetteten Rahmen (map/index.html auf karte.example.org). Die Seite hat
// dieselbe Herkunft, deshalb ruft ihre kompakte Leiste unten diese Funktionen direkt auf.
if (document.documentElement.classList.contains("eingebettet")) {
  let verfolgt = null, folgeFrame = 0;
  function folgen(name) {
    verfolgt = name;
    window.dispatchEvent(new CustomEvent("s26-folgen", { detail: name }));
    if (name && !folgeFrame) folgeFrame = requestAnimationFrame(folgeBild);
  }
  function folgeBild() {
    folgeFrame = 0;
    if (!verfolgt) return;
    zurPerson(spielerEbene.position(verfolgt));
    folgeFrame = requestAnimationFrame(folgeBild);
  }

  const altApplyFern = applyMap;
  applyMap = function () {
    const r = altApplyFern.apply(this, arguments);
    window.dispatchEvent(new CustomEvent("s26-karte", { detail: window.S26Fern.zustand() }));
    return r;
  };
  function zurPerson(p) {
    if (!p) return false;
    const [, dim, x, z] = p;
    if (KARTE_ID && !(MAPS[mapKey].dimensionen || []).some(d => d.key === dim)) return false;
    if (!KARTE_ID && dim !== "overworld" && dim !== "nether") return false;
    if (dim !== currentDimension() || version && !version.current) {
      if (KARTE_ID) eventDimension = dim;
      inNether = dimensionNether(dim);
      version = null;
      applyMap(false);
    }
    const f = inNether ? 8 : 1;
    const ziel = toLatLng(shownMeta(), x * f, z * f);
    userMovedMap = true;
    if (!map.getCenter().equals(ziel, 1e-6)) map.panTo(ziel, { animate: false });
    return true;
  }
  window.S26Fern = {
    // Wegpunkte, Aufgaben, Biome ... (karte/rahmen.js): der Rahmen zeigt sie neben seiner Leiste
    eck: () => window.S26Rahmen?.eck() ?? null,
    eckTun: (id) => window.S26Rahmen?.eckTun(id),
    eckZu: () => window.S26Rahmen?.schliesse(),
    schalter: (reiter) => window.S26Rahmen?.schalter(reiter) || [],
    schalten: (id, an) => window.S26Rahmen?.schalten(id, an),
    biomSuchen: (q) => window.S26Biome?.suchen(q) || Promise.resolve([]),
    biomZeigen: (t) => window.S26Biome?.zeige(t),
    // Karten aus kartenmodul.js (SERVER > karten). Bei ?karte=<id> ist nur die Gemeinschaftskarte drin.
    welten: () => (window.S26Karte ? window.S26Karte.SERVER : []).flatMap((s) => s.karten.filter((k) => MAPS[k.key]).map((k) => ({ key: k.key, name: k.name, server: s.kurz || s.name }))),
    waehlen: (key, nether) => { if (!MAPS[key] || (key === mapKey && !!nether === inNether)) return; mapKey = key; inNether = !!nether; version = null; applyMap(true); },
    nether: () => dimBtn.click(),
    marker: () => toggleMarkersBtn.click(),
    bereiche: () => toggleAreasEl.click(),
    mitglieder: () => document.getElementById("members-btn").click(),
    zeitleiste: () => { if (versionList().length >= 2) zeitleisteUmschalten(); },
    rein: () => map.zoomIn(),
    raus: () => map.zoomOut(),
    // Zu eingetragenen Koordinaten fliegen (im Nether zaehlen Nether-Koordinaten, wie in der Anzeige)
    geheZu: (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      const f = inNether ? 8 : 1;
      userMovedMap = true;
      map.flyTo(toLatLng(shownMeta(), x * f, z * f), Math.max(map.getZoom(), 1), { duration: 1.2 });
    },
    // Wer gerade mit der Mod verbunden ist: [Name, Dimension, x, z]
    live: () => spielerEbene.liste().map(([name, dim, x, z]) => ({ name, dim, x, z })),
    liveZu: (name) => {
      if (!zurPerson(spielerEbene.position(name))) return false;
      folgen(name);
      return true;
    },
    entsperren: () => folgen(null),
    verfolgt: () => verfolgt,
    // Suche des Rahmens: Basen (Marker) aller Karten + Mitglieder, wie im Mitglieder-Fenster
    suchen: (q) => {
      const kopfKey = (u) => (window.S26_MEMBER_UUIDS || {})[String(u).toLowerCase()] || u;
      const out = searchMarkers(q).map(({ m, k: mk }) => {
        const spieler = S26Style.markerUsers(m);
        return {
          art: "basis", id: m.id, karte: mk,
          titel: m.title || "Base",
          untertitel: [spieler.join(", "), mk !== mapKey ? (MAPS[mk] || {}).name : ""].filter(Boolean).filter((s, i, a) => s && a.indexOf(s) === i).join(" · "),
          spieler,
          kopf: spieler[0] ? kopfKey(spieler[0]) : "",
          koepfe: spieler.slice(0, 3).map(kopfKey),
          symbol: m.icon ? S26Style.iconSvg(m.icon, 30) : "",
          farbe: S26Style.markerColor(m),
        };
      });
      const nq = String(q || "").trim().toLowerCase();
      if (nq) memberData.forEach((x) => {
        if (memHidden.has(String(x.id))) return;
        const mc = memMc(x);
        if (!(mc + " " + x.name + " " + (x.username || "")).toLowerCase().includes(nq)) return;
        const kopf = memUuid(x) || mc;
        out.push({ art: "mitglied", mc, titel: mc, untertitel: "Mitglied" + (x.name && x.name !== mc ? " · " + x.name : ""), kopf, koepfe: [kopf] });
      });
      return out.slice(0, 30);
    },
    // Ein Suchergebnis aus dem Rahmen oeffnen: zu einer Base fliegen. Bei einem Mitglied geht es
    // zu seinem Baubereich (bei mehreren eine zufaellige Base); nur wer keinen hat, wird in der
    // Mitgliederliste rechts gezeigt.
    // Zu einem Marker (Base) fliegen, ohne die Seite neu zu laden; false = hier gibt es ihn nicht.
    basis: (id) => {
      for (const key of Object.keys(MAPS)) {
        const m = getMarkers(key).find((x) => x.id === id);
        if (m) { goToMarker(m, key); return true; }
      }
      return false;
    },
    treffer: (t) => {
      if (!t) return;
      if (t.art === "mitglied") {
        const basen = memberBases(t.mc);
        if (basen.length) { const pick = basen[Math.floor(Math.random() * basen.length)]; goToMarker(pick.m, pick.k); }
        else openMemberByName(t.mc);
        return;
      }
      const m = getMarkers(t.karte).find((x) => x.id === t.id);
      if (m) goToMarker(m, t.karte);
    },
    zustand: () => ({
      karte: mapKey, name: MAPS[mapKey].name, nether: inNether, gemeinschaft: !!KARTE_ID,
      dimension: KARTE_ID ? (((MAPS[mapKey].dimensionen || []).find((d) => d.key === currentDimension()) || {}).label || "") : "",
      marker: markersVisible, bereiche: areasVisible, verlauf: versionList().length >= 2, zeitleiste: timeline.visible,
    }),
  };
  window.dispatchEvent(new CustomEvent("s26-karte", { detail: window.S26Fern.zustand() }));
}
