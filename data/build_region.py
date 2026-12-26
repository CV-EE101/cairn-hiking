"""Build the trail files for one region from OpenStreetMap extracts.

    python build_region.py tyrol

Writes data/out/<region>/: meta.json, index.json.gz, peaks.json.gz,
detail/*.json.gz, net/*.json.gz, and GeoJSON lines that tiles.mjs turns
into trails.pmtiles.
"""
import gzip
import json
import math
import os
import pickle
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict, deque
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import osmium
import requests
import shapely
from shapely.geometry import LineString, Point, shape

from elevation import Terrain, tile_xy

HERE = Path(__file__).parent
CACHE, OUT = HERE / "cache", HERE / "out"
SAC = {"strolling": 1, "hiking": 1, "mountain_hiking": 2, "demanding_mountain_hiking": 3,
       "alpine_hiking": 4, "demanding_alpine_hiking": 5, "difficult_alpine_hiking": 6}
# Walkable way types and how attractive they are to the offline router (0 trail, 1 track, 2 quiet road, 3 road)
KIND = {"path": 0, "footway": 0, "steps": 0, "bridleway": 0, "via_ferrata": 0, "track": 1, "pedestrian": 2,
        "cycleway": 2, "living_street": 2, "residential": 2, "service": 2, "unclassified": 2,
        "tertiary": 3, "tertiary_link": 3, "secondary": 3, "secondary_link": 3, "primary": 3}
SKIP_ROLES = {"alternative", "alternate", "excursion", "approach", "connection", "detour", "link"}
NET_ZOOM, DETAIL_ZOOM = 11, 9
WORKERS = min(6, os.cpu_count() or 1)
PATH_ID = 10 ** 12  # added to a way id when a named path stands in for a route; app/src/lib/regions.ts knows this number
TRAIL_WAYS = {"path", "footway", "steps", "bridleway", "track", "via_ferrata"}
ROAD_NAME = re.compile(r"\b(road|rd|street|st|drive|dr|lane|ln|avenue|ave|way|driveway|highway|hwy|fs|fsr|fr|nfsr|cr|county|sidewalk)\b", re.I)
STEP = 25  # metres between height samples


class Refs:
    """The points of one way as (node id, lon, lat), packed so that a whole state fits in memory."""
    __slots__ = ("a",)

    def __init__(self, a):
        self.a = a if isinstance(a, np.ndarray) else np.array(a, dtype=np.float64)  # ids stay exact up to 2^53

    def __len__(self):
        return len(self.a)

    def __iter__(self):
        return ((int(i), x, y) for i, x, y in self.a.tolist())

    def __getitem__(self, k):
        if isinstance(k, slice):
            return Refs(self.a[k])
        i, x, y = self.a[k].tolist()
        return int(i), x, y


def poi_kind(t):
    tourism, amenity, natural = t.get("tourism"), t.get("amenity"), t.get("natural")
    if tourism in ("alpine_hut", "wilderness_hut"):
        return "hut"
    if amenity == "shelter" and t.get("shelter_type") not in ("public_transport", "picnic_shelter"):
        return "shelter"
    if amenity in ("drinking_water", "water_point") or natural == "spring":
        return "water"
    if amenity == "parking" and t.get("access") not in ("private", "no", "customers"):
        return "parking"
    if t.get("highway") == "bus_stop" or t.get("railway") in ("station", "halt"):
        return "stop"
    return None


def height(tags):
    try:
        return round(float(tags.get("ele", "").replace(",", ".").replace("m", "").strip()))
    except ValueError:
        return None


