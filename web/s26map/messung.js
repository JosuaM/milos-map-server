// Messlatte der Webkarte (Etappe 1 des Karten-Systems 1.0): Wie schnell ist die Karte wirklich?
// Muss vor blockkacheln.js geladen werden, damit die Haken von Anfang an da sind.
// An: ?messung in der Adresse oder localStorage.s26messung = "1" (aus: Wert weg und neu laden).
// Ohne das bleibt alles aus und kostet nichts. Bericht zum Kopieren: window.messungBericht() in der Konsole.
(() => {
  const an = /[?&]messung/.test(location.search) || localStorage.getItem("s26messung") === "1";
  if (!an) return;

  // Zahlenreihen: Ring der letzten n Werte, daraus Mitte/p95/Maximum.
  function reihe(n) {
    const werte = [];
    return {
      push(w) { werte.push(w); if (werte.length > n) werte.shift(); },
      alle() { return [...werte]; },
      werte() {
        if (!werte.length) return null;
        const s = [...werte].sort((a, b) => a - b);
        const r = (x) => Math.round(x * 10) / 10;
        return { n: werte.length, mitte: r(s[Math.floor(s.length / 2)]), p95: r(s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]), max: r(s[s.length - 1]) };
      }
    };
  }

  const kachelJeZoom = new Map();     // Zoomstufe -> Reihe der Bauzeiten (ms, bis zum ersten sichtbaren Bild)
  const kacheldetails = [];           // letzte Einzelmessungen: Schlange, Zeichnen, Bildumwandlung und Rueckweg
  const live = reihe(100);            // WebSocket-Ereignis bis sichtbare Aenderung (ms)
  const netz = reihe(100);            // Hin- und Rueckweg des Live-WebSocket (ping/pong, ms)
  const erste = { kachel: 0 };        // wann die erste Kachel sichtbar wurde
  const auslastung = reihe(300);      // belegte Helfer-Auftraege je Helfer (Stichprobe 2x/s)
  // Woraus die Zeit einer Kachel besteht (aus den Angaben des Zeichen-Helfers).
  const anteile = { warten: reihe(200), laden: reihe(200), zeichnen: reihe(200), nachziehen: reihe(200) };
  window.S26Kacheldetails = () => [...kacheldetails];
  window.S26LiveWerte = () => live.alle();
  window.S26NetzWerte = () => netz.alle();

  // Bildwiederholrate: jede Frame-Dauer, daraus Median-Bildrate und schwere Aussetzer.
  const frameDauern = reihe(600);
  let letzteFrame = 0, aussetzer50 = 0, aussetzer100 = 0, frames = 0;
  function frame(t) {
    if (letzteFrame) {
      const d = t - letzteFrame;
      frameDauern.push(d);
      frames++;
      if (d > 50) aussetzer50++;
      if (d > 100) aussetzer100++;
    }
    letzteFrame = t;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  // Verdeckt ruhen die Bilder: die Pause beim Zurueckkommen ist kein Aussetzer.
  document.addEventListener("visibilitychange", () => { letzteFrame = 0; });

  // War die Seite zwischendurch verdeckt? Dann bremst der Browser, und lange Zeiten sagen wenig.
  let verdeckt = document.hidden ? 1 : 0;
  document.addEventListener("visibilitychange", () => { if (document.hidden) verdeckt++; });

  // Was der Browser ueber die vorgerenderten Bilder hinaus selbst nachzeichnen muss: Eingebautes seit dem Vorrendern und,
  // angemeldet, die geschuetzte Schicht (sie steckt nie in einem vorgerenderten Bild).
  function nachzuzeichnen() {
    const K = window.S26Kacheln, vor = window.S26_VOR;
    if (!K || !K.gk) return "unbekannt";
    let neu = 0, geschuetzt = 0;
    for (const dim in K.gk.dims) {
      for (const [name, v] of Object.entries(K.gk.dims[dim])) {
        const [tx, tz] = name.split("_").map(Number), u = vor?.dims?.[dim]?.u?.[`${tx >> 1}_${tz >> 1}`];
        if (!(u && u.k[name] === v)) neu++;
      }
    }
    for (const dim in (K.gs && K.gs.dims) || {}) geschuetzt += Object.values(K.gs.dims[dim]).filter(Boolean).length;
    return `${neu} neue Kacheln seit dem Vorrendern (${vor?.t || "?"}), ${geschuetzt} geschuetzte${K.gs ? " (angemeldet)" : ""}`;
  }

  // Die Haken, die blockkacheln.js beim Zeichnen ruft (nichts davon kostet ohne diese Datei).
  window.S26Mess = {
    // Eine neue Kachel stand nach ms Millisekunden da (Zoomstufe z, fern = weit draussen).
    kachel(z, ms, fern) {
      if (!erste.kachel) erste.kachel = Math.round(performance.now());
      const key = fern ? "weit" : (Math.round((z + Number.EPSILON) * 4) / 4).toString();
      if (!kachelJeZoom.has(key)) kachelJeZoom.set(key, reihe(200));
      kachelJeZoom.get(key).push(ms);
    },
    // Einzelheiten eines fertigen Kachelauftrags (nur zum Untersuchen; der kurze Bericht bleibt klein).
    kachelDetail(detail) {
      kacheldetails.push(detail);
      if (kacheldetails.length > 200) kacheldetails.shift();
      if (detail.neu) return;
      anteile.warten.push((detail.bisHelfer || 0) + (detail.schlange || 0));
      anteile.laden.push((detail.vorab || 0) + (detail.daten || 0));
      anteile.zeichnen.push(Math.max(0, (detail.grund || 0) - (detail.daten || 0)) + (detail.bild || 0));
      anteile.nachziehen.push(detail.neues || 0);
    },
    // Von der Live-Meldung des Kartenservers bis zur sichtbaren Aenderung.
    live(ms) { live.push(ms); },
    // Hin- und Rueckweg der Live-Leitung. Der Serveranteil einer einzelnen Aenderung ist damit nur abgeschaetzt,
    // nicht exakt belegt: dafuer muesste der Server selbst einen Zeitstempel in das Paket schreiben.
    netz(ms) { netz.push(ms); }
  };

  // Helfer-Auslastung und Speicher laufend mitnehmen.
  const speicher = reihe(300);
  setInterval(() => {
    if (window.S26Auslastung) {
      const [helfer, arbeit] = window.S26Auslastung();
      if (helfer) auslastung.push(arbeit / helfer);
    }
    if (performance.memory) speicher.push(Math.round(performance.memory.usedJSHeapSize / 1024 / 102.4) / 10);
  }, 500);

  const fmt = (r, einheit) => (r ? `${r.mitte} (p95 ${r.p95}, max ${r.max}, n ${r.n})` : "–");
  const zahl = (x, stellen) => (x === null || x === undefined ? "–" : x.toFixed(stellen === undefined ? 1 : stellen));

  // Spielerkoepfe und Marker auf der Karte: wie viele sind es gerade, und was kosten sie die Bildrate?
  function koepfe() {
    const pane = document.querySelector(".leaflet-marker-pane");
    return pane ? pane.childElementCount : 0;
  }
  function kachelnDom() {
    return document.querySelectorAll(".leaflet-tile-pane canvas, .leaflet-tile-pane img").length;
  }
  // performance.memory zaehlt die eigentlichen Kachelbilder nicht vollstaendig: die Pixel im DOM darum selbst schaetzen.
  let kachelbildMaxMb = 0;
  function kachelbildMb() {
    let pixel = 0;
    for (const bild of document.querySelectorAll(".leaflet-tile-pane canvas, .leaflet-tile-pane img")) {
      pixel += (bild.width || bild.naturalWidth || 0) * (bild.height || bild.naturalHeight || 0);
    }
    const mb = Math.round(pixel * 4 / 104857.6) / 10;
    kachelbildMaxMb = Math.max(kachelbildMaxMb, mb);
    return mb;
  }

  function werte() {
    const dauern = frameDauern.werte();
    const fps = dauern ? Math.min(240, Math.round(10000 / Math.max(1, dauern.mitte)) / 10) : 0;
    const jeZoom = {};
    [...kachelJeZoom.keys()].sort().forEach((k) => { jeZoom[k] = kachelJeZoom.get(k).werte(); });
    return {
      ersteKachelMs: erste.kachel || null,
      fpsMitte: fps,
      frameP95Ms: dauern ? dauern.p95 : null,
      aussetzer50, aussetzer100, frames,
      kachelJeZoom: jeZoom,
      anteile: Object.fromEntries(Object.entries(anteile).map(([name, r]) => [name, r.werte()])),
      liveMs: live.werte(),
      liveNetzMs: netz.werte(),
      helferAuslastung: auslastung.werte(),
      speicherMb: speicher.werte(),
      koepfe: koepfe(),
      kachelnImDom: kachelnDom(),
      kachelbildMb: kachelbildMb(),
      kachelbildMaxMb
    };
  }

  window.messungBericht = () => {
    const w = werte();
    const zoom = Object.entries(w.kachelJeZoom).map(([z, r]) => `  Zoom ${z}: ${fmt(r)}`).join("\n");
    const text = [
      "Messlatte Webkarte, " + new Date().toISOString(),
      `Erste nutzbare Karte: ${w.ersteKachelMs === null ? "–" : w.ersteKachelMs + " ms nach dem ersten Skript"}`,
      `Bildrate: ${zahl(w.fpsMitte)} fps (Frame-p95 ${w.frameP95Ms} ms, Aussetzer >50 ms: ${w.aussetzer50}, >100 ms: ${w.aussetzer100})`,
      "Kachelbauzeit in ms, Mitte (p95, max, n):",
      zoom || "  –",
      "Anteile daran in ms, Mitte (p95, max, n):",
      `  Warten auf einen Helfer: ${fmt(w.anteile.warten)}`,
      `  Daten laden: ${fmt(w.anteile.laden)}`,
      `  Zeichnen: ${fmt(w.anteile.zeichnen)}`,
      `  Neues nachziehen (nach dem ersten Bild): ${fmt(w.anteile.nachziehen)}`,
      `Live bis sichtbar in ms: ${fmt(w.liveMs)}`,
      `Live-WebSocket hin+rueck in ms: ${fmt(w.liveNetzMs)}`,
      `Auftraege je Helfer: ${fmt(w.helferAuslastung)}`,
      `Bildschirm: ${innerWidth} x ${innerHeight} (x${devicePixelRatio}), Prozessorkerne: ${navigator.hardwareConcurrency || "?"}, Netz: ${navigator.connection?.effectiveType || "?"}${navigator.connection?.downlink ? " (" + navigator.connection.downlink + " Mbit/s)" : ""}`,
      `Nachzuzeichnen: ${nachzuzeichnen()}`,
      `Seite verdeckt waehrend der Messung: ${verdeckt} mal`,
      `Speicher in MB: ${fmt(w.speicherMb)}`,
      `Spielerkoepfe/Marker: ${w.koepfe}, Kachelbilder im DOM: ${w.kachelnImDom}, deren Pixel etwa ${w.kachelbildMb} MB (max ${w.kachelbildMaxMb} MB)`,
      `Adresse: ${location.href}`
    ].join("\n");
    return text;
  };

  // Kleine Anzeige oben links (unten liegen am Handy die Leisten darueber): die laufenden Zahlen und ein Knopf, der den Bericht kopiert.
  const kasten = document.createElement("div");
  kasten.style.cssText = "position:fixed;left:6px;top:calc(env(safe-area-inset-top, 0px) + 110px);z-index:99999;background:#101820dd;color:#c0d8e8;font:11px/1.5 monospace;" +
    "padding:6px 8px;border-radius:4px;pointer-events:auto;white-space:pre-wrap;max-width:min(46em, calc(100vw - 120px))";
  const knopf = document.createElement("button");
  knopf.textContent = "Bericht kopieren";
  knopf.style.cssText = "margin-top:4px;font:13px monospace;padding:6px 10px;cursor:pointer";
  // Manche Browser (in anderen Apps) erlauben die Zwischenablage nicht: Dann steht der Bericht markiert da, zum Kopieren von Hand.
  const feld = document.createElement("textarea");
  feld.readOnly = true;
  feld.style.cssText = "display:none;width:100%;height:30vh;margin-top:4px;font:16px monospace;user-select:text;-webkit-user-select:text";
  knopf.onclick = async () => {
    const text = window.messungBericht();
    console.log(text);
    try {
      await navigator.clipboard.writeText(text);
      feld.style.display = "none";
      knopf.textContent = "kopiert (auch in der Konsole)";
    } catch (e) {
      feld.value = text;
      feld.style.display = "block";
      feld.focus();
      feld.setSelectionRange(0, text.length);
      knopf.textContent = "bitte den markierten Text kopieren";
    }
    setTimeout(() => { knopf.textContent = "Bericht kopieren"; }, 4000);
  };
  const zeilen = document.createElement("div");
  kasten.append(knopf, zeilen, feld);
  const einbauen = () => { document.body.appendChild(kasten); };
  document.body ? einbauen() : document.addEventListener("DOMContentLoaded", einbauen);

  setInterval(() => {
    const w = werte();
    const zoom = Object.entries(w.kachelJeZoom).sort().map(([z, r]) => `z${z}: ${r.mitte}/${r.p95}`).join("  ");
    zeilen.textContent =
      `erste Karte: ${w.ersteKachelMs === null ? "–" : w.ersteKachelMs + " ms"}\n` +
      `fps: ${zahl(w.fpsMitte)} (p95 ${w.frameP95Ms} ms) Aussetzer ${w.aussetzer50}/${w.aussetzer100}\n` +
      `Kachel ms mitte/p95: ${zoom || "–"}\n` +
      `live→sichtbar: ${fmt(w.liveMs)} ms\n` +
      `Auftraege je Helfer: ${fmt(w.helferAuslastung)}  Speicher MB: ${fmt(w.speicherMb)}\n` +
      `Koepfe: ${w.koepfe}  Kacheln im DOM: ${w.kachelnImDom}  Kachelpixel MB: ${w.kachelbildMb}/${w.kachelbildMaxMb}`;
  }, 500);
})();
