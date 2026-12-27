import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** These run against real services and the built Tyrol region. */
async function open(page: Page, center: [number, number] = [11.38, 47.29], zoom = 12, path = '/') {
	await page.addInitScript(([c, z]) => {
		if (sessionStorage.getItem('seeded')) return;
		sessionStorage.setItem('seeded', '1');
		const r = indexedDB.open('cairn', 1);
		r.onupgradeneeded = () => {
			const d = r.result;
			for (const [n, o] of [['files'], ['trails', { keyPath: 'key' }], ['lists', { keyPath: 'id' }], ['areas', { keyPath: 'id' }], ['live', { autoIncrement: true }], ['settings']] as [string, IDBObjectStoreParameters?][]) d.createObjectStore(n, o);
		};
		r.onsuccess = () => {
			r.result.transaction('settings', 'readwrite').objectStore('settings').put({ center: c, zoom: z, bearing: 0 }, 'view');
			r.result.close();
		};
	}, [center, zoom] as const);
	await page.goto(path);
	await expect(page.locator('.tools')).toBeVisible({ timeout: 30_000 });
}
const tab = (page: Page, name: string) => page.locator('nav').getByRole('button', { name }).click();

test('find a hike with filters and save it to a list', async ({ page }) => {
	await open(page);
	await expect(page.getByRole('heading', { name: /trails in view/ })).toBeVisible();
	const count = async () => +(await page.locator('.head h2').innerText()).replace(/\D/g, '');
	await expect.poll(count).toBeGreaterThan(5);
	const before = await count();
	await page.getByRole('button', { name: 'Filters' }).click();
	await page.getByLabel('Passes a hut').check();
	await page.getByLabel('Very hard (T4 and up)').uncheck();
	await page.getByLabel('Hard (T3)', { exact: true }).uncheck();
	await expect.poll(count).toBeLessThan(before);
	const first = page.locator('section .list button').first();
	const name = await first.locator('strong').innerText();
	await first.click();
	await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
	await expect(page.locator('figure svg polyline')).toBeVisible({ timeout: 15_000 });
	await page.getByRole('button', { name: '♡ Save' }).click();
	await page.getByLabel('Want to hike').check();
	await expect(page.getByRole('button', { name: '♥ Saved' })).toBeVisible();
	await page.reload();
	await tab(page, 'Saved');
	await expect(page.locator('details', { hasText: 'Want to hike' }).getByText(name)).toBeVisible();
});

test('draw a route, export it, and import it back', async ({ page }) => {
	await open(page, [11.38, 47.305], 14);
	await tab(page, 'Draw');
	await page.mouse.click(700, 350);
	await page.mouse.click(1000, 250);
	await expect(page.getByText('Walking time')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('figure svg polyline')).toBeVisible({ timeout: 15_000 });
	await page.getByLabel('Route name').fill('Test ridge & back');
	await page.getByRole('button', { name: 'Save route' }).click();
	await expect(page.getByRole('heading', { name: 'Test ridge & back' })).toBeVisible();
	const distance = await page.locator('dd').first().innerText();
	await expect(page.locator('figure svg polyline')).toBeVisible();
	const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export GPX' }).click()]);
	const path = (await file.path())!;
	const gpx = readFileSync(path, 'utf8');
	expect(gpx).toContain('xmlns="http://www.topografix.com/GPX/1/1"');
	expect(gpx.match(/<trkpt /g)!.length).toBeGreaterThan(10);
	expect(gpx).toContain('<ele>');
	await tab(page, 'Draw');
	await page.locator('input[type=file]').setInputFiles({ name: 'back.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
	await expect(page.getByText('Imported', { exact: true })).toBeVisible({ timeout: 15_000 });
	const km = (s: string) => parseFloat(s) * (s.includes('km') ? 1000 : 1);
	expect(Math.abs(km(await page.locator('dd').first().innerText()) - km(distance))).toBeLessThan(km(distance) * 0.03 + 60);
});

test('a saved area works with the network off', async ({ page, context }) => {
	test.setTimeout(240_000);
	await open(page, [11.33, 47.1], 13.4);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await tab(page, 'Offline');
	await page.getByLabel('Area name').fill('Test area');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('✓ Ready offline')).toBeVisible({ timeout: 200_000 });
	await context.setOffline(true);
	await page.reload();
	await expect(page.locator('.tools')).toBeVisible({ timeout: 30_000 });
	await expect(page.getByText('No signal. Saved areas still work.')).toBeVisible();
	const row = page.locator('section .list button').first();
	await row.click();
	await expect(page.locator('figure svg polyline')).toBeVisible({ timeout: 15_000 });
	// Drawing uses the saved path network
	await tab(page, 'Draw');
	await page.waitForTimeout(1500);
	await page.mouse.click(760, 330);
	await page.mouse.click(900, 480);
	await expect(page.getByText('routed from the saved path network')).toBeVisible({ timeout: 20_000 });
	// The line itself must reach the map.
	await page.waitForTimeout(1500);
	const shot = await page.screenshot({ path: 'test-results/offline.png' });
	const purple = await page.evaluate(async (b64) => {
		const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
		const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
		g.drawImage(bmp, 0, 0);
		const d = g.getImageData(420, 0, bmp.width - 420, bmp.height).data;
		let n = 0;
		for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 109) < 12 && Math.abs(d[i + 1] - 40) < 12 && Math.abs(d[i + 2] - 217) < 12) n++;
		return n;
	}, shot.toString('base64'));
	expect(purple).toBeGreaterThan(400);
	// The skyline too
	await page.getByRole('button', { name: 'Peaks' }).click();
	await expect(page.getByText(/named peaks in sight/)).toBeVisible({ timeout: 40_000 });
	await page.screenshot({ path: 'test-results/offline-peaks.png' });
});

