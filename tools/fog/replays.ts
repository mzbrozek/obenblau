import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { forecastPoint, ICON_D2_ARCHIVE } from '../../src/core/openmeteo.ts';
import { zurich, zurichMs } from '../../src/core/plan.ts';
import type { FogParams } from '../../src/core/fogtop.ts';
import type { Forecast, GridPoint } from '../../src/core/types.ts';
import { loadArchive } from './archive.ts';

interface Entry {
  date: string;
  title_en: string;
  title_de: string;
  note_en: string;
  note_de: string;
  sources: string[];
}

const data = new URL('../../public/data/', import.meta.url);
const out = new URL('replays/', data);
const read = async <T,>(file: URL) => JSON.parse(await readFile(file, 'utf8')) as T;
const grid = await read<GridPoint[]>(new URL('fog-grid.json', data));
const params = await read<FogParams>(new URL('fog-params.json', data));

async function build(date: string): Promise<Forecast> {
  const file = new URL(`./historical/replay-${date}.json`, import.meta.url);
  const { columns } = await loadArchive(file);
  assert.equal(columns.length, grid.length);
  const archive = new Map(columns);
  assert.equal(archive.size, grid.length);
  const start = zurichMs(date, '00:00');
  const hours = Array.from({ length: 24 }, (_, i) => new Date(start + 3600000 * i).toISOString());
  assert(hours.every((hour) => zurich(Date.parse(hour)).date === date));
  const points = grid.map(({ id }) => {
    const column = archive.get(id);
    assert(column, `Replay ${date} is missing grid point ${id}`);
    return forecastPoint(id, column, hours, params);
  });
  // This archive stitches separate runs. Use the valid period start as its replay reference time.
  return { source: `${ICON_D2_ARCHIVE}; issued denotes replay start; derived fog estimates; CC BY 4.0`, issued: hours[0], hours, points };
}

function diagnostics(date: string, forecast: Forecast) {
  const zones = new Map<string, number[]>();
  for (const [i, point] of forecast.points.entries()) {
    const zone = grid[i].zone;
    if (!zones.has(zone)) zones.set(zone, []);
    const tops = zones.get(zone)!;
    for (let h = 9; h < 16; h++) {
      const top = point.top[h];
      if (top !== null && point.p[h] >= 0.6) tops.push(top);
    }
  }
  console.log(JSON.stringify({
    date,
    daytime: Object.fromEntries([...zones].map(([zone, tops]) => {
      const ordered = tops.sort((a, b) => a - b);
      return [zone, { n: tops.length, medianM: ordered[Math.floor(tops.length / 2)] ?? null }];
    })),
  }));
}

if (process.argv[2] === '--inspect') {
  for (const date of process.argv.slice(3)) diagnostics(date, await build(date));
} else {
  const choices = await read<Entry[]>(new URL('./replay-selection.json', import.meta.url));
  assert.equal(choices.length, 4);
  assert.equal(new Set(choices.map(({ date }) => date)).size, 4);
  const forecasts = await Promise.all(choices.map((entry) => build(entry.date)));
  await mkdir(out, { recursive: true });
  for (const [i, forecast] of forecasts.entries()) {
    const { date } = choices[i];
    diagnostics(date, forecast);
    await writeFile(new URL(`${date}.json`, out), JSON.stringify(forecast) + '\n');
  }
  const index = choices.map(({ date, title_en, title_de, note_en, note_de }) => ({ date, title_en, title_de, note_en, note_de }));
  await writeFile(new URL('index.json', out), JSON.stringify(index, null, 2) + '\n');
}
