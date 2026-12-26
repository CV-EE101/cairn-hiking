// How fast the app opens and works out a skyline: node tests/browser/perf.mjs [lon lat zoom]
import { chromium } from '@playwright/test';
const [lon = 11.38, lat = 47.29, zoom = 12] = process.argv.slice(2).map(Number);
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('crash', () => console.log('CRASHED'));
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto('http://localhost:4173/icon.svg');
await p.evaluate(([c, z]) => new Promise((done) => {
	const r = indexedDB.open('cairn', 1);
	r.onupgradeneeded = () => { const d = r.result; for (const [n, o] of [['files'], ['trails', { keyPath: 'key' }], ['lists', { keyPath: 'id' }], ['areas', { keyPath: 'id' }], ['live', { autoIncrement: true }], ['settings']]) d.createObjectStore(n, o); };
	r.onsuccess = () => { const t = r.result.transaction('settings', 'readwrite'); t.objectStore('settings').put({ center: c, zoom: z, bearing: 0 }, 'view'); t.oncomplete = () => { r.result.close(); done(); }; };
}), [[lon, lat], zoom]);
let t = Date.now();
await p.goto('http://localhost:4173/');
console.log('gpu', await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER); }));
await p.waitForSelector('.tools');
console.log('usable after', Date.now() - t, 'ms');
await p.waitForSelector('section .list button');
console.log('list after', Date.now() - t, 'ms');
for (let i = 0; i < 6; i++) { await p.waitForTimeout(1500); console.log('heap MB', await p.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1e6)), await p.locator('.head h2').innerText()); }
await p.screenshot({ path: '../data/cache/shots/perf.png' });
t = Date.now();
await p.getByRole('button', { name: 'Peaks' }).click();
await p.getByText(/named peaks in sight/).waitFor({ timeout: 60000 });
console.log('skyline total', Date.now() - t, 'ms, computing', await p.evaluate(() => Math.round(performance.getEntriesByName('skyline', 'measure')[0].duration)), 'ms', await p.locator('.viewer small').innerText());
await b.close();
