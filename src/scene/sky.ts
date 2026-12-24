/** Art-directed sky keyed by true sun altitude. Linear light values. */
type C = [number, number, number];
interface Key { a: number; sun: C; amb: C; zen: C; hor: C; glow: C; night: number; exposure: number }
const K: Key[] = [
  { a: -14, sun: [0, 0, 0], amb: [0.020, 0.030, 0.060], zen: [0.004, 0.008, 0.022], hor: [0.014, 0.024, 0.052], glow: [0, 0, 0], night: 1, exposure: 2.1 },
  { a: -8, sun: [0, 0, 0], amb: [0.045, 0.068, 0.135], zen: [0.012, 0.027, 0.078], hor: [0.060, 0.085, 0.150], glow: [0.10, 0.035, 0.020], night: 0.85, exposure: 1.8 },
  { a: -3, sun: [0, 0, 0], amb: [0.15, 0.19, 0.32], zen: [0.045, 0.095, 0.235], hor: [0.27, 0.27, 0.36], glow: [0.55, 0.19, 0.07], night: 0.35, exposure: 1.4 },
  { a: 0, sun: [1.0, 0.27, 0.10], amb: [0.23, 0.27, 0.42], zen: [0.075, 0.155, 0.36], hor: [0.42, 0.38, 0.45], glow: [0.95, 0.36, 0.11], night: 0.08, exposure: 1.55 },
  { a: 4, sun: [2.9, 1.35, 0.62], amb: [0.29, 0.37, 0.56], zen: [0.026, 0.120, 0.47], hor: [0.40, 0.48, 0.68], glow: [0.75, 0.38, 0.15], night: 0, exposure: 1.45 },
  { a: 12, sun: [3.9, 2.75, 1.85], amb: [0.36, 0.49, 0.74], zen: [0.012, 0.098, 0.48], hor: [0.27, 0.50, 0.86], glow: [0.28, 0.19, 0.10], night: 0, exposure: 1.35 },
  { a: 30, sun: [4.5, 3.9, 3.2], amb: [0.42, 0.58, 0.86], zen: [0.010, 0.092, 0.48], hor: [0.25, 0.51, 0.90], glow: [0.10, 0.08, 0.05], night: 0, exposure: 1.25 },
];
export function skyAt(alt: number): Key {
  if (alt <= K[0].a) return K[0]; if (alt >= K[K.length - 1].a) return K[K.length - 1];
  let i = 0; while (K[i + 1].a < alt) i++;
  const p = K[i], q = K[i + 1]; let t = (alt - p.a) / (q.a - p.a); t = t * t * (3 - 2 * t);
  const m = (x: number, y: number) => x + (y - x) * t, c = (x: C, y: C): C => [m(x[0], y[0]), m(x[1], y[1]), m(x[2], y[2])];
  return { a: alt, sun: c(p.sun, q.sun), amb: c(p.amb, q.amb), zen: c(p.zen, q.zen), hor: c(p.hor, q.hor), glow: c(p.glow, q.glow), night: m(p.night, q.night), exposure: m(p.exposure, q.exposure) };
}
