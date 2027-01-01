// Lesen: Etappe-3-Wege, Biome, Blocksaeulen, mit den Rechten des Lesers. Methoden der Klasse Karte (worker.js).
import { PRIVATKOPF, kleineAnfrage, BLOB_BYTES, betreiberStimmt, json } from "../grundlagen.js";
import { lesenBis } from "../bytes.js";
import { darfVoll } from "../objekte/rechte.js";
import { ausweisAus } from "../zusehen.js";
import { zielDim, mitProjekten } from "../welten.js";
import { gesperrt } from "../zonen.js";
import { pausiert } from "../hoehlen.js";
import { antwort } from "../verwaltung.js";
import { packKopf, istGepackt } from "../packung.js";

// Ein Buendel (Setup der Mod): so viele Kacheln je Aufruf, und ab so vielen Bytes hoert die Antwort auf.
const PAKET = { kacheln: 48, bytes: 4 * 1024 * 1024 };

export const lesewegMethoden = {
  // Die HTTP-Wege von Etappe 3. Wer fragt, sagt ein Ticket, ein Kanaltoken oder eine Freigabe im Authorization-Kopf.
  async etappe3(request, url, was) {
    const kanal = this.kanal;
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    const json3 = (daten, status = 200) => new Response(JSON.stringify(daten), { status, headers: { ...PRIVATKOPF, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const teile = url.pathname.split("/");
    if (was === "dienst") {
      const m = await kleineAnfrage(request, 8192);
      return this.reihe(async () => {
        const r = await kanal.dienst(token, m);
        return json3(r.daten, r.status);
      });
    }
    if (was === "blobs" && request.method === "POST") {
      const inhalt = await lesenBis(request, BLOB_BYTES);
      return this.reihe(async () => {
        const r = await kanal.blobs.hochladen(token, request.headers.get("Content-Type") || "", inhalt);
        if (r.daten.ok) this.mess.bilder++;
        return json3(r.daten, r.status);
      });
    }
    let akteur = null;
    if (token) {
      this.mess.tickets++;
      const wer = await kanal.ausweisZu(token);
      if (wer) akteur = kanal.akteur(wer);
      // Die Verwaltung mit Betreiber-Schluessel sieht die Fotos zur Pruefung.
      else if (was === "blobs" && await betreiberStimmt(request, this.env)) akteur = { rolle: "besitzer", betreiber: true, name: "Betreiber" };
    }
    if (was === "blobs") return kanal.blobs.antwort(akteur, teile[3]);
    if (!akteur) return json3({ ok: false, fehler: "kein_recht" }, 401);
    if (!darfVoll(akteur)) return json3({ ok: false, fehler: "kein_recht" }, 403);
    if (teile[3] === "paket") return this.kachelPaket(await kleineAnfrage(request, 8192), json3);
    const [, , , , dim, name, stand] = teile, [e, v] = stand.split("-");
    const objekt = this.geschuetzt() ? await this.geinbau.r2.get(this.geinbau.schluessel(e, dim, name, v)) : null;
    if (!objekt) return json3({ ok: false, fehler: "nicht_gefunden" }, 404);
    return new Response(objekt.body, { headers: { ...PRIVATKOPF, "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=31536000, immutable", ...packKopf(objekt) } });
  },

  // Viele Kacheln in einem Aufruf (Setup der Mod): {"kacheln":[["g"|"o", dim, "x_z", e, stand], ...]}, "g" geschuetzt, "o" oeffentlich
  // eingebaut. Antwort in derselben Reihenfolge je [Art u8: 0 fehlt, 1 roh, 2 Brotli][Laenge u32 LE][Inhalt]. Wird sie gross, hoert sie
  // frueher auf: Den Rest fragt die Mod noch einmal.
  async kachelPaket(m, json3) {
    const liste = m?.kacheln;
    const gut = (k) => Array.isArray(k) && (k[0] === "g" || k[0] === "o") && /^[a-z_]{1,32}$/.test(k[1]) && /^-?\d{1,7}_-?\d{1,7}$/.test(k[2])
      && Number.isSafeInteger(k[3]) && k[3] >= 0 && Number.isSafeInteger(k[4]) && k[4] >= 0;
    if (!Array.isArray(liste) || !liste.length || liste.length > PAKET.kacheln || !liste.every(gut)) return json3({ ok: false, fehler: "ungueltig" }, 400);
    const stuecke = [];
    let bytes = 0;
    for (const [schicht, dim, name, e, v] of liste) {
      if (bytes >= PAKET.bytes) break;
      const einbau = schicht === "g" ? (this.geschuetzt() ? this.geinbau : null) : this.einbau;
      const objekt = einbau?.r2 ? await einbau.r2.get(einbau.schluessel(e, dim, name, v)) : null;
      const inhalt = objekt ? new Uint8Array(await objekt.arrayBuffer()) : new Uint8Array(0);
      const kopf = new Uint8Array(5);
      kopf[0] = !objekt ? 0 : istGepackt(objekt) ? 2 : 1;
      new DataView(kopf.buffer).setUint32(1, inhalt.length, true);
      stuecke.push(kopf, inhalt);
      bytes += inhalt.length;
    }
    return new Response(await new Blob(stuecke).arrayBuffer(), { headers: { ...PRIVATKOPF, "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  },

  // Wer liest da? Ohne Ausweis nur, was in einem Gebiet liegt, mit dem Ausweis eines Mitglieds alles.
  async leserecht(request, karte) {
    const token = ausweisAus(request), betreiber = !!token && await betreiberStimmt(request, this.env);
    const wer = token && !betreiber ? await this.kanal.ausweisZu(token) : null;
    const mitglied = wer ? darfVoll(this.kanal.akteur(wer)) : betreiber;
    return { mitglied, offen: this.offeneGebiete(karte), kopf: { ...PRIVATKOPF, "Cache-Control": mitglied ? "private, max-age=60" : "public, max-age=60", Vary: "Authorization" } };
  },

  // offen(dim, x1, z1, x2, z2, ganz): liegt das Rechteck (ganz) in einem oeffentlichen Gebiet?
  offeneGebiete(karte) {
    const gebiete = mitProjekten(this.verw.welten(karte), this.verw.projekte())?.flatMap((w) => w.gebiete.map((g) => ({ ...g, dim: zielDim(w, g.dim) })));
    return (dim, x1, z1, x2, z2, ganz) => !gebiete || gebiete.some((g) => g.dim === dim
      && (ganz ? x1 >= g.x1 && x2 <= g.x2 && z1 >= g.z1 && z2 <= g.z2 : x1 <= g.x2 && x2 >= g.x1 && z1 <= g.z2 && z2 >= g.z1));
  },

  // Biome lesen; Sperrzonen nie.
  async biomeLesen(request, url, karte) {
    const { mitglied, offen, kopf } = await this.leserecht(request, karte), zonen = this.kanal.zonen();
    kopf["Content-Type"] = "application/json";
    const teile = url.pathname.split("/");
    if (teile.length === 3) {
      const aus = this.biome.uebersicht((dim, rx, rz) => mitglied || offen(dim, rx * 512, rz * 512, rx * 512 + 511, rz * 512 + 511, false));
      return new Response(JSON.stringify(aus), { headers: kopf });
    }
    const [rx, rz] = teile[4].split("_").map(Number);
    // Wie die Uebersicht: Ausserhalb der Gebiete auch kein Hinweis darauf, dass dort jemand war.
    const kachel = (mitglied || offen(teile[3], rx * 512, rz * 512, rx * 512 + 511, rz * 512 + 511, false)) && this.biome.kachel(teile[3], rx, rz, (dim, x, z) => !gesperrt(zonen, dim, x, z) && !this.verw.verborgen(dim, x, z)
      && (mitglied || offen(dim, x, z, x + 15, z + 15, true)));
    return kachel ? new Response(JSON.stringify(kachel), { headers: kopf }) : antwort({ fehler: "nicht_gefunden" }, 404);
  },

  // Blocksaeulen lesen (saeulen.js). Innen (Raeume und Hoehlen) nur fuer Mitglieder. Wo nur die Hoehlen gesperrt oder
  // ausgeblendet sind, bleibt die Aussenseite.
  async saeulenLesen(request, url, karte) {
    const { mitglied, offen, kopf } = await this.leserecht(request, karte), teile = url.pathname.split("/");
    if (teile.length === 3) {
      const aus = this.saeulen.uebersicht((dim, ...ecken) => mitglied || offen(dim, ...ecken, false), mitglied);
      return new Response(JSON.stringify(aus), { headers: { ...kopf, "Content-Type": "application/json", "Cache-Control": mitglied ? "private, no-store" : "public, max-age=15" } });
    }
    const [rx, rz] = teile[4].split("_").map(Number), verboten = [...this.kanal.zonen(), ...this.verw.v.gebiete.filter((g) => !pausiert(g))];
    const zu = (art, dim, x, z) => verboten.some((g) => g.dim === dim && x <= g.x2 && x + 15 >= g.x1 && z <= g.z2 && z + 15 >= g.z1 && (art === "i" || g.oberflaeche !== false));
    const daten = this.saeulen.gegend(teile[3], rx, rz, (art, dim, x, z) => !zu(art, dim, x, z) && (mitglied || (art === "a" && offen(dim, x, z, x + 15, z + 15, true))));
    return daten ? new Response(daten, { headers: { ...kopf, "Content-Type": "application/octet-stream" } }) : antwort({ fehler: "nicht_gefunden" }, 404);
  },

  // Neue Staende an alle, die zusehen: innen nur an Mitglieder, sonst nur neue Aussenseiten in Gegenden, die ein Gebiet beruehren.
  saeulenMelden(neu) {
    if (!neu) return;
    this.anMitglieder((ws) => json(ws, { saeulen: neu.alle }), true);
    const offen = this.offeneGebiete(this.einbau.karte), aus = {};
    for (const [dim, r] of Object.entries(neu.aussen)) for (const [ab, stand] of Object.entries(r)) {
      const [rx, rz] = ab.split("_").map(Number);
      if (offen(dim, rx * 128, rz * 128, rx * 128 + 127, rz * 128 + 127, false)) (aus[dim] ??= {})[ab] = stand;
    }
    if (!Object.keys(aus).length) return;
    for (const ws of this.zuseher()) json(ws, { saeulen: aus });
    this.anMitglieder((ws, a) => { if (!this.vollDarf(a)) json(ws, { saeulen: aus }); });
  },
};
