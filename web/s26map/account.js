// Discord-Anmeldung auf der Karte: angemeldete Mitglieder koennen ihre eigenen Marker umbenennen.
// Wird nur aktiv, wenn in config.js eine Server-Adresse steht. Der Server prueft jede Aenderung selbst.
(function () {
  const API = String(window.S26_API || "").replace(/\/+$/, "");
  const TOKEN = "s26_login";
  let names = {}, me = null, onChange = () => {}, nochmal = 0, nochmalMs = 5000;
  const read = () => { try { return localStorage.getItem(TOKEN) || ""; } catch (e) { return ""; } };
  const write = (v) => { try { v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN); } catch (e) {} };

  // Rueckkehr von der Anmeldung: der Schluessel steht hinter dem # und wird sofort aus der Adresse entfernt
  if (API && location.hash.startsWith("#login=")) {
    write(location.hash.slice(7));
    history.replaceState(null, "", location.pathname + location.search);
  }

  async function call(path, options) {
    const o = Object.assign({ headers: {} }, options);
    if (read()) o.headers.Authorization = "Bearer " + read();
    const r = await fetch(API + path, o);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { write(""); me = null; }
    if (!r.ok) throw Object.assign(new Error(data.error || "Der Server antwortet nicht."), { status: r.status });
    return data;
  }

  async function refresh() {
    if (!API) return;
    try { names = await call("/names"); } catch (e) { console.warn(e); }
    clearTimeout(nochmal);
    if (!read()) me = null;
    else {
      try { me = await call("/me"); nochmalMs = 5000; }
      catch (e) {
        console.warn(e);
        // Kurz kein Netz ist keine Abmeldung: der Stand bleibt, gleich noch einmal fragen (bei 401 ist der Schluessel schon weg).
        if (read()) { nochmal = setTimeout(refresh, nochmalMs); nochmalMs = Math.min(300000, nochmalMs * 2); }
      }
    }
    onChange();
  }

  // Eigener Name gilt nur, solange der Marker in der Verwaltung nicht neu benannt wurde (orig = Titel beim Umbenennen)
  function title(id, original) {
    const n = names[id];
    return n && n.orig === original ? n.name : original;
  }
  const canRename = (id) => !!me && (me.all || me.markers.includes(id));

  async function rename(id, name) {
    await call("/names/" + encodeURIComponent(id), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    await refresh();
  }

  // In einem anderen Fenster oder Tab abgemeldet: hier sofort auch (sonst erst beim naechsten Abruf).
  window.addEventListener("storage", (e) => { if ((e.key === TOKEN || e.key === null) && me && !read()) { me = null; onChange(); } });

  window.S26Account = {
    enabled: !!API,
    get me() { return me; },
    title, canRename, rename, refresh,
    // Aus dem Rahmen von karte.example.org heraus: Discord laesst sich nicht einbetten, also das ganze Fenster.
    login: () => {
      // Zurueck geht es auf dieselbe Adresse (o), im Rahmen auf den Rahmen selbst (r = sein Pfad).
      let r = location.pathname.split("/").pop() || "map.html";
      // Die Adresse kommt ohne ".html" an (verwalten, bearbeiten): Der Anmelde-Server braucht den Dateinamen.
      if (!r.includes(".")) r += ".html";
      // Ausnahme: in der Verwaltung (s26map/verwalten.html) ist es wieder die Seite neben map.html.
      try {
        if (window.top !== window) {
          const oben = window.top.location.pathname;
          r = oben.startsWith("/s26map/") ? oben.split("/").pop().replace(/(\.html)?$/, ".html") : oben;
        }
      } catch (e) {}
      const ziel = API + "/login?r=" + encodeURIComponent(r) + "&o=" + encodeURIComponent(location.origin);
      try { window.top.location.href = ziel; } catch (e) { location.href = ziel; }
    },
    // Fuer Dorf-/Schlossplan: Zugriff auf den Server (nur mit Anmeldung noetig, wo der Server es verlangt)
    api: call, API,
    get loggedIn() { return !!read(); },
    get role() { return me && me.role || ""; },   // "owner" | "editor" | ""
    imgUrl: (id) => API + "/img/" + encodeURIComponent(id),
    logout: () => { write(""); me = null; onChange(); window.dispatchEvent(new Event("s26abgemeldet")); },
    onChange: (fn) => { onChange = fn; }
  };
})();
