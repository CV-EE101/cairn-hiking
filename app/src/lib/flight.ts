/** The 3D walk-through: plan the camera, load everything it will see, play it, then let the files go. */
import type { Map as MapLibre } from 'maplibre-gl';
import { TERRAIN_MAX } from './config.ts';
import { bearing } from './geo.ts';
import { reel } from './source.ts';
import type { Profile } from './terrain.ts';

const STEP = 1 / 20; // seconds between planned camera positions
const PITCH = 65;
type Pose = { i: number; brg: number };
export type Flight = { poses: Pose[]; zoom: number; seconds: number };

export function plan({ pts, d, total }: Pick<Profile, 'pts' | 'd' | 'total'>): Flight {
	// Long trails are flown higher up, so the ground never rushes past faster than it can be drawn.
	const zoom = 14 - Math.min(4, Math.max(0, Math.log2(total / 30000)));
	const seconds = Math.min(180, Math.max(20, total / 200));
	const look = 600 * 2 ** (14 - zoom);
	const index = (dist: number) => {
		let i = 0;
		let j = d.length - 1;
		while (i < j) {
			const m = (i + j) >> 1;
			if (d[m] < dist) i = m + 1;
			else j = m;
		}
		return i;
	};
	let brg = bearing(pts[0], pts[index(Math.min(look, total))]);
	const poses: Pose[] = [];
	const n = Math.ceil(seconds / STEP);
	for (let k = 0; k <= n; k++) {
		const done = (total * k) / n;
		const i = index(done);
		const ahead = index(Math.min(total, done + look));
		if (ahead > i) brg += (((bearing(pts[i], pts[ahead]) - brg + 540) % 360) - 180) * STEP * 0.7;
		poses.push({ i, brg });
	}
	return { poses, zoom, seconds };
}

const camera = (f: Flight, p: Profile, at: number) => {
	const a = Math.min(f.poses.length - 1, Math.floor(at));
	const b = Math.min(f.poses.length - 1, a + 1);
	const w = Math.min(1, at - a);
	const mix = (u: number, v: number) => u + (v - u) * w;
	const [q, r] = [p.pts[f.poses[a].i], p.pts[f.poses[b].i]];
	return { center: [mix(q[0], r[0]), mix(q[1], r[1])] as [number, number], zoom: f.zoom, pitch: PITCH, bearing: mix(f.poses[a].brg, f.poses[b].brg) };
};

/** Names of all map files the camera will need, found by asking the map at points along the way. */
function filesFor(map: MapLibre, f: Flight, p: Profile): string[] {
	const style = map.getStyle();
	const shown = new Set(style.layers.filter((l) => l.layout?.visibility !== 'none' && 'source' in l).map((l) => (l as { source: string }).source));
	const sources = Object.entries(style.sources).flatMap(([id, s]) => {
		const url = (s as { tiles?: string[] }).tiles?.[0];
		if (!shown.has(id) || !url?.startsWith('cairn://')) return [];
		const v = s as { tileSize?: number; minzoom?: number; maxzoom?: number };
		return [{ from: map.getSource(id), url: url.slice('cairn://'.length), tileSize: v.tileSize ?? 512, minzoom: v.minzoom ?? 0, maxzoom: v.maxzoom ?? 22 }];
	});
	// Heights feed the 3D ground, the shading, the contour lines and the slope colours.
	const ground = { from: undefined, url: 'terrain/{z}/{x}/{y}', tileSize: 512, minzoom: 0, maxzoom: TERRAIN_MAX };
	const names = new Set<string>();
	const back = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
	const every = Math.max(1, Math.floor(1 / STEP));
	// The map only draws on the next frame, so these moves are never seen.
	for (let k = 0; k < f.poses.length + every; k += every) {
		map.jumpTo(camera(f, p, Math.min(k, f.poses.length - 1)), { planning: true });
		for (const s of [...sources, ground])
			for (const t of map.coveringTiles({ tileSize: s.tileSize, minzoom: s.minzoom, maxzoom: s.maxzoom, roundZoom: s.tileSize === 256 })) {
				if (s.from?.hasTile?.(t) === false) continue;
				const { z, x, y } = t.canonical;
				const add = (x: number, y: number) => names.add(s.url.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`));
				add(x, y);
				// Contour lines join up across tile edges, so they read the neighbours too.
				if (s === ground && z >= 11) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) add(x + dx, y + dy);
			}
	}
	map.jumpTo(back, { planning: true });
	return [...names];
}

/** Load the whole walk-through into memory. Files that fail are left for the map to fetch itself. */
export async function prepare(map: MapLibre, f: Flight, p: Profile, signal: AbortSignal, progress: (part: number) => void) {
	const names = filesFor(map, f, p);
	let next = 0;
	let done = 0;
	await Promise.all(
		Array.from({ length: 12 }, async () => {
			while (next < names.length && !signal.aborted) {
				await reel.load(names[next++], signal).catch(() => {});
				progress(++done / names.length);
			}
		})
	);
}

/** Wait until the map has drawn what it is looking at, but never longer than the limit. */
const settled = (map: MapLibre, signal: AbortSignal, limit: number) =>
	new Promise<void>((ok) => {
		const end = () => (clearTimeout(timer), map.off('idle', end), signal.removeEventListener('abort', end), ok());
		const timer = setTimeout(end, limit);
		map.on('idle', end);
		signal.addEventListener('abort', end);
	});

export async function play(map: MapLibre, f: Flight, p: Profile, signal: AbortSignal, onmove: (i: number) => void) {
	const start = settled(map, signal, 9000);
	map.flyTo({ ...camera(f, p, 0), duration: 2500 });
	await start;
	await new Promise<void>((finish) => {
		let at = 0;
		let last = 0;
		let speed = 0;
		let waiting = 0;
		const frame = (now: number) => {
			if (signal.aborted) return finish();
			const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
			last = now;
			// If the map falls behind, ease to a stop and carry on once it has caught up.
			waiting = map.areTilesLoaded() ? 0 : waiting + dt;
			speed += ((waiting > 0.5 ? 0 : 1) - speed) * Math.min(1, dt * 4);
			if (waiting > 8) speed = 1; // something will never load: do not hang
			at = Math.min(f.poses.length - 1, at + (speed * dt) / STEP);
			onmove(f.poses[Math.floor(at)].i);
			map.jumpTo(camera(f, p, at));
			if (at >= f.poses.length - 1) finish();
			else requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	});
}
