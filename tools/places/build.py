"""Combine verified viewpoints and calculate the public site data."""

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

from terrain import TERRAIN_INPUT_VERSION, Terrain, WGS84, horizon


TOOLS = Path(__file__).resolve().parent
DATA = TOOLS.parents[1] / "public" / "data"
DERIVED = TOOLS / "derived"
FIELDS = "id name region lat lon elev station walkMin access kind url viewDir seasonal".split()
STATION_FIELDS = "id name lat lon".split()
REGIONS = {"Jura", "Plateau", "Prealps", "Alps", "Ticino"}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    temporary.replace(path)


def read_places(files):
    places = {}
    for file in files:
        for row in json.loads(file.read_text()):
            place = {field: row[field] for field in FIELDS}
            place["station"] = {field: row["station"][field] for field in STATION_FIELDS}
            validate_place(place)
            if place["id"] in places:
                raise ValueError(f"Duplicate viewpoint ID {place['id']}")
            places[place["id"]] = place
    return [places[id_] for id_ in sorted(places)]


def validate_place(place):
    assert re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", place["id"]), place
    assert place["region"] in REGIONS, place
    assert all(isinstance(place[key], str) and place[key].strip() for key in ("name", "kind", "access")), place
    assert 44.75 <= place["lat"] <= 48.25 and 5.5 <= place["lon"] <= 11, place
    assert math.isfinite(place["elev"]) and 800 <= place["elev"] <= 3500, place
    assert type(place["walkMin"]) is int and 0 <= place["walkMin"] <= 45, place
    assert isinstance(place["viewDir"], (int, float)) and 0 <= place["viewDir"] < 360, place
    assert type(place["seasonal"]) is bool, place
    assert place["url"].startswith("https://"), place
    station = place["station"]
    assert station["id"].isdigit() and station["name"].strip(), place
    _, _, distance = WGS84.inv(place["lon"], place["lat"], station["lon"], station["lat"])
    assert math.isfinite(distance) and distance <= 4_000, place


def calculate(places, terrain):
    calculations = {}
    for place in places:
        id_ = place["id"]
        path = DERIVED / "profiles" / f"{id_}.json"
        kind, lat, lon = place["kind"], place["lat"], place["lon"]
        expected = [TERRAIN_INPUT_VERSION, kind, lat, lon]
        item = json.loads(path.read_text()) if path.exists() else {}
        if item.get("input") != expected:
            terrain.used_tiles.clear()
            obs_lat, obs_lon, ground, snap = terrain.observer(lat, lon, kind == "summit")
            angles, distances = horizon(terrain, obs_lat, obs_lon, ground)
            item = {
                "input": expected,
                "observer": {"lat": obs_lat, "lon": obs_lon, "ground": ground, "snapM": snap},
                "distancesM": distances.astype(int).tolist(),
                "tiles": sorted(terrain.used_tiles),
                "angles": angles,
            }
            write_json(path, item)
            print(f"{id_}: {min(angles) / 10:.1f}° to {max(angles) / 10:.1f}°, snap {snap:.1f} m", flush=True)
        calculations[id_] = item
    return calculations


def publish(places, calculations, profile_dir=DATA):
    staging = DERIVED / "staging"
    write_json(staging / "places.json", places)
    lines = ['{"step":1,"places":{']
    lines.append(",\n".join(
        f'  "{id_}":{json.dumps(item["angles"], separators=(",", ":"))}'
        for id_, item in calculations.items()
    ))
    lines.append("}}\n")
    (staging / "horizons.json").write_text("\n".join(lines))
    for name in ("places.json", "horizons.json"):
        (staging / name).replace(profile_dir / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalogs", nargs="+", type=Path)
    parser.add_argument("--compute-only", action="store_true")
    parser.add_argument("--download", action="store_true", help="Allow uncached GLO-30 tiles to download")
    args = parser.parse_args()
    places = read_places(args.catalogs)
    terrain = Terrain(download=args.download)
    calculations = calculate(places, terrain)
    if not args.compute_only:
        publish(places, calculations)
    print(f"{len(places)} viewpoints, regions: {dict(Counter(p['region'] for p in places))}")


if __name__ == "__main__":
    main()
