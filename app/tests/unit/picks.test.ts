import { expect, test } from 'vitest';
import { around, edges, holds, includes, inSight, nearby, NOWHERE, reaches, share, townBox, type Picks } from '../../src/lib/picks.ts';
import { dist, tileX, tileY, type BBox } from '../../src/lib/geo.ts';
import type { Hit, Region } from '../../src/lib/regions.ts';

const square = (id: string, [w, s, e, n]: BBox) =>
	({ id, name: id, bbox: [w, s, e, n], routes: 1, outline: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } }) as unknown as Region;
const tyrol = square('tyrol', [10, 45.7, 13, 47.8]);
const madrid = square('madrid', [-4.6, 39.9, -3, 41.2]);
const regions = [tyrol, madrid];
const innsbruck = { name: 'Innsbruck', at: [11.39, 47.26] as [number, number], km: 20 };
const trail = (region: string, b: BBox) => ({ region, b }) as Hit;
const close = trail('tyrol', [11.4, 47.2, 11.5, 47.3]);
const distant = trail('tyrol', [10.2, 46, 10.3, 46.1]);

test('a picked region keeps all of its trails, a picked town only the ones that come near', () => {
	const whole: Picks = { regions: ['tyrol'], towns: [] };
	const town: Picks = { regions: [], towns: [innsbruck] };
	expect([close, distant].map((h) => holds(whole, h))).toEqual([true, true]);
	expect([close, distant].map((h) => holds(town, h))).toEqual([true, false]);
	expect(holds(whole, trail('madrid', madrid.bbox))).toBe(false);
	expect(regions.map((r) => reaches(town, r))).toEqual([true, false]);
	expect(regions.map((r) => reaches(whole, r))).toEqual([true, false]);
});

test('the map filter follows the same choice as the list', () => {
	expect(nearby(NOWHERE, tyrol)).toBeNull();
	expect(nearby({ regions: ['tyrol'], towns: [innsbruck] }, tyrol)).toBeNull();
	const filter = nearby({ regions: [], towns: [innsbruck] }, tyrol) as unknown[];
	expect(filter).toHaveLength(2);
	expect(JSON.stringify(filter[1])).toContain('20000');
	expect(nearby({ regions: [], towns: [innsbruck] }, madrid)).toEqual(['any']); // nothing here
});

test('taps count only inside the picked areas', () => {
	const p: Picks = { regions: ['madrid'], towns: [innsbruck] };
	expect(includes(p, regions, [11.4, 47.3])).toBe(true);
	expect(includes(p, regions, [-3.7, 40.4])).toBe(true);
	expect(includes(p, regions, [10.5, 46])).toBe(false);
});

test('picture tiles are kept, cut or skipped by how much of them a town reaches', () => {
	const at = (z: number, lon = innsbruck.at[0], lat = innsbruck.at[1]) => [z, Math.floor(tileX(lon, z)), Math.floor(tileY(lat, z))] as const;
	expect(share([innsbruck], ...at(14))).toBe('all');
	expect(share([innsbruck], ...at(7))).toBe('part');
	expect(share([innsbruck], ...at(12, 12.5, 47.26))).toBe('none');
});

test('the box, the edge and the sight of a town agree with its distance', () => {
	const b = townBox(innsbruck);
	expect(dist(innsbruck.at, [innsbruck.at[0], b[3]])).toBeCloseTo(20_000, -2);
	expect(dist(innsbruck.at, [b[2], innsbruck.at[1]])).toBeCloseTo(20_000, -2);
	const p: Picks = { regions: ['madrid'], towns: [innsbruck] };
	const [circle, outline] = edges(p, regions);
	for (const c of circle) expect(dist(innsbruck.at, c)).toBeCloseTo(20_000, -2);
	expect(outline).toHaveLength(5);
	expect(inSight(p, regions, [11, 47, 12, 48])).toBe(true);
	expect(inSight(p, regions, [2, 48, 3, 49])).toBe(false);
	const all = around(p, regions)!;
	expect(all[0]).toBe(-4.6);
	expect(all[3]).toBe(b[3]);
	expect(around(NOWHERE, regions)).toBeNull();
});
