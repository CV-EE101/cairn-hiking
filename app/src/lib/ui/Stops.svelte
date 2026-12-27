<script lang="ts">
	import { KINDS, type Stop } from '../along.ts';
	import { km, metres } from '../geo.ts';
	import { app } from '../state.svelte.ts';

	/** `from` is how far along the trail someone already is. */
	let { stops, from = 0 }: { stops: Stop[]; from?: number } = $props();
	let all = $state(false);
	const FEW = 6;
	function show(s: Stop) {
		app.map?.easeTo({ center: [s.at[0], s.at[1]], zoom: Math.max(14.5, app.map.getZoom()) });
		app.pin = { at: s.at, name: s.name || KINDS[s.kind] };
	}
</script>

<ul class="list">
	{#each all ? stops : stops.slice(0, FEW) as s (s.kind + s.at)}
		<li>
			<button onclick={() => show(s)}><strong>{s.name || KINDS[s.kind]}</strong><small>{s.name ? `${KINDS[s.kind]} · ` : ''}{from ? `in ${km(s.along - from)}` : `at ${km(s.along)}`}{s.off > 30 ? ` · ${metres(s.off)} off the trail` : ''}</small></button>
		</li>
	{/each}
</ul>
{#if stops.length > FEW}<button class="quiet" onclick={() => (all = !all)}>{all ? 'Show fewer' : `Show all ${stops.length}`}</button>{/if}
