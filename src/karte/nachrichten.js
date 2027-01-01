// Die Nachrichten einer sendenden Mod: Anmeldung, Befehle und Teile. Methoden der Klasse Karte (worker.js).
import { zu, GRENZEN, PROTOKOLL, json, Abweisung } from "../grundlagen.js";
import { karten } from "../karten.js";
import { hex } from "../bytes.js";
import { ausweisFehler, ausweistext } from "../ausweis.js";
import { originalPruefen } from "../original.js";
import { istLobby, finden, zielDim } from "../welten.js";
import { zufallHex } from "../kanal.js";
import { abgleichErlaubt, gesperrt } from "../zonen.js";
import { pausiert } from "../hoehlen.js";
import { mitgliederKonfiguriert } from "../beitritt.js";

export const nachrichtMethoden = {
  webSocketMessage(ws, daten) {
    this.mess.anfragen++;
    this.verbrauch.anfrage(1 / 20);
    this.verkehr.sichern();
    // Ins Protokoll (npx wrangler tail), sonst bliebe ein Fehler unsichtbar. Die Mod bekommt keine Antwort und verbindet neu.
    return this.reihe(async () => {
      // Erst hier gestartet: Sonst zaehlte jede wartende Nachricht die ganze Dauer der vorigen mit (etwa eines Einbaus).
      const t0 = Date.now();
      this.messArt = typeof daten === "string" ? "textSonst" : "teil";
      if (!this.nachrichtFrei(ws)) return;
      await this.kanal.bereit();
      if (this.ctx.getTags(ws).includes("mitglieder")) await this.kanal.nachricht(ws, daten);
      else await this.nachricht(ws, daten);
      this.messen(this.messArt, Date.now() - t0);
      this.bremsePruefen();
    }).catch((e) => console.error("Nachricht:", (e && e.stack) || e));
  },

  async nachricht(ws, daten) {
    if (!this.ctx.getTags(ws).includes("senden")) return zu(ws, 4000, "nur lesen");
    const a = ws.deserializeAttachment();
    if (a.weg) return;
    const raus = (code, grund) => { ws.serializeAttachment({ ...a, weg: true }); zu(ws, code, grund); };
    const art = (await karten(this.env))[a.karte];

    // Viele Meldungen in einer Nachricht (Mod: share/core/Bundle.java): "MMB1", Laenge u32, JSON-Liste, dann ein Teil oder nichts.
    if (typeof daten !== "string" && a.schritt === 2) {
      const b = new Uint8Array(daten);
      if (b.length >= 8 && b[0] === 77 && b[1] === 77 && b[2] === 66 && b[3] === 49) {
        const n = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
        let liste = null;
        if (n <= b.length - 8) try { liste = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + n))); } catch {}
        if (!Array.isArray(liste) || liste.length > 256 || liste.some((m) => !m || typeof m !== "object" || Array.isArray(m))) return raus(4000, "ungueltig");
        for (const m of liste) {
          await this.nachricht(ws, JSON.stringify(m));
          if (ws.deserializeAttachment().weg) return;
        }
        if (b.length > 8 + n) await this.nachricht(ws, b.slice(8 + n).buffer);
        return;
      }
    }

    if (typeof daten === "string") {
      let m = null;
      // Angemeldete Mods mit Protokoll 4 duerfen laengere Texte schicken (Objekte, Verlaufsbuendel).
      if (daten.length <= (a.schritt === 2 && a.p >= 4 ? 64 * 1024 : GRENZEN.text)) try { m = JSON.parse(daten); } catch {}
      if (!m || typeof m !== "object") return raus(4000, "ungueltig");
      if (a.schritt < 2) this.messArt = "anmelden";
      if (a.schritt === 0) {
        const p = m.p ?? 1;
        if (!Number.isInteger(p) || p < PROTOKOLL.ab) return raus(4005, "Protokoll: mod");
        if (p > PROTOKOLL.bis) return raus(4005, "Protokoll: server");
        const zugang = await this.schluesselZugang(a.karte, m.schluessel);
        if (!zugang && !(await this.schluesselStimmt(a.karte, m.schluessel))) return raus(4001, "falscher Schluessel");
        const zufall = hex(crypto.getRandomValues(new Uint8Array(32)));
        if (p >= 4 && m.objektformat !== 1) return raus(4005, "Protokoll: server");
        ws.serializeAttachment({ ...a, schritt: 1, zufall, zugang: zugang || undefined, ...(p >= 4 ? { p } : {}) });
        return json(ws, { zufall });
      }
      if (a.schritt === 1) {
        const uuid = String(m.uuid || "").replace(/-/g, "").toLowerCase(), name = String(m.name || "");
        if (!/^[0-9a-f]{32}$/.test(uuid) || !/^[A-Za-z0-9_]{1,16}$/.test(name)) return raus(4002, "Ausweis ungueltig: format");
        const grund = art === "offen" ? "" : await ausweisFehler(this.env, m, uuid, ausweistext(a.host, a.karte, a.zufall, name));
        if (grund) return raus(4002, "Ausweis ungueltig: " + grund);
        if (a.zugang && a.zugang !== uuid) return raus(4002, "Ausweis ungueltig: zugang");
        // Ein gemeinsamer Schluessel ersetzt die Mitgliedschaft nicht. Offene Testkarten und der
        // oeffentliche Lesekanal bleiben davon unberuehrt.
        if ((a.zugang || (art !== "offen" && mitgliederKonfiguriert(this.env, a.karte))) &&
            !(await this.mitgliedErlaubt(a.karte, art, uuid, name))) return raus(4002, "Ausweis ungueltig: kein Mitglied");
        if (this.verw.gesperrt(uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        if (art !== "offen" && await this.nurOriginal()) {
          // Grund "Fassung: mod" (muss auf "mod" enden): Eine Mod ohne Pruefung meldet dann "Mod veraltet".
          if (!m.fassung || typeof m.fassung !== "object") return raus(4005, "Fassung: mod");
          const echt = await originalPruefen(this.env.ORIGINALE, a.zufall, m.fassung);
          if (echt === null) return raus(1012, "Originale gerade nicht lesbar");
          if (!echt) return raus(4002, "Ausweis ungueltig: original");
        }
        if (istLobby(this.verw.lobbys(a.karte), m.welt)) return raus(4006, "Welt");
        const liste = this.verw.gebiete(a.karte);
        const welt = liste ? finden(liste, m.welt) : null;
        if (liste && !welt) return raus(4006, "Welt");
        const schon = this.ctx.getWebSockets("senden").filter((s) => { const b = s.deserializeAttachment(); return b.uuid === uuid && !b.weg; });
        if (schon.length >= GRENZEN.jeSpieler) return raus(4003, "zu viele Verbindungen");
        if (a.p >= 4 && !this.eimerFrei(this.verbindenEimer, uuid, GRENZEN.verbindenStoss, GRENZEN.verbindenAlleMs)) return raus(4003, "zu viele Verbindungen");
        const angemeldet = { schritt: 2, seit: a.seit, karte: a.karte, host: a.host, uuid, name, welt: welt ? welt.id : 0,
          ...(a.p >= 4 ? { p: a.p, verb: zufallHex(8), positionen: m.positionen === true, takte: m.sendeTakt === true, auswahl: m.xaeroAuswahl === true } : {}) };
        this.verw.modGesehen(uuid);
        ws.serializeAttachment(angemeldet);
        // Eine aeltere Verbindung desselben Spielers hat ausgedient (der Client hat neu verbunden, die alte ist eine Leiche):
        // sie wird geschlossen, sonst koennte ihr aelterer Ort den neuen verdecken.
        for (const alt of this.ctx.getWebSockets("senden")) {
          if (alt === ws) continue;
          const b = alt.deserializeAttachment();
          if (b.weg || b.schritt !== 2 || b.uuid !== uuid) continue;
          alt.serializeAttachment({ ...b, weg: true });
          try { alt.close(4003, "neu angemeldet"); } catch {}
        }
        // Verbindet sich der Besitzer, ist die Welt von da an zum automatischen Beitritt eingetragen (verwaltung.js, entdeckenAuto).
        this.verw.entdeckenAuto(a.karte, uuid, m.welt);
        await this.kanal.listeHolen();
        const ok = { ok: true, abgleich: true, orte: true, uuid, name, verwalten: this.verw.rolle(uuid) || (this.verw.istStab(uuid) ? "besitzer" : undefined), palette: JSON.parse(this.env.PALETTEN || "{}")[a.karte], mod: JSON.parse(this.env.MODS || "{}")[a.karte] };
        if (!(a.p >= 4)) return json(ws, ok);
        const { extra, ereignisse } = await this.kanal.angemeldetP4(ws, angemeldet);
        json(ws, { ...ok, buendel: true, abgleichAlter: true, biome: true, saeulen: true, ...extra });
        this.kanal.verteilen(ereignisse);
        this.taktMelden();
        return;
      }
      if (a.p >= 4 && (m.objekt !== undefined || m.positionen !== undefined || m.mitgliederToken !== undefined || m.personen !== undefined)) {
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        if (await this.kanal.vonDerMod(ws, a, m)) return;
        return raus(4000, "ungueltig");
      }
      // Verwaltung aus dem Spiel: nur fuer Besitzer und Team der Karte (verwaltung.js, ingame).
      if (m.verwalten !== undefined) {
        this.messArt = "verwalten";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        return json(ws, { verwaltet: await this.verw.ingame(a.uuid, m.verwalten, a.karte, a.host) });
      }
      if (m.ort !== undefined) {
        this.messArt = "ort";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        // Ist der Positions-Schalter aus, zeigt der Server nichts an, was trotzdem kommt.
        return this.ort(ws, a, a.p >= 4 && !a.positionen ? null : m.ort, welt) ? undefined : raus(4000, "ungueltig");
      }
      if (m.biome) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const erlaubt = abgleichErlaubt(welt, this.kanal.zonen(), a.p >= 4 && this.geschuetzt(welt));
        const ziel = (d) => (welt ? zielDim(welt, d) : d), pausen = this.verw.v.gebiete.filter(pausiert);
        const offen = (d, cx, cz) => erlaubt(d, cx, cz) && !pausen.some((g) => g.dim === ziel(d) && cx * 16 <= g.x2 && cx * 16 + 15 >= g.x1 && cz * 16 <= g.z2 && cz * 16 + 15 >= g.z1);
        if (!this.biome.nachricht(a.uuid, m.biome, ziel, offen)) return raus(4000, "ungueltig");
        if (this.biome.neu.size) await this.einbau.wecker();
        return;
      }
      if (m.saeulen) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const geschuetzt = a.p >= 4 && this.geschuetzt(welt), zonen = this.kanal.zonen(), ziel = (d) => (welt ? zielDim(welt, d) : d);
        const erlaubt = abgleichErlaubt(welt, zonen, geschuetzt);
        // Innen nur, wo es die geschuetzte Schicht gibt, und nie in einer Sperrzone, auch wenn sie nur die Hoehlen meint.
        const innen = (d, cx, cz) => geschuetzt && !gesperrt(zonen, ziel(d), cx * 16, cz * 16);
        const verborgen = (art, d, cx, cz) => this.verw.v.gebiete.some((g) => g.dim === ziel(d) && cx * 16 <= g.x2 && cx * 16 + 15 >= g.x1
          && cz * 16 <= g.z2 && cz * 16 + 15 >= g.z1 && (art === "i" || g.oberflaeche !== false));
        const heil = await this.saeulen.nachricht(a.uuid, m.saeulen, ziel, (art, d, cx, cz) => erlaubt(d, cx, cz) && (art === "a" || innen(d, cx, cz)) && !verborgen(art, d, cx, cz));
        if (!heil) return raus(4000, "ungueltig");
        // Nur wer darum bittet: Aeltere Mods hielten jede unbekannte Antwort fuer die auf ihr laufendes Teil.
        if (heil.spaeter && m.saeulen.antwort === true) json(ws, { saeulenSpaeter: heil.spaeter });
        if (this.saeulen.neu.size) await this.einbau.wecker();
        return;
      }
      if (m.pruefen || m.fertig) {
        this.messArt = "abgleich";
        if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
        const welt = this.weltVon(a);
        if (welt === undefined) return raus(1012, "Gebiete neu");
        const antwort = this.abgleich.nachricht(a.uuid, m, welt, abgleichErlaubt(welt, this.kanal.zonen(), a.p >= 4 && this.geschuetzt(welt)));
        if (antwort === false) return raus(4000, "ungueltig");
        if (this.abgleich.neu.size || this.alter.neu.size) await this.einbau.wecker();
        if (antwort) json(ws, antwort);
        return;
      }
      if (art === "offen" && m.leeren === true) return this.leeren(ws);
      if (art === "offen" && m.einbauen === true) {
        const r = await this.einbau.sofort();
        if (this.geschuetzt()) await this.einbau.nacheinander(async () => {}).then(() => this.geinbau.sofort());
        return json(ws, r);
      }
      return raus(4000, "ungueltig");
    }

    if (a.schritt !== 2) return raus(4000, "erst anmelden");
    if (this.verw.gesperrt(a.uuid)) return raus(4002, "Ausweis ungueltig: gesperrt");
    if (this.weltVon(a) === undefined) return raus(1012, "Gebiete neu");
    try {
      const nr = await this.teil(a, new Uint8Array(daten));
      const antwort = a.p >= 4 ? { nr, g: this.gm.nr } : { nr };
      // Gebremst: Mods, die keinen Sendetakt kennen, bekommen die Quittung spaeter und schicken dadurch seltener.
      const spaeter = !a.takte && this.verbrauch.bremse.antwortMs;
      if (spaeter) setTimeout(() => json(ws, antwort), spaeter);
      else json(ws, antwort);
    } catch (e) {
      if (!(e instanceof Abweisung)) throw e;
      this.mess.abgelehnt++;
      json(ws, { fehler: e.message });
    }
  },

  // Darf nur die veroeffentlichte Mod senden? Die Einstellung liegt bei der Kartenliste (karten.js) und gilt fuer alle Karten.
  // Ohne ORIGINALE (wrangler.jsonc) gibt es nichts zu vergleichen.
  async nurOriginal() {
    if (!this.env.ORIGINALE) return false;
    let erlaubt = this.env.FASSUNG_VORGABE;
    try {
      const a = await this.env.REG.get(this.env.REG.idFromName("karten"), { locationHint: "weur" }).fetch("https://karten/fassungen");
      if (a.ok) ({ erlaubt } = await a.json());
    } catch {}
    return erlaubt !== "alle";
  },
};
