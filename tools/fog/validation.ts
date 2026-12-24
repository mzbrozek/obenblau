import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fogTop, type FogParams, type FogProfile } from '../../src/core/fogtop.ts';
import { fetchForecast } from '../../src/core/openmeteo.ts';
import type { Forecast, GridPoint } from '../../src/core/types.ts';

const data = new URL('../../public/data/', import.meta.url);
const read = async <T,>(file: string) => JSON.parse(await readFile(new URL(file, data), 'utf8')) as T;
const grid = await read<GridPoint[]>('fog-grid.json');
const HOUR = 3600000;
const params: FogParams = {
  moistRh: 90, minSurfaceRh: 75, maxBaseHeight: 300, maxDepth: 1500,
  inversionBias: 0.2, probabilityBias: -2, bandBelow: 200, bandAbove: 300,
};
const profile: FogProfile = {
  surface: { height: 400, temperature: -1, rh: 99 },
  levels: [
    { height: 800, temperature: 4, rh: 70 },
    { height: 300, temperature: -1, rh: 30 },
    { height: 600, temperature: -2, rh: 95 },
  ],
  cloudLow: 90, cloudMid: 35, cloudHigh: 20,
};
const sample = fogTop(profile, params);
assert.equal(sample.top, 640);
assert.equal(sample.lo, 440);
assert.equal(sample.hi, 940);
assert.equal(sample.upperCloud, 0.35);
assert(sample.p > 0.8);
assert.equal(fogTop({ ...profile, cloudLow: 40, surface: { ...profile.surface, rh: 45 } }, params).top, null);
assert.equal(fogTop({ ...profile, surface: { ...profile.surface, rh: 45 } }, params).top, 640); // a closed deck above dry valley air
assert.equal(fogTop({ ...profile, levels: profile.levels.filter((x) => x.height < 800) }, params).top, null);
assert(fogTop({ ...profile, levels: [{ height: 800, temperature: -4, rh: 70 }, profile.levels[2]] }, params).p < sample.p);

function validate(forecast: Forecast, start: number, hourCount: number) {
  assert(Number.isFinite(Date.parse(forecast.issued)));
  assert.deepEqual(forecast.hours, Array.from({ length: hourCount }, (_, i) => new Date(start + i * HOUR).toISOString()));
  assert.deepEqual(forecast.points.map(({ id }) => id), grid.map(({ id }) => id));
  for (const point of forecast.points) {
    for (const values of [point.top, point.lo, point.hi, point.p, point.upperCloud]) assert.equal(values.length, hourCount);
    for (let i = 0; i < hourCount; i++) {
      for (const x of [point.p[i], point.upperCloud[i]]) assert(Number.isFinite(x) && x >= 0 && x <= 1);
      const [top, lo, hi] = [point.top[i], point.lo[i], point.hi[i]];
      if (top === null) assert(lo === null && hi === null && point.p[i] === 0);
      else assert(lo !== null && hi !== null && Number.isFinite(top) && lo <= top && top <= hi);
    }
  }
}

if (process.argv.includes('--live')) {
  const cache = new URL('./cache/', import.meta.url);
  await mkdir(cache, { recursive: true });
  const nativeFetch = globalThis.fetch;
  let weightedCalls = 0;
  let batches = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const key = createHash('sha256').update(url).digest('hex').slice(0, 16);
    const metaFile = new URL(`live-${key}.meta.json`, cache);
    const bodyFile = new URL(`live-${key}.body`, cache);
    let meta: { status: number; cost: string | null; url: string };
    let body: string;
    try {
      meta = JSON.parse(await readFile(metaFile, 'utf8'));
      body = await readFile(bodyFile, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const headers = new Headers(init?.headers);
      headers.set('User-Agent', 'Mozilla/5.0');
      const response = await nativeFetch(input, { ...init, headers });
      body = await response.text();
      meta = { status: response.status, cost: response.headers.get('X-RateLimit-Cost'), url };
      await writeFile(bodyFile, body);
      await writeFile(metaFile, JSON.stringify(meta) + '\n');
    }
    assert(meta.cost !== null);
    weightedCalls += Number(meta.cost);
    batches += 1;
    return new Response(body, { status: meta.status });
  };
  const liveParams = await read<FogParams>('fog-params.json');
  const forecast = await fetchForecast(grid, liveParams);
  validate(forecast, Math.floor(Date.parse(forecast.issued) / HOUR) * HOUR, 49);
  assert(weightedCalls > 0 && weightedCalls < 250);
  console.log(`Live: ${grid.length} locations × 49 hours, ${batches} batches, ${weightedCalls.toFixed(1)} measured weighted calls, ${forecast.hours[0]} to ${forecast.hours.at(-1)}`);
}

if (process.argv.includes('--replays')) {
  const index = await read<{ date: string; title_en: string; title_de: string; note_en: string; note_de: string }[]>('replays/index.json');
  assert.equal(index.length, 4);
  assert.equal(new Set(index.map(({ date }) => date)).size, 4);
  for (const entry of index) {
    for (const field of [entry.title_en, entry.title_de, entry.note_en, entry.note_de]) assert(field.trim() && !field.includes('—'));
    const forecast = await read<Forecast>(`replays/${entry.date}.json`);
    validate(forecast, Date.parse(`${entry.date}T00:00:00+01:00`), 24);
    const detections = forecast.points.flatMap(({ top, p }) => top.filter((h, i) => h !== null && p[i] >= 0.6));
    assert(detections.length, `No confident fog estimates on ${entry.date}`);
    console.log(`Replay ${entry.date}: ${forecast.points.length} locations × 24 hours, ${detections.length} estimates with p ≥ 0.6`);
  }
}
