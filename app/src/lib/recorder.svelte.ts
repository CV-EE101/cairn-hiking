import { stopsAlong, type Stop } from './along.ts';
import { db, saveSetting, setting, type Trail } from './db.ts';
import { bearing, climb, compass, dist, progress, type Pt } from './geo.ts';
import { covered } from './log.ts';
import { app } from './state.svelte.ts';
import { measure, profile, type Profile } from './terrain.ts';

const OFF_ROUTE = 50; // metres
const OFF_ROUTE_FOR = 30_000; // milliseconds

/** Decides when to sound the off-route alert. Kept apart from the GPS so it can be tested. */
export class OffRoute {
	private since: number | null = null;
	private warned = false;
	check(off: number, accuracy: number, now: number): boolean {
		// Poor GPS alone should never sound the alert.
		if (off - Math.min(accuracy, 100) * 0.5 <= OFF_ROUTE) {
			this.since = null;
			this.warned = false;
			return false;
		}
		this.since ??= now;
		if (!this.warned && now - this.since >= OFF_ROUTE_FOR) return (this.warned = true);
		return false;
	}
}

/** A route without heights. */
function flat(parts: Pt[][]): Profile {
	const out: Profile = { d: [], h: [], pts: [], total: 0 };
	for (const part of parts)
		part.forEach((p, i) => {
			if (i) out.total += dist(part[i - 1], p);
			out.d.push(out.total);
			out.h.push(0);
			out.pts.push(p);
		});
	return out;
}

class Recorder {
	active = $state(false);
	paused = $state(false);
	line = $state.raw<Pt[]>([]);
	started = $state(0);
	length = $state(0);
	follow = $state.raw<Trail | null>(null);
	off = $state(0);
	left = $state(0);
	/** Which way back to the route, in words. */
	back = $state('');
	/** Heights along the route that is followed, and how far along it the hiker is. */
	path = $state.raw<Profile | null>(null);
	along = $state(0);
	/** Climb and descent still to come. */
	ahead = $derived.by(() => {
		if (!this.path) return null;
		const i = this.path.d.findIndex((d) => d >= this.along);
		return climb(this.path.h.slice(Math.max(0, i)));
	});
	stops = $state.raw<Stop[]>([]);
	/** The map keeps the hiker in the middle. */
	centred = $state(false);
	alarm = $state(false);
	problem = $state('');
	private watch: number | undefined;
	private lock: WakeLockSentinel | undefined;
	private guard = new OffRoute();
	private last = 0;
	private sound: AudioContext | undefined;

	locate() {
		if (this.watch !== undefined) return;
		if (!navigator.geolocation) {
			this.problem = 'This device does not share its position.';
			return;
		}
		this.watch = navigator.geolocation.watchPosition(
			(p) => this.fix([p.coords.longitude, p.coords.latitude, p.coords.altitude ?? undefined], p.coords.accuracy, p.timestamp),
			(e) => {
				this.problem = e.code === 1 ? 'Allow location access for this site to see where you are.' : 'Waiting for a GPS signal…';
				if (e.code === 1) this.stopWatch();
			},
			{ enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 }
		);
	}
	private stopWatch() {
		if (this.watch !== undefined) navigator.geolocation.clearWatch(this.watch);
		this.watch = undefined;
	}

	private async fix(at: Pt, acc: number, time: number) {
		this.problem = '';
		app.here = { at, acc };
		if (this.centred) app.map?.easeTo({ center: [at[0], at[1]], duration: 600 });
		if (!this.active || this.paused) return;
		if (this.path) {
			const n = progress(this.path.pts, this.path.d, at, this.along);
			this.off = n.off;
			this.back = compass(bearing(at, n.at));
			// Someone who has wandered off has not got any further along the route.
			if (n.off <= OFF_ROUTE * 2) this.along = n.along;
			this.left = Math.max(0, this.path.total - this.along);
			if (this.guard.check(n.off, acc, Date.now())) this.warn();
			if (n.off <= OFF_ROUTE) this.alarm = false;
		}
		if (acc > 60) return; // too vague to draw
		const prev = this.line.at(-1);
		const moved = prev ? dist(prev, at) : Infinity;
		if (moved < Math.max(4, acc * 0.3) || time - this.last < 2000) return;
		this.last = time;
		if (prev) this.length += moved;
		this.line = [...this.line, at];
		app.draw('track', [this.line]);
		await (await db).add('live', { at, time, acc }); // on disk straight away, so a crash loses nothing
	}

