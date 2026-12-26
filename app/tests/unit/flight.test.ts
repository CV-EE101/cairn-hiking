import { expect, test } from 'vitest';
import { plan } from '../../src/lib/flight.ts';

const trail = (metres: number) => {
	const n = Math.ceil(metres / 25);
	const pts = Array.from({ length: n + 1 }, (_, i) => [11 + (i * 25) / 75000, 47 + Math.sin(i / 40) * 0.002] as [number, number]);
	const d = pts.map((_, i) => i * 25);
	return { pts, d, total: d[n] };
};

test('a walk-through covers the whole trail without going backwards', () => {
	const t = trail(8000);
	const f = plan(t);
	expect(f.zoom).toBe(14);
	expect(f.poses[0].i).toBe(0);
	expect(f.poses.at(-1)!.i).toBe(t.pts.length - 1);
	expect(f.poses.every((p, k) => !k || p.i >= f.poses[k - 1].i)).toBe(true);
	expect(f.poses.every((p) => Number.isFinite(p.brg))).toBe(true);
});
test('very long trails are flown higher, so the ground does not rush past', () => {
	const f = plan(trail(400_000));
	expect(f.seconds).toBe(180);
	expect(f.zoom).toBeLessThan(11);
	expect(f.zoom).toBeGreaterThanOrEqual(10);
});
