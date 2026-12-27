// Werte aus den Statistiken rechnen. Schluessel:
//   "sum:<name>"                              Gesamtwert (summen() und worker.js uebersicht())
//   "mined|used|killed|crafted|custom|picked_up|dropped|broken|killed_by:minecraft:<id>"
//   "surf:<id>"                               Skill-Wert des Servers, z. B. surf:mining_experience
//   "event:<id>"                              Ergebnis eines Events (worker.js)
export const ARTEN = ["mined", "used", "killed", "crafted", "custom", "picked_up", "dropped", "broken", "killed_by"];

const zahl = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const summe = (o) => Object.values(o || {}).reduce((a, v) => a + zahl(v), 0);

// stats: {"minecraft:mined":{...}, "minecraft:custom":{...}, "surf:skills":{...}}
export function summen(stats) {
  const eigene = stats?.["minecraft:custom"] || {}, skills = stats?.["surf:skills"] || {};
  let weg = 0;
  for (const [k, v] of Object.entries(eigene)) if (k.endsWith("_one_cm") && !k.endsWith("fall_one_cm")) weg += zahl(v);
  let xp = 0, level = 0;
  for (const [k, v] of Object.entries(skills)) {
    if (k.endsWith("_experience")) xp += zahl(v);
    if (k.endsWith("_level")) level += zahl(v);
  }
  return {
    spielzeit: Math.floor(zahl(eigene["minecraft:play_time"]) / 20),
    weg,
    abgebaut: summe(stats?.["minecraft:mined"]),
    erlegt: summe(stats?.["minecraft:killed"]),
    tode: zahl(eigene["minecraft:deaths"]),
    hergestellt: summe(stats?.["minecraft:crafted"]),
    benutzt: summe(stats?.["minecraft:used"]),
    spruenge: zahl(eigene["minecraft:jump"]),
    xp,
    level,
  };
}

export const schluesselGut = (k) =>
  typeof k === "string" && k.length <= 90 &&
  (/^sum:[a-z0-9_]{1,20}$/.test(k) || /^(mined|used|killed|crafted|custom|picked_up|dropped|broken|killed_by):[a-z0-9_.-]{1,30}:[a-z0-9_./-]{1,50}$/.test(k) ||
    /^surf:[a-z0-9_]{1,50}$/.test(k) || /^event:[a-z0-9]{6,16}$/.test(k));
