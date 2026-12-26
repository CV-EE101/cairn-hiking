import { TERRAIN_MAX } from './config.ts';
import { resample, climb, tileX, tileY, type Pt } from './geo.ts';
import type { Stats } from './db.ts';
import { get } from './source.ts';

const SIZE = 512;
export type Grid = Float32Array | null;
const cache = new Map<string, Promise<Grid>>();

export async function decodeHeights(bytes: ArrayBuffer): Promise<Float32Array> {
	const bmp = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
	const ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true })!;
	ctx.drawImage(bmp, 0, 0, SIZE, SIZE);
	const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
	const out = new Float32Array(SIZE * SIZE);
	for (let i = 0; i < out.length; i++) out[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
	return out;
}

export function heightTile(z: number, x: number, y: number): Promise<Grid> {
	const key = `terrain/${z}/${x}/${y}`;
	let p = cache.get(key);
	if (p) {
		cache.delete(key); // move to the end: most recently used
	} else {
		p = get(key).then((b) => (b ? decodeHeights(b) : null));
		p.catch(() => cache.delete(key));
	}
	cache.set(key, p);
	if (cache.size > 90) cache.delete(cache.keys().next().value!);
	return p;
}

/** Reads one pixel grid with smooth blending between pixels. fx and fy are 0 to 1 across the tile. */
export function readGrid(g: Float32Array, fx: number, fy: number): number {
	const px = Math.max(0, Math.min(SIZE - 1.001, fx * SIZE - 0.5));
	const py = Math.max(0, Math.min(SIZE - 1.001, fy * SIZE - 0.5));
	const x = px | 0;
	const y = py | 0;
	const wx = px - x;
	const wy = py - y;
	const i = y * SIZE + x;
	return (g[i] * (1 - wx) + g[i + 1] * wx) * (1 - wy) + (g[i + SIZE] * (1 - wx) + g[i + SIZE + 1] * wx) * wy;
}

export async function heights(pts: Pt[], z = TERRAIN_MAX): Promise<number[]> {
	const need = new Map<string, Promise<Grid>>();
	const where = pts.map((p) => {
		const fx = tileX(p[0], z);
		const fy = tileY(p[1], z);
		const x = Math.floor(fx);
		const y = Math.floor(fy);
		const k = `${x}/${y}`;
		if (!need.has(k)) need.set(k, heightTile(z, x, y));
		return { k, fx: fx - x, fy: fy - y };
	});
	const grids = new Map<string, Grid>();
	for (const [k, p] of need) grids.set(k, await p);
	return where.map(({ k, fx, fy }) => {
		const g = grids.get(k);
		return g ? readGrid(g, fx, fy) : 0;
	});
}

export type Profile = { d: number[]; h: number[]; pts: Pt[]; total: number };

/** Heights along a trail. Uses the heights in the line when it has them. */
export async function profile(parts: Pt[][]): Promise<Profile> {
	const out: Profile = { d: [], h: [], pts: [], total: 0 };
	for (const part of parts) {
		if (part.length < 2) continue;
		const r = resample(part, Math.max(25, parts.reduce((s, p) => s + p.length, 0) > 20000 ? 100 : 25));
		const own = part.every((p) => p[2] !== undefined);
		const h = own ? r.pts.map((p) => p[2]!) : await heights(r.pts);
		for (let i = 0; i < h.length; i++) {
			out.d.push(out.total + r.d[i]);
			out.h.push(h[i]);
			out.pts.push([r.pts[i][0], r.pts[i][1], h[i]]);
		}
		out.total += r.total;
	}
	return out;
}

export async function measure(parts: Pt[][]): Promise<Stats> {
	let length = 0;
	let up = 0;
	let down = 0;
	let hi = -Infinity;
	let lo = Infinity;
	for (const part of parts) {
		const p = await profile([part]);
		const c = climb(p.h);
		length += p.total;
		up += c.up;
		down += c.down;
		for (const v of p.h) {
			hi = Math.max(hi, v);
			lo = Math.min(lo, v);
		}
	}
	return { length, up, down, hi: isFinite(hi) ? hi : 0, lo: isFinite(lo) ? lo : 0 };
}
