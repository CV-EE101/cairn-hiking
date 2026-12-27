<script lang="ts">
	import type { Trail } from '../db.ts';
	import { CONDITIONS, CURRENT, day, daysAgo, localDate } from '../log.ts';
	import { app } from '../state.svelte.ts';

	let { t }: { t: Trail } = $props();
	let writing = $state(false);
	let condition = $state<(typeof CONDITIONS)[number]>('Good');
	let text = $state('');
	const mine = $derived(app.reports.filter((r) => r.key === t.key));
	const at = $derived(t.parts[0][0]);
	const mistake = $derived(`https://www.openstreetmap.org/note/new#map=16/${at[1].toFixed(5)}/${at[0].toFixed(5)}`);
	async function save() {
		await app.addReport({ key: t.key, date: localDate(), condition, text: text.trim() });
		[writing, text, condition] = [false, '', 'Good'];
	}
</script>

<h3>Your trail reports</h3>
{#each mine as r (r.id)}
	<p class={['report', { old: daysAgo(r.date) > CURRENT }]}>
		<strong>{r.condition}</strong> <small>{day(r.date)}{daysAgo(r.date) > CURRENT ? ', may be out of date' : ''}</small>
		{#if r.text}<br />{r.text}{/if}
		<button class="quiet" onclick={() => app.removeReport(r)} aria-label="Delete the report from {day(r.date)}">Delete</button>
	</p>
{/each}
{#if writing}
	<form onsubmit={(e) => (e.preventDefault(), void save())}>
		<label>Condition<select bind:value={condition}>{#each CONDITIONS as c (c)}<option>{c}</option>{/each}</select></label>
		<label>What you saw<input bind:value={text} maxlength="300" placeholder="Fallen tree after the second bridge" /></label>
		<div class="actions"><button class="main">Save report</button><button type="button" onclick={() => (writing = false)}>Cancel</button></div>
	</form>
{:else}<button onclick={() => (writing = true)}>Add a report</button>{/if}
<p class="note">Only you see these. They stay on this device.{#if !t.by && t.kind === 'route'}{' '}If the map itself is wrong, <a href={mistake} target="_blank" rel="noopener">tell OpenStreetMap</a>, where everyone can see it.{/if}</p>

<style>
	.report {
		background: var(--wash);
		border-radius: 8px;
		padding: 0.5rem 0.7rem;
		margin: 0.4rem 0;
		font-size: 0.9rem;
	}
	.old {
		opacity: 0.65;
	}
	.report button {
		min-height: 28px;
		padding-block: 0;
	}
	form {
		display: grid;
		gap: 0.5rem;
		font-size: 0.9rem;
	}
</style>
