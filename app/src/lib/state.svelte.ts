import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import { db, saveSetting, setting, type Area, type List, type Trail } from './db.ts';
import { GROUND_ZOOM, LOOK_ZOOM, TRAILS_MIN } from './config.ts';
import { bounds, DEFAULT_PACE, overlaps, type BBox, type Pace, type Pt } from './geo.ts';
import { any, edges, includes, nearby, NOWHERE, reaches, type Picks } from './picks.ts';
import { prepare } from './programs.ts';
import { allHikes, localDate, type Hike, type Report } from './log.ts';
import { loadIndex, loadRegions, openTrail, signedNear, type Region } from './regions.ts';
import { DEFAULT_LOOK, DRAWN, GROUND, TRAIL_LAYERS, trailColor, trailStyle, type Look } from './style.ts';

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
	/** Hikes logged by hand. Recorded ones are in `own`. */
	log = $state.raw<Hike[]>([]);
	reports = $state.raw<Report[]>([]);
	hikes = $derived(allHikes(this.log, this.own));
	/** Trails that are in the log, were followed to the end, or are on the Done list. */
	done = $derived(new Set([...this.log.map((h) => h.key), ...this.own.flatMap((t) => t.followed ?? []), ...(this.lists.find((l) => l.id === 'done')?.items ?? [])]));
	/** The spot the pin marks. The name is set when it is a hut, a spring or something else with one. */
	pin = $state.raw<{ at: Pt; name?: string } | null>(null);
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
		const [look, pace, picks, log, reports] = await Promise.all([setting('look', {}), setting('pace', { ...DEFAULT_PACE }), setting('picks', NOWHERE), setting<Hike[]>('log', []), setting<Report[]>('reports', []), this.refresh()]);
		this.log = log;
		this.reports = reports;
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
		if (v.paint !== undefined) this.tint();
		if (v.been !== undefined) this.drawBeen();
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
		const { satellite, contours, hillshade, slope, signed, pois } = this.look;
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
			for (const kind in TRAIL_LAYERS) this.reveal(`${kind}-${r.id}`, on && (pois || !kind.startsWith('poi')));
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
		if (this.look.paint !== 'plain') void this.dye(r);
	}
	/** Colours the trails by what someone chose under Layers. */
	tint() {
		const m = this.map;
		if (m) for (const r of this.regions) if (m.getLayer(`routes-${r.id}`)) void this.dye(r);
	}
	private async dye(r: Region) {
		const { paint } = this.look;
		const hits = paint === 'plain' ? [] : await loadIndex(r).catch(() => []);
		if (paint !== this.look.paint) return; // chosen again in the meantime
		const saved = new Set(this.lists.filter((l) => l.id !== 'done').flatMap((l) => l.items));
		this.map!.setPaintProperty(`routes-${r.id}`, 'line-color', trailColor(paint, hits, this.done, saved), { validate: false });
	}
	drawBeen() {
		this.draw('been', this.look.been ? this.own.filter((t) => t.kind === 'recorded').flatMap((t) => t.parts) : []);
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
		if (this.look.paint === 'mine') this.tint();
	}

	async logHike(t: Trail, date = localDate()) {
		const hike: Hike = { id: crypto.randomUUID(), key: t.key, name: t.name, date, length: t.stats.length, up: t.stats.up };
		this.log = [...this.log, hike];
		await saveSetting('log', this.log);
		// The Done list keeps a copy of the trail, so it opens without signal.
		const list = this.lists.find((l) => l.id === 'done');
		if (list && !list.items.includes(t.key)) await this.toggle(list, t);
		else if (this.look.paint === 'mine') this.tint();
	}
	async removeHike(h: Hike) {
		this.log = this.log.filter((v) => v.id !== h.id);
		await saveSetting('log', this.log);
		const list = this.lists.find((l) => l.id === 'done');
		if (list?.items.includes(h.key) && !this.log.some((v) => v.key === h.key)) {
			await (await db).put('lists', { ...plain(list), items: list.items.filter((k) => k !== h.key) });
			await this.refresh();
		}
		if (this.look.paint === 'mine') this.tint();
	}
	async addReport(r: Omit<Report, 'id'>) {
		this.reports = [{ ...r, id: crypto.randomUUID() }, ...this.reports];
		await saveSetting('reports', this.reports);
	}
	async removeReport(r: Report) {
		this.reports = this.reports.filter((v) => v.id !== r.id);
		await saveSetting('reports', this.reports);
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
		this.drawBeen();
	}
	async removeOwn(t: Trail) {
		const store = await db;
		await store.delete('trails', t.key);
		for (const l of this.lists) if (l.items.includes(t.key)) await store.put('lists', { ...plain(l), items: l.items.filter((k) => k !== t.key) });
		if (this.trail?.key === t.key) this.closeTrail();
		await this.refresh();
		this.drawBeen();
	}
}

export const app = new AppState();
