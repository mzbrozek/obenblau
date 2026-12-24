import type { Forecast, GridPoint } from './types.ts';
import { toLV95 } from './lv95.ts';

export interface FogState { top: number | null; lo: number | null; hi: number | null; p: number; upperCloud: number }
const EXTENT = { e0: 2470000, e1: 2850000, n0: 1060000, n1: 1310000 };

/** Space and time interpolation of the forecast grid. Fog height is weighted by fog probability, so clear points do not drag it down. */
export class FogModel {
  forecast: Forecast; ms: number[]; private pts: { e: number; n: number; i: number }[]; private near = new Map<string, { i: number; w: number }[]>();
  constructor(forecast: Forecast, grid: GridPoint[]) {
    this.forecast = forecast; this.ms = forecast.hours.map((h) => Date.parse(h));
    const idx = new Map(forecast.points.map((p, i) => [p.id, i]));
    this.pts = grid.filter((g) => idx.has(g.id)).map((g) => ({ ...toLV95(g.lat, g.lon), i: idx.get(g.id)! }));
  }
  private weights(e: number, n: number) {
    const key = `${Math.round(e / 500)},${Math.round(n / 500)}`; let w = this.near.get(key);
    if (!w) { w = this.pts.map((p) => ({ i: p.i, w: 1 / (((p.e - e) / 1000) ** 2 + ((p.n - n) / 1000) ** 2 + 9) ** 1.4 })).sort((a, b) => b.w - a.w).slice(0, 6); const s = w.reduce((a, b) => a + b.w, 0); w.forEach((x) => (x.w /= s)); this.near.set(key, w); }
    return w;
  }
  atHour(e: number, n: number, h: number): FogState {
    let p = 0, c = 0, wt = 0, top = 0, lo = 0, hi = 0;
    for (const { i, w } of this.weights(e, n)) { const f = this.forecast.points[i], q = f.p[h] ?? 0; p += w * q; c += w * (f.upperCloud[h] ?? 0); const t = f.top[h]; if (t != null) { const k = w * (q + 0.02); wt += k; top += k * t; lo += k * (f.lo[h] ?? t); hi += k * (f.hi[h] ?? t); } }
    return wt > 1e-6 ? { top: top / wt, lo: lo / wt, hi: hi / wt, p, upperCloud: c } : { top: null, lo: null, hi: null, p, upperCloud: c };
  }
  /** Hour index and blend for a moment, clamped to the forecast. */
  slot(ms: number) { const n = this.ms.length; if (ms <= this.ms[0]) return { h: 0, k: 0 }; if (ms >= this.ms[n - 1]) return { h: Math.max(0, n - 2), k: n > 1 ? 1 : 0 }; let h = Math.min(n - 2, Math.floor((ms - this.ms[0]) / 3600000)); while (this.ms[h + 1] < ms) h++; while (this.ms[h] > ms) h--; return { h, k: (ms - this.ms[h]) / (this.ms[h + 1] - this.ms[h]) }; }
  covers(ms: number) { return ms >= this.ms[0] && ms <= this.ms[this.ms.length - 1]; }
  at(lat: number, lon: number, ms: number): FogState {
    const { e, n } = toLV95(lat, lon), { h, k } = this.slot(ms), a = this.atHour(e, n, h), b = this.atHour(e, n, Math.min(h + 1, this.ms.length - 1));
    const m = (x: number | null, y: number | null) => (x == null ? y : y == null ? x : x + (y - x) * k);
    return { top: m(a.top, b.top), lo: m(a.lo, b.lo), hi: m(a.hi, b.hi), p: a.p + (b.p - a.p) * k, upperCloud: a.upperCloud + (b.upperCloud - a.upperCloud) * k };
  }
  /** Texture data for the renderer, north row first. Where this hour has no fog, the height of the hour it is blended with is used, so fog comes and goes in place instead of sinking to sea level. */
  raster(h: number, blend = h, w = 96, rows = 64) {
    const data = new Float32Array(w * rows * 4), gaps: number[] = []; let sum = 0, n = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < w; x++) { const e = EXTENT.e0 + ((x + 0.5) / w) * (EXTENT.e1 - EXTENT.e0), nn = EXTENT.n1 - ((y + 0.5) / rows) * (EXTENT.n1 - EXTENT.n0), s = this.atHour(e, nn, h), top = s.top ?? (blend === h ? null : this.atHour(e, nn, blend).top); if (top == null) gaps.push((y * w + x) * 4); else { sum += top; n++; } data.set([(top ?? 0) / 1000, s.top == null ? 0 : s.p, s.top == null ? 0 : ((s.hi! - s.lo!) / 2000), s.upperCloud], (y * w + x) * 4); }
    for (const i of gaps) data[i] = n ? sum / n / 1000 : 0;
    return { w, h: rows, data };
  }
}
