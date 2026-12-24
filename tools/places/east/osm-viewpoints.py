"""Cache OpenStreetMap viewpoints and named peaks near verified Swiss stops."""
import ast
import json
from pathlib import Path
from urllib.parse import urlencode

from sources import fetch

TERMS = [
    "Rigi Kulm", "Pilatus Kulm", "Uetliberg", "Felsenegg", "Zugerberg",
    "Wernetshausen, Girenbad", "Meilen, Vorderer Pfannenstiel", "Salhöhe", "Wisen SO, Kirche",
    "Regensberg, Dorf", "Hulftegg", "Oberegg AI, St. Anton Kapelle", "Rehetobel, Kaien",
    "Hoher Kasten", "Ebenalp", "Kronberg", "Chäserrugg", "Maschgenkamm", "Pardiel", "Klewenalp",
    "Niederbauen", "Fronalpstock", "Melchsee-Frutt", "Klein Titlis", "Oberalppass", "Nätschen",
    "Weissfluhjoch", "Jakobshorn", "Schatzalp", "Muottas Muragl", "Corvatsch", "Piz Nair",
    "Diavolezza", "Lagalb", "Crap Sogn Gion", "Arosa Weisshorn", "Parpaner Rothorn",
    "Brambrüesch", "Motta Naluns", "Ospizio Bernina", "Alp Grüm", "Monte Brè",
    "Alpe Foppa", "Cardada", "Pesciüm", "Sasso della Boggia", "Carì", "Bosco Gurin",
    "Indemini", "Dalpe",
]
INDEX = {"Wernetshausen, Girenbad": 2, "Lagalb": 1, "Arosa Weisshorn": 1, "Carì": 2}

def station_data():
    for line in Path(__file__).with_name("station-queries.txt").read_text().splitlines():
        for name in TERMS:
            if line.startswith(name + " ["):
                result = ast.literal_eval(line[len(name) + 1:])
                if result:
                    _, _, lat, lon = result[INDEX.get(name, 0)]
                    radius = 2300 if name in ["Wernetshausen, Girenbad", "Salhöhe", "Wisen SO, Kirche", "Regensberg, Dorf", "Meilen, Vorderer Pfannenstiel", "Rehetobel, Kaien"] else 600
                    yield name, lat, lon, radius
                break


def collect():
    for name, lat, lon, radius in station_data():
        if radius < 1000:
            radius = 360
        lat_range = radius / 111200
        lon_range = radius / 75800
        bbox = f"{lon-lon_range:.5f},{lat-lat_range:.5f},{lon+lon_range:.5f},{lat+lat_range:.5f}"
        url = "https://api.openstreetmap.org/api/0.6/map.json?" + urlencode({"bbox": bbox})
        metadata, body = fetch(url, "osm")
        print(name, url, metadata["status"], flush=True)
        if metadata["status"] != 200:
            continue
        values = json.loads(body)["elements"]
        coords = {v["id"]: (v["lat"], v["lon"]) for v in values if v["type"] == "node"}
        points = []
        for v in values:
            tags = v.get("tags", {})
            if v["type"] == "relation":
                continue
            if not (tags.get("tourism") in {"viewpoint", "picnic_site", "information"} or tags.get("natural") in {"peak", "saddle"}
                    or tags.get("outdoor_seating") or tags.get("leisure") in {"outdoor_seating", "park"} or tags.get("amenity") == "restaurant"
                    or tags.get("highway") == "pedestrian" and tags.get("area") == "yes"):
                continue
            if v["type"] == "node":
                point = coords[v["id"]]
            else:
                vertices = [coords[i] for i in dict.fromkeys(v["nodes"]) if i in coords]
                if not vertices:
                    continue
                point = tuple(sum(axis) / len(axis) for axis in zip(*vertices))
            distance = ((point[0]-lat)**2 + 0.466 * (point[1]-lon)**2)**0.5 * 111200
            if distance > radius:
                continue
            label = (tags.get("tourism") or tags.get("natural") or tags.get("leisure") or tags.get("amenity") or tags.get("highway"))
            if label == "information" and tags.get("information") != "guidepost":
                continue
            points.append((round(distance), round(point[0],7), round(point[1],7), label,
                           tags.get("name"),tags.get("ele"),v["type"],v["id"], tags.get("direction"), tags.get("outdoor_seating")))
        for point in sorted(points):
            print(" ", point, flush=True)


if __name__ == "__main__":
    collect()
