"""Spot-check live winter routing by the exact station IDs used in the app."""

import json
import time
from argparse import ArgumentParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from build import DATA, TOOLS, read_places, write_json


SAMPLES = {
    "uetliberg": "zurich",
    "rochers-de-naye": "lausanne",
    "cardada": "locarno",
    "rigi-kulm": "luzern",
    "weissenstein": "solothurn",
    "schilthorn": "interlaken",
}
DATE = "2027-01-16"


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("catalogs", type=Path, nargs="+")
    args = parser.parse_args()
    places = {p["id"]: p for p in read_places(args.catalogs)}
    homes = {h["id"]: h for h in json.loads((DATA / "homes.json").read_text())}
    cache = TOOLS / "cache" / "routing"
    cache.mkdir(exist_ok=True)
    for place_id, home_id in SAMPLES.items():
        start = homes[home_id]["station"]["id"]
        end = places[place_id]["station"]["id"]
        query = urlencode({"from": start, "to": end, "date": DATE, "time": "09:00", "limit": 2})
        url = "https://transport.opendata.ch/v1/connections?" + query
        path = cache / f"{DATE}-{start}-{end}.body"
        if not path.exists():
            time.sleep(2)
            request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
            try:
                response = urlopen(request, timeout=30)
            except HTTPError as error:
                response = error
            with response:
                path.write_bytes(response.read())
                write_json(path.with_suffix(".http.json"), {
                    "url": url, "status": response.status, "headers": dict(response.headers),
                })
        metadata = json.loads(path.with_suffix(".http.json").read_text())
        data = json.loads(path.read_bytes()) if metadata["status"] == 200 else {}
        journeys = [
            (c["from"]["departure"], c["to"]["arrival"])
            for c in data.get("connections", [])
            if c["from"]["station"]["id"] == start and c["to"]["station"]["id"] == end
        ]
        print(place_id, metadata["status"], journeys, flush=True)


if __name__ == "__main__":
    main()
