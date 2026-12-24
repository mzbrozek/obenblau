"""Terrain, colour and fog arrays for the poster. uv run --with rasterio,numpy,scipy,pyproj python tools/blender/prep.py OUT.npz"""
import sys, glob, json, numpy as np, rasterio, datetime as dt
from pathlib import Path
from rasterio.merge import merge
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from scipy import ndimage as nd
from pyproj import Transformer
R = Path(__file__).resolve().parents[2]; E0, E1, N0, N1, C = 2615000, 2745000, 1125000, 1240000, 65
W, H = (E1 - E0) // C, (N1 - N0) // C; DAY, HOUR = "2025-12-30", 7.75  # UTC
src = [rasterio.open(f) for f in glob.glob(str(R / "tools/places/cache/dem/*.tif")) if any(k in f for k in ("N46_00_E007", "N46_00_E008", "N46_00_E009", "N47_00_E007", "N47_00_E008", "N47_00_E009"))]
m, tf = merge(src, res=1 / 2400); z = np.zeros((H, W), "f4")
reproject(m[0].astype("f4"), z, src_transform=tf, src_crs="EPSG:4326", dst_transform=from_origin(E0, N1, C, C), dst_crs="EPSG:2056", resampling=Resampling.bilinear)
T = Transformer.from_crs(4326, 2056, always_xy=True); D = R / "public/data"
grid = {g["id"]: g for g in json.load(open(D / "fog-grid.json"))}; f = json.load(open(D / f"replays/{DAY}.json"))
t = [dt.datetime.fromisoformat(h.replace("Z", "+00:00")) for h in f["hours"]]; h = min(range(len(t)), key=lambda i: abs(t[i].hour + t[i].minute / 60 - HOUR) + (t[i].date().isoformat() != DAY) * 99)
gy, gx = np.mgrid[0:H:16, 0:W:16]; ge, gn = E0 + gx * C, N1 - gy * C; num = np.zeros(gx.shape); den = num.copy(); pr = num.copy(); wt = num.copy()
for p in f["points"]:
    g = grid[p["id"]]; e, n = T.transform(g["lon"], g["lat"]); w = 1 / (((e - ge) / 1000) ** 2 + ((n - gn) / 1000) ** 2 + 9) ** 1.4; wt += w; pr += w * p["p"][h]
    if p["top"][h] is not None: k = w * (p["p"][h] + .02); num += k * p["top"][h]; den += k
top = nd.zoom(num / np.maximum(den, 1e-9), (H / gx.shape[0], W / gx.shape[1]), order=1)[:H, :W]; prob = nd.zoom(pr / wt, (H / gx.shape[0], W / gx.shape[1]), order=1)[:H, :W]
print("hour", f["hours"][h], "fog top", np.percentile(top, [5, 50, 95]).round(), "p", np.percentile(prob, [5, 50, 95]).round(2))
peaks = [("Rigi Kulm",47.0567,8.4853,1797),("Pilatus",46.9792,8.2411,2128),("Stanserhorn",46.9297,8.3403,1898),("Titlis",46.7719,8.4378,3238),("Uri Rotstock",46.8672,8.5367,2929),("Grosser Mythen",47.0300,8.6878,1898),("Fronalpstock",46.9694,8.6386,1921),("Bristen",46.7361,8.6811,3073),("Gross Windgällen",46.8069,8.7322,3187),("Oberalpstock",46.7464,8.7697,3328),("Clariden",46.8419,8.8717,3267),("Tödi",46.8111,8.9147,3614),("Glärnisch",46.9989,8.9983,2914),("Dammastock",46.6433,8.4211,3630),("Sustenhorn",46.6989,8.4564,3503),("Finsteraarhorn",46.5372,8.1261,4274),("Schreckhorn",46.5900,8.1181,4078),("Wetterhorn",46.6383,8.1150,3692),("Eiger",46.5775,8.0053,3967),("Mönch",46.5583,7.9972,4110),("Jungfrau",46.5367,7.9625,4158),("Brienzer Rothorn",46.7872,8.0469,2350)]
out = []
for n_, la, lo, pub in peaks:
    e, n = T.transform(lo, la); c, r = int((e - E0) / C), int((N1 - n) / C); q = 9; w = z[max(0, r-q):r+q+1, max(0, c-q):c+q+1]; i = np.unravel_index(w.argmax(), w.shape); rr, cc = max(0, r-q) + i[0], max(0, c-q) + i[1]
    ok = abs(w.max() - pub) < 90; out.append((n_, int(cc), int(rr), pub, bool(ok))); print(f"{n_:18s} {pub} dem {w.max():.0f} {'ok' if ok else 'CHECK'}")
rng = np.random.default_rng(3); noise = sum(nd.zoom(rng.random((H // s + 3, W // s + 3)), s, order=3)[:H, :W] * a for s, a in ((8, .15), (22, .3), (60, .55)))
gyv, gxv = np.gradient(z, C); slope = 1 - 1 / np.sqrt(gxv ** 2 + gyv ** 2 + 1); sm = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
wood = sm(.03, .12, slope + (noise - .5) * .16) * (1 - sm(1650, 1950, z + (noise - .5) * 300)); snow = sm(1000, 1500, z + (noise - .5) * 500 - wood * 250) * (1 - .72 * sm(.36, .62, slope))
mix = lambda a, b, t: a * (1 - t[..., None]) + np.array(b) * t[..., None]; col = np.ones((H, W, 3)) * (.13, .12, .08); col = mix(col, (.022, .036, .03), wood * .92); col = mix(col, (.12, .115, .115), sm(.33, .55, slope) * sm(1200, 2000, z)); col = mix(col, (.86, .89, .94), snow * (1 - wood * .5))
np.savez(sys.argv[1], z=z.astype("f4"), top=top.astype("f4"), prob=prob.astype("f4"), col=col.astype("f4"), C=C); json.dump(dict(E0=E0, N1=N1, C=C, W=W, H=H, peaks=out), open(sys.argv[1] + ".json", "w"))
