/** Solar position (NOAA low-precision algorithm, about 0.01 deg). Azimuth clockwise from north, altitude includes refraction. */
export interface SunPos { azimuth: number; altitude: number }
const R = Math.PI / 180;
export function sunPosition(ms: number, lat: number, lon: number): SunPos {
  const d = ms / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * R;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R;
  const e = (23.439 - 0.00000036 * d) * R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = 280.46061837 + 360.98564736629 * d;
  const H = (gmst + lon) * R - ra;
  const p = lat * R;
  const alt = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(H));
  const a = alt / R;
  const refr = a > -1 ? 1.02 / Math.tan((a + 10.3 / (a + 5.11)) * R) / 60 : 0;
  return { azimuth: ((az / R) % 360 + 360) % 360, altitude: a + refr };
}
