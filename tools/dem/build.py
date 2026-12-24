"""Copernicus GLO-90 -> LV95 terrain textures for Obenblau. Run: uv run --with rasterio,numpy,scipy,pillow,pyproj tools/dem/build.py"""
import json, sys, glob, numpy as np, rasterio
from pathlib import Path
from rasterio.merge import merge
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from scipy import ndimage as nd
from PIL import Image
from pyproj import Transformer
ROOT = Path(__file__).resolve().parents[2]; OUT = ROOT / "public/data"; CACHE = Path(__file__).parent / "cache"
E0, E1, N0, N1 = 2470000, 2850000, 1060000, 1310000
srcs = [rasterio.open(f) for f in sorted(glob.glob(str(CACHE / "*.tif")))]
mos, tf = merge(srcs); mos = mos[0]
def warp(a, cell, rs):
    w, h = (E1 - E0) // cell, (N1 - N0) // cell
    d = np.zeros((h, w), "f4")
    reproject(a, d, src_transform=tf, src_crs="EPSG:4326", dst_transform=from_origin(E0, N1, cell, cell), dst_crs="EPSG:2056", resampling=rs)
    return d
h50 = warp(mos.astype("f4"), 50, Resampling.bilinear)
def block(a, k, f): return f(a.reshape(a.shape[0] // k, k, a.shape[1] // k, k), axis=(1, 3))
mean, mx = block(h50, 4, np.mean), block(h50, 4, np.max)
conv = mean - nd.gaussian_filter(mean, 5)
w = np.clip(conv / 120, 0, 1); w = w * w * (3 - 2 * w)
h = mean * (1 - w) + mx * w
# Copernicus flattens water bodies exactly, so large perfectly flat areas are lakes.
flat = (nd.maximum_filter(mos, 3) - nd.minimum_filter(mos, 3)) < 0.02
lab, n = nd.label(flat); size = np.bincount(lab.ravel()); keep = size > 120; keep[0] = False
water_src = nd.binary_dilation(keep[lab], iterations=1).astype("f4")
h100 = block(h50, 2, np.mean); water = np.clip(warp(water_src, 100, Resampling.bilinear), 0, 1)
gy, gx = np.gradient(h100, 100.0); nx, ny = -gx, gy
L = np.sqrt(nx**2 + ny**2 + 1); enc = lambda v: np.clip(np.round((v * .5 + .5) * 255), 0, 255).astype("u1")
Image.fromarray(np.dstack([enc(nx / L), enc(ny / L), (water * 255).astype("u1")])).save(OUT / "terrain-normal.webp", quality=82, method=4)
# Sky-view factor: how much open sky each cell sees (16 directions, 12 km reach).
svf = np.zeros_like(h); steps = [1, 2, 3, 5, 8, 12, 18, 27, 40, 60]
for a in np.arange(16) * np.pi / 8:
    t = np.zeros_like(h)
    for s in steps:
        dy, dx = int(round(-np.cos(a) * s)), int(round(np.sin(a) * s))
        sh = nd.shift(h, (-dy, -dx), order=0, mode="nearest"); t = np.maximum(t, (sh - h) / (np.hypot(dx, dy) * 200))
    svf += 1 - np.sin(np.arctan(t))
svf /= 16; lo = np.percentile(svf, .5)
Image.fromarray((np.clip((svf - lo) / (1 - lo), 0, 1) * 255).astype("u1")).save(OUT / "terrain-sky.webp", quality=80)
v = np.clip(h, 0, 65535); hi = np.floor(v); fr = ((v - hi) * 256).astype("u1"); hi = hi.astype("u2")
Image.fromarray(np.dstack([(hi >> 8).astype("u1"), (hi & 255).astype("u1"), fr & 0xE0])).save(OUT / "terrain-height.png", optimize=True)
json.dump(dict(crs="EPSG:2056", e0=E0 + 100, n0=N1 - 100, cell=200, cols=h.shape[1], rows=h.shape[0], minH=round(float(h.min()), 1), maxH=round(float(h.max()), 1), skyMin=round(float(lo), 3),
  attribution="Copernicus DEM GLO-90, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved."), open(OUT / "terrain.json", "w"), indent=1)
T = Transformer.from_crs(4326, 2056, always_xy=True)
pts = [("Dufourspitze",45.9369,7.8668,4634,0),("Finsteraarhorn",46.5372,8.1261,4274,0),("Piz Bernina",46.3822,9.9081,4049,0),("Säntis",47.2494,9.3433,2502,0),("Rigi Kulm",47.0567,8.4853,1798,0),("Chasseral",47.1331,7.0594,1607,0),("La Dôle",46.4253,6.0997,1677,0),("Moléson",46.5489,7.0172,2002,0),("Zürichsee",47.2667,8.6333,406,1),("Léman",46.45,6.55,372,1),("Bodensee",47.6,9.4,396,1),("Lago Maggiore",46.10,8.72,193,1)]
print("place, published, map cell (max within 500 m for summits), error, water")
for nme, la, lo_, pub, lake in pts:
    e, no = T.transform(lo_, la); c, r = int((e - E0) / 200), int((N1 - no) / 200)
    got = h[r, c] if lake else h[r-2:r+3, c-2:c+3].max(); print(f"{nme:15s} {pub:5d} {got:7.0f} {got-pub:+5.0f}  {water[r*2, c*2]:.0f}")
print("lakes", int(keep.sum()), "water share", round(float(water.mean()), 4))
Image.fromarray((np.clip((nx/L*-.6+ny/L*.5+1/L*.62),0,1)*255*np.clip(.35+.65*np.repeat(np.repeat((svf-lo)/(1-lo),2,0),2,1),0,1)*(1-.5*water)).astype("u1")).resize((1520,1000)).save(sys.argv[1])
