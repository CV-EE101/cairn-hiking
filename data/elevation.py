"""Heights from Mapterhorn terrain tiles, cached on disk."""
import io
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from PIL import Image

URL = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp"
SIZE = 512
KEEP = 1500  # tiles held in memory, about 1 MB each; the rest are read from disk again when needed


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n
    return x, y


class Terrain:
    def __init__(self, cache: Path, zoom=12):
        self.cache, self.z, self.tiles = cache, zoom, {}
        cache.mkdir(parents=True, exist_ok=True)
        self.http = requests.Session()
        self.http.headers["User-Agent"] = "cairn-region-builder"

    def _load(self, key):
        x, y = key
        path = self.cache / f"{self.z}-{x}-{y}.webp"
        if not path.exists():
            for attempt in range(4):
                try:
                    r = self.http.get(URL.format(z=self.z, x=x, y=y), timeout=30)
                    if r.status_code == 404:
                        return key, None
                    r.raise_for_status()
                    path.write_bytes(r.content)
                    break
                except requests.RequestException:
                    if attempt == 3:
                        raise
        rgb = np.asarray(Image.open(io.BytesIO(path.read_bytes())).convert("RGB"), dtype=np.float32)
        return key, rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    def preload(self, keys):
        todo = [k for k in keys if k not in self.tiles]
        with ThreadPoolExecutor(6) as pool:
            for key, grid in pool.map(self._load, todo):
                self.tiles[key] = grid
                if len(self.tiles) > KEEP:
                    del self.tiles[next(iter(self.tiles))]

    def sample(self, lon, lat):
        """Bilinear heights for arrays of coordinates. Missing tiles give 0."""
        fx, fy = tile_xy(np.asarray(lon), np.asarray(lat), self.z)
        px, py = fx * SIZE - 0.5, fy * SIZE - 0.5
        x0, y0 = np.floor(px).astype(int), np.floor(py).astype(int)
        wx, wy = px - x0, py - y0
        out = np.zeros(len(px))
        for dx, dy, w in ((0, 0, (1 - wx) * (1 - wy)), (1, 0, wx * (1 - wy)),
                          (0, 1, (1 - wx) * wy), (1, 1, wx * wy)):
            out += w * self._pixels(x0 + dx, y0 + dy)
        return out

    def _pixels(self, x, y):
        out = np.zeros(len(x))
        tx, ty = x // SIZE, y // SIZE
        code = tx.astype(np.int64) << 32 | ty
        for c in np.unique(code):
            key = (int(c >> 32), int(c & 0xFFFFFFFF))
            if key not in self.tiles:
                self.preload([key])
            grid = self.tiles[key]
            if grid is not None:
                m = code == c
                out[m] = grid[y[m] % SIZE, x[m] % SIZE]
        return out
