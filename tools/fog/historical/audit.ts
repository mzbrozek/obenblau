import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { HOURLY_VARIABLES, isoUtc, profileAt, readColumns } from '../../../src/core/openmeteo.ts';
import type { GridPoint } from '../../../src/core/types.ts';

type Manifest = {
  source: string;
  model: string;
  hourly: string[];
  batches: { start: string; end: string; ids: string[]; file: string }[];
};

const read = <T,>(file: string | URL): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const grid = read<GridPoint[]>(new URL('../../../public/data/fog-grid.json', import.meta.url));
const gridIds = new Set(grid.map((point) => point.id));
const hour = 3_600_000;
const manifests = process.argv.slice(2);
assert(manifests.length, 'Pass one or more historical manifest paths');

for (const path of manifests) {
  const manifest = read<Manifest>(path);
  assert.equal(manifest.source, 'https://historical-forecast-api.open-meteo.com/v1/forecast');
  assert.equal(manifest.model, 'icon_d2');
  assert.deepEqual(manifest.hourly, HOURLY_VARIABLES);
  const dates = new Map<string, Set<string>>();
  let weightedCalls = 0;
  let values = 0;
  let missing = 0;
  let highHumidity = 0;
  let unusable = 0;
  for (const batch of manifest.batches) {
    const dataFile = resolve(dirname(path), batch.file);
    const columns = readColumns(read(dataFile), batch.ids.length);
    const meta = read<{ status: number; headers: Record<string, string>; url: string }>(dataFile.replace(/\.json$/, '.response.json'));
    assert.equal(meta.status, 200);
    assert.equal(new URL(meta.url).searchParams.get('models'), manifest.model);
    const actualCost = Number(meta.headers['X-RateLimit-Cost']);
    assert(Number.isFinite(actualCost) && actualCost > 0);
    weightedCalls += actualCost;
    const first = Date.parse(`${batch.start}T00:00:00Z`);
    const last = Date.parse(`${batch.end}T23:00:00Z`);
    const replayDay = basename(path).match(/^replay-(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
    const windowStart = replayDay ? Date.parse(`${replayDay}T00:00:00+01:00`) : first;
    const windowEnd = replayDay ? windowStart + 23 * hour : last;
    assert(first <= windowStart && windowEnd <= last);
    for (const [i, id] of batch.ids.entries()) {
      assert(gridIds.has(id));
      const seen = dates.get(id) ?? new Set<string>();
      const column = columns[i];
      assert.equal(column.hourly.time.length, (last - first) / hour + 1);
      for (const [j, time] of column.hourly.time.entries()) {
        const stamp = first + j * hour;
        const utc = isoUtc(time);
        assert.equal(Date.parse(utc), stamp);
        if (stamp < windowStart || stamp > windowEnd) continue;
        assert(!seen.has(utc), `Duplicate profile ${id} ${utc}`);
        seen.add(utc);
        for (const variable of manifest.hourly) {
          const value = column.hourly[variable][j];
          assert(value === null || (typeof value === 'number' && Number.isFinite(value)));
          values++;
          if (value === null) missing++;
          if (variable.startsWith('relative_humidity_') && typeof value === 'number' && value > 100) highHumidity++;
        }
        if (!profileAt(column, j)) unusable++;
      }
      dates.set(id, seen);
    }
  }
  const rows = [...dates.values()];
  const expected = [...rows[0]].sort();
  for (const times of rows) assert.deepEqual([...times].sort(), expected);
  if (basename(path).startsWith('replay-')) {
    assert.equal(dates.size, grid.length);
    assert.equal(expected.length, 24);
  }
  assert.equal(unusable, 0, `${path} has unusable profiles`);
  console.log(JSON.stringify({ file: basename(path), locations: dates.size, hours: expected.length,
    first: expected.at(0), last: expected.at(-1), weightedCalls: Number(weightedCalls.toFixed(2)),
    values, missing, highHumidity, unusable }));
}
