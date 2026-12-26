import { SAC, services, APP_ID } from './config.ts';
import { bounds, decode, dist, tileX, tileY, walkingMinutes, type BBox, type Pt } from './geo.ts';
import { covers, loadNet, loadRegions, type Edge } from './regions.ts';

export type Leg = { line: Pt[]; via: 'online' | 'saved' | 'straight' };

async function online(a: Pt, b: Pt, maxGrade: number): Promise<Pt[]> {
	const r = await fetch(services.router, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		signal: AbortSignal.timeout(12000),
		body: JSON.stringify({
			id: APP_ID,
			locations: [a, b].map(([lon, lat]) => ({ lon, lat })),
			costing: 'pedestrian',
			costing_options: { pedestrian: { max_hiking_difficulty: maxGrade, use_tracks: 1, walkway_factor: 0.9 } },
			directions_type: 'none'
		})
	});
	if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `Router: ${r.status}`);
	const legs = (await r.json()).trip.legs as { shape: string }[];
	return legs.flatMap((l) => decode(l.shape, [1e6, 1e6]).map(([lat, lon]) => [lon, lat] as Pt));
}

class Heap {
	private a: [number, number][] = [];
	get size() {
		return this.a.length;
	}
	push(cost: number, node: number) {
		const a = this.a;
		let i = a.length;
		a.push([cost, node]);
		while (i) {
			const p = (i - 1) >> 1;
			if (a[p][0] <= a[i][0]) break;
			[a[p], a[i]] = [a[i], a[p]];
			i = p;
		}
	}
	pop() {
		const a = this.a;
		const top = a[0];
		const last = a.pop()!;
		if (a.length) {
			a[0] = last;
			for (let i = 0; ; ) {
				let c = 2 * i + 1;
				if (c >= a.length) break;
				if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++;
				if (a[i][0] <= a[c][0]) break;
				[a[i], a[c]] = [a[c], a[i]];
				i = c;
			}
		}
		return top;
	}
}

const KIND_COST = [1, 1.1, 1.25, 1.7];

/** Route over a set of path pieces. Exported on its own so it can be tested without a map. */
export function routeOver(edges: Edge[], a: Pt, b: Pt, maxGrade: number): Pt[] | null {
	const lines = new Map<number, Pt[]>();
	const line = (i: number) => {
		let l = lines.get(i);
		if (!l) lines.set(i, (l = decode(edges[i][7]) as Pt[]));
		return l;
	};
	const out = new Map<number, { to: number; edge: number; back: boolean; cost: number }[]>();
	const at = new Map<number, Pt>();
	// Closest path to each end; the router may start part-way along it.
	const snap = [a, b].map(() => ({ off: Infinity, edge: -1, index: 0, spot: a }));
	const add = (n: number, v: { to: number; edge: number; back: boolean; cost: number }) => {
		const l = out.get(n);
		if (l) l.push(v);
		else out.set(n, [v]);
	};
	edges.forEach((e, i) => {
		if (e[5] > maxGrade) return;
		const l = line(i);
		at.set(e[0], l[0]);
		at.set(e[1], l[l.length - 1]);
		add(e[0], { to: e[1], edge: i, back: false, cost: walkingMinutes(e[2], e[3], e[4]) * KIND_COST[e[6]] });
		add(e[1], { to: e[0], edge: i, back: true, cost: walkingMinutes(e[2], e[4], e[3]) * KIND_COST[e[6]] });
		[a, b].forEach((p, k) => {
			const s = closest(l, p);
			if (s.off < snap[k].off) snap[k] = { ...s, edge: i };
		});
	});
	if (snap.some((s) => s.edge < 0 || s.off > 500)) return null;
	const [s, t] = snap;
	const from = line(s.edge);
	const to = line(t.edge);
	if (s.edge === t.edge) {
		return s.index <= t.index
			? [s.spot, ...from.slice(s.index + 1, t.index + 1), t.spot]
			: [s.spot, ...from.slice(t.index + 1, s.index + 1).reverse(), t.spot];
	}
	const share = (l: Pt[], idx: number, spot: Pt) => {
		let before = dist(l[idx], spot);
		for (let i = 1; i <= idx; i++) before += dist(l[i - 1], l[i]);
		let all = 0;
		for (let i = 1; i < l.length; i++) all += dist(l[i - 1], l[i]);
		return all ? Math.min(1, before / all) : 0;
	};
	const sf = share(from, s.index, s.spot);
	const tf = share(to, t.index, t.spot);
	const se = edges[s.edge];
	const te = edges[t.edge];
	const cost = (e: Edge, back: boolean) =>
		walkingMinutes(e[2], back ? e[4] : e[3], back ? e[3] : e[4]) * KIND_COST[e[6]];
	const guess = (n: number) => (dist(at.get(n)!, t.spot) / 4000) * 60;

	const best = new Map<number, number>();
	const prev = new Map<number, { from: number; edge: number; back: boolean }>();
	const heap = new Heap();
	const start = (n: number, c: number) => {
		if (c < (best.get(n) ?? Infinity)) {
			best.set(n, c);
			heap.push(c + guess(n), n);
		}
	};
	start(se[0], cost(se, true) * sf);
	start(se[1], cost(se, false) * (1 - sf));
	const finish = new Map<number, number>([[te[0], cost(te, false) * tf]]);
	finish.set(te[1], Math.min(finish.get(te[1]) ?? Infinity, cost(te, true) * (1 - tf)));
	let goal = { cost: Infinity, node: -1 };
	const done = new Set<number>();
	while (heap.size) {
		const [f, n] = heap.pop();
		if (f >= goal.cost) break;
		if (done.has(n)) continue;
		done.add(n);
		const g = best.get(n)!;
		const end = finish.get(n);
		if (end !== undefined && g + end < goal.cost) goal = { cost: g + end, node: n };
		for (const v of out.get(n) ?? []) {
			const c = g + v.cost;
			if (c < (best.get(v.to) ?? Infinity)) {
				best.set(v.to, c);
				prev.set(v.to, { from: n, edge: v.edge, back: v.back });
				heap.push(c + guess(v.to), v.to);
			}
		}
	}
	if (goal.node < 0) return null;
	const steps: Pt[][] = [];
	let n = goal.node;
	for (let p = prev.get(n); p; p = prev.get(n)) {
		steps.push(p.back ? [...line(p.edge)].reverse() : line(p.edge));
		n = p.from;
	}
	steps.reverse();
	const head = n === se[1] ? from.slice(s.index + 1) : from.slice(0, s.index + 1).reverse();
	const tail = goal.node === te[0] ? to.slice(0, t.index + 1) : to.slice(t.index + 1).reverse();
	const all = [s.spot, ...head, ...steps.flat(), ...tail, t.spot];
	return all.filter((p, i) => !i || dist(p, all[i - 1]) > 0.5);
}

