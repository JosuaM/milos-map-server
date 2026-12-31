// Inseln und Grundstuecke aus den Blockdaten erkennen (Verwaltung, Werkzeug "Erkennen"). Ein Klick genuegt:
//   Grundstueck: ringsum mit roter Wolle umrahmt -> alles innerhalb samt Rahmen.
//   Insel:       sonst alles zusammenhaengende Land bis zum Wasser (auch ueber Eck).
// Ergebnis ist der Rand blockgenau, als Ecken in Minecraft-Koordinaten [[x, z], ...].
(function (global) {
  const HOECHSTENS = 3000000;      // Bloecke einer Insel: groesser ist es Festland
  const GRUNDSTUECK = 250000;      // ein umrahmtes Grundstueck (500 x 500)
  const NEBEN4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const NEBEN8 = [...NEBEN4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
  // Ein Block als eine Zahl (x und z je bis +-4 Millionen)
  const W = 8388608, H = W / 2;
  const nr = (x, z) => (x + H) * W + (z + H);
  const xz = (n) => [Math.floor(n / W) - H, (n % W) - H];

  // Alles, was vom Start aus zusammenhaengt. art(x, z): "land" | "rot" | "wasser" | "leer", oder ein Versprechen darauf.
  // gehtDurch(art): darf weiter. Zurueck: { zellen: Set, rand: { art: Anzahl } } oder null, wenn es groesser als grenze ist.
  async function flaeche(art, x0, z0, neben, gehtDurch, grenze) {
    const zellen = new Set([nr(x0, z0)]), stapel = [x0, z0], rand = {}, gesehen = new Set();
    while (stapel.length) {
      const z = stapel.pop(), x = stapel.pop();
      for (const [dx, dz] of neben) {
        const n = nr(x + dx, z + dz);
        if (zellen.has(n) || gesehen.has(n)) continue;
        let a = art(x + dx, z + dz);
        if (typeof a !== "string") a = await a;
        if (!gehtDurch(a)) { gesehen.add(n); rand[a] = (rand[a] || 0) + 1; continue; }
        zellen.add(n);
        if (zellen.size > grenze) return null;
        stapel.push(x + dx, z + dz);
      }
    }
    return { zellen, rand };
  }

  // Aeusserer Rand einer Menge von Bloecken als Ecken (nur dort, wo die Richtung wechselt).
  function umriss(zellen) {
    // Kanten so gerichtet, dass das Innere rechts liegt; je Startecke die moeglichen Ziele.
    const kanten = new Map();
    const kante = (x1, z1, x2, z2) => {
      const k = nr(x1, z1);
      (kanten.get(k) || kanten.set(k, []).get(k)).push([x2, z2]);
    };
    for (const n of zellen) {
      const [x, z] = xz(n);
      if (!zellen.has(nr(x, z - 1))) kante(x, z, x + 1, z);
      if (!zellen.has(nr(x + 1, z))) kante(x + 1, z, x + 1, z + 1);
      if (!zellen.has(nr(x, z + 1))) kante(x + 1, z + 1, x, z + 1);
      if (!zellen.has(nr(x - 1, z))) kante(x, z + 1, x, z);
    }
    let beste = [], groesste = 0;
    while (kanten.size) {
      const start = kanten.keys().next().value;
      let [x, z] = xz(start), rx = 0, rz = 0;
      const ecken = [];
      let flaecheDoppelt = 0;
      for (;;) {
        const k = nr(x, z), ziele = kanten.get(k);
        if (!ziele) break;
        // An einer Ecke, wo sich zwei Bloecke nur beruehren: zuerst nach links, damit beide zum selben Rand gehoeren.
        let i = 0;
        if (ziele.length > 1) {
          const wert = ([a, b]) => { const dx = a - x, dz = b - z, dreh = rx * dz - rz * dx; return dreh < 0 ? 0 : dreh === 0 ? 1 : 2; };
          i = wert(ziele[1]) < wert(ziele[0]) ? 1 : 0;
        }
        const [a, b] = ziele.splice(i, 1)[0];
        if (!ziele.length) kanten.delete(k);
        const dx = a - x, dz = b - z;
        if (dx !== rx || dz !== rz) ecken.push([x, z]);
        flaecheDoppelt += x * b - a * z;
        x = a; z = b; rx = dx; rz = dz;
      }
      if (Math.abs(flaecheDoppelt) > groesste) { groesste = Math.abs(flaecheDoppelt); beste = ecken; }
    }
    // Die erste Ecke kann mitten auf einer geraden Strecke liegen.
    if (beste.length > 2) {
      const [a, b, c] = [beste[beste.length - 1], beste[0], beste[1]];
      if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) beste.shift();
    }
    return beste;
  }

  // art wie oben. Zurueck: { art: "grundstueck" | "insel", punkte, bloecke } oder { fehler: Satz }.
  async function erkennen(art, x, z) {
    x = Math.floor(x); z = Math.floor(z);
    const hier = await art(x, z);
    if (hier === "wasser") return { fehler: "Da ist Wasser. Klick auf das Land." };
    if (hier === "leer") return { fehler: "Hier ist die Karte noch leer." };
    if (hier !== "rot") {
      const innen = await flaeche(art, x, z, NEBEN4, (a) => a === "land", GRUNDSTUECK);
      const rot = innen?.rand.rot || 0, rand = innen ? Object.values(innen.rand).reduce((a, b) => a + b, 0) : 0;
      if (rand && rot === rand) {
        // Den Rahmen selbst dazunehmen, auch seine Ecken.
        const alle = new Set(innen.zellen);
        for (const n of innen.zellen) {
          const [a, b] = xz(n);
          for (const [dx, dz] of NEBEN8) if (!innen.zellen.has(nr(a + dx, b + dz)) && (await art(a + dx, b + dz)) === "rot") alle.add(nr(a + dx, b + dz));
        }
        return { art: "grundstueck", punkte: umriss(alle), bloecke: alle.size };
      }
    }
    const insel = await flaeche(art, x, z, NEBEN8, (a) => a === "land" || a === "rot", HOECHSTENS);
    if (!insel) return { fehler: "Das ist zu groß für eine Insel. Umrahme das Grundstück mit roter Wolle." };
    return { art: "insel", punkte: umriss(insel.zellen), bloecke: insel.zellen.size };
  }

  // art(x, z) aus den Blockdaten der Karte (S26Bloecke), Kachel um Kachel nachgeladen.
  function ausBloecken(bloecke, dim = "overworld") {
    const kacheln = new Map(), KANTE = 256, E = KANTE * KANTE;
    const lies = (t, x, z) => {
      if (!t) return "leer";
      const i = (z & 255) * KANTE + (x & 255);
      let da = false, wasser = false;
      for (let e = 0; e < 3; e++) {
        const id = t.id[e * E + i];
        if (!id) continue;
        da = true;
        const b = bloecke.block(id);
        if (b.name === "minecraft:red_wool") return "rot";
        if (b.wasser) wasser = true;
      }
      return !da ? "leer" : wasser ? "wasser" : "land";
    };
    return (x, z) => {
      const tx = x >> 8, tz = z >> 8, k = `${tx}_${tz}`, t = kacheln.get(k);
      if (t instanceof Promise) return t.then((d) => lies(d, x, z));
      if (t !== undefined) return lies(t, x, z);
      const laden = bloecke.spalten(dim, tx, tz).then((d) => { kacheln.set(k, d || null); return d || null; });
      kacheln.set(k, laden);
      return laden.then((d) => lies(d, x, z));
    };
  }

  // ---------- Zauberstab (Gebiete, karte/gebiete.js) ----------
  // Dieselben Regeln wie in der Mod (core/Wand.java), Pruefbeispiele in server-karte/test/zauberstab.test.mjs.
  // Stufe 0: derselbe Block, hoechstens eine Stufe Hoehenunterschied; 1: dieselbe Blockfamilie, hoechstens zwei;
  // 2: alles Land bis zum Wasser. zelle(x, z): { block, h, wasser } oder null, oder ein Versprechen darauf.
  const familie = (block) => block.slice(block.indexOf(":") + 1).split("/")[0].replace(/_(stairs|slab|planks|wall|fence|block)$/, "");
  const ECKEN = 400;

  async function zauberstab(zelle, x, z, stufe) {
    x = Math.floor(x); z = Math.floor(z);
    const start = await zelle(x, z);
    if (!start || start.wasser) return null;
    const neben = stufe >= 2 ? NEBEN8 : NEBEN4, grenze = stufe >= 2 ? 1000000 : GRUNDSTUECK;
    const zellen = new Set([nr(x, z)]), stapel = [[x, z, start]];
    while (stapel.length) {
      const [ax, az, von] = stapel.pop();
      for (const [dx, dz] of neben) {
        const nx = ax + dx, nz = az + dz, n = nr(nx, nz);
        if (zellen.has(n)) continue;
        let c = zelle(nx, nz);
        if (c && c.then) c = await c;
        if (!c || c.wasser) continue;
        if (stufe < 2 && (Math.abs(c.h - von.h) > (stufe === 0 ? 1 : 2) || (stufe === 0 ? c.block !== start.block : familie(c.block) !== familie(start.block)))) continue;
        zellen.add(n);
        if (zellen.size > grenze) return null;
        stapel.push([nx, nz, c]);
      }
    }
    return weniger(erste(umriss(zellen)));
  }

  // Ohne ueberfluessige Ecke auf einer Geraden, beginnend bei der noerdlichsten, dann westlichsten.
  function erste(ecken) {
    const aus = [...ecken];
    for (let i = aus.length - 1; i >= 0 && aus.length > 3; i--) {
      const a = aus[(i + aus.length - 1) % aus.length], b = aus[i], c = aus[(i + 1) % aus.length];
      if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) aus.splice(i, 1);
    }
    let f = 0;
    aus.forEach((p, i) => { if (p[1] < aus[f][1] || (p[1] === aus[f][1] && p[0] < aus[f][0])) f = i; });
    return [...aus.slice(f), ...aus.slice(0, f)];
  }

  const abstand = (p, a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
  };
  function duenn(linie, daneben) {
    if (linie.length < 3) return linie;
    let weit = 0, meist = 0;
    for (let i = 1; i < linie.length - 1; i++) {
      const d = abstand(linie[i], linie[0], linie[linie.length - 1]);
      if (d > meist) { meist = d; weit = i; }
    }
    if (meist <= daneben) return [linie[0], linie[linie.length - 1]];
    return [...duenn(linie.slice(0, weit + 1), daneben), ...duenn(linie.slice(weit), daneben).slice(1)];
  }
  // Zu viele Ecken: Zacken bis zu 1, 2, 4 ... Bloecken glaetten.
  function weniger(ecken) {
    let aus = ecken;
    for (let daneben = 1; aus.length > ECKEN; daneben *= 2) {
      let weit = 0;
      ecken.forEach((p, i) => { if (abstand(p, ecken[0], ecken[0]) > abstand(ecken[weit], ecken[0], ecken[0])) weit = i; });
      aus = [...duenn(ecken.slice(0, weit + 1), daneben), ...duenn([...ecken.slice(weit), ecken[0]], daneben).slice(1, -1)];
    }
    return aus;
  }

  // zelle(x, z) aus den Blockdaten der Karte: je Spalte das Oberste (Ebene 0 liegt oben).
  function zellenAus(bloecke, dim = "overworld") {
    const kacheln = new Map(), E = 256 * 256;
    const lies = (t, x, z) => {
      if (!t) return null;
      const i = (z & 255) * 256 + (x & 255);
      for (let e = 0; e < 3; e++) {
        const id = t.id[e * E + i];
        if (!id) continue;
        const b = bloecke.block(id);
        return { block: b.name, h: t.h[e * E + i], wasser: b.wasser };
      }
      return null;
    };
    return (x, z) => {
      const tx = x >> 8, tz = z >> 8, k = `${tx}_${tz}`, t = kacheln.get(k);
      if (t instanceof Promise) return t.then((d) => lies(d, x, z));
      if (t !== undefined) return lies(t, x, z);
      const laden = bloecke.spalten(dim, tx, tz).then((d) => { kacheln.set(k, d || null); return d || null; });
      kacheln.set(k, laden);
      return laden.then((d) => lies(d, x, z));
    };
  }

  global.S26Inselrand = { erkennen, umriss, ausBloecken, zauberstab, zellenAus };
})(typeof window !== "undefined" ? window : globalThis);
