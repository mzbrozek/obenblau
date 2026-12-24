import type { Home, Place } from './types.ts';
import { MIN, zurich } from './plan.ts';
export interface Stop { name: string; lat: number; lon: number; ms: number }
export interface Trip { depart: number; arriveStation: number; arrive: number; minutes: number; changes: number; stops: Stop[]; lines: string[]; link: string }
interface RawStop { station: { name: string; coordinate: { x: number; y: number } }; arrival: string | null; departure: string | null }
interface RawConn { from: RawStop; to: RawStop; transfers: number; sections: { journey: { category: string; number: string; passList: RawStop[] } | null; walk: unknown; departure: RawStop; arrival: RawStop }[] }

const ts = (s: string | null) => (s ? Date.parse(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : NaN);
export function parseConnection(c: RawConn, home: Home, place: Place): Trip {
  const stops: Stop[] = []; const add = (r: RawStop, t: number) => { const { x, y } = r.station.coordinate ?? {}; if (x && y && Number.isFinite(t) && stops.at(-1)?.name !== r.station.name) stops.push({ name: r.station.name, lat: x, lon: y, ms: t }); };
  for (const s of c.sections) { const l = s.journey?.passList?.length ? s.journey.passList : [s.departure, s.arrival]; for (const r of l) add(r, ts(r.arrival) || ts(r.departure)); }
  const depart = ts(c.from.departure), arriveStation = ts(c.to.arrival), z = zurich(depart);
  const q = new URLSearchParams({ stops: `${home.station.name}_I${home.station.id}~${place.station.name}_I${place.station.id}`, day: z.date, time: z.time.replace(':', '_'), moment: 'dep' });
  return { depart, arriveStation, arrive: arriveStation + place.walkMin * MIN, minutes: Math.round((arriveStation - depart) / MIN) + place.walkMin, changes: c.transfers, stops, lines: c.sections.filter((s) => s.journey).map((s) => `${s.journey!.category}${/^\d{1,3}$/.test(s.journey!.number) ? s.journey!.number : ''}`), link: `https://www.sbb.ch/en?${q}` };
}
const mem = new Map<string, { at: number; p: Promise<Trip[]> }>(), KEEP = 10 * MIN;
/** One polite retry when the free timetable service is busy. A request that hangs is given up, so it cannot hold back the others. */
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(10_000) });
async function ask(url: string) { let r = await get(url); if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 1500)); r = await get(url); } if (!r.ok) throw new Error(`timetable ${r.status}`); return (await r.json()) as { connections?: RawConn[] }; }
export function trips(home: Home, place: Place, after: number): Promise<Trip[]> {
  const z = zurich(after), key = [home.station.id, place.id, z.date, z.time].join('|'), now = Date.now(); for (const [k, v] of mem) if (now - v.at > KEEP) mem.delete(k); let p = mem.get(key)?.p;
  if (!p) {
    const q = new URLSearchParams({ from: home.station.id, to: place.station.id, date: z.date, time: z.time, limit: '4' });
    p = ask(`https://transport.opendata.ch/v1/connections?${q}`).then((j) => (j.connections ?? []).filter((c) => c.from?.departure && c.to?.arrival).map((c) => parseConnection(c, home, place)).filter((t) => t.depart >= after - MIN));
    p.catch(() => mem.delete(key)); mem.set(key, { at: now, p });
  }
  return p;
}
