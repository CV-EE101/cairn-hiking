<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { GRADES, LOOK_ZOOM } from '../config.ts';
	import { effort } from '../effort.ts';
	import { duration, km, metres, overlaps, walkingMinutes } from '../geo.ts';
	import { any, around, holds, inSight, NOWHERE, reaches } from '../picks.ts';
	import { findPlaces, type Place } from '../places.ts';
	import { inView, loadIndex, type Hit } from '../regions.ts';
	import { app } from '../state.svelte.ts';
	import Areas from './Areas.svelte';
	import TrailPage from './TrailPage.svelte';

	let text = $state('');
	let hits = $state.raw<Hit[]>([]);
	/** Ids of the regions whose lists are in `hits`. */
	let loaded = $state('');
	let areas = $state(false);
	let filters = $state(false);
	let maxKm = $state(40);
	let minKm = $state(0);
	let maxUp = $state(3000);
	let maxGrade = $state(6);
	let loop = $state(false);
	let hut = $state(false);
	let water = $state(false);
	let sort = $state<'long' | 'short' | 'climb'>('short');
	let places = $state.raw<Place[] | null>(null);
	let limit = $state(40);

	const active = $derived(minKm > 0 || maxKm < 40 || maxUp < 3000 || maxGrade < 6 || loop || hut || water);
	const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	const query = $derived(fold(text.trim()));
	const some = $derived(any(app.picks));
	const picked = $derived([...app.regions.filter((r) => app.picks.regions.includes(r.id)), ...app.picks.towns]);
	// Zoomed far out with no area picked, the map draws no trails and there is nothing to list.
	const far = $derived(!some && (app.sight?.zoom ?? 0) < LOOK_ZOOM);
	const lost = $derived(far && !query);
	const here = $derived(app.regions.filter((r) => (some ? reaches(app.picks, r) : !far && !!app.sight && inView(r, app.sight.box))));
	// Lists only exist for the built regions; elsewhere "0 trails" would be misleading.
	const outside = $derived(app.known && !query && !far && !here.length);
	// Only the lists that are needed are loaded. A search by name looks through all of them.
	const need = $derived((query ? app.regions : here).map((r) => r.id).join(' '));
	const passing = $derived(
		hits.filter(
			(h) =>
				h.l >= minKm * 1000 &&
				(maxKm === 40 || h.l <= maxKm * 1000) &&
				(maxUp === 3000 || h.up <= maxUp) &&
				(maxGrade === 6 || (h.g > 0 && h.g <= maxGrade)) &&
				(!loop || h.lp) &&
				(!hut || h.h) &&
				(!water || h.w)
		)
	);
	const shown = $derived(
		(query
			? passing.filter((h) => fold(`${h.n} ${h.r}`).includes(query))
			: far || outside
				? []
				: passing.filter((h) => overlaps(h.b, app.sight!.box) && (!some || holds(app.picks, h)))
		).sort((a, b) => (sort === 'long' ? b.l - a.l : sort === 'climb' ? b.up - a.up : a.l - b.l))
	);
	const loading = $derived(!app.known || (need !== '' && loaded !== need));

	$effect(() => {
		const ids = need;
		if (!ids || ids === untrack(() => loaded)) return;
		const regions = untrack(() => app.regions).filter((r) => ids.split(' ').includes(r.id));
		Promise.all(regions.map((r) => loadIndex(r).catch(() => []))).then((v) => {
			if (ids === need) [hits, loaded] = [v.flat(), ids];
		});
	});
	$effect(() => {
		void app.sight;
		limit = 40;
	});
	// The map shows the same trails as the list.
	$effect(() => {
		if (!active || !loaded) return app.filter(null);
		const left = new Map(loaded.split(' ').map((id) => [id, [] as number[]]));
		for (const h of passing) left.get(h.region)?.push(h.id);
		app.filter(left);
	});

	async function search(e: Event) {
		e.preventDefault();
		if (!text.trim()) return void (places = null);
		if (!app.online) return app.say('Place search needs signal. Saved trails are still searched by name.');
		app.loading = 'Searching…';
		try {
			places = await findPlaces(text.trim(), app.map?.getCenter());
		} catch {
			app.say('Place search did not answer. Try again in a minute.');
		} finally {
			app.loading = '';
		}
	}
	function go(p: Place) {
		if (p.extent) app.map?.fitBounds(p.extent, { maxZoom: 14 });
		else app.map?.flyTo({ center: p.at, zoom: 13.5 });
		places = null;
		text = '';
	}
	function unpick(p: (typeof picked)[number]) {
		app.setPicks({ regions: app.picks.regions.filter((id) => !('id' in p) || id !== p.id), towns: app.picks.towns.filter((t) => t !== p) });
	}
	onMount(() => () => {
		app.choices = [];
		app.filter(null);
	});
</script>

