import { services } from './config.ts';
import { db, type Trail } from './db.ts';
import { decode, dist, inside, overlaps, tileLat, tileLon, type BBox, type Pt } from './geo.ts';
import { getJson } from './source.ts';
import { measure } from './terrain.ts';

export type Region = {
	id: string;
	name: string;
	built: string;
	extract: string;
	bbox: BBox;
	outline: { type: 'Polygon' | 'MultiPolygon'; coordinates: any };
	routes: number;
	peaks: number;
	detail: string[];
	net: string[];
	credit: string;
};
/** One line of a region's search file. */
export type Hit = {
	id: number;
	region: string;
	n: string;
	r: string;
	nw: string;
	l: number;
	up: number;
	dn: number;
	hi: number;
	lo: number;
	g: number;
	lp: number;
	h: number;
	w: number;
	t: number;
	b: BBox;
	s: [number, number];
	c: string;
};
type Detail = {
	p: string[];
	tags: Record<string, string>;
	e: string;
	gs: number;
	missing: number;
	/** Where the trail comes from, when that is not OpenStreetMap: a link and the name of the source. */
	src?: string;
	by?: string;
};
export type Peak = [name: string, ele: number, lon: number, lat: number];

/** Trails joined from named paths carry the first path's id plus this, as set in data/build_region.py. */
const PATH_ID = 1e12;

let regions: Promise<Region[]> | undefined;
export const loadRegions = () =>
	(regions ??= getJson<Region[]>('data/regions.json').then(
		(r) => r ?? [],
		() => {
			regions = undefined;
			return [];
		}
	));

const once = new Map<string, Promise<any>>();
function cached<T>(name: string): Promise<T | null> {
	let p = once.get(name);
	if (!p) {
		p = getJson<T>(name);
		p.catch(() => once.delete(name));
		once.set(name, p);
	}
	return p;
}

export async function loadIndex(region: Region): Promise<Hit[]> {
	const hits = (await cached<Hit[]>(`data/${region.id}/index.json.gz`)) ?? [];
	// Everyone gets the same list, so it is only filled in once.
	if (hits[0] && !hits[0].region) for (const h of hits) h.region = region.id;
	return hits;
}
export const loadPeaks = (id: string) => cached<Peak[]>(`data/${id}/peaks.json.gz`);

export type Edge = [a: number, b: number, len: number, up: number, down: number, grade: number, kind: number, line: string];
export const loadNet = (id: string, cell: string) => cached<Edge[]>(`data/${id}/net/${cell}.json.gz`);

export function polygons(r: Region): number[][][][] {
	return r.outline.type === 'Polygon' ? [r.outline.coordinates] : r.outline.coordinates;
}
export const covers = (r: Region, p: Pt) => polygons(r).some((poly) => inside(p, poly[0]));
/** True when a map view touches the region itself, not just the box around it. */
export function inView(r: Region, v: BBox): boolean {
	if (!overlaps(r.bbox, v)) return false;
	const within = ([x, y]: number[]) => x >= v[0] && x <= v[2] && y >= v[1] && y <= v[3];
	return polygons(r).some((poly) => poly[0].some(within)) || covers(r, [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2]);
}
/** True when a map tile lies entirely inside a full region. */
export function coversTile(r: Region, z: number, x: number, y: number): boolean {
	const b: BBox = [tileLon(x, z), tileLat(y + 1, z), tileLon(x + 1, z), tileLat(y, z)];
	if (!overlaps(b, r.bbox)) return false;
	const mid = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
	return [b[0], mid[0], b[2]].every((lon) => [b[1], mid[1], b[3]].every((lat) => covers(r, [lon, lat])));
}

async function openRegional(region: string, id: number): Promise<Trail | null> {
	const all = await loadRegions();
	const r = all.find((v) => v.id === region);
	if (!r) return null;
	const hit = (await loadIndex(r)).find((h) => h.id === id);
	if (!hit) return null;
	const d = (await cached<Record<string, Detail>>(`data/${region}/detail/${hit.c}.json.gz`))?.[id];
	if (!d) return null;
	return {
		key: `region:${region}:${id}`,
		name: hit.n,
		ref: hit.r,
		kind: 'route',
		parts: d.p.map((s) => decode(s, [1e5, 1e5, 1]) as Pt[]),
		stats: { length: hit.l, up: hit.up, down: hit.dn, hi: hit.hi, lo: hit.lo },
		grade: hit.g,
		graded: d.gs,
		loop: !!hit.lp,
		edited: d.e,
		notes: d.tags.description,
		website: d.tags.website,
		missing: d.missing,
		source: d.src ?? `https://www.openstreetmap.org/${id > PATH_ID ? `way/${id - PATH_ID}` : `relation/${id}`}`,
		by: d.by
	};
}

