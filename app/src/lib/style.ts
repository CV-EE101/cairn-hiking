import type { ExpressionSpecification, LayerSpecification, StyleSpecification, VectorSourceSpecification } from 'maplibre-gl';
import { BASE_MAX, GRADES, LOOK_ZOOM, RELIEF_ZOOM, TERRAIN_MAX, TRAILS_MAX, TRAILS_MIN } from './config.ts';
import { DIFFICULTY, difficulty } from './effort.ts';
import type { Hit, Region } from './regions.ts';
import { baseStyle } from './source.ts';

export type Look = {
	satellite: boolean;
	contours: boolean;
	hillshade: boolean;
	slope: boolean;
	signed: boolean;
	three: boolean;
	/** Huts, shelters, water, parking and stops. */
	pois: boolean;
	/** Every hike recorded on this device. */
	been: boolean;
	/** What the colour of a trail stands for. */
	paint: 'plain' | 'difficulty' | 'mine';
};
export const DEFAULT_LOOK: Look = {
	satellite: false,
	contours: true,
	hillshade: true,
	slope: false,
	signed: true,
	three: false,
	pois: true,
	been: false,
	paint: 'plain'
};
const PLAIN_TRAIL = '#e8590c';
/** Colours for trails someone has hiked, has saved, or neither. */
export const MINE = { done: '#2b8a3e', saved: '#e0a100', other: '#94a3b8' };

/** The colour of a region's trails. The tiles hold no lengths, so effort comes from the list, by trail id. */
export function trailColor(paint: Look['paint'], hits: Hit[], done: Set<string>, saved: Set<string>): ExpressionSpecification | string {
	if (paint === 'plain') return PLAIN_TRAIL;
	const groups: [string, number[]][] =
		paint === 'difficulty'
			? DIFFICULTY.map((d, i) => [d.color, hits.filter((h) => difficulty(h) === i).map((h) => h.id)])
			: [
					[MINE.done, hits.filter((h) => done.has(`region:${h.region}:${h.id}`)).map((h) => h.id)],
					[MINE.saved, hits.filter((h) => !done.has(`region:${h.region}:${h.id}`) && saved.has(`region:${h.region}:${h.id}`)).map((h) => h.id)]
				];
	const arms = groups.filter(([, ids]) => ids.length).flatMap(([color, ids]) => [ids, color]);
	const rest = paint === 'mine' ? MINE.other : PLAIN_TRAIL;
	return arms.length ? (['match', ['get', 'id'], ...arms, rest] as unknown as ExpressionSpecification) : rest;
}

const gradeColor = [
	'match',
	['get', 'g'],
	...GRADES.flatMap((g, i) => (i ? [i, g.color] : [])),
	GRADES[0].color
] as unknown as ExpressionSpecification;

/** The layers each region's trails are drawn with, and which features each one takes. Picked areas and filters add to these. */
export const TRAIL_LAYERS: Record<string, ExpressionSpecification | null> = {
	routes: null,
	// Town pavements only appear up close.
	paths: ['all', ['!=', ['get', 'k'], 'track'], ['any', ['>', ['get', 'g'], 0], ['==', ['get', 'k'], 'path'], ['>=', ['zoom'], 14.5]]],
	tracks: ['==', ['get', 'k'], 'track'],
	'route-names': null,
	pois: ['any', ['==', ['get', 'k'], 'hut'], ['>=', ['zoom'], 13]],
	'poi-names': ['any', ['==', ['get', 'k'], 'hut'], ['>=', ['zoom'], 15]]
};

/** Lines and points drawn by the app itself. An empty source still costs time on every frame, so these stay hidden until used. */
export const DRAWN = {
	picked: ['picked'],
	been: ['been'],
	selected: ['selected-casing', 'selected', 'waypoints'],
	draft: ['draft-casing', 'draft', 'draft-points'],
	track: ['track-casing', 'track'],
	dot: ['dot']
};

/** The 3D ground. */
export const GROUND = { source: 'dem', exaggeration: 1 };

/** Plain colours for the two patterns in the base style. A pattern takes two more drawing programs, for hardly a difference. */
const PLAIN: Record<string, string> = { wetland_bg_11: 'rgb(211, 215, 175)', pedestrian_polygon: 'rgba(226, 230, 241, 0.38)' };
function plain(l: LayerSpecification): LayerSpecification {
	if (l.type !== 'fill') return l;
	const { 'fill-pattern': pattern, ...paint } = l.paint ?? {};
	const color = PLAIN[pattern as string];
	return color ? { ...l, paint: { ...paint, 'fill-color': color, 'fill-antialias': false } } : l;
}

/**
 * The base style draws tunnels and bridges as 40 extra layers of their own. On a hiking map a bridge can look
 * like the road it carries, and one dashed layer is enough for tunnels.
 */
export function slim(layers: LayerSpecification[]): LayerSpecification[] {
	const open = JSON.stringify(['match', ['get', 'brunnel'], ['bridge', 'tunnel'], false, true]);
	const roads = JSON.stringify(layers);
	const first = layers.find((l) => l.id.startsWith('tunnel_'));
	if (!roads.includes(open) || !first || !('source' in first)) return layers; // the base style has changed: use it as it is
	const tunnels: LayerSpecification = {
		id: 'tunnels',
		type: 'line',
		source: first.source as string,
		'source-layer': 'transportation',
		minzoom: 9,
		filter: ['all', ['==', ['get', 'brunnel'], 'tunnel'], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'rail'], true, false]],
		paint: { 'line-color': '#b5aea3', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 3], 'line-dasharray': [2, 1.5] }
	};
	return (JSON.parse(roads.replaceAll(open, JSON.stringify(['!=', ['get', 'brunnel'], 'tunnel']))) as LayerSpecification[]).flatMap((l) =>
		l.id === first.id ? tunnels : /^(tunnel|bridge)_/.test(l.id) ? [] : l
	);
}

