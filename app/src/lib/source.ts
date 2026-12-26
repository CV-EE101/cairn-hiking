/**
 * One door for every map file. A file is looked up in the saved areas first and
 * fetched from its service second, so the map code never needs to know whether
 * there is signal. Names look like terrain/12/2176/1443 or data/tyrol/index.json.gz.
 */
import { PMTiles } from 'pmtiles';
import { services } from './config.ts';
import { db } from './db.ts';

const archives = new Map<string, PMTiles>();
function archive(region: string): PMTiles {
	let a = archives.get(region);
	if (!a) {
		a = new PMTiles(new URL(`${services.data}/${region}/trails.pmtiles`, location.href).href);
		archives.set(region, a);
	}
	return a;
}

/** Set by the offline check, which must not touch the network. */
export const network = { blocked: false };

let planet: Promise<string> | undefined;
const planetUrl = () =>
	(planet ??= get('base/planet.json')
		.then((b) => JSON.parse(new TextDecoder().decode(b!)).tiles[0] as string)
		.catch((e) => {
			planet = undefined;
			throw e;
		}));

async function address(name: string): Promise<string> {
	const [kind, ...rest] = name.split('/');
	const fill = (url: string) => url.replace('{z}', rest[0]).replace('{x}', rest[1]).replace('{y}', rest[2]);
	switch (kind) {
		case 'terrain':
			return fill(services.terrain);
		case 'imagery':
			return fill(services.imagery);
		case 'signed':
			return fill(services.routeTiles);
		case 'map':
			return fill(await planetUrl());
		case 'base': {
			const file = rest.join('/');
			if (file === 'style.json') return services.style;
			if (file === 'planet.json') return new URL('/planet', services.style).href;
			return new URL('/' + file, services.style).href; // fonts and sprites
		}
		default:
			return `${services.data}/${rest.join('/')}`;
	}
}

export async function saved(name: string): Promise<ArrayBuffer | undefined> {
	return (await db).get('files', name);
}

/** Fetch from the network only. null means the service has no such file. */
export async function download(name: string, signal?: AbortSignal): Promise<ArrayBuffer | null> {
	if (network.blocked) throw new Error('offline');
	const [kind, region, z, x, y] = name.split('/');
	if (kind === 'trails') return (await archive(region).getZxy(+z, +x, +y, signal))?.data ?? null;
	const r = await fetch(await address(name), { signal });
	if (r.status === 404 || r.status === 204) return null;
	if (!r.ok) throw new Error(`${name}: ${r.status}`);
	// A single-page host answers unknown addresses with the app itself.
	if (kind === 'data' && r.headers.get('content-type')?.includes('text/html')) return null;
	return r.arrayBuffer();
}

/** Small files that should come from the network when possible, so saved copies do not go stale. */
const FRESH = new Set(['base/planet.json', 'data/regions.json']);

/** Map files held in memory for one walk-through, and dropped when it ends. */
const held = new Map<string, ArrayBuffer | null>();
export const reel = {
	async load(name: string, signal: AbortSignal) {
		const b = await get(name, signal);
		if (!signal.aborted) held.set(name, b);
	},
	clear: () => held.clear(),
	get size() {
		return held.size;
	}
};

export async function get(name: string, signal?: AbortSignal): Promise<ArrayBuffer | null> {
	const h = held.get(name);
	if (h !== undefined) return h && h.slice(0); // the map takes ownership of what it is given
	if (FRESH.has(name) && navigator.onLine && !network.blocked) {
		try {
			const b = await download(name, signal);
			if (b) return b;
		} catch {
			/* fall through to the saved copy */
		}
	}
	const local = await saved(name);
	// A saved empty file means the service had nothing here.
	if (local) return local.byteLength ? local : null;
	return download(name, signal);
}

export async function getJson<T>(name: string): Promise<T | null> {
	const b = await get(name);
	if (!b) return null;
	const head = new Uint8Array(b, 0, 2);
	const zipped = head[0] === 0x1f && head[1] === 0x8b;
	const body = zipped ? new Response(b).body!.pipeThrough(new DecompressionStream('gzip')) : b;
	return new Response(body).json();
}
