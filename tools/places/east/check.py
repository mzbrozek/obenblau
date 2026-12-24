"""Independently verify candidate records against the archived source responses."""
from __future__ import annotations

from collections import Counter
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT.parent / "cache" / "east"
EXPECTED_KEYS = {"id", "name", "region", "lat", "lon", "elev", "station", "walkMin",
                 "access", "kind", "url", "viewDir", "seasonal"}


def cache_index(category: str) -> dict:
    items = {}
    for path in (CACHE/category).glob("*.meta.json"):
        metadata = json.loads(path.read_text())
        body_path = path.with_name(path.name.replace(".meta.json", ".body"))
        assert body_path.is_file(), path
        items[metadata["url"]] = metadata, body_path
    return items


def check() -> None:
    places = json.loads((ROOT/"candidates.json").read_text())
    evidence = json.loads((ROOT/"audit.json").read_text())
    source_stations = cache_index("stations")
    source_operators = cache_index("operator")
    source_heights = cache_index("height")
    assert set(evidence) == {place["id"] for place in places}
    assert len(evidence) == len(places)
    assert len({place["station"]["id"] for place in places}) == len(places)
    for place in places:
        place_id = place["id"]
        ev = evidence[place_id]
        assert set(place) == EXPECTED_KEYS
        assert all(place[k] for k in ["name", "access", "kind"])
        assert isinstance(place["seasonal"], bool)
        assert isinstance(place["walkMin"], int) and 0 < place["walkMin"] <= 45
        assert isinstance(place["viewDir"], int) and 0 <= place["viewDir"] < 360
        assert 45.8 < place["lat"] < 47.9 and 6 < place["lon"] < 10.6
        assert 800 <= place["elev"] <= 3500

        station_metadata, station_path = source_stations[ev["stationUrl"]]
        assert station_metadata["status"] == 200
        expected = place["station"]
        raw = next(r for r in json.loads(station_path.read_text())["stations"] if r["id"] == expected["id"])
        assert raw["name"] == expected["name"]
        assert raw["coordinate"]["x"] == expected["lat"]
        assert raw["coordinate"]["y"] == expected["lon"]

        lat, lon = map(math.radians, [place["lat"], place["lon"]])
        stop_lat, stop_lon = map(math.radians, [expected["lat"], expected["lon"]])
        a = math.sin((lat - stop_lat) / 2) ** 2 + math.cos(lat) * math.cos(stop_lat) * math.sin((lon - stop_lon) / 2) ** 2
        distance = 6371008.8 * 2 * math.asin(math.sqrt(a))
        assert abs(distance - ev["stationStraightLineMetres"]) < 4, (place_id, distance)

        operator_metadata, operator_path = source_operators[ev["operatorUrl"]]
        assert operator_metadata["finalUrl"] == place["url"]
        assert operator_metadata["status"] == 200 and operator_path.stat().st_size > 100

        height_metadata, height_path = source_heights[ev["heightUrl"]]
        assert height_metadata["status"] == 200
        assert place["elev"] == round(float(json.loads(height_path.read_text())["height"]))

    chronological = sorted(places, key=lambda p: p["elev"])
    print(f"{len(places)} unique viewpoints matched original stop, URL and height responses")
    print(dict(sorted(Counter(p["region"] for p in places).items())))
    print(f"Terrain elevation {chronological[0]['elev']}–{chronological[-1]['elev']} m")
    print(f"{sum(p['seasonal'] for p in places)} flagged lifts and {max(p['walkMin'] for p in places)} min maximum walk")


if __name__ == "__main__":
    check()
