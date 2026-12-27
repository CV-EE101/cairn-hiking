<script lang="ts">
	import { metres, type Pt } from '../geo.ts';
	import { forecast, sky, type Day } from '../live.ts';

	let { at, height }: { at: Pt; height: number } = $props();
	let days = $state.raw<Day[] | null>(null);
	let failed = $state(false);
	$effect(() => {
		const stop = new AbortController();
		days = null;
		failed = false;
		forecast(at, height, stop.signal).then(
			(d) => (days = d),
			() => !stop.signal.aborted && (failed = true)
		);
		return () => stop.abort();
	});
	const name = (date: string) => new Date(`${date}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
	const amount = (d: Day) => (d.snow >= 1 ? `${Math.round(d.snow)} cm snow` : d.rain >= 0.5 ? `${Math.round(d.rain)} mm` : 'dry');
</script>

<h3>Forecast at {metres(height)}</h3>
{#if days}
	<div class="days">
		{#each days as d (d.date)}
			<div>
				<strong>{name(d.date)}</strong>
				<span>{sky(d.code)}</span>
				<span>{Math.round(d.hi)}° / {Math.round(d.lo)}°</span>
				<small>{amount(d)}</small>
				<small class={{ strong: d.gust >= 60 }}>gusts {Math.round(d.gust)} km/h</small>
			</div>
		{/each}
	</div>
	<p class="note">Today the sun rises at {days[0].rise} and sets at {days[0].set}. Forecast by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>, for the trail's highest point.</p>
{:else}<p class="note">{failed ? 'The forecast needs signal, or did not answer just now.' : 'Loading the forecast…'}</p>{/if}

<style>
	.days {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 0.3rem;
		font-size: 0.82rem;
	}
	.days > div {
		display: grid;
		align-content: start;
		background: var(--wash);
		border-radius: 8px;
		padding: 0.4rem 0.35rem;
	}
	.days small {
		font-size: 0.76rem;
	}
	.strong {
		color: var(--bad);
	}
</style>