def read_extract(path, bounds):
    """Pull hiking routes, walkable ways, points of interest and peaks out of one extract."""
    w, s, e, n = bounds
    routes, ways, pois, peaks = {}, {}, {}, {}
    keys = osmium.filter.KeyFilter("highway", "route", "tourism", "amenity", "natural", "railway")
    for o in osmium.FileProcessor(str(path)).with_locations().with_filter(keys):
        t = o.tags
        if o.is_node():
            x, y = o.location.lon, o.location.lat
            if t.get("natural") == "peak":
                if "name" in t and (h := height(t)):
                    peaks[o.id] = (t["name"], h, x, y)
                continue
            if w < x < e and s < y < n and (k := poi_kind(t)):
                pois[f"n{o.id}"] = (k, t.get("name", ""), height(t), x, y, t.get("website") or t.get("contact:website") or "")
        elif o.is_way():
            hw = t.get("highway")
            k = None if hw else poi_kind(t)
            if hw not in KIND and not k:
                continue
            try:
                refs = [(nd.ref, nd.lon, nd.lat) for nd in o.nodes if nd.location.valid()]
            except osmium.InvalidLocationError:
                continue
            if len(refs) < 2 or not any(w < r[1] < e and s < r[2] < n for r in (refs[0], refs[-1])):
                continue
            if k:
                pois[f"w{o.id}"] = (k, t.get("name", ""), height(t), sum(r[1] for r in refs) / len(refs),
                                    sum(r[2] for r in refs) / len(refs), t.get("website") or "")
                continue
            foot = t.get("foot")
            closed = foot in ("no", "private") or (t.get("access") in ("no", "private") and foot not in ("yes", "designated", "permissive"))
            ferrata = hw == "via_ferrata" or "via_ferrata_scale" in t
            ways[o.id] = (hw, Refs(refs), SAC.get(t.get("sac_scale"), 6 if ferrata else 0), t.get("name", ""), closed,
                          t.get("trail_visibility", ""), str(o.timestamp)[:10], ferrata)
        elif o.is_relation() and t.get("type") == "route" and t.get("route") in ("hiking", "foot"):
            members = [m.ref for m in o.members if m.type == "w" and m.role not in SKIP_ROLES]
            if members:
                keep = {k: t[k] for k in ("name", "ref", "network", "from", "to", "website", "operator", "description", "osmc:symbol") if k in t}
                routes[o.id] = (keep, members, str(o.timestamp)[:10])
    return routes, ways, pois, peaks


def distant_peaks(outline, path):
    """Named peaks up to about 200 km around the region, so the peak viewer knows far-off summits."""
    if not path.exists() or time.time() - path.stat().st_mtime > 30 * 86400:
        w, s, e, n = outline.bounds
        q = f'[out:json][timeout:170];node({s - 1.6:.2f},{w - 2.3:.2f},{n + 1.6:.2f},{e + 2.3:.2f})[natural=peak][name][ele];out;'
        r = requests.post("https://overpass-api.de/api/interpreter", data={"data": q}, timeout=180,
                          headers={"User-Agent": "cairn-region-builder"})
        r.raise_for_status()
        path.write_bytes(r.content)
    out = {}
    for o in json.loads(path.read_bytes())["elements"]:
        if h := height(o["tags"]):
            if 0 < h < 9000:
                out[o["id"]] = (o["tags"]["name"], h, o["lon"], o["lat"])
    return out


