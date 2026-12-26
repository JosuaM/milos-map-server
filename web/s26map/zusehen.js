// Karte nur fuer Angemeldete (Server-Einstellung ZUSEHEN, server-karte/src/zusehen.js): Diese Datei holt das Ticket, sperrt
// die Seite bis dahin und gibt den Ausweis an die Kartenkacheln weiter. Gilt nur, wenn config.js es sagt
// (window.S26_INSTALLATION.nurAngemeldet); sonst tut sie nichts. Entscheiden tut immer der Server.
(function () {
  const inst = window.S26_INSTALLATION;
  if (!inst || !inst.nurAngemeldet) return;
  const gewuenscht = new URLSearchParams(location.search).get("karte") || "";
  const karte = /^[a-z0-9]{1,24}$/.test(gewuenscht) ? gewuenscht : inst.karte;
  const konto = () => window.S26Account || { enabled: false, loggedIn: false };
  let ticket = "", tafel = null, fertig = null;
  const bereit = new Promise((r) => { fertig = r; });

  function zeigen(text, anmelden) {
    if (!tafel) {
      tafel = document.createElement("div");
      tafel.style.cssText = 'position:fixed;inset:0;z-index:7000;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;padding:24px;text-align:center;background:#0f1115;color:#fff;font:16px "Roboto",system-ui,sans-serif';
      document.body.append(tafel);
    }
    tafel.textContent = "";
    const satz = document.createElement("p");
    satz.textContent = text;
    tafel.append(satz);
    if (anmelden) {
      const knopf = document.createElement("button");
      knopf.type = "button";
      knopf.style.cssText = "padding:10px 20px;border:1px solid rgba(255,255,255,.3);border-radius:4px;background:#232323;color:#fff;font:inherit;cursor:pointer";
      knopf.textContent = anmelden;
      knopf.addEventListener("click", () => { if (konto().loggedIn) konto().logout(); konto().login(); });
      tafel.append(knopf);
    }
  }

  async function holen() {
    if (!konto().enabled) return zeigen("Diese Karte ist nur für Angemeldete. Auf dieser Seite ist keine Anmeldung eingerichtet.");
    if (!konto().loggedIn) {
      if (ticket) return location.reload();   // abgemeldet: nichts Gesehenes stehen lassen
      return zeigen("Diese Karte ist nur für Mitglieder.", "Mit Discord anmelden");
    }
    try {
      ticket = (await konto().api("/karten-ticket?karte=" + encodeURIComponent(karte))).ticket;
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 503) zeigen(e.message, "Neu anmelden");
      else setTimeout(holen, 15000);   // Netz weg: noch einmal
      return;
    }
    if (tafel) { tafel.remove(); tafel = null; }
    window.S26Bloecke?.zusehenAusweis(ticket);
    fertig();
  }

  // Abgemeldet (hier oder in einem anderen Tab): die offene Karte sofort schliessen, nicht erst beim naechsten Ticket.
  const abgemeldet = () => { if (ticket && !konto().loggedIn) location.reload(); };
  window.addEventListener("s26abgemeldet", abgemeldet);
  window.addEventListener("storage", abgemeldet);

  window.S26Zusehen = {
    // Fuer fetch-Optionen an den Kartenserver; wartet, bis man angemeldet ist.
    kopf: () => bereit.then(() => ({ headers: { Authorization: "Bearer " + ticket } })),
  };
  const los = () => { holen(); setInterval(holen, 10 * 60000); };   // das Ticket gilt 15 Minuten
  if (document.body) los();
  else document.addEventListener("DOMContentLoaded", los);
})();
