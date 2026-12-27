<script lang="ts">
	import { Marker, Popup } from 'maplibre-gl';
	import { onMount, untrack } from 'svelte';
	import type { Pt } from '../geo.ts';
	import { app } from '../state.svelte.ts';

	/** Holding this long, in milliseconds, without moving further than this many pixels drops the pin. */
	const HOLD = 500;
	const SLACK = 8;
	const map = app.map!;
	const at = $derived(app.pin?.at ?? null);
	// Five decimals is about a metre, and Google Maps reads the same text.
	const text = $derived(at ? `${at[1].toFixed(5)}, ${at[0].toFixed(5)}` : '');
	const link = $derived(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text.replace(' ', ''))}`);
	let popup: Popup | undefined;

	onMount(() => {
		const box = map.getContainer();
		const canvas = map.getCanvas();
		const fingers = new Set<number>();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let from = [0, 0];
		let touch = false;
		let held = false;
		let sliding: ReturnType<typeof setTimeout> | undefined;
		const cancel = () => clearTimeout(timer);
		// The map drops a slide that starts while it is still handling the lifted finger, so look again until the card is clear.
		const slide = (tries = 3) => {
			if (clear() || !tries) return;
			sliding = setTimeout(() => slide(tries - 1), 400);
		};
		const down = (e: PointerEvent) => {
			cancel();
			clearTimeout(sliding);
			if (e.isPrimary) fingers.clear();
			fingers.add(e.pointerId);
			touch = e.pointerType !== 'mouse';
			held = false;
			if (fingers.size > 1 || e.target !== canvas || e.button || e.ctrlKey || e.shiftKey) return;
			from = [e.clientX, e.clientY];
			timer = setTimeout(() => {
				const edge = canvas.getBoundingClientRect();
				const point: [number, number] = [from[0] - edge.left, from[1] - edge.top];
				const spot = map.unproject(point);
				// In 3D the sky is not a place: what comes back lies somewhere else on the screen.
				const back = map.project(spot);
				if (Math.hypot(back.x - point[0], back.y - point[1]) > 30) return;
				spot.lng = spot.wrap().lng;
				held = true;
				app.pin = { at: [spot.lng, spot.lat] };
			}, HOLD);
		};
		const move = (e: PointerEvent) => {
			if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > SLACK) cancel();
		};
		const up = (e: PointerEvent) => {
			fingers.delete(e.pointerId);
			cancel();
			if (held && !fingers.size) sliding = setTimeout(() => slide(), 50);
		};
		// Letting go after a hold is not a tap on a trail.
		const click = (e: MouseEvent) => {
			if (held) e.stopPropagation();
			held = false;
		};
		// Android also reports a long press as a right-click, which would open the peak viewer over the pin.
		const menu = (e: MouseEvent) => {
			if (!touch || !(held || e.target === canvas)) return;
			e.preventDefault();
			e.stopPropagation();
		};
		const stop = new AbortController();
		const on = { capture: true, signal: stop.signal };
		box.addEventListener('pointerdown', down, on);
		box.addEventListener('click', click, on);
		box.addEventListener('contextmenu', menu, on);
		addEventListener('pointermove', move, on);
		addEventListener('pointerup', up, on);
		addEventListener('pointercancel', up, on);
		addEventListener('wheel', cancel, { ...on, passive: true });
		return () => (cancel(), clearTimeout(sliding), stop.abort());
	});

	/** Slides the map just enough that the card is not under the panel or the buttons. True once it is clear. */
	function clear() {
		const card = popup?.getElement()?.getBoundingClientRect();
		if (!card) return true;
		const gap = 12;
		const panel = document.querySelector('main')!.getBoundingClientRect();
		const phone = innerWidth <= 760;
		const left = phone ? gap : panel.right + gap;
		const right = document.querySelector('.tools')!.getBoundingClientRect().left - gap;
		const bottom = (phone ? panel.top : innerHeight) - gap;
		const x = card.left < left ? card.left - left : Math.max(0, card.right - right);
		const y = card.top < gap ? card.top - gap : Math.max(0, card.bottom - bottom);
		if (Math.abs(x) < 1 && Math.abs(y) < 1) return true;
		map.panBy([x, y], { duration: 300 });
		return false;
	}

	function place(card: HTMLElement) {
		popup = new Popup({ closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', className: 'pin' }).setDOMContent(card);
		const marker = new Marker({ color: '#c2410c' }).setPopup(popup);
		// The card carries the buttons. Presses on the pin itself belong to the map under it.
		marker.getElement().style.pointerEvents = 'none';
		const move = (p: Pt | null) => p && marker.setLngLat([p[0], p[1]]);
		// The map needs a position before it can draw the pin. Later presses move the same pin.
		untrack(() => move(at));
		marker.addTo(map);
		marker.togglePopup();
		$effect(() => {
			move(at);
			// A held pin slides clear once the finger is lifted. One set by a tap can do so at once.
			if (app.pin?.name) map.isMoving() ? void map.once('moveend', clear) : setTimeout(clear, 50);
		});
		popup.on('close', () => (app.pin = null));
		return () => {
			popup = undefined;
			marker.remove();
		};
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			app.say('Coordinates copied.');
		} catch {
			app.say('This browser did not allow copying. Select the numbers instead.');
		}
	}
</script>

{#if at}
	<div class="card" {@attach place}>
		{#if app.pin?.name}<p>{app.pin.name}</p>{/if}
		<strong>{text}</strong>
		<div class="row">
			<button onclick={copy}>Copy</button>
			<a href={link} target="_blank" rel="noopener noreferrer">Google Maps</a>
		</div>
		<button class="quiet" onclick={() => (app.viewer = at)}>Peaks from here</button>
	</div>
{/if}

<style>
	.card {
		font: 1rem/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif;
		color: var(--ink);
	}
	p {
		margin: 0 1.6rem 0.2rem 0;
		max-width: 15rem;
		font-weight: 600;
	}
	p + strong {
		font-weight: 400;
	}
	strong {
		display: block;
		margin: 0 1.6rem 0.6rem 0;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		user-select: text;
	}
	.row {
		align-items: center;
	}
	a {
		display: grid;
		place-content: center;
		min-height: 40px;
		padding: 0 0.8rem;
		border-radius: 8px;
		background: var(--moss);
		color: #fff;
		text-decoration: none;
		white-space: nowrap;
	}
	:global(.pin .maplibregl-popup-content) {
		padding: 0.8rem 0.9rem;
		border-radius: 12px;
	}
	:global(.pin .maplibregl-popup-close-button) {
		width: 36px;
		height: 36px;
		font-size: 1.3rem;
	}
</style>
