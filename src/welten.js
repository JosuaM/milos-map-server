// Welche Welten auf diese Karte duerfen und in welchen Gebieten. Das bestimmt nur der Betreiber: als Vorgabe in WELTEN (wrangler.jsonc)
// oder auf der Verwaltungsseite (verwaltung.js, "welten_setzen"), was dort steht geht vor. Eine Karte ohne beides nimmt alles an.
//
//   { id, name, praefix, kennung, adressen: ["example.com"], server: ["example.com"], ips: ["1.2.3.4"], entdecken: false,
//     gebiete: [{ name, dim, x1, z1, x2, z2, hoehe? }] }
//
// hoehe: { von, bis } (Y, beide eingeschlossen) ist ein Querschnitt statt der Oberflaeche: Die Mod schaut in diesem Gebiet nur von Y "bis"
//   abwaerts bis "von" und meldet den ersten Block, den sie dort sieht (zum Beispiel eine Basis in einer Hoehle). Das weicht von der
//   ueblichen Regel "nur sichtbare Oberflaeche" ab und kann nur der Betreiber setzen. Fehlt es, gilt die Oberflaeche.
//
// kennung: woran die Mod die Welt hinter der Serveradresse erkennt (im Spiel: /map world). Der Weltname eines Servers ist fuer die
//   Mod nicht sichtbar, nur Spawnpunkt und Welthoehen. Leer heisst: jede Welt dieses Servers, dann zaehlen nur die Gebiete (adressen Pflicht).
// adressen: unter diesen Serveradressen und ihren Unteradressen gilt sie; leer heisst unter jeder.
// entdecken/server/ips: Nur fuer das oeffentliche Verzeichnis GET /entdecken. entdecken=true heisst: Diese Welt darf Spielern mit
//   der Mod vorgeschlagen werden. server sind die oeffentlichen Serveradressen (leer: die adressen), ips die wirklich verbundenen
//   Adressen, die der Besitzer aus seinem Spiel gemeldet hat. Ohne server und ips wird nichts gefunden.
// praefix: leer = die Hauptkarte. Sonst bekommt die Welt eigene Dimensionen auf dem Server ("event_overworld") und mischt sich nicht darunter.
export const DIMS = ["overworld", "nether", "end"];
const GRENZEN = { welten: 30, adressen: 10, gebiete: 60, hoehe: 4096, ips: 20 };

// Prueft eine Liste vom Betreiber. Zurueck: die saubere Liste, oder null.
export function pruefen(liste) {
  if (!Array.isArray(liste) || liste.length > GRENZEN.welten) return null;
  const aus = [], ids = new Set();
  let naechste = 1 + liste.reduce((n, w) => Math.max(n, Number.isSafeInteger(w?.id) ? w.id : 0), 0);
  for (const w of liste) {
    if (!w || typeof w !== "object") return null;
    const id = Number.isSafeInteger(w.id) && w.id > 0 && !ids.has(w.id) ? w.id : naechste++;
    ids.add(id);
    const name = String(w.name ?? "").trim().slice(0, 60), kennung = String(w.kennung ?? "").trim(), praefix = String(w.praefix ?? "");
    if (!name || kennung.length > 120 || !/^[a-z]{0,20}$/.test(praefix)) return null;
    if (!Array.isArray(w.adressen) || w.adressen.length > GRENZEN.adressen || !Array.isArray(w.gebiete) || w.gebiete.length > GRENZEN.gebiete) return null;
    const adressen = [];
    for (const a of w.adressen) {
      const adresse = ohnePort(a);
      if (!adresse || adresse.length > 120 || /[\s/]/.test(adresse)) return null;
      if (!adressen.includes(adresse)) adressen.push(adresse);
    }
    const server = [];
    if (w.server != null) {
      if (!Array.isArray(w.server) || w.server.length > GRENZEN.adressen) return null;
      for (const a of w.server) {
        const adresse = ohnePort(a);
        if (!adresse || adresse.length > 120 || /[\s/]/.test(adresse)) return null;
        if (!server.includes(adresse)) server.push(adresse);
      }
    }
    const ips = [];
    if (w.ips != null) {
      if (!Array.isArray(w.ips) || w.ips.length > GRENZEN.ips) return null;
      for (const a of w.ips) {
        const ip = String(a ?? "").trim().toLowerCase();
        const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
        if (!(v4 && v4.slice(1).every((n) => Number(n) <= 255)) && !(/^[0-9a-f:]{2,64}$/.test(ip) && ip.includes(":"))) return null;
        if (!ips.includes(ip)) ips.push(ip);
      }
    }
    const entdecken = w.entdecken === true;
    // entdecken_aus: der Besitzer hat das Anbieten von Hand abgeschaltet; die Automatik beim Verbinden nimmt es dann nicht wieder auf.
    const entdeckenAus = w.entdecken_aus === true;
    const gebiete = [];
    for (const g of w.gebiete) {
      if (!g || !DIMS.includes(g.dim) || ![g.x1, g.z1, g.x2, g.z2].every((n) => Number.isInteger(n) && Math.abs(n) <= 30000000)) return null;
      let hoehe = null;
      if (g.hoehe != null && g.dim !== "nether") {   // der Nether ist immer die Decke von oben
        const { von, bis } = g.hoehe;
        if (![von, bis].every((n) => Number.isInteger(n) && Math.abs(n) <= GRENZEN.hoehe) || von > bis) return null;
        hoehe = { von, bis };
      }
      gebiete.push({ name: String(g.name ?? "").trim().slice(0, 60), dim: g.dim,
        x1: Math.min(g.x1, g.x2), z1: Math.min(g.z1, g.z2), x2: Math.max(g.x1, g.x2), z2: Math.max(g.z1, g.z2), ...(hoehe ? { hoehe } : {}) });
    }
    if (!kennung && !adressen.length) return null;
    if (entdecken && ![...server, ...adressen, ...ips].length) return null;
    aus.push({ id, name, praefix, kennung, adressen, server, ips, entdecken, ...(entdeckenAus ? { entdecken_aus: true } : {}), gebiete });
  }
  return aus;
}

