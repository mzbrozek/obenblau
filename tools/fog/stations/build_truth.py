"""Derive hourly sunshine evidence and vertical fog brackets from SwissMetNet."""

import csv
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
import itertools
import json
import math

from PIL import Image

from download import CACHE, GROUPS, HERE


ROOT = HERE.parents[2]
TERRAIN = ROOT / 'public' / 'data'
PERIODS = {
    'training': ('2024-11-01', '2025-02-28'),
    'heldOut': ('2025-11-01', '2026-02-28'),
}
WINDOWS = {
    name: (datetime.fromisoformat(start).replace(tzinfo=UTC),
           datetime.fromisoformat(end).replace(tzinfo=UTC) + timedelta(days=1))
    for name, (start, end) in PERIODS.items()
}
COLS = {'sunMinutes': 'sre000h0', 'rh': 'ure200h0', 'radiation': 'gre000h0',
        'rain': 'rre150h0'}
MIN_SOLAR_ALT = 10
HORIZON_MARGIN = 2
MIN_SUN_MINUTES = 30
MAX_DARK_MINUTES = 5
MIN_SUN_RATIO = 0.45
MAX_DARK_RATIO = 0.62
MIN_FOG_RH = 90
MAX_FOG_RAIN = 0.1
MAX_BRACKET_M = 1500
MAX_SPAN_KM = 37


def solar_position(moment, lat, lon):
    # NOAA low precision solar coordinates, with refraction correction.
    rad = math.pi / 180
    days = moment.timestamp() / 86400 - 10957.5
    anomaly = (357.529 + 0.98560028 * days) * rad
    longitude = (280.459 + 0.98564736 * days + 1.915 * math.sin(anomaly)
                 + 0.02 * math.sin(2 * anomaly)) * rad
    tilt = (23.439 - 0.00000036 * days) * rad
    ra = math.atan2(math.cos(tilt) * math.sin(longitude), math.cos(longitude))
    dec = math.asin(math.sin(tilt) * math.sin(longitude))
    angle = (280.46061837 + 360.98564736629 * days + lon) * rad - ra
    lat *= rad
    altitude = math.asin(math.sin(lat) * math.sin(dec) + math.cos(lat) * math.cos(dec) * math.cos(angle)) / rad
    azimuth = math.atan2(-math.sin(angle), math.tan(dec) * math.cos(lat) - math.sin(lat) * math.cos(angle)) / rad
    if altitude > -1:
        altitude += 1.02 / math.tan((altitude + 10.3 / (altitude + 5.11)) * rad) / 60
    return azimuth % 360, altitude


def read_stations():
    with (CACHE / 'stations.csv').open(encoding='cp1252') as file:
        by_id = {row['station_abbr']: row for row in csv.DictReader(file, delimiter=';')}
    stations = {}
    for zone, ids in GROUPS.items():
        for station_id in ids:
            row = by_id[station_id]
            stations[station_id] = dict(
                id=station_id, zone=zone, name=row['station_name'],
                lat=float(row['station_coordinates_wgs84_lat']),
                lon=float(row['station_coordinates_wgs84_lon']),
                e=float(row['station_coordinates_lv95_east']),
                n=float(row['station_coordinates_lv95_north']),
                elev=float(row['station_height_masl']),
            )
    return stations


def terrain_horizons(stations):
    terrain = json.loads((TERRAIN / 'terrain.json').read_text())
    with Image.open(TERRAIN / 'terrain-height.png') as image:
        if image.mode != 'RGB' or image.size != (terrain['cols'], terrain['rows']):
            raise ValueError('Invalid RGB height raster')
        pixels = image.load()
        rays = [*range(200, 10_000, 100), *range(10_000, 41_000, 200)]
        output = {}
        for station in stations.values():
            horizon = []
            # LV95 grid convergence. Negligible at this ray spacing and horizon margin.
            north = -(station['lon'] - 7.439583) * math.sin(math.radians(station['lat']))
            for az in range(360):
                theta = math.radians(az + north)
                east = math.sin(theta)
                northward = math.cos(theta)
                slope = 0
                for distance in rays:
                    e = station['e'] + distance * east
                    n = station['n'] + distance * northward
                    col = round((e - terrain['e0']) / terrain['cell'])
                    row = round((terrain['n0'] - n) / terrain['cell'])
                    if not (0 <= col < terrain['cols'] and 0 <= row < terrain['rows']):
                        break
                    r, g, b = pixels[col, row]
                    z = r * 256 + g + b / 256
                    slope = max(slope, (z - station['elev']) / distance)
                horizon.append(math.degrees(math.atan(slope)))
            output[station['id']] = horizon
    return output


def utc_iso(moment):
    return moment.isoformat(timespec='seconds').replace('+00:00', 'Z')


