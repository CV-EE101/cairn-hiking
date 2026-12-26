import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from 'maplibre-gl';
import { expect, test, vi } from 'vitest';
import type { Region } from '../../src/lib/regions.ts';

const base: StyleSpecification = {
	version: 8,
	sprite: 'https://example.org/sprites/a/b',
	glyphs: 'https://example.org/fonts/{fontstack}/{range}.pbf',
	sources: { openmaptiles: { type: 'vector', url: 'https://example.org/planet' } },
	layers: [
		{ id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
		{ id: 'wetland', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', paint: { 'fill-opacity': 0.8, 'fill-pattern': 'wetland_bg_11' } },
		{ id: 'towns', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'] } }
	]
};
vi.mock('../../src/lib/source.ts', () => ({ baseStyle: async () => base }));
const { buildStyle, GROUND, trailStyle } = await import('../../src/lib/style.ts');

// The map skips this check to open faster, so a mistake in the style would only show as something missing.
test('the map style and the style of a region hold no mistakes', async () => {
	const style = await buildStyle();
	const { id, source, lines, marks } = trailStyle({ id: 'tyrol', bbox: [10, 46, 13, 48] } as Region);
	const all = { ...style, terrain: GROUND, sources: { ...style.sources, [id]: source }, layers: [...style.layers, ...lines, ...marks] };
	expect(validateStyleMin(all).map((e) => e.message)).toEqual([]);
	expect(new Set(all.layers.map((l) => l.id)).size).toBe(all.layers.length);
});

test('patterns are drawn as plain colours', async () => {
	const wetland = (await buildStyle()).layers.find((l) => l.id === 'wetland')!;
	expect(wetland.paint).toEqual({ 'fill-opacity': 0.8, 'fill-color': 'rgb(211, 215, 175)', 'fill-antialias': false });
});
