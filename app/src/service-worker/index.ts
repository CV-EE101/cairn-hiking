/** Keeps the app itself on the device. Maps and trails are kept by offline.ts. */
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `app-${version}`;
const path = (f: { path: string }) => (f.path.startsWith("/") ? f.path : `/${f.path}`);
const FILES = [...new Set(['/', ...[...immutable, ...assets].map(path)])];

sw.addEventListener('install', (e) => {
	e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
sw.addEventListener('activate', (e) => {
	e.waitUntil(
		(async () => {
			for (const k of await caches.keys()) if (k.startsWith('app-') && k !== CACHE) await caches.delete(k);
			await sw.clients.claim();
		})()
	);
});
sw.addEventListener('fetch', (e) => {
	const url = new URL(e.request.url);
	if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/data/')) return;
	e.respondWith(
		(async () => {
			const cache = await caches.open(CACHE);
			const hit = await cache.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: e.request.mode === 'navigate', ignoreVary: true });
			return hit ?? fetch(e.request);
		})()
	);
});
