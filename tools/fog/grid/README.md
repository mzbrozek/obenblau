# Fog-grid inputs and checks

The 70 points sample Swiss towns and valley settlements, with denser coverage on the Plateau. The five MeteoSwiss anchors also serve as the forecast sites for the station transects. GeoNames supplies the other 65 coordinate pairs. The elevations at those pairs are bilinearly sampled from the project's Copernicus DEM-derived terrain in LV95 and rounded to whole metres.

Run from the repository root with Node 26, FFmpeg and Python.

```sh
python3 -m venv tools/fog/grid/.venv
tools/fog/grid/.venv/bin/python tools/fog/grid/build.py
```

The builder reuses the existing GeoNames archive in `tools/dem/cache/cities500.zip`, MeteoSwiss station metadata in `tools/fog/cache/truth/ogd-smn_meta_stations.csv`, and the terrain files in `public/data`. It uses no network requests. Output is `public/data/fog-grid.json`.

- Place coordinates by [GeoNames](https://www.geonames.org/), CC BY 4.0.
- Station positions and elevations by [MeteoSwiss SwissMetNet](https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-smn), CC BY.
- Terrain attribution is recorded in `public/data/terrain.json`.

All 70 IDs and coordinate pairs are unique and inside the rendered LV95 extent. Nearest-neighbour distances range from 10.3 to 48.0 km with a median of 16.0 km. Elevations span 203 to 1,835 m. Terrain elevations differ from the GeoNames reference DEM at the 65 town points by a median of 2 m and a maximum of 15 m. The five remaining elevations match the published station metadata. The grid provides regional sampling, with coarser coverage in Alpine valleys.