{#if app.trail}
	{#key app.trail.key}<TrailPage t={app.trail} />{/key}
{:else if app.choices.length}
	<button class="back" onclick={() => (app.choices = [])}>← Back to trails</button>
	<h2>Trails here</h2>
	<ul class="list">
		{#each app.choices as c (c.key)}
			<li><button onclick={() => app.show(c.key)}><strong>{c.name}</strong>{#if c.ref && c.ref !== c.name}<small>{c.ref}</small>{/if}</button></li>
		{/each}
	</ul>
{:else}
	<form class="row" onsubmit={search} role="search">
		<input type="search" placeholder="Trail or place" bind:value={text} aria-label="Search trails and places" enterkeyhint="search" oninput={() => (places = null)} />
		<button class="main">Search</button>
	</form>
	{#if places}
		<ul class="list places">
			{#each places as p, i (i)}
				<li><button onclick={() => go(p)}><strong>{p.name}</strong><small>{p.where}</small></button></li>
			{:else}
				<li class="note">No places by that name.</li>
			{/each}
		</ul>
	{/if}
	<div class="bar">
		{#if !lost}<button class="quiet" onclick={() => (areas = !areas)} aria-expanded={areas}>{areas ? 'Hide areas' : 'Choose areas'}</button>{/if}
		<button class="quiet" onclick={() => (filters = !filters)} aria-expanded={filters}>{filters ? 'Hide filters' : 'Filters'}{active ? ' (on)' : ''}</button>
	</div>
	{#if lost}
		<h2>Zoom in to see trails</h2>
		<p class="note">Trails show where you are looking. To see them from further out, choose where:</p>
	{/if}
	{#if areas || lost}<Areas onpick={() => (areas = true)} />
	{:else if some}
		<p class="chips">Only in {#each picked as p (p)}<button onclick={() => unpick(p)} aria-label="Stop showing only {p.name}">{p.name}{'km' in p ? `, ${p.km} km` : ''} <span aria-hidden="true">×</span></button>{/each}</p>
	{/if}
	{#if filters}
		<fieldset>
			<label>At least <output>{minKm} km</output><input type="range" min="0" max="30" bind:value={minKm} /></label>
			<label>At most <output>{maxKm === 40 ? 'any length' : `${maxKm} km`}</output><input type="range" min="1" max="40" bind:value={maxKm} /></label>
			<label>Climb up to <output>{maxUp === 3000 ? 'any' : metres(maxUp)}</output><input type="range" min="100" max="3000" step="100" bind:value={maxUp} /></label>
			<label>
				Hardest grade
				<select bind:value={maxGrade}>
					{#each GRADES as g, i (i)}{#if i}<option value={i}>{i === 6 ? 'Any grade' : g.name}</option>{/if}{/each}
				</select>
			</label>
			<div class="checks">
				<label><input type="checkbox" bind:checked={loop} /> Loop</label>
				<label><input type="checkbox" bind:checked={hut} /> Passes a hut</label>
				<label><input type="checkbox" bind:checked={water} /> Water on the way</label>
			</div>
			{#if active}<button type="button" class="quiet" onclick={() => ((minKm = 0), (maxKm = 40), (maxUp = 3000), (maxGrade = 6), (loop = hut = water = false))}>Clear filters</button>{/if}
		</fieldset>
	{/if}
	{#if !lost}
		<div class="head">
			<h2>{#if outside}No trail list here yet{:else if loading && !shown.length}Loading trails…{:else}{shown.length.toLocaleString('en')} {shown.length === 1 ? 'trail' : 'trails'} {query ? 'by that name' : 'in view'}{/if}</h2>
			{#if shown.length > 1}<select bind:value={sort} aria-label="Sort trails"><option value="short">Shortest first</option><option value="long">Longest first</option><option value="climb">Most climb first</option></select>{/if}
		</div>
		<ul class="list">
			{#each shown.slice(0, limit) as h (h.region + h.id)}
				<li>
					<button onclick={() => app.show(`region:${h.region}:${h.id}`)}>
						<strong>{h.n}</strong>
						<small><span class="dot" style:background={GRADES[h.g].color}></span>{h.g ? GRADES[h.g].short : `${effort(h.l, h.up)} (est.)`} · {km(h.l)} · ↑ {metres(h.up)} · {duration(walkingMinutes(h.l, h.up, h.dn, app.pace))}{h.lp ? ' · loop' : ''}</small>
					</button>
				</li>
			{/each}
		</ul>
		{#if shown.length > limit}<button class="quiet" onclick={() => (limit += 60)}>Show more</button>{/if}
		{#if !shown.length && !loading}
			{#if some && !query && !inSight(app.picks, app.regions, app.sight!.box)}
				<p class="note">You are looking outside the areas you chose.</p>
				<div class="actions">
					<button type="button" onclick={() => app.frame(around(app.picks, app.regions)!)}>Go back to them</button>
					<button type="button" onclick={() => app.setPicks(NOWHERE)}>Show trails wherever I look</button>
				</div>
			{:else}
				<p class="note">
					{#if active}No trails match these filters here.{:else}{#if app.regions.length}Lists and filters cover {app.regions.map((r) => r.name).join('; ')}. Everywhere else, tap{:else}Tap{/if} a marked trail on the map to open it.{/if}
				</p>
				{#if outside && !some}
					<div class="actions">{#each app.regions as r (r.id)}<button type="button" onclick={() => app.frame(r.bbox, LOOK_ZOOM + 0.2)}>Go to {r.name}</button>{/each}</div>
				{/if}
			{/if}
		{/if}
	{/if}
{/if}

<style>
	fieldset {
		border: 0;
		margin: 0.4rem 0;
		padding: 0.8rem;
		background: var(--wash);
		border-radius: 8px;
		display: grid;
		gap: 0.7rem;
	}
	fieldset > label {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.2rem;
		font-size: 0.9rem;
	}
	fieldset > label :is(input, select) {
		grid-column: 1 / -1;
	}
	.checks {
		display: flex;
		flex-wrap: wrap;
		gap: 0.8rem;
		font-size: 0.9rem;
	}
	.bar {
		display: flex;
		gap: 1.2rem;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		margin: 0.1rem 0 0.5rem;
		font-size: 0.88rem;
		color: var(--quiet);
	}
	.chips button {
		min-height: 32px;
		padding: 0.15rem 0.7rem;
		border-color: var(--moss);
		border-radius: 16px;
		background: var(--moss-soft);
		color: var(--ink);
		text-align: left;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
	}
	.head h2 {
		font-size: 1rem;
	}
	.head select {
		width: auto;
	}
	.places {
		background: var(--wash);
		border-radius: 8px;
		padding: 0 0.6rem;
	}
</style>
