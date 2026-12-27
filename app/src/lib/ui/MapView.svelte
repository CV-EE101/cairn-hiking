<script lang="ts">
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import { KINDS, type Kind } from '../along.ts';
	import { GROUND_ZOOM } from '../config.ts';
	import { setting } from '../db.ts';
	import type { Pt } from '../geo.ts';
	import { holdUntilReady, prepare } from '../programs.ts';
	import { setupProtocols, signedTiles } from '../protocol.ts';
	import { recorder } from '../recorder.svelte.ts';
	import { app, TILT, type Choice } from '../state.svelte.ts';
	import { buildStyle, GROUND } from '../style.ts';

	let box: HTMLDivElement;
	let failed = $state('');
	let { onready }: { onready: () => void } = $props();
	let me: maplibregl.Marker | undefined;

	onMount(() => {
		let map: maplibregl.Map | undefined;
		(async () => {
			setupProtocols(() => app.regions, () => app.picks);
			const [view, style] = await Promise.all([setting('view', { center: [11.39, 47.27] as [number, number], zoom: 10, bearing: 0 }), buildStyle()]);
			const raised = app.look.three && view.zoom >= GROUND_ZOOM;
			map = new maplibregl.Map({
				container: box,
				style: raised ? { ...style, terrain: GROUND } : style,
				...view,
				pitch: app.look.three ? TILT : 0,
				maxPitch: 80,
				// Checking the whole style takes a tenth of a second. A unit test does that.
				validateStyle: false,
				// Three pixels per point is more than anyone can see, and takes twice as long to draw as two.
				...(devicePixelRatio > 2 && { pixelRatio: 2 }),
				attributionControl: false
			});
			map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
			map.addControl(new maplibregl.ScaleControl({}), 'bottom-right');
			map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
			// Ready as soon as layers exist; tiles keep arriving while the panel is already usable.
			map.once('style.load', () => {
				holdUntilReady(map!, raised);
				(map!.getSource('signed') as maplibregl.RasterTileSource).hasTile = signedTiles(() => app.regions, () => app.picks);
				app.map = map!;
				app.sift();
				app.rest();
				onready();
			});
			// The ground can rise or flatten at any time, by the 3D button or the zoom. With the programs for both ready the map doesn't stop for it.
			map.once('idle', () => void prepare(map!, !raised));
			// Regions switch on as they come into view. The list, the 3D ground and the saved position wait until the map stops.
			let checked = 0;
			map.on('move', (e) => {
				if ('planning' in e || performance.now() - checked < 250) return;
				checked = performance.now();
				app.arrange();
				app.drawBeen();
			});
			let stopped: ReturnType<typeof setTimeout>;
			map.on('moveend', (e) => {
				if ('planning' in e) return;
				clearTimeout(stopped);
				stopped = setTimeout(() => app.rest(), 100);
			});
			/** Our own trails under a point or a box. */
			const trails = (at: maplibregl.PointLike | [maplibregl.PointLike, maplibregl.PointLike]) =>
				map!.queryRenderedFeatures(at, { layers: app.regions.map((r) => `routes-${r.id}`).filter((id) => map!.getLayer(id)) });
			map.on('click', (e) => {
				const p: Pt = [e.lngLat.lng, e.lngLat.lat];
				const d = 7;
				// A hut or a spring under the tap comes before the trail that leads to it.
				if (!app.onTap) {
					const marks = app.regions.map((r) => `pois-${r.id}`).filter((id) => map!.getLayer(id));
					const poi = map!.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], { layers: marks })[0];
					if (poi?.geometry.type === 'Point') {
						const kind = KINDS[poi.properties.k as Kind];
						const at = poi.geometry.coordinates as [number, number];
						return void (app.pin = { at, name: poi.properties.name ? `${poi.properties.name} (${kind.toLowerCase()})` : kind });
					}
				}
				const found = new Map<string, Choice>();
				const area: [maplibregl.PointLike, maplibregl.PointLike] = [
					[e.point.x - d, e.point.y - d],
					[e.point.x + d, e.point.y + d]
				];
				for (const f of trails(area)) {
					const key = `region:${f.layer.id.slice(7)}:${f.properties.id}`;
					found.set(key, { key, name: f.properties.name, ref: f.properties.ref });
				}
				const metres = ((40075016 * Math.cos((p[1] * Math.PI) / 180)) / 2 ** map!.getZoom() / 512) * 10;
				void app.tap(p, [...found.values()], metres);
			});
			// A held finger also arrives here, as an event the map library makes up itself. That one drops a pin instead.
			map.on('contextmenu', (e) => e.originalEvent.isTrusted && (app.viewer = [e.lngLat.lng, e.lngLat.lat]));
			let looking = false;
			map.on('mousemove', (e) => {
				if (looking || map!.isMoving()) return;
				looking = true;
				requestAnimationFrame(() => {
					looking = false;
					if (map!.isMoving()) return;
					map!.getCanvas().style.cursor = app.onTap ? 'crosshair' : trails(e.point).length ? 'pointer' : '';
				});
			});
		})().catch((e) => (failed = (e as Error).message));
		return () => map?.remove();
	});

	// Following a hiker ends as soon as they move the map themselves.
	$effect(() => {
		const m = app.map;
		if (!m) return;
		const release = () => (recorder.centred = false);
		m.on('dragstart', release);
		return () => void m.off('dragstart', release);
	});
	$effect(() => {
		const h = app.here;
		if (!h || !app.map) return;
		if (!me) {
			const el = document.createElement('div');
			el.className = 'me';
			me = new maplibregl.Marker({ element: el }).setLngLat([h.at[0], h.at[1]]).addTo(app.map);
		}
		me.setLngLat([h.at[0], h.at[1]]);
	});
</script>

<div class="map" bind:this={box} data-testid="map"></div>
{#if failed}
	<div class="failed">
		<strong>The map could not start.</strong>
		<p>{app.online ? failed : 'There is no signal and nothing is saved on this device yet. Open the app once with signal, then save an area.'}</p>
		<button onclick={() => location.reload()}>Try again</button>
	</div>
{/if}

<style>
	.map {
		position: absolute;
		inset: 0;
	}
	.failed {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		text-align: center;
		padding: 2rem;
		background: var(--paper);
	}
	:global(.me) {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #0369a1;
		border: 3px solid #fff;
		box-shadow: 0 0 0 6px #0369a140;
	}
</style>
