import { describe, expect, it } from 'vitest';
import { dist, type Pt } from '#lib/geo.ts';
import type { Edge } from '#lib/regions.ts';
import { routeOver } from '#lib/router.ts';

function encode(line: Pt[]): string {
	let out = '';
	const prev = [0, 0];
	for (const p of line)
		for (const k of [0, 1] as const) {
			const v = Math.round(p[k] * 1e5);
			let d = v - prev[k];
			prev[k] = v;
			d = d < 0 ? ~(d << 1) : d << 1;
			while (d >= 32) {
				out += String.fromCharCode((32 | (d & 31)) + 63);
				d >>= 5;
			}
			out += String.fromCharCode(d + 63);
		}
	return out;
}
const A: Pt = [11, 47];
const B: Pt = [11.02, 47];
const C: Pt = [11.02, 47.02];
const D: Pt = [11, 47.02];
const edge = (a: number, b: number, line: Pt[], grade = 1): Edge => [a, b, Math.round(dist(line[0], line.at(-1)!)), 0, 0, grade, 0, encode(line)];
// A square; the direct side from A to D is graded T5.
const square = [edge(1, 2, [A, B]), edge(2, 3, [B, C]), edge(3, 4, [C, D]), edge(4, 1, [D, A], 5)];

describe('offline router', () => {
	it('takes the short side when its grade is allowed', () => {
		const r = routeOver(square, A, D, 6)!;
		expect(r.length).toBe(2);
	});
	it('goes round when the short side is too hard', () => {
		const r = routeOver(square, A, D, 3)!;
		expect(r).toHaveLength(4);
		expect(r[1][0]).toBeCloseTo(B[0], 4);
	});
	it('starts and ends part-way along a path', () => {
		const r = routeOver(square, [11.01, 47.0005], [11.0201, 47.01], 3)!;
		expect(r[0][0]).toBeCloseTo(11.01, 4);
		expect(r.at(-1)![1]).toBeCloseTo(47.01, 4);
		expect(r).toHaveLength(3);
	});
	it('works both ways along a single path', () => {
		const r = routeOver(square, [11.015, 47], [11.005, 47], 3)!;
		expect(r[0][0]).toBeGreaterThan(r.at(-1)![0]);
	});
	it('says no when nothing is near', () => {
		expect(routeOver(square, [12, 48], D, 6)).toBeNull();
	});
});
