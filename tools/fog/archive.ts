import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { HOURLY_VARIABLES, isoUtc, readColumns, type WeatherColumn } from '../../src/core/openmeteo.ts';

export interface Batch {
  start: string;
  end: string;
  ids: string[];
  file: string;
}

interface Manifest {
  source: string;
  model: string;
  hourly: string[];
  batches: Batch[];
}

export async function loadArchive(manifestUrl: URL) {
  const manifest: Manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
  assert.equal(manifest.model, 'icon_d2');
  assert.deepEqual(manifest.hourly, HOURLY_VARIABLES);
  const files = await Promise.all(manifest.batches.map(async (batch) => {
    const responses = readColumns(JSON.parse(await readFile(new URL(batch.file, manifestUrl), 'utf8')), batch.ids.length);
    return batch.ids.map((id, i): [string, WeatherColumn] => [id, responses[i]]);
  }));
  return { source: manifest.source, columns: files.flat() };
}

export function indexArchive(columns: [string, WeatherColumn][]) {
  const result = new Map<string, Map<string, { column: WeatherColumn; index: number }>>();
  for (const [id, column] of columns) {
    if (!result.has(id)) result.set(id, new Map());
    const hours = result.get(id)!;
    column.hourly.time.forEach((time, index) => {
      const hour = isoUtc(time);
      assert(!hours.has(hour), `Duplicated ICON-D2 archive location-hour: ${id} ${hour}`);
      hours.set(hour, { column, index });
    });
  }
  return result;
}
