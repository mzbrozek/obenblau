"""Read the native one-arc-second Copernicus DEM grid without resampling tiles."""

from functools import lru_cache

import numpy as np
import rasterio
from pyproj import Geod

from fetch_dem import CACHE, fetch, filename


GRID = 3600
WGS84 = Geod(ellps="WGS84")
RADIUS = 6_371_008.8
REFRACTION = 0.13
REACH = 120_000
EYE_HEIGHT = 2
TERRAIN_INPUT_VERSION = 1


class Terrain:
    def __init__(self, download=False):
        self.download = download
        self.used_tiles = set()

    @lru_cache(maxsize=22)
    def tile(self, south, west):
        path = CACHE / filename(south, west)
        if not path.exists() and self.download:
            path = fetch(south, west)
        with rasterio.open(path) as src:
            x0, y0 = src.xy(0, 0)
            assert src.crs.to_epsg() == 4326, path
            assert src.shape == (GRID, GRID), path
            np.testing.assert_allclose(
                [x0, y0, src.transform.a, src.transform.e, src.transform.b, src.transform.d],
                [west, south + 1, 1 / GRID, -1 / GRID, 0, 0],
                rtol=0,
                atol=1e-10,
            )
            pixels = src.read(1, masked=True).filled(np.nan)
        return pixels

    def cells(self, rows, cols):
        """Get grid elevations at latitude -rows/3600, longitude cols/3600."""
        tile_rows = rows // GRID
        tile_cols = cols // GRID
        codes = tile_rows * 1000 + tile_cols
        result = np.empty(rows.shape, dtype=np.float32)
        for code in np.unique(codes):
            row_tile, west = divmod(int(code), 1000)
            south = -row_tile - 1
            within = codes == code
            self.used_tiles.add(filename(south, west))
            result[within] = self.tile(south, west)[
                rows[within] % GRID, cols[within] % GRID
            ]
        if not np.isfinite(result).all():
            raise ValueError("DEM contains missing cells in the requested area")
        return result

    def sample(self, lat, lon):
        """Bilinear interpolation across native pixels, including tile edges."""
        row = -np.asarray(lat) * GRID
        col = np.asarray(lon) * GRID
        r0 = np.floor(row).astype(np.int32)
        c0 = np.floor(col).astype(np.int32)
        dy, dx = row - r0, col - c0
        north = self.cells(r0, c0) * (1 - dx) + self.cells(r0, c0 + 1) * dx
        south = self.cells(r0 + 1, c0) * (1 - dx) + self.cells(r0 + 1, c0 + 1) * dx
        return north * (1 - dy) + south * dy

    def observer(self, lat, lon, summit):
        """Use the highest native cell centre within 60 metres for a summit."""
        if not summit:
            return lat, lon, float(self.sample(lat, lon)), 0.0
        row, col = round(-lat * GRID), round(lon * GRID)
        rows, cols = np.meshgrid(np.arange(row - 4, row + 5), np.arange(col - 4, col + 5))
        lats, lons = -rows / GRID, cols / GRID
        _, _, distances = WGS84.inv(np.full(lats.shape, lon), np.full(lats.shape, lat), lons, lats)
        within = distances <= 60
        heights = self.cells(rows[within], cols[within])
        # Prefer the nearest cell if the maximum is tied on the grid.
        candidates = np.flatnonzero(heights == heights.max())
        i = candidates[np.argmin(distances[within][candidates])]
        point = lats[within][i], lons[within][i], heights[i], distances[within][i]
        return tuple(map(float, point))


def apparent_angle(distance, terrain_height, observer_height):
    """Effective-radius model for curvature plus terrestrial refraction."""
    effective_radius = RADIUS / (1 - REFRACTION)
    central_angle = np.asarray(distance) / effective_radius
    radius_to_target = effective_radius + terrain_height
    horizontal = radius_to_target * np.sin(central_angle)
    vertical = terrain_height - observer_height - 2 * radius_to_target * np.sin(central_angle / 2) ** 2
    return np.rad2deg(np.arctan2(vertical, horizontal))


def horizon(terrain, lat, lon, ground):
    """Maximum apparent terrain elevation along each true-north bearing."""
    radii = np.r_[2, 5, 10, np.arange(15, REACH + 1, 15, dtype=np.float64)]
    angles = np.empty(360)
    distances = np.empty(360)
    for start in range(0, 360, 30):
        bearing, distance = np.broadcast_arrays(np.arange(start, start + 30)[:, None], radii)
        shape = distance.shape
        lons, lats, _ = WGS84.fwd(np.full(shape, lon), np.full(shape, lat), bearing, distance)
        height = terrain.sample(lats, lons)
        elevations = apparent_angle(distance, height, ground + EYE_HEIGHT)
        peak = np.argmax(elevations, axis=1)
        angles[start:start + 30] = elevations[np.arange(len(peak)), peak]
        distances[start:start + 30] = radii[peak]
    quantized = np.rint(angles * 10).astype(np.int16)
    return quantized.tolist(), distances
