<script lang="ts">
	import { onMount } from 'svelte';
	import { km, metres, type Pt } from '../geo.ts';
	import { BANDS, loadPanorama, type Panorama, type Seen } from '../panorama.ts';
	import { loadPeaks, loadRegions, type Peak } from '../regions.ts';
	import { app } from '../state.svelte.ts';

	let { at }: { at: Pt } = $props();
	let canvas: HTMLCanvasElement;
	let pano = $state.raw<Panorama | null>(null);
	let share = $state(0);
	let failed = $state('');
	let noNames = $state(false);
	let heading = $state(180); // degrees in the middle of the view
	let fov = $state(80);
	let picked = $state.raw<Seen | null>(null);
	let w = $state(800);
	let h = $state(500);
	let placed: { p: Seen; x: number; y: number; w: number }[] = [];
	const deg = 180 / Math.PI;
	const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
	const compass = $derived(NAMES[Math.round(heading / 45) % 8]);

	onMount(() => {
		(async () => {
			const peaks: Peak[] = [];
			for (const r of await loadRegions()) {
				const [x0, y0, x1, y1] = r.bbox;
				if (at[0] > x0 - 2.5 && at[0] < x1 + 2.5 && at[1] > y0 - 1.8 && at[1] < y1 + 1.8) peaks.push(...((await loadPeaks(r.id).catch(() => null)) ?? []));
			}
			noNames = !peaks.length;
			pano = await loadPanorama(at, peaks, (s) => (share = s));
			// Start facing the most interesting part of the skyline.
			const best = pano.peaks.toSorted((a, b) => b.angle * Math.log(b.distance) - a.angle * Math.log(a.distance))[0];
			if (best) heading = best.azimuth;
		})().catch((e) => (failed = (e as Error).message));
	});

	$effect(() => {
		if (!pano) return;
		const ratio = devicePixelRatio || 1;
		canvas.width = w * ratio;
		canvas.height = h * ratio;
		const c = canvas.getContext('2d')!;
		c.scale(ratio, ratio);
		draw(c, pano);
	});

	function draw(c: CanvasRenderingContext2D, v: Panorama) {
		const perDeg = w / fov;
		const horizon = h * 0.66;
		const Y = (a: number) => horizon - a * deg * perDeg;
		const sky = c.createLinearGradient(0, 0, 0, horizon);
		sky.addColorStop(0, '#9cc3e6');
		sky.addColorStop(1, '#f1f5f4');
		c.fillStyle = sky;
		c.fillRect(0, 0, w, h);
		const start = heading - fov / 2;
		const at = (band: Float32Array, x: number) => {
			const f = ((((start + x / perDeg) % 360) + 360) % 360) * (v.steps / 360);
			const i = Math.floor(f);
			return band[i % v.steps] * (1 - f + i) + band[(i + 1) % v.steps] * (f - i);
		};
		for (let b = v.bands.length - 1; b >= 0; b--) {
			const t = b / (BANDS.length - 1); // 0 near, 1 far
			const mix = (near: number, far: number) => Math.round(near + (far - near) * t);
			c.beginPath();
			c.moveTo(0, h);
			for (let x = 0; x <= w; x += 1.5) c.lineTo(x, Math.min(h + 5, Y(at(v.bands[b], x))));
			c.lineTo(w, h);
			c.fillStyle = `rgb(${mix(52, 188)} ${mix(78, 207)} ${mix(62, 222)})`;
			c.fill();
			c.strokeStyle = `rgb(${mix(24, 110)} ${mix(42, 135)} ${mix(32, 158)})`;
			c.lineWidth = 1;
			c.stroke();
		}
		// Compass
		c.font = '600 13px system-ui, sans-serif';
		c.textAlign = 'center';
		for (let d = 0; d < 360; d += 15) {
			const x = ((((d - start) % 360) + 360) % 360) * perDeg;
			if (x > w) continue;
			c.fillStyle = '#fff';
			c.fillRect(x - 0.5, h - 26, 1, d % 45 ? 5 : 9);
			if (d % 45 === 0) c.fillText(NAMES[d / 45], x, h - 4);
		}
		// Names: the most prominent first, each only where there is room.
		const inView = v.peaks
			.map((p) => ({ p, x: ((((p.azimuth - start) % 360) + 360) % 360) * perDeg, y: Y(p.angle) }))
			.filter((q) => q.x <= w)
			.sort((a, b) => score(b.p) - score(a.p));
		placed = [];
		const gap = 19;
		c.textAlign = 'left';
		for (const q of inView) {
			if (q.p !== picked && placed.some((o) => Math.abs(o.x - q.x) < gap)) continue;
			const label = `${q.p.name}  ${q.p.ele} m`;
			c.font = `${q.p === picked ? '700' : '500'} 12.5px system-ui, sans-serif`;
			const width = c.measureText(label).width;
			const top = Math.max(20 + width * 0.82, Math.min(q.y - 26, horizon - 60));
			c.strokeStyle = q.p === picked ? '#d6006c' : 'rgb(20 32 28 / 0.55)';
			c.beginPath();
			c.moveTo(q.x, q.y);
			c.lineTo(q.x, top);
			c.stroke();
			c.save();
			c.translate(q.x + 3, top - 3);
			c.rotate(-Math.PI / 3.2);
			c.lineWidth = 3;
			c.strokeStyle = 'rgb(255 255 255 / 0.8)';
			c.strokeText(label, 0, 0);
			c.fillStyle = q.p === picked ? '#a30052' : '#14201c';
			c.fillText(label, 0, 0);
			c.restore();
			c.lineWidth = 1;
			placed.push({ ...q, w: width });
		}
	}
	/** High, far-reaching summits matter more than bumps close by. */
	const score = (p: Seen) => p.ele / 1000 + p.angle * deg * 0.35 - Math.log10(p.distance / 1000 + 1) * 0.8;

	let drag: { x: number; heading: number; moved: boolean } | null = null;
	function down(e: PointerEvent) {
		drag = { x: e.clientX, heading, moved: false };
		canvas.setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const dx = e.clientX - drag.x;
		if (Math.abs(dx) > 4) drag.moved = true;
		if (drag.moved) heading = (((drag.heading - (dx * fov) / w) % 360) + 360) % 360;
	}
	function up(e: PointerEvent) {
		if (drag && !drag.moved) {
			const r = canvas.getBoundingClientRect();
			const x = e.clientX - r.left;
			picked = placed.toSorted((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x)).find((q) => Math.abs(q.x - x) < 40)?.p ?? null;
		}
		drag = null;
	}
	function keys(e: KeyboardEvent) {
		if (e.key === 'Escape') app.viewer = null;
		else if (e.key === 'ArrowLeft') heading = (heading + 355) % 360;
		else if (e.key === 'ArrowRight') heading = (heading + 5) % 360;
		else return;
		e.preventDefault();
	}
	const zoom = (f: number) => (fov = Math.max(15, Math.min(180, fov * f)));
