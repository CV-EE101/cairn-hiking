import { describe, expect, it } from 'vitest';
import { climb, decode, destination, dist, nearest, resample, tilesIn, walkingMinutes, type Pt } from '#lib/geo.ts';

describe('walking time', () => {
	it('matches the worked example in the plan: 6 km with 900 m of climb is 3 h 45', () => {
		expect(walkingMinutes(6000, 900, 0)).toBe(225);
	});
	it('counts descent at 500 m an hour', () => {
		expect(walkingMinutes(4000, 0, 1000)).toBe(150);
	});
});

describe('climb', () => {
	it('adds up a hill and ignores small bumps', () => {
		const h = Array.from({ length: 200 }, (_, i) => 1000 + (i < 100 ? i * 5 : (200 - i) * 5) + (i % 2));
		const c = climb(h);
		expect(c.up).toBeGreaterThan(480);
		expect(c.up).toBeLessThan(505);
		expect(Math.abs(c.up - c.down)).toBeLessThan(12);
	});
	it('is zero on flat ground with noise', () => {
		expect(climb(Array.from({ length: 100 }, (_, i) => 500 + (i % 3)))).toEqual({ up: expect.closeTo(0, 0), down: expect.closeTo(0, 0) });
	});
});

describe('lines', () => {
	it('decodes the standard polyline example', () => {
		expect(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
			[38.5, -120.2],
			[40.7, -120.95],
			[43.252, -126.453]
		]);
	});
	it('goes a set distance and measures it back', () => {
		const a: Pt = [11.4, 47.2];
		expect(dist(a, destination(a, 70, 5000))).toBeCloseTo(5000, -1);
	});
	it('resamples evenly and keeps the ends', () => {
		const line: Pt[] = [[11, 47], [11.01, 47], [11.01, 47.01]];
		const r = resample(line, 25);
		expect(r.pts[0].slice(0, 2)).toEqual([11, 47]);
		expect(r.pts.at(-1)![0]).toBeCloseTo(11.01, 8);
		expect(r.pts.at(-1)![1]).toBeCloseTo(47.01, 8);
		expect(r.d[1]).toBeCloseTo(25, 0);
	});
	it('finds how far off a line a point is', () => {
		const n = nearest([[11, 47], [11.02, 47]], [11.01, 47.001]);
		expect(n.off).toBeCloseTo(111, 0);
		expect(n.along).toBeCloseTo(758, 0);
	});
	it('counts tiles for a 50 km box close to the plan', () => {
		const n = Array.from({ length: 15 }, (_, z) => tilesIn([11, 46.8, 11.66, 47.25], z).length).reduce((a, b) => a + b);
		expect(n).toBeGreaterThan(1100);
		expect(n).toBeLessThan(1700);
	});
});
