import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const regions = JSON.parse(read('regions.json'));

/** A fingerprint of everything that decides how a region is built, apart from the map data itself. */
export function code(region) {
	const { extracts, ...settings } = region; // the same data from another server is not a reason to build again
	const h = createHash('sha256');
	for (const f of ['build_region.py', 'joining.py', 'elevation.py', 'tiles.mjs', region.outline]) h.update(read(f));
	return h.update(JSON.stringify(settings)).digest('hex').slice(0, 12);
}