def dist(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111195


def stitch(members, ways):
    """Join a route's ways into as few continuous lines as possible, in order."""
    parts, cur, cur_ways = [], [], []
    seen = set()
    lines = []
    for m in members:
        if m in ways and m not in seen:
            seen.add(m)
            lines.append((m, [(r[1], r[2]) for r in ways[m][1]]))
    for m, pts in lines:
        if not cur:
            cur, cur_ways = list(pts), [(m, len(pts))]
            continue
        if pts[0] == cur[-1]:
            cur += pts[1:]
        elif pts[-1] == cur[-1]:
            cur += pts[::-1][1:]
        elif len(cur_ways) == 1 and cur[0] in (pts[0], pts[-1]):
            cur.reverse()
            cur += (pts if pts[0] == cur[-1] else pts[::-1])[1:]
        else:
            parts.append(cur)
            cur, cur_ways = list(pts), []
        cur_ways.append((m, len(pts)))
    if cur:
        parts.append(cur)
    # Members are often listed out of order, so keep joining parts that share an end.
    ends = True
    while ends and len(parts) > 1:
        ends = False
        for i in range(len(parts)):
            for j in range(i + 1, len(parts)):
                a, b = parts[i], parts[j]
                joined = (a + b[1:] if a[-1] == b[0] else a + b[::-1][1:] if a[-1] == b[-1]
                          else b + a[1:] if b[-1] == a[0] else b[::-1] + a[1:] if b[0] == a[0] else None)
                if joined:
                    parts[i] = joined
                    del parts[j]
                    ends = True
                    break
            if ends:
                break
    return parts, seen


def named_trails(ways, near, covered):
    """Join touching paths of the same name into trails, for countries where few hikes are mapped as routes."""
    groups = defaultdict(list)
    for i in near:
        hw, _, _, name, closed, *_ = ways[i]
        if hw in TRAIL_WAYS and name and not closed and not (hw == "track" and ROAD_NAME.search(name)):
            groups[name.casefold()].append(i)
    out = {}
    for ids in groups.values():
        at, parent = {}, {i: i for i in ids}

        def root(i):
            while parent[i] != i:
                parent[i] = i = parent[parent[i]]
            return i
        for i in sorted(ids):
            for ref in ways[i][1]:
                parent[root(i)] = root(at.setdefault(ref[0], i))
        joined = defaultdict(list)
        for i in sorted(ids):
            joined[root(i)].append(i)
        for members in joined.values():
            metres = {m: sum(dist(a[1:], b[1:]) for a, b in zip(ways[m][1], ways[m][1][1:])) for m in members}
            total = sum(metres.values())
            # Leave out short connectors and trails that a marked route already lists.
            if total >= 800 and sum(v for m, v in metres.items() if m in covered) < total / 2:
                out[PATH_ID + members[0]] = ({"name": ways[members[0]][3]}, members, "")
    return out


def resample(pts, step=STEP):
    a = np.array(pts)
    k = np.cos(np.radians(a[:, 1].mean()))
    d = np.concatenate([[0], np.cumsum(np.hypot(np.diff(a[:, 0]) * k, np.diff(a[:, 1])) * 111195)])
    total = d[-1]
    s = np.linspace(0, total, max(2, int(round(total / step)) + 1))
    return s, np.interp(s, d, a[:, 0]), np.interp(s, d, a[:, 1]), total


def climb(h, threshold=5):
    """Climb and descent after smoothing. app/src/lib/geo.ts uses the same method."""
    if len(h) < 2:
        return 0, 0
    pad = np.pad(h, 2, mode="edge")
    h = np.convolve(pad, np.ones(5) / 5, "valid").tolist()  # plain numbers loop far faster
    up = down = 0.0
    ref = h[0]
    for v in h[1:]:
        if v - ref >= threshold:
            up += v - ref
            ref = v
        elif ref - v >= threshold:
            down += ref - v
            ref = v
    last = h[-1] - ref
    return up + max(last, 0), down + max(-last, 0)


def minutes(length, up, down):
    td, th = length / 4000, up / 300 + down / 500
    return round((max(td, th) + min(td, th) / 2) * 60)


def encode(values, factor):
    """Google polyline number encoding for any list of equal-length tuples."""
    out, prev = [], None
    for tup in values:
        ints = [round(v * f) for v, f in zip(tup, factor)]
        for i, v in enumerate(ints):
            d = v - (prev[i] if prev else 0)
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1F)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        prev = ints
    return "".join(out)


def cell(lon, lat, z):
    x, y = tile_xy(lon, lat, z)
    return f"{z}-{int(x)}-{int(y)}"


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    path.write_bytes(gzip.compress(raw, 9, mtime=0))


def edge_rows(jobs):
    """One line of the path network file for each edge, with the map cell it belongs in."""
    rows = []
    for seg, g, kind, length, h in jobs:
        u, d = climb(h, 3)
        c = LineString([(r[1], r[2]) for r in seg]).simplify(0.00003).coords
        rows.append((cell(seg[0][1], seg[0][2], NET_ZOOM),
                     [seg[0][0], seg[-1][0], round(length), round(u), round(d), g, kind, encode(c, (1e5, 1e5))]))
    return rows


def extract_url(name):
    """Extracts come from openstreetmap.fr, or from Geofabrik when the name starts with "geofabrik:"."""
    if name.startswith("geofabrik:"):
        return f"https://download.geofabrik.de/{name.removeprefix('geofabrik:')}-latest.osm.pbf"
    return f"https://download.openstreetmap.fr/extracts/{name}-latest.osm.pbf"


