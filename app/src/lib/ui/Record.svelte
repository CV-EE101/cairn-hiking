<script lang="ts">
	import { duration, km, metres } from '../geo.ts';
	import { recorder as r } from '../recorder.svelte.ts';
	import { app } from '../state.svelte.ts';

	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});
	async function finish() {
		const t = await r.finish(true);
		if (t) {
			app.showTrail(t);
			app.say('Hike saved on this device.');
		} else app.say('Nothing was recorded, so nothing was saved.');
	}
</script>

<h2>{r.active ? (r.paused ? 'Recording paused' : 'Recording') : 'Record a hike'}</h2>
{#if r.problem}<p class="warn">{r.problem}</p>{/if}
{#if r.active}
	{#if r.alarm}<p class="warn" role="alert"><strong>You are off the route.</strong> It is {metres(r.off)} away.</p>{/if}
	<dl>
		<div><dt>Distance</dt><dd>{km(r.length)}</dd></div>
		<div><dt>Time</dt><dd>{duration((now - r.started) / 60000)}</dd></div>
		{#if r.follow}
			<div><dt>Left to go</dt><dd>{km(r.left)}</dd></div>
			<div><dt>From the route</dt><dd>{metres(r.off)}</dd></div>
		{/if}
	</dl>
	{#if r.follow}<p class="note">Following {r.follow.name}. An alert sounds after 30 seconds more than 50 m from it.</p>{/if}
	<p class="note">Keep the screen on. The website stops getting your position when the phone is locked.</p>
	<div class="actions">
		{#if r.paused}<button class="main" onclick={() => r.unpause()}>Resume</button>{:else}<button onclick={() => (r.paused = true)}>Pause</button>{/if}
		<button class={r.paused ? '' : 'main'} onclick={finish}>Finish and save</button>
		<button class="danger" onclick={() => confirm('Throw this recording away?') && r.finish(false)}>Discard</button>
	</div>
{:else}
	<p class="note">Your track is written to this device every few seconds, so a crash or a flat battery loses almost nothing. To get off-route alerts, open a trail and press Follow.</p>
	<div class="actions">
		<button class="main" onclick={() => r.start(null)}>Start recording</button>
		{#if app.here}<button onclick={() => app.map?.flyTo({ center: [app.here!.at[0], app.here!.at[1]], zoom: 15 })}>Show my position</button>{/if}
	</div>
{/if}
