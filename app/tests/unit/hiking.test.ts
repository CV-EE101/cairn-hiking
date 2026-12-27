import { expect, it, vi } from 'vitest';
vi.mock('../../src/lib/regions.ts', () => ({}));
vi.mock('../../src/lib/source.ts', () => ({}));
import { choose, tilesAlong } from '../../src/lib/along.ts';
import type { Trail } from '../../src/lib/db.ts';
import { difficulty } from '../../src/lib/effort.ts';
import { emergencyNumber, lineLength, progress, type Pt } from '../../src/lib/geo.ts';
import { spread } from '../../src/lib/live.ts';
import { allHikes, covered, daysAgo, totals } from '../../src/lib/log.ts';
import { trailColor } from '../../src/lib/style.ts';
import type { Hit } from '../../src/lib/regions.ts';

const measured = (line: Pt[]) => line.map((_, i) => lineLength(line.slice(0, i + 1)));

it('a loop starts at its start, not at its end', () => {
	const loop: Pt[] = [[11, 47], [11.01, 47], [11.01, 47.01], [11, 47.01], [11, 47]];
	const d = measured(loop);
	expect(progress(loop, d, [11, 47], 0).along).toBeLessThan(5);
	expect(progress(loop, d, [11, 47], d[4] - 100).along).toBeGreaterThan(d[4] - 5);
});
it('on the way back of an out-and-back trail the distance keeps growing', () => {
	const out: Pt[] = Array.from({ length: 11 }, (_, i) => [11 + i * 0.001, 47]);
	const line = [...out, ...out.slice(0, -1).reverse()];
	const d = measured(line);
	let last = 0;
	for (const p of line) {
		const n = progress(line, d, p, last);
		expect(n.along).toBeGreaterThanOrEqual(last - 1);
		last = n.along;
	}
	expect(last).toBeGreaterThan(d.at(-1)! - 5);
});
it('keeps only the parking nearest to each end, and everything else on the way in order', () => {
	const line: Pt[] = [[11, 47], [11.05, 47]];
	const at = (lon: number, off = 0.0005): Pt => [lon, 47 + off];
	const s = choose(
		[
			{ kind: 'hut', name: 'Late', at: at(11.04) },
			{ kind: 'water', name: '', at: at(11.01) },
			{ kind: 'hut', name: 'Far away', at: at(11.02, 0.01) },
			{ kind: 'parking', name: 'Best', at: at(11.0005) },
			{ kind: 'parking', name: 'Second', at: at(11.003) },
			{ kind: 'parking', name: 'Middle', at: at(11.025) }
		],
		[line]
	);
	expect(s.map((v) => v.name)).toEqual(['Best', '', 'Late']);
});
it('finds every tile a line passes', () => {
	expect(tilesAlong([[[11, 47], [11.2, 47]]], 13, 100).size).toBeGreaterThanOrEqual(5);
});
it('sorts trails into four levels by grade, or by effort without one', () => {
	expect(difficulty({ g: 1, l: 30000, up: 2000 })).toBe(0);
	expect(difficulty({ g: 6, l: 1000, up: 10 })).toBe(3);
	expect(difficulty({ g: 0, l: 3000, up: 50 })).toBe(0);
	expect(difficulty({ g: 0, l: 20000, up: 1500 })).toBe(3);
});
it('colours trails without naming an empty group, which the map would refuse', () => {
	const hits = [{ id: 1, region: 'a', g: 1 }, { id: 2, region: 'a', g: 0, l: 1000, up: 1 }] as Hit[];
	expect(trailColor('difficulty', hits, new Set(), new Set())).toEqual(['match', ['get', 'id'], [1, 2], '#2b8a3e', '#e8590c']);
	expect(trailColor('mine', hits, new Set(), new Set())).toBe('#94a3b8');
	expect(trailColor('mine', hits, new Set(['region:a:2']), new Set(['region:a:2']))).toEqual(['match', ['get', 'id'], [2], '#2b8a3e', '#94a3b8']);
});
it('counts recorded and logged hikes together', () => {
	const own = [{ key: 'own:1', name: 'R', kind: 'recorded', created: 0, stats: { length: 500, up: 5 } }, { key: 'own:2', kind: 'drawn', stats: {} }] as unknown as Trail[];
	const all = allHikes([{ id: 'x', key: 'region:a:1', name: 'L', date: '2026-05-01', length: 1000, up: 10 }], own);
	expect(all.map((h) => h.name)).toEqual(['L', 'R']);
	expect(totals(all)).toEqual({ count: 2, length: 1500, up: 15 });
	expect(daysAgo('2026-05-01', '2026-05-31')).toBe(30);
});
it('knows when a track covers a trail', () => {
	const trail: Pt[] = [[11, 47], [11.02, 47]];
	expect(covered([[11, 47.0001], [11.02, 47.0001]], [trail])).toBe(1);
	expect(covered([[11, 47], [11.01, 47]], [trail])).toBeLessThan(0.6);
});
it('spreads photos along the trail', () => {
	const photos = [0, 1, 2, 3, 500, 1000].map((along) => ({ along }));
	expect(spread(photos, 1000, 3).map((p) => p.along)).toEqual([3, 500, 1000]);
});
it('names an emergency number only where it is certain', () => {
	expect(emergencyNumber([-4.05, 40.75])).toBe('112');
	expect(emergencyNumber([24.85, 57.15])).toBe('112');
	expect(emergencyNumber([-122.3, 38.3])).toBe('911');
	expect(emergencyNumber([10.2, 36.8])).toBeNull();
	expect(emergencyNumber([86.9, 27.9])).toBeNull();
});