def main(region_id):
    t0 = time.time()
    log = lambda *a: print(f"{time.time() - t0:6.0f}s", *a, flush=True)
    region = next(r for r in json.loads((HERE / "regions.json").read_text("utf8")) if r["id"] == region_id)
    outline = shape(json.loads((HERE / region["outline"]).read_text("utf8"))["geometry"])
    area = outline.buffer(0.03)
    shapely.prepare(area)
    out = OUT / region_id
    out.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(exist_ok=True)

    files = []
    for e in region["extracts"]:
        f = CACHE / f"{e.split('/')[-1]}.osm.pbf"
        if not f.exists():
            log("downloading", e)
            part = f.with_suffix(".part")
            subprocess.run(["curl", "-fsSL", "--retry", "6", "--retry-all-errors", "--retry-delay", "20", "-o", str(part),
                            extract_url(e)], check=True)
            part.rename(f)
        files.append(f)

    routes, ways, pois, peaks = {}, {}, {}, {}
    parsed = CACHE / f"{region_id}.pickle"
    if parsed.exists() and parsed.stat().st_mtime > max(f.stat().st_mtime for f in files):
        routes, ways, pois, peaks = pickle.loads(parsed.read_bytes())
    else:
        with ProcessPoolExecutor(len(files)) as pool:
            for r, w, p, k in pool.map(read_extract, files, [area.bounds] * len(files)):
                routes |= r
                ways |= w
                pois |= p
                peaks |= k
        with open(parsed, "wb") as f:
            pickle.dump((routes, ways, pois, peaks), f)
    peaks |= distant_peaks(outline, CACHE / f"{region_id}-peaks.json")
    log(f"read {len(routes)} routes, {len(ways)} ways, {len(pois)} pois, {len(peaks)} peaks")

    ends = np.array([(w[1][0][1], w[1][0][2], w[1][-1][1], w[1][-1][2]) for w in ways.values()])
    inside = shapely.contains_xy(area, ends[:, 0], ends[:, 1]) | shapely.contains_xy(area, ends[:, 2], ends[:, 3])
    near = {i for i, ok in zip(ways, inside) if ok}
    pois = {i: p for i, p in pois.items() if shapely.contains_xy(area, p[3], p[4])}

    # Heights
    terrain = Terrain(CACHE / "terrain")
    keys = set()
    for i in near:
        for _, x, y in ways[i][1]:
            tx, ty = tile_xy(x, y, terrain.z)
            keys.add((int(tx), int(ty)))
    log(f"loading {len(keys)} terrain tiles")
    terrain.preload(keys)
    log("terrain ready")

    # Routes
    poi_list = [(p[0], p[3], p[4]) for p in pois.values() if p[0] in ("hut", "water")]
    tree = shapely.STRtree([Point(p[1], p[2]) for p in poi_list])
    index, details, features = [], defaultdict(dict), open(out / "routes.ndjson", "w", encoding="utf8")
    way_routes = Counter()
    if region.get("named_paths"):
        listed = {m for tags, members, _ in routes.values() if tags.get("name") or tags.get("ref") for m in members}
        extra = named_trails(ways, near, listed)
        log(f"{len(extra)} trails joined from named paths")
        routes |= extra
    for rid, (tags, members, edited) in routes.items():
        have = [m for m in members if m in ways]
        if not any(m in near for m in have) or not (tags.get("name") or tags.get("ref")):
            continue
        parts, used = stitch(members, ways)
        way_routes.update(used)
        flat = [resample(p) for p in parts]
        length = sum(f[3] for f in flat)
        if length < 300:
            continue
        up = down = 0
        hi, lo, line_parts = -9999, 9999, []
        for part, (_, x, y, _) in zip(parts, flat):
            h = terrain.sample(x, y)
            u, d = climb(h)
            up, down, hi, lo = up + u, down + d, max(hi, h.max()), min(lo, h.min())
            simple = LineString(part).simplify(0.00002)  # from the mapped points, so switchbacks keep their corners
            c = np.array(simple.coords)
            ch = terrain.sample(c[:, 0], c[:, 1])
            line_parts.append(encode(zip(c[:, 0], c[:, 1], ch), (1e5, 1e5, 1)))
        grade = max((ways[m][2] for m in used), default=0)
        graded = sum(LineString([(r[1], r[2]) for r in ways[m][1]]).length for m in used if ways[m][2])
        full = sum(LineString([(r[1], r[2]) for r in ways[m][1]]).length for m in used) or 1
        first, last = parts[0][0], parts[-1][-1]
        loop = int(len(parts) == 1 and dist(first, last) < 60)
        xs, ys = np.concatenate([f[1] for f in flat]), np.concatenate([f[2] for f in flat])
        geom = shapely.multilinestrings([LineString(p) for p in parts])
        hits = {poi_list[i][0] for i in tree.query(geom.buffer(0.0018), predicate="intersects")}
        c = cell(xs.mean(), ys.mean(), DETAIL_ZOOM)
        name = tags.get("name") or tags["ref"]
        rec = {"id": rid, "n": name, "r": tags.get("ref", ""), "nw": tags.get("network", ""), "l": round(length),
               "up": round(up), "dn": round(down), "hi": round(float(hi)), "lo": round(float(lo)), "g": grade,
               "lp": loop, "h": int("hut" in hits), "w": int("water" in hits), "t": minutes(length, up, down),
               "b": [round(float(v), 4) for v in (xs.min(), ys.min(), xs.max(), ys.max())],
               "s": [round(first[0], 5), round(first[1], 5)], "c": c}
        index.append(rec)
        details[c][rid] = {"p": line_parts, "tags": {k: v for k, v in tags.items() if k not in ("name", "ref", "network")},
                           "e": max([edited] + [ways[m][6] for m in used]), "gs": round(graded / full, 2),
                           "missing": len(set(members) - used)}
        features.write(json.dumps({"type": "Feature", "properties": {"id": rid, "name": name, "ref": tags.get("ref", ""),
                       "nw": rec["nw"], "g": grade}, "geometry": {"type": "MultiLineString", "coordinates":
                       [[(round(x, 6), round(y, 6)) for x, y in p] for p in parts]}}, ensure_ascii=False) + "\n")
    features.close()
    index.sort(key=lambda r: -r["l"])
    save(out / "index.json.gz", index)
    for c, d in details.items():
        save(out / "detail" / f"{c}.json.gz", d)
    log(f"{len(index)} routes written")

    # Display tiles input
    with open(out / "paths.ndjson", "w", encoding="utf8") as f:
        for i in near:
            hw, refs, g, name, closed, vis, _, ferrata = ways[i]
            if KIND[hw] > 1:
                continue
            f.write(json.dumps({"type": "Feature", "properties": {"k": hw, "g": g, "name": name, "x": int(closed),
                    "f": int(ferrata), "vis": vis, "id": i}, "geometry": {"type": "LineString", "coordinates": [(round(r[1], 6), round(r[2], 6)) for r in refs]}},
                    ensure_ascii=False) + "\n")
    with open(out / "pois.ndjson", "w", encoding="utf8") as f:
        for i, (k, name, h, x, y, web) in pois.items():
            f.write(json.dumps({"type": "Feature", "properties": {"k": k, "name": name, "ele": h, "web": web, "id": i},
                    "geometry": {"type": "Point", "coordinates": [round(x, 6), round(y, 6)]}}, ensure_ascii=False) + "\n")
    save(out / "peaks.json.gz", [(n, h, round(x, 5), round(y, 5)) for n, h, x, y in sorted(peaks.values(), key=lambda p: -p[1])])

    # Path network
    use = Counter()
    for i in near:
        if not ways[i][4]:
            refs = ways[i][1]
            use.update(r[0] for r in refs)
            use.update((refs[0][0], refs[-1][0]))
    raw = []
    for i in near:
        hw, refs, g, name, closed, *_ = ways[i]
        if closed:
            continue
        start = 0
        for j in range(1, len(refs)):
            if use[refs[j][0]] > 1 or j == len(refs) - 1:
                raw.append((refs[start:j + 1], g, KIND[hw]))
                start = j
    sizes, xs, ys = [], [], []
    for seg, _, _ in raw:
        _, x, y, length = resample(seg.a[:, 1:])
        sizes.append((len(x), length))
        xs.append(x)
        ys.append(y)
    xs, ys = np.concatenate(xs), np.concatenate(ys)
    heights = np.concatenate([terrain.sample(xs[i:i + 2_000_000], ys[i:i + 2_000_000]) for i in range(0, len(xs), 2_000_000)])
    del xs, ys
    log(f"{len(raw)} network edges, {len(heights)} height samples")
    cells = defaultdict(list)

    def batches(size=20000):
        pos = 0
        for i in range(0, len(raw), size):
            jobs = []
            for (seg, g, kind), (n, length) in zip(raw[i:i + size], sizes[i:i + size]):
                jobs.append((seg, g, kind, length, heights[pos:pos + n]))
                pos += n
            yield jobs
    with ProcessPoolExecutor(WORKERS) as pool:
        # Only a few batches wait at a time, rather than a copy of the whole network.
        waiting = deque()
        for jobs in batches():
            waiting.append(pool.submit(edge_rows, jobs))
            if len(waiting) > WORKERS * 2:
                for c, row in waiting.popleft().result():
                    cells[c].append(row)
        while waiting:
            for c, row in waiting.popleft().result():
                cells[c].append(row)
    for c, edges in cells.items():
        save(out / "net" / f"{c}.json.gz", edges)

    stamp = max(time.strftime("%Y-%m-%d", time.gmtime(f.stat().st_mtime)) for f in files)
    (out / "meta.json").write_text(json.dumps({
        "id": region_id, "name": region["name"], "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "extract": stamp,
        "bbox": [round(v, 4) for v in outline.bounds], "outline": shapely.geometry.mapping(outline.simplify(0.005)),
        "routes": len(index), "peaks": len(peaks), "detail": sorted(details), "net": sorted(cells),
        "credit": "© OpenStreetMap contributors, ODbL"}, ensure_ascii=False), "utf8")
    log("done")


if __name__ == "__main__":
    main(sys.argv[1])
