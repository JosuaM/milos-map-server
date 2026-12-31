// Die HTTP-Anfragen an eine Karte: Wege, Ausweis fuer Karten nur fuer Angemeldete, Verbindungsaufbau. Methoden der Klasse Karte (worker.js).
import { karten, kartenNamen } from "../karten.js";
import { wegpunkteAbgleichen } from "../wegpunkte.js";
import { leseweg, nurAngemeldet, ausweisAus, AUSWEIS } from "../zusehen.js";
import { kachelAntwort } from "../einbau.js";
import { antwort } from "../verwaltung.js";
import { berichtAntwort, kleineAnfrage, GRENZEN, bearerStimmt, zu } from "../grundlagen.js";
import { Fehlerberichte, Verlaeufe, BERICHT, VERLAUF } from "../fehlerberichte.js";
import { serverAdresse } from "../welten.js";
import { abdruck } from "../bytes.js";

export const anfrageMethoden = {
  // Angenommen: Die Mod bekommt den Schluessel fuer Rueckfragen zu genau diesem Bericht.
  async berichtAngenommen(status, id) {
    if (status !== 201) return berichtAntwort({ ok: false }, status);
    const antwort = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    (this.verlaeufe ??= new Verlaeufe(this.sql)).anlegen(id, await abdruck(antwort));
    return berichtAntwort({ ok: true, id, antwort }, status);
  },

  // Lesen und Schreiben eines Verlaufs: der Melder mit seinem Schluessel, sonst wer Berichte lesen darf.
  async rueckfrage(request, id) {
    const hat = (request.headers.get("Authorization") || "").slice(7);
    this.verlaeufe ??= new Verlaeufe(this.sql);
    const verlauf = this.verlaeufe.holen(id);
    const melder = !!verlauf && !!hat && (await abdruck(hat)) === verlauf.abdruck;
    if (!melder && !(await this.darfBerichteLesen(request, hat))) return berichtAntwort({ ok: false }, 401);
    if (!verlauf) return berichtAntwort({ ok: false }, 404);
    let status = 200;
    if (request.method === "POST") {
      const daten = await kleineAnfrage(request, VERLAUF.text * 4 + 100);
      status = this.verlaeufe.schreiben(id, melder ? "melder" : "entwickler", daten?.text);
    }
    return berichtAntwort({ ok: status < 300, nachrichten: this.verlaeufe.holen(id)?.nachrichten ?? [] }, status);
  },

  async fetch(request) {
    // Zuerst sichern, was seit dem letzten Mal dazukam, dann diese Anfrage mitzaehlen.
    this.mess.anfragen++;
    this.verbrauch.anfrage(1);
    this.verkehr.sichern();
    const url = new URL(request.url);
    const [, karte, was] = url.pathname.split("/");
    const kmap = await karten(this.env);
    const zahl = Object.keys(kmap).length;
    this.einbau.heisst(karte, kmap[karte], zahl);
    if (this.env.ERKUNDUNG && JSON.parse(this.env.ERKUNDUNG)[karte]) this.geinbau.heisst(karte, kmap[karte], zahl);
    // Die Wegpunkte der Webseite einmal je Stand uebernehmen (wegpunkte.js), ohne die Antwort aufzuhalten.
    this.ctx.waitUntil?.(wegpunkteAbgleichen(this, karte).catch((e) => console.error("Wegpunkte:", e?.message || e)));
    // Nur fuer Angemeldete (zusehen.js). zugang: null = offene Karte, sonst { bis } des Ausweises.
    let zugang = null;
    const lese = leseweg(url.pathname);
    if (lese && nurAngemeldet(this.env, karte)) {
      zugang = await this.zusehZugang(request);
      if (!zugang) return this.zusehSperre(karte, lese[1]);
      // Kacheln liefert sonst der Worker selbst; hier erst nach der Pruefung.
      if (url.pathname.includes("/kachel/")) return (await kachelAntwort(request, url, this.env, kmap)) || antwort({ fehler: "nicht_gefunden" }, 404);
    }
    if (was === "sicherung") return this.sicherung.anfrage(request, url);
    if (was === "dienst" || was === "blobs" || was === "geschuetzt") return this.etappe3(request, url, was);
    if (was === "biome" && request.method === "GET") return this.biomeLesen(request, url, karte);
    if (was === "saeulen" && request.method === "GET") return this.saeulenLesen(request, url, karte);
    if (was === "fotos" && request.method === "GET") {
      const fotos = nurAngemeldet(this.env, karte) ? [] : this.kanal.fotosOeffentlich();
      return Response.json({ fotos }, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" } });
    }
    if (was === "galerie" && request.method === "GET") {
      // Eine Karte nur fuer Angemeldete zeigt auch ihre Galerie nicht oeffentlich.
      const galerie = nurAngemeldet(this.env, karte) ? { ordner: [], insel: [] } : this.kanal.galerie.oeffentlich((f) => this.kanal.besucherOrt(f));
      return Response.json(galerie, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" } });
    }
    if (was === "spielerbilder" && request.method === "GET") {
      const wer = await this.kanal.ausweisZu(ausweisAus(request));
      if (!wer) return berichtAntwort({ ok: false, fehler: "kein_recht" }, 401);
      const uuid = url.searchParams.get("uuid") || "";
      return berichtAntwort({ ok: true, bilder: /^[0-9a-f-]{32,36}$/i.test(uuid) ? this.kanal.blobs.vonSpieler(this.kanal.akteur(wer), uuid) : [] });
    }
    if (was === "ich" && request.method === "GET") {
      const wer = await this.kanal.ausweisZu(ausweisAus(request));
      if (!wer) return berichtAntwort({ ok: false, fehler: "kein_recht" }, 401);
      return berichtAntwort({ ok: true, mod: wer.uuid ? this.verw.modZuletzt(wer.uuid) : 0 });
    }
    if (request.method === "GET" && url.pathname === `/${karte}/geschichte`) {
      const liste = this.sql.exec("SELECT stempel, datum, dims FROM karten_historie ORDER BY stempel").toArray()
        .map((z) => ({ stempel: z.stempel, datum: z.datum, dims: JSON.parse(z.dims) }));
      const zeit = this.einbau.zeit;
      if (zeit) await this.einbau.wecker();     // der erste Grundstand braucht nur einen Anstoss
      return antwort({ versionen: liste, ...(zeit ? { stunden: zeit.liste(), speicher: zeit.speicher() } : {}) });
    }
    const stand = new RegExp(`^/${karte}/geschichte/([0-9TZ-]+)/index\\.json$`).exec(url.pathname);
    if (request.method === "GET" && stand) {
      if (this.einbau.zeit) {
        const z = this.einbau.zeit.stand(stand[1]);
        // Kurz gemerkt: Was die Verwaltung loescht, soll bald weg sein.
        return z ? new Response(JSON.stringify(z), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" } }) : antwort({ fehler: "nicht gefunden" }, 404);
      }
      const objekt = this.env.KACHELN && await this.env.KACHELN.get(`gemeinschaft/${karte}/geschichte/${stand[1]}/index.json`);
      return objekt ? new Response(objekt.body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } }) : antwort({ fehler: "nicht gefunden" }, 404);
    }
    // Nur fuer die Registry (src/karten.js) erreichbar, vom Worker aus nicht weitergereicht: Weltenzahl und letzter Bau.
    if (was === "karte") {
      const liste = this.verw.welten(karte);
      const zuletzt = this.verw.p.verlauf.reduce((m, e) => Math.max(m, e[0]), 0);
      return antwort({ welten: liste ? liste.length : null, zuletzt });
    }
    // Oeffentlich (worker.js reicht /<karte>/info durch): Name und wirksame Gebiete, ohne Schluessel und ohne Serveradressen.
    if (was === "info" && url.pathname === `/${karte}/info`) {
      const namen = await kartenNamen(this.env);
      const liste = this.verw.gebiete(karte);
      return antwort({
        name: namen[karte] || karte,
        // Oeffentliche Momentaufnahme der vorhandenen Kachelversionen. Die Kartenseite
        // verwendet sie fuer den tatsaechlich erkundeten Startausschnitt statt fuer die
        // deutlich groesseren, nur erlaubten Weltgebiete.
        kacheln: this.verw.fuerBesucher(karte, this.einbau.gruss()).k,
        // Projektflaechen, die Besucher nicht sehen sollen (die Webseite laesst ihre Karten dann weg).
        ausgeblendet: [...new Set(this.verw.verborgeneFlaechen(karte).map((f) => f.name))],
        bloeckeAus: this.verw.v.bloeckeAus || [],
        gebiete: liste ? liste.flatMap((w) => w.gebiete.map((g) => ({
          welt: w.name, ...(w.praefix ? { praefix: w.praefix } : {}), name: g.name, dim: g.dim,
          x1: g.x1, z1: g.z1, x2: g.x2, z2: g.z2, ...(g.hoehe ? { hoehe: g.hoehe } : {}),
        }))) : null,
      });
    }
    if (was === "entdecken" && request.method === "GET") return this.entdecken(karte);
    if (was === "beitritt" && (request.method === "GET" || request.method === "POST")) return this.beitritt(request, karte);
    if (was === "verwalten") return this.verwalten(request, karte);
    if (was === "lobby") return this.verw.lobbySetzen(karte, await kleineAnfrage(request, 512));
    if (was === "fehlerbericht") {
      const zu = url.searchParams.get("verlauf");
      if (zu !== null) return this.rueckfrage(request, zu);
      if (request.method === "POST" && !request.headers.has("Authorization")) {
        this.fehlerberichte ??= new Fehlerberichte(this.sql);
        if (!this.fehlerberichte.offenFrei(request.headers.get("CF-Connecting-IP") || "lokal")) return berichtAntwort({ ok: false }, 429);
        const id = crypto.randomUUID();
        const status = this.fehlerberichte.hinzufuegen(await kleineAnfrage(request, BERICHT.anfrage), Date.now(), true, id);
        return this.berichtAngenommen(status, id);
      }
      const hat = (request.headers.get("Authorization") || "").slice(7);
      if (request.method === "GET") {
        if (!(await this.darfBerichteLesen(request, hat))) return berichtAntwort({ ok: false }, 401);
        this.fehlerberichte ??= new Fehlerberichte(this.sql);
        // Wer ist gerade mit der Karte verbunden? Fuer den Waechter in Home: nur Anwesenheit (Namen der sendenden
        // Mods, keine Orte), hinter demselben Schluessel wie die Berichte. Verbindungen im Abmelden (weg) zaehlen nicht.
        if (url.searchParams.has("live")) {
          const offene = (art) => this.ctx.getWebSockets(art).filter((ws) => {
            const a = ws.deserializeAttachment();
            return a && !a.weg;
          });
          const sender = offene("senden").map((ws) => ws.deserializeAttachment());
          const spieler = new Map();
          for (const a of sender) {
            if (typeof a.uuid === "string" && typeof a.name === "string" && !spieler.has(a.uuid)) spieler.set(a.uuid, { name: a.name });
          }
          return berichtAntwort({ live: {
            sendend: spieler.size || sender.length,
            zusehend: offene("zusehen").length,
            spieler: [...spieler.values()].slice(0, 30),
          } });
        }
        if (url.searchParams.has("verlaeufe")) return berichtAntwort({ verlaeufe: (this.verlaeufe ??= new Verlaeufe(this.sql)).liste() });
        const id = url.searchParams.get("id");
        // Dazu der Verbrauch: Home fragt ohnehin jede Minute und warnt daraus (ohne eigene Anfrage).
        if (id === null) return berichtAntwort({ berichte: this.fehlerberichte.lesen(), verbrauch: this.verbrauchStand() });
        const einer = this.fehlerberichte.einzeln(id);
        return einer ? berichtAntwort(einer) : berichtAntwort({ ok: false }, 404);
      }
      if (!(await this.schluesselStimmt(karte, hat))) return berichtAntwort({ ok: false }, 401);
      const daten = await kleineAnfrage(request, BERICHT.anfrage);
      const tag = new Date().toISOString().slice(0, 10);
      if (this.berichtTag.tag !== tag) this.berichtTag = { tag, n: 0 };
      if (this.berichtTag.n >= GRENZEN.berichteAmTag) return berichtAntwort({ ok: false }, 429);
      this.fehlerberichte ??= new Fehlerberichte(this.sql);
      const id = crypto.randomUUID();
      const status = this.fehlerberichte.hinzufuegen(daten, Date.now(), false, id);
      if (status === 201) this.berichtTag.n++;
      return this.berichtAngenommen(status, id);
    }
    if (was === "welten") {
      const hat = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!(await this.schluesselStimmt(karte, hat))) return new Response("Falscher Schluessel", { status: 401 });
      const liste = this.verw.gebiete(karte);
      return antwort({ lobbys: this.verw.lobbys(karte), welten: liste && liste.map(({ id, name, praefix, kennung, adressen, gebiete }) => ({ id, name, praefix, kennung, adressen, gebiete })), ansehen: JSON.parse(this.env.ANSEHEN || "{}")[karte] });
    }
    if (was === "weltkarte") {
      // Oeffentlich: Nur fuer die Webseite registrierte Serveradressen, keine Weltkennungen oder privaten Aliasadressen.
      const liste = this.verw.gebiete(karte);
      const oeffentlich = Object.keys(JSON.parse(this.env.LOBBYS || "{}")[karte] || {});
      // Welten ohne Gebiete (nur Wegpunkte) sind nicht fuer die Webkarte freigegeben und stehen hier nicht.
      return antwort({ welten: liste ? liste.filter((w) => w.gebiete.length).map(({ id, name, praefix, gebiete, adressen }) => ({
        id, name, praefix, gebiete, server: [...new Set(adressen.map(a => serverAdresse(oeffentlich, a)).filter(Boolean))],
      })) : null });
    }
    if (was === "mitglieder") {
      if (request.method !== "GET" || (request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("Nur WebSocket", { status: 426 });
      if (!this.kanal.platzFuerMitglied()) return new Response("Voll", { status: 503 });
      const [drueben, ws] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(ws, ["mitglieder"]);
      ws.serializeAttachment({ schritt: 0, seit: Date.now(), karte, host: url.host });
      await this.wecker();
      return new Response(null, { status: 101, webSocket: drueben });
    }
    // Bis hierher Unbekanntes ist keine Verbindung (bei Karten nur fuer Angemeldete kommen alle Lesewege hier an).
    if (was !== "senden" && was !== "zusehen") return antwort({ fehler: "nicht_gefunden" }, 404);
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("Nur WebSocket", { status: 426 });
    const sendet = was === "senden";
    if (!sendet && this.verw.teileOffen()) {
      await this.verw.weiter();
      if (this.verw.teileOffen()) return new Response("Gleich wieder", { status: 503 });
    }
    // Die Netzadresse steht nur gekuerzt als Kennzeichen an der Verbindung.
    const ip = !sendet && request.headers.get("CF-Connecting-IP");
    const vonDort = ip ? "ip:" + (await abdruck(ip)).slice(0, 24) : "";
    if (vonDort && this.ctx.getWebSockets(vonDort).length >= GRENZEN.zuseherJeIp) return new Response("Voll", { status: 503 });
    if (vonDort && !this.eimerFrei(this.zusehenEimer, vonDort, GRENZEN.zuseherNeuStoss, GRENZEN.zuseherNeuAlleMs)) return new Response("Zu oft", { status: 429 });
    if (sendet ? !this.platzFuerSender() : this.zuseher().length >= GRENZEN.zuseher) return new Response("Voll", { status: 503 });
    const [drueben, ws] = Object.values(new WebSocketPair());
    const objekte = !sendet && url.searchParams.get("objekte") === "1";
    this.ctx.acceptWebSocket(ws, [was, ...(objekte ? ["objekte"] : []), ...(vonDort ? [vonDort] : [])]);
    if (sendet) ws.serializeAttachment({ schritt: 0, seit: Date.now(), karte, host: url.host });
    else {
      if (zugang?.bis) ws.serializeAttachment({ bis: zugang.bis });
      this.bestand(ws, url.searchParams.get("ab") || "");
      if (objekte) this.kanal.zusehenStand(ws);
    }
    const protokoll = !sendet && (request.headers.get("Sec-WebSocket-Protocol") || "").startsWith(AUSWEIS);
    return new Response(null, { status: 101, webSocket: drueben, ...(protokoll ? { headers: { "Sec-WebSocket-Protocol": AUSWEIS } } : {}) });
  },

  // Ausweis eines Lesers einer Karte nur fuer Angemeldete (zusehen.js). Zurueck: { bis? } oder null.
  async zusehZugang(request) {
    const token = ausweisAus(request);
    if (!token) return null;
    if (await bearerStimmt(new Request("https://x/", { headers: { Authorization: "Bearer " + token } }), this.env.SCHLUESSEL_BETREIBER)) return {};
    this.mess.tickets++;
    const wer = await this.kanal.ausweisZu(token);
    return wer ? { bis: wer.bis } : null;
  },

  // Ohne Ausweis: Name der Karte und der Hinweis, dass man sich anmelden muss, sonst nichts.
  async zusehSperre(karte, art) {
    if (art === "info") return antwort({ name: (await kartenNamen(this.env))[karte] || karte, zusehen: "angemeldet", kacheln: {}, gebiete: null });
    if (art === "weltkarte") return antwort({ welten: null, zusehen: "angemeldet" });
    return new Response("Nur fuer Angemeldete", { status: 401, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  },

  // Die offenen Zuseher; abgelaufene Ausweise (nur bei Karten fuer Angemeldete) werden dabei getrennt.
  zuseher() {
    const jetzt = Date.now();
    return this.ctx.getWebSockets("zusehen").filter((ws) => {
      const bis = ws.deserializeAttachment()?.bis;
      if (!bis || bis > jetzt) return true;
      zu(ws, 4001, "Ausweis abgelaufen");
      return false;
    });
  },
};
