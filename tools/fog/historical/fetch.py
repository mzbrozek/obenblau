#!/usr/bin/env python3
"""Fetch and cache account-free Open-Meteo ICON-D2 historical profiles."""

import argparse
from datetime import date, timedelta
import fcntl
import hashlib
import json
import math
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "cache"
ENDPOINT = "https://historical-forecast-api.open-meteo.com/v1/forecast"
MODEL = "icon_d2"
LEVELS = (975, 950, 925, 900, 850, 800, 700)
HOURLY = [
    "temperature_2m", "relative_humidity_2m", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high",
] + [
    f"{field}_{level}hPa"
    for level in LEVELS
    for field in ("temperature", "relative_humidity", "geopotential_height")
]
# Public limits are 600 per minute, 5000 per hour, and 10000 per day.
QUOTAS = [(60, 150), (3600, 2000), (86400, 2300)]


def atomic_bytes(path, value):
    temp = path.with_suffix(path.suffix + ".part")
    temp.write_bytes(value)
    temp.replace(path)


def weight(count, days):
    return math.ceil(count * max(1, len(HOURLY) / 10) * max(1, days / 14))


def wait_for_budget(ledger, cost):
    ledger.seek(0)
    recent = json.loads(ledger.read() or "[]")
    while True:
        now = time.time()
        recent = [(when, amount) for when, amount in recent if now - when < 86400]
        delay = max(0, 2 - (now - recent[-1][0])) if recent else 0
        for seconds, limit in QUOTAS:
            active = [(when, amount) for when, amount in recent if now - when < seconds]
            excess = cost + sum(amount for _, amount in active) - limit
            for when, amount in active:
                if excess <= 0:
                    break
                excess -= amount
                delay = max(delay, seconds - (now - when))
        if delay <= 0:
            break
        print(f"Waiting {math.ceil(delay)} s for the account-free call budget", flush=True)
        time.sleep(min(delay + 0.05, 60))
    recent.append((now, cost))
    ledger.seek(0)
    ledger.truncate()
    json.dump(recent, ledger)
    ledger.flush()


def download(points, start, end):
    ids = [point["id"] for point in points]
    query = urlencode({
        "latitude": ",".join(str(point["lat"]) for point in points),
        "longitude": ",".join(str(point["lon"]) for point in points),
        "elevation": ",".join("nan" for _ in points),
        "models": MODEL,
        "timezone": "UTC",
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "hourly": ",".join(HOURLY),
    })
    url = f"{ENDPOINT}?{query}"
    key = hashlib.sha256(url.encode()).hexdigest()[:20]
    body = CACHE / f"{key}.json"
    headers = CACHE / f"{key}.response.json"
    days = (end - start).days + 1
    cost = weight(len(points), days)
    if cost > 60:
        raise ValueError(f"Batch costs {cost} calls, above the 60-call request budget")

    with (CACHE / "quota.json").open("a+") as ledger:
        fcntl.flock(ledger, fcntl.LOCK_EX)
        if body.exists() and headers.exists():
            response = json.loads(headers.read_bytes())
        else:
            wait_for_budget(ledger, cost)
            request = Request(url, headers={"User-Agent": "research-client/1.0"})
            try:
                connection = urlopen(request, timeout=90)
            except HTTPError as error:
                connection = error
            with connection:
                response = {
                    "url": url, "status": connection.status, "headers": dict(connection.headers),
                    "estimatedWeightedCalls": cost,
                }
                atomic_bytes(body, connection.read())
                atomic_bytes(headers, json.dumps(response, indent=2).encode() + b"\n")
    if response["status"] != 200:
        raise RuntimeError(f"Historical response {response['status']} at {body}: {body.read_bytes()[:200]!r}")
    results = json.loads(body.read_bytes())
    if isinstance(results, dict):
        results = [results]
    if len(results) != len(points):
        raise RuntimeError(f"Expected {len(points)} locations in {body}, received {len(results)}")
    expected = [
        f"{(start + timedelta(days=day)).isoformat()}T{hour:02d}:00"
        for day in range(days)
        for hour in range(24)
    ]
    for point, result in zip(points, results):
        if not (abs(point["lat"] - result["latitude"]) < .15 and abs(point["lon"] - result["longitude"]) < .15):
            raise RuntimeError(f"Unexpected model location for {point['id']} in {body}")
        hourly = result["hourly"]
        if hourly["time"] != expected or any(len(hourly[name]) != len(expected) for name in HOURLY):
            raise RuntimeError(f"Unexpected hourly range for {point['id']} in {body}")
    print(f"{start} to {end}: {len(points)} locations, {len(expected)} hours, {body.name}", flush=True)
    return {"start": str(start), "end": str(end), "ids": ids, "file": f"cache/{body.name}"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("grid", type=Path, help="JSON array of GridPoint records")
    parser.add_argument("start", type=date.fromisoformat, help="First day in UTC, inclusive")
    parser.add_argument("end", type=date.fromisoformat, help="Last day in UTC, inclusive")
    parser.add_argument("manifest", type=Path, help="Output JSON manifest under tools/fog/historical")
    parser.add_argument("--ids", help="Only these comma-separated grid IDs")
    parser.add_argument("--batch-points", type=int, default=10)
    parser.add_argument("--batch-days", type=int, default=30)
    args = parser.parse_args()
    if args.manifest.resolve().parent != ROOT:
        parser.error("manifest must be directly under tools/fog/historical")
    if args.end < args.start or min(args.batch_points, args.batch_days) < 1:
        parser.error("invalid date range or nonpositive batch size")
    points = json.loads(args.grid.read_bytes())
    ids = {point["id"] for point in points}
    if len(ids) != len(points):
        parser.error("duplicate grid ID")
    if args.ids:
        selected = set(args.ids.split(","))
        if selected - ids:
            parser.error(f"unknown grid IDs: {', '.join(sorted(selected - ids))}")
        points = [point for point in points if point["id"] in selected]
    if not points:
        parser.error("empty grid")

    CACHE.mkdir(exist_ok=True)
    batches = []
    first = args.start
    while first <= args.end:
        last = min(args.end, first + timedelta(days=args.batch_days - 1))
        for offset in range(0, len(points), args.batch_points):
            batches.append(download(points[offset:offset + args.batch_points], first, last))
        first = last + timedelta(days=1)
    result = {"source": ENDPOINT, "model": MODEL, "hourly": HOURLY, "batches": batches}
    atomic_bytes(args.manifest, json.dumps(result, indent=2).encode() + b"\n")


if __name__ == "__main__":
    main()
