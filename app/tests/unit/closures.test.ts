import { afterEach, expect, test, vi } from 'vitest';
import { areaNotices, shared, swissClosures } from '../../src/lib/closures.ts';
import { effort } from '../../src/lib/effort.ts';
import type { Pt } from '../../src/lib/geo.ts';

const trail: Pt[][] = [[[7.9, 46.6], [7.91, 46.6], [7.92, 46.6]]];
const row = (type: string, title: string, coordinates: Pt[]) => ({
	geometry: { type: 'LineString', coordinates },
	properties: { sperrungen_type: type, title_en: title, duration_en: 'until early summer 2027', reason_en: 'Storm damage', abstract_en: 'Do not enter!', url1_link_en: null }
});
afterEach(() => vi.unstubAllGlobals());

test('effort follows the park service steps', () => {
	expect(effort(1609.344, 304.8)).toBe('Easy'); // 1 mile, 1000 ft: 45
	expect(effort(8046.72, 304.8)).toBe('Moderately strenuous'); // 5 miles, 1000 ft: 100
	expect(effort(3000, 0)).toBe('Easy');
	expect(effort(40000, 3000)).toBe('Very strenuous');
});
test('a closure counts along the trail, not where it only crosses', () => {
	expect(shared([[7.905, 46.6001], [7.91, 46.6001]], trail)).toBeGreaterThan(350);
	expect(shared([[7.905, 46.59], [7.905, 46.61]], trail)).toBeLessThan(60);
});
test('lists closed stretches on the trail, and leaves out detours and other paths', async () => {
	const results = [row('closed_way', 'On it', [[7.9, 46.6], [7.91, 46.6]]), row('detour', 'Way round', [[7.9, 46.6], [7.91, 46.6]]), row('closed_way', 'Elsewhere', [[7.9, 46.61], [7.91, 46.61]])];
	vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ results })));
	const got = await swissClosures(trail);
	expect(got?.map((n) => n.title)).toEqual(['Closed: On it']);
	expect(got![0].text).toBe('Until early summer 2027. Storm damage. Do not enter.');
	expect(await swissClosures([[[2.6, 48.4], [2.7, 48.4]]])).toBeNull();
});
test('area notices show only there, and stop when they run out', () => {
	const forest: Pt[][] = [[[2.6, 48.4], [2.61, 48.4]]];
	expect(areaNotices(forest, '2027-03-12')).toHaveLength(1);
	expect(areaNotices(forest, '2027-11-01')).toHaveLength(0);
	expect(areaNotices(trail, '2027-03-12')).toHaveLength(0);
});
