"""Small serial, persistent cache for public source evidence."""
import hashlib
import json
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

CACHE = Path(__file__).resolve().parents[1] / "cache" / "west"
USER_AGENT = "Mozilla/5.0"
_last_request = {}


def fetch(url, *, retry=False):
    key = hashlib.sha256(url.encode()).hexdigest()[:24]
    body_path = CACHE / f"{key}.body"
    meta_path = CACHE / f"{key}.json"
    if meta_path.is_file() and not retry:
        return json.loads(meta_path.read_text()), body_path.read_bytes()
    if meta_path.is_file():
        attempt = 1
        while (CACHE / f"{key}-attempt{attempt}.json").exists():
            attempt += 1
        meta_path.rename(CACHE / f"{key}-attempt{attempt}.json")
        body_path.rename(CACHE / f"{key}-attempt{attempt}.body")
    domain = urlparse(url).netloc
    time.sleep(max(0, _last_request.get(domain, 0) + 1.15 - time.monotonic()))
    _last_request[domain] = time.monotonic()
    meta = {"url": url, "cacheKey": key}
    try:
        with urlopen(Request(url, headers={"User-Agent": USER_AGENT}), timeout=18) as response:
            meta |= {"status": response.status, "finalUrl": response.url,
                     "contentType": response.headers.get("Content-Type")}
            body = response.read()
    except HTTPError as error:
        meta |= {"status": error.code, "finalUrl": error.url,
                 "contentType": error.headers.get("Content-Type")}
        body = error.read()
    except (URLError, TimeoutError) as error:
        meta["error"] = str(error)
        body = b""
    body_path.write_bytes(body)
    meta_path.write_text(json.dumps(meta, indent=2) + "\n")
    return meta, body


def stations(query):
    url = "https://transport.opendata.ch/v1/locations?" + urlencode(
        {"query": query, "type": "station"}
    )
    meta, body = fetch(url)
    return meta, json.loads(body)["stations"] if meta.get("status") == 200 else []


def mapnames(query):
    url = "https://api3.geo.admin.ch/rest/services/api/SearchServer?" + urlencode(
        {"searchText": query, "type": "locations", "origins": "gazetteer", "sr": "2056", "limit": 12}
    )
    meta, body = fetch(url)
    return meta, json.loads(body)["results"] if meta.get("status") == 200 else []
