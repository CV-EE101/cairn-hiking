/** Every outside service in one place, so any of them can be swapped. */
export const APP_NAME = 'Cairn';
export const APP_ID = 'cairn-hiking';

export const services = {
	style: 'https://tiles.openfreemap.org/styles/liberty',
	terrain: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
	imagery: 'https://tiles.mapterhorn.com/imagery/{z}/{x}/{y}.webp',
	routeTiles: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png',
	routeApi: 'https://hiking.waymarkedtrails.org/api/v1',
	router: 'https://valhalla1.openstreetmap.de/route',
	search: 'https://photon.komoot.io/api/',
	closures: 'https://api3.geo.admin.ch/rest/services/api/MapServer/identify',
	weather: 'https://api.open-meteo.com/v1/forecast',
	photos: 'https://commons.wikimedia.org/w/api.php',
	data: (import.meta.env.VITE_DATA_URL as string | undefined) ?? '/data' // the iPhone app sets a full address
};

export const TERRAIN_MAX = 12;
export const TRAILS_MIN = 6;
export const TRAILS_MAX = 13;
export const BASE_MAX = 14;

/** Zoomed out further than this, trails only show in areas someone picked, never a whole continent at once. */
export const LOOK_ZOOM = 8;
/** Zoomed out further than this, hills are too small to see, so the 3D ground stays flat. */
export const GROUND_ZOOM = 8;
/** Zoomed out further than this, shaded relief is only texture, so its files are not loaded. */
export const RELIEF_ZOOM = 7;

/** Colours for ground steeper than 30, 35, 40 and 45 degrees, as on avalanche maps. */
export const SLOPES = [
	{ from: 30, color: [246, 214, 74] },
	{ from: 35, color: [240, 140, 40] },
	{ from: 40, color: [214, 48, 49] },
	{ from: 45, color: [124, 58, 173] }
];

export const GRADES = [
	{ name: 'Not graded', short: 'Not graded', color: '#6b7280' },
	{ name: 'Easy hiking (T1)', short: 'T1', color: '#d9a400' },
	{ name: 'Mountain hiking (T2)', short: 'T2', color: '#d9480f' },
	{ name: 'Demanding mountain hiking (T3)', short: 'T3', color: '#b91c1c' },
	{ name: 'Alpine hiking (T4)', short: 'T4', color: '#1d4ed8' },
	{ name: 'Demanding alpine hiking (T5)', short: 'T5', color: '#1e3a8a' },
	{ name: 'Difficult alpine or via ferrata (T6)', short: 'T6', color: '#111827' }
];
export const SAC = [
	'',
	'hiking',
	'mountain_hiking',
	'demanding_mountain_hiking',
	'alpine_hiking',
	'demanding_alpine_hiking',
	'difficult_alpine_hiking'
];
