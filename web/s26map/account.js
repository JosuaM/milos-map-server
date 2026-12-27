// Discord-Anmeldung der Webseite und der Karte: Konto, eigene Marker (Name und Lage).
// Wird nur aktiv, wenn in config.js eine Server-Adresse steht. Der Server prueft jede Aenderung selbst.
(function () {
  if (window.S26Account) return;   // site.js laedt die Datei auch: einmal genuegt
  const API = String(window.S26_API || "").replace(/\/+$/, "");
  const TOKEN = "s26_login";
  let names = {}, me = null, onChange = () => {}, nochmal = 0, nochmalMs = 5000;
  const DOMAIN = "";   // eine Adresse, die Anmeldung bleibt im Speicher des Browsers
  const keks = () => (DOMAIN ? (new RegExp("(?:^|; )" + TOKEN + "=([^;]*)").exec(document.cookie) || [])[1] || "" : "");
  const setzeKeks = (v) => { if (DOMAIN) document.cookie = TOKEN + "=" + v + "; Path=/; SameSite=Lax; Max-Age=" + (v ? 30 * 86400 : 0) + DOMAIN; };
  const read = () => {
    try {
      if (!DOMAIN) return localStorage.getItem(TOKEN) || "";
      const k = keks(), l = localStorage.getItem(TOKEN) || "";
      // Der Keks gilt fuer beide Adressen. Fehlt er, wurde auf der anderen abgemeldet - ausser bei Anmeldungen von frueher.
      if (k) { if (k !== l) localStorage.setItem(TOKEN, k); return k; }
      if (l && !localStorage.getItem(TOKEN + "_keks")) { setzeKeks(l); localStorage.setItem(TOKEN + "_keks", "1"); return l; }
      if (l) localStorage.removeItem(TOKEN);
      return "";
    } catch (e) { return keks(); }
  };
  const write = (v) => {
    setzeKeks(v);
    try {
      v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN);
      if (v && DOMAIN) localStorage.setItem(TOKEN + "_keks", "1");
    } catch (e) {}
  };
  const melden = () => { onChange(); window.dispatchEvent(new Event("s26konto")); };
  // Der letzte Stand bleibt im Browser: Kopf und Konto sind beim naechsten Seitenaufruf sofort da, der Server frischt sie danach auf.
  const STAND = "s26_me";
  const merke = () => {
    try { me ? localStorage.setItem(STAND, JSON.stringify({ t: read().slice(-24), me, names })) : localStorage.removeItem(STAND); } catch (e) {}
  };
  try {
    const alt = JSON.parse(localStorage.getItem(STAND) || "null");
    if (alt && read() && alt.t === read().slice(-24)) { me = alt.me; names = alt.names || {}; }
  } catch (e) {}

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
    if (r.status === 401) { write(""); me = null; merke(); }
    if (!r.ok) throw Object.assign(new Error(data.error || "Der Server antwortet nicht."), { status: r.status });
    return data;
  }

  async function refresh() {
    if (!API) return;
    const namen = call("/names").then((n) => { names = n; }, (e) => console.warn(e));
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
    await namen;
    merke();
    melden();
  }

  // Eigener Name gilt nur, solange der Marker in der Verwaltung nicht neu benannt wurde (orig = Titel beim Umbenennen)
  function title(id, original) {
    const n = names[id];
    return n && n.name && n.orig === original ? n.name : original;
  }
  // Selbst verschobene Lage eines Markers (Blockkoordinaten) oder null
  const pos = (id) => (names[id] && Number.isFinite(names[id].x) ? { x: names[id].x, z: names[id].z } : null);
  const canRename = (id) => !!me && (me.all || me.markers.includes(id));

  // was: { name } und/oder { x, z }
  async function marker(id, was) {
    await call("/names/" + encodeURIComponent(id), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(was) });
    await refresh();
  }
  const rename = (id, name) => marker(id, { name });

  // In einem anderen Fenster oder Tab abgemeldet: hier sofort auch (sonst erst beim naechsten Abruf).
  window.addEventListener("storage", (e) => { if ((e.key === TOKEN || e.key === null) && me && !read()) { me = null; melden(); } });

  window.S26Account = {
    enabled: !!API,
    get me() { return me; },
    title, pos, canRename, rename, marker, refresh,
    // Aus dem Rahmen von karte.example.org heraus: Discord laesst sich nicht einbetten, also das ganze Fenster.
    login: () => {
      // Zurueck geht es auf dieselbe Adresse (o), im Rahmen auf den Rahmen selbst (r = sein Pfad).
      // Neben map.html reicht der Dateiname, ueberall sonst der ganze Pfad.
      const zurueck = (pfad) => {
        if (!pfad.startsWith("/s26map/")) return pfad;
        const datei = pfad.split("/").pop() || "map.html";
        // Die Adresse kommt ohne ".html" an (verwalten, bearbeiten): Der Anmelde-Server braucht den Dateinamen.
        return datei.includes(".") ? datei : datei + ".html";
      };
      let r = zurueck(location.pathname);
      try { if (window.top !== window) r = zurueck(window.top.location.pathname); } catch (e) {}
      const ziel = API + "/login?r=" + encodeURIComponent(r) + "&o=" + encodeURIComponent(location.origin);
      try { window.top.location.href = ziel; } catch (e) { location.href = ziel; }
    },
    // Fuer Dorf-/Schlossplan: Zugriff auf den Server (nur mit Anmeldung noetig, wo der Server es verlangt)
    api: call, API,
    get loggedIn() { return !!read(); },
    get role() { return me && me.role || ""; },   // "owner" | "editor" | ""
    imgUrl: (id) => API + "/img/" + encodeURIComponent(id),
    logout: () => { write(""); me = null; merke(); melden(); window.dispatchEvent(new Event("s26abgemeldet")); },
    onChange: (fn) => { onChange = fn; }
  };
})();