export const ohnePort = (adresse) => {
  let aus = String(adresse ?? "").trim().toLowerCase();
  if (aus.startsWith("[")) {
    const ende = aus.indexOf("]");
    if (ende > 0) return aus.slice(1, ende);
  }
  const einzelnerDoppelpunkt = aus.indexOf(":") === aus.lastIndexOf(":");
  if (einzelnerDoppelpunkt) aus = aus.replace(/:\d{1,5}$/, "");
  return aus.replace(/\.+$/, "");
};

const passt = (adresse, erlaubt) => adresse === erlaubt || adresse.endsWith("." + erlaubt);

export function serverAdresse(adressen, adresse) {
  const hier = ohnePort(adresse);
  return adressen.reduce((beste, a) => passt(hier, a) && a.length > beste.length ? a : beste, "");
}

export function lobbyEingabe(liste, eingabe) {
  if (typeof eingabe?.adresse !== "string" || eingabe.adresse.length > 120 ||
      typeof eingabe.kennung !== "string" || eingabe.kennung.length > 120 ||
      !/^-?\d+\|-?\d+\|\d+\|-?\d+,-?\d+(?:\|[a-z0-9_.-]+:[a-z0-9_./-]+)?$/.test(eingabe.kennung)) return null;
  const adresse = serverAdresse((liste || []).flatMap(w => w.adressen), eingabe.adresse);
  return adresse ? { adresse, kennung: eingabe.kennung } : null;
}

export function istLobby(lobbys, gemeldet) {
  if (!gemeldet || typeof gemeldet.adresse !== "string" || typeof gemeldet.kennung !== "string") return false;
  const adresse = serverAdresse(Object.keys(lobbys), gemeldet.adresse);
  return !!adresse && lobbys[adresse] === gemeldet.kennung;
}

// Die Welt, in der ein Spieler laut seiner Mod steht, oder null.
// Eine Welt, die ausdruecklich genannt ist, geht vor einer, die "jede Welt dieses Servers" sagt.
export function finden(welten, gemeldet, lobbys = {}) {
  if (!gemeldet || typeof gemeldet !== "object" || istLobby(lobbys, gemeldet)) return null;
  const adresse = ohnePort(gemeldet.adresse);
  const hier = welten.filter((w) => !w.adressen.length || w.adressen.some((a) => passt(adresse, a)));
  return hier.find((w) => w.kennung && w.kennung === gemeldet.kennung) || hier.find((w) => !w.kennung) || null;
}

// Projektflaechen sind Gebiete (objekte: area, art "projekt") und bestimmen, was Besucher sehen: Jede ersetzt das Gebiet der
// Vorgabe oder des Betreibers, das "gebiet" nennt, durch ihre eigene Form. Ist sie fuer Besucher aus, faellt dieses Gebiet weg
// (und alles, was ganz in ihr liegt): Was dort neu kommt, landet dann nur in der geschuetzten Schicht.
export function projektFlaechen(objekte) {
  const aus = [];
  for (const o of objekte) {
    const d = o.daten;
    if (d.art !== "projekt" || !d.bereich) continue;
    const { x1, z1, x2, z2 } = d.bereich;
    // Die Ecken sind Blockecken, Gebiete zaehlen Bloecke einschliesslich.
    aus.push({ welt: o.welt, name: d.name, gebiet: d.gebiet || "", sichtbar: o.sichtbarkeit === "oeffentlich", x1, z1, x2: x2 - 1, z2: z2 - 1 });
  }
  return aus;
}

