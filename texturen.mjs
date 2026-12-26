// Die Bilder der Bloecke. Der Baukasten bringt nur Farbflaechen mit: Die Texturen gehoeren Mojang und duerfen nicht
// weitergegeben werden. Wer echte Bilder will, erzeugt sie mit "node einrichten.mjs texturen" aus seiner eigenen
// Minecraft-Installation.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateRawSync, inflateSync } from "node:zlib";

export const ZELLE = 32;
const DECKT = 1, WASSER = 2, LAUB = 4;

// ---------- PNG (alle Farbarten, 1 bis 16 Bit, nicht verzahnt; heraus kommt immer 8 Bit RGBA) ----------
const crcTabelle = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTabelle[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function pngLesen(bytes) {
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("kein PNG");
  let o = 8, w = 0, h = 0, tiefe = 8, art = 6, palette = null, durch = null;
  const daten = [];
  while (o < bytes.length) {
    const n = bytes.readUInt32BE(o), name = bytes.toString("latin1", o + 4, o + 8), inhalt = bytes.subarray(o + 8, o + 8 + n);
    if (name === "IHDR") {
      [w, h, tiefe, art] = [inhalt.readUInt32BE(0), inhalt.readUInt32BE(4), inhalt[8], inhalt[9]];
      if (inhalt[12]) throw new Error("verzahntes PNG");
    } else if (name === "PLTE") palette = inhalt;
    else if (name === "tRNS") durch = inhalt;
    else if (name === "IDAT") daten.push(inhalt);
    o += 12 + n;
  }
  const kanaele = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[art];
  const zeile = Math.ceil((w * kanaele * tiefe) / 8), schritt = Math.max(1, (kanaele * tiefe) >> 3);
  const roh = inflateSync(Buffer.concat(daten)), glatt = Buffer.alloc(zeile * h);
  for (let y = 0; y < h; y++) {
    const filter = roh[y * (zeile + 1)], von = y * (zeile + 1) + 1;
    for (let x = 0; x < zeile; x++) {
      const a = x >= schritt ? glatt[y * zeile + x - schritt] : 0, b = y ? glatt[(y - 1) * zeile + x] : 0;
      const c = x >= schritt && y ? glatt[(y - 1) * zeile + x - schritt] : 0;
      let v = roh[von + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      glatt[y * zeile + x] = v & 255;
    }
  }
  const rgba = Buffer.alloc(4 * w * h), max = (1 << Math.min(tiefe, 8)) - 1;
  for (let y = 0; y < h; y++) {
    const wert = (i) => (tiefe === 16 ? glatt[y * zeile + 2 * i] : tiefe === 8 ? glatt[y * zeile + i]
      : (glatt[y * zeile + ((i * tiefe) >> 3)] >> (8 - tiefe - ((i * tiefe) & 7))) & max);
    for (let x = 0; x < w; x++) {
      const i = x * kanaele;
      let r, g, b, a = 255;
      if (art === 3) {
        const p = wert(i);
        [r, g, b] = [palette[3 * p], palette[3 * p + 1], palette[3 * p + 2]];
        if (durch && p < durch.length) a = durch[p];
      } else if (art === 0 || art === 4) {
        r = g = b = Math.round((wert(i) * 255) / max);
        if (art === 4) a = wert(i + 1);
        else if (durch && wert(i) === durch.readUInt16BE(0)) a = 0;
      } else {
        [r, g, b] = [wert(i), wert(i + 1), wert(i + 2)];
        if (art === 6) a = wert(i + 3);
        else if (durch && r === durch[1] && g === durch[3] && b === durch[5]) a = 0;
      }
      rgba.set([r, g, b, a], 4 * (y * w + x));
    }
  }
  return { w, h, rgba };
}

export function pngSchreiben(w, h, rgba) {
  const stueck = (art, inhalt) => {
    const b = Buffer.alloc(12 + inhalt.length);
    b.writeUInt32BE(inhalt.length);
    b.write(art, 4, "latin1");
    inhalt.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + inhalt.length)), 8 + inhalt.length);
    return b;
  };
  const kopf = Buffer.alloc(13);
  kopf.writeUInt32BE(w, 0);
  kopf.writeUInt32BE(h, 4);
  kopf[8] = 8;
  kopf[9] = 6;
  const roh = Buffer.alloc((4 * w + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(roh, y * (4 * w + 1) + 1, y * 4 * w, (y + 1) * 4 * w);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), stueck("IHDR", kopf), stueck("IDAT", deflateSync(roh, { level: 9 })), stueck("IEND", Buffer.alloc(0))]);
}

