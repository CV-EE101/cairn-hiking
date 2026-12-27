<script lang="ts">
	import type { Trail } from '../db.ts';
	import { km } from '../geo.ts';
	import { photosAlong, type Photo } from '../live.ts';

	let { t }: { t: Trail } = $props();
	let photos = $state.raw<Photo[] | null>(null);
	let failed = $state(false);
	$effect(() => {
		const stop = new AbortController();
		photos = null;
		failed = false;
		photosAlong(t.parts, stop.signal).then(
			(p) => (photos = p),
			() => !stop.signal.aborted && (failed = true)
		);
		return () => stop.abort();
	});
</script>

<h3>Photos from the trail</h3>
{#if photos?.length}
	<ul>
		{#each photos as p (p.id)}
			<li>
				<a href={p.page} target="_blank" rel="noopener"><img src={p.thumb} alt={p.title} loading="lazy" /></a>
				<small>At {km(p.along)}. {p.by}, {#if p.licenseUrl}<a href={p.licenseUrl} target="_blank" rel="noopener">{p.license}</a>{:else}{p.license}{/if}</small>
			</li>
		{/each}
	</ul>
	<p class="note">Openly licensed photos taken within 150 m of the trail, from Wikimedia Commons.</p>
{:else}<p class="note">{failed ? 'Photos need signal, or did not answer just now.' : photos ? 'Nobody has shared an open photo from this trail yet.' : 'Looking for photos…'}</p>{/if}

<style>
	ul {
		display: flex;
		gap: 0.5rem;
		overflow-x: auto;
		list-style: none;
		margin: 0;
		padding: 0 0 0.4rem;
	}
	li {
		flex: 0 0 170px;
		display: grid;
		align-content: start;
		gap: 0.2rem;
	}
	img {
		width: 170px;
		height: 120px;
		object-fit: cover;
		border-radius: 8px;
		background: var(--wash);
		display: block;
	}
	small {
		font-size: 0.74rem;
		overflow-wrap: anywhere;
	}
</style>
