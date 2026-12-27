/** What lies along a trail: huts, shelters, water, parking and bus or train stops, from the region's own map files. */
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { TRAILS_MAX } from './config.ts';
import type { Trail } from './db.ts';
import { bounds, dist, nearest, overlaps, resample, tileX, tileY, type Pt } from './geo.ts';
import { loadIndex, loadRegions, type Hit } from './regions.ts';
import { get } from './source.ts';

export type Kind = 'hut' | 'shelter' | 'water' | 'parking' | 'stop';
export const KINDS: Record<Kind, string> = { hut: 'Hut', shelter: 'Shelter', water: 'Drinking water', parking: 'Parking', stop: 'Bus or train stop' };
export type Stop = { kind: Kind; name: string; at: Pt; off: number; along: number };
/** How far from the trail each kind still counts, in metres. */
const REACH: Record<Kind, number> = { hut: 200, shelter: 150, water: 150, parking: 500, stop: 800 };
/** Longer trails would take hundreds of files. */
const MOST_TILES = 80;

/** The map tiles a line passes, with the ones it comes within `reach` metres of. */
export function tilesAlong(parts: Pt[][], z: number, reach: number): Set<string> {
	const out = new Set<string>();
	for (const part of parts)
		for (const p of resample(part, 400).pts) {
			const dy = reach / 111195;
			const dx = dy / Math.cos((p[1] * Math.PI) / 180);
			for (const x of [p[0] - dx, p[0] + dx]) for (const y of [p[1] - dy, p[1] + dy]) out.add(`${Math.floor(tileX(x, z))}/${Math.floor(tileY(y, z))}`);
		}
	return out;
}

/** Keeps what is worth stopping for: everything on the way, but only the parking and stops nearest to either end. */
export function choose(found: Omit<Stop, 'off' | 'along'>[], parts: Pt[][]): Stop[] {
	const line = parts.flat();
	const ends = [line[0], line.at(-1)!];
	const near = found.map((s) => ({ ...s, ...nearest(line, s.at) })).filter((s) => s.off <= REACH[s.kind]);
	const out = near.filter((s) => s.kind !== 'parking' && s.kind !== 'stop');
	for (const kind of ['parking', 'stop'] as const)
		for (const end of ends) {
			const best = near.filter((s) => s.kind === kind && dist(s.at, end) <= REACH[kind] * 2).sort((a, b) => dist(a.at, end) - dist(b.at, end))[0];
			if (best && !out.includes(best)) out.push(best);
		}
	return out.map(({ kind, name, at, off, along }) => ({ kind, name, at, off, along })).sort((a, b) => a.along - b.along);
}

/** null when the trail lies outside the built regions or is too long to look along. */
export async function stopsAlong(t: Pick<Trail, 'parts'>): Promise<Stop[] | null> {
	const box = bounds(t.parts.flat());
	const regions = (await loadRegions()).filter((r) => overlaps(r.bbox, box));
	const tiles = tilesAlong(t.parts, TRAILS_MAX, REACH.stop);
	if (!regions.length || tiles.size > MOST_TILES) return null;
	const found = new Map<string, Omit<Stop, 'off' | 'along'>>();
	const queue = regions.flatMap((r) => [...tiles].map((xy) => ({ r, xy })));
	let failed = 0;
	const total = queue.length;
	await Promise.all(
		Array.from({ length: 6 }, async () => {
			for (let q = queue.shift(); q; q = queue.shift()) {
				const bytes = await get(`trails/${q.r.id}/${TRAILS_MAX}/${q.xy}`).catch(() => (failed++, null));
				const layer = bytes && new VectorTile(new PbfReader(new Uint8Array(bytes))).layers.pois;
				if (!layer) continue;
				const [x, y] = q.xy.split('/').map(Number);
				for (let i = 0; i < layer.length; i++) {
					const f = layer.feature(i);
					const g = f.toGeoJSON(x, y, TRAILS_MAX).geometry;
					const kind = f.properties.k as Kind;
					if (g.type === 'Point' && kind in KINDS) found.set(String(f.properties.id), { kind, name: String(f.properties.name ?? ''), at: [g.coordinates[0], g.coordinates[1]] });
				}
			}
		})
	);
	if (failed === total) throw new Error('Nothing could be loaded');
	return choose([...found.values()], t.parts);
}

/** Other trails that start close to where this one starts, nearest first. */
export async function trailsNear(t: Trail, reach = 5000, most = 6): Promise<{ hit: Hit; away: number }[]> {
	const from = t.parts[0][0];
	const d = reach / 111195;
	const box: [number, number, number, number] = [from[0] - d * 2, from[1] - d, from[0] + d * 2, from[1] + d];
	const lists = await Promise.all((await loadRegions()).filter((r) => overlaps(r.bbox, box)).map((r) => loadIndex(r).catch(() => [])));
	return lists
		.flat()
		.filter((h) => `region:${h.region}:${h.id}` !== t.key && h.n !== t.name)
		.map((hit) => ({ hit, away: dist(from, hit.s) }))
		.filter((v) => v.away <= reach)
		.sort((a, b) => a.away - b.away)
		.slice(0, most);
}
