/** Does dense low cloud that is not surface fog get mistaken for clear sky? Compares treatments on one winter. Run: node tools/fog/lowcloud.ts tune|holdout */
import { readFile } from 'node:fs/promises';
import { fogTop, type FogEstimate, type FogParams, type FogProfile } from '../../src/core/fogtop.ts';
import { profileAt } from '../../src/core/openmeteo.ts';
import { sunChance } from '../../src/core/plan.ts';
import { indexArchive, loadArchive } from './archive.ts';
const split = process.argv[2] === 'holdout' ? 'holdout' : 'tune', [first, last] = split === 'tune' ? ['2024-11-01', '2025-02-28'] : ['2025-11-01', '2026-02-28'];
const read = async (u: string) => JSON.parse(await readFile(new URL(u, import.meta.url), 'utf8'));
const truth = await read('./stations/truth.json'), params: FogParams = await read('../../public/data/fog-params.json'), { columns } = await loadArchive(new URL(`./historical/${split}.json`, import.meta.url)), idx = indexArchive(columns);
type V = (p: FogProfile) => FogEstimate; const low = (p: FogProfile) => p.cloudLow / 100, plain: V = (p) => { const f = fogTop(p, params); return f; };
const raw: V = (p) => { const f = fogTop(p, params); return f.top === null ? { ...f, upperCloud: Math.max(p.cloudMid, p.cloudHigh) / 100 } : f; };
const variants: Record<string, V> = { 'low cloud ignored': raw, 'current code': plain }; const mid = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : (x + y) / 2);
const rows: { a: FogProfile; b: FogProfile; zone: string; stations: { id: string; elev: number; sunny: boolean }[]; bracket: [number, number] | null }[] = [];
for (const o of truth.hours) { const d = o.time.slice(0, 10); if (d < first || d > last) continue; const h = idx.get(truth.metadata.anchors[o.zone].toLowerCase())!, t = Date.parse(o.time), A = h.get(new Date(t - 3600000).toISOString()), B = h.get(new Date(t).toISOString()), a = A && profileAt(A.column, A.index), b = B && profileAt(B.column, B.index); if (a && b) rows.push({ a, b, zone: o.zone, stations: o.stations, bracket: o.bracket }); }
let miss = 0, missSun = 0, missSaid = 0; for (const r of rows) { const ra = raw(r.a), rb = raw(r.b); if (ra.top === null && rb.top === null && low(r.a) >= 0.7 && low(r.b) >= 0.7) for (const s of r.stations) { miss++; if (s.sunny) missSun++; if (sunChance({ ...ra, upperCloud: (ra.upperCloud + rb.upperCloud) / 2 }, s.elev) >= 0.55) missSaid++; } }
console.log(split, rows.length, 'zone hours; dense low cloud but no fog layer:', miss, 'station hours, actually sunny', missSun, ', called sunny by the old rule', missSaid);
for (const [name, v] of Object.entries(variants)) { let said = 0, right = 0, sun = 0, dark = 0, fa = 0, es = 0, ed = 0, top = 0; const err: number[] = [];
  for (const r of rows) { const a = v(r.a), b = v(r.b), s = { top: mid(a.top, b.top), lo: mid(a.lo, b.lo), hi: mid(a.hi, b.hi), p: (a.p + b.p) / 2, upperCloud: (a.upperCloud + b.upperCloud) / 2 }; if (r.bracket && s.top !== null) { top++; err.push(Math.abs(s.top - (r.bracket[0] + r.bracket[1]) / 2)); }
    for (const x of r.stations) { const c = sunChance(s, x.elev), y = c >= 0.55; if (y) said++; if (y && x.sunny) right++; if (x.sunny) { sun++; es += (1 - c) ** 2; } else { dark++; es += 0; ed += c ** 2; if (y) fa++; } } }
  err.sort((a, b) => a - b); console.log(name.padEnd(18), `said ${said} right ${(100 * right / said).toFixed(1)}% found ${(100 * right / sun).toFixed(1)}% false alarm ${(100 * fa / dark).toFixed(1)}% balanced Brier ${((es / sun + ed / dark) / 2).toFixed(4)} top n ${top} median ${Math.round(err[err.length >> 1])}`); }
