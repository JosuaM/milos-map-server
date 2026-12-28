// Zeitleiste der Karten-Versionen: eine Linie vom Serverstart (links) bis zum Live-Stand (rechts), ohne Kasten drumherum.
// Das linke Ende hat einen grossen Strich mit Beschriftung darueber ("Serverstart" + Datum); das rechte Ende ist immer
// der Live-Stand ("Heute" / "live"), solange man ihn anschaut. Bei einer alten Version verschwindet das und nur deren
// Datum steht direkt ueber ihrem Strich (ganz links notfalls rechts neben dem Serverstart-Datum, auf derselben Hoehe).
// Anklicken, die Pfeile links/rechts oder die Pfeiltasten wechseln die Version.
// Wird von map.html (Uhr unten links -> "Timeline") und der Verwaltung (admin/admin.html) benutzt.
//
// S26Timeline.create({
//   start: "2026-03-22",                       // Serverstart = linkes Ende
//   entries: () => [{ date: "2026-03-25 19:41", current: false, ... }],   // alle Versionen (Reihenfolge egal)
//   isSelected: (e) => bool,                   // welche gerade gezeigt wird
//   onSelect: (e) => {},                       // Version wechseln
//   label: (text, size) => html,               // optional: eigene Schrift (map.html: Pixelschrift)
//   keysActive: () => bool,                    // optional: Pfeiltasten gerade erlaubt?
//   gruppe: (e) => "2026-12-29" | null,        // optional: Eintraege eines Tages teilen sich einen Strich, ihre Uhrzeiten
//                                              //   stehen als Knoepfe ueber der Linie (Pfeile gehen weiter Eintrag fuer Eintrag)
//   className: "..."                           // optional: zusaetzliche Klasse zum Gestalten
// })  ->  { el, show(), hide(), toggle(), refresh(), step(dir), get visible() }
(function () {
  const pad = (n) => String(n).padStart(2, "0");
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const jetzt = () => { const d = new Date(); return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}/.test(String(d || ""));
  const short = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(2, 4)}`;
  const full = (d) => short(d) + (String(d).length >= 16 ? " " + d.slice(11, 16) : "");
  const time = (d) => new Date(d.slice(0, 10) + "T" + (String(d).length >= 16 ? d.slice(11, 16) : "12:00") + ":00").getTime();
  const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // Pfeile als runde Winkel im Stil der kompakten Leiste, Farbe = currentColor
  function arrow(flip) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${flip ? "M14.5 5l-7 7 7 7" : "M9.5 5l7 7-7 7"}"/></svg>`;
  }

  const css = `
    .s26-tl { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 2400; width: min(760px, calc(100vw - 200px));
      box-sizing: border-box; padding: 6px 12px 4px;
      display: flex; align-items: flex-end; gap: 8px; color: #fff; font: 600 12px/1.2 "Roboto", system-ui, sans-serif;
      background: rgba(17, 20, 27, 0.88);
      -webkit-backdrop-filter: blur(16px) saturate(1.4); backdrop-filter: blur(16px) saturate(1.4);
      border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 18px;
      box-shadow: 0 10px 32px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      user-select: none; -webkit-user-select: none; pointer-events: none; }
    .s26-tl[hidden] { display: none; }
    .s26-tl .tl-stunden { position: absolute; left: 0; right: 0; bottom: calc(100% + 6px); display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; pointer-events: none; }
    .s26-tl .tl-stunden:empty { display: none; }
    .s26-tl .tl-stunden > * { pointer-events: auto; padding: 4px 8px; border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 0; background: rgba(17, 20, 27, 0.88); color: #fff; font: inherit; }
    .s26-tl .tl-stunden button { cursor: pointer; }
    .s26-tl .tl-stunden button:disabled { opacity: 0.3; cursor: default; }
    .s26-tl .tl-stunden button:hover { background: rgba(60, 68, 84, 0.95); }
    .s26-tl .tl-stunden button.sel { background: #ffe27a; color: #11141b; }
    .s26-tl > * { pointer-events: auto; }
    .s26-tl .tl-track { position: relative; flex: 1; min-width: 0; height: 84px; pointer-events: none; }
    .s26-tl .tl-lbl { position: absolute; display: flex; flex-direction: column; align-items: center; gap: 3px; white-space: nowrap; }
    .s26-tl .tl-lbl span { display: block; }
    .s26-tl .tl-end span:first-child { font-size: 10px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: rgba(255, 255, 255, 0.45); }
    .s26-tl .tl-end span:last-child { font-size: 12.5px; color: rgba(255, 255, 255, 0.85); }
    .s26-tl .tl-cur { bottom: 32px; color: #ffe27a; font-size: 13px; font-weight: 700; }
    .s26-tl .tl-cur.live { color: #ff5f57; }
    .s26-tl .tl-end { bottom: 32px; }
    .s26-tl .tl-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 28px; cursor: pointer; pointer-events: auto; }
    .s26-tl .tl-line { position: absolute; left: 0; right: 0; top: 13px; height: 2px; border-radius: 1px; background: rgba(255, 255, 255, 0.35); }
    .s26-tl .tl-line::before, .s26-tl .tl-line::after { content: ""; position: absolute; top: -11px; width: 3px; height: 24px; border-radius: 1.5px; background: rgba(255, 255, 255, 0.55); }
    .s26-tl .tl-line::before { left: -1px; } .s26-tl .tl-line::after { right: -1px; }
    .s26-tl .tl-tick { position: absolute; top: 0; bottom: 0; width: 12px; margin-left: -6px; padding: 0; border: 0; background: none; cursor: pointer; }
    .s26-tl .tl-tick::before { content: ""; position: absolute; left: 5px; top: 8px; height: 12px; width: 2px; border-radius: 1px; background: rgba(255, 255, 255, 0.55); }
    .s26-tl .tl-tick:hover::before { background: #fff; top: 6px; height: 16px; }
    .s26-tl .tl-tick.sel::before { left: 4px; width: 4px; top: 3px; height: 22px; border-radius: 2px; background: #ffe27a; }
    .s26-tl .tl-tick.live::before { background: rgba(255, 95, 87, 0.65); }
    .s26-tl .tl-tick.live:hover::before { background: #ff5f57; }
    .s26-tl .tl-tick.live.sel::before { background: #ff5f57; }
    .s26-tl .tl-nav { flex: none; width: 34px; height: 34px; margin-bottom: -2px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #fff; cursor: pointer; line-height: 0; display: flex; align-items: center; justify-content: center; transition: background 0.2s ease, opacity 0.2s ease; }
    .s26-tl .tl-nav svg { display: block; }
    .s26-tl .tl-nav:hover { background: rgba(255, 255, 255, 0.08); } .s26-tl .tl-nav:disabled { opacity: 0.25; cursor: default; background: transparent; }
    /* Eingebettet auf karte.example.org: ueber der kompakten Leiste und dem Koordinaten-Kasten des Rahmens */
    html.eingebettet .s26-tl { bottom: 76px;
      background: rgba(46, 54, 70, 0.56);
      -webkit-backdrop-filter: blur(20px) saturate(165%) brightness(1.18); backdrop-filter: blur(20px) saturate(165%) brightness(1.18);
      border-color: rgba(255, 255, 255, 0.16);
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.22); }
    html.eingebettet .s26-tl .tl-nav:hover { background: rgba(255, 255, 255, 0.18); }
    @media (max-width: 700px) {
      .s26-tl { left: 10px; right: 10px; width: auto; transform: none; bottom: 10px; gap: 4px; padding: 4px 8px 2px; }
      html.eingebettet .s26-tl { bottom: 70px; }
      .s26-tl .tl-track { height: 66px; }
      .s26-tl .tl-end { bottom: 28px; gap: 2px; }
      .s26-tl .tl-cur { bottom: 28px; }
      .s26-tl .tl-end span:first-child { font-size: 9px; }
      .s26-tl .tl-end span:last-child { font-size: 11px; }
      .s26-tl .tl-cur { font-size: 12px; }
      .s26-tl .tl-nav { width: 28px; height: 28px; }
      .s26-tl .tl-nav svg { width: 17px; height: 17px; }
    }
  `;
  let styled = false;

  function create(o) {
    if (!styled) { const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); styled = true; }
    const start = o.start || "2026-03-22";
    const label = o.label || ((t) => `<span>${esc(t)}</span>`);
    const el = document.createElement("div");
    el.className = "s26-tl" + (o.className ? " " + o.className : "");
    el.hidden = true;
    el.innerHTML = `<button type="button" class="tl-nav tl-prev" title="Ältere Version (Pfeil links)" aria-label="Ältere Version">${arrow(true)}</button>
      <div class="tl-track"><div class="tl-lbl tl-cur"></div><div class="tl-lbl tl-end tl-start"></div><div class="tl-lbl tl-end tl-stop"></div><div class="tl-bar"><div class="tl-line"></div></div></div>
      <button type="button" class="tl-nav tl-next" title="Neuere Version (Pfeil rechts)" aria-label="Neuere Version">${arrow(false)}</button>
      <div class="tl-stunden"></div>`;
    (o.parent || document.body).appendChild(el);
    const track = el.querySelector(".tl-track"), bar = el.querySelector(".tl-bar");
    const curEl = el.querySelector(".tl-cur"), startEl = el.querySelector(".tl-start"), stopEl = el.querySelector(".tl-stop");
    // Klicks und Mausrad nicht an die Karte darunter weitergeben
    ["click", "dblclick", "mousedown", "pointerdown", "touchstart", "wheel", "contextmenu"].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));

    // Versionen alt -> neu; die aktuelle (live) steht immer ganz rechts am Ende der Linie, bei "jetzt"
    const list = () => (o.entries() || []).map((e) => ({ e, d: e.current ? jetzt() : isDate(e.date) ? e.date : today() })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    const selIndex = (l) => l.findIndex((x) => o.isSelected(x.e));
    const range = (l) => [time(start), Math.max(time(jetzt()), ...l.map((x) => time(x.d)))];
    const frac = (d, t0, t1) => Math.max(0, Math.min(1, (time(d) - t0) / (t1 - t0)));

    // Beschriftung mittig ueber eine Stelle der Linie setzen, aber nie ueber den Bildschirmrand hinaus
    function place(lbl, f) {
      // darf etwas ueber die Pfeile hinausragen (am Handy nicht, dort sitzen links die Knoepfe der Karte)
      const w = lbl.offsetWidth, W = track.clientWidth, r = track.getBoundingClientRect(), e = el.getBoundingClientRect(), out = innerWidth > 700 ? 60 : 0;
      const lo = Math.max(6, e.left - out) - r.left, hi = Math.min(innerWidth - 6, e.right + out) - r.left - w;
      lbl.style.left = Math.round(Math.max(lo, Math.min(hi, f * W - w / 2))) + "px";
    }
    let lastSel = -1;
    const stunden = el.querySelector(".tl-stunden");
    const gruppe = (x) => (o.gruppe && !x.e.current ? o.gruppe(x.e) : null);
    // Die Uhrzeiten des gewaehlten Tags, bei "live" die des letzten Tags.
    function stundenZeigen(l, si) {
      const gewaehlt = l[si] && gruppe(l[si]);
      const tag = gewaehlt || [...l].reverse().map(gruppe).find(Boolean);
      stunden.textContent = "";
      if (!tag || (l[si] && !l[si].e.current && !gewaehlt)) return;
      // Tag davor und danach: auf der Linie liegen die Tage zu eng zum Treffen.
      const tage = [...new Set(l.map(gruppe).filter(Boolean))], nr = tage.indexOf(tag);
      const tagKnopf = (text, ziel) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = text;
        b.disabled = !ziel;
        b.setAttribute("aria-label", text === "‹" ? "Tag davor" : "Tag danach");
        b.addEventListener("click", (ev) => { ev.stopPropagation(); o.onSelect([...l].reverse().find((x) => gruppe(x) === ziel).e); });
        stunden.appendChild(b);
      };
      tagKnopf("‹", tage[nr - 1]);
      const titel = document.createElement("span");
      titel.textContent = short(tag);
      stunden.appendChild(titel);
      tagKnopf("›", tage[nr + 1]);
      l.forEach((x, i) => {
        if (gruppe(x) !== tag) return;
        const b = document.createElement("button");
        b.type = "button";
        b.className = i === si ? "sel" : "";
        b.textContent = x.d.slice(11, 16);
        b.addEventListener("click", (ev) => { ev.stopPropagation(); if (i !== selIndex(list())) o.onSelect(x.e); });
        stunden.appendChild(b);
      });
    }
    function layout() {
      if (el.hidden) return;
      const l = list(), [t0, t1] = range(l), cur = l[lastSel];
      const liveDran = !!(cur && cur.e.current);
      place(startEl, 0);
      if (liveDran) place(stopEl, 1);
      if (cur && !liveDran) {
        place(curEl, frac(cur.d, t0, t1));
        // Ganz links ist kein Platz ueber dem Strich (dort steht schon der Serverstart):
        // das Datum rueckt dann auf derselben Hoehe rechts neben das Serverstart-Datum.
        const tr = track.getBoundingClientRect(), sr = startEl.getBoundingClientRect(), cr = curEl.getBoundingClientRect();
        if (cr.left < sr.right + 6) curEl.style.left = Math.round(sr.right + 6 - tr.left) + "px";
      }
    }

    function refresh() {
      const l = list(), si = selIndex(l), [t0, t1] = range(l);
      lastSel = si;
      bar.querySelectorAll(".tl-tick").forEach((b) => b.remove());
      l.forEach((x, i) => {
        const g = gruppe(x), sel = l[si] && g && gruppe(l[si]) === g;
        // Je Tag ein Strich: der gewaehlte Stand, sonst der letzte des Tages.
        if (g && (sel ? i !== si : l[i + 1] && gruppe(l[i + 1]) === g)) return;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tl-tick" + (i === si ? " sel" : "") + (x.e.current ? " live" : "");
        b.style.left = (frac(x.d, t0, t1) * 100).toFixed(3) + "%";
        b.title = x.e.current ? "Live" : full(x.d);
        b.setAttribute("aria-label", b.title);
        b.addEventListener("click", (ev) => { ev.stopPropagation(); if (i !== selIndex(list())) o.onSelect(x.e); });
        bar.appendChild(b);
      });
      const cur = l[si];
      // Nur bei einer alten Version steht deren Datum ueber ihrem Strich; bei "live" ist das rechte
      // Ende der Linie selbst die Gegenwart und traegt HEUTE/live. Beim Zurueckgehen verschwindet das wieder.
      curEl.innerHTML = cur && !cur.e.current ? label(full(cur.d), 2) : "";
      startEl.innerHTML = label("SERVERSTART", 2) + label(short(start), 2);
      stopEl.innerHTML = label("HEUTE", 2) + label("live", 2);
      stopEl.style.display = cur && cur.e.current ? "" : "none";
      el.querySelector(".tl-prev").disabled = si <= 0;
      el.querySelector(".tl-next").disabled = si < 0 || si >= l.length - 1;
      stundenZeigen(l, si);
      layout();
    }
    addEventListener("resize", layout);
    // Klick auf die Linie zwischen zwei Strichen: naechstgelegene Version
    bar.addEventListener("click", (ev) => {
      const l = list(); if (!l.length) return;
      const r = bar.getBoundingClientRect(), [t0, t1] = range(l);
      const t = t0 + (t1 - t0) * (ev.clientX - r.left) / r.width;
      let best = l[0]; l.forEach((x) => { if (Math.abs(time(x.d) - t) < Math.abs(time(best.d) - t)) best = x; });
      if (!o.isSelected(best.e)) o.onSelect(best.e);
    });
    function step(dir) {
      const l = list(), si = selIndex(l), ni = Math.max(0, Math.min(l.length - 1, (si < 0 ? l.length - 1 : si) + dir));
      if (l[ni] && ni !== si) o.onSelect(l[ni].e);
    }
    el.querySelector(".tl-prev").addEventListener("click", () => step(-1));
    el.querySelector(".tl-next").addEventListener("click", () => step(1));
    // Pfeiltasten (vor der Karte abfangen, sonst verschiebt Leaflet die Ansicht)
    document.addEventListener("keydown", (e) => {
      if (el.hidden || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey) return;
      const a = document.activeElement;
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
      if (o.keysActive && !o.keysActive()) return;
      e.preventDefault(); e.stopPropagation();
      step(e.key === "ArrowLeft" ? -1 : 1);
    }, true);

    const api = {
      el, refresh, step,
      get visible() { return !el.hidden; },
      show() { el.hidden = false; refresh(); if (o.onToggle) o.onToggle(true); },
      hide() { el.hidden = true; if (o.onToggle) o.onToggle(false); },
      toggle() { el.hidden ? api.show() : api.hide(); }
    };
    return api;
  }
  window.S26Timeline = { create };
})();
