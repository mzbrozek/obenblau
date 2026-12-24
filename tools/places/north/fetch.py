"""Cache public source responses for the northern viewpoints."""

import hashlib
import json
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urljoin
from urllib.request import HTTPRedirectHandler, Request, build_opener

CACHE = Path(__file__).resolve().parents[1] / "cache" / "north"
last_request = 0.0


class CacheRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, url):
        return None


def fetch(url):
    global last_request
    while True:
        key = hashlib.sha256(url.encode()).hexdigest()[:20]
        meta_path, body_path = CACHE / f"{key}.json", CACHE / f"{key}.body"
        if not (meta_path.exists() and body_path.exists()):
            time.sleep(max(0.0, 1.3 - (time.monotonic() - last_request)))
            last_request = time.monotonic()
            request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
            try:
                response = build_opener(CacheRedirects).open(request, timeout=15)
            except HTTPError as error:
                response = error
            with response:
                body_path.write_bytes(response.read())
                meta = {"url": url, "status": response.code, "headers": dict(response.headers.items())}
                meta_path.write_text(json.dumps(meta, indent=2) + "\n")
        meta = json.loads(meta_path.read_bytes())
        status = meta["status"]
        if 300 <= status < 400:
            target = next(value for key, value in meta["headers"].items() if key.lower() == "location")
            url = urljoin(url, target)
        else:
            return meta, body_path


def query_url(endpoint, params):
    return f"{endpoint}?{urlencode(params)}"


def locations(name):
    return query_url("https://transport.opendata.ch/v1/locations", {"query": name, "type": "station"})


def topo(name):
    return query_url("https://api3.geo.admin.ch/rest/services/api/SearchServer", {
        "searchText": name, "type": "locations", "origins": "gazetteer", "sr": 2056, "limit": 12,
    })
