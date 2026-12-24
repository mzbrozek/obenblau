"""Verify the selected coordinate, stop and URL records and build candidates."""
from __future__ import annotations

import json
import math
from pathlib import Path
from urllib.parse import urlencode

from sources import fetch

HERE = Path(__file__).resolve().parent
REGIONS = {"Jura", "Plateau", "Prealps", "Alps", "Ticino"}


def station(query: str, wanted_id: str) -> tuple[dict, str]:
    url = "https://transport.opendata.ch/v1/locations?" + urlencode({"query": query, "type": "station"})
    metadata, data = fetch(url, "stations")
    assert metadata["status"] == 200, metadata
    match = [row for row in json.loads(data)["stations"] if row["id"] == wanted_id]
    assert len(match) == 1, (query, wanted_id)
    row = match[0]
    lat, lon = row["coordinate"]["x"], row["coordinate"]["y"]
    assert row["coordinate"]["type"] == "WGS84" and lat and lon, row
    return {"id": row["id"], "name": row["name"], "lat": lat, "lon": lon}, url


def height(lat: float, lon: float) -> tuple[int, str]:
    # swisstopo approximate WGS84 to LV95 conversion, shared with src/core/lv95.ts.
    a = (lat * 3600 - 169028.66) / 10000
    b = (lon * 3600 - 26782.5) / 10000
    easting = 2600072.37 + 211455.93*b - 10938.51*b*a - 0.36*b*a**2 - 44.54*b**3
    northing = 1200147.07 + 308807.95*a + 3745.25*b**2 + 76.63*a**2 - 194.56*b**2*a + 119.79*a**3
    url = "https://api3.geo.admin.ch/rest/services/height?" + urlencode(
        {"easting": round(easting, 2), "northing": round(northing, 2), "sr": 2056})
    metadata, data = fetch(url, "height")
    assert metadata["status"] == 200, metadata
    return round(float(json.loads(data)["height"])), url


def write_json(name: str, data) -> None:
    destination = HERE / name
    scratch = destination.with_suffix(".tmp")
    scratch.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    scratch.replace(destination)


def build():
    places, evidence = [], {}
    for line in (HERE / "selected.tsv").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        key, name, region, latitude, longitude, station_query, station_id, walk, access, kind, url, direction, winter, coords_source, info = line.split("\t")
        lat, lon, walk_min = float(latitude), float(longitude), int(walk)
        assert key not in evidence, key
        assert region in REGIONS and 0 <= int(direction) < 360 and winter in {"yes", "no"}, key
        assert 0 <= walk_min <= 45, key
        try:
            metadata, result = fetch(url, "operator")
            assert metadata["status"] == 200 and result, metadata
            stop, station_url = station(station_query, station_id)
            elevation, elevation_url = height(lat, lon)
            assert 800 <= elevation <= 3500, (key, elevation)
            separation = round(math.hypot(lat-stop["lat"], math.cos(math.radians(lat))*(lon-stop["lon"])) * 111200)
            assert separation <= max(30, walk_min * 80), (key, separation)
        except (AssertionError, KeyError, ValueError) as error:
            print("Skipped", key, error, flush=True)
            continue
        places.append({"id": key, "name": name, "region": region, "lat": lat, "lon": lon,
                       "elev": elevation, "station": stop, "walkMin": walk_min, "access": access,
                       "kind": kind, "url": metadata["finalUrl"], "viewDir": int(direction),
                       "seasonal": winter == "yes"})
        evidence[key] = {"viewpointSource": coords_source, "heightUrl": elevation_url,
                         "stationUrl": station_url, "operatorUrl": url,
                         "operatorStatus": metadata["status"], "stationStraightLineMetres": separation,
                         "accessEvidence": info}
    write_json("candidates.json", places)
    write_json("audit.json", evidence)
    print("Selected", len(places), "places", flush=True)


if __name__ == "__main__":
    build()
