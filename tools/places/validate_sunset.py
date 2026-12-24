"""Check app terrain sunsets against PyEphem and a separate line-of-sight solver."""

import argparse
import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import ephem
import numpy as np

from build import DATA, DERIVED, TOOLS, write_json
from terrain import EYE_HEIGHT, GRID, RADIUS, REACH, REFRACTION, WGS84, Terrain


TZ = ZoneInfo("Europe/Zurich")
DATES = ("2026-12-21", "2027-02-15")
DISTANCES = np.r_[1.0, 2.0, 4.0, np.arange(7.5, REACH + 1, 7.5)]


def reference_horizon(terrain, bearing, lat, lon, observer_height):
    """Interpolate a triangulated surface along the exact solar azimuth."""
    lons, lats, _ = WGS84.fwd(
        np.full_like(DISTANCES, lon), np.full_like(DISTANCES, lat),
        np.full_like(DISTANCES, bearing), DISTANCES,
    )
    r0 = np.floor(-lats * GRID).astype(np.int32)
    c0 = np.floor(lons * GRID).astype(np.int32)
    y = -lats * GRID - r0
    x = lons * GRID - c0
    z10 = terrain.cells(r0, c0 + 1)
    z01 = terrain.cells(r0 + 1, c0)
    near = x + y <= 1
    height = np.empty_like(x)
    z00 = terrain.cells(r0[near], c0[near])
    height[near] = z00 * (1 - x[near] - y[near]) + z10[near] * x[near] + z01[near] * y[near]
    far = ~near
    z11 = terrain.cells(r0[far] + 1, c0[far] + 1)
    height[far] = z11 * (x[far] + y[far] - 1) + z10[far] * (1 - y[far]) + z01[far] * (1 - x[far])
    drop = (1 - REFRACTION) * DISTANCES ** 2 / (2 * RADIUS)
    return float(np.rad2deg(np.max(np.arctan2(height - observer_height - drop, DISTANCES))))


def reference_sunset(terrain, place, viewpoint, date):
    observer = ephem.Observer()
    observer.lat = str(place["lat"])
    observer.lon = str(place["lon"])
    observer.elevation = viewpoint["ground"] + EYE_HEIGHT
    observer.pressure = 1010
    observer.temp = 10
    sun = ephem.Sun()

    def is_clear(time):
        observer.date = time.astimezone(timezone.utc).replace(tzinfo=None)
        sun.compute(observer)
        altitude = float(np.rad2deg(sun.alt))
        if altitude <= 0:
            return False
        horizon = reference_horizon(
            terrain, float(np.rad2deg(sun.az)), viewpoint["lat"], viewpoint["lon"], observer.elevation
        )
        return altitude > horizon

    start = datetime.fromisoformat(date + "T12:00:00").replace(tzinfo=TZ)
    last_sunset = None
    interval = timedelta(seconds=30)
    previously_clear = is_clear(start)
    for i in range(1, 1201):
        time = start + interval * i
        clear = is_clear(time)
        if previously_clear and not clear:
            left, right = time - interval, time
            while (right - left).total_seconds() > 0.1:
                midpoint = left + (right - left) / 2
                if is_clear(midpoint):
                    left = midpoint
                else:
                    right = midpoint
            last_sunset = left + (right - left) / 2
        previously_clear = clear
    if last_sunset is None:
        raise RuntimeError(f"No independent sunset for {place['id']} on {date}")
    return last_sunset


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", nargs=3)
    parser.add_argument("--data", type=Path, default=DATA)
    args = parser.parse_args()

    places_path = args.data / "places.json"
    horizon_path = args.data / "horizons.json"
    places = {p["id"]: p for p in json.loads(places_path.read_text())}
    terrain = Terrain()
    results = []
    for id_ in args.ids:
        place = places[id_]
        profile = json.loads((DERIVED / "profiles" / f"{id_}.json").read_text())
        for date in DATES:
            raw = subprocess.check_output(
                ["node", str(TOOLS / "app-sunset.ts"), str(places_path), str(horizon_path), id_, date],
                text=True,
            )
            app = datetime.fromtimestamp(float(raw) / 1000, TZ)
            reference = reference_sunset(terrain, place, profile["observer"], date)
            result = {
                "id": id_, "date": date, "app": app.isoformat(timespec="seconds"),
                "reference": reference.isoformat(timespec="seconds"),
                "appMinusReferenceMin": round((app - reference).total_seconds() / 60, 2),
            }
            results.append(result)
            print(json.dumps(result), flush=True)
    write_json(DERIVED / "sunset-validation.json", results)


if __name__ == "__main__":
    main()
