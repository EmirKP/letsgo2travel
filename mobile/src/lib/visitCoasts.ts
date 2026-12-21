import { geoContains } from "d3-geo";

// These boxes are far from international borders. The general map erases
// central Istanbul and cuts through Dubai. Never snap an offshore GPS fix to land.
// undefined = use the usual border check; null = inside a box but too uncertain.
export async function visitCoast(lat: number, lon: number, accuracy: number) {
  const code = lat >= 40.86 && lat <= 41.21 && lon >= 28.5 && lon <= 29.4 ? "TR"
    : lat >= 25.05 && lat <= 25.35 && lon >= 55.11 && lon <= 55.44 ? "AE" : undefined;
  if (!code) return undefined;
  const geometry = (await import("../data/visitCoasts.json")).default[code];
  const land = { type: "Feature" as const, properties: {code},
    geometry: geometry as { type: "MultiPolygon"; coordinates: number[][][][] } };
  if (!geoContains(land, [lon,lat])) return null;
  const radius = (accuracy + 100) / 111200;
  for (let i=0; i<16; i++) {
    const angle = i * Math.PI / 8;
    const x = lon + radius * Math.cos(angle) / Math.cos(lat * Math.PI / 180);
    if (!geoContains(land, [x,lat + radius * Math.sin(angle)])) return null;
  }
  return code;
}
