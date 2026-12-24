import type { Horizons, Place } from './types.ts';
import type { FogModel, FogState } from './field.ts';
import { sunPosition } from './sun.ts';

export const MIN = 60000;
export function horizonAngle(h: Horizons, id: string, az: number): number | null {
  const a = h.places[id]; if (!a) return null; const n = a.length, x = (((az % 360) + 360) % 360) / (360 / n), i = Math.floor(x) % n, k = x - Math.floor(x);
  return (a[i] * (1 - k) + a[(i + 1) % n] * k) / 10;
}
/** True when the middle of the sun's disc clears the real ridgeline. */
export function sunClears(h: Horizons, p: Place, ms: number) { const s = sunPosition(ms, p.lat, p.lon); return s.altitude > Math.max(0, horizonAngle(h, p.id, s.azimuth) ?? 0); }
export interface Interval { from: number; to: number }
export function sunIntervals(h: Horizons, p: Place, from: number, to: number, step = 2 * MIN): Interval[] {
  const out: Interval[] = []; let cur: Interval | null = null;
  for (let t = from; t <= to; t += step) { if (sunClears(h, p, t)) { if (cur) cur.to = t; else cur = { from: t, to: t }; } else if (cur) { out.push(cur); cur = null; } }
  if (cur) out.push(cur); return out.filter((i) => i.to > i.from);
}
const phi = (z: number) => 1 / (1 + Math.exp(-1.702 * z)); // logistic approximation to the normal CDF
/** Probability that an altitude is in clear air above (or free of) the fog layer. */
export function aboveFog(f: FogState, elev: number) { if (f.top == null || f.p <= 0) return 1 - f.p; const sigma = Math.max(40, ((f.hi ?? f.top) - (f.lo ?? f.top)) / 2.563); return 1 - f.p * (1 - phi((elev - f.top) / sigma)); }
export function sunChance(f: FogState, elev: number) { return aboveFog(f, elev) * (1 - Math.max(0, f.upperCloud - 0.25) / 0.75); }

export interface Outlook { place: Place; arrive: number; sunFrom: number | null; sunUntil: number | null; sunMin: number; expectedMin: number; chance: number; intervals: Interval[]; broken: boolean }
/** Below this chance the app does not call it sun. The accuracy figures are measured with the same limit. */
export const MIN_CHANCE = 0.55, MIN_MINUTES = 30;
const SHORTEST = 20 * MIN; // a shorter gap in the cloud is no reason to travel
/** Direct sun after arrival: the sun clears the ridgeline and the forecast makes a clear sky likely enough at that time. */
export function outlook(place: Place, arrive: number, dayEnd: number, hz: Horizons, fog: FogModel): Outlook {
  const step = 5 * MIN, runs: (Interval & { exp: number })[] = [];
  for (const i of sunIntervals(hz, place, arrive, Math.min(dayEnd, fog.ms.at(-1)!))) {
    let cur: (typeof runs)[number] | null = null;
    for (let t = i.from; t < i.to; t += step) {
      const to = Math.min(t + step, i.to), c = sunChance(fog.at(place.lat, place.lon, (t + to) / 2), place.elev);
      if (c < MIN_CHANCE) { cur = null; continue; }
      if (cur) cur.to = to; else runs.push((cur = { from: t, to, exp: 0 }));
      cur.exp += (c * (to - t)) / MIN;
    }
  }
  const kept = runs.filter((r) => r.to - r.from >= SHORTEST), intervals = kept.map(({ from, to }) => ({ from, to })), sun = kept.reduce((a, r) => a + (r.to - r.from) / MIN, 0), exp = kept.reduce((a, r) => a + r.exp, 0);
  return { place, arrive, sunFrom: intervals[0]?.from ?? null, sunUntil: intervals.at(-1)?.to ?? null, sunMin: Math.round(sun), expectedMin: Math.round(exp), chance: sun ? exp / sun : 0, intervals, broken: intervals.some((x, k) => k > 0 && x.from - intervals[k - 1].to >= SHORTEST) };
}
export type Sky = 'fog' | 'fogUnderCloud' | 'maybeFog' | 'cloud' | 'sun' | 'clear';
/** What the headline may claim about the home town. A fog top is only worth quoting when the sky above it is open. */
export function skyOver(f: FogState, elev: number, past = false): Sky {
  const under = f.top != null && f.top > elev + 30, grey = f.upperCloud > (past ? 0.5 : 0.6);
  if (under && f.p > (past ? 0.5 : 0.6)) return grey ? 'fogUnderCloud' : 'fog';
  if (grey) return 'cloud';
  if (under && f.p > 0.35 && !past) return 'maybeFog';
  return !past && f.p < 0.2 && f.upperCloud < 0.35 ? 'sun' : 'clear';
}
/** How long to hold back the departure when the sun starts well after the earliest arrival: be there about 40 minutes before it, in steps of 10. */
export const holdBack = (o: Outlook) => Math.max(0, Math.floor(((o.sunFrom ?? o.arrive) - o.arrive - 40 * MIN) / (10 * MIN)) * 10 * MIN);
/** Worth of one connection: minutes of sun, less a share of the travelling and of the waiting before the sun comes. */
export const worth = (o: Outlook, minutes: number) => o.expectedMin - 0.3 * minutes - (0.2 * Math.max(0, (o.sunFrom ?? o.arrive) - o.arrive)) / MIN;
export const worthIt = (o: Outlook) => o.chance >= MIN_CHANCE && o.expectedMin >= MIN_MINUTES;
export function rank(list: Outlook[]) { return [...list].sort((a, b) => b.expectedMin - a.expectedMin || a.arrive - b.arrive); }

const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function zurich(ms: number) { const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute }; }
/** Epoch ms of a Zurich wall-clock time, correct across DST changes. */
export function zurichMs(date: string, time: string) { const guess = Date.parse(`${date}T${time}:00Z`); for (const off of [1, 2]) { const t = guess - off * 3600000, z = zurich(t); if (z.date === date && z.time === time) return t; } return guess - 3600000; }
