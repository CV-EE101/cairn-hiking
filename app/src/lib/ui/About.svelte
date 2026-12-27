<script lang="ts">
	import { saveSetting } from '../db.ts';
	import { DEFAULT_PACE } from '../geo.ts';
	import { app } from '../state.svelte.ts';
	const save = () => saveSetting('pace', app.pace);
</script>

<h2>Your pace</h2>
<p class="note">Walking times use the German Alpine Club rule. Change the three speeds to match how you walk.</p>
<div class="grid">
	<label>On the flat, km an hour<input type="number" min="1" max="10" step="0.5" bind:value={app.pace.flat} onchange={save} /></label>
	<label>Climbing, metres an hour<input type="number" min="100" max="1500" step="50" bind:value={app.pace.up} onchange={save} /></label>
	<label>Descending, metres an hour<input type="number" min="100" max="2000" step="50" bind:value={app.pace.down} onchange={save} /></label>
</div>
<button class="quiet" onclick={() => ((app.pace = { ...DEFAULT_PACE }), save())}>Back to standard</button>
<hr />
<h2>Where the data comes from</h2>
<ul class="credits">
	<li>Trails, huts, water and peaks: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, ODbL. The trail files built from it are under the same license.</li>
	<li>Official trails in the USA: <a href="https://www.usgs.gov/national-digital-trails">USGS National Digital Trails</a>, public domain</li>
	<li>Trail closures in Switzerland: Swiss Hiking Federation, FEDRO and <a href="https://www.geo.admin.ch">swisstopo</a></li>
	<li>Base map: <a href="https://openfreemap.org">OpenFreeMap</a>, <a href="https://www.openmaptiles.org/">© OpenMapTiles</a></li>
	<li>Terrain and satellite: <a href="https://mapterhorn.com/attribution">© Mapterhorn</a> and the agencies it lists</li>
	<li>Live signed routes: <a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a></li>
	<li>Route drawing: <a href="https://github.com/valhalla/valhalla">Valhalla</a>, hosted by FOSSGIS</li>
	<li>Place search: <a href="https://photon.komoot.io">Photon</a> by Komoot</li>
	<li>Forecast: <a href="https://open-meteo.com/">Open-Meteo</a>, CC BY 4.0</li>
	<li>Photos: <a href="https://commons.wikimedia.org">Wikimedia Commons</a>, with the photographer and license under each one</li>
	<li>Map engine: <a href="https://maplibre.org">MapLibre</a>, with <a href="https://github.com/onthegomap/maplibre-contour">maplibre-contour</a></li>
</ul>
{#each app.regions as r (r.id)}<p class="note">{r.name}: {r.routes.toLocaleString('en')} trails, map data from {r.extract}.</p>{/each}
<p class="note">A path on the map is not proof that it is safe, open or allowed. Check conditions locally before you go.</p>

<style>
	.grid {
		display: grid;
		gap: 0.6rem;
	}
	.grid label {
		display: grid;
		grid-template-columns: 1fr 6rem;
		align-items: center;
		font-size: 0.9rem;
	}
	.credits {
		padding-left: 1.1rem;
		font-size: 0.9rem;
		display: grid;
		gap: 0.4rem;
	}
</style>
