<script lang="ts">
	import { dist } from '../geo.ts';
	import { any, NOWHERE, RADII, townBox, type Town } from '../picks.ts';
	import { findPlaces, type Place } from '../places.ts';
	import type { Region } from '../regions.ts';
	import { app } from '../state.svelte.ts';

	let { onpick }: { onpick: () => void } = $props();
	let text = $state('');
	let places = $state.raw<Place[] | null>(null);
	let busy = $state(false);

	function toggle(r: Region) {
		const on = !app.picks.regions.includes(r.id);
		if (on) onpick();
		app.setPicks({ ...app.picks, regions: on ? [...app.picks.regions, r.id] : app.picks.regions.filter((id) => id !== r.id) });
		if (on) app.frame(r.bbox);
	}
	async function find(e: Event) {
		e.preventDefault();
		if (!text.trim()) return;
		if (!app.online) return app.say('Finding a city needs signal.');
		busy = true;
		try {
			places = await findPlaces(text.trim(), app.map?.getCenter(), true);
		} catch {
			app.say('Place search did not answer. Try again in a minute.');
		} finally {
			busy = false;
		}
	}
	function add(p: Place) {
		// Wide enough for the place itself, and never so tight that a day hike from it falls outside.
		const reach = p.extent ? dist([p.extent[0], p.extent[1]], [p.extent[2], p.extent[3]]) / 2000 : 0;
		const town: Town = { name: p.name, at: p.at, km: RADII.find((km) => km >= Math.max(20, reach)) ?? RADII.at(-1)! };
		onpick();
		app.setPicks({ ...app.picks, towns: [...app.picks.towns.filter((t) => dist(t.at, p.at) > 100), town] });
		app.frame(townBox(town));
		places = null;
		text = '';
	}
	const swap = (old: Town, now?: Town) => app.setPicks({ ...app.picks, towns: app.picks.towns.flatMap((t) => (t !== old ? t : (now ?? []))) });
	function resize(t: Town, km: number) {
		const now = { ...t, km };
		swap(t, now);
		app.frame(townBox(now));
	}
</script>

<fieldset>
	<legend>Only show trails in</legend>
	{#each app.regions as r (r.id)}
		<label class="region"><input type="checkbox" checked={app.picks.regions.includes(r.id)} onchange={() => toggle(r)} /> <span>{r.name} <small>{r.routes.toLocaleString('en')} trails</small></span></label>
	{/each}
	{#each app.picks.towns as t (t.at.join())}
		<div class="town">
			<strong>{t.name}</strong>
			<select aria-label="Distance around {t.name}" value={t.km} onchange={(e) => resize(t, +e.currentTarget.value)}>{#each RADII as km (km)}<option value={km}>within {km} km</option>{/each}</select>
			<button type="button" class="quiet" aria-label="Remove {t.name}" onclick={() => swap(t)}>×</button>
		</div>
	{/each}
	<form class="row" onsubmit={find}>
		<input type="search" placeholder="Add a city or place" bind:value={text} aria-label="Add a city or place" enterkeyhint="search" oninput={() => (places = null)} />
		<button disabled={busy}>Find</button>
	</form>
	{#if places}
		<ul class="list">
			{#each places as p, i (i)}
				<li><button type="button" onclick={() => add(p)}><strong>{p.name}</strong><small>{p.where}</small></button></li>
			{:else}
				<li class="note">No places by that name.</li>
			{/each}
		</ul>
	{/if}
	{#if any(app.picks)}<button type="button" class="quiet" onclick={() => app.setPicks(NOWHERE)}>Show trails wherever I look</button>{/if}
</fieldset>

<style>
	fieldset {
		border: 0;
		margin: 0.4rem 0;
		padding: 0.8rem;
		background: var(--wash);
		border-radius: 8px;
		display: grid;
		gap: 0.6rem;
	}
	legend {
		float: left;
		padding: 0;
		font-size: 0.9rem;
		font-weight: 600;
	}
	.region {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.5rem;
		font-size: 0.92rem;
		line-height: 1.35;
	}
	.town {
		display: grid;
		grid-template-columns: 1fr auto auto;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.92rem;
	}
	.town select {
		width: auto;
	}
	.town button {
		font-size: 1.2rem;
		min-width: 32px;
	}
	ul {
		background: var(--paper);
		border-radius: 8px;
		padding: 0 0.6rem;
	}
</style>
