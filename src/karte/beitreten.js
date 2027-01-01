// Wer darf mitmachen: automatischer Beitritt und das Entdecken der Karte. Methoden der Klasse Karte (worker.js).
import { istMitglied, mitgliederKonfiguriert, mitglieder, fingerabdruecke } from "../beitritt.js";
import { spielerquelle } from "../spielerquelle.js";
import { antwort } from "../verwaltung.js";
import { GRENZEN, kleineAnfrage } from "../grundlagen.js";
import { hex } from "../bytes.js";
import { karten } from "../karten.js";
import { ausweisFehler, ausweistext } from "../ausweis.js";

export const beitretenMethoden = {
  // Mitglied zum automatischen Beitritt: laut Liste (UUID), vom Team eingetragen, oder unter dem Namen schon frueher
  // aufgenommen. Die offene Testkarte prueft ohnehin keine Ausweise.
  async mitgliedErlaubt(karte, art, uuid, name) {
    return !!this.verw.rolle(uuid) || Object.hasOwn(this.verw.v.helfer || {}, uuid) || Object.hasOwn(this.verw.v.mitglieder || {}, uuid) ||
      istMitglied(this.env, karte, uuid, name, (u) => art === "offen" || this.verw.hatZugang(u));
  },

  beitrittFrei(wert, hoechstens) {
    const jetzt = Date.now(), vorher = this.beitrittsTempo.get(wert) || [];
    const zeiten = vorher.filter((z) => jetzt - z < 3_600_000);
    if (zeiten.length >= hoechstens) {
      this.beitrittsTempo.set(wert, zeiten);
      return false;
    }
    zeiten.push(jetzt);
    this.beitrittsTempo.set(wert, zeiten);
    return true;
  },

  // Oeffentlich: Welche Welten dieser Karte automatisch gefunden werden duerfen, und die Fingerabdruecke der Mitglieder.
  // Die Fingerabdrucke verraten die Liste nicht; die Mod vergleicht nur ihren eigenen Namen und ihre eigene UUID damit.
  async entdecken(karte) {
    const quelle = spielerquelle(this.env, karte), mehr = quelle ? { spielerquelle: quelle } : {};
    if (!mitgliederKonfiguriert(this.env, karte)) return antwort({ karte, welten: [], mitglieder: [], ...mehr });
    const liste = this.verw.gebiete(karte), listeMitglieder = await mitglieder(this.env, karte);
    if (!listeMitglieder) return antwort({ karte, welten: [], mitglieder: [], ...mehr });
    const welten = (liste || []).filter((w) => w.entdecken).map((w) => ({
      name: w.name,
      server: [...new Set((w.server && w.server.length ? w.server : w.adressen) || [])],
      ips: w.ips || [],
    })).filter((w) => w.server.length || w.ips.length);
    const eigene = this.verw.v;
    const uuids = new Set([...listeMitglieder.uuids, ...Object.keys(eigene.mitglieder || {}), ...Object.keys(eigene.team || {}),
      ...Object.keys(eigene.helfer || {}), ...(eigene.besitzer ? [eigene.besitzer] : [])]);
    return antwort({ karte, welten, mitglieder: await fingerabdruecke({ ...listeMitglieder, uuids }), ...mehr });
  },

  // Automatischer Beitritt: GET gibt eine Zufallszahl, POST den dazu unterschriebenen Mojang-Ausweis. Nur fuer Mitglieder,
  // und jeder bekommt einen eigenen Schluessel, der nicht auf andere uebertragbar ist.
  async beitritt(request, karte) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const jetzt = Date.now();
      for (const [zufall, bis] of this.beitrittsZufaelle) if (bis <= jetzt) this.beitrittsZufaelle.delete(zufall);
      // Voll: Die aelteste weicht. Abweisen hiesse, dass zwei Anfragen je Sekunde jeden Beitritt verhindern.
      while (this.beitrittsZufaelle.size >= GRENZEN.beitrittZufaelle) this.beitrittsZufaelle.delete(this.beitrittsZufaelle.keys().next().value);
      const zufall = hex(crypto.getRandomValues(new Uint8Array(32)));
      this.beitrittsZufaelle.set(zufall, jetzt + GRENZEN.beitrittZufallMs);
      return antwort({ zufall });
    }
    if (!mitgliederKonfiguriert(this.env, karte)) return antwort({ fehler: "kein Beitritt" }, 404);
    const m = await kleineAnfrage(request, 8192);
    const zufall = typeof m?.zufall === "string" ? m.zufall : "";
    const bis = this.beitrittsZufaelle.get(zufall) || 0;
    this.beitrittsZufaelle.delete(zufall);
    if (!m || !/^[0-9a-f]{64}$/.test(zufall) || bis < Date.now()) return antwort({ fehler: "zufall" }, 400);
    const uuid = String(m.uuid || "").replace(/-/g, "").toLowerCase(), name = String(m.name || "");
    if (!/^[0-9a-f]{32}$/.test(uuid) || !/^[A-Za-z0-9_]{1,16}$/.test(name)) return antwort({ fehler: "format" }, 400);
    const ip = request.headers.get("CF-Connecting-IP") || "lokal";
    const art = (await karten(this.env))[karte];
    const grund = art === "offen" ? "" : await ausweisFehler(this.env, m, uuid, ausweistext(url.host, karte, zufall, name));
    if (grund) return antwort({ fehler: "ausweis" }, 403);
    // Erst nach dem Mojang-Ausweis zaehlen: Sonst koennte ein Fremder die Versuche einer UUID aufbrauchen.
    if (!this.beitrittFrei("u" + uuid, GRENZEN.beitrittJeStunde) || !this.beitrittFrei("i" + ip, GRENZEN.beitrittJeIp)) {
      return antwort({ fehler: "zu oft" }, 429);
    }
    if (this.verw.gesperrt(uuid)) return antwort({ fehler: "gesperrt" }, 403);
    if (!(await this.mitgliedErlaubt(karte, art, uuid, name))) return antwort({ fehler: "kein Mitglied" }, 403);
    const schluessel = await this.verw.beitrittsSchluessel(uuid);
    return antwort({ zeile: `${url.protocol}//${url.host}/${karte}/#${schluessel}` });
  },
};
