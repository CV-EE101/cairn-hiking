"""Fetch the OpenStreetMap extracts a region needs, before build_region.py reads them.

    python download.py tyrol

Files already in data/cache are kept. On GitHub a refusal shows up as a note on the run.
"""
import json
import subprocess
import sys

from build_region import CACHE, HERE, extract_url


def fetch(url, file):
    part = file.with_suffix(".part")
    r = subprocess.run(["curl", "-sSL", "--fail", "--retry", "5", "--retry-all-errors", "--retry-max-time", "300",
                        "-o", str(part), "-w", "%{http_code}", url], capture_output=True, text=True)
    if r.returncode:
        last = (r.stderr.strip().splitlines() or ["no message"])[-1]
        print(f"::error::{url} answered {r.stdout[-3:]}: {last}")
        return False
    part.replace(file)
    return True


if __name__ == "__main__":
    region = next(r for r in json.loads((HERE / "regions.json").read_text("utf8")) if r["id"] == sys.argv[1])
    CACHE.mkdir(exist_ok=True)
    files = [(extract_url(e), CACHE / f"{e.split('/')[-1]}.osm.pbf") for e in region["extracts"]]
    sys.exit(not all([f.exists() or fetch(u, f) for u, f in files]))
