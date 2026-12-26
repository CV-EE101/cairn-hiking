/** Finds towns, mountains and other places by name, with Photon. */
import { services } from './config.ts';
import type { BBox } from './geo.ts';

export type Place = { name: string; where: string; at: [number, number]; extent?: BBox };

/** Things with an address rather than an area around them. */
const SPOTS = ['amenity', 'shop', 'building', 'highway', 'railway', 'office', 'tourism', 'landuse'].map((k) => `&osm_tag=!${k}`).join('');

export async function findPlaces(text: string, near?: { lat: number; lng: number }, areas = false): Promise<Place[]> {
	const bias = near ? `&lat=${near.lat.toFixed(2)}&lon=${near.lng.toFixed(2)}` : '';
	const r = await fetch(`${services.search}?q=${encodeURIComponent(text)}&limit=6&lang=en${bias}${areas ? SPOTS : ''}`);
	if (!r.ok) throw new Error(`Place search: ${r.status}`);
	return (await r.json()).features.map((f: any) => {
		const { name, osm_value, county, state, country, extent: x } = f.properties;
		return {
			name: name ?? text,
			where: [osm_value?.replaceAll('_', ' '), county ?? state, country].filter(Boolean).join(', '),
			at: f.geometry.coordinates,
			extent: x && [x[0], x[3], x[2], x[1]]
		};
	});
}
