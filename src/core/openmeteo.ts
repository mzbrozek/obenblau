import { fogTop, type FogParams, type FogProfile, type ProfileLevel } from './fogtop.ts';
import type { Forecast, ForecastPoint, GridPoint } from './types.ts';

const PRESSURE_LEVELS = [975, 950, 925, 900, 850, 800, 700];
export const HOURLY_VARIABLES = [
  'temperature_2m', 'relative_humidity_2m', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  ...PRESSURE_LEVELS.flatMap((p) => [`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`]),
];
export const ICON_D2_ARCHIVE = 'Open-Meteo Historical Forecast API / DWD ICON-D2 (stitched initial forecast hours)';
const LIVE_SOURCE = 'Open-Meteo / DWD ICON Seamless (ICON-D2 blended with coarser ICON near the run limit)';
const HOUR = 3600000;
const BATCH_SIZE = 24;

export interface WeatherColumn {
  elevation: number;
  hourly: { time: string[] } & Record<string, unknown[]>;
}

export function readColumns(data: unknown, expected: number): WeatherColumn[] {
  const columns = Array.isArray(data) ? data : [data];
  if (columns.length !== expected) throw new Error('Open-Meteo returned the wrong number of locations');
  for (const column of columns) {
    const hourly = column?.hourly;
    if (!Number.isFinite(column?.elevation) || !Array.isArray(hourly?.time) ||
      !hourly.time.every((t: unknown) => typeof t === 'string') ||
      !HOURLY_VARIABLES.every((key) => Array.isArray(hourly[key]) && hourly[key].length === hourly.time.length)) {
      throw new Error('Open-Meteo returned an incomplete weather column');
    }
  }
  return columns;
}

export function isoUtc(time: string): string {
  // With timezone=GMT, Open-Meteo timestamps omit a timezone suffix.
  return new Date(Date.parse(time.endsWith('Z') ? time : time + 'Z')).toISOString();
}

export function profileAt(column: WeatherColumn, index: number): FogProfile | null {
  const get = (key: string) => {
    const value = column.hourly[key]?.[index];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const temperature = get('temperature_2m');
  const rh = get('relative_humidity_2m');
  const cloudLow = get('cloud_cover_low');
  const cloudMid = get('cloud_cover_mid');
  const cloudHigh = get('cloud_cover_high');
  if (temperature === null || rh === null || cloudLow === null || cloudMid === null || cloudHigh === null) return null;
  const surface = { height: column.elevation + 2, temperature, rh };
  const levels: ProfileLevel[] = [];
  for (const p of PRESSURE_LEVELS) {
    const height = get(`geopotential_height_${p}hPa`);
    const t = get(`temperature_${p}hPa`);
    const humidity = get(`relative_humidity_${p}hPa`);
    if (height !== null && t !== null && humidity !== null && height > surface.height + 1) {
      levels.push({ height, temperature: t, rh: humidity });
    }
  }
  return levels.length ? { surface, levels, cloudLow, cloudMid, cloudHigh } : null;
}

export function forecastPoint(id: string, column: WeatherColumn, hours: readonly string[], params: FogParams): ForecastPoint {
  const indices = new Map(column.hourly.time.map((time, i) => [isoUtc(time), i]));
  const point: ForecastPoint = { id, top: [], lo: [], hi: [], p: [], upperCloud: [] };
  const profiles = hours.map((hour) => { const i = indices.get(hour); return i === undefined ? null : profileAt(column, i); });
  if (profiles.filter(Boolean).length < hours.length * 0.8) throw new Error(`Too many missing Open-Meteo profiles for ${id}`);
  for (const [i, exact] of profiles.entries()) {
    const profile = exact ?? profiles[i - 1] ?? profiles[i + 1];
    // An unknown sky counts as cloud, so a gap in the data can never produce a recommendation.
    const result = profile ? fogTop(profile, params) : { top: null, lo: null, hi: null, p: 0, upperCloud: 1 };
    point.top.push(result.top);
    point.lo.push(result.lo);
    point.hi.push(result.hi);
    point.p.push(result.p);
    point.upperCloud.push(result.upperCloud);
  }
  return point;
}

export async function fetchForecast(grid: GridPoint[], params: FogParams): Promise<Forecast> {
  if (!grid.length) throw new Error('Fog forecast grid is empty');
  if (grid.length * (HOURLY_VARIABLES.length / 10) >= 250) throw new Error('Fog forecast grid exceeds the refresh budget');
  const issued = new Date();
  const first = Math.floor(issued.getTime() / HOUR) * HOUR;
  // Both endpoints are included so the timeline spans a full 48 hours.
  const hours = Array.from({ length: 49 }, (_, i) => new Date(first + i * HOUR).toISOString());
  const points: ForecastPoint[] = [];
  for (let start = 0; start < grid.length; start += BATCH_SIZE) {
    const batch = grid.slice(start, start + BATCH_SIZE);
    const query = new URLSearchParams({
      latitude: batch.map(({ lat }) => lat).join(','),
      longitude: batch.map(({ lon }) => lon).join(','),
      elevation: batch.map(() => 'nan').join(','), // Surface values at the model terrain.
      // An ICON-D2 run ends 48 h after initialization, often before now + 48 h.
      models: 'icon_seamless',
      hourly: HOURLY_VARIABLES.join(','),
      timezone: 'GMT',
      start_hour: hours[0].slice(0, 16),
      end_hour: hours[48].slice(0, 16),
    });
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Open-Meteo forecast request failed (HTTP ${response.status})`);
    const columns = readColumns(await response.json(), batch.length);
    for (const [i, column] of columns.entries()) points.push(forecastPoint(batch[i].id, column, hours, params));
  }
  return { source: LIVE_SOURCE, issued: issued.toISOString(), hours, points };
}
