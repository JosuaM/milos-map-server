// Sperrzonen und die Teilung der Karte in oeffentliche und geschuetzte Schicht (Vertrag Etappe 3, 5.10 und 5.11).
// Beides entscheidet der Server allein aus Welt, Dimension und Koordinaten, immer ganze Chunks.
import { zielDim, chunkDarin } from "./welten.js";
import { ohneHoehle, istHoehle, trifft } from "./hoehlen.js";

// Die aktiven Zonen unter den Namen, die ihre Dimensionen auf dem Server haben, mit ihrer Wahl zu Oberflaeche und Hoehe.
export function sperren(zonen, welten) {
  const aus = [];
  for (const o of zonen) {
    const d = o.daten;
    if (!d.aktiv) continue;
    const welt = welten?.find((w) => w.id === o.welt);
    if (welten && !welt) continue;
    aus.push({ dim: welt ? zielDim(welt, o.dimension) : o.dimension, x1: d.x1 >> 4 << 4, z1: d.z1 >> 4 << 4, x2: d.x2 | 15, z2: d.z2 | 15,
      ...(d.oberflaeche === false ? { oberflaeche: false } : {}), ...(d.hoehe ? { hoehe: d.hoehe } : {}) });
  }
  return aus;
}
export const gesperrt = (liste, dim, x, z) => {
  const d = ohneHoehle(dim);
  return liste.some((g) => g.dim === d && x >= g.x1 && x <= g.x2 && z >= g.z1 && z <= g.z2);
};
// Fuer die Karte selbst: zaehlt die Wahl zu Oberflaeche und Hoehe mit. Eine Sperrzone laesst den Bestand stehen; weil eine
// Hoehlenspalte immer ganz gemeldet wird, wird unter der Erde deshalb der ganze beruehrte Abschnitt (40 Bloecke) nicht angenommen.
// Orte von Spielern und Biome fragen gesperrt(): Dort gilt jede Zone ganz.
export const kartenSperre = (liste, dim, x, z) => {
  const d = ohneHoehle(dim), hoehle = istHoehle(dim);
  return liste.some((g) => g.dim === d && x >= g.x1 && x <= g.x2 && z >= g.z1 && z <= g.z2 && (hoehle ? !!trifft(g, dim) : g.oberflaeche !== false));
};
export const chunkGesperrt = (liste, dim, cx, cz) => kartenSperre(liste, dim, cx * 16, cz * 16);

// Oeffentlich ist ein Chunk nur, wenn er ganz in EINEM Gebiet liegt. Alles Gemischte gilt als geschuetzt.
export const chunkOeffentlich = (welt, dim, cx, cz) =>
  welt.gebiete.some((g) => g.dim === dim && cx * 16 >= g.x1 && cx * 16 + 15 <= g.x2 && cz * 16 >= g.z1 && cz * 16 + 15 <= g.z2);

// Was eine Mod beim Abgleich anfragen darf: alte nur in den Gebieten, neue mit geschuetzter Schicht ueberall; nie in Sperrzonen.
export const abgleichErlaubt = (welt, zonen, geschuetzt) => (d, cx, cz) =>
  (!welt || geschuetzt || chunkDarin(welt, d, cx, cz)) && !chunkGesperrt(zonen, welt ? zielDim(welt, d) : d, cx, cz);
