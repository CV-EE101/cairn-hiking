import { gpx as parseGpx } from '@tmcw/togeojson';
import { APP_NAME } from './config.ts';
import type { Trail } from './db.ts';
import { dist, type Pt } from './geo.ts';
import { measure } from './terrain.ts';

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function toGpx(t: Pick<Trail, 'name' | 'parts' | 'waypoints' | 'source' | 'by'>): string {
	const credit = t.by
		? `<author><name>${esc(t.by)}</name></author>`
		: '<copyright author="OpenStreetMap contributors"><license>https://www.openstreetmap.org/copyright</license></copyright>';
	const pt = (tag: string, p: Pt, inner = '') =>
		`<${tag} lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${p[2] === undefined ? '' : `<ele>${p[2].toFixed(1)}</ele>`}${inner}</${tag}>`;
	return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${APP_NAME}" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${esc(t.name)}</name>${t.source ? `${credit}<link href="${esc(t.source)}"/>` : ''}</metadata>
${(t.waypoints ?? []).map((w) => pt('wpt', w.at, `<name>${esc(w.name)}</name>`)).join('\n')}
<trk><name>${esc(t.name)}</name>
${t.parts.map((l) => `<trkseg>\n${l.map((p) => pt('trkpt', p)).join('\n')}\n</trkseg>`).join('\n')}
</trk>
</gpx>
`;
}

export function saveFile(name: string, text: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' }));
	a.download = `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'trail'}.gpx`;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export async function fromGpx(text: string, fallback: string): Promise<Trail[]> {
	const doc = new DOMParser().parseFromString(text, 'text/xml');
	if (doc.querySelector('parsererror') || !doc.querySelector('gpx')) throw new Error('This is not a GPX file.');
	const features = parseGpx(doc).features;
	const waypoints: { name: string; at: Pt }[] = [];
	const lines: { name: string; parts: Pt[][] }[] = [];
	const clean = (l: number[][]) => {
		const heights = l.every((p) => p.length > 2 && Number.isFinite(p[2]));
		return l.map((p) => (heights ? [p[0], p[1], p[2]] : [p[0], p[1]]) as Pt);
	};
	for (const f of features) {
		const g = f.geometry;
		const name = (f.properties?.name as string) || '';
		if (g?.type === 'Point') waypoints.push({ name: name || 'Waypoint', at: g.coordinates.slice(0, 2) as Pt });
		else if (g?.type === 'LineString') lines.push({ name, parts: [clean(g.coordinates)] });
		else if (g?.type === 'MultiLineString') lines.push({ name, parts: g.coordinates.map(clean) });
	}
	const out: Trail[] = [];
	for (const l of lines) {
		const parts = l.parts.filter((p) => p.length > 1);
		if (!parts.length) continue;
		out.push({
			key: `own:${crypto.randomUUID()}`,
			name: l.name || fallback,
			kind: 'imported',
			parts,
			stats: await measure(parts),
			grade: 0,
			loop: parts.length === 1 && dist(parts[0][0], parts[0].at(-1)!) < 60,
			created: Date.now(),
			waypoints: out.length ? undefined : waypoints
		});
	}
	if (!out.length) throw new Error('The file has no track or route in it.');
	return out;
}
