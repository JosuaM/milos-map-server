// Teil von blockkacheln.js, nur auf der Seite: Zeichen-Helfer, Auftraege, Vorausladen, Live, Gemeinschaftskarte, geschuetzte Schicht.
(() => {
  const K = globalThis.S26Kacheln;
  const {
    KANTE, RAND, SELBST, aufnehmen, basis, dateien, echteDims, entpacken, gkTex, grunddim, gruppenSetzen, gsGlieder,
    gsNeueste, hoehle, holen, laubgrau, leinwand, lochdaten, malen, mittelwerte, ohneAusweisGesperrt, pixeltexturenLeeren,
    slGegenden, staende, toene, vergessen, vorFuer, zellbilder,
  } = K;
  let arbeiter = null, nummer = 0;
  const offen = new Map();
  let rohteile = [];   // die geholten Aenderungspakete, auch fuer Helfer, die erst spaeter starten
  let gemein = [];     // die Teile vom Kartenserver (Gemeinschaftskarte), ebenso
  function helfer() {
    if (arbeiter) return arbeiter;
    arbeiter = [];
    if (!SELBST || !window.Worker || typeof OffscreenCanvas === "undefined") return arbeiter;
    const anzahl = Math.max(1, Math.min(K.grenzen.helfer, (navigator.hardwareConcurrency || 2) - 1));
    const nachreichen = (w) => { for (const stand in staende) w.postMessage({ stand, eintrag: staende[stand] }); };
    for (let i = 0; i < anzahl; i++) {
      const w = new Worker(SELBST);
      w.postMessage({ daten: window.S26_BLOCKS, pfad: new URL(basis(), location.href).href, zahl: anzahl, grenzen: K.grenzen });
      nachreichen(w);
      if (window.S26_AUS) w.postMessage({ aus: window.S26_AUS });
      if (window.S26_VOR) w.postMessage({ vor: window.S26_VOR });
      if (K.gk.e) w.postMessage({ gk: K.gk });
      if (K.gs && !K.geheimAus) w.postMessage({ gs: K.gs });
      if (K.sl) w.postMessage({ sl: K.sl });
      for (const teil of alleTeile()) w.postMessage({ teil });
      w.onmessage = ({ data }) => {
        const ziel = offen.get(data.nr);
        if (!data.noch) offen.delete(data.nr);
        if (ziel) ziel(data);
        else if (data.bild) data.bild.close();
      };
      arbeiter.push(w);
    }
    return arbeiter;
  }

  // ---------- Live: hat die Mod neue Bloecke hochgeladen, werden nur die betroffenen Kacheln neu gezeichnet ----------
  const ebenen = new Set();
  let fragt = false;

  const zeige = (feld, bild) => {
    const g = feld.getContext("2d");
    g.clearRect(0, 0, feld.width, feld.height);
    g.drawImage(bild, 0, 0);
  };

  // Wie sehr die Helfer ausgelastet sind: je einer die Zahl seiner Auftraege (fuer die Messlatte, messung.js).
  const auslastung = new Map(), abgesagte = new Set();
  let abgesagtZahl = 0;
  // Fragt nur: Helfer duerfen erst mit der ersten Kachel starten, sonst bekaeme eine eigene Karte die Daten der Hauptwelt.
  window.S26Ausblenden = (liste) => {
    window.S26_AUS = liste;
    gruppenSetzen(liste);
    for (const w of arbeiter || []) w.postMessage({ aus: liste });   // die Helfer laufen oft schon, bevor die Einstellung da ist
  };
  window.S26Auslastung = () => [arbeiter ? arbeiter.length : 0, [...auslastung.values()].reduce((a, b) => a + b, 0)];
  window.S26Absagen = () => abgesagtZahl;

  function absagen(feld) {
    if (!feld.auftrag) return;
    const [w, nr] = feld.auftrag;
    if (abgesagte.has(nr)) return;
    abgesagte.add(nr);
    abgesagtZahl++;
    w.postMessage({ absage: nr });
  }

  // Leaflet raeumt Kacheln oft erst auf, wenn andere fertig sind. Auftraege ausserhalb des Behalte-Rands
  // werden darum zusaetzlich laufend gestrichen, damit sie neue sichtbare Kacheln nicht aufhalten.
  // Eine Kachel kann wieder gebraucht werden, bevor Leaflet sie abraeumt (hin und gleich zurueck geschoben oder gezoomt):
  // Was fuer sie abgesagt wurde, wird dann nachgeholt, sonst bliebe sie leer oder veraltet.
  function auftraegePflegen() {
    for (const ebene of ebenen) {
      for (const k in ebene._tiles || {}) {
        const eintrag = ebene._tiles[k], feld = eintrag.el;
        if (!eintrag.current) { if (feld.auftrag) absagen(feld); }
        else if (feld.nachholen && !feld.auftrag) {
          feld.nachholen = false;
          auftragen(feld, !!feld.gezeigt);
        }
      }
    }
  }
  setInterval(auftraegePflegen, 250);

  // Was die Helfer auf Vorrat holen, damit das Hineinzoomen nicht darauf wartet. Immer erst, wenn sie eine Sekunde nichts zu tun haben:
  // Nach fester Zeit geholt, nahm es auf langsamem Netz den Kartenbildern die Leitung weg.
  //   texturen: Atlas und Blockliste (ueber 1 MB), sobald die erste Ansicht steht.
  //   formen:   bloecke/modelle.* fuer die raeumliche Ansicht (ueber 800 kB), erst eine Stufe davor: Wer nie so nah geht, laedt sie nie.
  let vorratRuhe = 0, texturenGeholt = false;
  const vorratUhr = setInterval(() => {
    if (!nummer || [...auslastung.values()].some((n) => n)) { vorratRuhe = 0; return; }   // noch nichts bestellt oder noch dabei
    if (++vorratRuhe < 4) return;
    const holenLassen = (vorrat) => { for (const w of arbeiter || []) w.postMessage({ vorrat }); };
    if (!texturenGeholt) {
      texturenGeholt = true;
      vorratRuhe = 0;
      holenLassen("texturen");
    } else if ([...ebenen].some((e) => e._map && e._map.getZoom() >= RAUM_AB - 1.5)) {
      clearInterval(vorratUhr);
      holenLassen("formen");
    }
  }, 250);

  // ---------- Vorausladen: ruhen die Helfer, kommt die Nachbarschaft schon in den Zwischenspeicher des Browsers ----------
  // Fast die ganze Wartezeit einer neuen Kachel ist der Abruf ihrer Daten. Geholt werden nur Dateien mit Version in der
  // Adresse (sie werden also nur einmal geholt), ohne sie auszupacken, mit niedriger Dringlichkeit und insgesamt begrenzt
  // (die Aufrufe am Tag sind es auch). Kacheln des Kartenservers bleiben aussen vor.
  const VORAUS_HOECHSTENS = 300, VORAUS_ZUGLEICH = 3;
  const vorausGeholt = new Set();
  let vorausListe = [], vorausOffen = 0, ruhigeTakte = 0;
  const belegt = () => [...auslastung.values()].reduce((a, b) => a + b, 0);
  // Bildpunkte der Kachel je Bildschirmpunkt. Zwei, auch auf einfachen Bildschirmen: Der Zoom ist stufenlos, und mit nur einem
  // waere die Karte zwischen zwei Stufen unscharf. Ganz nah genuegt einer (dort sind die Texturen selbst nur 32 Punkte gross),
  // ganz weit draussen so viele, wie der Bildschirm wirklich hat: Sonst lud schon das Oeffnen Hunderte grosse Bilder.
  const aufloesung = (punkte) => (punkte >= 32 ? 1 : punkte <= 0.25 ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 2);
  // Welche Kachelstufe zu einem Zoom gehoert: lieber eine feinere verkleinern als eine grobe vergroessern (hoechstens um ein Fuenftel).
  // Zeichnet raum.js nah herangezoomt darueber, genuegt darunter die Stufe davor: Sie steht nur, bis die Netze da sind.
  const kachelstufe = (zoom, hoechste) => Math.min(Math.round(zoom + 0.25), hoechste);
  const flachste = (ebene) => ebene.options.maxNativeZoom;
  const RAUM_AB = 3;   // ab dieser Stufe (8 Bildschirmpunkte je Block) ist die Karte raeumlich

  function vorausPlan(ebene) {
    const map = ebene._map, d = window.S26_BLOCKS, { dim, einheit, meta } = ebene;
    if (!map || ebene.stand || ebene.nacht || ebene.spawn || ebene.raum || !d || d.gemeinsam || !d.dims[dim]) return [];
    const punkte = 2 ** kachelstufe(map.getZoom(), flachste(ebene)) * einheit, s = punkte * aufloesung(punkte);
    const g = map.getBounds(), vor = vorFuer(dim), adressen = [];
    const links = (g.getWest() + meta.x0) / einheit, rechts = (g.getEast() + meta.x0) / einheit;
    const oben = (meta.height + meta.z0 - g.getNorth()) / einheit, unten = (meta.height + meta.z0 - g.getSouth()) / einheit;
    const breite = rechts - links, hoehe = unten - oben;
    // Die Dateien (je kante x kante Bloecke) unter dem Ausschnitt, um rand Bloecke groesser (negativ: nur die Mitte); Mitte zuerst.
    const plaetze = (kante, randX, randZ) => {
      const aus = [], mx = (links + rechts) / 2, mz = (oben + unten) / 2;
      for (let z = Math.floor((oben - randZ) / kante); z * kante < unten + randZ; z++)
        for (let x = Math.floor((links - randX) / kante); x * kante < rechts + randX; x++)
          aus.push([Math.hypot((x + 0.5) * kante - mx, (z + 0.5) * kante - mz), `${x}_${z}`]);
      return aus.sort((a, b) => a[0] - b[0]).map((p) => p[1]);
    };
    const bilder = (namen) => {
      for (const name of namen) {
        const v = d.dims[dim].u[name], neu = vor && vor.u[name];
        if (v && !(neu && neu.f && vor.voll)) adressen.push(`${dim}/u/${name}.webp?v=${v}`);
        if (neu && neu.f) adressen.push(`../vor/${dim}/u/${name}-${neu.f}.webp`);
      }
    };
    const daten = (namen) => {
      for (const name of namen) if (d.dims[dim].t[name]) adressen.push(`${dim}/${name}.bin?v=${d.dims[dim].t[name]}`);
    };
    // Weit draussen nichts auf Vorrat: Geladen wird, was zu sehen ist.
    if (s > 2) daten(plaetze(KANTE, KANTE, KANTE));                        // nah: ein Rand zum Schieben
    else if (s > 0.5) {
      bilder(plaetze(512, 256, 256));
      if (breite <= 2048) daten(plaetze(KANTE, -breite / 4, -hoehe / 4));
    }
    return adressen.map((a) => `${basis()}/${a}`);
  }

  function vorausWeiter() {
    while (vorausOffen < VORAUS_ZUGLEICH && vorausListe.length && vorausGeholt.size < VORAUS_HOECHSTENS && !belegt()) {
      const adresse = vorausListe.shift();
      if (vorausGeholt.has(adresse)) continue;
      vorausGeholt.add(adresse);
      vorausOffen++;
      fetch(adresse, { priority: "low" }).then((r) => r.blob()).catch(() => {}).finally(() => { vorausOffen--; vorausWeiter(); });
    }
  }

  setInterval(() => {
    if (!K.grenzen.voraus || belegt() || document.hidden || (navigator.connection && navigator.connection.saveData)) { ruhigeTakte = 0; return; }
    if (++ruhigeTakte !== 2) return;   // einmal je Ruhephase
    vorausListe = [...ebenen].flatMap(vorausPlan);
    vorausWeiter();
  }, 250);

  // So lange wird gewartet, bis eine Kachel mit einer Luecke (ein Abruf schlug fehl) noch einmal gezeichnet wird.
  const WIEDERHOLEN = [2000, 8000, 30000];

  // Einen Auftrag fuer eine Kachel an ihren Helfer geben. feld.fertig (Leaflet) kommt beim ersten Bild.
  function auftragen(feld, neu) {
    const a = Object.assign({ neu, sonne: K.sonneFuer(feld.malauftrag) }, feld.malauftrag);
    a.nr = ++nummer;
    feld.auftrag = [feld.helfer, a.nr];
    let gemeldetBild = false;
    const t0 = performance.now(), mess = window.S26Mess;
    // Die Marke haengt an der Kachel, die das Paket trifft: So misst genau ihr naechstes Neuzeichnen, auch ein verschobenes.
    const marke = neu ? feld.marke : null;
    if (neu) {
      feld.marke = null;
      clearTimeout(feld.nachlegen);   // dieser Auftrag ersetzt den geplanten Nachversuch
      feld.nachlegen = 0;
    }
    auslastung.set(feld.helfer, (auslastung.get(feld.helfer) || 0) + 1);
    offen.set(a.nr, (antwort) => {
      const weg = abgesagte.has(a.nr) || !!antwort.abgesagt;
      if (antwort.bild) {
        // Ein lueckenhaftes Neuzeichnen ersetzt kein vollstaendiges Bild.
        const zeigen = !weg && !(neu && antwort.luecke && feld.vollstaendig);
        if (zeigen) {
          if (feld.raum) feld.raum(antwort);
          else zeige(feld, antwort.bild);
          feld.gezeigt = true;
          if (!antwort.noch) feld.vollstaendig = !antwort.luecke;
        }
        antwort.bild.close();
        if (zeigen && !gemeldetBild) {
          gemeldetBild = true;
          if (mess) {
            // neu = Neuzeichnung nach einer Aenderung: dort zaehlt der Weg von der Leitung bis hierher.
            if (neu) { if (marke && !marke.gemessen) { marke.gemessen = true; mess.live(performance.now() - marke.t); } }
            else if (!a.nacht && !a.spawn && !a.raum) mess.kachel(a.z, performance.now() - t0, !!a.fern);
          }
        }
      }
      if (!weg && antwort.fehler && !feld.wartet) feld.wartet = setTimeout(() => { feld.wartet = 0; if (feld.isConnected !== false) neuZeichnen(feld); }, 3000);
      if (!weg && !antwort.fehler && !antwort.noch) {
        if (!antwort.luecke) feld.versuche = 0;
        else if (!feld.nachlegen && (feld.versuche || 0) < WIEDERHOLEN.length) {
          feld.nachlegen = setTimeout(() => { feld.nachlegen = 0; if (feld.isConnected !== false) neuZeichnen(feld); }, WIEDERHOLEN[feld.versuche || 0]);
          feld.versuche = (feld.versuche || 0) + 1;
        }
      }
      if (!weg && feld.fertig) {
        const fertig = feld.fertig;
        feld.fertig = null;
        fertig(antwort.fehler ? new Error(antwort.fehler) : null, feld);
      }
      if (antwort.noch) return;
      if (!weg && antwort.dauern && mess && mess.kachelDetail) {
        const detail = Object.assign({ z: a.z, fern: !!a.fern, neu, gesamt: performance.now() - t0 }, antwort.dauern);
        detail.rueckweg = Date.now() - detail.gesendet;
        delete detail.angefangen;
        delete detail.gesendet;
        mess.kachelDetail(detail);
      }
      auslastung.set(feld.helfer, (auslastung.get(feld.helfer) || 1) - 1);
      abgesagte.delete(a.nr);
      feld.auftrag = null;
      if (weg) feld.nachholen = true;   // wird nur ausgefuehrt, wenn die Kachel doch wieder gebraucht wird
      else if (feld.nochmal) {
        feld.nochmal = false;
        clearTimeout(feld.wartet);
        // Weite Bilder kosten viel: nicht bei jeder einzelnen Meldung.
        feld.wartet = setTimeout(() => { feld.wartet = 0; neuZeichnen(feld); }, a.fern ? 4000 : 250);
      }
    });
    a.geschickt = Date.now();
    feld.helfer.postMessage(a);
  }

  // Eine Kachel im Hintergrund neu zeichnen; das alte Bild bleibt stehen, bis das neue fertig ist (kein Flackern).
  function neuZeichnen(feld) {
    if (!helfer().length) {
      const a = Object.assign({}, feld.malauftrag), c = leinwand(a.breite);
      return void malen(c.getContext("2d"), a).then(() => zeige(feld, c), () => {});
    }
    if (feld.auftrag) { feld.nochmal = true; return; }
    if (!feld.wartet) auftragen(feld, true);
  }

  function betroffen(a, neu) {
    const kante = a.fern ? 512 : KANTE, rand = a.fern ? 0 : RAND, dim = grunddim(a.dim), liste = neu[dim] && neu[dim][a.fern && dim === a.dim ? "u" : "t"];
    if (!liste) return false;
    for (let z = Math.floor((a.bz0 - rand) / kante); z * kante < a.bz0 + a.anzahl + rand; z++)
      for (let x = Math.floor((a.bx0 - rand) / kante); x * kante < a.bx0 + a.anzahl + rand; x++)
        if (liste.has(`${x}_${z}`)) return true;
    return false;
  }

  async function pruefen() {
    if (fragt || document.hidden || !ebenen.size || !window.S26_BLOCKS || window.S26_BLOCKS.gemeinsam) return;
    fragt = true;
    try {
      const antwort = await fetch(`${basis()}/index.js`, { cache: "no-store" });
      if (!antwort.ok) return;
      const text = await antwort.text();
      const d = JSON.parse(text.slice(text.indexOf("= ") + 2).split(";\n")[0]);
      const alt = window.S26_BLOCKS;
      if (!d.dims || d.v === alt.v) return;
      const neu = {};
      for (const dim in d.dims) {
        neu[dim] = {};
        for (const art of ["t", "u"]) {
          const vorher = (alt.dims[dim] && alt.dims[dim][art]) || {};
          neu[dim][art] = new Set(Object.keys(d.dims[dim][art]).filter((k) => vorher[k] !== d.dims[dim][art][k]));
        }
      }
      if (d.atlas !== alt.atlas) { K.atlas = null; toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); }
      zellbilder.clear();
      window.S26_BLOCKS = d;
      for (const w of helfer()) w.postMessage({ daten: d, pfad: new URL(basis(), location.href).href });
      for (const ebene of ebenen) {
        if (ebene.stand) continue;   // ein alter Stand aendert sich nicht
        for (const k in ebene._tiles) {
          const feld = ebene._tiles[k].el;
          if (feld.malauftrag && betroffen(feld.malauftrag, neu)) neuZeichnen(feld);
        }
      }
      window.dispatchEvent(new CustomEvent("s26-bloecke", { detail: d }));
    } catch (e) {
      // kein Netz: beim naechsten Mal wieder
    } finally {
      fragt = false;
    }
  }
  setInterval(pruefen, 300000);
  document.addEventListener("visibilitychange", pruefen);

  // Aenderungspakete holen. kopf.json ist winzig und nennt die Pakete; jedes Paket wird nur einmal geladen.
  // Nachgesehen wird nur, solange die Karte zu sehen ist: alle 4 s waehrend gebaut wird, sonst seltener (die Abfragen am Tag sind begrenzt).
  let kopfStand = { e: 0, bis: 0, t: 0 }, liveFragt = false, liveUhr = 0, benutzt = Date.now();
  for (const art of ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"]) {
    window.addEventListener(art, () => { benutzt = Date.now(); }, { passive: true, capture: true });
  }

  // zellen: Dimension -> Chunks "cx_cz". Jeder Name wird nur einmal zerlegt: Beim Oeffnen koennen es ueber hunderttausend sein, und sie
  // je Kachel neu zu zerlegen hielte die Seite spuerbar an.
  function betroffeneNeu(zellen, marke) {
    const zerlegt = new Map();   // Dimension -> [cx, cz, cx, cz, …]
    const chunks = (dim) => {
      let aus = zerlegt.get(dim);
      if (!aus) {
        zerlegt.set(dim, (aus = []));
        for (const name of zellen[dim] || []) {
          const [cx, cz] = name.split("_");
          aus.push(Number(cx), Number(cz));
        }
      }
      return aus;
    };
    for (const ebene of ebenen) {
      if (ebene.stand) continue;
      for (const k in ebene._tiles) {
        const feld = ebene._tiles[k].el, a = feld.malauftrag;
        if (!a) continue;
        const rand = a.fern ? 0 : RAND, x0 = a.bx0 - rand, x1 = a.bx0 + a.anzahl + rand, z0 = a.bz0 - rand, z1 = a.bz0 + a.anzahl + rand;
        const trifft = echteDims(a.dim).some((dim) => {
          const c = chunks(dim);
          for (let i = 0; i < c.length; i += 2) if (c[i] * 16 < x1 && c[i] * 16 + 16 > x0 && c[i + 1] * 16 < z1 && c[i + 1] * 16 + 16 > z0) return true;
          return false;
        });
        if (!trifft) continue;
        if (marke) feld.marke = marke;
        neuZeichnen(feld);
      }
    }
  }

  async function kopfAnwenden(kopf) {
    if (kopf.v > (window.S26_BLOCKS.v || 0)) await pruefen();
    const gilt = kopf.p.length > 0 && kopf.v === (window.S26_BLOCKS.v || 0);
    const zellen = {};
    if ((!gilt || kopf.e !== kopfStand.e) && rohteile.length) {
      for (const dim in K.ueber.zellen) zellen[dim] = new Set(K.ueber.zellen[dim].keys());
      rohteile = [];
      kopfStand.bis = 0;
      neuAufbauen();
    }
    if (kopf.e !== kopfStand.e) kopfStand.bis = 0;
    kopfStand.e = kopf.e;
    kopfStand.t = kopf.t;
    kopfStand.pakete = kopf.p.length;
    if (gilt) {
      const fehlen = kopf.p.filter(([, bis]) => bis > kopfStand.bis).sort((a, b) => a[1] - b[1]);
      const geholt = await Promise.all(fehlen.map(async ([von, bis]) => {
        const antwort = await fetch(`${liveBasis()}/${kopf.e}-${von}-${bis}.bin`);
        if (!antwort.ok) throw new Error(`Paket ${bis} fehlt noch`);
        return new Response(antwort.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      }));
      geholt.forEach((teil, i) => {
        rohteile.push(teil);
        for (const w of helfer()) w.postMessage({ teil });
        const neu = aufnehmen(teil);
        for (const dim in neu) {
          zellen[dim] = zellen[dim] || new Set();
          for (const z of neu[dim]) zellen[dim].add(z);
        }
        kopfStand.bis = fehlen[i][1];
      });
    }
    if (Object.keys(zellen).length) betroffeneNeu(zellen);
  }

  // Alle geltenden Aenderungspakete in der Reihenfolge, in der sie uebereinander liegen.
  const alleTeile = () => rohteile.concat(gemein.map((t) => t.teil), K.geheimAus ? [] : K.geheim.map((t) => t.teil));

  // Alles Ueberlagerte wegwerfen und aus dem aufbauen, was noch gilt.
  function neuAufbauen() {
    vergessen();
    for (const w of helfer()) w.postMessage({ vergessen: true });
    for (const teil of alleTeile()) {
      for (const w of helfer()) w.postMessage({ teil });
      aufnehmen(teil);
    }
  }

  const liveBasis = () => basis().replace(/\/daten\/?$/, "/live");

  async function livePruefen() {
    clearTimeout(liveUhr);
    if (liveFragt) return;
    let warten = 5000;
    const zuSehen = !document.hidden && window.S26_BLOCKS && !window.S26_BLOCKS.gemeinsam && window.DecompressionStream && [...ebenen].some((e) => !e.stand);
    if (zuSehen && basis().startsWith("/kacheln/")) {
      liveFragt = true;
      try {
        const antwort = await fetch(`${liveBasis()}/kopf.json`, { cache: "no-store" });
        if (antwort.ok) await kopfAnwenden(await antwort.json());
      } catch (e) {
        // kein Netz oder ein Paket ist noch unterwegs: beim naechsten Mal wieder
      } finally {
        liveFragt = false;
      }
      const ruhe = Date.now() - benutzt, gebaut = Date.now() / 1000 - kopfStand.t < 600;
      warten = gebaut ? (ruhe < 1800000 ? 4000 : 30000) : ruhe < 300000 ? 10000 : 60000;
      // Aenderungen kommen laengst ueber den Kartenserver. Liegt hier kein Paket, genuegt seltenes Nachsehen.
      if (!kopfStand.pakete) warten = 300000;
    }
    liveUhr = setTimeout(livePruefen, warten);
  }
  livePruefen();
  document.addEventListener("visibilitychange", livePruefen);

  // ---------- Gemeinschaftskarte: Aenderungen vieler Spieler, vom Kartenserver sofort geschoben (server-karte/) ----------
  // Nur auf Seiten, die window.S26_GEMEINSCHAFT = "wss://<server>/<karte>/" setzen. Eine offene Leitung statt Nachfragen.
  K.leitung = null; let leitungUhr = 0; let leitungWeg = 0; let leitungPause = 1000;
  let gemeinE = 0, gemeinR = 0, gemeinNr = 0, gemeinKette = Promise.resolve(), schmutz = null;
  // Wann die letzte Aenderung von der Leitung kam: daraus misst messung.js die Zeit bis zur sichtbaren Kachel.
  // Erst nach dem "stand"-Zeichen der Leitung: was vorher kommt, ist der nachgeholte Bestand, keine live-Aenderung.
  // pingGeschickt misst nur den Hin- und Rueckweg der Leitung; ohne ?messung wird er nicht ausgewertet.
  // schmutzSeit: Empfang des ersten Pakets im laufenden Buendel (nur live, sichtbare Seite).
  let schmutzSeit = 0, liveBereit = false, pingGeschickt = 0;

  // Beim Oeffnen kommen viele Teile auf einmal: die Kacheln danach nur einmal neu zeichnen.
  function baldZeichnen(zellen, seit) {
    if (seit && !schmutzSeit) schmutzSeit = seit;
    if (!schmutz) {
      schmutz = {};
      setTimeout(() => {
        const z = schmutz, seitDann = schmutzSeit;
        schmutz = null;
        schmutzSeit = 0;
        betroffeneNeu(z, seitDann ? { t: seitDann } : null);
      }, 20);
    }
    for (const dim in zellen) {
      schmutz[dim] = schmutz[dim] || new Set();
      for (const zelle of zellen[dim]) schmutz[dim].add(zelle);
    }
  }

  // e, r, b, k vom Kartenserver: Teile bis b sind eingebaut und stecken in den Kacheln k. Eine neue e oder ein neues r (der Betreiber
  // hat etwas zurueckgenommen oder ausgeblendet) heisst: alles von vorher ist weg.
  function kachelStandSenden() {
    const dims = {};
    for (const [dim, tiles] of Object.entries(K.gk.dims || {})) dims[dim] = Object.assign({}, tiles);
    for (const [dim, tiles] of Object.entries(K.ueber.dims || {})) {
      dims[dim] = dims[dim] || {};
      for (const name of tiles.keys()) dims[dim][name] = 1;
    }
    window.dispatchEvent(new CustomEvent("s26-kacheln-stand", { detail: { dims } }));
  }
  function gemeinStand(m) {
    const neueE = m.e !== gemeinE || (m.r || 0) !== gemeinR;
    if (neueE) {
      gemeinE = m.e; gemeinR = m.r || 0; gemeinNr = 0;
      saeulenHolenBald();   // auch die Saeulen von vorher koennen weg sein
    }
    const zellen = {};
    const kachel = (dim, name) => {
      const [tx, tz] = name.split("_").map(Number), z = (zellen[dim] = zellen[dim] || new Set());
      for (let cz = tz * 16; cz <= tz * 16 + 16; cz++) for (let cx = tx * 16; cx <= tx * 16 + 16; cx++) z.add(`${cx}_${cz}`);
    };
    const dims = {};
    for (const dim in K.gk.dims) {
      if (!neueE) dims[dim] = Object.assign({}, K.gk.dims[dim]);
      else for (const name in K.gk.dims[dim]) kachel(dim, name);
    }
    let anders = neueE;
    for (const dim in m.k || {}) {
      dims[dim] = dims[dim] || {};
      for (const name in m.k[dim]) {
        if (dims[dim][name] === m.k[dim][name]) continue;
        dims[dim][name] = m.k[dim][name];
        kachel(dim, name);
        anders = true;
      }
    }
    if (anders) {
      if (neueE) { gkTex.clear(); toene.clear(); pixeltexturenLeeren(); mittelwerte.clear(); laubgrau.clear(); lochdaten.clear(); zellbilder.clear(); }
      K.gk = { adresse: window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "kachel/", e: m.e, r: m.r || 0, dims, ...(K.zuAusweis ? { ausweis: K.zuAusweis } : {}) };
      for (const w of helfer()) w.postMessage({ gk: K.gk });
    }
    // Die Oberflaeche kann damit ihren Startausschnitt aus den wirklich vorhandenen Kacheln ableiten.
    // Das ist insbesondere fuer Event-Karten wichtig: die erlaubten Gebiete koennen sehr viel groesser
    // sein als der bisher erkundete Bereich.
    kachelStandSenden();
    const bleiben = neueE ? [] : gemein.filter((t) => t.nr > (m.b || 0));
    if (neueE || bleiben.length !== gemein.length) {
      for (const dim in K.ueber.zellen) {
        zellen[dim] = zellen[dim] || new Set();
        for (const zelle of K.ueber.zellen[dim].keys()) zellen[dim].add(zelle);
      }
      gemein = bleiben;
      neuAufbauen();
      kachelStandSenden();
    }
    gemeinNr = Math.max(gemeinNr, m.b || 0);
    if (Object.keys(zellen).length) baldZeichnen(zellen);
  }

  function gemeinPost(daten) {
    if (typeof daten === "string") {
      if (daten === "pong") {
        if (pingGeschickt && window.S26Mess && window.S26Mess.netz) window.S26Mess.netz(performance.now() - pingGeschickt);
        return;
      }
      const m = JSON.parse(daten);
      if (m.orte) spielerMelden(m.orte, m.alter);
      if (m.objektStand || m.objektNeu) objekteMelden(m);
      if (m.saeulen) saeulenMelden(m.saeulen);
      if (m.stand !== undefined) liveBereit = true;
      if (!m.e) return;
      gemeinKette = gemeinKette.then(() => gemeinStand(m)).catch((e) => console.warn("Gemeinschaftskarte:", e));
      return;
    }
    const nr = new DataView(daten).getUint32(0, true);
    // Verdeckte Seiten zeichnen verspaetet, und eine nie gezeigte Aenderung soll die naechsten nicht blockieren.
    const seit = liveBereit && !document.hidden ? performance.now() : 0;
    gemeinKette = gemeinKette.then(async () => {
      const teil = await new Response(new Response(daten.slice(4)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      for (const w of helfer()) w.postMessage({ teil });
      gemein.push({ nr, teil });
      baldZeichnen(aufnehmen(teil), seit);
      gemeinNr = nr;
      kachelStandSenden();
    }).catch((e) => console.warn("Gemeinschaftskarte:", e));
  }

  // ---------- Blocksaeulen: welche Gegenden es in welchem Stand gibt ----------
  // Einmal geholt, danach melden beide Leitungen das Neue. Angemeldet kommen Raeume und Hoehlen dazu.
  let slLauf = 0, slUhr = 0;
  function saeulenSetzen(neu) {
    const alt = (K.sl && K.sl.dims) || {}, dims = (neu && neu.dims) || {}, anders = {};
    for (const dim of new Set([...Object.keys(alt), ...Object.keys(dims)])) {
      for (const name of new Set([...Object.keys(alt[dim] || {}), ...Object.keys(dims[dim] || {})])) {
        if (String((alt[dim] || {})[name]) !== String((dims[dim] || {})[name])) (anders[dim] = anders[dim] || []).push(name.split("_").map(Number));
      }
    }
    K.sl = neu;
    for (const w of arbeiter || []) w.postMessage({ sl: K.sl });
    for (const ebene of ebenen) {
      if (ebene.stand || !(ebene.raum || hoehle(ebene.dim))) continue;
      const gegenden = anders[grunddim(ebene.dim)];
      if (!gegenden) continue;
      for (const k in ebene._tiles) {
        const feld = ebene._tiles[k].el, a = feld.malauftrag;
        if (a && !a.nacht && !a.spawn && gegenden.some(([x, z]) => x * 128 < a.bx0 + a.anzahl && x * 128 + 128 > a.bx0 && z * 128 < a.bz0 + a.anzahl && z * 128 + 128 > a.bz0)) neuZeichnen(feld);
      }
    }
  }
  function saeulenHolenBald() {
    clearTimeout(slUhr);
    slUhr = setTimeout(async () => {
      if (!window.S26_GEMEINSCHAFT || ohneAusweisGesperrt()) return;
      const lauf = ++slLauf, ausweis = (K.gs && !K.geheimAus && K.gsAusweis) || K.zuAusweis || "", adresse = window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "saeulen";
      try {
        const a = await holen(adresse, { cache: "no-store", ...(ausweis ? { headers: { Authorization: "Bearer " + ausweis } } : {}) });
        if (a.status === 429 || a.status >= 500) throw new Error("spaeter");
        const d = a.ok ? await a.json() : { r: {} };   // ein aelterer Kartenserver kennt keine Saeulen
        if (lauf === slLauf) saeulenSetzen({ adresse: adresse + "/", ausweis, dims: d.r || {} });
      } catch (e) {
        if (lauf === slLauf) slUhr = setTimeout(saeulenHolenBald, 20000);
      }
    }, 100);
  }
  function saeulenMelden(neu) {
    if (!K.sl) return;
    const dims = { ...K.sl.dims };
    for (const dim in neu) {
      dims[dim] = { ...dims[dim] };
      for (const name in neu[dim]) {
        const [a, i] = neu[dim][name], alt = dims[dim][name] || [0, 0];
        dims[dim][name] = [a || alt[0], K.gs && !K.geheimAus ? i || alt[1] : 0];   // die oeffentliche Leitung nennt innen immer 0
      }
    }
    saeulenSetzen({ ...K.sl, dims });
  }

  // ---------- Geschuetzte Schicht: Bestand und Teile vom Kanal "mitglieder" ----------
  // Sofort aus Speicher und Bild: Helfer beenden, Zwischenspeicher leeren, alle Kacheln neu anlegen.
  function geheimAusraeumen() {
    const alte = arbeiter || [];
    arbeiter = null;
    for (const w of alte) w.terminate();
    offen.clear();
    dateien.clear(); gsGlieder.clear(); gsNeueste.clear();
    vergessen();
    for (const teil of alleTeile()) aufnehmen(teil);
    slGegenden.clear();
    if (K.sl) K.sl = { ...K.sl, ausweis: "", dims: Object.fromEntries(Object.entries(K.sl.dims).map(([d, r]) => [d, Object.fromEntries(Object.entries(r).map(([n, [a]]) => [n, [a, 0]]))])) };
    saeulenHolenBald();
    for (const ebene of ebenen) ebene.redraw();
    for (const w of alte) auslastung.delete(w);
    abgesagte.clear();
    kachelStandSenden();
  }
  // Nach dem Zurueckholen (ALT+TAB, anderer Reiter) hat der Browser manchmal den Bildspeicher verworfen: Kacheln stehen
  // als graues Gesprenkel da, und ein Zeichenhelfer antwortet nicht mehr. Dann alles frisch: neue Helfer, neu zeichnen.
  let wegSeit = 0, frischUhr = 0;
  function frischZeichnen() {
    frischUhr = 0;
    if (document.hidden) return;
    const alte = arbeiter || [];
    arbeiter = null;
    for (const w of alte) { w.terminate(); auslastung.delete(w); }
    offen.clear();
    dateien.clear();
    vergessen();
    for (const teil of alleTeile()) aufnehmen(teil);
    for (const ebene of ebenen) ebene.redraw();
    abgesagte.clear();   // erst danach: das Abraeumen der alten Kacheln sagt noch Auftraege der beendeten Helfer ab
  }
  const frischBald = () => { frischUhr ||= setTimeout(frischZeichnen, 200); };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) wegSeit = Date.now();
    else if (wegSeit && Date.now() - wegSeit > 20000) { wegSeit = 0; frischBald(); }
  });

  const gsSenden = () => { if (!K.geheimAus) for (const w of arbeiter || []) w.postMessage({ gs: K.gs }); };

  function geheimStand(m) {
    if (K.gs && (m.e !== K.gs.e || (m.r || 0) !== K.gs.r)) { K.gs = null; K.geheim = []; geheimAusraeumen(); }
    if (!K.gs) saeulenHolenBald();
    const zellen = {}, dims = {};
    for (const dim in K.gs?.dims) dims[dim] = Object.assign({}, K.gs.dims[dim]);
    for (const dim in m.k || {}) {
      dims[dim] = dims[dim] || {};
      for (const name in m.k[dim]) {
        if (dims[dim][name] === m.k[dim][name]) continue;
        dims[dim][name] = m.k[dim][name];
        const [tx, tz] = name.split("_").map(Number), z = (zellen[dim] = zellen[dim] || new Set());
        for (let cz = tz * 16; cz <= tz * 16 + 16; cz++) for (let cx = tx * 16; cx <= tx * 16 + 16; cx++) z.add(`${cx}_${cz}`);
      }
    }
    K.gs = { adresse: window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "geschuetzt/kachel/", ausweis: K.gsAusweis, e: m.e, r: m.r || 0, dims };
    gsSenden();
    geheimMelden();
    const bleiben = K.geheim.filter((t) => t.nr > (m.b || 0));
    if (bleiben.length !== K.geheim.length) {
      for (const dim in K.ueber.zellen) {
        zellen[dim] = zellen[dim] || new Set();
        for (const zelle of K.ueber.zellen[dim].keys()) zellen[dim].add(zelle);
      }
      K.geheim = bleiben;
      neuAufbauen();
    }
    if (!K.geheimAus && Object.keys(zellen).length) baldZeichnen(zellen);
  }

  // Nacheinander wie die oeffentlichen Nachrichten; was vor dem Abmelden ankam, wird danach nicht mehr eingetragen.
  function geheimReihe(tun) {
    const lauf = K.geheimLauf;
    gemeinKette = gemeinKette.then(() => lauf === K.geheimLauf && tun(lauf)).catch((e) => console.warn("Geschuetzte Karte:", e));
  }
  const geheimMelden = () => window.dispatchEvent(new Event("s26geschuetzt"));
  const geschuetzteSchicht = {
    da: () => !!K.gs && !K.geheimAus,
    ausweis(t) { K.gsAusweis = t; if (K.gs) { K.gs = { ...K.gs, ausweis: t }; gsSenden(); if (K.sl && !K.geheimAus) { K.sl = { ...K.sl, ausweis: t }; for (const w of arbeiter || []) w.postMessage({ sl: K.sl }); } } },
    saeulen(m) { if (K.gs && !K.geheimAus) saeulenMelden(m); },
    stand(m) { geheimReihe(() => geheimStand(m)); },
    teil(nr, roh) {
      geheimReihe(async (lauf) => {
        const teil = await entpacken(roh);
        if (lauf !== K.geheimLauf) return;
        K.geheim.push({ nr, teil });
        if (K.geheimAus) return;
        for (const w of helfer()) w.postMessage({ teil });
        baldZeichnen(aufnehmen(teil));
      });
    },
    // Sicht "Oeffentlich": nicht zeigen, aber behalten.
    zeigen(an) {
      if (K.geheimAus === !an) return;
      K.geheimAus = !an;
      if (K.gs || K.geheim.length) geheimAusraeumen();
      geheimMelden();
    },
    // Abmelden, Rechtewechsel, Verbindungsende.
    weg() {
      K.geheimLauf++;
      K.gsAusweis = "";
      if (!K.gs && !K.geheim.length) return;
      K.gs = null;
      K.geheim = [];
      geheimAusraeumen();
      geheimMelden();
    },
  };

  // Wo die Spieler mit der Mod gerade sind ([[Name, Dimension, x, z], ...]): Wer das zeigen will, hoert auf "s26orte".
  // orte.alter[i]: vor wie vielen Millisekunden Eintrag i gemeldet wurde (zum Zwischenrechnen, kartenmodul.js).
  // Angemeldet liefert der Kanal "mitglieder" die volle Liste (karte/verbindung.js); dann bleibt die oeffentliche nur gemerkt.
  const spielerMelden = (orte, alter) => {
    window.S26_ORTE_OEFFENTLICH = Object.assign(orte, { alter });
    if (!window.S26_ORTE_VORRANG) window.dispatchEvent(new CustomEvent("s26orte", { detail: orte }));
  };
  // Oeffentliche Objekte (Wegpunkte, Aufgaben): nur, wenn eine Ebene sie verlangt (window.S26_OBJEKTE).
  const objekteMelden = (detail) => window.dispatchEvent(new CustomEvent("s26objekte", { detail }));

  // Kommt die Leitung nicht zustande (Kartenserver voll oder gestoert), zeigt die Seite den zuletzt fertig abgelegten Stand
  // (server-karte/src/kopie.js). Die Leitung versucht es weiter; steht sie, laeuft alles wieder live.
  let ersatzGeholt = false;
  async function ersatzStand() {
    if (gemeinE || ersatzGeholt || ohneAusweisGesperrt()) return;
    ersatzGeholt = true;
    try {
      const a = await holen(window.S26_GEMEINSCHAFT.replace(/^ws/, "http") + "stand", { cache: "no-store" });
      if (!a.ok) throw new Error(a.status);
      const m = await a.json();
      if (!gemeinE && m.e) gemeinKette = gemeinKette.then(() => gemeinStand(m)).catch((e) => console.warn("Gemeinschaftskarte:", e));
    } catch (e) {
      ersatzGeholt = false;   // beim naechsten Abbruch noch einmal
    }
  }

  function leitungAuf() {
    const frage = [gemeinE ? `ab=${gemeinE}.${gemeinNr}.${gemeinR}` : "", window.S26_OBJEKTE ? "objekte=1" : ""].filter(Boolean).join("&");
    // Der Ausweis steht nie in der Adresse: Er geht als Unterprotokoll mit.
    const ws = (K.leitung = new WebSocket(window.S26_GEMEINSCHAFT + "zusehen" + (frage ? "?" + frage : ""), K.zuAusweis ? ["ausweis", K.zuAusweis] : []));
    objekteMelden({ neu: true });   // der naechste Objektstand ersetzt den alten
    const seit = Date.now();
    liveBereit = false;   // nach dem Neuverbinden kommt erst wieder Nachgeholtes
    let puls = 0, antwortUhr = 0;
    const ende = () => {
      clearInterval(puls);
      clearTimeout(antwortUhr);
      if (K.leitung !== ws) return;
      K.leitung = null;
      spielerMelden([]);
      ersatzStand();
      leitungPause = Date.now() - seit > 30000 ? 1000 : Math.min(120000, leitungPause * 2);
      clearTimeout(leitungUhr);
      leitungUhr = setTimeout(leitungPruefen, leitungPause + Math.random() * 1000);
    };
    ws.binaryType = "arraybuffer";
    // Kommt auf "ping" nichts zurueck (Netz gewechselt, Rechner geschlafen), ist die Leitung tot: neu verbinden.
    ws.onopen = () => {
      saeulenHolenBald();
      const ping = (frist = 20000) => {
        if (ws.readyState !== 1) return;
        pingGeschickt = performance.now();
        ws.send("ping");
        clearTimeout(antwortUhr);
        antwortUhr = setTimeout(() => { ende(); ws.close(); }, frist);
      };
      ws.probe = () => ping(6000);
      // Fuer ?messung sofort eine Netzprobe; sonst bleibt es beim bisherigen 50-s-Puls.
      if (window.S26Mess) ping();
      puls = setInterval(() => ping(), 50000);
    };
    ws.onmessage = ({ data }) => { clearTimeout(antwortUhr); if (K.leitung === ws) gemeinPost(data); };
    ws.onclose = ende;
  }

  function leitungPruefen() {
    clearTimeout(leitungUhr);
    if (!window.S26_GEMEINSCHAFT || !window.DecompressionStream || !window.WebSocket || ohneAusweisGesperrt()) return;
    if (!document.hidden && window.S26_BLOCKS && [...ebenen].some((e) => !e.stand)) {
      clearTimeout(leitungWeg);
      leitungWeg = 0;
      if (!K.leitung) leitungAuf();
    } else if (K.leitung && !leitungWeg) {
      // Niemand sieht hin: nach einer Minute auflegen.
      leitungWeg = setTimeout(() => {
        const ws = K.leitung;
        leitungWeg = 0;
        K.leitung = null;
        spielerMelden([]);
        if (ws) ws.close();
      }, 60000);
    }
  }
  document.addEventListener("visibilitychange", leitungPruefen);
  // Zurueck auf der Seite oder in einem anderen Netz: gleich fragen, ob die Leitung noch lebt, nicht erst beim naechsten Puls.
  const leitungProbe = () => { if (!document.hidden && K.leitung && K.leitung.probe) K.leitung.probe(); };
  document.addEventListener("visibilitychange", leitungProbe);
  window.addEventListener("online", leitungProbe);

  Object.assign(K, {
    RAUM_AB, absagen, aufloesung, auftragen, auslastung, ebenen, flachste, frischBald, geschuetzteSchicht, helfer,
    kachelstufe, leitungPruefen, livePruefen, neuZeichnen, pruefen,
  });
})();
