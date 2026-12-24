"""Cache public Copernicus GLO-30 tiles from the AWS Open Data registry."""

import argparse
import json
import ssl
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import certifi


CACHE = Path(__file__).resolve().parent / "cache" / "dem"
BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())


def filename(south, west):
    ns = "N" if south >= 0 else "S"
    ew = "E" if west >= 0 else "W"
    return f"Copernicus_DSM_COG_10_{ns}{abs(south):02}_00_{ew}{abs(west):03}_00_DEM.tif"


def fetch(south, west):
    name = filename(south, west)
    path = CACHE / name
    if path.is_file():
        return path

    CACHE.mkdir(parents=True, exist_ok=True)
    url = f"{BUCKET}/{path.stem}/{name}"
    request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    time.sleep(1.1)
    for attempt in range(3):
        try:
            response = urlopen(request, context=SSL_CONTEXT, timeout=90)
        except HTTPError as error:
            response = error

        with response:
            body = response.read()
            status = response.status
            metadata = {"url": url, "status": status, "headers": dict(response.headers)}

        if status == 200 and body[:4] in (b"II*\0", b"MM\0*", b"II+\0", b"MM\0+"):
            path.with_suffix(".http.json").write_text(json.dumps(metadata, indent=2) + "\n")
            temporary = path.with_suffix(".part")
            temporary.write_bytes(body)
            temporary.replace(path)
            print(f"Cached {name} ({len(body):,} bytes)", flush=True)
            return path

        error_path = path.with_suffix(f".{time.time_ns()}.http.json")
        error_path.write_text(json.dumps(metadata, indent=2) + "\n")
        error_path.with_suffix(".body").write_bytes(body)
        if status != 429 and status < 500:
            break
        time.sleep(5 * (2 ** attempt))
    raise RuntimeError(f"Expected a public GLO-30 GeoTIFF from {url}, got HTTP {status}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tiles", nargs="+", metavar="SOUTH,WEST")
    args = parser.parse_args()
    for tile in args.tiles:
        south, west = map(int, tile.split(","))
        fetch(south, west)


if __name__ == "__main__":
    main()
