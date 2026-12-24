import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fogTop, type FogEstimate, type FogParams, type FogProfile } from '../../src/core/fogtop.ts';
import { profileAt } from '../../src/core/openmeteo.ts';
import { MIN_CHANCE, sunChance } from '../../src/core/plan.ts';
import { indexArchive, loadArchive } from './archive.ts';

interface Observation {
  id: string;
  elev: number;
  sunny: boolean;
}

interface ZoneHour {
  time: string;
  zone: string;
  stations: Observation[];
  bracket: [number, number] | null;
}

interface Truth {
  metadata: {
    collection: string;
    licenseAndDocumentation: string;
    shadowFilter: unknown;
    sunshine: unknown;
    bracket: unknown;
    anchors: Record<string, string>;
  };
  stations: { id: string; zone: string }[];
  hours: ZoneHour[];
}

interface JoinedHour extends ZoneHour {
  start: FogProfile;
  end: FogProfile;
}

interface Band {
  top: number;
  lo: number;
  hi: number;
}

interface Calibration {
  params: FogParams;
  objective: number;
  candidates: number;
  training: { zoneHours: number; stationHours: number; bracketHours: number; matchedBracketHours: number; missingZoneHours: number };
  stationSun: Record<string, number>;
  zoneSun: Record<string, number>;
  zoneTop: Record<string, Band>;
  allTop: Band;
}

const data = new URL('../../public/data/', import.meta.url);
const hourMs = 3600000;
const HORIZONS = {
  tune: ['2024-11-01', '2025-02-28'],
  holdout: ['2025-11-01', '2026-02-28'],
} as const;
const snapshot = new URL('./calibration.json', import.meta.url);
const paramsFile = new URL('fog-params.json', data);
const readJson = async <T,>(url: URL) => JSON.parse(await readFile(url, 'utf8')) as T;
const writeJson = (url: URL, value: unknown) => writeFile(url, JSON.stringify(value, null, 2) + '\n');

const split = process.argv[2];
assert(split === 'tune' || split === 'holdout', 'Run with tune or holdout');
const truth = await readJson<Truth>(new URL('./stations/truth.json', import.meta.url));
const { source: forecastSource, columns } = await loadArchive(new URL(`./historical/${split}.json`, import.meta.url));
const forecast = indexArchive(columns);
const [first, last] = HORIZONS[split];
const observations = truth.hours.filter(({ time }) => time.slice(0, 10) >= first && time.slice(0, 10) <= last);

const joined: JoinedHour[] = [];
const missing: ZoneHour[] = [];
for (const observation of observations) {
  const id = truth.metadata.anchors[observation.zone].toLowerCase();
  const endMs = Date.parse(observation.time);
  const hours = forecast.get(id);
  assert(hours, `No archive location for zone ${observation.zone}`);
  const a = hours.get(new Date(endMs - hourMs).toISOString());
  const b = hours.get(new Date(endMs).toISOString());
  const start = a && profileAt(a.column, a.index);
  const end = b && profileAt(b.column, b.index);
  if (start && end) joined.push({ ...observation, start, end });
  else missing.push(observation);
}
assert(joined.length > 0, 'No observations matched to ICON-D2 profiles');

// Match the app's temporal interpolation at the midpoint of the observed hour.
function estimate(row: JoinedHour, params: FogParams): FogEstimate {
  const a = fogTop(row.start, params);
  const b = fogTop(row.end, params);
  const midpoint = (x: number | null, y: number | null) => x === null ? y : y === null ? x : (x + y) / 2;
  return {
    top: midpoint(a.top, b.top), lo: midpoint(a.lo, b.lo), hi: midpoint(a.hi, b.hi),
    p: (a.p + b.p) / 2, upperCloud: (a.upperCloud + b.upperCloud) / 2,
  };
}

function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = q * (sorted.length - 1);
  const fraction = index - Math.floor(index);
  return sorted[Math.floor(index)] * (1 - fraction) + sorted[Math.ceil(index)] * fraction;
}

const mid = ([low, high]: [number, number]) => (low + high) / 2;
const roundM = (value: number | null) => value === null ? null : Math.round(value);
const ratio = (numerator: number, denominator: number) => denominator ? Math.round(10000 * numerator / denominator) / 10000 : null;
const TOPOLOGY = Object.keys(truth.metadata.anchors);

