// Hoehlenstufen der Gemeinschaftskarte. Eine Stufe ist eine eigene "Dimension" (overworld_ha, _hb, _hc, mit dem Praefix der
// Welt davor) und liegt ausschliesslich in der geschuetzten Schicht: Nur angemeldete Mitglieder sehen sie. Sperrzonen und
// ausgeblendete Gebiete der Oberwelt gelten fuer sie mit. Die Mod (share/core/Caves.java) und die Webseite benutzen dieselben Werte.
export const STUFEN = { ha: 40, hb: 0, hc: -40 };
export const STUFEN_Y = Object.values(STUFEN);
const HOEHLE = /(^|_)overworld_h[abc]$/;
export const istHoehle = (dim) => HOEHLE.test(dim);
export const ohneHoehle = (dim) => (istHoehle(dim) ? dim.slice(0, -3) : dim);
// Hoehlen duerfen hoechstens diesen Anteil der Schreibaufrufe der geschuetzten Schicht verbrauchen, der Rest bleibt der Oberflaeche.
export const ANTEIL = 0.5;
