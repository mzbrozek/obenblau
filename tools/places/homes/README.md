# Home towns

The catalog covers all 26 Swiss cantons. Each town uses a rail station as its origin. Home coordinates are the original WGS84 station coordinates. Elevation is the terrain height there rounded to a metre and can differ from platform height, especially at stations with elevated or underground tracks.

```sh
python3 -m venv --without-pip tools/places/homes/.venv
tools/places/homes/.venv/bin/python tools/places/homes/build.py
tools/places/homes/.venv/bin/python tools/places/homes/build.py --verify
```

The build records response bodies and HTTP metadata in `tools/places/cache/homes/` and makes one request at a time, at least 1.25 seconds apart. Offline verification compares the delivered JSON with the cached data.

Station IDs, names and positions come from the Swiss national timetable provided by [opentransportdata.swiss](https://opentransportdata.swiss/en/terms-of-use/) via [Opendata.ch Transport](https://transport.opendata.ch/docs.html#locations). Terrain heights come from the [geo.admin.ch point height service](https://docs.geo.admin.ch/access-data/get-point-height.html). [©swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices).
