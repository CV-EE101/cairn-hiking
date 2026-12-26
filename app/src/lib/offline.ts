import { TRAILS_MAX, BASE_MAX } from './config.ts';
import { db, type Area } from './db.ts';
import { overlaps, tilesIn, type BBox } from './geo.ts';
import { tilesAround } from './panorama.ts';
import { loadIndex, loadRegions } from './regions.ts';
import { download, get, network, saved } from './source.ts';

/** OpenFreeMap's terms: at most 3,000 tiles and 50 MB per download, four requests at a time. */
export const MAX_MAP_TILES = 3000;
export const MAX_MAP_BYTES = 50e6;
const PARALLEL = 4;

/** A little extra all round, so a trail that runs along the edge of the box still has a map under it. */
export const padded = (b: BBox): BBox => [b[0] - 0.02, b[1] - 0.014, b[2] + 0.02, b[3] + 0.014];

/** World and country zooms cover a wide view for few tiles; detail zooms cover the box itself. */
function boxTiles(b: BBox, from: number, to: number) {
	const out: [number, number, number][] = [];
	for (let z = from; z <= to; z++) out.push(...tilesIn(b, z));
	return out;
}

async function basics(): Promise<string[]> {
	const style = JSON.parse(new TextDecoder().decode((await get('base/style.json'))!));
	const sprite = `base/${new URL(style.sprite).pathname.slice(1)}`;
	const out = ['base/style.json', 'base/planet.json', 'data/regions.json'];
	for (const s of [sprite, `${sprite}@2x`]) out.push(`${s}.json`, `${s}.png`);
	const fonts = new Set<string>(['Noto Sans Regular', 'Noto Sans Bold']);
	for (const l of style.layers) {
		const f = l.layout?.['text-font'];
		if (Array.isArray(f) && f.every((v) => typeof v === 'string')) fonts.add(f.join(','));
	}
	// Latin, Greek and Cyrillic letters plus punctuation
	for (const f of fonts) for (const r of ['0-255', '256-511', '7680-7935', '8192-8447', '768-1023', '1024-1279']) out.push(encodeURI(`base/fonts/${f}/${r}.pbf`));
	return out;
}

export async function plan(b: BBox, satellite: boolean): Promise<{ names: string[]; mapTiles: number }> {
	const mid: [number, number] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
	const wide = padded(b);
	const map = boxTiles(wide, 0, BASE_MAX).map((t) => `map/${t.join('/')}`);
	const names = new Set([...(await basics()), ...map]);
	const pad = 0.06; // contours and slopes read a little past the box edge
	for (const t of boxTiles([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], 0, 12)) names.add(`terrain/${t.join('/')}`);
	// Coarser terrain for the peak viewer, from the corners as well as the middle
	for (const p of [mid, [b[0], b[1]], [b[0], b[3]], [b[2], b[1]], [b[2], b[3]]] as [number, number][])
		for (const t of tilesAround(p)) if (t[0] < 12) names.add(`terrain/${t.join('/')}`);
	if (satellite) for (const t of boxTiles(b, 5, 13)) names.add(`imagery/${t.join('/')}`);
	for (const r of await loadRegions()) {
		if (!overlaps(b, r.bbox)) continue;
		for (const t of boxTiles(wide, 6, TRAILS_MAX)) names.add(`trails/${r.id}/${t.join('/')}`);
		names.add(`data/${r.id}/index.json.gz`).add(`data/${r.id}/peaks.json.gz`);
		const cells = new Set((await loadIndex(r)).filter((h) => overlaps(h.b, b)).map((h) => h.c));
		for (const c of cells) names.add(`data/${r.id}/detail/${c}.json.gz`);
		const net = new Set(r.net);
		for (const [z, x, y] of tilesIn([b[0] - 0.02, b[1] - 0.02, b[2] + 0.02, b[3] + 0.02], 11)) {
			if (net.has(`${z}-${x}-${y}`)) names.add(`data/${r.id}/net/${z}-${x}-${y}.json.gz`);
		}
	}
	return { names: [...names], mapTiles: map.length };
}

export type Progress = { done: number; total: number; bytes: number; stage: 'saving' | 'checking' };

export async function saveArea(
	name: string,
	b: BBox,
	satellite: boolean,
	onProgress: (p: Progress) => void,
	signal: AbortSignal,
	id: string = crypto.randomUUID(),
	refresh = false
): Promise<Area> {
	const { names, mapTiles } = await plan(b, satellite);
	if (mapTiles > MAX_MAP_TILES) throw new Error('This box is too large for one download. Zoom in and save it in pieces.');
	await navigator.storage?.persist?.();
	const store = await db;
	const old = await store.get('areas', id);
	const area: Area = {
		id,
		name,
		bbox: b,
		created: Date.now(),
		size: 0,
		tiles: names.length,
		keys: [...new Set([...names, ...(old?.keys ?? [])])],
		ready: false,
		satellite
	};
	await store.put('areas', area); // recorded first, so a stopped download can be resumed or removed
	let done = 0;
	let mapBytes = 0;
	const queue = [...names];
	let failure: unknown;
	await Promise.all(
		Array.from({ length: PARALLEL }, async () => {
			for (let n = queue.shift(); n && !failure; n = queue.shift()) {
				try {
					signal.throwIfAborted();
					let bytes = refresh ? undefined : await saved(n);
					if (!bytes) {
						for (let attempt = 0; ; attempt++) {
							try {
								// An empty file records that the service has nothing here.
								bytes = (await download(n, signal)) ?? new ArrayBuffer(0);
								break;
							} catch (e) {
								if (signal.aborted || attempt === 2) throw e;
								await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
							}
						}
						if (n.startsWith('map/')) mapBytes += bytes.byteLength;
						if (mapBytes > MAX_MAP_BYTES) throw new Error('This box is over the 50 MB map limit. Save a smaller one.');
						await store.put('files', bytes, n);
					}
					area.size += bytes.byteLength;
					onProgress({ done: ++done, total: names.length, bytes: area.size, stage: 'saving' });
				} catch (e) {
					failure ??= e;
				}
			}
		})
	);
	if (failure) throw failure;
	area.keys = names;
	if (old) await dropUnused(old.keys, area);
	area.ready = await check(area, onProgress);
	await store.put('areas', area);
	if (!area.ready) throw new Error('Some files did not open again. Refresh the area to repair it.');
	return area;
}

/** Reopen every saved piece with the network switched off. */
export async function check(area: Area, onProgress?: (p: Progress) => void): Promise<boolean> {
	network.blocked = true;
	try {
		let done = 0;
		for (const n of area.keys) {
			const b = await saved(n);
			if (!b) return false;
			if (/^(terrain|imagery)\//.test(n) && b.byteLength) (await createImageBitmap(new Blob([b]))).close();
			if (++done % 25 === 0) onProgress?.({ done, total: area.keys.length, bytes: area.size, stage: 'checking' });
		}
		return true;
	} catch {
		return false;
	} finally {
		network.blocked = false;
	}
}

async function dropUnused(keys: string[], except?: Area) {
	const store = await db;
	const used = new Set(except?.keys);
	for (const a of await store.getAll('areas')) if (a.id !== except?.id) for (const k of a.keys) used.add(k);
	const tx = store.transaction('files', 'readwrite');
	for (const k of keys) if (!used.has(k)) void tx.store.delete(k);
	await tx.done;
}

export async function removeArea(area: Area) {
	const store = await db;
	await store.delete('areas', area.id);
	await dropUnused(area.keys);
}
