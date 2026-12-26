/** [longitude, latitude, height?] */
export type Pt = [number, number, number?];
export type Pace = { flat: number; up: number; down: number };
export const DEFAULT_PACE: Pace = { flat: 4, up: 300, down: 500 };

const M = 111195;
const rad = Math.PI / 180;

export function dist(a: Pt, b: Pt): number {
	const k = Math.cos(((a[1] + b[1]) / 2) * rad);
	return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * M;
}

export function lineLength(line: Pt[]): number {
	let d = 0;
	for (let i = 1; i < line.length; i++) d += dist(line[i - 1], line[i]);
	return d;
}

export function bearing(a: Pt, b: Pt): number {
	const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
	const x =
		Math.cos(a[1] * rad) * Math.sin(b[1] * rad) -
		Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
	return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Point at a distance (m) and bearing (degrees) on the globe. */
export function destination(from: Pt, brg: number, d: number): Pt {
	const r = d / 6371000;
	const la = from[1] * rad;
	const b = brg * rad;
	const lat = Math.asin(Math.sin(la) * Math.cos(r) + Math.cos(la) * Math.sin(r) * Math.cos(b));
	const lon =
		from[0] * rad +
		Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(la), Math.cos(r) - Math.sin(la) * Math.sin(lat));
	return [lon / rad, lat / rad];
}

/** Evenly spaced points along a line, about `step` metres apart. */
export function resample(line: Pt[], step = 25): { d: number[]; pts: Pt[]; total: number } {
	const total = lineLength(line);
	const n = Math.max(2, Math.round(total / step) + 1);
	const d: number[] = [];
	const pts: Pt[] = [];
	let seg = 1;
	let before = 0;
	let len = line.length > 1 ? dist(line[0], line[1]) : 0;
	for (let i = 0; i < n; i++) {
		const at = (total * i) / (n - 1);
		while (seg < line.length - 1 && before + len < at) {
			before += len;
			seg++;
			len = dist(line[seg - 1], line[seg]);
		}
		const f = len ? Math.min(1, (at - before) / len) : 0;
		const a = line[seg - 1] ?? line[0];
		const b = line[seg] ?? a;
		d.push(at);
		pts.push([
			a[0] + (b[0] - a[0]) * f,
			a[1] + (b[1] - a[1]) * f,
			a[2] === undefined || b[2] === undefined ? undefined : a[2] + (b[2] - a[2]) * f
		]);
	}
	return { d, pts, total };
}

export function smooth(h: number[], reach = 2): number[] {
	const at = (i: number) => h[Math.max(0, Math.min(h.length - 1, i))];
	return h.map((_, i) => {
		let s = 0;
		for (let j = -reach; j <= reach; j++) s += at(i + j);
		return s / (2 * reach + 1);
	});
}

/** Climb and descent after smoothing. data/build_region.py uses the same method. */
export function climb(heights: number[], threshold = 5): { up: number; down: number } {
	if (heights.length < 2) return { up: 0, down: 0 };
	const h = smooth(heights);
	let up = 0;
	let down = 0;
	let ref = h[0];
	for (const v of h) {
		if (v - ref >= threshold) {
			up += v - ref;
			ref = v;
		} else if (ref - v >= threshold) {
			down += ref - v;
			ref = v;
		}
	}
	const last = h[h.length - 1] - ref;
	return { up: up + Math.max(last, 0), down: down + Math.max(-last, 0) };
}

/** Walking time by the German Alpine Club rule (DIN 33466), in minutes. */
export function walkingMinutes(length: number, up: number, down: number, p: Pace = DEFAULT_PACE): number {
	const td = length / 1000 / p.flat;
	const th = up / p.up + down / p.down;
	return (Math.max(td, th) + Math.min(td, th) / 2) * 60;
}

/** Google polyline decoding, for any number of values per point. */
export function decode(s: string, factors = [1e5, 1e5]): number[][] {
	const out: number[][] = [];
	const cur = factors.map(() => 0);
	for (let i = 0; i < s.length; ) {
		for (let k = 0; k < factors.length; k++) {
			let v = 0;
			let shift = 0;
			let b: number;
			do {
				b = s.charCodeAt(i++) - 63;
				v |= (b & 31) << shift;
				shift += 5;
			} while (b >= 32);
			cur[k] += v & 1 ? ~(v >> 1) : v >> 1;
		}
		out.push(cur.map((v, k) => v / factors[k]));
	}
	return out;
}

/** Closest spot on a line: how far away it is and how far along. */
export function nearest(line: Pt[], p: Pt): { off: number; along: number; index: number } {
	const k = Math.cos(p[1] * rad);
	let best = { off: Infinity, along: 0, index: 0 };
	let along = 0;
	for (let i = 1; i < line.length; i++) {
		const ax = (line[i - 1][0] - p[0]) * k * M;
		const ay = (line[i - 1][1] - p[1]) * M;
		const dx = (line[i][0] - p[0]) * k * M - ax;
		const dy = (line[i][1] - p[1]) * M - ay;
		const l2 = dx * dx + dy * dy;
		const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
		const off = Math.hypot(ax + t * dx, ay + t * dy);
		const len = Math.sqrt(l2);
		if (off < best.off) best = { off, along: along + t * len, index: i - 1 };
		along += len;
	}
	return best;
}

export type BBox = [number, number, number, number];
export function bounds(line: Pt[]): BBox {
	const b: BBox = [180, 90, -180, -90];
	for (const [x, y] of line) {
		b[0] = Math.min(b[0], x);
		b[1] = Math.min(b[1], y);
		b[2] = Math.max(b[2], x);
		b[3] = Math.max(b[3], y);
	}
	return b;
}
export const overlaps = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function inside(p: Pt, ring: number[][]): boolean {
	let r = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) r = !r;
	}
	return r;
}

// Tile maths
export const tileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
export const tileY = (lat: number, z: number) =>
	((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2) * 2 ** z;
export const tileLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
export const tileLat = (y: number, z: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / rad;
export function tilesIn(b: BBox, z: number): [number, number, number][] {
	const out: [number, number, number][] = [];
	const n = 2 ** z - 1;
	const clamp = (v: number) => Math.max(0, Math.min(n, Math.floor(v)));
	for (let x = clamp(tileX(b[0], z)); x <= clamp(tileX(b[2], z)); x++)
		for (let y = clamp(tileY(b[3], z)); y <= clamp(tileY(b[1], z)); y++) out.push([z, x, y]);
	return out;
}

// Text
export const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 1e5 ? 1 : 0)} km`);
export const metres = (m: number) => `${Math.round(m).toLocaleString('en')} m`;
export function duration(min: number): string {
	const t = Math.round(min / 5) * 5 || Math.round(min);
	const h = Math.floor(t / 60);
	return h ? `${h} h${t % 60 ? ` ${t % 60} min` : ''}` : `${t} min`;
}
export const megabytes = (b: number) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
