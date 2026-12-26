// Sperrzonen und die Teilung der Karte in oeffentliche und geschuetzte Schicht (Vertrag Etappe 3, 5.10 und 5.11).
// Beides entscheidet der Server allein aus Welt, Dimension und Koordinaten, immer ganze Chunks.
import { zielDim, chunkDarin } from "./welten.js";
import { ohneHoehle } from "./hoehlen.js";

// Die aktiven Zonen unter den Namen, die ihre Dimensionen auf dem Server haben. Ein Hoehenbereich wird nicht ausgewertet:
// Die Karte hat je Spalte nur eine Oberflaeche, gesperrt wird deshalb die ganze Spalte (lieber zu viel als zu wenig).
export function sperren(zonen, welten) {
  const aus = [];
  for (const o of zonen) {
    const d = o.daten;
    if (!d.aktiv) continue;
    const welt = welten?.find((w) => w.id === o.welt);
    if (welten && !welt) continue;
    aus.push({ dim: welt ? zielDim(welt, o.dimension) : o.dimension, x1: d.x1 >> 4 << 4, z1: d.z1 >> 4 << 4, x2: d.x2 | 15, z2: d.z2 | 15 });
  }
  return aus;
}
export const gesperrt = (liste, dim, x, z) => {
  const d = ohneHoehle(dim);
  return liste.some((g) => g.dim === d && x >= g.x1 && x <= g.x2 && z >= g.z1 && z <= g.z2);
};
export const chunkGesperrt = (liste, dim, cx, cz) => gesperrt(liste, dim, cx * 16, cz * 16);

// Oeffentlich ist ein Chunk nur, wenn er ganz in EINEM Gebiet liegt. Alles Gemischte gilt als geschuetzt.
export const chunkOeffentlich = (welt, dim, cx, cz) =>
  welt.gebiete.some((g) => g.dim === dim && cx * 16 >= g.x1 && cx * 16 + 15 <= g.x2 && cz * 16 >= g.z1 && cz * 16 + 15 <= g.z2);

// Was eine Mod beim Abgleich anfragen darf: alte nur in den Gebieten, neue mit geschuetzter Schicht ueberall; nie in Sperrzonen.
export const abgleichErlaubt = (welt, zonen, geschuetzt) => (d, cx, cz) =>
  (!welt || geschuetzt || chunkDarin(welt, d, cx, cz)) && !chunkGesperrt(zonen, welt ? zielDim(welt, d) : d, cx, cz);
