"""City light texture from GeoNames populations (CC BY 4.0). Each town is a cluster of soft points whose spread and brightness follow population."""
import zipfile, io, numpy as np
from pathlib import Path
from PIL import Image
from pyproj import Transformer
from scipy import ndimage as nd
R = Path(__file__).resolve().parents[2]; W, H = 1900, 1250
T = Transformer.from_crs(4326, 2056, always_xy=True); rng = np.random.default_rng(4); a = np.zeros((H, W), "f4")
z = zipfile.ZipFile(Path(__file__).parent / "cache/cities500.zip"); n = 0
for l in io.TextIOWrapper(z.open("cities500.txt"), "utf8"):
    f = l.split("\t"); la, lo, pop = float(f[4]), float(f[5]), int(f[14] or 0)
    if not (45.3 < la < 48.4 and 5 < lo < 11.6) or pop < 300 or f[7] == "PPLX": continue
    e, no = T.transform(lo, la); x, y = (e - 2470000) / 200, (1310000 - no) / 200; n += 1
    k = int(np.clip(pop / 260, 3, 1500)); r = 1.1 + (pop / 1000) ** .5 * .62
    px, py = x + rng.normal(0, r, k), y + rng.normal(0, r, k); ok = (px >= 0) & (px < W - 1) & (py >= 0) & (py < H - 1)
    np.add.at(a, (py[ok].astype(int), px[ok].astype(int)), 1)
a = nd.gaussian_filter(a, .7) + .5 * nd.gaussian_filter(a, 2.2); a = 1 - np.exp(-a * .85)
Image.fromarray((np.clip(a, 0, 1) * 255).astype("u1")).convert("RGB").save(R / "public/data/terrain-lights.webp", quality=82); print("towns", n)
