<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { APP_NAME, SLOPES } from '#lib/config.ts';
	import { DIFFICULTY } from '#lib/effort.ts';
	import { prepareMap } from '#lib/protocol.ts';
	import { recorder } from '#lib/recorder.svelte.ts';
	import { app, type Tab } from '#lib/state.svelte.ts';
	import { MINE, type Look } from '#lib/style.ts';
	import About from '#lib/ui/About.svelte';
	import Explore from '#lib/ui/Explore.svelte';
	import MapView from '#lib/ui/MapView.svelte';
	import Offline from '#lib/ui/Offline.svelte';
	import PeakViewer from '#lib/ui/PeakViewer.svelte';
	import Pin from '#lib/ui/Pin.svelte';
	import Plan from '#lib/ui/Plan.svelte';
	import RecordHike from '#lib/ui/Record.svelte';
	import Saved from '#lib/ui/Saved.svelte';

	let ready = $state(false);
	let layers = $state(false);
	const tabs: [Tab, string][] = [
		['explore', 'Explore'],
		['plan', 'Draw'],
		['record', 'Record'],
		['saved', 'Saved'],
		['offline', 'Offline'],
		['about', 'About']
	];
	onMount(() => {
		prepareMap();
		void app.start().finally(() => (ready = true));
		const before = navigator.serviceWorker?.controller;
		navigator.serviceWorker?.addEventListener('controllerchange', () => before && app.say('A new version is ready. Reload the page to use it.'));
	});
	/** Puts the tool buttons in the map's own corner, below the zoom buttons, so the two can never overlap. */
	function dock(el: HTMLElement) {
		app.map!.addControl({ onAdd: () => el, onRemove: () => el.remove() }, 'top-right');
	}
	function mapReady() {
		const key = decodeURIComponent(location.hash.slice(1));
		// Someone who has already moved on to another tab is not pulled back to the trail in the address.
		if (app.tab === 'explore' && /^(region:[\w-]+:\d+|osm:\d+|own:[\w-]+)$/.test(key)) void app.show(key);
		void recorder.resume();
	}
	function pick(t: Tab) {
		if (app.tab === t) app.open = !app.open;
		else {
			if (t !== 'explore' && app.trail) app.closeTrail();
			app.tab = t;
			app.open = true;
		}
	}
	function where() {
		recorder.locate();
		if (app.here) app.map?.flyTo({ center: [app.here.at[0], app.here.at[1]], zoom: 14.5 });
		else {
			app.say('Finding your position…');
			const wait = setInterval(() => {
				if (recorder.problem) app.say(recorder.problem);
				else if (app.here) where();
				else return;
				clearInterval(wait);
			}, 400);
			setTimeout(() => clearInterval(wait), 30000);
		}
	}
	function look() {
		const c = app.map!.getCenter();
		app.viewer = [c.lng, c.lat];
	}
	const switches = [
		['satellite', 'Satellite'],
		['contours', 'Contours'],
		['hillshade', 'Relief shading'],
		['slope', 'Steep slopes'],
		['signed', 'Signed routes worldwide'],
		['pois', 'Huts, water, parking and stops'],
		['been', 'Hikes I recorded']
	] as const;
</script>

<svelte:head><title>{app.trail ? `${app.trail.name} · ${APP_NAME}` : `${APP_NAME}: free hiking map`}</title></svelte:head>

{#if ready}<MapView onready={mapReady} />{/if}

<main class={{ closed: !app.open }}>
	<nav aria-label="Sections">
		{#each tabs as [id, label] (id)}
			<button class={{ on: app.tab === id }} aria-current={app.tab === id ? 'page' : undefined} onclick={() => pick(id)}>{label}{#if id === 'record' && recorder.active}<i aria-label="recording"></i>{/if}</button>
		{/each}
	</nav>
	{#if app.open && app.map}
		<section>
			{#if app.tab === 'explore'}<Explore />
			{:else if app.tab === 'plan'}<Plan />
			{:else if app.tab === 'record'}<RecordHike />
			{:else if app.tab === 'saved'}<Saved />
			{:else if app.tab === 'offline'}<Offline />
			{:else}<About />{/if}
		</section>
	{/if}
</main>

{#if app.map}
	<div class="tools maplibregl-ctrl" {@attach dock}>
		<button onclick={() => app.setLook({ three: !app.look.three })} aria-pressed={app.look.three}>3D</button>
		<button onclick={() => (layers = !layers)} aria-expanded={layers}>Layers</button>
		<button onclick={look} title="See the skyline from the middle of the map, or right-click any point">Peaks</button>
		<button onclick={where}>Locate</button>
		{#if layers}
			<div class="layers">
				<label class="paint">Trail colours
					<select value={app.look.paint} onchange={(e) => app.setLook({ paint: e.currentTarget.value as Look['paint'] })}>
						<option value="plain">All the same</option>
						<option value="difficulty">By difficulty</option>
						<option value="mine">Hiked and saved</option>
					</select>
				</label>
				{#if app.look.paint !== 'plain'}
					<p class="key">
						{#each app.look.paint === 'difficulty' ? DIFFICULTY.map((d) => [d.name, d.color]) : [['Hiked', MINE.done], ['Saved', MINE.saved], ['Other', MINE.other]] as [name, color] (name)}<span><i style:background={color}></i>{name}</span>{/each}
					</p>
				{/if}
				{#each switches as [key, label] (key)}
					<label class="check"><input type="checkbox" checked={app.look[key]} onchange={(e) => app.setLook({ [key]: e.currentTarget.checked })} /> {label}</label>
				{/each}
				{#if app.look.slope}
					<p class="key">{#each SLOPES as s (s.from)}<span><i style:background="rgb({s.color})"></i>{s.from}°+</span>{/each}</p>
				{/if}
			</div>
		{/if}
	</div>
{/if}

{#if app.map}<Pin />{/if}
{#if app.viewer}{#key app.viewer}<PeakViewer at={app.viewer} />{/key}{/if}
{#if !app.online}<p class="offline">No signal. Saved areas still work.</p>{/if}
{#if app.loading || app.message}<p class="toast" role="status">{app.loading || app.message}</p>{/if}
