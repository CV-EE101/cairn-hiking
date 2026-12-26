import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Serves the locally built trail files at /data, the way the Worker does in production. */
function trailData(): Plugin {
	const root = fileURLToPath(new URL('../data/out/', import.meta.url));
	const handler: Connect.NextHandleFunction = (req, res, next) => {
		const path = decodeURIComponent((req.url ?? '').split('?')[0]);
		if (!path.startsWith('/data/')) return next();
		const file = normalize(join(root, path.slice(6)));
		if (!file.startsWith(normalize(root)) || !existsSync(file) || !statSync(file).isFile()) {
			res.statusCode = 404;
			return res.end();
		}
		const size = statSync(file).size;
		const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
		res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
		res.setHeader('Accept-Ranges', 'bytes');
		const start = range ? +range[1] : 0;
		const end = range?.[2] ? Math.min(+range[2], size - 1) : size - 1;
		if (range) {
			res.statusCode = 206;
			res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
		}
		res.setHeader('Content-Length', end - start + 1);
		createReadStream(file, { start, end }).pipe(res);
	};
	return {
		name: 'trail-data',
		configureServer: (s) => void s.middlewares.use(handler),
		configurePreviewServer: (s) => void s.middlewares.use(handler)
	};
}

export default defineConfig({
	plugins: [trailData(), sveltekit({ adapter: adapter({ fallback: 'index.html' }) })],
	worker: { format: 'es' },
	test: { testTimeout: 30_000, include: ['tests/unit/**/*.test.ts'], setupFiles: ['fake-indexeddb/auto'] }
});
