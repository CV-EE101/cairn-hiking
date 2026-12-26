import { defineConfig } from '@playwright/test';

// SITE_URL=https://... runs the same tests against the live site.
const site = process.env.SITE_URL;

export default defineConfig({
	testDir: 'tests/browser',
	timeout: 90_000,
	workers: 3,
	fullyParallel: true,
	reporter: 'list',
	use: { baseURL: site ?? 'http://localhost:4173', viewport: { width: 1280, height: 800 }, channel: process.env.BROWSER_CHANNEL, trace: 'off', screenshot: 'only-on-failure', actionTimeout: 15_000 },
	webServer: site ? undefined : { command: 'npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true }
});
