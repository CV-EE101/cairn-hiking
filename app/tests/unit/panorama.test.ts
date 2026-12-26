import { describe, expect, it } from 'vitest';
import { destination, dist, tileLat, tileLon, type Pt } from '#lib/geo.ts';
import { sightAngle, skyline, tilesAround, visiblePeaks } from '#lib/panorama.ts';

const at: Pt = [11, 47];
/** Flat ground with one round hill. */
const onMap = (f: (lon: number, lat: number) => number) => (x: number, y: number) => f(tileLon(x, 0), tileLat(y, 0));
const hill = (centre: Pt, height: number, radius: number) => onMap((lon, lat) => Math.max(0, height * (1 - dist([lon, lat], centre) / radius)));

describe('sight lines', () => {
	it('hides about 680 m of a mountain at 100 km', () => {
		// The height at which a target 100 km away is exactly level with the eye.
		expect(-Math.tan(sightAngle(0, 0, 100_000)) * 100_000).toBeCloseTo(683, 0);
	});
	it('draws a hill in the right direction', () => {
		const top = destination(at, 90, 8000);
		const bands = skyline(at, 2, 360, hill(top, 1000, 2000));
		const line = Array.from({ length: 360 }, (_, i) => Math.max(...bands.map((b) => b[i])));
		expect(line.indexOf(Math.max(...line))).toBeGreaterThanOrEqual(89);
		expect(line.indexOf(Math.max(...line))).toBeLessThanOrEqual(91);
		expect(Math.max(...line)).toBeCloseTo(Math.atan(998 / 8000), 2);
	});
	it('names a peak in front and leaves out the one hidden behind it', () => {
		const near = destination(at, 90, 8000);
		const far = destination(at, 90, 30_000);
		const north = destination(at, 0, 30_000);
		const h = hill(near, 1000, 2000);
		const seen = visiblePeaks(at, 2, [['Near', 1000, near[0], near[1]], ['Hidden', 1500, far[0], far[1]], ['North', 1500, north[0], north[1]]], h).map((p) => p.name);
		expect(seen).toEqual(['Near', 'North']);
	});
	it('leaves out peaks below the curve of the Earth', () => {
		const far = destination(at, 200, 150_000);
		expect(visiblePeaks(at, 2, [['Low', 1200, far[0], far[1]]], () => 0)).toEqual([]);
		expect(visiblePeaks(at, 2, [['High', 2500, far[0], far[1]]], () => 0)).toHaveLength(1);
	});
	it('needs about as many tiles as the plan says', () => {
		const n = tilesAround([11.4, 47.2]).length;
		expect(n).toBeGreaterThan(45);
		expect(n).toBeLessThan(110);
	});
});

it('gives the same peaks with and without the skyline shortcut', () => {
	const rough = (lon: number, lat: number) => 900 + 700 * Math.sin(lon * 60) * Math.cos(lat * 80) + 300 * Math.sin(lon * 311 + lat * 197);
	const peaks = Array.from({ length: 400 }, (_, i) => {
		const p = destination(at, (i * 137.5) % 360, 1000 + i * 180);
		return [`${i}`, Math.round(rough(p[0], p[1]) + 40), p[0], p[1]] as [string, number, number, number];
	});
	const eye = rough(at[0], at[1]) + 900;
	const slow = visiblePeaks(at, eye, peaks, onMap(rough)).map((p) => p.name);
	const fast = visiblePeaks(at, eye, peaks, onMap(rough), skyline(at, eye, 3600, onMap(rough))).map((p) => p.name);
	expect(slow.length).toBeGreaterThan(5);
	expect(fast).toEqual(slow);
});
