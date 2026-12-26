import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { BASE_MAX, GRADES, TERRAIN_MAX, TRAILS_MAX } from './config.ts';
import type { Region } from './regions.ts';
import { getJson } from './source.ts';

export type Look = {
	satellite: boolean;
	contours: boolean;
	hillshade: boolean;
	slope: boolean;
	signed: boolean;
	three: boolean;
};
export const DEFAULT_LOOK: Look = {
	satellite: false,
	contours: true,
	hillshade: true,
	slope: false,
	signed: true,
	three: false
};

const gradeColor = [
	'match',
	['get', 'g'],
	...GRADES.flatMap((g, i) => (i ? [i, g.color] : [])),
	GRADES[0].color
] as unknown as ExpressionSpecification;

const OSM = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
const HORN = '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>';

export async function buildStyle(regions: Region[], demUrl: string, contourUrl: string): Promise<StyleSpecification> {
	const base = await getJson<StyleSpecification>('base/style.json');
	if (!base) throw new Error('The base map style could not be loaded.');
	const sprite = new URL(base.sprite as string).pathname.slice(1);
	const mapSource = Object.entries(base.sources).find(([, s]) => s.type === 'vector')![0];
	const vis = (on: boolean) => ({ visibility: on ? ('visible' as const) : ('none' as const) });

	const sources: StyleSpecification['sources'] = {
		[mapSource]: {
			type: 'vector',
			tiles: ['cairn://map/{z}/{x}/{y}'],
			maxzoom: BASE_MAX,
			attribution: `<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> ${OSM}`
		},
		imagery: { type: 'raster', tiles: ['cairn://imagery/{z}/{x}/{y}'], tileSize: 512, maxzoom: 17, attribution: HORN },
		dem: { type: 'raster-dem', tiles: [demUrl], tileSize: 512, maxzoom: TERRAIN_MAX, encoding: 'terrarium', attribution: HORN },
		relief: { type: 'raster-dem', tiles: [demUrl], tileSize: 512, maxzoom: TERRAIN_MAX, encoding: 'terrarium' },
		contours: { type: 'vector', tiles: [contourUrl], maxzoom: 15 },
		slope: { type: 'raster', tiles: ['cairn://slope/{z}/{x}/{y}'], tileSize: 512, minzoom: 9, maxzoom: TERRAIN_MAX },
		signed: {
			type: 'raster',
			tiles: ['cairn://signed/{z}/{x}/{y}'],
			tileSize: 256,
			maxzoom: 17,
			attribution: '<a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>'
		},
		selected: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
		draft: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
		track: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
		dot: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
	};

	const labels = base.layers.filter((l) => l.type === 'symbol');
	const ground = base.layers.filter((l) => l.type !== 'symbol' && l.type !== 'fill-extrusion' && l.type !== 'raster');
	const font = ['Noto Sans Regular'];
	const bold = ['Noto Sans Bold'];
	const line = (id: string, source: string, color: string, width: number, extra = {}): LayerSpecification[] => [
		{
			id: `${id}-casing`,
			type: 'line',
			source,
			filter: ['==', ['geometry-type'], 'LineString'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: { 'line-color': '#fff', 'line-width': width + 4, 'line-opacity': 0.9 }
		},
		{
			id,
			type: 'line',
			source,
			filter: ['==', ['geometry-type'], 'LineString'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: { 'line-color': color, 'line-width': width, ...extra }
		}
	];

	const trails: LayerSpecification[] = [];
	const marks: LayerSpecification[] = [];
	for (const r of regions) {
		const source = `trails-${r.id}`;
		sources[source] = {
			type: 'vector',
			tiles: [`cairn://trails/${r.id}/{z}/{x}/{y}`],
			minzoom: 6,
			maxzoom: TRAILS_MAX,
			bounds: r.bbox,
			attribution: OSM
		};
		const from = { source, 'source-layer': '' };
		trails.push(
			{
				id: `routes-${r.id}`,
				type: 'line',
				...from,
				'source-layer': 'routes',
				layout: { 'line-join': 'round', 'line-cap': 'round' },
				paint: {
					'line-color': '#e8590c',
					'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.45, 11, 0.6, 14, 0.35],
					'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, 1, 11, 3, 14, 9]
				}
			},
			{
				id: `paths-${r.id}`,
				type: 'line',
				...from,
				'source-layer': 'paths',
				minzoom: 11,
				// Town pavements only appear up close.
				filter: ['all', ['!=', ['get', 'k'], 'track'], ['any', ['>', ['get', 'g'], 0], ['==', ['get', 'k'], 'path'], ['>=', ['zoom'], 14.5]]],
				paint: {
					'line-color': ['case', ['==', ['get', 'x'], 1], '#9ca3af', gradeColor],
					'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 2, 17, 4],
					'line-dasharray': [2.5, 1.2]
				}
			},
			{
				id: `tracks-${r.id}`,
				type: 'line',
				...from,
				'source-layer': 'paths',
				minzoom: 12,
				filter: ['==', ['get', 'k'], 'track'],
				paint: { 'line-color': '#8b6b3d', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 16, 2.5] }
			}
		);
		marks.push(
			{
				id: `route-names-${r.id}`,
				type: 'symbol',
				...from,
				'source-layer': 'routes',
				minzoom: 12,
				layout: {
					'symbol-placement': 'line',
					'symbol-spacing': 400,
					'text-field': ['coalesce', ['get', 'ref'], ['get', 'name']],
					'text-font': bold,
					'text-size': 11
				},
				paint: { 'text-color': '#9a3412', 'text-halo-color': '#fff', 'text-halo-width': 1.6 }
			},
			{
				id: `pois-${r.id}`,
				type: 'circle',
				...from,
				'source-layer': 'pois',
				minzoom: 9,
				filter: ['any', ['==', ['get', 'k'], 'hut'], ['>=', ['zoom'], 13]],
				paint: {
					'circle-color': [
						'match',
						['get', 'k'],
						'hut',
						'#7c2d12',
						'shelter',
						'#a16207',
						'water',
						'#0284c7',
						'parking',
						'#475569',
						'#4338ca'
					],
					'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 13, 4.5, 16, 7],
					'circle-stroke-color': '#fff',
					'circle-stroke-width': 1.4
				}
			},
			{
				id: `poi-names-${r.id}`,
				type: 'symbol',
				...from,
				'source-layer': 'pois',
				minzoom: 12,
				filter: ['any', ['==', ['get', 'k'], 'hut'], ['>=', ['zoom'], 15]],
				layout: {
					'text-field': ['get', 'name'],
					'text-font': font,
					'text-size': 11.5,
					'text-anchor': 'top',
					'text-offset': [0, 0.6],
					'text-optional': true
				},
				paint: { 'text-color': '#431407', 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
			}
		);
	}

	return {
		...base,
		sprite: `cairn://base/${sprite}`,
		glyphs: 'cairn://base/fonts/{fontstack}/{range}.pbf',
		sources,
		sky: { 'sky-color': '#7fb2e5', 'horizon-color': '#e8f1f8', 'fog-color': '#dfe9f0', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 },
		layers: [
			...ground,
			{ id: 'imagery', type: 'raster', source: 'imagery', layout: vis(false) },
			{
				id: 'hillshade',
				type: 'hillshade',
				source: 'relief',
				layout: vis(true),
				paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#3b4a5a' }
			},
			{ id: 'slope', type: 'raster', source: 'slope', layout: vis(false), paint: { 'raster-opacity': 0.55 } },
			{
				id: 'contours',
				type: 'line',
				source: 'contours',
				'source-layer': 'contours',
				minzoom: 11,
				paint: {
					'line-color': '#8a6642',
					'line-opacity': 0.5,
					'line-width': ['match', ['get', 'level'], 1, 1.1, 0.5]
				}
			},
			{
				id: 'contour-labels',
				type: 'symbol',
				source: 'contours',
				'source-layer': 'contours',
				minzoom: 12,
				filter: ['>', ['get', 'level'], 0],
				layout: { 'symbol-placement': 'line', 'text-field': ['get', 'ele'], 'text-font': font, 'text-size': 10 },
				paint: { 'text-color': '#6b4a2b', 'text-halo-color': '#fff', 'text-halo-width': 1.2 }
			},
			{ id: 'signed', type: 'raster', source: 'signed', paint: { 'raster-opacity': 0.75 } },
			...trails,
			...line('selected', 'selected', '#d6006c', 4.5),
			...line('draft', 'draft', '#6d28d9', 4.5),
			...line('track', 'track', '#0369a1', 4),
			...labels,
			...marks,
			{
				id: 'draft-points',
				type: 'circle',
				source: 'draft',
				filter: ['==', ['geometry-type'], 'Point'],
				paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#6d28d9', 'circle-stroke-width': 3 }
			},
			{
				id: 'waypoints',
				type: 'circle',
				source: 'selected',
				filter: ['==', ['geometry-type'], 'Point'],
				paint: { 'circle-radius': 5, 'circle-color': '#d6006c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
			},
			{
				id: 'dot',
				type: 'circle',
				source: 'dot',
				paint: { 'circle-radius': 7, 'circle-color': '#d6006c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 }
			}
		] as LayerSpecification[]
	};
}
