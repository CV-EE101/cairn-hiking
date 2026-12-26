import mlcontour from 'maplibre-contour';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { TERRAIN_MAX } from './config.ts';
import { tileLat } from './geo.ts';
import { coversTile, type Region } from './regions.ts';
import { get } from './source.ts';
import { heightTile } from './terrain.ts';

let ready: { dem: string; contours: string } | undefined;

/** Colours for ground steeper than 30, 35, 40 and 45 degrees, as on avalanche maps. */
export const SLOPES = [
	{ from: 30, color: [246, 214, 74] },
	{ from: 35, color: [240, 140, 40] },
	{ from: 40, color: [214, 48, 49] },
	{ from: 45, color: [124, 58, 173] }
];

async function slopeTile(z: number, x: number, y: number): Promise<ImageBitmap | null> {
	const g = await heightTile(z, x, y);
	if (!g) return null;
	const S = 512;
	const lat = (tileLat(y + 0.5, z) * Math.PI) / 180;
	const px = (40075016.7 * Math.cos(lat)) / 2 ** z / S;
	const img = new ImageData(S, S);
	const cut = SLOPES.map((s) => Math.tan((s.from * Math.PI) / 180) ** 2);
	for (let j = 0; j < S; j++) {
		const up = Math.max(0, j - 1);
		const dn = Math.min(S - 1, j + 1);
		for (let i = 0; i < S; i++) {
			const l = Math.max(0, i - 1);
			const r = Math.min(S - 1, i + 1);
			const dx = (g[j * S + r] - g[j * S + l]) / ((r - l) * px);
			const dy = (g[dn * S + i] - g[up * S + i]) / ((dn - up) * px);
			const steep = dx * dx + dy * dy;
			let k = -1;
			while (k < 3 && steep >= cut[k + 1]) k++;
			if (k >= 0) img.data.set([...SLOPES[k].color, 255], (j * S + i) * 4);
		}
	}
	return createImageBitmap(img);
}

const blank = () => createImageBitmap(new ImageData(1, 1));

export function setupProtocols(regions: Region[]) {
	if (ready) return ready;
	maplibregl.setWorkerUrl(workerUrl);
	maplibregl.addProtocol('cairn', async (req, abort) => {
		const name = decodeURI(req.url.slice('cairn://'.length));
		const [kind, ...rest] = name.split('/');
		const [z, x, y] = rest.map(Number);
		if (kind === 'slope') return { data: (await slopeTile(z, x, y)) ?? (await blank()) };
		// Inside a full region the app draws its own trails, so the live layer is not needed there.
		if (kind === 'signed' && z >= 9 && regions.some((r) => coversTile(r, z, x, y))) return { data: await blank() };
		const data = await get(kind === 'base' ? encodeURI(name) : name, abort.signal);
		if (req.type === 'json') return { data: data ? JSON.parse(new TextDecoder().decode(data)) : {} };
		if (!data) {
			if (kind === 'map' || kind === 'trails') return { data: new ArrayBuffer(0) };
			throw new Error(`${name} does not exist`); // the map then stretches the tile above
		}
		return { data };
	});
	const dem = new mlcontour.DemSource({
		id: 'cairn-dem',
		url: 'terrain/{z}/{x}/{y}',
		encoding: 'terrarium',
		maxzoom: TERRAIN_MAX,
		worker: false,
		cacheSize: 60
	});
	(dem.manager as unknown as { getTile: unknown }).getTile = async (url: string, abort: AbortController) => {
		const data = await get(url, abort.signal);
		if (!data) throw new Error(`${url} does not exist`);
		return { data: new Blob([data]) };
	};
	dem.setupMaplibre(maplibregl as never);
	ready = {
		dem: dem.sharedDemProtocolUrl,
		contours: dem.contourProtocolUrl({
			thresholds: { 11: [100, 500], 12: [50, 200], 13: [20, 100], 15: [10, 50] },
			overzoom: 1,
			elevationKey: 'ele',
			levelKey: 'level',
			contourLayer: 'contours'
		})
	};
	return ready;
}