</script>

<svelte:window onkeydown={keys} />
<div class="viewer" role="dialog" aria-label="Peak viewer" bind:clientWidth={w} bind:clientHeight={h}>
	<canvas
		bind:this={canvas}
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onwheel={(e) => (e.preventDefault(), zoom(e.deltaY > 0 ? 1.1 : 0.9))}
		data-testid="panorama"
	></canvas>
	<header>
		<div>
			<strong>View from {pano ? metres(pano.ground) : 'here'}</strong>
			{#if pano}<small>Facing {compass}, {Math.round(heading)}° · {pano.peaks.length} named peaks in sight</small>{/if}
		</div>
		<button onclick={() => zoom(0.75)} aria-label="Zoom in">+</button>
		<button onclick={() => zoom(1.33)} aria-label="Zoom out">−</button>
		<button onclick={() => (app.viewer = null)}>Close</button>
	</header>
	{#if failed}
		<p class="center">{failed}</p>
	{:else if !pano}
		<p class="center">{share < 1 ? `Loading terrain, ${Math.round(share * 100)}%` : 'Working out the skyline…'}</p>
	{:else if picked}
		<footer>
			<strong>{picked.name}</strong>
			<span>{metres(picked.ele)} · {km(picked.distance)} away · {Math.round(picked.azimuth)}°</span>
			<button onclick={() => (app.map?.flyTo({ center: [picked!.at[0], picked!.at[1]], zoom: 13 }), (app.viewer = null))}>Show on map</button>
		</footer>
	{:else if noNames}
		<footer><span>The skyline works everywhere, but peak names need a full region, and there is none here yet.</span></footer>
	{:else if pano.gaps}
		<footer><span>Some distant terrain could not be loaded, so part of the skyline may be missing.</span></footer>
	{/if}
</div>

<style>
	.viewer {
		position: fixed;
		inset: 0;
		z-index: 30;
		background: #dfe9ec;
	}
	canvas {
		width: 100%;
		height: 100%;
		display: block;
		touch-action: none;
		cursor: grab;
	}
	header,
	footer {
		position: absolute;
		left: max(12px, env(safe-area-inset-left));
		display: flex;
		align-items: center;
		gap: 0.5rem;
		background: var(--paper);
		border-radius: 10px;
		padding: 0.5rem 0.7rem;
		max-width: calc(100% - 24px);
	}
	header {
		top: max(12px, env(safe-area-inset-top));
	}
	header div {
		display: grid;
		margin-right: 0.6rem;
	}
	footer {
		bottom: calc(44px + env(safe-area-inset-bottom));
		flex-wrap: wrap;
	}
	.center {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		margin: 0;
		padding: 2rem;
		text-align: center;
		pointer-events: none;
	}
</style>
