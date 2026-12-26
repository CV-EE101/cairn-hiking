/** Keeps the app itself on the device. Maps and trails are kept by offline.ts. */
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { fresh } from './fresh.ts';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `app-${version}`;
const path = (f: { path: string }) => (f.path.startsWith("/") ? f.path : `/${f.path}`);
const FILES = [...new Set(['/', ...[...immutable, ...assets].map(path)])];

sw.addEventListener('install', (e) => {
	e.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await Promise.all(FILES.map(async (f) => cache.put(f, await fresh(f, version))));
			// Take over at once. Otherwise a new version waits until every tab with the old one is closed.
			await sw.skipWaiting();
		})()
	);
});
sw.addEventListener('activate', (e) => {
	e.waitUntil(
		(async () => {
			// The version before this one stays until the next update, for a tab that is still running it.
			const old = (await caches.keys()).filter((k) => k.startsWith('app-') && k !== CACHE);
			for (const k of old.slice(0, -1)) await caches.delete(k);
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
			if (e.request.mode === 'navigate') return (await cache.match('/', { ignoreVary: true })) ?? fetch(e.request);
			return (await cache.match(e.request, { ignoreVary: true })) ?? (await caches.match(e.request, { ignoreVary: true })) ?? fetch(e.request);
		})()
	);
});
