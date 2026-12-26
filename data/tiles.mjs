// Cut the GeoJSON lines from build_region.py into one PMTiles file.
//   node --max-old-space-size=8192 tiles.mjs tyrol
import { createReadStream, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import * as gvt from 'geojson-vt';
import vtpbf from 'vt-pbf';

const geojsonvt = (data, options) => new (gvt.default ?? gvt.GeoJSONVT)(data, options);
const dir = new URL(`out/${process.argv[2]}/`, import.meta.url);
const meta = JSON.parse(readFileSync(new URL('meta.json', dir), 'utf8'));
const MAX = 13;
// First zoom at which each kind of feature is drawn
const layers = {
	routes: { min: 6, show: (p, z) => z >= 9 || ['iwn', 'nwn'].includes(p.nw) || (z >= 8 && p.nw === 'rwn') },
	paths: { min: 11, show: (p, z) => z >= 12 || (p.k !== 'track' && p.k !== 'footway') },
	pois: { min: 9, show: (p, z) => (p.k === 'hut' ? z >= 9 : z >= 12) }
};

async function read(name) {
	const features = [];
	const rl = createInterface({ input: createReadStream(new URL(`${name}.ndjson`, dir)), crlfDelay: Infinity });
	for await (const line of rl) {
		const f = JSON.parse(line);
		for (const k in f.properties) if (f.properties[k] === null || f.properties[k] === '') delete f.properties[k];
		features.push(f);
	}
	return { type: 'FeatureCollection', features };
}

const index = {};
for (const name in layers) {
	index[name] = geojsonvt(await read(name), { maxZoom: MAX, indexMaxZoom: 9, tolerance: 4, buffer: 64, extent: 4096 });
}

// Hilbert curve tile id, as the PMTiles spec defines it
function tileId(z, x, y) {
	let id = (4 ** z - 1) / 3;
	for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
		const rx = (x & s) > 0 ? 1 : 0;
		const ry = (y & s) > 0 ? 1 : 0;
		id += s * s * ((3 * rx) ^ ry);
		if (ry === 0) {
			if (rx === 1) {
				x = s - 1 - (x & (s - 1));
				y = s - 1 - (y & (s - 1));
			} else {
				x &= s - 1;
				y &= s - 1;
			}
			[x, y] = [y, x];
		}
	}
	return id;
}

const [w, s, e, n] = meta.bbox;
const lon = (v, z) => Math.floor(((v + 180) / 360) * 2 ** z);
const lat = (v, z) => Math.floor(((1 - Math.asinh(Math.tan((v * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const tiles = [];
for (let z = 6; z <= MAX; z++) {
	for (let x = lon(w - 0.1, z); x <= lon(e + 0.1, z); x++) {
		for (let y = lat(n + 0.1, z); y <= lat(s - 0.1, z); y++) {
			const out = {};
			for (const name in layers) {
				if (z < layers[name].min) continue;
				const t = index[name].getTile(z, x, y);
				const features = t?.features.filter((f) => layers[name].show(f.tags, z));
				if (features?.length) out[name] = { ...t, features };
			}
			if (Object.keys(out).length) {
				tiles.push({ id: tileId(z, x, y), data: gzipSync(vtpbf.fromGeojsonVt(out, { version: 2, extent: 4096 }), { level: 9 }) });
			}
		}
	}
}
tiles.sort((a, b) => a.id - b.id);

function varint(out, v) {
	while (v >= 128) {
		out.push((v % 128) | 128);
		v = Math.floor(v / 128);
	}
	out.push(v);
}
function directory(entries) {
	const out = [];
	varint(out, entries.length);
	let last = 0;
	for (const t of entries) {
		varint(out, t.id - last);
		last = t.id;
	}
	for (const t of entries) varint(out, t.run);
	for (const t of entries) varint(out, t.length);
	entries.forEach((t, i) => varint(out, i && t.offset === entries[i - 1].offset + entries[i - 1].length ? 0 : t.offset + 1));
	return gzipSync(Buffer.from(out), { level: 9 });
}
let offset = 0;
const entries = tiles.map((t) => {
	const entry = { id: t.id, run: 1, length: t.data.length, offset };
	offset += t.data.length;
	return entry;
});
// Two directory levels keep the root inside the first 16 KB
const leaves = [];
const root = [];
let leafOffset = 0;
for (let i = 0; i < entries.length; i += 2048) {
	const leaf = directory(entries.slice(i, i + 2048));
	root.push({ id: entries[i].id, run: 0, length: leaf.length, offset: leafOffset });
	leafOffset += leaf.length;
	leaves.push(leaf);
}
const rootBytes = directory(root);
const leafBytes = Buffer.concat(leaves);
const info = gzipSync(
	JSON.stringify({
		name: meta.name,
		attribution: meta.credit,
		vector_layers: Object.keys(layers).map((id) => ({ id, fields: {}, minzoom: layers[id].min, maxzoom: MAX }))
	})
);
const h = Buffer.alloc(127);
h.write('PMTiles');
h[7] = 3;
const u64 = (v, at) => h.writeBigUInt64LE(BigInt(v), at);
u64(127, 8), u64(rootBytes.length, 16);
u64(127 + rootBytes.length, 24), u64(info.length, 32);
u64(127 + rootBytes.length + info.length, 40), u64(leafBytes.length, 48);
u64(127 + rootBytes.length + info.length + leafBytes.length, 56), u64(offset, 64);
u64(tiles.length, 72), u64(tiles.length, 80), u64(tiles.length, 88);
h[96] = 1; // clustered
h[97] = 2; // directories are gzipped
h[98] = 2; // tiles are gzipped
h[99] = 1; // vector tiles
h[100] = 6;
h[101] = MAX;
[w, s, e, n].forEach((v, i) => h.writeInt32LE(Math.round(v * 1e7), 102 + i * 4));
h[118] = 9;
h.writeInt32LE(Math.round(((w + e) / 2) * 1e7), 119);
h.writeInt32LE(Math.round(((s + n) / 2) * 1e7), 123);
const file = new URL('trails.pmtiles', dir);
writeFileSync(file, Buffer.concat([h, rootBytes, info, leafBytes, ...tiles.map((t) => t.data)]));
for (const name in layers) rmSync(new URL(`${name}.ndjson`, dir));
console.log(`${tiles.length} tiles, ${(statSync(file).size / 1e6).toFixed(1)} MB`);