// ---------- Atlas: Zelle i liegt in Spalte i % cols ----------
const platz = (atlas, cols, i, y) => 4 * (atlas.w * (Math.floor(i / cols) * ZELLE + y) + (i % cols) * ZELLE);
const zelleLesen = (atlas, cols, i) => {
  const b = Buffer.alloc(4 * ZELLE * ZELLE);
  for (let y = 0; y < ZELLE; y++) atlas.rgba.copy(b, 4 * ZELLE * y, platz(atlas, cols, i, y), platz(atlas, cols, i, y) + 4 * ZELLE);
  return b;
};
const zelleSchreiben = (atlas, cols, i, b) => {
  for (let y = 0; y < ZELLE; y++) b.copy(atlas.rgba, platz(atlas, cols, i, y), 4 * ZELLE * y, 4 * ZELLE * (y + 1));
};

function mittel(rgba) {
  let a = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const d = rgba[i + 3];
    a += d;
    r += rgba[i] * d;
    g += rgba[i + 1] * d;
    b += rgba[i + 2] * d;
  }
  return { farbe: a ? [Math.round(r / a), Math.round(g / a), Math.round(b / a)] : [128, 128, 128], deckung: a / 255 / (rgba.length / 4) };
}

// Aus jedem Bild wird eine einfarbige Flaeche: Blöcke, die fast alles verdecken, ganz gefuellt, andere (Pflanzen,
// Fackeln) als mittiges Quadrat so gross wie ihr Anteil. Die Form der Textur geht dabei nicht mit.
export function farbAtlas(atlas, liste, cols) {
  const aus = { w: atlas.w, h: atlas.h, rgba: Buffer.alloc(atlas.rgba.length) };
  liste.forEach(([, flags], i) => {
    const { farbe, deckung } = mittel(zelleLesen(atlas, cols, i)), b = Buffer.alloc(4 * ZELLE * ZELLE);
    const ganz = flags & WASSER || deckung > 0.9;
    const kante = ganz ? ZELLE : deckung ? Math.max(2, Math.round(ZELLE * Math.sqrt(deckung))) : 0;
    const von = (ZELLE - kante) >> 1, a = flags & WASSER ? Math.round(255 * deckung) : 255;
    for (let y = von; y < von + kante; y++) for (let x = von; x < von + kante; x++) b.set([...farbe, a], 4 * (y * ZELLE + x));
    zelleSchreiben(aus, cols, i, b);
  });
  return aus;
}

// ---------- Die Spieldatei (ein ZIP) ----------
function zipLesen(datei) {
  const fd = openSync(datei, "r"), groesse = statSync(datei).size;
  const lies = (von, n) => { const b = Buffer.alloc(n); readSync(fd, b, 0, n, von); return b; };
  const ende = lies(Math.max(0, groesse - 66000), Math.min(groesse, 66000));
  const e = ende.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (e < 0) throw new Error(`${datei} ist keine Spieldatei (.jar)`);
  const verzeichnis = lies(ende.readUInt32LE(e + 16), ende.readUInt32LE(e + 12)), da = new Map();
  for (let o = 0; o + 46 <= verzeichnis.length;) {
    const n = verzeichnis.readUInt16LE(o + 28);
    da.set(verzeichnis.toString("utf8", o + 46, o + 46 + n), [verzeichnis.readUInt32LE(o + 42), verzeichnis.readUInt32LE(o + 20), verzeichnis.readUInt16LE(o + 10)]);
    o += 46 + n + verzeichnis.readUInt16LE(o + 30) + verzeichnis.readUInt16LE(o + 32);
  }
  return {
    holen(name) {
      const eintrag = da.get(name);
      if (!eintrag) return null;
      const [ab, gepackt, art] = eintrag, kopf = lies(ab, 30);
      const roh = lies(ab + 30 + kopf.readUInt16LE(26) + kopf.readUInt16LE(28), gepackt);
      return art ? inflateRawSync(roh) : roh;
    },
    zu: () => closeSync(fd),
  };
}