test('the peak viewer names the summits around the Zugspitze', async ({ page }) => {
	await open(page, [10.9863, 47.4212], 14);
	await page.getByRole('button', { name: 'Peaks' }).click();
	await expect(page.getByText(/named peaks in sight/)).toBeVisible({ timeout: 60_000 });
	const n = +/(\d+) named/.exec(await page.locator('.viewer header').innerText())![1];
	expect(n).toBeGreaterThan(50);
	await page.screenshot({ path: 'test-results/peaks.png' });
});

test('recording follows the GPS and survives a reload', async ({ page, context }) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ longitude: 11.38, latitude: 47.29, accuracy: 5 });
	await open(page);
	await tab(page, 'Record');
	await page.getByRole('button', { name: 'Start recording' }).click();
	for (let i = 1; i <= 4; i++) {
		await page.waitForTimeout(2300);
		await context.setGeolocation({ longitude: 11.38 + i * 0.0005, latitude: 47.29, accuracy: 5 });
	}
	await expect(page.locator('dd').first()).toHaveText(/1[0-9]{2} m/, { timeout: 10_000 });
	await page.reload();
	await expect(page.locator('.tools')).toBeVisible({ timeout: 30_000 });
	await tab(page, 'Record');
	await expect(page.getByRole('heading', { name: 'Recording paused' })).toBeVisible();
	await page.getByRole('button', { name: 'Finish and save' }).click();
	await expect(page.getByRole('heading', { name: /^Hike on/ })).toBeVisible({ timeout: 20_000 });
});

test('3D and fly-through move along the trail', async ({ page }) => {
	await open(page, [11.38, 47.29], 12);
	await page.locator('section .list button').nth(12).click();
	await expect(page.locator('figure svg polyline')).toBeVisible({ timeout: 15_000 });
	await page.getByRole('button', { name: 'Fly through' }).click();
	const loading = page.getByRole('button', { name: /^Loading \d+%/ });
	await loading.click(); // cancel, then start again
	await page.getByRole('button', { name: 'Fly through' }).click();
	await expect(loading).toBeVisible();
	await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 40_000 });
	await expect(page.locator('figcaption')).toContainText('%', { timeout: 15_000 });
	await page.screenshot({ path: 'test-results/fly.png' });
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
});