def read_station_window(station):
    slug = station['id'].lower()
    observations = {}
    for kind in ('historical', 'recent'):
        with (CACHE / f'{slug}-{kind}.csv').open(encoding='cp1252') as file:
            reader = csv.DictReader(file, delimiter=';')
            if 'reference_timestamp' not in reader.fieldnames:
                raise ValueError(f'Missing timestamp in {slug}-{kind}.csv')
            for row in reader:
                stamp = row['reference_timestamp']
                month = stamp[3:5]
                if month not in ('01', '02', '11', '12') or stamp[6:10] not in ('2024', '2025', '2026'):
                    continue
                moment = datetime.strptime(stamp, '%d.%m.%Y %H:%M').replace(tzinfo=UTC)
                if not any(start <= moment < end for start, end in WINDOWS.values()):
                    continue
                values = {key: float(row[column]) if row.get(column) else None for key, column in COLS.items()}
                if station['id'] != row['station_abbr'] or (moment in observations and observations[moment] != values):
                    raise ValueError(f'Conflicting station observations for {slug} at {stamp}')
                observations[moment] = values
    return observations


def geometric_exposure(time, station, horizon):
    """Sample the entire interval whose end is the reported time."""
    irradiance = []
    midpoint = None
    for minutes_before in (60, 50, 40, 30, 20, 10, 0):
        az, alt = solar_position(time - timedelta(minutes=minutes_before), station['lat'], station['lon'])
        idx = round(az)
        terrain_alt = max(horizon[i % 360] for i in (idx - 1, idx, idx + 1))
        if alt < max(MIN_SOLAR_ALT, terrain_alt + HORIZON_MARGIN):
            return None
        if minutes_before == 30:
            midpoint = (az, alt)
        sine = math.sin(math.radians(alt))
        irradiance.append(1098 * sine * math.exp(-0.059 / sine))
    # Trapezoidal mean of the estimated horizontal clear-sky irradiance.
    clear_sky = (sum(irradiance[1:-1]) + (irradiance[0] + irradiance[-1]) / 2) / (len(irradiance) - 1)
    return (*midpoint, clear_sky)


def classify(station, observations, horizon):
    labels = {}
    counts = {split: Counter() for split in WINDOWS}
    exposed = {}
    solar_path = set()
    for time, obs in sorted(observations.items()):
        split = next(name for name, (start, end) in WINDOWS.items() if start <= time < end)
        counts[split]['raw'] += 1
        if not all(obs[key] is not None and math.isfinite(obs[key]) for key in ('sunMinutes', 'rh', 'radiation')):
            counts[split]['missing'] += 1
            continue
        if not (0 <= obs['sunMinutes'] <= 60 and 0 <= obs['rh'] <= 100 and obs['radiation'] >= 0):
            counts[split]['invalid'] += 1
            continue
        geometry = geometric_exposure(time, station, horizon)
        if geometry is None:
            counts[split]['nightOrGeometry'] += 1
            continue
        az, alt, clear_sky = geometry
        path = (round(az), round(alt))
        ratio = obs['radiation'] / clear_sky
        if split == 'training' and obs['sunMinutes'] >= 45 and ratio >= 0.55:
            solar_path.add(path)
        exposed[time] = (split, path, ratio, obs)
    plausible_paths = {((az + daz) % 360, alt + dalt) for az, alt in solar_path
                       for daz in range(-4, 5) for dalt in range(-2, 3)}
    for time, (split, path, ratio, obs) in exposed.items():
        if path not in plausible_paths:
            counts[split]['noExposedTrainingAnalog'] += 1
            continue
        sunny = obs['sunMinutes'] >= MIN_SUN_MINUTES and ratio >= MIN_SUN_RATIO
        dark = obs['sunMinutes'] <= MAX_DARK_MINUTES and ratio <= MAX_DARK_RATIO
        if not (sunny or dark):
            counts[split]['mixed'] += 1
            continue
        counts[split]['sunny' if sunny else 'dark'] += 1
        labels[time] = {'id': station['id'], 'elev': station['elev'], 'sunny': sunny, **obs}
    return labels, counts


def bracket(rows, stations, anchor):
    sunny = [row for row in rows if row['sunny']]
    dark = [row for row in rows if not row['sunny']]
    if not sunny or not dark or dark[-1]['elev'] >= sunny[0]['elev']:
        return None
    wet = [row for row in dark if row['rh'] >= MIN_FOG_RH and row['rain'] is not None
           and 0 <= row['rain'] <= MAX_FOG_RAIN]
    if not wet or wet[0]['elev'] > anchor['elev'] + 250:
        return None
    low, high = wet[-1], sunny[0]
    a, b = stations[low['id']], stations[high['id']]
    if (high['elev'] - low['elev'] > MAX_BRACKET_M or
            math.hypot(a['e'] - b['e'], a['n'] - b['n']) > MAX_SPAN_KM * 1000):
        return None
    return [low['elev'], high['elev']]


