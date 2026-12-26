/** The skyline engine: what you can see from a point, all the way round. */
import { bearing, dist, tileLat, tileLon, tileX, tileY, type Pt } from './geo.ts';
import type { Peak } from './regions.ts';
import { heightTile, readGrid, type Grid } from './terrain.ts';

const R = 6371000;
const K = 0.13; // how strongly air bends light back towards the ground
const RINGS = [
	{ z: 12, to: 10_000 },
	{ z: 10, to: 50_000 },
	{ z: 8, to: 200_000 }
];
/** Outer edge of each drawn ridge layer, in metres. */
export const BANDS = [1000, 2500, 5000, 10_000, 20_000, 40_000, 80_000, 200_000];

export type Seen = { name: string; ele: number; azimuth: number; angle: number; distance: number; at: Pt };
export type Panorama = { at: Pt; eye: number; ground: number; steps: number; bands: Float32Array[]; peaks: Seen[]; gaps: number };

/** Angle above the horizontal, allowing for the Earth's curve and refraction. In radians. */
export function sightAngle(target: number, eye: number, d: number): number {
	return Math.atan((target - eye) / d - ((1 - K) * d) / (2 * R));
}

/** Height at a spot on the world map, where x and y run from 0 to 1, as map tiles count them. */
export type HeightAt = (x: number, y: number, distance: number) => number;

/** Distances to test along every line of sight: about one terrain pixel apart. */
export function sightSteps(lat: number, max = 200_000): number[] {
	const px = (z: number) => (40075016.7 * Math.cos((lat * Math.PI) / 180)) / 2 ** z / 512;
	const out: number[] = [];
	let d = px(12) * 1.5;
	for (const ring of RINGS) {
		const step = px(ring.z);
		for (; d < Math.min(ring.to, max); d += step) out.push(d);
	}
	return out;
}

/** Everything about a set of distances that is the same in every direction. */
type Line = { d: Float64Array; sin: Float64Array; cos: Float64Array; drop: Float64Array };
function sightLine(lat: number): Line {
	const d = Float64Array.from(sightSteps(lat));
	return { d, sin: d.map((v) => Math.sin(v / R)), cos: d.map((v) => Math.cos(v / R)), drop: d.map((v) => ((1 - K) * v) / (2 * R)) };
}

/** Walks outwards and hands over the steepness (tangent of the sight angle) at each step. This runs millions of times. */
function ray(at: Pt, eye: number, azimuth: number, l: Line, height: HeightAt, fn: (d: number, steep: number) => boolean | void, start = 0) {
	const la = (at[1] * Math.PI) / 180;
	const b = (azimuth * Math.PI) / 180;
	const sl = Math.sin(la);
	const cl = Math.cos(la);
	const sb = Math.sin(b);
	const cb = Math.cos(b);
	const x0 = at[0] / 360 + 0.5;
	for (let i = start; i < l.d.length; i++) {
		const d = l.d[i];
		const sr = l.sin[i];
		const cr = l.cos[i];
		const s = sl * cr + cl * sr * cb; // sine of the latitude
		const x = x0 + Math.atan2(sb * sr * cl, cr - sl * s) / (2 * Math.PI);
		const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
		if (fn(d, (height(x, y, d) - eye) / d - l.drop[i]) === false) return;
	}
}

export function skyline(at: Pt, eye: number, steps: number, height: HeightAt): Float32Array[] {
	const l = sightLine(at[1]);
	const bands = BANDS.map(() => new Float32Array(steps));
	const best = new Float64Array(BANDS.length);
	for (let i = 0; i < steps; i++) {
		let band = 0;
		best.fill(-1e6);
		ray(at, eye, (i * 360) / steps, l, height, (d, steep) => {
			while (d > BANDS[band]) band++;
			if (steep > best[band]) best[band] = steep;
		});
		for (let k = 0; k < BANDS.length; k++) bands[k][i] = Math.atan(best[k]);
	}
	return bands;
}

/**
 * Peaks that rise above everything in front of them. The skyline already holds the highest angle
 * in each distance band, so most hidden peaks are ruled out without walking the whole line of sight.
 */
