// Wohin die Oberflaechen fuer ein Spielerprofil verlinken (Home, docs/karten-zukunft/bedienmodell.md §6). Einstellung der
// Installation: SPIELERQUELLE in wrangler.jsonc, je Karte {"name","profil"?: ".../{uuid}","suche"?,"api"?}. "profil" und "suche"
// sind nur Links. Nur "api" (eine tRPC-Adresse) fragt der Server selbst, und nur fuer die Spielersuche (spielersuche.js);
// an die Oberflaechen geht sie nicht. Ohne gueltigen Eintrag gibt es keine Quelle.
const adresse = (v) => (typeof v === "string" && v.length <= 200 && /^https:\/\/[a-z0-9.-]+\/[^\s"<>]*$/i.test(v) ? v : "");

const eintrag = (env, karte) => {
  try { return JSON.parse(env.SPIELERQUELLE || "{}")[karte]; } catch { return null; }
};

export const abfragequelle = (env, karte) => adresse(eintrag(env, karte)?.api);

export function spielerquelle(env, karte) {
  const q = eintrag(env, karte);
  const name = typeof q?.name === "string" ? q.name.slice(0, 40) : "";
  const profil = adresse(q?.profil).includes("{uuid}") ? q.profil : "", suche = adresse(q?.suche);
  return name && (profil || suche) ? { name, ...(profil ? { profil } : {}), ...(suche ? { suche } : {}) } : undefined;
}
