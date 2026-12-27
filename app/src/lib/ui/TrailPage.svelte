<script lang="ts">
	import { untrack } from 'svelte';
	import { stopsAlong, trailsNear, type Stop } from '../along.ts';
	import { GRADES } from '../config.ts';
	import { areaNotices, swissClosures, type Notice } from '../closures.ts';
	import type { Trail } from '../db.ts';
	import { DIFFICULTY, difficulty, effort } from '../effort.ts';
	import { duration, km, metres, walkingMinutes, type Pt } from '../geo.ts';
	import { plan, play, prepare } from '../flight.ts';
	import { saveFile, toGpx } from '../gpx.ts';
	import { day, localDate } from '../log.ts';
	import { recorder } from '../recorder.svelte.ts';
	import { reel } from '../source.ts';
	import { app } from '../state.svelte.ts';
	import { heights, profile, type Profile as P } from '../terrain.ts';
	import Notes from './Notes.svelte';
	import Photos from './Photos.svelte';
	import Profile from './Profile.svelte';
	import Stops from './Stops.svelte';
	import Weather from './Weather.svelte';

	let { t }: { t: Trail } = $props();
	let p = $state.raw<P | null>(null);
	let noProfile = $state(false);
	let at = $state<number | null>(null);
	let flight = $state.raw<AbortController | null>(null);
	let loaded = $state<number | null>(null);
	let picking = $state(false);
	let newList = $state('');
	let renaming = $state(false);
	let name = $state('');
	const time = $derived(walkingMinutes(t.stats.length, t.stats.up, t.stats.down, app.pace));
	const grade = $derived(GRADES[t.grade]);
	let closed = $state.raw<Notice[]>([]);
	let unsure = $state(false);
	let stops = $state.raw<Stop[] | null>(null);
	let near = $state.raw<Awaited<ReturnType<typeof trailsNear>>>([]);
	let logging = $state(false);
	let when = $state(localDate());
	const start = $derived(t.parts[0][0]);
	const top = $derived(p?.pts.length ? p.pts[p.h.reduce((best, h, i) => (h > p!.h[best] ? i : best), 0)] : null);
	const directions = (q: Pt) => `https://www.google.com/maps/dir/?api=1&destination=${q[1].toFixed(5)}%2C${q[0].toFixed(5)}`;
	const walks = $derived(app.hikes.filter((h) => h.key === t.key || app.own.some((o) => o.key === h.key && o.followed === t.key)));
	const kept = $derived(app.lists.some((l) => l.items.includes(t.key)));

	$effect(() => {
		const trail = t;
		p = null;
		noProfile = false;
		profile(trail.parts).then(
			(v) => trail === t && (p = v),
			() => (noProfile = true)
		);
		return () => untrack(() => flight?.abort());
	});
	$effect(() => {
		const trail = t;
		closed = areaNotices(trail.parts);
		unsure = false;
		const stop = new AbortController();
		swissClosures(trail.parts, stop.signal).then(
			(v) => trail === t && v && (closed = [...v, ...closed]),
			() => trail === t && !stop.signal.aborted && (unsure = true)
		);
		return () => stop.abort();
	});

	$effect(() => {
		const trail = t;
		stops = null;
		near = [];
		stopsAlong(trail).then((v) => trail === t && (stops = v), () => {});
		if (trail.kind === 'route') trailsNear(trail).then((v) => trail === t && (near = v), () => {});
	});

	async function share() {
		const url = `${location.origin}/#${t.key}`;
		try {
			if (navigator.share && matchMedia('(pointer: coarse)').matches) return void (await navigator.share({ title: t.name, url }));
			await navigator.clipboard.writeText(url);
			app.say('Link copied.');
		} catch (e) {
			if ((e as Error).name !== 'AbortError') app.say(`Copy this link: ${url}`);
		}
	}
	async function log() {
		await app.logHike(t, when);
		logging = false;
		app.say('Added to your hikes.');
	}
	async function fly() {
		if (flight) return flight.abort();
		if (!p || !app.map) return;
		const map = app.map;
		const run = p;
		const mine = (flight = new AbortController());
		try {
			if (!app.look.three) app.setLook({ three: true });
			map.stop();
			const f = plan(run);
			await app.ground(f.zoom);
			loaded = 0;
			await prepare(map, f, run, mine.signal, (v) => (loaded = v));
			loaded = null;
			if (!mine.signal.aborted) await play(map, f, run, mine.signal, (i) => (at = i));
		} finally {
			reel.clear();
			loaded = null;
			if (flight === mine) flight = null;
		}
	}

	async function exportGpx() {
		// Fill in heights where the line has none, so watches show climb. The line itself stays as it was.
		const parts = await Promise.all(
			t.parts.map(async (l) => {
				if (l.every((q) => q[2] !== undefined)) return l;
				const h = await heights(l).catch(() => null);
				return h ? l.map((q, i) => [q[0], q[1], h[i]] as Pt) : l;
			})
		);
		saveFile(t.name, toGpx({ ...t, parts }));
	}
	async function follow() {
		if (recorder.active) return app.say('Finish the current recording first.');
		await recorder.start(t);
		app.tab = 'record';
	}
	async function rename() {
		await app.saveOwn({ ...t, name: name.trim() || t.name });
		app.showTrail({ ...t, name: name.trim() || t.name }, false);
		renaming = false;
	}
	async function remove() {
		if (confirm(`Delete “${t.name}” from this device? This cannot be undone.`)) await app.removeOwn(t);
	}
