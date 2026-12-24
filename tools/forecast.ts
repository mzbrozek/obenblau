// Fetches the forecast all visitors share. Usage: node tools/forecast.ts <output.json> [address of the published copy]
// Reports fresh=true or fresh=false to GitHub Actions. If the weather service fails, the published copy is kept.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { fetchForecast } from '../src/core/openmeteo.ts';
import { compact, LAST_RESORT, usable } from '../src/core/shared.ts';
import type { Forecast, GridPoint } from '../src/core/types.ts';

const [out, published] = process.argv.slice(2);
if (!out) throw new Error('Usage: node tools/forecast.ts <output.json> [address of the published copy]');
const data = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
const grid: GridPoint[] = data('fog-grid.json');

let forecast: Forecast | null = null, fresh = false;
for (let attempt = 1; attempt <= 3 && !forecast; attempt++) {
  // The free service counts calls per minute, so a retry waits for the next one.
  if (attempt > 1) await wait(65_000);
  try { forecast = compact(await fetchForecast(grid, data('fog-params.json'))); fresh = true; } catch (err) { console.log(`Attempt ${attempt}: ${err instanceof Error ? err.message : err}`); }
}
if (!forecast && published) {
  const old = await fetch(published, { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Forecast | null;
  if (usable(old, grid.length, Date.now(), LAST_RESORT)) forecast = old;
}
if (forecast) writeFileSync(out, JSON.stringify(forecast));
if (!fresh) console.log(`::warning::No new forecast. ${forecast ? `Keeping the one from ${forecast.issued}.` : 'Browsers will ask Open-Meteo themselves.'}`);
else console.log(`Forecast of ${forecast!.issued}, ${forecast!.points.length} points, ${forecast!.hours.length} hours.`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `fresh=${fresh}\n`);
