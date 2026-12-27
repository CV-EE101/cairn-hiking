import { openDB, type DBSchema } from 'idb';
import type { BBox, Pt } from './geo.ts';

export type Stats = { length: number; up: number; down: number; hi: number; lo: number };
/** Anything on the map that can be opened, saved and exported. */
export type Trail = {
	key: string; // region:<region>:<id>, osm:<id>, or own:<uuid>
	name: string;
	ref?: string;
	kind: 'route' | 'drawn' | 'imported' | 'recorded';
	parts: Pt[][];
	stats: Stats;
	grade: number;
	graded?: number;
	loop?: boolean;
	edited?: string;
	notes?: string;
	website?: string;
	source?: string;
	/** Who mapped it, when that is not OpenStreetMap. */
	by?: string;
	missing?: number;
	created?: number;
	seconds?: number;
	/** The trail that was followed while recording this one. */
	followed?: string;
	waypoints?: { name: string; at: Pt }[];
};
export type List = { id: string; name: string; items: string[]; created: number; builtin?: boolean };
export type Area = {
	id: string;
	name: string;
	bbox: BBox;
	created: number;
	size: number;
	tiles: number;
	keys: string[];
	ready: boolean;
	satellite: boolean;
};

interface Schema extends DBSchema {
	files: { key: string; value: ArrayBuffer };
	trails: { key: string; value: Trail };
	lists: { key: string; value: List };
	areas: { key: string; value: Area };
	live: { key: number; value: { at: Pt; time: number; acc: number } };
	settings: { key: string; value: unknown };
}

export const db = openDB<Schema>('cairn', 1, {
	upgrade(d) {
		d.createObjectStore('files');
		d.createObjectStore('trails', { keyPath: 'key' });
		d.createObjectStore('lists', { keyPath: 'id' });
		d.createObjectStore('areas', { keyPath: 'id' });
		d.createObjectStore('live', { autoIncrement: true });
		d.createObjectStore('settings');
	}
});

export async function setting<T>(key: string, fallback: T): Promise<T> {
	return ((await (await db).get('settings', key)) as T | undefined) ?? fallback;
}
export async function saveSetting(key: string, value: unknown) {
	await (await db).put('settings', JSON.parse(JSON.stringify(value)), key);
}