const inFlaeche = (g, p) => g.x1 >= p.x1 && g.x2 <= p.x2 && g.z1 >= p.z1 && g.z2 <= p.z2;
export function mitProjekten(liste, projekte) {
  if (!liste || !projekte.length) return liste;
  return liste.map((w) => {
    const hier = projekte.filter((p) => p.welt === w.id);
    if (!hier.length) return w;
    // Die Reihenfolge bleibt: Wer ein Gebiet nur uebernimmt, aendert damit nichts (sonst holten alle Mods die Gebiete neu).
    const aus = hier.filter((p) => !p.sichtbar), gebiete = [], gesetzt = new Set();
    const rechteck = (p) => ({ name: p.name, dim: "overworld", x1: p.x1, z1: p.z1, x2: p.x2, z2: p.z2 });
    for (const g of w.gebiete) {
      if (g.dim !== "overworld") { gebiete.push(g); continue; }
      const p = hier.find((x) => x.gebiet && x.gebiet === g.name);
      if (p) {
        if (p.sichtbar && !gesetzt.has(p)) gebiete.push(rechteck(p));
        gesetzt.add(p);
      } else if (!aus.some((x) => inFlaeche(g, x))) gebiete.push(g);
    }
    for (const p of hier) if (p.sichtbar && !gesetzt.has(p)) gebiete.push(rechteck(p));
    // "projekte": Auch wenn alles ausgeschaltet ist, bleibt die Welt eine mit geschuetzter Schicht.
    return { ...w, gebiete, projekte: true };
  });
}

// Die Gebiete, die wirklich gelten (Mod und Server). Die Liste selbst bleibt, wie der Betreiber sie eingetragen hat.
//  - Was in der Vorgabe (WELTEN) steht, gilt immer, auch neben einer eigenen Liste des Betreibers: So kommen neue Karten der Webseite an.
//  - Zu jedem Gebiet der Oberwelt gehoert der Nether darunter (durch 8).
//  - Gebiete werden auf ganze Chunks erweitert. Sonst fehlt am Rand eine halbe Chunk-Reihe. Querschnitte (hoehe) bleiben genau.
export function wirksam(liste, vorgabe, projekte = []) {
  if (!liste) return liste;
  return mitProjekten(liste.map((w) => {
    // Erben darf nur dieselbe Welt: gleiche ID (auch wenn sich ihre Kennung geaendert hat) oder gleiche bzw. offene Kennung.
    // Eine zweite Welt desselben Servers erbt nichts, sonst kaeme ihr Gelaende in den Gebieten der Hauptwelt auf die offene Karte.
    const dazu = (vorgabe || []).filter((v) => v.praefix === w.praefix && v.adressen.some((a) => w.adressen.includes(a)) &&
      (w.id === v.id || !w.kennung || !v.kennung || w.kennung === v.kennung)).flatMap((v) => v.gebiete);
    return { ...w, gebiete: [...w.gebiete, ...dazu] };
  }), projekte).map((w) => {
    const alle = w.gebiete;
    const nether = alle.filter((g) => g.dim === "overworld").map((g) => ({
      name: `${g.name} (Nether)`.slice(0, 60), dim: "nether",
      x1: Math.floor(g.x1 / 8), z1: Math.floor(g.z1 / 8), x2: Math.floor(g.x2 / 8), z2: Math.floor(g.z2 / 8),
    }));
    const schon = new Set(), gebiete = [];
    for (const g of [...alle, ...nether]) {
      const ganz = g.hoehe ? g : { ...g, x1: g.x1 >> 4 << 4, z1: g.z1 >> 4 << 4, x2: g.x2 | 15, z2: g.z2 | 15 };
      const zeichen = [ganz.dim, ganz.x1, ganz.z1, ganz.x2, ganz.z2, ganz.hoehe?.von, ganz.hoehe?.bis].join();
      if (!schon.has(zeichen)) { schon.add(zeichen); gebiete.push(ganz); }
    }
    return { ...w, gebiete };
  });
}

export const darin = (w, dim, x, z) => w.gebiete.some((g) => g.dim === dim && x >= g.x1 && x <= g.x2 && z >= g.z1 && z <= g.z2);
export const chunkDarin = (w, dim, cx, cz) => w.gebiete.some((g) => g.dim === dim && cx * 16 + 15 >= g.x1 && cx * 16 <= g.x2 && cz * 16 + 15 >= g.z1 && cz * 16 <= g.z2);
export const zielDim = (w, dim) => (w.praefix ? `${w.praefix}_${dim}` : dim);
