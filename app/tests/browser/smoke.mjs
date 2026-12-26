// Quick look during development: node tests/browser/smoke.mjs <url> <out.png> [js to run]
import { chromium } from '@playwright/test';
const [url, out, js, wait = '6000', size = '1280x800'] = process.argv.slice(2);
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const [width, height] = size.split('x').map(Number);
const p = await b.newPage({ viewport: { width, height } });
const seen = new Set();
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !seen.has(m.text()) && seen.add(m.text()) && console.log(m.type(), m.text().slice(0, 300)));
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(url);
await p.waitForSelector('.tools', { timeout: 40000 }).catch(() => console.log('map did not become ready'));
if (js) console.log(await p.evaluate(js));
await p.waitForTimeout(+wait);
await p.screenshot({ path: out });
await b.close();