	private warn() {
		this.alarm = true;
		navigator.vibrate?.([400, 200, 400, 200, 400]);
		const s = this.sound;
		if (!s) return;
		for (let i = 0; i < 4; i++) {
			const o = s.createOscillator();
			const g = s.createGain();
			o.frequency.value = i % 2 ? 660 : 880;
			g.gain.value = 0.3;
			o.connect(g).connect(s.destination);
			o.start(s.currentTime + i * 0.35);
			o.stop(s.currentTime + i * 0.35 + 0.25);
		}
	}

	private async awake() {
		try {
			if (this.active && document.visibilityState === 'visible') this.lock = await navigator.wakeLock?.request('screen');
		} catch {
			/* the phone may refuse on low battery */
		}
	}

	async start(follow: Trail | null) {
		this.sound ??= new AudioContext(); // needs a tap to be allowed
		await (await db).clear('live');
		this.line = [];
		this.length = 0;
		this.started = Date.now();
		this.along = 0;
		this.off = 0;
		this.setRoute(follow);
		this.guard = new OffRoute();
		this.alarm = false;
		this.active = true;
		this.paused = false;
		await saveSetting('recording', { started: this.started, follow });
		document.addEventListener('visibilitychange', this.onVisible);
		void this.awake();
		this.locate();
	}
	/** Takes a route to follow, with its heights and what lies on the way. */
	private setRoute(t: Trail | null) {
		this.follow = t;
		this.path = null;
		this.stops = [];
		this.left = t?.stats.length ?? 0;
		if (!t) return;
		// Heights may be missing without signal. The line alone is enough to follow.
		profile(t.parts)
			.catch(() => flat(t.parts))
			.then((p) => this.follow === t && p.pts.length > 1 && (this.path = p));
		stopsAlong(t).then(
			(s) => this.follow === t && (this.stops = s ?? []),
			() => {}
		);
	}
	/** Follow the same route from its other end. */
	async turnRound() {
		const t = this.follow;
		if (!t) return;
		const length = this.path?.total ?? t.stats.length;
		// Someone at the start of a loop is at its start in the other direction too.
		const ends = t.parts.flat();
		const loop = dist(ends[0], ends.at(-1)!) < 100;
		this.along = loop && this.along < 100 ? 0 : Math.max(0, length - this.along);
		this.setRoute({ ...t, parts: [...t.parts].reverse().map((p) => [...p].reverse()), stats: { ...t.stats, up: t.stats.down, down: t.stats.up } });
		await saveSetting('recording', { started: this.started, follow: this.follow });
	}
	private onVisible = () => void this.awake();

	/** Picks up a recording that was cut off by a crash or a flat battery. */
	async resume() {
		const r = await setting<{ started: number; follow: Trail | null } | null>('recording', null);
		if (!r || this.active) return;
		const points = await (await db).getAll('live');
		this.line = points.map((p) => p.at);
		this.length = this.line.reduce((s, p, i) => s + (i ? dist(this.line[i - 1], p) : 0), 0);
		this.started = r.started;
		this.setRoute(r.follow);
		this.active = true;
		this.paused = true;
		document.addEventListener('visibilitychange', this.onVisible);
		app.draw('track', [this.line]);
		app.say('Your last recording was picked up where it stopped. Press Resume to carry on.');
	}

	unpause() {
		this.sound ??= new AudioContext();
		this.paused = false;
		void this.awake();
		this.locate();
	}

	async finish(keep: boolean): Promise<Trail | null> {
		const seconds = Math.round((Date.now() - this.started) / 1000);
		let t: Trail | null = null;
		if (keep && this.line.length > 1) {
			// GPS heights jump about, so terrain heights are used where they can be had.
			const flat = this.line.map((p) => [p[0], p[1]] as Pt);
			const stats = await measure([flat]).catch(() => ({ length: this.length, up: 0, down: 0, hi: 0, lo: 0 }));
			t = {
				key: `own:${crypto.randomUUID()}`,
				name: `Hike on ${new Date(this.started).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
				kind: 'recorded',
				parts: [flat],
				stats,
				grade: 0,
				loop: dist(flat[0], flat.at(-1)!) < 100,
				created: this.started,
				seconds,
				...(this.follow && covered(flat, this.follow.parts) >= 0.8 && { followed: this.follow.key })
			};
			await app.saveOwn(t);
		}
		this.active = false;
		this.alarm = false;
		this.centred = false;
		this.setRoute(null);
		this.line = [];
		app.draw('track', []);
		document.removeEventListener('visibilitychange', this.onVisible);
		void this.lock?.release();
		await saveSetting('recording', null);
		await (await db).clear('live');
		return t;
	}
}

export const recorder = new Recorder();