function train(): Calibration {
  const brackets = joined.filter(({ bracket }) => bracket !== null);
  const stations = joined.flatMap(({ stations }) => stations);
  const sunny = stations.filter((x) => x.sunny).length;
  assert(brackets.length && sunny && sunny < stations.length);
  const score = (params: FogParams) => {
    let sunError = 0;
    let darkError = 0;
    let heightError = 0;
    for (const row of joined) {
      const state = estimate(row, params);
      for (const station of row.stations) {
        const chance = sunChance(state, station.elev);
        if (station.sunny) sunError += (1 - chance) ** 2;
        else darkError += chance ** 2;
      }
      if (row.bracket) heightError += state.top === null ? 1 : Math.min(Math.abs(state.top - mid(row.bracket)) / 500, 1);
    }
    return (sunError / sunny + darkError / (stations.length - sunny)) / 2 + 0.45 * heightError / brackets.length;
  };
  let best: FogParams | undefined;
  let objective = Infinity;
  let candidates = 0;
  for (const moistRh of [82, 86, 90, 93])
    for (const minSurfaceRh of [68, 75, 82])
      for (const maxBaseHeight of [180, 350])
        for (const maxDepth of [1300, 1800])
          for (const inversionBias of [0.08, 0.22])
            for (const probabilityBias of [-3.8, -2.6, -1.6]) {
              const trial = { moistRh, minSurfaceRh, maxBaseHeight, maxDepth, inversionBias, probabilityBias, bandBelow: 250, bandAbove: 250 };
              const loss = score(trial);
              if (loss < objective) {
                objective = loss;
                best = trial;
              }
              candidates++;
            }
  assert(best);
  const residuals = brackets.flatMap((row) => {
    const { top } = estimate(row, best!);
    return top === null ? [] : [mid(row.bracket!) - top];
  });
  assert(residuals.length >= 15);
  best.bandBelow = Math.max(0, Math.ceil(-quantile(residuals, 0.1)!));
  best.bandAbove = Math.max(0, Math.ceil(quantile(residuals, 0.9)!));

  const heights = (rows: JoinedHour[]) => rows.flatMap(({ bracket }) => bracket ? [mid(bracket)] : []);
  const band = (values: number[]): Band => ({ top: quantile(values, 0.5)!, lo: quantile(values, 0.1)!, hi: quantile(values, 0.9)! });
  const frequency = (values: Observation[]) => values.filter(({ sunny }) => sunny).length / values.length;
  const allTop = band(heights(joined));
  const zoneTop: Record<string, Band> = {};
  const stationSun: Record<string, number> = {};
  const zoneSun: Record<string, number> = {};
  for (const zone of TOPOLOGY) {
    const local = joined.filter((row) => row.zone === zone);
    const localHeights = heights(local);
    zoneTop[zone] = localHeights.length >= 15 ? band(localHeights) : allTop;
    const localStations = local.flatMap((row) => row.stations);
    zoneSun[zone] = localStations.length ? frequency(localStations) : frequency(stations);
    for (const id of new Set(localStations.map((x) => x.id))) {
      stationSun[id] = frequency(localStations.filter((x) => x.id === id));
    }
  }
  return {
    params: best, objective, candidates, allTop, zoneTop, stationSun, zoneSun,
    training: {
      zoneHours: joined.length, stationHours: stations.length, bracketHours: brackets.length,
      matchedBracketHours: residuals.length, missingZoneHours: missing.length,
    },
  };
}

function evaluate(cal: Calibration) {
  const rows = joined.map((row) => ({ ...row, estimate: estimate(row, cal.params) }));
  function metrics(subset: typeof rows) {
    const brackets = subset.filter(({ bracket }) => bracket !== null);
    const common = brackets.filter((row) => row.estimate.top !== null);
    function topStats(baseline: boolean) {
      const results = brackets.flatMap((row) => {
        const { bracket, zone } = row;
        const { top, lo, hi } = baseline ? cal.zoneTop[zone] : row.estimate;
        if (top === null || lo === null || hi === null || bracket === null) return [];
        const [low, high] = bracket;
        return [{
          error: Math.abs(top - mid(bracket)), distanceToBracket: Math.max(0, low - top, top - high),
          midpointCovered: lo <= mid(bracket) && hi >= mid(bracket),
          fullBracketCovered: lo <= low && hi >= high, anyBracketOverlap: lo <= high && hi >= low,
          paired: row.estimate.top !== null, width: hi - lo,
        }];
      });
      const errors = results.map((r) => r.error);
      const paired = results.filter((r) => r.paired).map((r) => r.error);
      const covered = results.filter((r) => r.midpointCovered).length;
      return {
        n: results.length, missingTops: brackets.length - results.length,
        medianErrorM: roundM(quantile(errors, 0.5)), p80ErrorM: roundM(quantile(errors, 0.8)),
        pairedMedianErrorM: roundM(quantile(paired, 0.5)), pairedP80ErrorM: roundM(quantile(paired, 0.8)),
        medianDistanceToBracketM: roundM(quantile(results.map((r) => r.distanceToBracket), 0.5)),
        medianBandWidthM: roundM(quantile(results.map((r) => r.width), 0.5)),
        bandCoverage: ratio(covered, results.length), bandCoverageCountingMissing: ratio(covered, brackets.length),
        coverageLowerBound: ratio(results.filter((r) => r.fullBracketCovered).length, results.length),
        coverageUpperBound: ratio(results.filter((r) => r.anyBracketOverlap).length, results.length),
      };
    }
    function sunStats(baseline: boolean) {
      let sunN = 0;
      let darkN = 0;
      let hits = 0;
      let falseAlarms = 0;
      let squaredError = 0;
      for (const row of subset) for (const station of row.stations) {
        const chance = baseline
          ? (cal.stationSun[station.id] ?? cal.zoneSun[row.zone])
          : sunChance(row.estimate, station.elev);
        const predictsSun = chance >= MIN_CHANCE;
        if (station.sunny) {
          sunN++;
          if (predictsSun) hits++;
        } else {
          darkN++;
          if (predictsSun) falseAlarms++;
        }
        squaredError += (chance - Number(station.sunny)) ** 2;
      }
      return {
        n: sunN + darkN, sunN, darkN, hits, falseAlarms, hitRate: ratio(hits, sunN),
        falseAlarmRate: ratio(falseAlarms, darkN), brierScore: ratio(squaredError, sunN + darkN),
        balancedAccuracy: sunN && darkN ? ratio(hits / sunN + 1 - falseAlarms / darkN, 2) : null,
      };
    }
    return {
      zoneHours: subset.length, stationCount: new Set(subset.flatMap((r) => r.stations.map((s) => s.id))).size,
      bracketHours: brackets.length, pairedTopHours: common.length,
      medianObservedBracketWidthM: roundM(quantile(brackets.map(({ bracket }) => bracket![1] - bracket![0]), 0.5)),
      model: { top: topStats(false), sun: sunStats(false) },
      baseline: { top: topStats(true), sun: sunStats(true) },
    };
  }
  return {
    overall: metrics(rows),
    byZone: Object.fromEntries(TOPOLOGY.map((zone) => [zone, metrics(rows.filter((row) => row.zone === zone))])),
  };
}