test('the map never stops to wait for a drawing program, not even when the ground rises', async ({ page }) => {
	// Left to itself, MapLibre orders a program when it first needs it and asks for it right away. The page stands still until it is built.
	const said: string[] = [];
	page.on('console', (m) => m.type() === 'warning' && said.push(m.text()));
	await page.addInitScript(() => {
		const seen = ((window as any).seen = { waited: 0, flat: 0, raised: 0 }); // the last two count drawings
		const G = WebGL2RenderingContext.prototype;
		const { shaderSource, attachShader, linkProgram, getProgramParameter, useProgram, drawElements } = G;
		const raised = new WeakSet<object>();
		const ordered = new Set<object>();
		let now: 'flat' | 'raised' = 'flat';
		G.shaderSource = function (shader, text) {
			if (text.includes('#define TERRAIN3D')) raised.add(shader);
			shaderSource.call(this, shader, text);
		};
		G.attachShader = function (program, shader) {
			if (raised.has(shader)) raised.add(program);
			attachShader.call(this, program, shader);
		};
		G.linkProgram = function (program) {
			ordered.add(program);
			queueMicrotask(() => ordered.delete(program));
			linkProgram.call(this, program);
		};
		G.getProgramParameter = function (program, what) {
			if (ordered.delete(program)) seen.waited++;
			return getProgramParameter.call(this, program, what);
		};
		G.useProgram = function (program) {
			now = program && raised.has(program) ? 'raised' : 'flat';
			useProgram.call(this, program);
		};
		G.drawElements = function (...a) {
			seen[now]++;
			drawElements.apply(this, a);
		};
	});
	const seen = () => page.evaluate(() => ({ ...(window as any).seen }) as { waited: number; flat: number; raised: number });
	await open(page, [11.38, 47.29], 12);
	await expect.poll(async () => (await seen()).flat, { timeout: 20_000 }).toBeGreaterThan(500);
	expect((await seen()).waited).toBeLessThan(3);
	await page.getByRole('button', { name: '3D' }).click();
	await expect.poll(async () => (await seen()).raised, { timeout: 20_000 }).toBeGreaterThan(500);
	expect((await seen()).waited).toBeLessThan(3);
	expect(said.filter((t) => t.includes('Drawing programs'))).toEqual([]);
});

test('from far out the map asks to come closer, and a picked region brings its trails', async ({ page }) => {
	const worldwide: string[] = [];
	page.on('request', (r) => r.url().includes('tile.waymarkedtrails.org') && worldwide.push(r.url()));
	await open(page, [17, 47], 4.3);
	await expect(page.getByRole('heading', { name: 'Zoom in to see trails' })).toBeVisible();
	await page.waitForTimeout(2000);
	expect(worldwide).toEqual([]);
	const tyrol = page.getByRole('checkbox', { name: /^Tyrol/ });
	await tyrol.check();
	await expect(page.getByText(/[1-9][\d,]* trails in view/)).toBeVisible({ timeout: 20_000 });
	await expect(tyrol).toBeChecked(); // the choices stay open, so a second area is one more tap
	const chip = page.getByRole('button', { name: /^Stop showing only Tyrol/ });
	await page.reload();
	await expect(chip).toBeVisible({ timeout: 30_000 });
	expect(worldwide).toEqual([]); // only the picked region draws trails
	await chip.click();
	await expect(chip).toBeHidden();
});

test('only the trails around a picked town are shown', async ({ page }) => {
	await open(page, [11.6, 47.2], 9.5);
	const count = async () => +(await page.locator('.head h2').innerText()).replace(/\D/g, '');
	await expect.poll(count).toBeGreaterThan(300);
	await page.getByRole('button', { name: 'Choose areas' }).click();
	await page.getByLabel('Add a city or place').fill('Innsbruck');
	await page.getByRole('button', { name: 'Find' }).click();
	await page.locator('fieldset .list button').first().click();
	const reach = page.getByLabel('Distance around Innsbruck');
	await expect(reach).toHaveValue('20');
	await expect.poll(count).toBeGreaterThan(20);
	const wide = await count();
	await reach.selectOption('5');
	await expect.poll(count).toBeLessThan(wide);
	expect(await count()).toBeGreaterThan(0);
	// Somewhere else nothing shows, and there is a way back.
	await page.getByLabel('Search trails and places').fill('Zermatt');
	await page.getByRole('button', { name: 'Search', exact: true }).click();
	await page.locator('.places button').first().click();
	await expect(page.getByText('You are looking outside the areas you chose.')).toBeVisible({ timeout: 20_000 });
	await page.getByRole('button', { name: 'Go back to them' }).click();
	await expect.poll(count).toBeGreaterThan(0);
	await page.getByRole('button', { name: 'Remove Innsbruck' }).click();
	await expect(reach).toBeHidden();
});

