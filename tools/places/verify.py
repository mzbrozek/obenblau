"""Cross-check the delivered catalog against cached public responses and profiles."""

import json
from collections import Counter
from urllib.parse import urlsplit

import numpy as np

from build import DATA, DERIVED, STATION_FIELDS, TOOLS, validate_place, write_json
from fetch_dem import CACHE as TILE_CACHE
from terrain import REACH, TERRAIN_INPUT_VERSION, Terrain, WGS84, apparent_angle


def station_key(station):
    return tuple(station[field] for field in STATION_FIELDS)


def cached_responses():
    cache = TOOLS / "cache"
    for area in ("west", "east", "north", "supplement"):
        for body in (cache / area).rglob("*.body"):
            meta = body.with_suffix(".meta.json")
            if not meta.exists():
                meta = body.with_suffix(".json")
            if meta.exists():
                record = json.loads(meta.read_text())
                if record.get("status") == 200 and body.stat().st_size:
                    yield record["url"], record.get("finalUrl", record["url"]), body
    for meta in (cache / "homes" / "stations").glob("*.http"):
        record = json.loads(meta.read_text())
        if record["status"] == 200:
            yield record["request_url"], record["response_url"], meta.with_suffix(".json")


def verify_dem(tiles):
    for name in tiles:
        path = TILE_CACHE / name
        response = json.loads(path.with_suffix(".http.json").read_text())
        assert response["status"] == 200, name
        assert urlsplit(response["url"]).netloc == "copernicus-dem-30m.s3.amazonaws.com", name
        assert int(response["headers"]["Content-Length"]) == path.stat().st_size, name

    terrain = Terrain()
    pixel = 1 / 3600
    west = terrain.tile(46, 7)
    east = terrain.tile(46, 8)
    north = terrain.tile(47, 8)
    # Fractional row/column on each side of degree boundaries, using actual native pixels.
    np.testing.assert_allclose(terrain.sample(47.0, 8 - pixel / 2), (west[0, -1] + east[0, 0]) / 2, atol=1e-4)
    np.testing.assert_allclose(terrain.sample(47 + pixel / 2, 8.0), (north[-1, 0] + east[0, 0]) / 2, atol=1e-4)
    assert -0.50 < apparent_angle(REACH, 1_000, 1_002) < -0.45
    assert abs(apparent_angle(10, 1_000, 1_002) + 11.31) < 0.01


def main():
    places = json.loads((DATA / "places.json").read_text())
    homes = json.loads((DATA / "homes.json").read_text())
    horizon_data = json.loads((DATA / "horizons.json").read_text())
    assert set(horizon_data) == {"step", "places"} and horizon_data["step"] == 1
    horizons = horizon_data["places"]
    assert len(places) == len(horizons) and {p["id"] for p in places} == set(horizons)
    assert len(homes) == len({h["id"] for h in homes}) == len({h["station"]["id"] for h in homes})

    urls = set()
    stations = set()
    for url, final_url, body in cached_responses():
        urls.update((url, final_url))
        if urlsplit(url).netloc == "transport.opendata.ch" and urlsplit(url).path == "/v1/locations":
            for station in json.loads(body.read_bytes())["stations"]:
                coord = station.get("coordinate") or {}
                if coord.get("type") == "WGS84":
                    stations.add((station["id"], station["name"], coord["x"], coord["y"]))

    for row in places + homes:
        assert station_key(row["station"]) in stations, row["id"]
    for home in homes:
        assert (home["lat"], home["lon"]) == (home["station"]["lat"], home["station"]["lon"]), home

    tiles = set()
    angles = []
    distances = []
    snap = []
    discrepancies = []
    for place in places:
        validate_place(place)
        assert place["url"] in urls, f"No successful cached operator response for {place['id']}"
        id_ = place["id"]
        profile = json.loads((DERIVED / "profiles" / f"{id_}.json").read_text())
        assert profile["input"] == [TERRAIN_INPUT_VERSION, place["kind"], place["lat"], place["lon"]], id_
        assert len(horizons[id_]) == 360 and horizons[id_] == profile["angles"], id_
        assert all(type(value) is int and -900 <= value <= 900 for value in horizons[id_]), id_
        observer = profile["observer"]
        _, _, displacement = WGS84.inv(place["lon"], place["lat"], observer["lon"], observer["lat"])
        assert abs(observer["snapM"] - displacement) < 1e-6, id_
        assert displacement <= (60.0 if place["kind"] == "summit" else 0.0), id_
        assert len(profile["distancesM"]) == 360 and max(profile["distancesM"]) <= REACH, id_
        if place["kind"] == "summit":
            snap.append(displacement)
        tiles.update(profile["tiles"])
        angles.extend(horizons[id_])
        distances.extend(profile["distancesM"])
        discrepancies.append((id_, round(observer["ground"] - place["elev"], 1)))

    verify_dem(tiles)
    digits = np.asarray(distances)
    metrics = {
        "places": len(places),
        "homes": len(homes),
        "regions": dict(Counter(p["region"] for p in places)),
        "placeElevationM": [min(p["elev"] for p in places), max(p["elev"] for p in places)],
        "homeElevationM": [min(h["elev"] for h in homes), max(h["elev"] for h in homes)],
        "maxWalkMin": max(p["walkMin"] for p in places),
        "seasonal": sum(p["seasonal"] for p in places),
        "tilesUsed": len(tiles),
        "angles": len(angles),
        "angleRangeDeg": [min(angles) / 10, max(angles) / 10],
        "raysAt120km": int(np.count_nonzero(digits == REACH)),
        "raysPeakWithin60m": int(np.count_nonzero(digits <= 60)),
        "snappedSummits": len(snap),
        "maxSnapM": round(max(snap, default=0), 2),
        "largestDsmMinusPublishedM": sorted(discrepancies, key=lambda item: abs(item[1]), reverse=True)[:8],
    }
    print(json.dumps(metrics, indent=2))
    write_json(DERIVED / "verification.json", metrics)


if __name__ == "__main__":
    main()
