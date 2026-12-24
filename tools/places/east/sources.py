"""Download one cached copy of each public Swiss transport/map/official page."""
from __future__ import annotations

import argparse
import hashlib
import json
import time
from collections.abc import Iterable
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

CACHE = Path(__file__).resolve().parents[1] / "cache" / "east"
USER_AGENT = "Mozilla/5.0"
last_request = 0.0


def fetch(url: str, category: str, retry: bool = False) -> tuple[dict, bytes]:
    global last_request
    key = hashlib.sha256(url.encode()).hexdigest()[:20]
    directory = CACHE / category
    directory.mkdir(parents=True, exist_ok=True)
    metadata_path = directory / f"{key}.meta.json"
    data_path = directory / f"{key}.body"
    if metadata_path.exists() and data_path.exists():
        metadata = json.loads(metadata_path.read_text())
        if not retry or metadata["status"] == 200:
            return metadata, data_path.read_bytes()

    time.sleep(max(0, 0.7 - (time.monotonic() - last_request)))
    last_request = time.monotonic()
    request = Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urlopen(request, timeout=15) as response:
            data = response.read()
            metadata = {
                "url": url, "finalUrl": response.url, "status": response.status,
                "contentType": response.headers.get("Content-Type"),
            }
    except HTTPError as error:
        metadata = {"url": url, "finalUrl": error.url, "status": error.code}
        data = error.read()
    except (URLError, TimeoutError) as error:
        metadata = {"url": url, "finalUrl": None, "status": None, "error": str(error)}
        data = b""
    data_path.write_bytes(data)
    metadata_path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n")
    return metadata, data


def iter_locations(terms: Iterable[str], retry: bool):
    for term in terms:
        url = "https://transport.opendata.ch/v1/locations?" + urlencode({"query": term, "type": "station"})
        metadata, body = fetch(url, "stations", retry=retry)
        if metadata["status"] == 200:
            values = [x for x in json.loads(body)["stations"] if x["id"] and x["coordinate"]["x"]]
            show = [(x["name"], x["id"], x["coordinate"]["x"], x["coordinate"]["y"]) for x in values[:7]]
        else:
            show = metadata
        print(term, show, flush=True)


def iter_government(terms: Iterable[str], retry: bool):
    for term in terms:
        url = "https://api3.geo.admin.ch/rest/services/api/SearchServer?" + urlencode({
            "searchText": term, "type": "locations", "origins": "gazetteer", "limit": 8,
        })
        metadata, body = fetch(url, "map", retry=retry)
        if metadata["status"] == 200:
            values = [x["attrs"] for x in json.loads(body)["results"]]
            show = [(x["label"], x["lat"], x["lon"], x["detail"], x.get("featureId")) for x in values]
        else:
            show = metadata
        print(term, show, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("category", choices=["stations", "map", "operator"])
    parser.add_argument("terms", nargs="+")
    parser.add_argument("--retry", action="store_true")
    args = parser.parse_args()
    if args.category == "stations":
        iter_locations(args.terms, args.retry)
    elif args.category == "map":
        iter_government(args.terms, args.retry)
    else:
        for url in args.terms:
            print(fetch(url, "operator", retry=args.retry)[0], flush=True)
