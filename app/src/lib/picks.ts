/** The areas someone chose to see trails in. With none chosen, trails show wherever the map is looking. */
import type { ExpressionSpecification } from 'maplibre-gl';
import { destination, dist, overlaps, tileLat, tileLon, type BBox, type Pt } from './geo.ts';
import { covers, polygons, type Hit, type Region } from './regions.ts';

/** A circle around a town, a mountain or any other place. */
export type Town = { name: string; at: [number, number]; km: number };
export type Picks = { regions: string[]; towns: Town[] };
export const NOWHERE: Picks = { regions: [], towns: [] };
export const RADII = [5, 10, 20, 50, 100];

export const any = (p: Picks) => p.regions.length + p.towns.length > 0;

const closest = (at: Pt, b: BBox): Pt => [Math.max(b[0], Math.min(b[2], at[0])), Math.max(b[1], Math.min(b[3], at[1]))];
/** True when some part of a box lies within the town's circle. */
const touches = (t: Town, b: BBox) => dist(t.at, closest(t.at, b)) <= t.km * 1000;

/** Trails that belong to a picked region, or that come near a picked town. */
export const holds = (p: Picks, h: Hit) => p.regions.includes(h.region) || p.towns.some((t) => touches(t, h.b));
/** Regions with trails to show. */
export const reaches = (p: Picks, r: Region) => p.regions.includes(r.id) || p.towns.some((t) => touches(t, r.bbox));
/** True when a tap at this point is inside a picked area. */
export const includes = (p: Picks, regions: Region[], at: Pt) =>
	p.towns.some((t) => dist(t.at, at) <= t.km * 1000) || regions.some((r) => p.regions.includes(r.id) && covers(r, at));

/** Map filter that keeps what lies near the picked towns. null when the whole region is wanted. */
export function nearby(p: Picks, r: Region): ExpressionSpecification | null {
	if (!any(p) || p.regions.includes(r.id)) return null;
	return ['any', ...p.towns.filter((t) => touches(t, r.bbox)).map((t) => ['<=', ['distance', { type: 'Point', coordinates: t.at }], t.km * 1000])] as ExpressionSpecification;
}

/** How much of a map tile lies in the picked circles. */
export function share(towns: Town[], z: number, x: number, y: number): 'all' | 'part' | 'none' {
	const b: BBox = [tileLon(x, z), tileLat(y + 1, z), tileLon(x + 1, z), tileLat(y, z)];
	const near = towns.filter((t) => touches(t, b));
	if (!near.length) return 'none';
	const corners: Pt[] = [[b[0], b[1]], [b[0], b[3]], [b[2], b[1]], [b[2], b[3]]];
	return near.some((t) => corners.every((c) => dist(t.at, c) <= t.km * 1000)) ? 'all' : 'part';
}

export function townBox({ at, km }: Town): BBox {
	const dy = km / 111.195;
	const dx = dy / Math.cos((at[1] * Math.PI) / 180);
	return [at[0] - dx, at[1] - dy, at[0] + dx, at[1] + dy];
}
/** True when any picked area is on screen. */
export const inSight = (p: Picks, regions: Region[], view: BBox) =>
	p.towns.some((t) => overlaps(townBox(t), view)) || regions.some((r) => p.regions.includes(r.id) && overlaps(r.bbox, view));
/** The box around everything picked. */
export function around(p: Picks, regions: Region[]): BBox | null {
	const boxes = [...p.towns.map(townBox), ...regions.filter((r) => p.regions.includes(r.id)).map((r) => r.bbox)];
	return boxes.length ? boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]) : null;
}

/** The edges of the picked areas, to draw on the map. */
export function edges(p: Picks, regions: Region[]): Pt[][] {
	const circles = p.towns.map((t) => Array.from({ length: 73 }, (_, i) => destination(t.at, i * 5, t.km * 1000)));
	const outlines = regions.filter((r) => p.regions.includes(r.id)).flatMap((r) => polygons(r).map((poly) => poly[0] as Pt[]));
	return [...circles, ...outlines];
}
