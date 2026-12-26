/** Unpacks height pictures and works out contour lines and slope colours, away from the thread that draws the map. */
import mlcontour from 'maplibre-contour';
import { SLOPES, TERRAIN_MAX } from './config.ts';
import { tileLat } from './geo.ts';

export type Job = { id: number; kind: 'contours' | 'slope' | 'terrain'; z: number; x: number; y: number };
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
	decodeImage: metres,
	getTile: (tile, stop) =>
		new Promise((ok, no) => {
			const want = ++wants;
			waiting.set(want, (data) => (data ? ok({ data }) : no(new Error(`terrain/${tile} did not load`))));
			stop.signal.addEventListener('abort', () => waiting.delete(want) && send({ drop: want }));
			send({ want, tile });
		})
});

/**
 * Firefox answers createImageBitmap on the page's own thread, even when a worker asks, and the map stands still
 * meanwhile. ImageDecoder does the work here.
 */
async function unpack<T>(file: Blob, use: (frame: VideoFrame) => Promise<T>): Promise<T | undefined> {
	if (typeof ImageDecoder !== 'function') return;
	const start = new Uint8Array(await file.slice(0, 12).arrayBuffer());
	const type = start[0] === 0x89 ? 'image/png' : 'image/webp';
	if (!(await ImageDecoder.isTypeSupported(type))) return;
	const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type, colorSpaceConversion: 'none' });
	try {
		const { image } = await decoder.decode();
		try {
			return await use(image);
		} finally {
			image.close();
		}
	} finally {
		decoder.close();
	}
}

/** A height picture as the map wants it. */
async function terrain({ z, x, y }: Job, stop: AbortController): Promise<ImageBitmap> {
	const file = (await dem.fetchTile(z, x, y, stop)).data;
	return (await unpack(file, (f) => createImageBitmap(f))) ?? createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/** The heights in a picture. */
async function metres(file: Blob): Promise<{ width: number; height: number; data: Float32Array }> {
	const read = (px: Uint8Array | Uint8ClampedArray, width: number, height: number, red: number) => {
		const data = new Float32Array(width * height);
		for (let i = 0, k = 0; i < data.length; i++, k += 4) data[i] = px[k + red] * 256 + px[k + 1] + px[k + 2 - red] / 256 - 32768;
		return { width, height, data };
	};
	const fast = await unpack(file, async (f) => {
		const order = /^(RGB|BGR)[AX]$/.exec(f.format ?? '')?.[1];
		if (!order) return;
		const { codedWidth: width, codedHeight: height } = f;
		const px = new Uint8Array(width * height * 4);
		await f.copyTo(px, { rect: { x: 0, y: 0, width, height }, layout: [{ offset: 0, stride: width * 4 }] });
		return read(px, width, height, order === 'RGB' ? 0 : 2);
	});
	if (fast) return fast;
	const img = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
	const g = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true })!;
	g.drawImage(img, 0, 0);
	return read(g.getImageData(0, 0, img.width, img.height).data, img.width, img.height, 0);
}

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
		const data = await { slope, contours, terrain }[m.kind](m, stop);
		if (jobs.has(m.id)) send({ id: m.id, data }, [data]);
	} catch (e) {
		if (jobs.has(m.id)) send({ id: m.id, error: (e as Error).message });
	} finally {
		jobs.delete(m.id);
	}
};
