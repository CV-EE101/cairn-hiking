/**
 * One door for every map file. A file is looked up in the saved areas first and
 * fetched from its service second, so the map code never needs to know whether
 * there is signal. Names look like terrain/12/2176/1443 or data/tyrol/index.json.gz.
 */
import type { StyleSpecification } from 'maplibre-gl';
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

/** Ask for the first files at once, so that they do not wait for each other. */
let style: Promise<StyleSpecification> | undefined;
export const baseStyle = () =>
	(style ??= getJson<StyleSpecification>('base/style.json')
		.then((s) => {
			if (!s) throw new Error('The base map did not load');
			return s;
		})
		.catch((e) => {
			style = undefined;
			throw e;
		}));
export function warm() {
	void planetUrl().catch(() => {});
	void baseStyle().catch(() => {});
}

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

/** Names of the files saved on this device, so that a file that is not saved costs no lookup. */
let names: Promise<Set<string>> | undefined;
const kept = () => (names ??= db.then((d) => d.getAllKeys('files')).then((k) => new Set(k)));

export async function saved(name: string): Promise<ArrayBuffer | undefined> {
	return (await kept()).has(name) ? (await db).get('files', name) : undefined;
}
export async function keep(name: string, bytes: ArrayBuffer) {
	await (await db).put('files', bytes, name);
	(await kept()).add(name);
}
export async function drop(gone: string[]) {
	const tx = (await db).transaction('files', 'readwrite');
	for (const name of gone) void tx.store.delete(name);
	await tx.done;
	const all = await kept();
	for (const name of gone) all.delete(name);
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
	// A saved empty file means the service had nothing here.
	const open = (b: ArrayBuffer) => (b.byteLength ? b : null);
	const local = await saved(name);
	if (local) return open(local);
	try {
		return await download(name, signal);
	} catch (e) {
		// Another tab may have saved it since this one opened.
		const late = signal?.aborted ? undefined : await (await db).get('files', name);
		if (late) return open(late);
		throw e;
	}
}

export async function getJson<T>(name: string): Promise<T | null> {
	const b = await get(name);
	if (!b) return null;
	const head = new Uint8Array(b, 0, 2);
	const zipped = head[0] === 0x1f && head[1] === 0x8b;
	const body = zipped ? new Response(b).body!.pipeThrough(new DecompressionStream('gzip')) : b;
	return new Response(body).json();
}