// Die neueste Version im Ordner des offiziellen Launchers.
export function spielSuchen() {
  const basis = process.platform === "win32" ? join(process.env.APPDATA || homedir(), ".minecraft")
    : process.platform === "darwin" ? join(homedir(), "Library/Application Support/minecraft") : join(homedir(), ".minecraft");
  const ordner = join(basis, "versions");
  if (!existsSync(ordner)) return "";
  const v = readdirSync(ordner).filter((n) => /^\d+(\.\d+)+$/.test(n) && existsSync(join(ordner, n, n + ".jar")))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  return v ? join(ordner, v, v + ".jar") : "";
}

// ---------- Ein Block von oben ----------
const WUNSCH = ["half=bottom", "half=lower", "type=bottom", "shape=straight", "facing=north", "snowy=false", "open=false", "powered=false", "lit=false", "axis=y", "face=floor"];
const ohne = (name) => String(name).replace(/^minecraft:/, "");

function zeichner(zip) {
  const json = new Map(), bilder = new Map();
  const lesen = (pfad) => {
    if (!json.has(pfad)) {
      const roh = zip.holen(pfad);
      json.set(pfad, roh && JSON.parse(roh.toString("utf8")));
    }
    return json.get(pfad);
  };
  const bild = (name) => {
    if (!bilder.has(name)) {
      const roh = zip.holen(`assets/minecraft/textures/${ohne(name)}.png`);
      bilder.set(name, roh && pngLesen(roh));
    }
    return bilder.get(name);
  };
  function modell(name, tiefe = 0) {
    const m = lesen(`assets/minecraft/models/${ohne(name)}.json`);
    if (!m || tiefe > 20) return { textures: {}, elements: null };
    const eltern = m.parent && !m.parent.startsWith("builtin/") ? modell(m.parent, tiefe + 1) : { textures: {}, elements: null };
    return { textures: { ...eltern.textures, ...m.textures }, elements: m.elements || eltern.elements };
  }
  const textur = (m, ref) => {
    for (let i = 0; i < 10 && ref; i++) {
      if (typeof ref === "object") ref = ref.sprite;
      else if (ref.startsWith("#")) ref = m.textures[ref.slice(1)];
      else return ref;
    }
    return null;
  };
  // Welche Modelle der gewoehnliche Zustand eines Blocks zeigt.
  function teile(block) {
    const s = lesen(`assets/minecraft/blockstates/${block}.json`);
    if (!s) return [];
    const eins = (a) => (Array.isArray(a) ? a[0] : a);
    if (s.variants) {
      const punkte = (k) => WUNSCH.filter((w) => k.split(",").includes(w)).length;
      const schluessel = Object.keys(s.variants).sort((a, b) => punkte(b) - punkte(a))[0];
      return [eins(s.variants[schluessel])];
    }
    const immer = s.multipart.filter((p) => !p.when);
    return (immer.length ? immer : s.multipart.slice(0, 1)).map((p) => eins(p.apply));
  }
  return (block) => {
    const ziel = Buffer.alloc(4 * ZELLE * ZELLE);
    let gemalt = false, ersatz = null;
    const punkt = (x, y, quelle, u, v, dreh) => {
      for (let i = 0; i < dreh; i++) [x, y] = [ZELLE - 1 - y, x];
      const k = quelle.w, px = Math.min(k - 1, Math.max(0, Math.floor((u / 16) * k))), py = Math.min(k - 1, Math.max(0, Math.floor((v / 16) * k)));
      const q = 4 * (py * k + px);
      if (quelle.rgba[q + 3] < 8) return;
      quelle.rgba.copy(ziel, 4 * (y * ZELLE + x), q, q + 4);
      gemalt = true;
    };
    const flaeche = (quelle, [x1, z1, x2, z2], [u1, v1, u2, v2], runde, dreh) => {
      const f = ZELLE / 16;
      for (let y = Math.max(0, Math.round(z1 * f)); y < Math.min(ZELLE, Math.round(z2 * f)); y++) {
        for (let x = Math.max(0, Math.round(x1 * f)); x < Math.min(ZELLE, Math.round(x2 * f)); x++) {
          let s = ((x + 0.5) / f - x1) / (x2 - x1), t = ((y + 0.5) / f - z1) / (z2 - z1);
          for (let i = 0; i < runde; i++) [s, t] = [t, 1 - s];
          punkt(x, y, quelle, u1 + s * (u2 - u1), v1 + t * (v2 - v1), dreh);
        }
      }
    };
    for (const teil of teile(block)) {
      const m = modell(teil.model), dreh = (((teil.y || 0) / 90) % 4 + 4) % 4;
      for (const el of [...(m.elements || [])].sort((a, b) => a.to[1] - b.to[1])) {
        const oben = el.faces.up, quelle = oben && bild(textur(m, oben.texture));
        if (quelle) flaeche(quelle, [el.from[0], el.from[2], el.to[0], el.to[2]], oben.uv || [el.from[0], el.from[2], el.to[0], el.to[2]], (oben.rotation || 0) / 90, dreh);
        ersatz ||= Object.values(el.faces).map((f) => textur(m, f.texture)).find(Boolean);
      }
      ersatz ||= textur(m, m.textures.particle);
    }
    // Pflanzen (nur Seitenflaechen), Truhen, Betten und Aehnliches: ihre Textur als Ganzes.
    if (!gemalt && ersatz && bild(ersatz)) flaeche(bild(ersatz), [0, 0, 16, 16], [0, 0, 16, 16], 0, 0);
    return gemalt ? ziel : null;
  };
}