function closest(l: Pt[], p: Pt) {
	const k = Math.cos((p[1] * Math.PI) / 180) * 111195;
	let best = { off: Infinity, index: 0, spot: l[0] };
	for (let i = 1; i < l.length; i++) {
		const ax = (l[i - 1][0] - p[0]) * k;
		const ay = (l[i - 1][1] - p[1]) * 111195;
		const dx = (l[i][0] - p[0]) * k - ax;
		const dy = (l[i][1] - p[1]) * 111195 - ay;
		const l2 = dx * dx + dy * dy;
		const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
		const off = Math.hypot(ax + t * dx, ay + t * dy);
		if (off < best.off)
			best = {
				off,
				index: i - 1,
				spot: [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * t, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * t]
			};
	}
	return best;
}

async function offline(a: Pt, b: Pt, maxGrade: number): Promise<Pt[] | null> {
	const region = (await loadRegions()).find((r) => covers(r, a) && covers(r, b));
	if (!region) return null;
	const have = new Set(region.net);
	for (const margin of [0.03, 0.12]) {
		const [w, s, e, n] = bounds([a, b]);
		const box: BBox = [w - margin, s - margin, e + margin, n + margin];
		const edges: Edge[] = [];
		for (let x = Math.floor(tileX(box[0], 11)); x <= tileX(box[2], 11); x++)
			for (let y = Math.floor(tileY(box[3], 11)); y <= tileY(box[1], 11); y++) {
				const cell = `11-${x}-${y}`;
				if (have.has(cell)) edges.push(...((await loadNet(region.id, cell).catch(() => null)) ?? []));
			}
		const line = routeOver(edges, a, b, maxGrade);
		if (line) return line;
	}
	return null;
}

export async function route(a: Pt, b: Pt, opts: { maxGrade: number; freehand: boolean }): Promise<Leg> {
	if (opts.freehand) return { line: [a, b], via: 'straight' };
	let problem = '';
	if (navigator.onLine) {
		try {
			return { line: await online(a, b, opts.maxGrade), via: 'online' };
		} catch (e) {
			problem = (e as Error).message;
		}
	}
	const line = await offline(a, b, opts.maxGrade);
	if (line) return { line, via: 'saved' };
	throw new Error(
		navigator.onLine
			? `No path found up to ${SAC[opts.maxGrade].replaceAll('_', ' ')} (${problem}). Raise the grade or switch to freehand.`
			: 'No signal, and the path network here is not saved. Switch to freehand or save this area first.'
	);
}
