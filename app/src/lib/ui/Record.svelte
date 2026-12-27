<script lang="ts">
	import { duration, emergencyNumber, km, metres, walkingMinutes } from '../geo.ts';
	import { recorder as r } from '../recorder.svelte.ts';
	import { app } from '../state.svelte.ts';

	import Profile from './Profile.svelte';
	import Stops from './Stops.svelte';

	const next = $derived(r.stops.filter((s) => s.along > r.along + 30));
	const spot = $derived(app.here ? `${app.here.at[1].toFixed(5)}, ${app.here.at[0].toFixed(5)}` : '');
	const phone = $derived(app.here ? emergencyNumber(app.here.at) : null);
	async function copy() {
		try {
			await navigator.clipboard.writeText(spot);
			app.say('Coordinates copied.');
		} catch {
			app.say('This browser did not allow copying. Select the numbers instead.');
		}
	}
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
	{#if r.alarm}<p class="warn" role="alert"><strong>You are off the route.</strong> It is {metres(r.off)} to the {r.back}.</p>{/if}
	<dl>
		<div><dt>Distance</dt><dd>{km(r.length)}</dd></div>
		<div><dt>Time</dt><dd>{duration((now - r.started) / 60000)}</dd></div>
		{#if r.follow}
			<div><dt>Left to go</dt><dd>{km(r.left)}</dd></div>
			<div><dt>Time left</dt><dd>{r.ahead ? duration(walkingMinutes(r.left, r.ahead.up, r.ahead.down, app.pace)) : '…'}</dd></div>
			<div><dt>Climb left</dt><dd>{r.ahead ? metres(r.ahead.up) : '…'}</dd></div>
			<div><dt>From the route</dt><dd>{metres(r.off)}</dd></div>
		{/if}
	</dl>
	{#if r.path && r.follow}<Profile p={r.path} here={r.along} />{/if}
	{#if r.follow}<p class="note">Following {r.follow.name}. An alert sounds after 30 seconds more than 50 m from it.</p>{/if}
	<p class="note">Keep the screen on. The website stops getting your position when the phone is locked.</p>
	<div class="actions">
		<button onclick={() => (r.centred = !r.centred)} aria-pressed={r.centred}>{r.centred ? 'Stop moving the map with me' : 'Keep me in the middle'}</button>
		{#if r.follow}<button onclick={() => r.turnRound()}>Walk it the other way</button>{/if}
	</div>
	<div class="actions">
		{#if r.paused}<button class="main" onclick={() => r.unpause()}>Resume</button>{:else}<button onclick={() => (r.paused = true)}>Pause</button>{/if}
		<button class={r.paused ? '' : 'main'} onclick={finish}>Finish and save</button>
		<button class="danger" onclick={() => confirm('Throw this recording away?') && r.finish(false)}>Discard</button>
	</div>
	{#if next.length}
		<h3>Coming up</h3>
		<Stops stops={next} from={r.along || 1} />
	{/if}
{:else}
	<p class="note">Your track is written to this device every few seconds, so a crash or a flat battery loses almost nothing. To get off-route alerts, open a trail and press Follow.</p>
	<div class="actions">
		<button class="main" onclick={() => r.start(null)}>Start recording</button>
		{#if app.here}<button onclick={() => app.map?.flyTo({ center: [app.here!.at[0], app.here!.at[1]], zoom: 15 })}>Show my position</button>{/if}
	</div>
{/if}
<hr />
<details>
	<summary>Emergency</summary>
	{#if app.here}
		<p>You are at <strong class="spot">{spot}</strong>, give or take {metres(app.here.acc)}.</p>
		<div class="actions">
			{#if phone}<a class="button" href="tel:{phone}">Call {phone}</a>{/if}
			<button onclick={copy}>Copy coordinates</button>
		</div>
		<p class="note">{phone ? 'Read these numbers to the operator. A call can work on another network when yours shows no signal.' : 'Look up the emergency number for this country before you set off.'}</p>
	{:else}
		<p class="note">Your coordinates appear here once the device shares its position. The number is 112 in Europe and 911 in the USA.</p>
		<button onclick={() => r.locate()}>Find my position</button>
	{/if}
</details>

<style>
	summary {
		cursor: pointer;
		padding: 0.4rem 0;
		font-weight: 600;
	}
	.spot {
		user-select: all;
		font-variant-numeric: tabular-nums;
	}
</style>
