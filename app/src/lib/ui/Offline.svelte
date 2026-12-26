<script lang="ts">
	import { onMount } from 'svelte';
	import type { Area } from '../db.ts';
	import { megabytes, tileX, tileY, type BBox } from '../geo.ts';
	import { MAX_MAP_TILES, padded, removeArea, saveArea, type Progress } from '../offline.ts';
	import { app } from '../state.svelte.ts';

	let name = $state('');
	let satellite = $state(false);
	let progress = $state<Progress | null>(null);
	let stop: AbortController | null = null;
	let box = $state.raw<BBox | null>(null);
	let room = $state('');
	const homeScreen = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
	const iphone = /iPhone|iPad/.test(navigator.userAgent);

	/** The box is the part of the map that is not covered by the panel. */
	function read() {
		const m = app.map;
		if (!m) return;
		const wide = innerWidth > 760;
		const { clientWidth: w, clientHeight: h } = m.getContainer();
		const a = m.unproject(wide ? [430, h - 50] : [20, h * 0.48]);
		const b = m.unproject(wide ? [w - 60, 50] : [w - 20, 60]);
		box = [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)];
		app.draw('draft', [[[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]], [box[0], box[1]]]]);
	}
	const count = $derived.by(() => {
		if (!box) return 0;
		const b = padded(box);
		let n = 0;
		for (let z = 0; z <= 14; z++) n += (Math.floor(tileX(b[2], z)) - Math.floor(tileX(b[0], z)) + 1) * (Math.floor(tileY(b[1], z)) - Math.floor(tileY(b[3], z)) + 1);
		return n;
	});
	const size = $derived(box ? [((box[2] - box[0]) * 111.2 * Math.cos((box[1] * Math.PI) / 180)).toFixed(0), ((box[3] - box[1]) * 111.2).toFixed(0)] : ['0', '0']);
	const tooBig = $derived(count > MAX_MAP_TILES);

	async function space() {
		const e = await navigator.storage?.estimate?.();
		room = e?.quota ? `${megabytes(e.usage ?? 0)} used, ${megabytes(e.quota - (e.usage ?? 0))} free for this app.` : '';
	}
	onMount(() => {
		const m = app.map;
		if (m?.getPitch()) app.setLook({ three: false });
		read();
		m?.on('move', read);
		void space();
		return () => {
			m?.off('move', read);
			app.draw('draft', []);
			stop?.abort();
		};
	});

	async function run(label: string, b: BBox, sat: boolean, old?: Area) {
		stop = new AbortController();
		progress = { done: 0, total: 1, bytes: 0, stage: 'saving' };
		try {
			await saveArea(label, b, sat, (p) => (progress = p), stop.signal, old?.id, !!old?.ready);
			app.say(`${label} is ready offline.`);
			name = '';
		} catch (e) {
			const err = e as Error;
			app.say(err.name === 'AbortError' ? 'Download stopped. Press Finish download to carry on.' : err.name === 'QuotaExceededError' ? 'This device is out of space for the app.' : err.message);
		} finally {
			progress = null;
			await app.refresh();
			await space();
		}
	}
	const age = (t: number) => {
		const d = Math.floor((Date.now() - t) / 864e5);
		return d === 0 ? 'saved today' : d === 1 ? 'saved yesterday' : `saved ${d} days ago`;
	};
</script>

<h2>Save this area</h2>
{#if iphone && !homeScreen}
	<p class="warn"><strong>Add this app to your Home Screen first.</strong> Press Share, then Add to Home Screen, and open it from there. Safari can delete a website’s saved maps after a week without a visit.</p>
{/if}
<p class="note">Move the map until the purple box covers your hike. It is {size[0]} × {size[1]} km.</p>
{#if progress}
	<progress max={progress.total} value={progress.done}></progress>
	<p class="note">{progress.stage === 'saving' ? 'Saving' : 'Checking that everything opens without a network'}: {progress.done.toLocaleString('en')} of {progress.total.toLocaleString('en')} files, {megabytes(progress.bytes)}</p>
	<button onclick={() => stop?.abort()}>Stop</button>
{:else}
	<form class="row" onsubmit={(e) => (e.preventDefault(), box && void run(name.trim() || 'Saved area', box, satellite))}>
		<input placeholder="Name, such as Stubai weekend" bind:value={name} aria-label="Area name" />
		<button class="main" disabled={tooBig || !app.online || !box}>Save</button>
	</form>
	<label class="check"><input type="checkbox" bind:checked={satellite} /> Include satellite (10 m detail)</label>
	{#if tooBig}<p class="warn">Too large for one download. Zoom in and save it in pieces.</p>{/if}
	{#if !app.online}<p class="note">Saving needs signal.</p>{/if}
{/if}
<hr />
<h2>Saved areas</h2>
<ul class="list">
	{#each app.areas as a (a.id)}
		<li class="area">
			<button onclick={() => app.map?.fitBounds(a.bbox, { padding: 60 })}><strong>{a.name}</strong><small>{a.ready ? '✓ Ready offline' : 'Not finished'} · {megabytes(a.size)} · {age(a.created)}</small></button>
			<div class="actions">
				<button disabled={!!progress || !app.online} onclick={() => run(a.name, a.bbox, a.satellite, a)}>{a.ready ? 'Refresh' : 'Finish download'}</button>
				<button class="danger" disabled={!!progress} onclick={async () => confirm(`Delete the saved area “${a.name}”?`) && (await removeArea(a), await app.refresh(), await space())}>Delete</button>
			</div>
		</li>
	{:else}
		<li class="note">None yet. Lists, routes and recordings are always on this device; areas add the map, terrain and trails around them.</li>
	{/each}
</ul>
{#if room}<p class="note">{room}</p>{/if}

<style>
	progress {
		width: 100%;
		accent-color: var(--moss);
	}
	.area .actions {
		margin: 0 0 0.7rem;
	}
</style>
