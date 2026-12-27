# Cairn

A free, open source hiking map for the web, with nothing to pay to use it or to run it. "Cairn" is a placeholder name.

- Signed hiking routes worldwide, live from OpenStreetMap
- Full regions with search and filters for length, climb, grade, loops, huts and water. The first is Tyrol, South Tyrol and Trentino.
- Trails shown only where you look, or only in the regions and towns you choose
- Filters by difficulty, walking time and what you have not hiked yet, and trail colours by difficulty or by your own hikes
- Trail pages with an elevation profile, difficulty and walking time
- Directions to the start, a forecast, open photos, nearby trails, and the huts, water, parking and stops on the way
- A log of your hikes with totals, and your own trail reports, kept on your device
- Route drawing that snaps to trails, online or from saved paths
- GPX import and export
- Recording with off-route alerts, time and climb left, and what comes next on the way, while the screen is on
- Offline areas that keep working in airplane mode
- 3D map, route fly-through, contours, slope shading and satellite
- Press and hold anywhere to drop a pin with its coordinates and a Google Maps link
- A 360° peak viewer that names the summits you can see

## Run it on your computer

You need Node 22.17 or newer. On Windows you can double-click `start.cmd`. Otherwise:

    cd app
    npm install
    npm run dev

The worldwide layer works straight away. To build the full region too (about 250 MB of downloads, 10 to 20 minutes), you also need Python 3.12 or newer:

    cd data
    pip install -r requirements.txt
    npm install
    python build_region.py tyrol
    node --max-old-space-size=8192 tiles.mjs tyrol
    node publish.mjs

## Folders

| Folder | Holds |
| --- | --- |
| `app` | The website, which is also what the iPhone app shows |
| `api` | The Cloudflare Worker that serves the trail files |
| `data` | The region list and the scripts that build trail files |
| `ios` | The Capacitor wrapper for the iPhone |
| `docs` | [Setup steps](docs/setup.md) and [data credits](docs/credits.md) |

## Tests

    cd app
    npm run check          # types
    npm test               # logic
    npm run build
    npx playwright test    # the real app in a browser; needs the built region

## License

The code is under the [MIT license](LICENSE). Trail files built from OpenStreetMap are under the [ODbL](https://www.openstreetmap.org/copyright).
