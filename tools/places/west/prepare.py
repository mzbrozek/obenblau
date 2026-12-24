"""Cache orthophotos, Swiss place name matches, and official access pages."""
import csv
import io
import json
import sys
from pathlib import Path
from urllib.parse import urlencode

from PIL import Image, ImageDraw
from fetch import fetch, mapnames, stations

ROOT = Path(__file__).resolve().parent
SIZE = 300
WIDE = {"gurten": 750, "weissenstein": 480, "mont-pelerin": 950, "jungfraujoch": 520, "col-du-mollendruz": 450,
        "vue-des-alpes": 480, "moleson": 550, "maennlichen": 1450, "oeschinensee": 3600,
        "gornergrat": 520, "rotenboden": 520, "magglingen": 600, "st-cergue": 1900,
        "la-givrine": 750, "bantiger": 5500, "les-rasses": 400}


def to_lv95(lat, lon):
    p = (lat * 3600 - 169028.66) / 10000
    l = (lon * 3600 - 26782.5) / 10000
    return (
        2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l**3,
        1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p*p - 194.56 * l*l*p + 119.79 * p**3,
    )


def to_wgs84(e, n):
    y = (e - 2600000) / 1e6
    x = (n - 1200000) / 1e6
    l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x*x - 0.0436 * y**3
    p = 16.9023892 + 3.238272 * x - 0.270978 * y*y - 0.002528 * x*x - 0.0447 * y*y*x - 0.014 * x**3
    return p * 100 / 36, l * 100 / 36


def ortho(e, n, width):
    url = "https://wms.geo.admin.ch/?" + urlencode({
        "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
        "LAYERS": "ch.swisstopo.swissimage", "STYLES": "", "CRS": "EPSG:2056",
        "BBOX": ",".join(f"{coordinate:.3f}" for coordinate in
                         (e - width / 2, n - width / 2, e + width / 2, n + width / 2)),
        "WIDTH": SIZE, "HEIGHT": SIZE, "FORMAT": "image/jpeg",
    })
    return fetch(url)


def located_station(row):
    meta, result = stations(row["query"])
    return meta, next(s for s in result if s["id"] == row["stop"])


def rows():
    with (ROOT / "selection.tsv").open() as source:
        return list(csv.DictReader(source, delimiter="\t"))


def geometry(row):
    smeta, station = located_station(row)
    e, n = to_lv95(station["coordinate"]["x"], station["coordinate"]["y"])
    width = WIDE.get(row["id"], 225)
    meta, body = ortho(e, n, width)
    print(row["id"], width, meta.get("status"), meta.get("cacheKey"), flush=True)
    if meta.get("status") != 200 or not meta.get("contentType", "").startswith("image/"):
        return None
    pic = Image.open(io.BytesIO(body)).convert("RGB")
    draw = ImageDraw.Draw(pic)
    c = SIZE // 2
    draw.line((c - 5, c, c + 5, c), fill="red", width=1)
    draw.line((c, c - 5, c, c + 5), fill="red", width=1)
    draw.line((10, 288, 10 + 50*SIZE/width, 288), fill="white", width=2)
    draw.text((8, 273), "50 m", fill="white", stroke_width=1, stroke_fill="black")
    return pic


if __name__ == "__main__":
    job = sys.argv[1]
    selected = rows()
    if len(sys.argv) > 2:
        wanted = set(sys.argv[2:])
        selected = [row for row in selected if row["id"] in wanted]
    if job == "map":
        for idx in range(0, len(selected), 9):
            sheet = Image.new("RGB", (900, 960))
            draw = ImageDraw.Draw(sheet)
            group = selected[idx:idx + 9]
            for offset, row in enumerate(group):
                pic = geometry(row)
                x, y = offset % 3 * SIZE, offset // 3 * 320
                draw.text((x + 4, y + 3), f"{row['id']} ({x},{y+20})", fill="white")
                if pic:
                    sheet.paste(pic, (x, y + 20))
            sheet.save(ROOT / f"survey-{group[0]['id']}.jpg", quality=92)
    elif job == "gazetteer":
        for row in selected:
            if row["kind"] != "summit":
                continue
            meta, results = mapnames(row["name"])
            print(meta["cacheKey"], row["name"], [(r["attrs"]["label"], r["attrs"]["lat"], r["attrs"]["lon"]) for r in results], flush=True)
    elif job == "urls":
        for row in selected:
            for field in ("url", "secondary"):
                if row[field]:
                    meta, body = fetch(row[field])
                    print(row["id"], field, meta.get("status", meta.get("error")), len(body), row[field], flush=True)
