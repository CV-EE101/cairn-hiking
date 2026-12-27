<script lang="ts">
	import { km, metres } from '../geo.ts';
	import { app } from '../state.svelte.ts';
	import type { Profile } from '../terrain.ts';

	let { p, at = $bindable(null), here = null }: { p: Profile; at?: number | null; here?: number | null } = $props();
	const W = 360;
	const H = 120;
	const range = $derived.by(() => {
		let lo = Infinity;
		let hi = -Infinity;
		for (const v of p.h) {
			lo = Math.min(lo, v);
			hi = Math.max(hi, v);
		}
		const pad = Math.max(20, (hi - lo) * 0.08);
		return { lo: lo - pad, hi: hi + pad, top: hi, bottom: lo };
	});
	const x = (d: number) => (d / p.total) * W;
	const y = (h: number) => H - ((h - range.lo) / (range.hi - range.lo)) * H;
	const line = $derived.by(() => {
		const every = Math.max(1, Math.floor(p.h.length / 700));
		return p.h
			.map((h, i) => [i, h] as const)
			.filter(([i]) => i % every === 0 || i === p.h.length - 1)
			.map(([i, h]) => `${x(p.d[i]).toFixed(1)},${y(h).toFixed(1)}`)
			.join(' ');
	});
	const slope = $derived.by(() => {
		if (at === null) return 0;
		const a = Math.max(0, at - 2);
		const b = Math.min(p.h.length - 1, at + 2);
		return p.d[b] > p.d[a] ? ((p.h[b] - p.h[a]) / (p.d[b] - p.d[a])) * 100 : 0;
	});
	function move(e: PointerEvent) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		const d = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * p.total;
		let lo = 0;
		let hi = p.d.length - 1;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (p.d[m] < d) lo = m + 1;
			else hi = m;
		}
		at = lo;
	}
	$effect(() => app.draw('dot', [], at === null ? [] : [p.pts[at]]));
</script>

<figure>
	<svg
		viewBox="0 0 {W} {H}"
		preserveAspectRatio="none"
		role="img"
		aria-label="Elevation profile from {metres(range.bottom)} to {metres(range.top)}"
		onpointermove={move}
		onpointerdown={move}
		onpointerleave={() => (at = null)}
	>
		<polygon points="0,{H} {line} {W},{H}" fill="var(--moss-soft)" />
		<polyline points={line} fill="none" stroke="var(--moss)" stroke-width="2" vector-effect="non-scaling-stroke" />
		{#if here !== null}<rect x="0" y="0" width={x(here)} height={H} fill="#0369a1" opacity="0.14" /><line x1={x(here)} x2={x(here)} y1="0" y2={H} stroke="#0369a1" stroke-width="2" vector-effect="non-scaling-stroke" />{/if}
		{#if at !== null}
			<line x1={x(p.d[at])} x2={x(p.d[at])} y1="0" y2={H} stroke="#d6006c" vector-effect="non-scaling-stroke" />
		{/if}
	</svg>
	<figcaption>
		{#if at !== null}
			<span>{km(p.d[at])}</span><span>{metres(p.h[at])}</span><span>{slope > 0 ? '+' : ''}{slope.toFixed(0)}%</span>
		{:else}
			<span>Low {metres(range.bottom)}</span><span>High {metres(range.top)}</span><span>{km(p.total)}</span>
		{/if}
	</figcaption>
</figure>

<style>
	figure {
		margin: 0.75rem 0;
	}
	svg {
		width: 100%;
		height: 120px;
		display: block;
		touch-action: pan-y;
		cursor: crosshair;
		border-bottom: 1px solid var(--line);
	}
	figcaption {
		display: flex;
		justify-content: space-between;
		font-size: 0.8rem;
		color: var(--quiet);
		padding-top: 0.3rem;
		font-variant-numeric: tabular-nums;
	}
</style>
