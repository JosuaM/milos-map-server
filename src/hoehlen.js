// Hoehlenkarte der Gemeinschaftskarte. Je 40 Bloecke Hoehe sind eine eigene "Dimension" (overworld_ha, _hb, _hc, _hd, mit dem
// Praefix der Welt davor). Eine Spalte darin traegt bis zu drei Hoehlenboeden mit ihrer echten Hoehe, daraus zeigen Mod und
// Webseite stufenlos den hoechsten Boden unter der gewaehlten Hoehe. Sie liegt ausschliesslich in der geschuetzten Schicht: Nur angemeldete Mitglieder sehen sie. Sperrzonen und
// ausgeblendete Gebiete der Oberwelt gelten fuer sie mit. Die Mod (share/core/Caves.java) und die Webseite benutzen dieselben Werte.
export const STUFEN = { ha: 40, hb: 0, hc: -40, hd: 80 };   // Mitte des Abschnitts
export const STUFEN_Y = Object.values(STUFEN);
// Tiefster und hoechster Boden je Abschnitt.
const BEREICH = { ha: [20, 59], hb: [-20, 19], hc: [-64, -21], hd: [60, 99] };
const HOEHLE = /(^|_)overworld_h[abcd]$/;
export const istHoehle = (dim) => HOEHLE.test(dim);
export const ohneHoehle = (dim) => (istHoehle(dim) ? dim.slice(0, -3) : dim);
// Was eine Sperr- oder Loeschzone in dieser Dimension trifft. oberflaeche (false = bleibt) und hoehe {von,bis} (Y unter der Erde,
// ohne = alles) sind wahlfrei, ohne beide gilt die ganze Spalte. Zurueck: true = die ganze Spalte, [von, bis] = nur die Boeden
// in diesem Bereich, false = nichts.
export function trifft(g, dim) {
  if (!istHoehle(dim)) return g.oberflaeche !== false;
  if (!g.hoehe) return true;
  const [tief, hoch] = BEREICH[dim.slice(-2)], { von, bis } = g.hoehe;
  if (von > hoch || bis < tief) return false;
  return von <= tief && bis >= hoch ? true : [von, bis];
}
// Ein pausiertes Gebiet (Loeschzone "pausieren") nimmt nur nichts Neues an; was schon da ist, wird weiter gezeigt.
export const pausiert = (g) => g.modus === "pausieren";
// Die Treffer mehrerer Zonen zusammen: true, eine Liste von Bereichen oder false.
export function zusammen(treffer) {
  const bereiche = [];
  for (const t of treffer) {
    if (t === true) return true;
    if (t) bereiche.push(t);
  }
  return bereiche.length ? bereiche : false;
}
export const imBereich = (bereiche, y) => bereiche.some(([von, bis]) => y >= von && y <= bis);
// Hoehlen duerfen hoechstens diesen Anteil der Schreibaufrufe der geschuetzten Schicht verbrauchen, der Rest bleibt der Oberflaeche.
export const ANTEIL = 0.5;
