// Prints the regions that still need building, as JSON.
//   node stale.mjs                       those built with other scripts or settings than the ones here
//   node stale.mjs <time> <ids as JSON>  those of the given ids not published since that time
import { code, regions } from './code.mjs';

const [since, only] = process.argv.slice(2);
const r = await fetch('https://cairn-hiking.colevalenti101.workers.dev/data/regions.json');
if (!r.ok) throw new Error(`Region list: ${r.status}`);
const live = new Map((await r.json()).map((v) => [v.id, v]));
const fresh = (region) => {
	const v = live.get(region.id);
	if (!v) return false;
	if (since) return Date.parse(v.built) >= Date.parse(since);
	// Lists published before fingerprints existed: the ones built after this moment used the same scripts.
	return v.code ? v.code === code(region) : v.built > '2026-12-26T09:46';
};
console.log(JSON.stringify(regions.filter((v) => (!only || JSON.parse(only).includes(v.id)) && !fresh(v)).map((v) => v.id)));