const OSM = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
const HORN = '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>';

const font = ['Noto Sans Regular'];
const bold = ['Noto Sans Bold'];

/** A region's trails: where they come from, their lines, and the names and marks that go above every line. */
export function trailStyle(r: Region) {
	const id = `trails-${r.id}`;
	const source: VectorSourceSpecification = {
		type: 'vector',
		tiles: [`cairn://trails/${r.id}/{z}/{x}/{y}`],
		minzoom: TRAILS_MIN,
		maxzoom: TRAILS_MAX,
		bounds: r.bbox,
		attribution: OSM
	};
	const from = { source: id };
	const lines: LayerSpecification[] = [
		{
			id: `routes-${r.id}`,
			type: 'line',
			...from,
			'source-layer': 'routes',
			minzoom: LOOK_ZOOM,
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: {
				'line-color': PLAIN_TRAIL,
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 11, 0.6, 14, 0.35],
				'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, 1.4, 11, 3, 14, 9]
			}
		},
		{
			id: `paths-${r.id}`,
			type: 'line',
			...from,
			'source-layer': 'paths',
			minzoom: 11,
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
			paint: { 'line-color': '#8b6b3d', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 16, 2.5] }
		}
	];
	const marks: LayerSpecification[] = [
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
	];
	return { id, source, lines, marks };
}

/** Everything the map opens with. Trails of the built regions are added as they come into view. */
export async function buildStyle(): Promise<StyleSpecification> {
	const base = await baseStyle();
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
		dem: { type: 'raster-dem', tiles: ['cairn://terrain/{z}/{x}/{y}'], tileSize: 512, maxzoom: TERRAIN_MAX, encoding: 'terrarium', attribution: HORN },
		relief: { type: 'raster-dem', tiles: ['cairn://terrain/{z}/{x}/{y}'], tileSize: 512, maxzoom: TERRAIN_MAX, encoding: 'terrarium' },
		contours: { type: 'vector', tiles: ['ground://contours/{z}/{x}/{y}'], maxzoom: 15 },
		slope: { type: 'raster', tiles: ['ground://slope/{z}/{x}/{y}'], tileSize: 512, minzoom: 9, maxzoom: TERRAIN_MAX },
		signed: {
			type: 'raster',
			tiles: ['cairn://signed/{z}/{x}/{y}'],
			tileSize: 256,
			maxzoom: 17,
			attribution: '<a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>'
		},
		...Object.fromEntries(Object.keys(DRAWN).map((id) => [id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }]))
	};

	const layers = slim(base.layers).map(plain);
	const labels = layers.filter((l) => l.type === 'symbol');
	const ground = layers.filter((l) => l.type !== 'symbol' && l.type !== 'fill-extrusion' && l.type !== 'raster');
	const line = (id: string, source: string, color: string, width: number, extra = {}): LayerSpecification[] => [
		{
			id: `${id}-casing`,
			type: 'line',
			source,
			filter: ['==', ['geometry-type'], 'LineString'],
			layout: { 'line-join': 'round', 'line-cap': 'round', ...vis(false) },
			paint: { 'line-color': '#fff', 'line-width': width + 4, 'line-opacity': 0.9 }
		},
		{
			id,
			type: 'line',
			source,
			filter: ['==', ['geometry-type'], 'LineString'],
			layout: { 'line-join': 'round', 'line-cap': 'round', ...vis(false) },
			paint: { 'line-color': color, 'line-width': width, ...extra }
		}
	];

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
				minzoom: RELIEF_ZOOM,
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
			{ id: 'signed', type: 'raster', source: 'signed', minzoom: LOOK_ZOOM, paint: { 'raster-opacity': 0.75 } },
			{
				id: 'picked',
				type: 'line',
				source: 'picked',
				layout: vis(false),
				paint: { 'line-color': '#1f3d2f', 'line-width': 2, 'line-opacity': 0.7, 'line-dasharray': [3, 2] }
			},
			{
				id: 'been',
				type: 'line',
				source: 'been',
				layout: { 'line-join': 'round', 'line-cap': 'round', ...vis(false) },
				paint: { 'line-color': '#0369a1', 'line-width': 3, 'line-opacity': 0.55 }
			},
			...line('selected', 'selected', '#d6006c', 4.5),
			...line('draft', 'draft', '#6d28d9', 4.5),
			...line('track', 'track', '#0369a1', 4),
			// Every label sits above every line. A label between two lines makes the 3D view paint its ground twice.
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
			...labels,
			{
				id: 'draft-points',
				type: 'circle',
				source: 'draft',
				layout: vis(false),
				filter: ['==', ['geometry-type'], 'Point'],
				paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#6d28d9', 'circle-stroke-width': 3 }
			},
			{
				id: 'waypoints',
				type: 'circle',
				source: 'selected',
				layout: vis(false),
				filter: ['==', ['geometry-type'], 'Point'],
				paint: { 'circle-radius': 5, 'circle-color': '#d6006c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
			},
			{
				id: 'dot',
				type: 'circle',
				source: 'dot',
				layout: vis(false),
				paint: { 'circle-radius': 7, 'circle-color': '#d6006c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 }
			}
		] as LayerSpecification[]
	};
}