for (const [name, size] of [['computer', { width: 1280, height: 800 }], ['phone', { width: 390, height: 760 }]] as const)
	test(`the buttons beside the map keep apart on a ${name}`, async ({ page }) => {
		await page.setViewportSize(size);
		await open(page);
		const boxes = [await page.locator('.maplibregl-ctrl-compass').boundingBox()];
		for (const b of await page.locator('.tools > button').all()) boxes.push(await b.boundingBox());
		expect(boxes).toHaveLength(5);
		for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.y - (boxes[i - 1]!.y + boxes[i - 1]!.height)).toBeGreaterThanOrEqual(10);
		await page.getByRole('button', { name: 'Layers' }).click();
		const panel = (await page.locator('.layers').boundingBox())!;
		expect(panel.x).toBeGreaterThanOrEqual(0);
		expect(panel.x + panel.width).toBeLessThanOrEqual(boxes[1]!.x);
		if (name === 'phone') expect(panel.y + panel.height).toBeLessThanOrEqual((await page.locator('main').boundingBox())!.y);
	});

test('holding the mouse still drops a pin with coordinates and a Google Maps link', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page);
	const pin = page.locator('.pin');
	const hold = async (x: number, y: number, ms = 700) => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.waitForTimeout(ms);
		await page.mouse.up();
	};
	await page.mouse.move(800, 420);
	await page.mouse.down();
	await page.mouse.move(850, 440, { steps: 4 }); // a drag
	await page.waitForTimeout(700);
	await page.mouse.up();
	await expect(pin).toHaveCount(0);
	const lookups: string[] = [];
	page.on('request', (q) => q.url().includes('/api/v1/list') && lookups.push(q.url()));
	const heading = page.locator('section h2').first();
	await hold(900, 420);
	await expect(pin).toBeVisible();
	const read = async () => (await pin.locator('strong').innerText()).split(', ').map(Number);
	const [lat, lon] = await read();
	expect(Math.abs(lat - 47.29)).toBeLessThan(0.05);
	expect(Math.abs(lon - 11.38)).toBeLessThan(0.1);
	await expect(pin.getByRole('link', { name: 'Google Maps' })).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)}%2C${lon.toFixed(5)}`);
	await pin.getByRole('button', { name: 'Copy' }).click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await pin.locator('strong').innerText());
	await page.waitForTimeout(1000);
	expect(lookups).toEqual([]); // letting go was not a tap on a trail
	expect(await heading.innerText()).toMatch(/trails in view/);
	await hold(1000, 600);
	await expect(pin).toHaveCount(1);
	await expect.poll(async () => (await read())[0]).toBeLessThan(lat);
	await pin.getByRole('button', { name: /close/i }).click();
	await expect(pin).toHaveCount(0);
	await expect(page.locator('.maplibregl-marker')).toHaveCount(0);
	await page.mouse.click(900, 420, { button: 'right' });
	await expect(page.locator('.viewer')).toBeVisible(); // still the peak viewer
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
	test('holding a finger drops a pin, and its card stays clear of the panel', async ({ page, context }) => {
		await open(page);
		const cdp = await context.newCDPSession(page);
		const send = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
		const pin = page.locator('.pin');
		const finger = { x: 40, y: 340, id: 0 };
		await send('touchStart', [finger]);
		await send('touchStart', [finger, { x: 200, y: 200, id: 1 }]); // two fingers are a zoom
		await page.waitForTimeout(700);
		await send('touchEnd', []);
		await expect(pin).toHaveCount(0);
		for (const spot of [finger, { x: 270, y: 60, id: 0 }]) {
			await send('touchStart', [spot]);
			await expect(pin).toBeVisible();
			await page.waitForTimeout(700);
			await send('touchEnd', []);
			await page.waitForTimeout(600);
			const buttons = (await page.locator('.tools').boundingBox())!;
			const panel = (await page.locator('main').boundingBox())!;
			// The map takes a moment to slide the card clear.
			await expect(async () => {
				const card = (await pin.locator('.maplibregl-popup-content').boundingBox())!;
				expect(card.x).toBeGreaterThanOrEqual(0);
				expect(card.y).toBeGreaterThanOrEqual(0);
				expect(card.x + card.width).toBeLessThanOrEqual(buttons.x);
				expect(card.y + card.height).toBeLessThanOrEqual(panel.y);
			}).toPass({ timeout: 5000 });
			await expect(page.locator('.viewer')).toHaveCount(0);
			await page.screenshot({ path: `test-results/pin-${spot.y}.png` });
		}
		await pin.getByRole('button', { name: 'Peaks from here' }).click();
		await expect(page.locator('.viewer')).toBeVisible();
	});
});

test('a trail page shows the way there, what lies along it, and keeps a log', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await open(page);
	await page.getByRole('button', { name: 'Filters' }).click();
	await page.getByLabel('Passes a hut').check();
	const first = page.locator('section .list button').first();
	const name = await first.locator('strong').innerText();
	await first.click();
	await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Directions to start' })).toHaveAttribute('href', /destination=47\.\d+%2C1[01]\.\d+/);
	await expect(page.getByRole('heading', { name: 'On the way' })).toBeVisible({ timeout: 20_000 });
	const rest = page.getByRole('button', { name: /^Show all \d+/ });
	if (await rest.isVisible()) await rest.click();
	await expect(page.locator('section .list small').filter({ hasText: /^Hut/ }).first()).toBeVisible();
	await expect(page.locator('.days > div')).toHaveCount(5, { timeout: 20_000 });
	await expect(page.getByText('Looking for photos…')).toBeHidden({ timeout: 20_000 });
	await expect(page.getByRole('heading', { name: 'Trails starting nearby' })).toBeVisible();
	await page.getByRole('button', { name: 'Share' }).click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/#region:tyrol:\d+$/);
	await page.screenshot({ path: 'test-results/trail-page.png' });
	// A report and a hike, both still there after a reload
	await page.getByRole('button', { name: 'Add a report' }).click();
	await page.getByLabel('Condition').selectOption('Muddy');
	await page.getByLabel('What you saw').fill('Boots needed');
	await page.getByRole('button', { name: 'Save report' }).click();
	await page.getByRole('button', { name: 'Mark as hiked' }).click();
	await page.getByRole('button', { name: 'Add hike' }).click();
	await expect(page.getByRole('button', { name: '✓ Hiked' })).toBeVisible();
	await page.reload();
	await expect(page.getByText('Boots needed')).toBeVisible({ timeout: 30_000 });
	await tab(page, 'Saved');
	await expect(page.getByText(/1 of [\d,]+ trails hiked/)).toBeVisible();
	await page.screenshot({ path: 'test-results/saved.png' });
	// Trail colours
	await page.getByRole('button', { name: 'Layers' }).click();
	await page.getByLabel('Trail colours').selectOption('difficulty');
	await expect(page.locator('.key')).toContainText('Very hard');
	await page.waitForTimeout(2500);
	await page.screenshot({ path: 'test-results/colours.png' });
	await page.getByLabel('Trail colours').selectOption('mine');
	await page.waitForTimeout(1000);
	expect(errors).toEqual([]);
});

test('following a trail shows what is left and how to call for help', async ({ page, context }) => {
	await context.grantPermissions(['geolocation']);
	await open(page);
	await page.locator('section .list button').first().click();
	const link = await page.getByRole('link', { name: 'Directions to start' }).getAttribute('href');
	const [lat, lon] = decodeURIComponent(link!.split('destination=')[1]).split(',').map(Number);
	await context.setGeolocation({ latitude: lat, longitude: lon, accuracy: 5 });
	await expect(page.locator('figure svg polyline')).toBeVisible({ timeout: 15_000 });
	await page.getByRole('button', { name: 'Follow', exact: true }).click();
	const value = (what: string) => page.locator('dl > div').filter({ hasText: what }).locator('dd');
	await expect(value('Time left')).toHaveText(/min|h/, { timeout: 20_000 });
	await expect(value('From the route')).toHaveText(/^\d m$/);
	await expect(page.locator('figure svg rect')).toHaveCount(1);
	await page.getByRole('button', { name: 'Keep me in the middle' }).click();
	await expect(value('Left to go')).toHaveText(/[1-9]/);
	const before = await value('Left to go').innerText();
	await page.getByRole('button', { name: 'Walk it the other way' }).click();
	await expect(value('Climb left')).not.toHaveText('…');
	await expect(value('Left to go')).toHaveText(before); // the first trail here is a loop
	await page.getByText('Emergency', { exact: true }).click();
	await expect(page.getByRole('link', { name: 'Call 112' })).toHaveAttribute('href', 'tel:112');
	await page.screenshot({ path: 'test-results/follow.png' });
});

test('outside the built regions the list says so and leads back', async ({ page }) => {
	await open(page, [9.9, 46.5], 11); // Switzerland, close to the edge of Tyrol
	await expect(page.getByText('No trail list here yet')).toBeVisible();
	await page.getByRole('button', { name: /^Go to Tyrol/ }).click();
	await expect(page.getByText(/[1-9][\d,]* trails in view/)).toBeVisible({ timeout: 20_000 });
});
