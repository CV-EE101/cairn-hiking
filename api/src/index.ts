/** Serves the trail files from R2. The website itself is served as static files and never reaches this code. */
interface Env {
	ASSETS: Fetcher;
	TRAILS: R2Bucket;
}

const CORS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Match',
	'Access-Control-Expose-Headers': 'Content-Range, Content-Length, ETag'
};

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		if (!url.pathname.startsWith('/data/')) return env.ASSETS.fetch(request);
		if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
		if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: CORS });

		const key = decodeURIComponent(url.pathname.slice('/data/'.length));
		const ranged = request.headers.has('Range');
		let object: R2Object | R2ObjectBody | null;
		try {
			object =
				request.method === 'HEAD'
					? await env.TRAILS.head(key)
					: await env.TRAILS.get(key, { onlyIf: request.headers, range: ranged ? request.headers : undefined });
		} catch {
			return new Response('Range not satisfiable', { status: 416, headers: CORS });
		}
		if (!object) return new Response('Not found', { status: 404, headers: CORS });

		const headers = new Headers(CORS);
		headers.set('ETag', object.httpEtag);
		headers.set('Accept-Ranges', 'bytes');
		headers.set('Content-Type', key.endsWith('.json') ? 'application/json' : 'application/octet-stream');
		// Trail files are rebuilt weekly under the same names, so browsers check back every hour.
		headers.set('Cache-Control', key.endsWith('regions.json') ? 'no-cache' : 'public, max-age=3600, stale-while-revalidate=86400');
		if (request.method === 'HEAD') {
			headers.set('Content-Length', String(object.size));
			return new Response(null, { headers });
		}
		if (!('body' in object)) return new Response(null, { status: 304, headers });
		if (ranged && object.range) {
			const r = object.range as { offset?: number; length?: number; suffix?: number };
			const start = r.suffix !== undefined ? object.size - r.suffix : (r.offset ?? 0);
			const length = r.suffix ?? r.length ?? object.size - start;
			headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${object.size}`);
			headers.set('Content-Length', String(length));
			return new Response(object.body as ReadableStream, { status: 206, headers });
		}
		headers.set('Content-Length', String(object.size));
		return new Response(object.body as ReadableStream, { headers });
	}
} satisfies ExportedHandler<Env>;
