/** Hikes someone has done and what they noted about a trail. Kept on this device. */
import type { Trail } from './db.ts';
import { nearest, resample, type Pt } from './geo.ts';

export type Hike = { id: string; key: string; name: string; date: string; length: number; up: number; seconds?: number };
export const CONDITIONS = ['Good', 'Muddy', 'Snow or ice', 'Path blocked', 'No water', 'Overgrown', 'Hard to follow', 'Closed'] as const;
export type Report = { id: string; key: string; date: string; condition: (typeof CONDITIONS)[number]; text: string };

/** Conditions change, so a note stops counting as current after this many days. */
export const CURRENT = 30;
export const daysAgo = (date: string, today = localDate()) => Math.round((Date.parse(today) - Date.parse(date)) / 864e5);
/** Today where the person is, not in Greenwich. */
export function localDate(d = new Date()): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Every hike once: the ones logged by hand, and recordings that are not already in the log. */
export function allHikes(log: Hike[], own: Trail[]): Hike[] {
	const logged = new Set(log.map((h) => h.id));
	const recorded = own
		.filter((t) => t.kind === 'recorded' && !logged.has(t.key))
		.map((t) => ({ id: t.key, key: t.key, name: t.name, date: localDate(new Date(t.created ?? 0)), length: t.stats.length, up: t.stats.up, seconds: t.seconds }));
	return [...log, ...recorded].sort((a, b) => b.date.localeCompare(a.date));
}
export const totals = (hikes: Hike[]) => ({ count: hikes.length, length: hikes.reduce((s, h) => s + h.length, 0), up: hikes.reduce((s, h) => s + h.up, 0) });

/** How much of a trail a recorded track covers, 0 to 1. */
export function covered(track: Pt[], parts: Pt[][]): number {
	const pts = parts.flatMap((p) => resample(p, 100).pts);
	const line = resample(track, 25).pts;
	return pts.filter((p) => nearest(line, p).off <= 60).length / pts.length;
}
