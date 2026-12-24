"""Build the live fog grid from the project's cached GeoNames and SwissMetNet data."""

import csv
import io
import json
import math
from pathlib import Path
import subprocess
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "public/data"
SOURCES = {
    "places": ROOT / "tools/dem/cache/cities500.zip",
    "stations": ROOT / "tools/fog/cache/truth/ogd-smn_meta_stations.csv",
}

# On the Swiss Plateau, spread across the major lake basins, the Aare and the
# Upper Rhine. In the mountains, sample the inhabited valleys and passes.
# Integers are GeoNames IDs and strings are MeteoSwiss station abbreviations.
ANCHORS = {
    "west": {
        "geneva": 2660646, "nyon": 2659422, "morges": 2659587,
        "lausanne": 2659994, "vevey": 2658145, "aigle": 2661834,
        "yverdon": 2657941, "payerne": 2659243, "neu": "NEU",
        "murten": 2659529, "fribourg": 2660718, "bulle": 2661337,
        "biel": 2661513, "porrentruy": 2659171, "delemont": 2661035,
    },
    "central": {
        "basel": 2661604, "liestal": 2659891, "frick": 2660716,
        "aarau": 2661881, "baden": 2661646, "olten": 2659297,
        "oensingen": 2659311, "solothurn": 2658564, "bern": 2661552,
        "burgdorf": 2661321, "thun": 2658377, "sursee": 2658440,
        "willisau": 2657978, "luzern": 2659811, "zug": 2657908,
        "schwyz": 2658665, "zuerich": 2657896, "klo": "KLO",
    },
    "east": {
        "schaffhausen": 2658761, "winterthur": 2657970,
        "frauenfeld": 2660727, "weinfelden": 2658036,
        "kreuzlingen": 2660108, "biz": "BIZ", "st-gallen": 2658822,
        "altstaetten": 2661766, "buchs-sg": 2661349, "uster": 2658216,
        "rapperswil": 2659099, "wil-sg": 2657996, "glarus": 2660594,
    },
    "alpine": {
        "interlaken": 2660253, "zweisimmen": 2657887,
        "kandersteg": 2660191, "sarnen": 2658786, "meiringen": 2659700,
        "altdorf": 2661780, "sion": 2658576, "sierre": 2658606,
        "martigny": 2659748, "visp": 2658112, "disentis": 2661009,
        "ilanz": 2660275, "thusis": 2658371, "chu": "CHU",
        "sargans": 2658793, "st-moritz": 2658813, "scuol": 2658660,
    },
    "south": {
        "mag": "MAG", "locarno": 2659869, "biasca": 2661524,
        "airolo": 2661830, "lugano": 2659836, "mendrisio": 2659689,
        "poschiavo": 2659165,
    },
}


def source_locations():
    wanted = {source for anchors in ANCHORS.values() for source in anchors.values()}
    locations = {}
    with ZipFile(SOURCES["places"]) as archive:
        with io.TextIOWrapper(archive.open("cities500.txt"), encoding="utf-8") as entries:
            for line in entries:
                fields = line.rstrip("\n").split("\t")
                source = int(fields[0])
                if source in wanted and fields[8] == "CH":
                    locations[source] = float(fields[4]), float(fields[5]), None
    with SOURCES["stations"].open(encoding="latin-1", newline="") as entries:
        for row in csv.DictReader(entries, delimiter=";"):
            source = row["station_abbr"]
            if source in wanted:
                locations[source] = (
                    float(row["station_coordinates_wgs84_lat"]),
                    float(row["station_coordinates_wgs84_lon"]),
                    float(row["station_height_masl"]),
                )
    if wanted != locations.keys():
        raise ValueError(f"Unknown or non-Swiss anchor sources: {wanted - locations.keys()}")
    return locations


def project(points):
    converter = """
        import { readFileSync } from 'node:fs';
        import { toLV95 } from './src/core/lv95.ts';
        const points = JSON.parse(readFileSync(0, 'utf8'));
        console.log(JSON.stringify(points.map(({ lat, lon }) => toLV95(lat, lon))));
    """
    result = subprocess.run(
        ["node", "--input-type=module", "-e", converter],
        input=json.dumps(points), capture_output=True, text=True, check=True, cwd=ROOT,
    )
    return json.loads(result.stdout)


def terrain_heights(positions):
    info = json.loads((DATA / "terrain.json").read_text())
    cols, rows = info["cols"], info["rows"]
    bitmap = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(DATA / "terrain-height.png"),
         "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
        check=True, stdout=subprocess.PIPE,
    ).stdout
    if len(bitmap) != 3 * rows * cols:
        raise ValueError("Terrain image does not match its dimensions")

    def pixel(col, row):
        i = (row * cols + col) * 3
        red, green, blue = bitmap[i:i + 3]
        return red * 256 + green + blue / 256

    heights = []
    for pos in positions:
        x = (pos["e"] - info["e0"]) / info["cell"]
        y = (info["n0"] - pos["n"]) / info["cell"]
        col, row = math.floor(x), math.floor(y)
        if not (0 <= col < cols - 1 and 0 <= row < rows - 1):
            raise ValueError(f"Anchor outside terrain: {pos}")
        top = pixel(col, row) * (1 - x + col) + pixel(col + 1, row) * (x - col)
        bottom = pixel(col, row + 1) * (1 - x + col) + pixel(col + 1, row + 1) * (x - col)
        heights.append(top * (1 - y + row) + bottom * (y - row))
    return heights


def main():
    locations = source_locations()
    points = []
    for zone, anchors in ANCHORS.items():
        for ident, source in anchors.items():
            lat, lon, elev = locations[source]
            points.append(dict(id=ident, lat=lat, lon=lon, elev=elev, zone=zone))
    for point, height in zip(points, terrain_heights(project(points)), strict=True):
        if point["elev"] is None:
            point["elev"] = round(height)
    output = "[\n" + ",\n".join("  " + json.dumps(point) for point in points) + "\n]\n"
    (DATA / "fog-grid.json").write_text(output)


if __name__ == "__main__":
    main()