const GRADE: Record<string, number> = {
	strolling: 1,
	hiking: 1,
	mountain_hiking: 2,
	demanding_mountain_hiking: 3,
	alpine_hiking: 4,
	demanding_alpine_hiking: 5,
	difficult_alpine_hiking: 6
};
const R = 20037508.342789244;
const toLonLat = ([x, y]: number[]): Pt => [
	(x / R) * 180,
	(Math.atan(Math.exp((y / R) * Math.PI)) * 360) / Math.PI - 90
];
const toMercator = ([lon, lat]: Pt) => [
	(lon / 180) * R,
	(Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / Math.PI) * R
];

/** Routes signed on the ground near a point, anywhere in the world. */
export async function signedNear(p: Pt, metres: number): Promise<{ id: number; name: string; ref?: string }[]> {
	const [x, y] = toMercator(p);
	const d = metres / Math.cos((p[1] * Math.PI) / 180);
	const r = await fetch(`${services.routeApi}/list/by_area?bbox=${[x - d, y - d, x + d, y + d].map(Math.round)}&limit=20`);
	if (!r.ok) throw new Error(`Waymarked Trails: ${r.status}`);
	return ((await r.json()).results as any[])
		.filter((v) => v.type === 'relation')
		.map((v) => ({ id: v.id, name: v.name ?? v.ref ?? 'Signed route', ref: v.ref }));
}

async function openSigned(id: number): Promise<Trail | null> {
	const r = await fetch(`${services.routeApi}/details/relation/${id}`);
	if (r.status === 404) return null;
	if (!r.ok) throw new Error(`Waymarked Trails: ${r.status}`);
	const v = await r.json();
	const parts: Pt[][] = [];
	let grade = 0;
	let graded = 0;
	let total = 0;
	const walk = (seg: any) => {
		for (const way of seg.ways ?? []) {
			const line = (way.geometry?.coordinates ?? []).map(toLonLat) as Pt[];
			if (line.length < 2) continue;
			if (way.direction < 0 && parts.length && dist(parts.at(-1)!.at(-1)!, line.at(-1)!) < 5) line.reverse();
			const g = GRADE[way.tags?.sac_scale] ?? 0;
			grade = Math.max(grade, g);
			total += way.length ?? 0;
			if (g) graded += way.length ?? 0;
			const last = parts.at(-1);
			if (last && dist(last.at(-1)!, line[0]) < 5) last.push(...line.slice(1));
			else if (last && dist(last.at(-1)!, line.at(-1)!) < 5) last.push(...line.reverse().slice(1));
			else parts.push(line);
		}
		for (const sub of seg.main ?? []) walk(sub);
		if (!seg.ways && !seg.main && seg.forward) for (const sub of seg.forward) walk(sub);
	};
	walk(v.route ?? {});
	if (!parts.length) return null;
	const first = parts[0][0];
	const last = parts.at(-1)!.at(-1)!;
	return {
		key: `osm:${id}`,
		name: v.name ?? v.tags?.name ?? v.ref ?? 'Signed route',
		ref: v.ref,
		kind: 'route',
		parts,
		stats: await measure(parts),
		grade,
		graded: total ? graded / total : 0,
		loop: parts.length === 1 && dist(first, last) < 60,
		notes: v.tags?.description,
		website: v.tags?.website ?? v.tags?.url,
		source: `https://www.openstreetmap.org/relation/${id}`
	};
}

/** Open any trail by its key. Saved copies win only when the original cannot be reached. */
export async function openTrail(key: string): Promise<Trail | null> {
	const own = await (await db).get('trails', key);
	if (key.startsWith('own:')) return own ?? null;
	try {
		const [kind, a, b] = key.split(':');
		const t = kind === 'region' ? await openRegional(a, +b) : await openSigned(+a);
		return t ?? own ?? null;
	} catch (e) {
		if (own) return own;
		throw e;
	}
}
