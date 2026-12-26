import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import { db, saveSetting, setting, type Area, type List, type Trail } from './db.ts';
import { GROUND_ZOOM, LOOK_ZOOM, TRAILS_MIN } from './config.ts';
import { bounds, DEFAULT_PACE, overlaps, type BBox, type Pace, type Pt } from './geo.ts';
import { any, edges, includes, nearby, NOWHERE, reaches, type Picks } from './picks.ts';
import { prepare } from './programs.ts';
import { loadRegions, openTrail, signedNear, type Region } from './regions.ts';
import { DEFAULT_LOOK, DRAWN, GROUND, TRAIL_LAYERS, trailStyle, type Look } from './style.ts';

export type Tab = 'explore' | 'plan' | 'record' | 'saved' | 'offline' | 'about';
export type Choice = { key: string; name: string; ref?: string };
/** Where the map is looking, once it has come to rest. */
export type Sight = { box: BBox; zoom: number };
/** How far the 3D view leans back, in degrees. */
export const TILT = 62;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

class AppState {
	map = $state.raw<MapLibre | null>(null);
	regions = $state.raw<Region[]>([]);
	/** The list of regions has come, or cannot be had. */
	known = $state(false);
	/** The areas to show trails in. Empty means wherever the map is looking. */
	picks = $state.raw<Picks>(NOWHERE);
	sight = $state.raw<Sight | null>(null);
	/** Trails left over by the filters in the list, by region. null when no filter is on. */
	private left: Map<string, number[]> | null = null;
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
		const regions = loadRegions();
		const [look, pace, picks] = await Promise.all([setting('look', {}), setting('pace', { ...DEFAULT_PACE }), setting('picks', NOWHERE), this.refresh()]);
		this.look = { ...DEFAULT_LOOK, ...look };
		this.pace = pace;
		this.picks = picks;
		// The map does not wait for the regions. It gets their trails when the list is here.
		void regions.then((r) => this.meet(r));
		if (!this.lists.length) {
			const store = await db;
			for (const [i, name] of ['Favorites', 'Want to hike', 'Done'].entries())
				await store.put('lists', { id: name.toLowerCase().replaceAll(' ', '-'), name, items: [], created: i, builtin: true });
			await this.refresh();
		}
	}

	private meet(regions: Region[]) {
		// An area that is no longer published would hide every trail without a way to see why.
		if (regions.length) this.picks = { ...this.picks, regions: this.picks.regions.filter((id) => regions.some((r) => r.id === id)) };
		this.regions = regions;
		this.known = true;
		this.sift();
		this.arrange();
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

	/** Moves the map so that a box fills the part the panel does not cover. */
	frame(box: BBox, minZoom = 0) {
		const wide = innerWidth > 760;
		const padding = wide ? { left: 430, right: 90, top: 60, bottom: 60 } : { left: 30, right: 80, top: 40, bottom: innerHeight * 0.5 };
		const to = this.map?.cameraForBounds(box, { padding, maxZoom: 15 });
		if (to) this.map!.easeTo({ ...to, zoom: Math.max(minZoom, to.zoom ?? 0), pitch: this.map!.getPitch(), duration: 900 });
	}
	fit(line: Pt[]) {
		this.frame(bounds(line));
	}

	draw(source: keyof typeof DRAWN, parts: Pt[][], points: Pt[] = []) {
		const m = this.map;
		if (!m) return;
		(m.getSource(source) as GeoJSONSource).setData({
			type: 'FeatureCollection',
			features: [
				...parts.filter((p) => p.length > 1).map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: c.map((p) => [p[0], p[1]]) } })),
				...points.map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [c[0], c[1]] } }))
			]
		});
		for (const id of DRAWN[source]) this.reveal(id, parts.length + points.length > 0);
	}

	/** A tap on the map: our own trails first, the worldwide live layer second. */
	async tap(p: Pt, found: Choice[], metres: number) {
		if (this.onTap) return this.onTap(p);
		let list = found;
		const shown = !any(this.picks) || includes(this.picks, this.regions, p);
		if (!list.length && shown && this.look.signed && this.online && (this.map?.getZoom() ?? 0) >= 9) {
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
		const lean = v.three !== undefined && v.three !== this.look.three;
		Object.assign(this.look, v);
		void saveSetting('look', this.look);
		this.arrange();
		if (lean) void this.ground().then(() => this.map?.easeTo({ pitch: this.look.three ? TILT : 0, duration: 900 }));
	}

	/** Choose where trails show. An empty choice means wherever the map is looking. */
	setPicks(p: Picks) {
		// The worldwide trails come as pictures, cut to the circles when they load.
		const cut = p.towns !== this.picks.towns;
		this.picks = p;
		void saveSetting('picks', p);
		this.sift();
		this.arrange();
		if (cut) this.map?.refreshTiles('signed');
	}
	/** Show only these trails of each region, as the filters in the list do. null shows all of them. */
	filter(left: Map<string, number[]> | null) {
		if (!left && !this.left) return;
		this.left = left;
		this.sift();
	}

	private reveal(id: string, on: boolean) {
		const m = this.map!;
		if ((m.getLayoutProperty(id, 'visibility') !== 'none') !== on) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
	}
	/** Turns on the map layers that are wanted here and nothing else, because each one costs time on every frame. */
	arrange() {
		const m = this.map;
		if (!m) return;
		const { satellite, contours, hillshade, slope, signed } = this.look;
		const some = any(this.picks);
		const from = (id: string, zoom: number) => m.getLayer(id)!.minzoom === zoom || m.setLayerZoomRange(id, zoom, 24);
		this.reveal('imagery', satellite);
		this.reveal('hillshade', hillshade && !satellite);
		this.reveal('slope', slope);
		this.reveal('contours', contours);
		this.reveal('contour-labels', contours);
		this.reveal('signed', this.known && signed && (!some || this.picks.towns.length > 0));
		from('signed', some ? TRAILS_MIN + 1 : LOOK_ZOOM);
		const b = m.getBounds();
		const view: BBox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
		for (const r of this.regions) {
			const on = overlaps(r.bbox, view) && (!some || reaches(this.picks, r));
			if (!m.getSource(`trails-${r.id}`)) {
				if (!on) continue;
				this.plant(r);
			}
			for (const kind in TRAIL_LAYERS) this.reveal(`${kind}-${r.id}`, on);
			from(`routes-${r.id}`, some ? TRAILS_MIN : LOOK_ZOOM);
		}
	}
	/** Adds a region's trails to the map, the first time they come into view. */
	private plant(r: Region) {
		const m = this.map!;
		const { id, source, lines, marks } = trailStyle(r);
		m.addSource(id, source);
		for (const l of lines) m.addLayer(l, 'picked');
		for (const l of marks) m.addLayer(l, 'draft-points');
		this.strain(r);
	}
	/** Keeps only the trails that the picked areas and the list's filters leave over. */
	sift() {
		const m = this.map;
		if (!m) return;
		this.draw('picked', edges(this.picks, this.regions));
		for (const r of this.regions) if (m.getSource(`trails-${r.id}`)) this.strain(r);
	}
	private strain(r: Region) {
		const near = nearby(this.picks, r);
		const ids = this.left?.get(r.id);
		const listed = ids && (ids.length ? ['match', ['get', 'id'], ids, true, false] : false);
		for (const [kind, own] of Object.entries(TRAIL_LAYERS)) {
			const rules = [own, near, kind.startsWith('route') ? listed : null].filter((v) => v !== null && v !== undefined);
			this.map!.setFilter(`${kind}-${r.id}`, (rules.length > 1 ? ['all', ...rules] : (rules[0] ?? null)) as never, { validate: false });
		}
	}
	/** Raises the 3D ground where hills are big enough to see. Further out it would cost time and show nothing. */
	async ground(zoom?: number) {
		const m = this.map;
		const on = () => this.look.three && (zoom ?? m!.getZoom()) >= GROUND_ZOOM;
		if (!m || on() === !!m.getTerrain()) return;
		await prepare(m, on());
		if (on() !== !!m.getTerrain()) m.setTerrain(on() ? GROUND : null);
	}
	/** The map has stopped moving. */
	rest() {
		const m = this.map;
		if (!m) return;
		const b = m.getBounds();
		const c = m.getCenter();
		this.sight = { box: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: m.getZoom() };
		this.arrange();
		void this.ground();
		void saveSetting('view', { center: [c.lng, c.lat], zoom: m.getZoom(), bearing: m.getBearing() });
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
