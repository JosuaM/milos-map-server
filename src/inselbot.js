// Der Ticket-Eingang des Inselbots (Home, docs/inselbot-schnittstelle.md §3-§5): POST /<karte>/dienst mit
// {"was":"ticket",...}, signiert mit INSELBOT_SECRET. Daraus wird eine teaminterne Ankuendigung fuer 7 Tage.
import { uuid as uuidPruefen } from "./objekte/typen.js";

export const TICKETS = { jeStunde: 60, karte: 200, tage: 7, text: 1000 };
const TAG = 86400000;
const WER = { art: "dienst", name: "Inselbot" };
const MCNAME = /^[A-Za-z0-9_]{1,16}$/;

class Falsch extends Error {}
// Reiner Text: keine Steuer- und Richtungszeichen, keine Farbcodes des Spiels. Laengen zaehlen in Zeichen, nicht in
// UTF-16-Einheiten (der Bot kuerzt nach Zeichen, ein Emoji ist eines).
function text(v, feld, min, max, mehrzeilig = false) {
  if (typeof v !== "string" || [...v].length > max) throw new Falsch(feld);
  let aus = v.replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00a7\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  aus = mehrzeilig ? aus.replace(/\n{3,}/g, "\n\n").trim() : aus.replace(/\s+/g, " ").trim();
  if ([...aus].length < min) throw new Falsch(feld);
  return aus;
}
const muster = (v, feld, re) => {
  if (typeof v !== "string" || !re.test(v)) throw new Falsch(feld);
  return v;
};

// Die geprueften Felder. Unbekannte werden uebergangen.
export function ticketPruefen(m) {
  const t = {
    ticketId: muster(m.ticketId, "ticketId", /^[A-Za-z0-9_-]{1,64}$/),
    art: text(m.art, "art", 1, 40),
    discordId: muster(m.discordId, "discordId", /^\d{5,20}$/),
    discordName: text(m.discordName, "discordName", 1, 40),
    text: text(m.text, "text", 0, TICKETS.text, true),
    erstellt: muster(m.erstellt, "erstellt", /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,9})?)?(Z|\+00:00)$/),
  };
  if (!Number.isFinite(Date.parse(t.erstellt))) throw new Falsch("erstellt");
  if (m.minecraftName !== undefined) t.minecraftName = muster(m.minecraftName, "minecraftName", MCNAME);
  if (m.test !== undefined && typeof m.test !== "boolean") throw new Falsch("test");
  return t;
}

// Wer laut Mitgliederliste zu dieser Discord-ID gehoert. Nur zum Anzeigen, daraus folgt kein Recht.
function ausListe(kanal, discordId) {
  const verw = kanal.k.verw;
  const uuid = Object.entries(verw.v.mitglieder || {}).find(([, m]) => m.discord === discordId)?.[0] || kanal.liste?.discord?.get(discordId);
  if (!uuid) return "";
  const id = uuidPruefen(uuid);
  const name = verw.p.spieler[id]?.name || verw.v.mitglieder?.[id]?.name || kanal.liste?.personen?.get(id)?.name || "";
  return MCNAME.test(name) ? name : "";
}

const meldungen = (kanal) => kanal.ablage.lebende("notice").filter((n) => n.daten.ticket);

// Wann die naechste Ticketmeldung oder das naechste befristete Wegpunkt-Set ablaeuft (fuer den Wecker).
export const naechsterAblauf = (kanal) => [...meldungen(kanal), ...kanal.ablage.lebende("waypoint_set").filter((s) => s.daten.bis)]
  .reduce((z, n) => Math.min(z, Date.parse(n.daten.bis)), Infinity);

export async function ticket(kanal, m, jetzt = Date.now()) {
  let t;
  try {
    t = ticketPruefen(m);
  } catch (e) {
    if (!(e instanceof Falsch)) throw e;
    return { status: 400, daten: { ok: false, fehler: "ungueltig", hinweis: e.message } };
  }
  const gut = (status) => ({ daten: { ok: true, status } });
  if (m.test === true) return gut("test");
  const id = "notice_ticket_" + t.ticketId;
  // Auch Geloeschtes zaehlt: Dieselbe Ticket-ID wird nur einmal gemeldet.
  if (kanal.ablage.holen("notice", id)) return gut("schon_bekannt");
  const da = meldungen(kanal);
  if (da.filter((n) => Date.parse(n.erstelltAm) > jetzt - 3600000).length >= TICKETS.jeStunde) return { status: 429, daten: { ok: false, fehler: "rate" } };
  await kanal.listeHolen();
  const ereignisse = [];
  kanal.objekte.noticesAufraeumen(ereignisse);
  // Eine eigene Obergrenze: die aelteste weicht. Die Ankuendigungen des Teams zaehlen getrennt.
  const alte = meldungen(kanal).sort((x, y) => x.erstelltAm.localeCompare(y.erstelltAm) || x.aenderung - y.aenderung);
  for (const alt of alte.slice(0, Math.max(0, alte.length - TICKETS.karte + 1))) kanal.objekte.entfernen(alt, WER, ereignisse, "Mengengrenze");
  const bekannt = ausListe(kanal, t.discordId), minecraftName = bekannt || t.minecraftName || "";
  // Die Discord-ID wird nur zum Zuordnen gebraucht und nicht gespeichert.
  kanal.objekte.meldung(id, {
    titel: [...`Ticket (${t.art}): ${t.discordName}${minecraftName ? " / " + minecraftName : ""}`].slice(0, 80).join(""),
    text: t.text, art: "system", bis: new Date(jetzt + TICKETS.tage * TAG).toISOString(),
    ticket: { id: t.ticketId, art: t.art, discordName: t.discordName, erstellt: new Date(t.erstellt).toISOString(),
      ...(minecraftName ? { minecraftName, minecraftQuelle: bekannt ? "liste" : "angabe" } : {}) },
  }, "teamintern", null, WER, ereignisse);
  kanal.verteilen(ereignisse);
  await kanal.k.wecker();
  return gut("angenommen");
}