// Loecher in einer Textur, die alles darunter verdeckt, mit ihrer Farbe fuellen (Laub dunkler), wie die Mod.
function fuellen(b, flags) {
  if (!(flags & (DECKT | LAUB))) return b;
  const f = flags & LAUB ? 0.62 : 1, farbe = mittel(b).farbe.map((w) => Math.round(w * f));
  for (let i = 0; i < b.length; i += 4) {
    if (b[i + 3] < 40) b.set(farbe, i);
    b[i + 3] = 255;
  }
  return b;
}

// Malt die Bilder aus der Spieldatei ueber die Farbflaechen. Zustaende ("/v-…") bekommen das Bild ihres Blocks;
// was sich nicht finden laesst, bleibt eine Farbflaeche.
export function atlasAusSpiel(jar, atlasDatei, liste, cols) {
  const zip = zipLesen(jar);
  try {
    const atlas = pngLesen(readFileSync(atlasDatei)), male = zeichner(zip), da = new Map();
    let anzahl = 0;
    liste.forEach(([name, flags], i) => {
      const block = ohne(name).split("/")[0];
      if (!da.has(block)) da.set(block, male(block));
      if (!da.get(block)) return;
      zelleSchreiben(atlas, cols, i, fuellen(Buffer.from(da.get(block)), flags));
      anzahl++;
    });
    if (!anzahl) throw new Error(`In ${jar} stecken keine Blockbilder: bitte die Spieldatei des Clients angeben`);
    return { png: pngSchreiben(atlas.w, atlas.h, atlas.rgba), anzahl };
  } finally {
    zip.zu();
  }
}
