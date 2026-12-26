<script lang="ts">
	import { onMount } from 'svelte';
	import { GRADES, services } from '../config.ts';
	import { duration, km, metres, overlaps, walkingMinutes, type BBox } from '../geo.ts';
	import { inView, loadIndex, type Hit } from '../regions.ts';
	import { app } from '../state.svelte.ts';
	import TrailPage from './TrailPage.svelte';

	let text = $state('');
	let hits = $state.raw<Hit[]>([]);
	let view = $state.raw<BBox | null>(null);
	let filters = $state(false);
	let maxKm = $state(40);
	let minKm = $state(0);
	let maxUp = $state(3000);
	let maxGrade = $state(6);
	let loop = $state(false);
	let hut = $state(false);
	let water = $state(false);
	let sort = $state<'long' | 'short' | 'climb'>('short');
	let places = $state.raw<{ name: string; where: string; at: [number, number]; extent?: BBox }[] | null>(null);
	let limit = $state(40);

	const active = $derived(minKm > 0 || maxKm < 40 || maxUp < 3000 || maxGrade < 6 || loop || hut || water);
	const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	const query = $derived(fold(text.trim()));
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
	// Lists only exist for the built regions; elsewhere "0 trails" would be misleading.
	const outside = $derived(!query && !!view && !app.regions.some((r) => inView(r, view!)));
	const shown = $derived(
		passing
			.filter((h) => (query ? fold(`${h.n} ${h.r}`).includes(query) : view && !outside && overlaps(h.b, view)))
			.sort((a, b) => (sort === 'long' ? b.l - a.l : sort === 'climb' ? b.up - a.up : a.l - b.l))
	);

	$effect(() => {
		const regions = app.regions;
		Promise.all(regions.map((r) => loadIndex(r).catch(() => []))).then((v) => (hits = v.flat()));
	});
	$effect(() => {
		const m = app.map;
		if (!m) return;
		const read = (e?: object) => {
			if (e && 'planning' in e) return;
			const b = m.getBounds();
			view = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
			limit = 40;
		};
		read();
		m.on('moveend', read);
		return () => m.off('moveend', read);
	});
	// The map shows the same trails as the list.
	$effect(() => {
		const m = app.map;
		if (!m) return;
		for (const r of app.regions) {
			const only = active ? (['in', ['get', 'id'], ['literal', passing.filter((h) => h.region === r.id).map((h) => h.id)]] as never) : null;
			m.setFilter(`routes-${r.id}`, only);
			m.setFilter(`route-names-${r.id}`, only);
		}
	});

	async function search(e: Event) {
		e.preventDefault();
		if (!text.trim()) return void (places = null);
		if (!app.online) return app.say('Place search needs signal. Saved trails are still searched by name.');
		app.loading = 'Searching…';
		try {
			const c = app.map?.getCenter();
			const near = c ? `&lat=${c.lat.toFixed(2)}&lon=${c.lng.toFixed(2)}` : '';
			const r = await fetch(`${services.search}?q=${encodeURIComponent(text.trim())}&limit=6&lang=en${near}`);
			if (!r.ok) throw new Error();
			places = (await r.json()).features.map((f: any) => {
				const x = f.properties.extent;
				return {
					name: f.properties.name ?? text,
					where: [f.properties.osm_value?.replaceAll('_', ' '), f.properties.county ?? f.properties.state, f.properties.country].filter(Boolean).join(', '),
					at: f.geometry.coordinates,
					extent: x && [x[0], x[3], x[2], x[1]]
				};
			});
		} catch {
			app.say('Place search did not answer. Try again in a minute.');
		} finally {
			app.loading = '';
		}
	}
	function go(p: { at: [number, number]; extent?: BBox }) {
		if (p.extent) app.map?.fitBounds(p.extent, { maxZoom: 14 });
		else app.map?.flyTo({ center: p.at, zoom: 13.5 });
		places = null;
		text = '';
	}
	onMount(() => () => (app.choices = []));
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
	<button class="quiet" onclick={() => (filters = !filters)} aria-expanded={filters}>{filters ? 'Hide filters' : 'Filters'}{active ? ' (on)' : ''}</button>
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
	<div class="head">
		<h2>{#if outside}No trail list here yet{:else}{shown.length.toLocaleString('en')} {shown.length === 1 ? 'trail' : 'trails'} {query ? 'by that name' : 'in view'}{/if}</h2>
		<select bind:value={sort} aria-label="Sort trails"><option value="short">Shortest first</option><option value="long">Longest first</option><option value="climb">Most climb first</option></select>
	</div>
	<ul class="list">
		{#each shown.slice(0, limit) as h (h.region + h.id)}
			<li>
				<button onclick={() => app.show(`region:${h.region}:${h.id}`)}>
					<strong>{h.n}</strong>
					<small><span class="dot" style:background={GRADES[h.g].color}></span>{GRADES[h.g].short} · {km(h.l)} · ↑ {metres(h.up)} · {duration(walkingMinutes(h.l, h.up, h.dn, app.pace))}{h.lp ? ' · loop' : ''}</small>
				</button>
			</li>
		{/each}
	</ul>
	{#if shown.length > limit}<button class="quiet" onclick={() => (limit += 60)}>Show more</button>{/if}
	{#if !shown.length}
		<p class="note">
			{#if active}No trails match these filters here.{:else}{#if app.regions.length}Lists and filters cover {app.regions.map((r) => r.name).join('; ')}. Everywhere else, tap{:else}Tap{/if} a marked trail on the map to open it.{/if}
		</p>
		{#if outside}
			{#each app.regions as r (r.id)}<button type="button" onclick={() => app.map?.fitBounds(r.bbox, { padding: 20 })}>Go to {r.name}</button>{/each}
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
