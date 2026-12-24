import { readFileSync } from 'node:fs';
import { sunClears, zurichMs } from '../../src/core/plan.ts';
import type { Horizons, Place } from '../../src/core/types.ts';

const [placesPath, horizonPath, id, date] = process.argv.slice(2);
const places = JSON.parse(readFileSync(placesPath, 'utf8')) as Place[];
const horizons = JSON.parse(readFileSync(horizonPath, 'utf8')) as Horizons;
const place = places.find((p) => p.id === id);
if (!place || !horizons.places[id]) throw new Error(`Missing horizon for ${id}`);

const start = zurichMs(date, '12:00');
const end = zurichMs(date, '22:00');
const interval = 20_000;
let lastSunset: number | undefined;
let previouslyClear = sunClears(horizons, place, start);
for (let time = start + interval; time <= end; time += interval) {
  const clear = sunClears(horizons, place, time);
  if (previouslyClear && !clear) {
    let left = time - interval;
    let right = time;
    while (right - left > 100) {
      const midpoint = (left + right) / 2;
      if (sunClears(horizons, place, midpoint)) left = midpoint;
      else right = midpoint;
    }
    lastSunset = (left + right) / 2;
  }
  previouslyClear = clear;
}
if (lastSunset === undefined) throw new Error(`No sunset for ${id} on ${date}`);
console.log(lastSunset);
