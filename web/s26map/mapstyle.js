// Gemeinsamer Look fuer map.html und admin.html: Minecraft-Wegpunkte und glatte Bereiche.
(function () {
  // Fotos liegen relativ zu dieser Datei (s26map/), damit sie auch in der Verwaltung (admin/) erscheinen
  const BASE = typeof document !== "undefined" && document.currentScript ? document.currentScript.src.replace(/[^/]*$/, "") : "";
  const fileUrl = (src) => /^(https?:|data:|\/)/.test(src) ? src : BASE + src;
  // Farben der Marker (an die Minecraft-Chatfarben angelehnt). Ein Marker mit Feld "color" nutzt diese Farbe,
  // sonst wird sie stabil aus der ID bzw. dem Namen gewaehlt.
  const PALETTE = ["#e04a4a", "#8ab6e8", "#55ff55", "#ffaa00", "#ffff55", "#55ffff", "#ff55ff", "#5555ff", "#00aa00", "#00aaaa", "#aa00aa", "#aa0000"];

  // Wimpel im Pixelraster 13x16, ein Pixel = 3 CSS-Pixel
  const U = 3, GW = 13, GH = 16, W = GW * U, H = GH * U, TIP_H = 6 * U;

  // 5x7-Pixelschrift (A-Z, 0-9), jede Zeile ein 5-Bit-Wert
  const FONT = {
    A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
    D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
    G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
    J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
    M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
    P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
    S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
    V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
    Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31],
    3: [30, 1, 1, 14, 1, 1, 30], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
    6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14],
    9: [14, 17, 17, 15, 1, 2, 12], "?": [14, 17, 1, 2, 4, 0, 4]
  };
  const UMLAUT = { "Ä": "A", "Ö": "O", "Ü": "U", "ß": "S" };

  function esc(text) {
    return String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function hash(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    return h;
  }

  function shade(hex, factor) {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * factor))));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function markerColor(m) {
    if (m.color && /^#[0-9a-f]{6}$/i.test(m.color)) return m.color;
    return PALETTE[hash(String(m.id || markerName(m) || "")) % PALETTE.length];
  }

  // Minecraft-Namen eines Markers als Liste: Feld "user" (Text oder Liste, mehrere mit Komma getrennt) - mehrere Spieler koennen an einer Insel bauen
  function markerUsers(m) {
    const raw = Array.isArray(m.user) ? m.user : String(m.user || "").split(",");
    return raw.map(u => String(u).trim()).filter(Boolean);
  }

  // Anzeigename: eigener Titel, sonst "<Name>'s Insel" bzw. "<A> & <B>'s Insel" aus dem Feld "user"
  function markerName(m) {
    const t = String(m.title || "").trim();
    if (t) return t;
    const u = markerUsers(m);
    return u.length ? u.join(" & ") + "'s Insel" : "";
  }

  function letterOf(m) {
    const first = String(markerName(m) || "?").trim().charAt(0).toUpperCase();
    const ch = UMLAUT[first] || first;
    return FONT[ch] ? ch : "?";
  }

  function letterRects(ch, x0, y0, fill) {
    let out = "";
    FONT[ch].forEach((bits, row) => {
      for (let col = 0; col < 5; col++) {
        if (bits & (16 >> col)) out += `<rect x="${x0 + col}" y="${y0 + row}" width="1" height="1" fill="${fill}"/>`;
      }
    });
    return out;
  }

  // Ganzer Wimpel mit grossem Buchstaben (Zustand ohne Hover)
  function pennantSvg(color, ch, w, h) {
    return `<svg viewBox="0 0 ${GW} ${GH}" width="${w}" height="${h}" shape-rendering="crispEdges" aria-hidden="true">
      <path d="M1 0H12L13 1V10L7 16H6L0 10V1Z" fill="${shade(color, 0.3)}"/>
      <path d="M1 1H12V10L7 15H6L1 10Z" fill="${color}"/>
      <path d="M1 1H12V2H1Z" fill="#ffffff" fill-opacity="0.22"/>
      ${letterRects(ch, 5, 3, shade(color, 0.28))}
      ${letterRects(ch, 4, 2, "#ffffff")}
    </svg>`;
  }

  // Foto-Zeichen wie auf der Karte der Mod (photos/PhotoFeature.java): dunkles Quadrat mit Rand, darin das Bild-Symbol.
  const fotoSvg = () => `<span class="wp-foto"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 3H3v18h18zM5 19V5h14v14zm2-3l3-4 2 2.500 3-3.500 3 5z"/></svg></span>`;

  // Wegpunkt-Zeichen wie auf der grossen Karte der Mod Milo's Map (waypoints/Marker.java): ein kleiner Kreis in der Farbe des
  // Punkts mit dunklem Rand, mit Symbol ein dunkler Kreis mit farbigem Ring; unter der Maus wird der Rand weiss.
  const MARKE = 18, SYMBOL = 36;
  // Die Kreise der Mod sind Pixelkreise (Marker.circle): je Zeile ein Streifen, ein Spielpunkt = 3 Bildpunkte.
  const pixelKreis = (mitte, r, klasse) => {
    let d = "";
    for (let dy = -r; dy < r; dy++) {
      const halb = Math.round(Math.sqrt(r * r - (dy + 0.5) ** 2));
      d += `M${mitte - halb} ${mitte + dy}h${2 * halb}v1h-${2 * halb}z`;
    }
    return `<path class="${klasse}" d="${d}"/>`;
  };
  const kreise = (groesse, aussen, innen) => `<svg viewBox="0 0 ${groesse} ${groesse}" width="${groesse * 3}" height="${groesse * 3}" shape-rendering="crispEdges" aria-hidden="true">${pixelKreis(groesse / 2, aussen, "rand")}${pixelKreis(groesse / 2, innen, "kern")}</svg>`;
  const SYMBOL_FARBE = { dorf: "#f2cf55", schaufel: "#e8913a" };
  const wegpunktFarbe = (m) => (/^#[0-9a-f]{6}$/i.test(m.color || "") ? m.color : SYMBOL_FARBE[m.icon] || "#ffff55");
  function fmtDate(d) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(d || "");
  }

  // ---------- Symbole. Ein Marker mit Feld "icon" zeigt das Symbol statt des Wegpunkt-Zeichens. ----------
  // "img": Bild aus s26map/icons/ (aus den Minecraft-Originaltexturen gebaut), "rows": eigenes 16x16 Pixelbild
  const ICON_PAL = {
    k: "#16161c", w: "#ffffff", g: "#cfd5dd", G: "#8a919c", d: "#585e68", b: "#8a5527", B: "#b97a3a", y: "#f2cf55", Y: "#b98a22",
    r: "#c8423c", R: "#8f2a2a", n: "#4f9d45", N: "#2f6b30", e: "#7fe0b0", E: "#2f9d78", t: "#14574a", c: "#52e0d4", i: "#bfeaff", I: "#7cc4ee",
    s: "#e6d8a4", S: "#bfa86a", p: "#c98bff", o: "#e8913a", h: "#f1ead6"
  };
  const ICONS = {
    farm_auto: { label: "Automatische Farm", rows: [
      "......kkkk......", "...kk.kggk.kk...", "...kgkkggkkgk...", "....kggggggk....", ".kkkggGkkGggkkk.", ".kgggGk..kGgggk.",
      ".kkkggGkkGggkkk.", "....kggggggk....", "kkkkkkkggkkkkkkk", "kBBBBBBkkBBBBBBk", "kBbbbbbbbbbbbbBk", "kkkkkkkggkkkkkkk",
      "kBbbbbkggkbbbbBk", "kBbbbbbkkbbbbbBk", "kBBBBBBBBBBBBBBk", "kkkkkkkkkkkkkkkk"] },
    mob: { label: "Mob-Farm (Zombiekopf)", img: "icons/zombie_head.png" },
    rakete: { label: "Raketen-Farm", img: "icons/firework_rocket.png" },
    gold: { label: "Gold-Farm", img: "icons/gold_ingot.png" },
    schaufel: { label: "Abbau-Spot (Schaufel)", img: "icons/shovel.png" },
    kaktus: { label: "Kaktus-Farm", img: "icons/cactus.png" },
    farm: { label: "Farm", img: "icons/hoe_shovel.png" },
    farm_auto: { label: "Farm Auto", img: "icons/gear.svg" },
    dorf: { label: "Dorf", img: "icons/village.png", size: 52 },
    schloss: { label: "Schloss (Schlossplan)", size: 52, rows: [
      ".......krr......", ".......kr.......", ".......k........", "....k.k.k.kk....", "....kgggggGk....", "....kgggggGk....",
      "k.k.kgkggkGk.k.k", "kggGkgggggGkggGk", "kgkGkgggggGkgkGk", "kggGkgggggGkggGk", "kggGkgkkkkGkggGk", "kggGkgkbbkGkggGk",
      "kggGkgkbbkGkggGk", "kggGkgkbbkGkggGk", "kkkkkkkkkkkkkkkk", "kkkkkkkkkkkkkkkk"] },
    eis: { label: "Eisboot-Strecke", img: "icons/ice.png" },
    skandinavien: { label: "Skandinavisch", rows: [
      "................", ".k............k.", "khk..........khk", "khhk........khhk", "khhk..kkkk..khhk", ".khhkkggggkkhhk.",
      ".khhkggggggkhhk.", "..kkgggwgggGkk..", "...kggwggggGk...", "..kggggggggGGk..", "..kYYYYYYYYYYk..", "..kyYyyyyyyYyk..",
      "..kkkkkggkkkkk..", "......kggk......", "......kGGk......", ".......kk......."] },
    end: { label: "End-Portal", img: "icons/ender_eye.png" },
    fallschaden: { label: "Projekt Fallschaden (Bau im Berg)", rows: [
      "..p.....kk......", ".pwp...kwwk...p.", "..p...kwwwwk....", ".....kwGwwGk....", "....kGGGGGGGk...", "....kGGkkkkGGk..",
      "...kGGkssssGGk..", "...kGksSSSSskGk.", "..kGGkskkkkskGk.", "..kGdksksskskdGk", ".kGddksksskskdGk", ".kGddkskppkskddk",
      "kGdddkskppkskddk", "kdddSSSSSSSSSSdk", "kdddssssssssssdk", "kkkkkkkkkkkkkkkk"] }
  };
  ICON_PAL.K = ICON_PAL.k;
  // "mc-<id>": irgendein Block oder Gegenstand als Symbol (items/, tools/gegenstand-bilder.py)
  const iconDef = (key) => ICONS[key] || (/^mc-[a-z0-9_]+$/.test(key || "") ? { label: key.slice(3).replace(/_/g, " "), img: `items/${key.slice(3)}.png` } : null);
  function iconSvg(key, size) {
    const def = iconDef(key);
    if (!def) return "";
    // Groesse als style: Leaflet setzt Bilder in Markern sonst auf ihre Originalgroesse
    if (def.img) return `<img class="pin-icon" src="${fileUrl(def.img)}" style="width:${size}px;height:${size}px" alt="" draggable="false">`;
    let out = "";
    def.rows.forEach((row, y) => {
      for (let x = 0; x < row.length;) {
        const c = row[x];
        let n = 1;
        while (row[x + n] === c) n++;
        if (ICON_PAL[c]) out += `<rect x="${x}" y="${y}" width="${n}" height="1" fill="${ICON_PAL[c]}"/>`;
        x += n;
      }
    });
    return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
  }
  const iconList = () => Object.keys(ICONS).map(key => ({ key, label: ICONS[key].label }));

  // ---------- Bereichsgrenzen ----------
  // "exact": die Punkte werden genau so verbunden (fein gezeichnete Grenzen), sonst werden sie rund geglaettet
  function areaOutline(a) { return a.exact ? a.points : smoothArea(a.points); }
  // Landesgrenze: breiter, durchscheinender Farbsaum und darauf eine Strich-Punkt-Linie
  function areaBorder(color, selected) {
    return {
      halo: { color, weight: selected ? 13 : 9, opacity: 0.3, fill: false, interactive: false, lineJoin: "round" },
      line: { color, weight: selected ? 3.5 : 2.5, opacity: 1, dashArray: "12 5 3 5", fill: false, lineCap: "butt", lineJoin: "round" }
    };
  }


  // ---------- Gebiets-Beschriftung (wie auf der Karte: Name in der Mitte der Grenze, Schwerpunkt der Flaeche) ----------
  // Punkte als [y, x]
  function polygonCenter(pts) {
    let a = 0, cy = 0, cx = 0;
    for (let i = 0; i < pts.length; i++) {
      const [y1, x1] = pts[i], [y2, x2] = pts[(i + 1) % pts.length];
      const f = x1 * y2 - x2 * y1;
      a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
    }
    if (Math.abs(a) < 1e-6) return pts[0];
    return [cy / (3 * a), cx / (3 * a)];
  }
  function areaCardHtml(a) {
    const note = esc(a.note || "");
    return `<div class="area-card" style="--mc:${esc(a.color || "#6fb1ff")}"><div class="area-title">${esc(a.name || "Gebiet")}</div>${note ? `<div class="area-description">${note}</div>` : ""}</div>`;
  }
  function areaLabelIcon(a) {
    return L.divIcon({ className: "area-icon", iconSize: [0, 0], html: `<div class="area-label">${areaCardHtml(a)}</div>` });
  }

  // Nur die Spitze des Wimpels (bleibt sichtbar, wenn das Namensfeld aufgeht)

  // Kleine Symbole fuer die Ein-/Ausschalter oben links
  function legendMarkerSvg() {
    return pennantSvg("#e04a4a", "M", 20, 25);
  }

  function legendAreaSvg(color) {
    const blob = smoothArea([[3, 4], [2, 14], [9, 20], [17, 16], [18, 6], [10, 1]], 3, 0.2)
      .map((p, i) => `${i ? "L" : "M"}${p[1].toFixed(1)} ${p[0].toFixed(1)}`).join("") + "Z";
    return `<svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true">
      <path d="${blob}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>`;
  }

  // Marker-Icon: Wimpel; bei Hover klappt oben ein schwarzes Namensfeld auf, bei Klick waechst es nach oben
  // (Beschreibung, Koordinaten, Kopieren-Knopf). Die Spitze sitzt immer genau auf der Position.
  // Kopf (im Namensfeld) bevorzugt ueber die UUID (aus members_map.js, vom Admin ermittelt): zuverlaessiger als der Name
  const headKey = (u) => (window.S26_MEMBER_UUIDS || {})[String(u).toLowerCase()] || u;
  const LINK_ICON = '<svg class="pin-link" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14,3V5H17.59L7.76,14.83L9.17,16.24L19,6.41V10H21V3M19,19H5V5H12V3H5C3.89,3 3,3.9 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V12H19V19Z"/></svg>';

  // Knopf "Kopf + Name": fuehrt zum Mitglied in der Mitgliederliste
  function userButton(user, label, cls) {
    return `<button type="button" class="pin-user ${cls}" data-user="${esc(user)}" title="In der Mitgliederliste zeigen"><img class="pin-head" src="https://minotar.net/helm/${encodeURIComponent(headKey(user))}/32" width="24" height="24" alt="" loading="lazy" onerror="this.onerror=null;this.src=&#39;https://minotar.net/helm/MHF_Steve/32&#39;"><span class="pin-uname">${esc(label)}</span>${LINK_ICON}</button>`;
  }

  function markerIcon(m, opts) {
    opts = opts || {};
    const color = markerColor(m);
    const photos = Array.isArray(m.photos) ? m.photos.filter(p => p && p.src) : [];
    const isPhoto = photos.length > 0;
    const icon = !isPhoto && iconDef(m.icon) ? m.icon : "";
    const zeichen = !isPhoto && !icon;   // alles ohne Foto und Symbol: Wegpunkt-Zeichen wie in der Mod
    // Y (Hoehe) ist optional: neue Marker aus dem Admin haben nur X und Z
    const hasCoords = m.coordX != null && m.coordZ != null;
    const coordText = hasCoords ? [m.coordX, m.coordY, m.coordZ].filter(v => v != null).join(" ") : "";
    const coordLabel = hasCoords ? `X: ${m.coordX}  ${m.coordY != null ? "Y: " + m.coordY + "  " : ""}Z: ${m.coordZ}` : "";
    const users = markerUsers(m);
    const more = opts.noDetails || isPhoto ? "" : `
        <div class="pin-more"><div class="pin-more-inner">
          ${users.length > 1 ? `<div class="pin-users">${users.map(u => userButton(u, u, "")).join("")}</div>` : ""}
          ${m.description ? `<div class="pin-desc">${esc(m.description)}</div>` : ""}
          ${hasCoords ? `<div class="pin-coords">${esc(coordLabel)}</div>
          <button type="button" class="pin-copy" data-copy="${esc(coordText)}">Kopieren</button>` : ""}
          ${m.befehl ? `<button type="button" class="pin-copy" data-copy="${esc(m.befehl)}" title="${esc(m.befehl)}">Befehl kopieren</button>` : ""}
        </div></div>`;
    // Foto-Marker: beim Hover ein zufaelliges Foto mit Datum
    let photoHtml = "";
    if (isPhoto) {
      const p = photos[Math.floor(Math.random() * photos.length)];
      photoHtml = `<img class="pin-photo" src="${esc(fileUrl(p.src))}" alt="" decoding="async"><div class="pin-photo-date">${esc(fmtDate(p.date))}${photos.length > 1 ? " · " + photos.length + " Fotos" : ""}</div>`;
    }
    const punkt = zeichen || !!icon;   // wie in der Mod: Kreis oder Symbol im Kreis, die Mitte sitzt auf der Stelle
    const w = zeichen ? MARKE : icon ? SYMBOL : 24, h = w;
    const tipH = h;
    const unten = hasCoords ? [m.coordX, m.coordY, m.coordZ].filter(v => v != null).join(" ") : "";
    const full = zeichen ? `<span class="wp-zeichen" style="--farbe:${wegpunktFarbe(m)}">${kreise(6, 3, 2)}</span>`
      : icon ? `<span class="wp-symbol" style="--ring:${wegpunktFarbe(m)}">${kreise(12, 6, 5)}${iconSvg(icon, 24)}</span>`
      : fotoSvg();
    // Beim Aufklappen steht bei genau einem Mitglied dessen Kopf direkt neben dem Namen
    const solo = !isPhoto && !opts.noDetails && users.length === 1;
    const tip = "";
    return L.divIcon({
      className: "",
      iconSize: [w, h],
      iconAnchor: [w / 2, punkt || isPhoto ? h / 2 : h],   // das Zeichen sitzt mit der Mitte auf der Stelle
      html: `<div class="label-marker ${punkt ? "wp" : ""} ${isPhoto ? "photo" : ""} ${solo ? "solo" : ""} ${opts.extraClass || ""}" style="--mc:${color};--tip:${tipH}px;width:${w}px;height:${h}px">
        <div class="label-marker-dot pin-full">${full}</div>
        <div class="pin-tip">${tip}</div>
        <div class="pin-box">
          <div class="pin-title">${esc(markerName(m) || "Marker")}</div>${punkt && unten ? `<div class="pin-unten">${esc(users.length ? users.join(", ") : unten)}</div>` : ""}${solo ? userButton(users[0], users[0], "pin-solo") : ""}${photoHtml}${more}
        </div>
      </div>`
    });
  }

  // Bereiche glaetten: leichte Mittelung der Punkte, dann Ecken abrunden (Chaikin), Ergebnis wirkt organisch statt gezeichnet.
  function smoothArea(points, iterations = 4, relax = 0.35) {
    if (!Array.isArray(points) || points.length < 3) return points || [];
    let pts = points.map(p => [p[0], p[1]]);
    if (relax > 0) {
      const n = pts.length;
      pts = pts.map((p, i) => {
        const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
        return [p[0] + ((a[0] + b[0]) / 2 - p[0]) * relax, p[1] + ((a[1] + b[1]) / 2 - p[1]) * relax];
      });
    }
    for (let it = 0; it < iterations; it++) {
      const next = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        next.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]]);
        next.push([0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
      }
      pts = next;
    }
    return pts;
  }

  // Schrift: Monocraft (SIL Open Font License, siehe fonts/LICENSE.txt), sonst greift eine Ersatzschrift.
  const css = `
    @font-face { font-family: "Monocraft"; src: url("${BASE}fonts/Monocraft.ttf") format("truetype"); font-display: swap; }
    .label-marker { position: relative; transform: scale(var(--pin-scale, 1)); transform-origin: 50% 100%; }
    .label-marker-dot { position: absolute; left: 0; top: 0; filter: drop-shadow(0 2px 2px rgba(0,0,0,.45)); pointer-events: auto; cursor: pointer; }
    .label-marker.head .label-marker-dot, .label-marker.head .pin-tip { filter: none; }
    .label-marker.head .pin-tip { left: 50%; transform: translateX(-50%); }
    .label-marker.head .label-marker-dot { width: 100%; }
    .label-marker.head .pin-full svg { margin: 0 auto; }
    .pin-icon { display: block; margin: 0 auto; }
    .pin-photo { display: block; margin: 8px auto 0; width: 240px; max-width: 100%; height: 160px; object-fit: cover; background: #222; }
    .pin-photo-date { margin-top: 6px; font-size: 15px; color: #ddd; text-shadow: 1px 1px 0 #333; }
    .label-marker-dot svg, .pin-tip svg { display: block; }
    .pin-tip { position: absolute; left: 0; bottom: 0; display: none; pointer-events: none; filter: drop-shadow(0 2px 2px rgba(0,0,0,.45)); }
    .pin-box {
      position: absolute; left: 50%; bottom: var(--tip, ${TIP_H}px); display: none; box-sizing: border-box;
      transform: translateX(-50%); transform-origin: 50% 100%;
      min-width: ${W}px; width: max-content; max-width: 340px; padding: 8px 10px 9px;
      background: rgba(0,0,0,.88); border-bottom: 3px solid var(--mc);
      color: #fff; text-align: center; cursor: pointer;
      font: 400 20px/1.2 "Monocraft", "Lucida Console", "Consolas", "Courier New", monospace;
      text-shadow: 2px 2px 0 #3a3a3a; letter-spacing: 0;
      animation: pin-open .14s ease-out;
    }
    @keyframes pin-open { from { transform: translateX(-50%) scaleX(.35); opacity: 0; } to { transform: translateX(-50%) scaleX(1); opacity: 1; } }
    .label-marker.show .pin-full, .label-marker.open .pin-full { display: none; }
    .label-marker.show .pin-tip, .label-marker.open .pin-tip,
    .label-marker.show .pin-box, .label-marker.open .pin-box { display: block; }
    .pin-title { white-space: normal; overflow-wrap: anywhere; }
    .pin-more { display: none; }
    .label-marker.open .pin-more { display: block; }
    .pin-desc { margin-top: 8px; line-height: 1.3; font-size: 15px; font-weight: 400; color: #ddd; white-space: pre-line; text-shadow: 1px 1px 0 #333; }
    .pin-users { margin-top: 8px; display: flex; flex-direction: column; gap: 2px; }
    .pin-solo { display: none; }
    .label-marker.solo.open .pin-title { display: none; }
    .label-marker.open .pin-solo { display: flex; justify-content: center; text-align: left; font-size: 20px; line-height: 1.2; text-shadow: 2px 2px 0 #3a3a3a; }
    .pin-solo .pin-uname { flex: 0 1 auto; }
    .pin-user { display: flex; align-items: center; gap: 7px; width: 100%; padding: 3px 0; border: 0; background: none; color: #fff; font: inherit; font-size: 16px; line-height: 1.3; cursor: pointer; text-align: left; text-shadow: 1px 1px 0 #333; }
    .pin-user:hover { color: #9fb0ff; }
    .pin-head { flex: none; image-rendering: pixelated; background: #333; }
    .pin-uname { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .pin-link { flex: none; opacity: .7; filter: drop-shadow(1px 1px 0 #333); }
    .pin-user:hover .pin-link { opacity: 1; }
    .pin-user.plain { color: #ddd; cursor: default; }
    .pin-user.plain .pin-link { display: none; }
    .pin-coords { margin-top: 8px; line-height: 1.3; font-size: 17px; font-weight: 400; color: #ddd; white-space: nowrap; text-shadow: 1px 1px 0 #333; }
    .leaflet-tooltip.area-tooltip { background: transparent; border: 0; box-shadow: none; padding: 0; }
    .leaflet-tooltip.area-tooltip::before { display: none; }
    .area-card {
      box-sizing: border-box; width: max-content; max-width: 340px; padding: 8px 10px 9px;
      background: rgba(0,0,0,.88); border-bottom: 3px solid var(--mc, #6fb1ff);
      color: #fff; text-align: center; white-space: normal; overflow-wrap: anywhere;
      font: 400 20px/1.2 "Monocraft", "Lucida Console", "Consolas", "Courier New", monospace;
      text-shadow: 2px 2px 0 #3a3a3a;
    }
    .area-card .area-title { font: inherit; }
    .area-card .area-description { margin-top: 6px; font-size: 15px; line-height: 1.3; color: #ddd; text-shadow: 1px 1px 0 #333; white-space: pre-line; }
    /* Bereichs-Beschriftung: Mausrad/Ziehen laufen durch, nur die Karte selbst reagiert; beim Drueberfahren wird sie durchsichtig */
    .leaflet-marker-icon.area-icon { cursor: default !important; }
    .area-label { position: absolute; transform: translate(-50%, -50%); cursor: default; transition: opacity .15s; }
    .area-label .area-card { opacity: .92; }
    .area-label:hover { opacity: .15; }
    /* Wegpunkt-Zeichen (wie in der Mod): bleibt beim Ueberfahren stehen, Name darunter, nach Klick das Feld darueber */
    .label-marker.wp { transform-origin: 50% 50%; }
    .label-marker.wp .label-marker-dot { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; filter: none; }
    .label-marker.wp.show .pin-full, .label-marker.wp.open .pin-full { display: flex; }
    .label-marker.wp .pin-tip { display: none; }
    .wp-zeichen { display: block; width: 18px; height: 18px; }
    .wp-zeichen .rand { fill: #101010; }
    .wp-zeichen .kern { fill: var(--farbe); }
    .wp-symbol { display: grid; place-items: center; width: 36px; height: 36px; }
    .wp-symbol > * { grid-area: 1 / 1; position: relative; }
    .wp-symbol > svg:first-child { z-index: 0 !important; }
    .wp-symbol > * + * { z-index: 1 !important; }
    .wp-symbol > svg:first-child { width: 36px; height: 36px; }
    .wp-symbol .rand { fill: var(--ring); }
    .wp-symbol .kern { fill: #181c20; fill-opacity: .88; }
    .wp-symbol .pin-icon, .wp-symbol svg + svg { width: 24px; height: 24px; }
    .label-marker.wp.show .rand, .label-marker.wp.open .rand { fill: #fff; }
    .wp-foto { display: grid; place-items: center; box-sizing: border-box; width: 24px; height: 24px; margin: 0 auto; background: #202020; border: 2px solid #9fb0c0; color: #fff; }
    .wp-foto svg { width: 16px; height: 16px; }
    .label-marker.photo.show .wp-foto { border-color: #fff; }
    .pin-unten { display: none; color: #b0b8c0; font-size: 14px; }
    .label-marker.wp.show:not(.open) .pin-unten { display: block; }
    .label-marker.wp.show:not(.open) .pin-user { display: none; }
    .label-marker.wp.show:not(.open) .pin-box { top: calc(100% + 4px); bottom: auto; min-width: 0; padding: 2px 6px 3px; border: 0; background: rgba(16,20,24,.63); animation: none; font-size: 15px; text-shadow: 2px 2px 0 #3a3a3a; }
    .pin-copy {
      margin: 8px 0 2px; padding: 4px 14px; cursor: pointer; color: #fff; font: inherit; font-size: 17px;
      text-shadow: 2px 2px 0 #3a3a3a; background: #6f6f6f; border: 2px solid #000;
      box-shadow: inset -2px -2px 0 #4a4a4a, inset 2px 2px 0 #a8a8a8;
    }
    .pin-copy:hover { background: #7d86b8; box-shadow: inset -2px -2px 0 #56618f, inset 2px 2px 0 #b9c1ea; }
    .pin-copy.copied { background: #4d9a4d; box-shadow: inset -2px -2px 0 #327032, inset 2px 2px 0 #8fd18f; }
  `;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  window.S26Style = { font: FONT, umlaut: UMLAUT, markerIcon, markerName, markerUsers, smoothArea, markerColor, legendMarkerSvg, legendAreaSvg, markerWidth: W, markerHeight: H, fmtDate, iconSvg, iconList, areaOutline, areaBorder, polygonCenter, areaCardHtml, areaLabelIcon };
})();
