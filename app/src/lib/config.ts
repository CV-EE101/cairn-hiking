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
	data: (import.meta.env.VITE_DATA_URL as string | undefined) ?? '/data' // the iPhone app sets a full address
};

export const TERRAIN_MAX = 12;
export const TRAILS_MAX = 13;
export const BASE_MAX = 14;

export const GRADES = [
	{ name: 'Not graded', short: '?', color: '#6b7280' },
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
