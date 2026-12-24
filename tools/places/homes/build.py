#!/usr/bin/env python3
"""Build and verify home towns using cached public station and height responses."""

import argparse
import csv
import json
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / "cache" / "homes"
OUTPUT = HERE.parents[2] / "public" / "data" / "homes.json"
STATION_URL = "https://transport.opendata.ch/v1/locations"
HEIGHT_URL = "https://api3.geo.admin.ch/rest/services/height"
REQUEST_INTERVAL = 1.25
last_request = 0.0


def require(condition, message):
    if not condition:
        raise ValueError(message)


def request_json(group, key, endpoint, query, offline):
    global last_request
    url = f"{endpoint}?{urlencode(query)}"
    body_path = CACHE / group / f"{key}.json"
    meta_path = body_path.with_suffix(".http")
    if not meta_path.exists() or not body_path.exists():
        if offline:
            raise ValueError(f"Missing cache for {url}")
        body_path.parent.mkdir(parents=True, exist_ok=True)
        time.sleep(max(0.0, REQUEST_INTERVAL - (time.monotonic() - last_request)))
        last_request = time.monotonic()
        request = Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
        try:
            response = urlopen(request, timeout=20)
        except HTTPError as error:
            response = error
        with response:
            body_path.write_bytes(response.read())
            meta = {
                "request_url": url,
                "response_url": response.url,
                "status": response.code,
                "headers": list(response.headers.items()),
            }
            meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    meta = json.loads(meta_path.read_bytes())
    require(meta["request_url"] == url, f"Cache request mismatch in {meta_path}")
    require(meta["status"] == 200, f"HTTP {meta['status']} for {url}")
    return json.loads(body_path.read_bytes())


def station_for(town, offline):
    payload = request_json(
        "stations", town["id"], STATION_URL, {"query": town["station"], "type": "station"}, offline
    )
    stations = [
        station for station in payload["stations"]
        if station["name"] == town["station"]
        and isinstance(station["id"], str)
        and station["id"].isdigit()
        and station["coordinate"]["type"] == "WGS84"
        and station["coordinate"]["x"] is not None
        and station["coordinate"]["y"] is not None
    ]
    require(len(stations) == 1, f"Expected exactly one exact station for {town['town']!r}, found {len(stations)}")
    station = stations[0]
    lat, lon = station["coordinate"]["x"], station["coordinate"]["y"]
    require(45.8 < lat < 47.9 and 5.9 < lon < 10.6, f"Unexpected coordinates for {town['town']!r}")
    return {"id": station["id"], "name": station["name"], "lat": lat, "lon": lon}


def height_for(town, station, offline):
    # The swisstopo approximation also used by src/core/lv95.ts.
    latitude = (station["lat"] * 3600 - 169028.66) / 10000
    longitude = (station["lon"] * 3600 - 26782.5) / 10000
    easting = (
        2600072.37 + 211455.93 * longitude - 10938.51 * longitude * latitude
        - 0.36 * longitude * latitude**2 - 44.54 * longitude**3
    )
    northing = (
        1200147.07 + 308807.95 * latitude + 3745.25 * longitude**2
        + 76.63 * latitude**2 - 194.56 * longitude**2 * latitude + 119.79 * latitude**3
    )
    payload = request_json(
        "heights", town["id"], HEIGHT_URL,
        {"easting": f"{easting:.2f}", "northing": f"{northing:.2f}", "sr": 2056}, offline,
    )
    height = float(payload["height"])
    require(190 < height < 2000, f"Unexpected height for {town['town']!r}: {height}")
    return round(height)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Compare the delivered file against cached sources")
    args = parser.parse_args()
    with (HERE / "catalog.tsv").open(encoding="utf-8", newline="") as source:
        towns = list(csv.DictReader(source, delimiter="\t"))
    require(len(towns) == len({town["id"] for town in towns}), "Duplicate home IDs in catalog")
    homes = []
    omitted = []
    station_matches = []
    for town in towns:
        try:
            station_matches.append((town, station_for(town, args.verify)))
        except (ValueError, URLError, KeyError) as error:
            omitted.append(town["id"])
            print(f"Station omitted: {error}", flush=True)
    for town, station in station_matches:
        try:
            height = height_for(town, station, args.verify)
        except (ValueError, URLError, KeyError) as error:
            omitted.append(town["id"])
            print(f"Height omitted: {error}", flush=True)
            continue
        homes.append({
            "id": town["id"],
            "name": town["town"],
            "lat": station["lat"],
            "lon": station["lon"],
            "elev": height,
            "station": station,
        })
    require(len(homes) == len({home["station"]["id"] for home in homes}), "Duplicate transport IDs")
    require(homes, "No verified homes")
    content = json.dumps(homes, ensure_ascii=False, indent=2) + "\n"
    if args.verify:
        require(OUTPUT.read_text(encoding="utf-8") == content, f"Source mismatch in {OUTPUT}")
    else:
        OUTPUT.write_text(content, encoding="utf-8")
    cantons = {town["canton"] for town in towns if town["id"] not in omitted}
    heights = [home["elev"] for home in homes]
    print(f"{len(homes)}/{len(towns)} homes, {len(cantons)} cantons, {min(heights)}–{max(heights)} m")
    if omitted:
        print(f"Omitted: {', '.join(omitted)}")


if __name__ == "__main__":
    main()
