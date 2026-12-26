<script lang="ts">
	import { GRADES } from '../config.ts';
	import type { Trail } from '../db.ts';
	import { bearing, duration, km, metres, walkingMinutes, type Pt } from '../geo.ts';
	import { saveFile, toGpx } from '../gpx.ts';
	import { recorder } from '../recorder.svelte.ts';
	import { app } from '../state.svelte.ts';
	import { heights, profile, type Profile as P } from '../terrain.ts';
	import Profile from './Profile.svelte';

	let { t }: { t: Trail } = $props();
	let p = $state.raw<P | null>(null);
	let noProfile = $state(false);
	let at = $state<number | null>(null);
	let flying = $state(false);
	let picking = $state(false);
	let newList = $state('');
	let renaming = $state(false);
	let name = $state('');
	const time = $derived(walkingMinutes(t.stats.length, t.stats.up, t.stats.down, app.pace));
	const grade = $derived(GRADES[t.grade]);
	const kept = $derived(app.lists.some((l) => l.items.includes(t.key)));

	$effect(() => {
		const trail = t;
		p = null;
		noProfile = false;
		profile(trail.parts).then(
			(v) => trail === t && (p = v),
			() => (noProfile = true)
		);
		return () => (flying = false);
	});

	function fly() {
		if (flying) return void (flying = false);
		if (!p || !app.map) return;
		const { pts, d, total } = p;
		const map = app.map;
		if (!app.look.three) app.setLook({ three: true });
		flying = true;
		const seconds = Math.min(90, Math.max(20, total / 250));
		const index = (dist: number) => {
			let i = 0;
			let j = d.length - 1;
			while (i < j) {
				const m = (i + j) >> 1;
				if (d[m] < dist) i = m + 1;
				else j = m;
			}
			return i;
		};
		let brg = bearing(pts[0], pts[index(Math.min(600, total))]);
		let done = 0;
		let last = 0;
		map.flyTo({ center: [pts[0][0], pts[0][1]], zoom: 14, pitch: 65, bearing: brg, duration: 2500 });
		const frame = (now: number) => {
			if (!flying) return;
			const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
			last = now;
			done += (total * dt) / seconds;
			const i = index(Math.min(done, total));
			at = i;
			const ahead = index(Math.min(total, done + 600));
			if (ahead > i) {
				const turn = ((bearing(pts[i], pts[ahead]) - brg + 540) % 360) - 180;
				brg += turn * Math.min(1, dt * 0.7);
			}
			map.jumpTo({ center: [pts[i][0], pts[i][1]], zoom: 14, pitch: 65, bearing: brg });
			if (done >= total) flying = false;
			else requestAnimationFrame(frame);
		};
		setTimeout(() => requestAnimationFrame(frame), 2600);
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
		<span class="grade" style:--c={grade.color}>{t.kind === 'route' ? grade.name : { drawn: 'Your route', imported: 'Imported', recorded: 'Recorded' }[t.kind]}</span>
		{#if t.loop}<span>Loop</span>{/if}
	</p>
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
		<button onclick={fly} disabled={!p}>{flying ? 'Stop' : 'Fly through'}</button>
		<button onclick={exportGpx}>Export GPX</button>
		<button onclick={() => app.fit(t.parts.flat())}>Show all</button>
		{#if t.kind !== 'route'}
			<button onclick={() => ((name = t.name), (renaming = true))}>Rename</button>
			<button class="danger" onclick={remove}>Delete</button>
		{/if}
	</div>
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

	{#if t.kind === 'route'}
		<p class="note">
			{#if !t.grade}
				Nobody has graded this trail in OpenStreetMap yet, so check its difficulty elsewhere.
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
			{#if t.edited}Last edited in OpenStreetMap on {t.edited}. {/if}
			{#if t.source}<a href={t.source} target="_blank" rel="noopener">Map data</a>{/if}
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
	.lists {
		display: grid;
		gap: 0.6rem;
		padding: 0.8rem;
		margin-top: 0.6rem;
		background: var(--wash);
		border-radius: 8px;
	}
</style>