export function visiblePeaks(at: Pt, eye: number, peaks: Peak[], height: HeightAt, bands?: Float32Array[]): Seen[] {
	const l = sightLine(at[1]);
	const from = BANDS.map((_, b) => l.d.findIndex((d) => b === 0 || d > BANDS[b - 1]));
	const out: Seen[] = [];
	for (const [name, ele, lon, lat] of peaks) {
		if (Math.abs(lat - at[1]) > 1.81) continue;
		const target: Pt = [lon, lat];
		const distance = dist(at, target);
		if (distance < 150 || distance > 200_000) continue;
		const angle = sightAngle(ele, eye, distance);
		if (angle < -0.6) continue;
		const limit = angle + 0.0004;
		const steepest = Math.tan(limit);
		const azimuth = bearing(at, target);
		// Skip the summit's own slopes: the terrain grid can sit slightly above or beside the mapped point.
		const stop = distance - Math.max(60, Math.min(600, distance * 0.02));
		let clear = true;
		let start = 0;
		if (bands) {
			const steps = bands[0].length;
			const i = Math.floor((azimuth / 360) * steps) % steps;
			for (let b = 0; b < BANDS.length && BANDS[b] < stop && clear; b++) {
				const left = bands[b][i];
				const right = bands[b][(i + 1) % steps];
				if (Math.min(left, right) > limit) clear = false;
				// Settled for this band unless the two neighbouring lines disagree.
				else if (Math.max(left, right) <= limit && start === from[b]) start = from[b + 1];
			}
		}
		if (clear)
			ray(at, eye, azimuth, l, height, (d, steep) => {
				if (d > stop) return false;
				if (steep > steepest) return (clear = false);
			}, start);
		if (clear) out.push({ name, ele, azimuth, angle, distance, at: target });
	}
	return out;
}

export function tilesAround(at: Pt): [number, number, number][] {
	const out: [number, number, number][] = [];
	for (const { z, to } of RINGS) {
		const dLat = (to / 111195) * 1.01;
		const dLon = dLat / Math.cos(((Math.abs(at[1]) + dLat) * Math.PI) / 180);
		const n = 2 ** z;
		for (let x = Math.floor(tileX(at[0] - dLon, z)); x <= tileX(at[0] + dLon, z); x++)
			for (let y = Math.floor(tileY(at[1] + dLat, z)); y <= tileY(at[1] - dLat, z); y++) {
				if (y < 0 || y >= n) continue;
				// leave out corner tiles that no line of sight reaches
				const lon = Math.max(tileLon(x, z), Math.min(at[0], tileLon(x + 1, z)));
				const lat = Math.max(tileLat(y + 1, z), Math.min(at[1], tileLat(y, z)));
				if (dist(at, [lon, lat]) <= to) out.push([z, ((x % n) + n) % n, y]);
			}
	}
	return out;
}

export async function loadPanorama(at: Pt, peaks: Peak[], onProgress: (share: number) => void): Promise<Panorama> {
	const tiles = tilesAround(at);
	const grids = new Map<number, Grid>();
	const id = (z: number, x: number, y: number) => (z * 5000 + x) * 5000 + y;
	let done = 0;
	let gaps = 0;
	const queue = [...tiles];
	await Promise.all(
		Array.from({ length: 6 }, async () => {
			for (let t = queue.shift(); t; t = queue.shift()) {
				let g: Grid = null;
				try {
					g = await heightTile(...t);
				} catch {
					gaps++;
				}
				grids.set(id(...t), g);
				onProgress(++done / tiles.length);
			}
		})
	);
	if (gaps > tiles.length / 3) throw new Error('The terrain around this point is not saved and could not be loaded.');
	let lastId = -1;
	let last: Grid = null;
	const height: HeightAt = (x, y, d) => {
		for (let r = d <= RINGS[0].to ? 0 : d <= RINGS[1].to ? 1 : 2; r < 3; r++) {
			const n = 2 ** RINGS[r].z;
			const fx = (x - Math.floor(x)) * n;
			const fy = y * n;
			const tx = Math.floor(fx);
			const ty = Math.floor(fy);
			const key = id(RINGS[r].z, tx, ty);
			if (key !== lastId) {
				lastId = key;
				last = grids.get(key) ?? null;
			}
			if (last) return readGrid(last, fx - tx, fy - ty);
		}
		return 0;
	};
	const ground = height(tileX(at[0], 0), tileY(at[1], 0), 0);
	const eye = ground + 2;
	await new Promise((r) => setTimeout(r, 20)); // let the progress text paint
	performance.mark('skyline');
	const steps = 3600;
	const bands = skyline(at, eye, steps, height);
	const seen = visiblePeaks(at, eye, peaks, height, bands);
	performance.measure('skyline', 'skyline');
	return { at, eye, ground, steps, bands, peaks: seen, gaps };
}
