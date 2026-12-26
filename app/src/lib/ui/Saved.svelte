<script lang="ts">
	import { db, type Trail } from '../db.ts';
	import { km, metres } from '../geo.ts';
	import { app } from '../state.svelte.ts';

	let names = $state.raw(new Map<string, Trail>());
	let fresh = $state('');
	$effect(() => {
		app.lists;
		void db.then((d) => d.getAll('trails')).then((all) => (names = new Map(all.map((t) => [t.key, t]))));
	});
	const kinds = { drawn: 'drawn', imported: 'imported', recorded: 'recorded', route: 'trail' };
</script>

{#snippet item(t: Trail | undefined, key: string)}
	<li><button onclick={() => app.show(key)}><strong>{t?.name ?? 'Trail'}</strong>{#if t}<small>{km(t.stats.length)} · ↑ {metres(t.stats.up)}{t.kind === 'route' ? '' : ` · ${kinds[t.kind]}`}</small>{/if}</button></li>
{/snippet}

<h2>Lists</h2>
{#each app.lists as l (l.id)}
	<details open={l.items.length > 0}>
		<summary>{l.name} <span class="count">{l.items.length}</span></summary>
		<ul class="list">
			{#each l.items as key (key)}{@render item(names.get(key), key)}{:else}<li class="note">Open a trail and press Save to add it here.</li>{/each}
		</ul>
		{#if !l.builtin}<button class="quiet" onclick={() => confirm(`Delete the list “${l.name}”? The trails themselves stay.`) && app.removeList(l)}>Delete list</button>{/if}
	</details>
{/each}
<form
	class="row"
	onsubmit={async (e) => {
		e.preventDefault();
		if (fresh.trim()) await app.addList(fresh.trim());
		fresh = '';
	}}
>
	<input placeholder="New list" bind:value={fresh} aria-label="New list name" /><button>Add</button>
</form>
<hr />
<h2>Your routes and hikes</h2>
<ul class="list">
	{#each app.own as t (t.key)}{@render item(t, t.key)}{:else}<li class="note">Routes you draw, GPX files you import and hikes you record appear here.</li>{/each}
</ul>
<p class="note">Everything here is stored on this device only.</p>

<style>
	summary {
		cursor: pointer;
		padding: 0.55rem 0;
		font-weight: 600;
	}
	.count {
		color: var(--quiet);
		font-weight: 400;
	}
</style>
