# Archived ICON-D2 profiles

Run the downloader with Python in this folder’s virtual environment. It uses the standard library.

```sh
python3 -m venv tools/fog/historical/.venv
tools/fog/historical/.venv/bin/python tools/fog/historical/fetch.py \
  tools/fog/historical/anchors.json 2024-11-01 2025-02-28 tools/fog/historical/tune.json
tools/fog/historical/.venv/bin/python tools/fog/historical/fetch.py \
  tools/fog/historical/anchors.json 2025-11-01 2026-02-28 tools/fog/historical/holdout.json
tools/fog/historical/.venv/bin/python tools/fog/historical/fetch.py \
  public/data/fog-grid.json 2025-12-24 2025-12-25 tools/fog/historical/replay-2025-12-25.json --batch-points 14
```

Each manifest lists dates, request-order grid IDs, and cache paths relative to the manifest. The downloader verifies coordinates and the hourly axes. Replay manifests include both UTC days so the generator can select 23:00 UTC on the prior day through 22:00 UTC on the replay date, inclusive.

Audit cached responses with Node’s TypeScript support. This uses the same profile normalizer as the app and checks every location, timestamp, and variable.

```sh
node tools/fog/historical/audit.ts tools/fog/historical/tune.json tools/fog/historical/holdout.json
```

The profiles come from DWD ICON-D2 via the Open-Meteo Historical Forecast API, CC BY 4.0. The API stitches the first few hours of model runs into a continuous timeseries. Requests specify the ICON-D2 model, UTC, model terrain (`elevation=nan` for each location), and exactly the same 26 variables as live. [Open-Meteo Historical Forecast API](https://open-meteo.com/en/docs/historical-forecast-api) [Open-Meteo licence](https://open-meteo.com/en/licence)

The raw response and headers are cached by request URL. A shared budget log spaces network requests and caps estimated weighted calls at 150 per minute, 2,000 per hour, and 2,300 per day. Date ranges up to two weeks cost the same as one day, so candidates close together can share a request. [Open-Meteo pricing and weighting](https://open-meteo.com/en/pricing)

The replay observations list documents the evidence used to select dates. Swiss Activities publishes its MeteoSwiss SwissMetNet sunshine analysis under CC BY 4.0. Technorama provides a separate on-site observation at Pizol. The replay heights come from the fog model applied to archived profiles.
