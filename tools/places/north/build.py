"""Assemble northern viewpoints from recorded map positions and verified stations."""

import csv
import json
from pathlib import Path

from fetch import fetch, locations, query_url

HERE = Path(__file__).resolve().parent


def wgs84(easting, northing):
    # Swisstopo approximation as used in src/core/lv95.ts.
    y, x = (easting - 2600000) / 1e6, (northing - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x**2 - 0.0436 * y**3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y**2 - 0.002528 * x**2 - 0.0447 * y**2 * x - 0.014 * x**3
    return lat / 0.36, lon / 0.36


def lv95(lat, lon):
    p, l = (lat * 3600 - 169028.66) / 10000, (lon * 3600 - 26782.5) / 10000
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p**2 - 44.54 * l**3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l**2 + 76.63 * p**2 - 194.56 * l**2 * p + 119.79 * p**3
    return e, n


def payload(url):
    meta, body = fetch(url)
    if meta["status"] != 200:
        raise ValueError((url, meta["status"]))
    return json.loads(body.read_bytes())


def find_height(easting, northing):
    height = payload(query_url("https://api3.geo.admin.ch/rest/services/height", {
        "easting": f"{easting:.2f}", "northing": f"{northing:.2f}", "sr": 2056,
    }))
    return round(float(height["height"]))


def build():
    with (HERE / "selection.tsv").open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source, delimiter="\t"))
    candidates, audit = [], {}
    for row in rows:
        stations = payload(locations(row["stop-query"]))["stations"]
        selection, = [stop for stop in stations if stop["id"] == row["stop-id"]]
        station = {
            "id": selection["id"], "name": selection["name"],
            "lat": selection["coordinate"]["x"], "lon": selection["coordinate"]["y"],
        }
        first, second = map(float, row["point"].split(","))
        if row["crs"] == "2056":
            easting, northing = first, second
            lat, lon = wgs84(easting, northing)
        else:
            lat, lon = second, first
            easting, northing = lv95(lat, lon)
        elev = find_height(easting, northing)
        operator, _ = fetch(row["operator"])
        route, _ = fetch(row["route"])
        walk = int(row["walk-min"])
        assert operator["status"] == 200 and route["status"] == 200
        assert 800 <= elev <= 1400 and 0 <= walk <= 45
        place = {
            "id": row["id"], "name": row["name"], "region": row["region"],
            "lat": round(lat, 7), "lon": round(lon, 7), "elev": elev,
            "station": station, "walkMin": walk, "access": row["access"], "kind": row["kind"].lower(),
            "url": operator["url"], "viewDir": int(row["view-dir"]), "seasonal": row["seasonal"] == "true",
        }
        candidates.append(place)
        audit[row["id"]] = {
            "station": locations(row["stop-query"]),
            "operator": operator["url"],
            "route": route["url"],
            "position": row["position"],
            "pointLV95": [easting, northing],
        }
        print(row["id"], elev, station["id"], operator["status"], flush=True)
    for path, data in (("candidates.json", candidates), ("audit.json", audit)):
        (HERE / path).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    build()
