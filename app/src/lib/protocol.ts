import mlcontour from 'maplibre-contour';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { TERRAIN_MAX } from './config.ts';
import { dist, overlaps, tileLat, tileLon, tileX, tileY } from './geo.ts';
import type { FromWorker, Job, ToWorker } from './ground.worker.ts';
import { share, type Picks, type Town } from './picks.ts';
import { coversTile, polygons, type Region } from './regions.ts';
import { get, warm } from './source.ts';

/** Start the map's own worker and ask for the first files before anything else is ready. */
export function prepareMap() {
	maplibregl.setWorkerUrl(workerUrl);
	maplibregl.setWorkerCount(Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) >> 1)));
	maplibregl.prewarm();
	warm();
}

/** Height files feed the 3D ground, the shading and the contour lines, so the last ones used stay in memory. */
const heights = new mlcontour.LocalDemManager({
	demUrlPattern: 'terrain/{z}/{x}/{y}',
	cacheSize: 60,
	encoding: 'terrarium',
	maxzoom: TERRAIN_MAX,
	timeoutMs: 30_000,
	getTile: async (name, stop) => {
		const data = await get(name, stop.signal);
		if (!data) throw new Error(`${name} does not exist`);
		return { data: new Blob([data]) };
	}
});
const heightFile = async (z: number, x: number, y: number, stop: AbortController) => (await heights.fetchTile(z, x, y, stop)).data;

/** Unpacked height pictures, contour lines and slope colours, made in a worker that asks back here for the height files. */
function startGround() {
	const worker = new Worker(new URL('./ground.worker.ts', import.meta.url), { type: 'module' });
	const tell = (m: ToWorker) => worker.postMessage(m);
	const jobs = new Map<number, { ok: (v: ArrayBuffer | ImageBitmap) => void; no: (e: Error) => void }>();
	const loads = new Map<number, AbortController>();
	worker.onmessage = ({ data: m }: MessageEvent<FromWorker>) => {
		if ('want' in m) {
			const stop = new AbortController();
			const [z, x, y] = m.tile.split('/').map(Number);
			loads.set(m.want, stop);
			heightFile(z, x, y, stop)
				.catch(() => undefined)
				.then((data) => loads.delete(m.want) && tell({ got: m.want, data }));
		} else if ('drop' in m) {
			loads.get(m.drop)?.abort();
			loads.delete(m.drop);
		} else {
			const job = jobs.get(m.id);
			jobs.delete(m.id);
			if (m.data) job?.ok(m.data);
			else job?.no(new Error(m.error));
		}
	};
	let last = 0;
	return (kind: Job['kind'], z: number, x: number, y: number, stop: AbortController) =>
		new Promise<ArrayBuffer | ImageBitmap>((ok, no) => {
			const id = ++last;
			jobs.set(id, { ok, no });
			stop.signal.addEventListener('abort', () => {
				if (!jobs.delete(id)) return;
				tell({ stop: id });
				no(new DOMException('No longer needed', 'AbortError'));
			});
			tell({ id, kind, z, x, y });
		});
}

/** Cuts a picture tile of worldwide routes to the picked circles, and takes out the built regions, which draw their own trails. */
async function cut(bytes: ArrayBuffer, towns: Town[], regions: Region[], z: number, x: number, y: number): Promise<ImageBitmap> {
	const img = await createImageBitmap(new Blob([bytes]));
	const S = img.width;
	const place = ([lon, lat]: number[]): [number, number] => [(tileX(lon, z) - x) * S, (tileY(lat, z) - y) * S];
	const g = new OffscreenCanvas(S, S).getContext('2d')!;
	if (towns.length) {
		g.beginPath();
		for (const { at, km } of towns) {
			const [cx, cy] = place(at);
			const metres = dist([tileLon(x, z), at[1]], [tileLon(x + 1, z), at[1]]) / S; // per pixel, at the town
			const r = (km * 1000) / metres;
			g.moveTo(cx + r, cy);
			g.arc(cx, cy, r, 0, 7);
		}
		g.clip();
	}
	g.drawImage(img, 0, 0);
	img.close();
	g.globalCompositeOperation = 'destination-out';
	for (const r of regions) {
		g.beginPath();
		for (const ring of polygons(r).flat()) {
			ring.forEach((p, i) => (i ? g.lineTo(...place(p)) : g.moveTo(...place(p))));
			g.closePath();
		}
		g.fill('evenodd');
	}
	return g.canvas.transferToImageBitmap();
}

/** Which picture tiles of worldwide signed routes are wanted. Built regions draw their own trails. */
export function signedTiles(regions: () => Region[], picks: () => Picks) {
	let known = new Map<string, boolean>();
	let towns: Town[] | undefined;
	let built: Region[] | undefined;
	return ({ canonical: { z, x, y } }: { canonical: { z: number; x: number; y: number } }) => {
		const p = picks();
		if (p.towns !== towns || regions() !== built) [towns, built, known] = [p.towns, regions(), new Map()];
		const key = `${z}/${x}/${y}`;
		let on = known.get(key);
		if (on === undefined) {
			on = (!p.towns.length || share(p.towns, z, x, y) !== 'none') && !built!.some((r) => coversTile(r, z, x, y));
			known.set(key, on);
		}
		return on;
	};
}

let ready = false;
export function setupProtocols(regions: () => Region[], picks: () => Picks) {
	if (ready) return;
	ready = true;
	// Two workers, so that the ground itself never waits for the lines drawn on it.
	const pictures = startGround();
	const lines = startGround();
	maplibregl.addProtocol('ground', async (req, stop) => {
		const [kind, z, x, y] = req.url.slice('ground://'.length).split('/');
		return { data: await lines(kind as Job['kind'], +z, +x, +y, stop) };
	});
	maplibregl.addProtocol('cairn', async (req, stop) => {
		const name = decodeURI(req.url.slice('cairn://'.length));
		const [kind, ...rest] = name.split('/');
		const [z, x, y] = rest.map(Number);
		if (kind === 'terrain') return { data: await pictures('terrain', z, x, y, stop) };
		const data = await get(kind === 'base' ? encodeURI(name) : name, stop.signal);
		if (req.type === 'json') return { data: data ? JSON.parse(new TextDecoder().decode(data)) : {} };
		if (!data) {
			if (kind === 'map' || kind === 'trails') return { data: new ArrayBuffer(0) };
			throw new Error(`${name} does not exist`); // the map then stretches the tile above
		}
		if (kind !== 'signed') return { data };
		const { towns } = picks();
		const edge = towns.length > 0 && share(towns, z, x, y) === 'part';
		const near = regions().filter((r) => overlaps(r.bbox, [tileLon(x, z), tileLat(y + 1, z), tileLon(x + 1, z), tileLat(y, z)]));
		return { data: edge || near.length ? await cut(data, edge ? towns : [], near, z, x, y) : data };
	});
}
