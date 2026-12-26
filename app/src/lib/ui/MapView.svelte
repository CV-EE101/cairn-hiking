<script lang="ts">
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import { saveSetting, setting } from '../db.ts';
	import type { Pt } from '../geo.ts';
	import { setupProtocols } from '../protocol.ts';
	import { app, type Choice } from '../state.svelte.ts';
	import { buildStyle } from '../style.ts';

	let box: HTMLDivElement;
	let failed = $state('');
	let { onready }: { onready: () => void } = $props();
	let me: maplibregl.Marker | undefined;

	onMount(() => {
		let map: maplibregl.Map | undefined;
		(async () => {
			const urls = setupProtocols(app.regions);
			const view = await setting('view', { center: [11.35, 46.75] as [number, number], zoom: 7.4, bearing: 0 });
			const style = await buildStyle(app.regions, urls.dem, urls.contours);
			map = new maplibregl.Map({
				container: box,
				style,
				...view,
				maxPitch: 80,
				attributionControl: false
			});
			map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
			map.addControl(new maplibregl.ScaleControl({}), 'bottom-right');
			map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
			// Ready as soon as layers exist; tiles keep arriving while the panel is already usable.
			map.once('style.load', () => {
				app.map = map!;
				app.applyLook();
				onready();
			});
			map.on('moveend', (e) => {
				if ('planning' in e) return;
				const c = map!.getCenter();
				void saveSetting('view', { center: [c.lng, c.lat], zoom: map!.getZoom(), bearing: map!.getBearing() });
			});
			const layers = app.regions.map((r) => `routes-${r.id}`);
			map.on('click', (e) => {
				const p: Pt = [e.lngLat.lng, e.lngLat.lat];
				const d = 7;
				const found = new Map<string, Choice>();
				const area: [maplibregl.PointLike, maplibregl.PointLike] = [
					[e.point.x - d, e.point.y - d],
					[e.point.x + d, e.point.y + d]
				];
				for (const f of map!.queryRenderedFeatures(area, { layers })) {
					const key = `region:${f.layer.id.slice(7)}:${f.properties.id}`;
					found.set(key, { key, name: f.properties.name, ref: f.properties.ref });
				}
				const metres = ((40075016 * Math.cos((p[1] * Math.PI) / 180)) / 2 ** map!.getZoom() / 512) * 10;
				void app.tap(p, [...found.values()], metres);
			});
			map.on('contextmenu', (e) => (app.viewer = [e.lngLat.lng, e.lngLat.lat]));
			map.on('mousemove', (e) => {
				const over = layers.length && map!.queryRenderedFeatures(e.point, { layers }).length;
				map!.getCanvas().style.cursor = app.onTap ? 'crosshair' : over ? 'pointer' : '';
			});
		})().catch((e) => (failed = (e as Error).message));
		return () => map?.remove();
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
