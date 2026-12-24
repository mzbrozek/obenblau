"""Materialise the selected, source-checked locations and cache audit evidence."""
import csv
import json
import math
import re
import sys
from urllib.parse import urlencode

from fetch import fetch, mapnames
from prepare import ROOT, SIZE, WIDE, located_station, ortho, rows, to_lv95, to_wgs84


def point(row, saved, station):
    if saved["gazetteer_class"] == "j3l-meta":
        meta, body = fetch(saved["gazetteer_query"])
        html = body.decode()
        tags = re.findall(r'<meta name="j3l-(latitude|longitude)" content="([0-9.]+)"', html)
        coordinates = {name: float(value) for name, value in tags}
        return coordinates["latitude"], coordinates["longitude"], meta, "Official viewpoint map marker"
    if saved["gazetteer_class"]:
        meta, names = mapnames(saved["gazetteer_query"])
        candidates = [r["attrs"] for r in names
                      if saved["gazetteer_class"] in r["attrs"]["label"]]
        if not candidates:
            raise ValueError(f"Gazetteer class {saved['gazetteer_class']} missing")
        loc = candidates[0]
        return loc["lat"], loc["lon"], meta, loc["label"]
    e, n = to_lv95(station["coordinate"]["x"], station["coordinate"]["y"])
    width = WIDE.get(row["id"], 225)
    meta, body = ortho(e, n, width)
    if meta.get("status") != 200 or not meta.get("contentType", "").startswith("image/"):
        raise ValueError(f"Aerial verification failed: {meta}")
    x = float(saved["x"]) - float(saved["offset_x"]) + 0.5
    y = float(saved["y"]) - float(saved["offset_y"]) + 0.5
    if not 0 <= x < SIZE or not 0 <= y < SIZE:
        raise ValueError(f"Aerial point outside map: {saved}")
    lat, lon = to_wgs84(e + width * (x / SIZE - 0.5), n + width * (0.5 - y / SIZE))
    return lat, lon, meta, {"pixel": [x, y], "imageWidthMetres": width}


def height(lat, lon):
    e, n = to_lv95(lat, lon)
    url = "https://api3.geo.admin.ch/rest/services/height?" + urlencode(
        {"easting": round(e, 2), "northing": round(n, 2)})
    meta, body = fetch(url)
    if meta.get("status") != 200:
        raise ValueError(f"Elevation lookup failed: {meta}")
    return float(json.loads(body)["height"]), meta


def build(row, saved):
    smeta, station = located_station(row)
    lat, lon, gmeta, evidence = point(row, saved, station)
    elev, hmeta = height(lat, lon)
    umeta, _ = fetch(row["url"])
    if umeta.get("status") != 200:
        raise ValueError(f"Operator page failed: {umeta}")
    secondary_meta = None
    if row["secondary"]:
        secondary_meta, _ = fetch(row["secondary"])
        if secondary_meta.get("status") != 200:
            raise ValueError(f"Secondary page failed: {secondary_meta}")
    lat = round(lat, 6)
    lon = round(lon, 6)
    if not 800 <= elev <= 3500:
        raise ValueError(f"Elevation {elev} outside catalog")
    se, sn = to_lv95(station["coordinate"]["x"], station["coordinate"]["y"])
    pe, pn = to_lv95(lat, lon)
    distance = math.hypot(pe - se, pn - sn)
    walk_min = int(row["walkMin"])
    if not 0 <= walk_min <= 45 or distance > 70 * walk_min:
        raise ValueError(f"Walk {walk_min} min too short for {distance:.0f} m beeline")
    return {
        "id": row["id"], "name": row["name"], "region": row["region"],
        "lat": lat, "lon": lon, "elev": round(elev),
        "station": {"id": station["id"], "name": station["name"],
                    "lat": station["coordinate"]["x"], "lon": station["coordinate"]["y"]},
        "walkMin": walk_min, "access": row["access"], "kind": row["kind"],
        "url": row["url"], "viewDir": int(row["viewDir"]), "seasonal": bool(int(row["seasonal"])),
    }, {
        "station": smeta, "operator": umeta, "secondary": secondary_meta,
        "viewpoint": gmeta, "mappedPoint": evidence, "elevation": hmeta,
        "elevationM": elev, "straightLineMetres": round(distance), "notes": row["note"],
    }


def write_json(name, data):
    output = ROOT / name
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(output)


if __name__ == "__main__":
    positions = {}
    with (ROOT / "positions.tsv").open() as source:
        positions = {row["id"]: row for row in csv.DictReader(source, delimiter="\t")}
    data, audit = [], {}
    for row in rows():
        if row["id"] not in positions:
            continue
        try:
            place, proofs = build(row, positions[row["id"]])
        except (ValueError, KeyError, StopIteration) as error:
            print(row["id"], error, file=sys.stderr)
            continue
        data.append(place)
        audit[row["id"]] = proofs
        print(row["id"], place["elev"], proofs["straightLineMetres"], flush=True)
    assert len({row["id"] for row in data}) == len(data)
    assert len({row["station"]["id"] for row in data}) == len(data)
    write_json("audit.json", audit)
    write_json("candidates.json", data)