def replay_candidates(hours):
    by_day_zone = defaultdict(list)
    for hour in hours:
        if hour['bracket'] and PERIODS['training'][0] <= hour['time'][:10] <= PERIODS['training'][1]:
            by_day_zone[hour['time'][:10], hour['zone']].append(hour)
    candidates = []
    for (date, zone), records in by_day_zone.items():
        # Count contiguous hours sharing the same bounds, then favor narrower brackets.
        runs = []
        for record in records:
            if (not runs or runs[-1][-1]['bracket'] != record['bracket'] or
                    datetime.fromisoformat(record['time']) - datetime.fromisoformat(runs[-1][-1]['time']) != timedelta(hours=1)):
                runs.append([])
            runs[-1].append(record)
        run = max(runs, key=lambda rows: (len(rows), rows[0]['bracket'][0] - rows[0]['bracket'][1]))
        if len(run) < 2:
            continue
        representative = run[len(run) // 2]
        candidates.append(dict(date=date, zone=zone, bracket=representative['bracket'],
                               bracketHours=len(records), repeatedHours=len(run),
                               firstTime=run[0]['time'], lastTime=run[-1]['time'], observation=representative))
    return sorted(candidates, key=lambda row: (-row['repeatedHours'], -row['bracketHours'],
                                               row['bracket'][1] - row['bracket'][0], row['date'], row['zone']))


def main():
    stations = read_stations()
    horizons = terrain_horizons(stations)
    labels = {}
    counts = {}
    for station_id, station in stations.items():
        labels[station_id], counts[station_id] = classify(station, read_station_window(station), horizons[station_id])
    all_hours = []
    zone_counts = {split: {zone: Counter() for zone in GROUPS} for split in WINDOWS}
    for zone, ids in GROUPS.items():
        sort_key = lambda row: (row['elev'], row['id'])
        times = sorted(set(itertools.chain.from_iterable(labels[station_id].keys() for station_id in ids)))
        for time in times:
            rows = sorted((labels[station_id][time] for station_id in ids if time in labels[station_id]), key=sort_key)
            span = bracket(rows, stations, stations[ids[0]])
            all_hours.append({'time': utc_iso(time), 'zone': zone, 'stations': rows, 'bracket': span})
            split = next(name for name, (start, end) in WINDOWS.items() if start <= time < end)
            zone_counts[split][zone].update({'labeledHours': 1, 'bracketHours': int(span is not None),
                                             'sunny': sum(row['sunny'] for row in rows),
                                             'dark': sum(not row['sunny'] for row in rows)})
    all_hours.sort(key=lambda row: (row['time'], row['zone']))
    metadata = {
        'source': 'MeteoSwiss SwissMetNet hourly station observations',
        'collection': 'https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-smn',
        'licenseAndDocumentation': 'https://opendatadocs.meteoswiss.ch/a-data-groundbased/a1-automatic-weather-stations',
        'timeDocumentation': 'https://opendatadocs.meteoswiss.ch/general/download',
        'time': 'UTC observation hour end. Match instantaneous forecasts to the preceding interval midpoint.',
        'periods': PERIODS,
        'anchors': {zone: ids[0] for zone, ids in GROUPS.items()},
        'observables': COLS,
        'shadowFilter': {
            'terrain': '200 m Copernicus DEM from public/data/terrain-height.png',
            'attribution': json.loads((TERRAIN / 'terrain.json').read_text())['attribution'],
            'geometry': 'Ten-minute samples including both ends of each hour, 1-degree horizon rays from station elevation to 40 km, max of three adjacent azimuths.',
            'minimumSolarAltitudeDeg': MIN_SOLAR_ALT,
            'horizonClearanceDeg': HORIZON_MARGIN,
            'trainingAnalogs': 'A training hour at the same station had at least 45 min sunshine and 55% Haurwitz clear-sky radiation with rounded midpoint azimuth within 4 degrees and altitude within 2 degrees.',
        },
        'sunshine': {'sunMinMinutes': MIN_SUN_MINUTES, 'sunMinClearSkyRatio': MIN_SUN_RATIO,
                     'darkMaxMinutes': MAX_DARK_MINUTES, 'darkMaxClearSkyRatio': MAX_DARK_RATIO},
        'bracket': {'fogMinRhPercent': MIN_FOG_RH, 'fogMaxRainMm': MAX_FOG_RAIN,
                    'anchorMaximumHeightGapM': 250, 'maximumWidthM': MAX_BRACKET_M, 'maximumSpanKm': MAX_SPAN_KM,
                    'definition': 'Highest sufficiently humid dark station to lowest sunny station. Every eligible dark station lies below every sunny station and at least one humid dark station is near the valley anchor elevation. Compatible with fog or low stratus.'},
        'stationScreeningCounts': counts,
        'zoneCounts': zone_counts,
    }
    station_output = [{key: value for key, value in station.items() if key not in ('e', 'n')}
                      for station in stations.values()]
    truth = {'metadata': metadata, 'stations': station_output, 'hours': all_hours}
    (HERE / 'truth.json').write_text(json.dumps(truth, ensure_ascii=False, separators=(',', ':')) + '\n')
    (HERE / 'replay-candidates.json').write_text(json.dumps(replay_candidates(all_hours), indent=2) + '\n')
    print(json.dumps(zone_counts, indent=2))


if __name__ == '__main__':
    main()
