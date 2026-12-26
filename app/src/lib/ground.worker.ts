/** Works out contour lines and slope colours away from the thread that draws the map, so moving it stays smooth. */
import mlcontour from 'maplibre-contour';
import { SLOPES, TERRAIN_MAX } from './config.ts';
import { tileLat } from './geo.ts';

export type Job = { id: number; kind: 'contours' | 'slope'; z: number; x: number; y: number };
export type ToWorker = Job | { stop: number } | { got: number; data?: Blob };
export type FromWorker = { id: number; data?: ArrayBuffer | ImageBitmap; error?: string } | { want: number; tile: string } | { drop: number };

const send = (m: FromWorker, give: Transferable[] = []) => (self as unknown as Worker).postMessage(m, give);

// Height files are read by the page, which knows about saved areas and shares them with the 3D ground.
const waiting = new Map<number, (data?: Blob) => void>();
let wants = 0;
const dem = new mlcontour.LocalDemManager({
	demUrlPattern: '{z}/{x}/{y}',
	cacheSize: 40,
	encoding: 'terrarium',
	maxzoom: TERRAIN_MAX,
	timeoutMs: 30_000,
	getTile: (tile, stop) =>
		new Promise((ok, no) => {
			const want = ++wants;
			waiting.set(want, (data) => (data ? ok({ data }) : no(new Error(`terrain/${tile} did not load`))));
			stop.signal.addEventListener('abort', () => waiting.delete(want) && send({ drop: want }));
			send({ want, tile });
		})
});

/** Metres between thin and thick lines, by zoom. */
const STEPS: [number, number[]][] = [
	[15, [10, 50]],
	[13, [20, 100]],
	[12, [50, 200]],
	[0, [100, 500]]
];
async function contours({ z, x, y }: Job, stop: AbortController): Promise<ArrayBuffer> {
	const levels = STEPS.find(([from]) => z >= from)![1];
	return (await dem.fetchContourTile(z, x, y, { levels, overzoom: 1, elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours' }, stop)).arrayBuffer;
}

const CUTS = SLOPES.map((s) => Math.tan((s.from * Math.PI) / 180) ** 2);
const INKS = new Uint32Array(new Uint8Array(SLOPES.flatMap((s) => [...s.color, 255])).buffer);
async function slope({ z, x, y }: Job, stop: AbortController): Promise<ImageBitmap> {
	const { data: g, width: S } = await dem.fetchAndParseTile(z, x, y, stop);
	const lat = (tileLat(y + 0.5, z) * Math.PI) / 180;
	const px = (40075016.7 * Math.cos(lat)) / 2 ** z / S;
	const img = new ImageData(S, S);
	const out = new Uint32Array(img.data.buffer);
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
			while (k < 3 && steep >= CUTS[k + 1]) k++;
			if (k >= 0) out[j * S + i] = INKS[k];
		}
	}
	return createImageBitmap(img);
}

const jobs = new Map<number, AbortController>();
self.onmessage = async ({ data: m }: MessageEvent<ToWorker>) => {
	if ('got' in m) {
		waiting.get(m.got)?.(m.data);
		return void waiting.delete(m.got);
	}
	if ('stop' in m) {
		jobs.get(m.stop)?.abort();
		return void jobs.delete(m.stop);
	}
	const stop = new AbortController();
	jobs.set(m.id, stop);
	try {
		const data = await (m.kind === 'slope' ? slope(m, stop) : contours(m, stop));
		if (jobs.has(m.id)) send({ id: m.id, data }, [data]);
	} catch (e) {
		if (jobs.has(m.id)) send({ id: m.id, error: (e as Error).message });
	} finally {
		jobs.delete(m.id);
	}
};