</script>

<article>
	<button class="back" onclick={() => app.closeTrail()}>← Back to trails</button>
	{#if renaming}
		<form
			class="row"
			onsubmit={(e) => {
				e.preventDefault();
				void rename();
			}}
		>
			<input bind:value={name} aria-label="Name" /><button class="main">Save</button>
		</form>
	{:else}
		<h2>{t.name}</h2>
	{/if}
	<p class="sub">
		{#if t.ref && t.ref !== t.name}<span class="tag">{t.ref}</span>{/if}
		<span class="grade" style:--c={t.kind === 'route' ? DIFFICULTY[difficulty({ g: t.grade, l: t.stats.length, up: t.stats.up })].color : 'var(--quiet)'}>{t.kind === 'route' ? (t.grade ? grade.name : `${effort(t.stats.length, t.stats.up)} (estimated)`) : { drawn: 'Your route', imported: 'Imported', recorded: 'Recorded' }[t.kind]}</span>
		{#if t.loop}<span>Loop</span>{/if}
	</p>
	{#each closed as c (c.title)}
		<div class="closed" role="note">
			<strong>{c.title}</strong>
			<p>{c.text}</p>
			<a href={c.link} target="_blank" rel="noopener">More</a> <small>{c.from}</small>
		</div>
	{/each}
	{#if unsure}<p class="note">Could not check for closures just now.</p>{/if}
	<dl>
		<div><dt>Distance</dt><dd>{km(t.stats.length)}</dd></div>
		<div><dt>Climb</dt><dd>{metres(t.stats.up)}</dd></div>
		<div><dt>Descent</dt><dd>{metres(t.stats.down)}</dd></div>
		<div><dt>{t.seconds ? 'Time taken' : 'Walking time'}</dt><dd>{duration(t.seconds ? t.seconds / 60 : time)}</dd></div>
	</dl>
	{#if p}<Profile {p} bind:at />{:else if noProfile}<p class="note">Heights are not saved for this trail, so there is no profile without signal.</p>{:else}<p class="note">Reading heights…</p>{/if}

	<div class="actions">
		<button class="main" onclick={() => (picking = !picking)} aria-expanded={picking}>{kept ? '♥ Saved' : '♡ Save'}</button>
		<button onclick={follow}>Follow</button>
		<button onclick={fly} disabled={!p}>{loaded !== null ? `Loading ${Math.round(loaded * 100)}% · Cancel` : flight ? 'Stop' : 'Fly through'}</button>
		<a class="button" href={directions(start)} target="_blank" rel="noopener noreferrer">Directions to start</a>
		<button onclick={() => (logging = !logging)} aria-expanded={logging}>{walks.length || app.done.has(t.key) ? '✓ Hiked' : 'Mark as hiked'}</button>
		<button onclick={exportGpx}>Export GPX</button>
		{#if t.kind === 'route'}<button onclick={share}>Share</button>{/if}
		<button onclick={() => app.fit(t.parts.flat())}>Show all</button>
		{#if t.kind !== 'route'}
			<button onclick={() => ((name = t.name), (renaming = true))}>Rename</button>
			<button class="danger" onclick={remove}>Delete</button>
		{/if}
	</div>
	{#if logging}
		<div class="lists">
			{#each walks as h (h.id)}<p class="walk">{day(h.date)}{#if h.id === h.key}, recorded{:else}<button class="quiet" onclick={() => app.removeHike(h)} aria-label="Remove the hike on {day(h.date)}">Remove</button>{/if}</p>{/each}
			<form class="row" onsubmit={(e) => (e.preventDefault(), void log())}>
				<input type="date" bind:value={when} max={localDate()} required aria-label="Date of the hike" /><button class="main">Add hike</button>
			</form>
		</div>
	{/if}
	{#if picking}
		<div class="lists">
			{#each app.lists as l (l.id)}
				<label><input type="checkbox" checked={l.items.includes(t.key)} onchange={() => app.toggle(l, t)} /> {l.name}</label>
			{/each}
			<form
				class="row"
				onsubmit={async (e) => {
					e.preventDefault();
					if (newList.trim()) await app.addList(newList.trim());
					newList = '';
				}}
			>
				<input placeholder="New list, such as Dolomites 2027" bind:value={newList} aria-label="New list name" /><button>Add</button>
			</form>
		</div>
	{/if}

	{#if stops?.length}
		<h3>On the way</h3>
		<Stops {stops} />
	{/if}
	{#if app.online}
		{#if top}<Weather at={top} height={t.stats.hi || top[2] || 0} />{/if}
		<Photos {t} />
	{/if}
	<Notes {t} />
	{#if near.length}
		<h3>Trails starting nearby</h3>
		<ul class="list">
			{#each near as { hit: h, away } (h.region + h.id)}
				<li><button onclick={() => app.show(`region:${h.region}:${h.id}`)}><strong>{h.n}</strong><small>{km(h.l)} · ↑ {metres(h.up)} · starts {km(away)} away</small></button></li>
			{/each}
		</ul>
	{/if}

	{#if t.kind === 'route'}
		<h3>About this trail</h3>
		<p class="note">
			{#if !t.grade}
				Nobody has graded this trail{t.by ? '' : ' in OpenStreetMap'} yet. “{effort(t.stats.length, t.stats.up)}” is estimated from distance and climb only. It cannot see steep drops, scrambling or snow.
			{:else if (t.graded ?? 1) < 0.9}
				Graded by its hardest marked section. Only {Math.round((t.graded ?? 0) * 100)}% of the trail has a grade, so expect surprises.
			{:else}
				Graded by its hardest section.
			{/if}
			A path on the map is not proof that it is safe or open.
		</p>
		{#if t.parts.length > 1 || t.missing}
			<p class="note">This route has branches or gaps in the map data, so distance and climb cover all {t.parts.length} pieces added together.</p>
		{/if}
		{#if t.notes}<p>{t.notes}</p>{/if}
		<p class="note">
			{#if t.edited}Last edited {t.by ? `by ${t.by}` : 'in OpenStreetMap'} on {t.edited}. {/if}
			{#if t.source}<a href={t.source} target="_blank" rel="noopener">Map data{t.by ? ` from ${t.by}` : ''}</a>{/if}
			{#if t.website && /^https?:/.test(t.website)}· <a href={t.website} target="_blank" rel="noopener">Website</a>{/if}
		</p>
	{/if}
</article>

<style>
	h2 {
		margin: 0.4rem 0 0.3rem;
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
		margin: 0 0 0.75rem;
		font-size: 0.88rem;
	}
	.closed {
		border-left: 4px solid #b91c1c;
		background: var(--wash);
		border-radius: 6px;
		padding: 0.6rem 0.8rem;
		margin: 0 0 0.75rem;
		font-size: 0.9rem;
	}
	.closed p {
		margin: 0.2rem 0 0.3rem;
	}
	.walk {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
		font-size: 0.9rem;
	}
	.lists {
		display: grid;
		gap: 0.6rem;
		padding: 0.8rem;
		margin-top: 0.6rem;
		background: var(--wash);
		border-radius: 8px;
	}
</style>
