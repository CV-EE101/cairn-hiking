<script lang="ts">
	import { onMount } from 'svelte';
	import { GRADES } from '../config.ts';
	import type { Stats, Trail } from '../db.ts';
	import { dist, duration, km, metres, walkingMinutes, type Pt } from '../geo.ts';
	import { fromGpx } from '../gpx.ts';
	import { route, type Leg } from '../router.ts';
	import { app } from '../state.svelte.ts';
	import { measure, profile, type Profile as P } from '../terrain.ts';
	import Profile from './Profile.svelte';

	type Draft = { points: Pt[]; legs: Leg[] };
	let draft = $state.raw<Draft>({ points: [], legs: [] });
	let history = $state.raw<Draft[]>([]);
	let freehand = $state(false);
	let maxGrade = $state(3);
	let busy = $state(false);
	let stats = $state.raw<Stats | null>(null);
	let p = $state.raw<P | null>(null);
	let name = $state('');
	const line = $derived(draft.legs.flatMap((l, i) => (i ? l.line.slice(1) : l.line)));
	const closed = $derived(draft.points.length > 2 && dist(draft.points[0], draft.points.at(-1)!) < 5);

	function set(next: Draft, remember = true) {
		if (remember) history = [...history, draft];
		draft = next;
		app.draw('draft', line.length ? [line] : [], next.points);
		const l = line;
		stats = null;
		p = null;
		if (l.length > 1)
			Promise.all([measure([l]), profile([l])]).then(
				([s, v]) => l === line && ((stats = s), (p = v)),
				() => l === line && (stats = { length: l.reduce((d, q, i) => d + (i ? dist(l[i - 1], q) : 0), 0), up: 0, down: 0, hi: 0, lo: 0 })
			);
	}
	async function add(to: Pt) {
		if (busy) return;
		const from = draft.points.at(-1);
		if (!from) return set({ points: [to], legs: [] });
		busy = true;
		try {
			const leg = await route(from, to, { maxGrade, freehand });
			// Keep the marks on the path itself, so the next stretch starts where this one ended.
			const points = [...draft.points.slice(0, -1), draft.legs.length ? from : leg.line[0], leg.line.at(-1)!];
			set({ points, legs: [...draft.legs, leg] });
		} catch (e) {
			app.say((e as Error).message);
		} finally {
			busy = false;
		}
	}
	const undo = () => {
		const last = history.at(-1);
		if (!last) return;
		history = history.slice(0, -1);
		set(last, false);
	};
	const reverse = () => set({ points: [...draft.points].reverse(), legs: [...draft.legs].reverse().map((l) => ({ ...l, line: [...l.line].reverse() })) });

	async function save() {
		const t: Trail = {
			key: `own:${crypto.randomUUID()}`,
			name: name.trim() || `Route of ${km(stats?.length ?? 0)}`,
			kind: 'drawn',
			parts: [p?.pts.length ? line.map((q) => [q[0], q[1]] as Pt) : line],
			stats: stats!,
			grade: 0,
			loop: closed,
			created: Date.now()
		};
		await app.saveOwn(t);
		set({ points: [], legs: [] }, false);
		history = [];
		name = '';
		app.showTrail(t);
		app.say('Route saved on this device.');
	}

	async function load(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		app.loading = 'Reading GPX…';
		try {
			let last: Trail | undefined;
			let n = 0;
			for (const f of input.files ?? []) {
				for (const t of await fromGpx(await f.text(), f.name.replace(/\.gpx$/i, ''))) {
					await app.saveOwn(t);
					last = t;
					n++;
				}
			}
			if (last) app.showTrail(last);
			app.say(n === 1 ? 'Imported and saved on this device.' : `${n} trails imported and saved on this device.`);
		} catch (err) {
			app.say(app.online ? (err as Error).message : 'Importing needs signal or a saved area, to read heights.');
		} finally {
			app.loading = '';
			input.value = '';
		}
	}

	onMount(() => {
		app.onTap = add;
		return () => {
			app.onTap = null;
			app.draw('draft', []);
		};
	});
</script>

<h2>Draw a route</h2>
<p class="note">{draft.points.length ? 'Tap the next point. The route follows the trails.' : 'Tap the map to place the start.'}</p>
<div class="row">
	<label class="grow">Hardest grade
		<select bind:value={maxGrade} disabled={freehand}>{#each GRADES as g, i (i)}{#if i}<option value={i}>{g.name}</option>{/if}{/each}</select>
	</label>
	<label class="check"><input type="checkbox" bind:checked={freehand} /> Freehand</label>
</div>
<div class="actions">
	<button onclick={undo} disabled={!history.length || busy}>Undo</button>
	<button onclick={reverse} disabled={draft.legs.length < 1 || busy}>Reverse</button>
	<button onclick={() => add(draft.points[0])} disabled={draft.points.length < 2 || closed || busy}>Close loop</button>
	<button onclick={() => set({ points: [], legs: [] })} disabled={!draft.points.length || busy}>Clear</button>
</div>
{#if busy}<p class="note">Finding the path…</p>{/if}
{#if stats}
	<dl>
		<div><dt>Distance</dt><dd>{km(stats.length)}</dd></div>
		<div><dt>Climb</dt><dd>{metres(stats.up)}</dd></div>
		<div><dt>Descent</dt><dd>{metres(stats.down)}</dd></div>
		<div><dt>Walking time</dt><dd>{duration(walkingMinutes(stats.length, stats.up, stats.down, app.pace))}</dd></div>
	</dl>
	{#if p}<Profile {p} />{/if}
	{#if draft.legs.some((l) => l.via === 'saved')}<p class="note">Part of this was routed from the saved path network.</p>{/if}
	<form class="row" onsubmit={(e) => (e.preventDefault(), void save())}>
		<input placeholder="Name this route" bind:value={name} aria-label="Route name" /><button class="main">Save route</button>
	</form>
{/if}
<hr />
<h2>Import GPX</h2>
<p class="note">Files from AllTrails, Komoot or a watch all work.</p>
<label class="file"><input type="file" accept=".gpx,application/gpx+xml" multiple onchange={load} /><span>Choose files</span></label>
