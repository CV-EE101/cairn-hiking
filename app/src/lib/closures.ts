import { services } from './config.ts';
import { bounds, dist, overlaps, type BBox, type Pt } from './geo.ts';

export type Notice = { title: string; text: string; link: string; from: string };

const SWISS: BBox = [5.9, 45.8, 10.6, 47.9];
const PAGE = 50;

/** Areas whose closures have no data feed. Read by hand from the linked pages on 26 December 2026. */
const AREAS: (Notice & { box: BBox; until: string })[] = [
	{
		box: [2.45, 48.3, 2.8, 48.5],
		until: '2027-10-01',
		title: 'Parts of this forest are closed',
		text: 'After the 2026 fires, zones around Apremont and Barbizon, la Faisanderie and Trois Pignons are off limits until September 2027. This trail may cross one, so check the official maps before you go.',
		link: 'https://www.boissettes.fr/fr/actualites/vigilance-en-foret-de-fontainebleau-maj-du-10-sept-2026',
		from: 'Official notice, checked 26 December 2026'
	},
	{
		box: [13.92, 50.8, 14.45, 51.02],
		until: '2027-07-01',
		title: 'Some trails here are closed',
		text: 'Storm and bark beetle damage closes parts of the Malerweg (stages 2, 3 and 5) and the Gabrielensteig on the Czech side. Detours are described on the tourist office page.',
		link: 'https://www.saechsische-schweiz.de/gut-zu-wissen/aktuelles',
		from: 'Saxon Switzerland tourist office, checked 26 December 2026'
	}
];
export const areaNotices = (parts: Pt[][], today = new Date().toISOString().slice(0, 10)): Notice[] =>
	AREAS.filter((a) => today < a.until && overlaps(a.box, bounds(parts.flat())) && parts.some((l) => l.some(([x, y]) => x > a.box[0] && x < a.box[2] && y > a.box[1] && y < a.box[3])));

/** Metres from a point to the nearest part of a line. */
function off(p: Pt, line: Pt[]): number {
	const kx = 111195 * Math.cos((p[1] * Math.PI) / 180);
	let best = Infinity;
	for (let i = 1; i < line.length; i++) {
		const [ax, ay, bx, by] = [(line[i - 1][0] - p[0]) * kx, (line[i - 1][1] - p[1]) * 111195, (line[i][0] - p[0]) * kx, (line[i][1] - p[1]) * 111195];
		const [dx, dy] = [bx - ax, by - ay];
		const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
		best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
	}
	return best;
}
/** Metres of a closed stretch that run along a trail, so that merely crossing it does not count. */
export function shared(closed: Pt[], parts: Pt[][]): number {
	let sum = 0;
	for (let i = 1; i < closed.length; i++) {
		const [a, b] = [closed[i - 1], closed[i]];
		const d = dist(a, b);
		const n = Math.max(1, Math.ceil(d / 20));
		for (let k = 0; k < n; k++) {
			const t = (k + 0.5) / n;
			const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
			if (parts.some((l) => off(p, l) < 25)) sum += d / n;
		}
	}
	return sum;
}

/** Closures along a trail in Switzerland, from the official daily feed. Null when the trail is elsewhere. */
export async function swissClosures(parts: Pt[][], signal?: AbortSignal): Promise<Notice[] | null> {
	const b = bounds(parts.flat());
	if (!overlaps(b, SWISS)) return null;
	const box = [b[0] - 0.001, b[1] - 0.001, b[2] + 0.001, b[3] + 0.001].map((v) => v.toFixed(4)).join();
	const found = new Map<string, Notice>();
	for (let offset = 0; ; offset += PAGE) {
		const q = new URLSearchParams({
			geometryType: 'esriGeometryEnvelope', geometry: box, mapExtent: box, imageDisplay: '1,1,1', tolerance: '0', sr: '4326', lang: 'en',
			layers: 'all:ch.astra.wanderland-sperrungen_umleitungen', returnGeometry: 'true', geometryFormat: 'geojson', limit: String(PAGE), offset: String(offset)
		});
		const r = await fetch(`${services.closures}?${q}`, { signal: signal ?? null });
		if (!r.ok) throw new Error(`Swiss closures: ${r.status}`);
		const results: any[] = (await r.json()).results;
		for (const { geometry: g, properties: p } of results) {
			if (p.sperrungen_type !== 'closed_way') continue;
			const lines: Pt[][] = g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : [];
			if (lines.reduce((s, l) => s + shared(l, parts), 0) < 60) continue;
			found.set(p.title_en + p.duration_en, {
				title: `Closed: ${p.title_en}`,
				text: [p.duration_en, p.reason_en, p.abstract_en].filter(Boolean).map((s: string) => s[0].toUpperCase() + s.slice(1).replace(/[.!\s]+$/, '') + '.').join(' '),
				link: /^https?:/.test(p.url1_link_en ?? '') ? p.url1_link_en : 'https://map.geo.admin.ch/?lang=en&layers=ch.astra.wanderland-sperrungen_umleitungen',
				from: 'Swiss Hiking Federation, FEDRO and swisstopo'
			});
		}
		if (results.length < PAGE) return [...found.values()];
	}
}