if (split === 'tune') {
  const calibration = train();
  await writeJson(paramsFile, calibration.params);
  await writeJson(snapshot, calibration);
  console.log(JSON.stringify({ params: calibration.params, candidates: calibration.candidates, training: calibration.training, loss: calibration.objective }));
} else {
  const cal = await readJson<Calibration>(snapshot);
  assert.deepEqual(await readJson<FogParams>(paramsFile), cal.params, 'Public fog parameters differ from the training snapshot');
  const { overall, byZone } = evaluate(cal);
  const betterTop = overall.model.top.pairedMedianErrorM! < overall.baseline.top.pairedMedianErrorM!;
  const betterSun = overall.model.sun.brierScore! < overall.baseline.sun.brierScore!;
  const conclusion = betterTop && betterSun ? 'The model beats climatology on paired median top error and sunshine Brier score.'
    : `${betterTop ? 'The model beats climatology on paired median top error.' : 'The model does not beat climatology on paired median top error.'} ${betterSun ? 'It improves the sunshine Brier score.' : 'It does not improve the sunshine Brier score.'}`;
  const result = {
    conclusion,
    training: { datesInclusiveUtc: HORIZONS.tune, ...cal.training, candidates: cal.candidates },
    heldOut: { datesInclusiveUtc: HORIZONS.holdout, missingZoneHours: missing.length, missingStationHours: missing.flatMap((r) => r.stations).length,
      mixedStationHours: Object.values(truth.metadata.stationScreeningCounts as Record<string, { heldOut: { mixed?: number } }>).reduce((a, x) => a + (x.heldOut.mixed ?? 0), 0) },
    overall,
    byZone,
    methodology: {
      top: 'The reference is the midpoint of a valley-to-summit bracket compatible with fog or low stratus. Top errors use absolute metres. Paired errors use hours where both forecasts produced a top. Distance to the bracket is zero inside the bracket.',
      band: 'The nominal 80% model band uses the 10th and 90th percentiles of training midpoint residuals. Coverage tests the midpoint. Full containment and any overlap bound coverage of an unknown top inside the observed bracket.',
      sun: `Station-hours with unambiguous direct sunshine or darkness after terrain and empirical exposure screening. Sun is predicted when app sun probability is ≥ ${MIN_CHANCE}. Darkness includes cloud other than fog. Hit rate uses observed-sun hours and false alarm rate uses observed-dark hours.`,
      baseline: 'Winter climatology from the training period. Top is the median observed midpoint per zone with its 10th–90th percentile interval. Zones with fewer than 15 training brackets use the pooled interval. Sun is the observed sunny frequency at each station.',
      calibration: 'Grid search minimized balanced sunshine squared error plus 0.45 times capped midpoint height error. Missing tops count as maximum height loss. Bands were then calibrated once on the training winter.',
      representativeness: 'One ICON-D2 valley column per zone is compared to its local station transect at the observation hour midpoint. The archive stitches initial model hours, so the scores apply to short-lead sampled conditions. The live 48-hour extension was outside this evaluation. Consecutive station-hours are correlated.',
      anchors: truth.metadata.anchors,
      shadowFilter: truth.metadata.shadowFilter,
      stationLabels: truth.metadata.sunshine,
      fogBrackets: truth.metadata.bracket,
    },
    sources: {
      observations: truth.metadata.collection, observationLicense: truth.metadata.licenseAndDocumentation,
      forecast: forecastSource, forecastDocumentation: 'https://open-meteo.com/en/docs/historical-forecast-api',
      forecastLicense: 'https://open-meteo.com/en/licence',
    },
  };
  await writeJson(new URL('skill.json', data), result);
  console.log(JSON.stringify({ conclusion, overall, heldOut: result.heldOut }, null, 2));
}
