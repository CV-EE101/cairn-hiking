import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import { db, saveSetting, setting, type Area, type List, type Trail } from './db.ts';
import { bounds, DEFAULT_PACE, type Pace, type Pt } from './geo.ts';
import { loadRegions, openTrail, signedNear, type Region } from './regions.ts';
import { DEFAULT_LOOK, type Look } from './style.ts';

export type Tab = 'explore' | 'plan' | 'record' | 'saved' | 'offline' | 'about';
export type Choice = { key: string; name: string; ref?: string };
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

class AppState {
	map = $state.raw<MapLibre | null>(null);
	regions = $state.raw<Region[]>([]);
	tab = $state<Tab>('explore');
	open = $state(true);
	trail = $state.raw<Trail | null>(null);
	choices = $state.raw<Choice[]>([]);
	loading = $state('');
	message = $state('');
	online = $state(true);
	look = $state<Look>({ ...DEFAULT_LOOK });
	pace = $state<Pace>({ ...DEFAULT_PACE });
	lists = $state<List[]>([]);
	own = $state.raw<Trail[]>([]);
	areas = $state.raw<Area[]>([]);
	viewer = $state.raw<Pt | null>(null);
	here = $state.raw<{ at: Pt; acc: number } | null>(null);
	/** Set by the tab that wants map taps for itself, such as the route planner. */
	onTap: ((p: Pt) => void) | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;

	async start() {
		this.online = navigator.onLine;
		addEventListener('online', () => (this.online = true));
		addEventListener('offline', () => (this.online = false));
		this.look = { ...DEFAULT_LOOK, ...(await setting('look', {})) };
		this.pace = await setting('pace', { ...DEFAULT_PACE });
		this.regions = await loadRegions();
		await this.refresh();
		if (!this.lists.length) {
			const store = await db;
			for (const [i, name] of ['Favorites', 'Want to hike', 'Done'].entries())
				await store.put('lists', { id: name.toLowerCase().replaceAll(' ', '-'), name, items: [], created: i, builtin: true });
			await this.refresh();
		}
	}

	async refresh() {
		const store = await db;
		this.lists = (await store.getAll('lists')).sort((a, b) => a.created - b.created);
		this.own = (await store.getAll('trails')).filter((t) => t.key.startsWith('own:')).sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
		this.areas = (await store.getAll('areas')).sort((a, b) => b.created - a.created);
	}

	say(text: string) {
		this.message = text;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => (this.message = ''), 6000);
	}

	async show(key: string, fit = true) {
		this.loading = 'Opening trail…';
		const tab = this.tab;
		try {
			const t = await openTrail(key);
			if (this.tab !== tab) return; // moved on to something else in the meantime
			if (!t) return this.say('This trail could not be found.');
			this.showTrail(t, fit);
		} catch {
			this.say(this.online ? 'The trail service did not answer. Try again in a minute.' : 'No signal, and this trail is not saved.');
		} finally {
			this.loading = '';
		}
	}

	showTrail(t: Trail, fit = true) {
		this.trail = t;
		this.choices = [];
		this.tab = 'explore';
		this.open = true;
		this.draw('selected', t.parts, t.waypoints?.map((w) => w.at));
		history.replaceState(history.state, '', `#${t.key}`);
		if (fit) this.fit(t.parts.flat());
	}

	closeTrail() {
		this.trail = null;
		this.draw('selected', []);
		this.draw('dot', []);
		history.replaceState(history.state, '', location.pathname);
	}

	fit(line: Pt[]) {
		const wide = innerWidth > 760;
		this.map?.fitBounds(bounds(line), {
			padding: wide ? { left: 430, right: 60, top: 60, bottom: 60 } : { left: 30, right: 30, top: 60, bottom: innerHeight * 0.5 },
			maxZoom: 15,
			duration: 900
		});
	}

	draw(source: 'selected' | 'draft' | 'track' | 'dot', parts: Pt[][], points: Pt[] = []) {
		(this.map?.getSource(source) as GeoJSONSource | undefined)?.setData({
			type: 'FeatureCollection',
			features: [
				...parts.filter((p) => p.length > 1).map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: c.map((p) => [p[0], p[1]]) } })),
				...points.map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [c[0], c[1]] } }))
			]
		});
	}

	/** A tap on the map: our own trails first, the worldwide live layer second. */
	async tap(p: Pt, found: Choice[], metres: number) {
		if (this.onTap) return this.onTap(p);
		let list = found;
		if (!list.length && this.look.signed && this.online && (this.map?.getZoom() ?? 0) >= 9) {
			this.loading = 'Looking up trails…';
			try {
				list = (await signedNear(p, metres)).map((v) => ({ key: `osm:${v.id}`, name: v.name, ref: v.ref }));
			} catch {
				this.say('The trail service did not answer. Try again in a minute.');
			} finally {
				this.loading = '';
			}
		}
		if (list.length === 1) return this.show(list[0].key, false);
		if (list.length) {
			this.closeTrail();
			this.choices = list;
			this.tab = 'explore';
			this.open = true;
		}
	}

	setLook(v: Partial<Look>) {
		Object.assign(this.look, v);
		this.applyLook();
		void saveSetting('look', this.look);
	}

	applyLook() {
		const m = this.map;
		if (!m) return;
		const set = (id: string, on: boolean) => m.getLayer(id) && m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
		set('imagery', this.look.satellite);
		set('hillshade', this.look.hillshade && !this.look.satellite);
		set('slope', this.look.slope);
		set('contours', this.look.contours);
		set('contour-labels', this.look.contours);
		set('signed', this.look.signed);
		const on = !!m.getTerrain();
		if (this.look.three !== on) {
			m.setTerrain(this.look.three ? { source: 'dem', exaggeration: 1 } : null);
			m.easeTo({ pitch: this.look.three ? 62 : 0, duration: 900 });
		}
	}

	async toggle(list: List, t: Trail) {
		const store = await db;
		const has = list.items.includes(t.key);
		const next = { ...plain(list), items: has ? list.items.filter((k) => k !== t.key) : [...list.items, t.key] };
		// Keep a copy, so saved trails open without signal.
		if (!has) await store.put('trails', plain(t));
		await store.put('lists', next);
		await this.refresh();
	}

	async addList(name: string) {
		await (await db).put('lists', { id: crypto.randomUUID(), name, items: [], created: Date.now() });
		await this.refresh();
	}
	async removeList(l: List) {
		await (await db).delete('lists', l.id);
		await this.refresh();
	}
	async saveOwn(t: Trail) {
		await (await db).put('trails', plain(t));
		await this.refresh();
	}
	async removeOwn(t: Trail) {
		const store = await db;
		await store.delete('trails', t.key);
		for (const l of this.lists) if (l.items.includes(t.key)) await store.put('lists', { ...plain(l), items: l.items.filter((k) => k !== t.key) });
		if (this.trail?.key === t.key) this.closeTrail();
		await this.refresh();
	}
}

export const app = new AppState();
