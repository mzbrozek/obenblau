import type { Forecast } from './types.ts';

const HOUR = 3600000;
/** The site fetches one forecast an hour for everybody. Up to this age it is used as it is. */
export const SHARED_FOR = 3 * HOUR;
/** An older one is still better than none, as long as it reaches tomorrow evening. */
export const LAST_RESORT = 9 * HOUR;

/** A clock that runs a little slow must not make a new forecast look unusable. */
export function usable(f: Forecast | null, points: number, now: number, max: number): f is Forecast {
  if (!f || !Array.isArray(f.points) || !Array.isArray(f.hours)) return false;
  const age = now - Date.parse(f.issued);
  return age > -HOUR && age < max && f.points.length === points;
}

/** The shared forecast if it is recent, otherwise a direct one, otherwise the shared one while it still serves. */
export async function newest(points: number, now: number, shared: () => Promise<Forecast>, direct: () => Promise<Forecast>): Promise<Forecast> {
  const f = await shared().catch(() => null);
  if (usable(f, points, now, SHARED_FOR)) return f;
  try { return await direct(); } catch (err) { if (usable(f, points, now, LAST_RESORT)) return f; throw err; }
}

/** Whole metres and thousandths: far finer than the forecast, and a fraction of the download. */
export function compact(f: Forecast): Forecast {
  const m = (v: (number | null)[]) => v.map((x) => (x === null ? null : Math.round(x))), p = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000);
  return { ...f, points: f.points.map((q) => ({ id: q.id, top: m(q.top), lo: m(q.lo), hi: m(q.hi), p: p(q.p), upperCloud: p(q.upperCloud) })) };
}
