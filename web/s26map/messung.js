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
      `Live bis sichtbar in ms: ${fmt(w.liveMs)}`,
      `Live-WebSocket hin+rueck in ms: ${fmt(w.liveNetzMs)}`,
      `Helfer-Auslastung 0..1: ${fmt(w.helferAuslastung)}`,
      `Speicher in MB: ${fmt(w.speicherMb)}`,
      `Spielerkoepfe/Marker: ${w.koepfe}, Kachelbilder im DOM: ${w.kachelnImDom}, deren Pixel etwa ${w.kachelbildMb} MB (max ${w.kachelbildMaxMb} MB)`,
      `Adresse: ${location.href}`
    ].join("\n");
    return text;
  };

  // Kleine Anzeige unten links: die laufenden Zahlen und ein Knopf, der den Bericht kopiert.
  const kasten = document.createElement("div");
  kasten.style.cssText = "position:fixed;left:6px;bottom:6px;z-index:99999;background:#101820dd;color:#c0d8e8;font:11px/1.5 monospace;" +
    "padding:6px 8px;border-radius:4px;pointer-events:auto;white-space:pre;max-width:46vw";
  const knopf = document.createElement("button");
  knopf.textContent = "Bericht kopieren";
  knopf.style.cssText = "margin-top:4px;font:11px monospace;cursor:pointer";
  knopf.onclick = () => {
    const text = window.messungBericht();
    navigator.clipboard?.writeText(text);
    console.log(text);
    knopf.textContent = "kopiert (auch in der Konsole)";
    setTimeout(() => { knopf.textContent = "Bericht kopieren"; }, 2000);
  };
  const zeilen = document.createElement("div");
  kasten.append(zeilen, knopf);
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
      `Helfer: ${fmt(w.helferAuslastung)}  Speicher MB: ${fmt(w.speicherMb)}\n` +
      `Koepfe: ${w.koepfe}  Kacheln im DOM: ${w.kachelnImDom}  Kachelpixel MB: ${w.kachelbildMb}/${w.kachelbildMaxMb}`;
  }, 500);
})();
