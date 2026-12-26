// Merker fuer den Notfall-Weg der Verwaltungsseite (s26map/verwalten.html): der Betreiber-Schluessel, bis der Browser neu startet.
// Gemerkt wird verschluesselt: der Text liegt im localStorage, der Schluessel dazu in einem Sitzungs-Cookie, das mit dem
// Browser verschwindet. Er steht nie im Klartext im Cookie oder Speicher.
(() => {
  const COOKIE = "s26sitzung", MERKER = "S26_SITZUNG";
  const ausB64 = (t) => Uint8Array.from(atob(t), (z) => z.charCodeAt(0));
  const inB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
  const aes = (bytes, wofuer) => crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [wofuer]);
  const setzeCookie = (wert, zusatz = "") => { document.cookie = `${COOKIE}=${wert}; Path=/; SameSite=Strict${location.protocol === "https:" ? "; Secure" : ""}${zusatz}`; };

  /** Was seit dem Browserstart gemerkt wurde: { betreiber? }. */
  async function lies() {
    try {
      const k = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
      const m = JSON.parse(localStorage.getItem(MERKER));
      if (!k || !m) return {};
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: ausB64(m.iv) }, await aes(ausB64(k[1]), "decrypt"), ausB64(m.daten))));
    } catch {
      return {};
    }
  }

  async function merke(neues) {
    try {
      const alles = { ...(await lies()), ...neues };
      const k = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
      const daten = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(k, "encrypt"), new TextEncoder().encode(JSON.stringify(alles)));
      localStorage.setItem(MERKER, JSON.stringify({ iv: inB64(iv), daten: inB64(daten) }));
      setzeCookie(inB64(k));
    } catch { /* ohne Speicher gilt die Anmeldung nur, bis die Seite zugeht */ }
  }

  function vergessen() {
    try { localStorage.removeItem(MERKER); } catch { /* nichts gemerkt */ }
    setzeCookie("", "; Max-Age=0");
  }

  window.S26Anmeldung = { lies, merke, vergessen };
})();
