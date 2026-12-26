// Writes data/out/regions.json, the list the app reads first, and with --upload sends everything to R2.
//   node publish.mjs            list the regions built on this machine
//   node publish.mjs --upload   also upload changed files (needs the R2_* variables below)
import { createHash, createHmac } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { code, regions } from './code.mjs';

const out = fileURLToPath(new URL('out/', import.meta.url));
const wanted = regions.map((r) => r.id);
const built = wanted.filter((id) => existsSync(join(out, id, 'trails.pmtiles')));
let metas = built.map((id) => ({ ...JSON.parse(readFileSync(join(out, id, 'meta.json'), 'utf8')), code: code(regions.find((r) => r.id === id)) }));

const MAX_BYTES = 5e9; // the share of the free 10 GB kept for trail files
const { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: id, R2_SECRET_ACCESS_KEY: secret, R2_BUCKET: bucket = 'cairn-trails' } = process.env;

function call(method, key, body = Buffer.alloc(0), query = '') {
	const host = `${account}.r2.cloudflarestorage.com`;
	const path = `/${bucket}${key ? '/' + key.split('/').map(encodeURIComponent).join('/') : ''}`;
	const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
	const hash = createHash('sha256').update(body).digest('hex');
	const head = `host:${host}\nx-amz-content-sha256:${hash}\nx-amz-date:${date}\n`;
	const names = 'host;x-amz-content-sha256;x-amz-date';
	const scope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
	const text = `AWS4-HMAC-SHA256\n${date}\n${scope}\n${createHash('sha256').update(`${method}\n${path}\n${query}\n${head}\n${names}\n${hash}`).digest('hex')}`;
	const sign = (k, v) => createHmac('sha256', k).update(v).digest();
	const key4 = ['auto', 's3', 'aws4_request'].reduce(sign, sign(`AWS4${secret}`, date.slice(0, 8)));
	return fetch(`https://${host}${path}${query && '?' + query}`, {
		method,
		body: method === 'PUT' ? body : undefined,
		headers: {
			'x-amz-content-sha256': hash,
			'x-amz-date': date,
			Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${createHmac('sha256', key4).update(text).digest('hex')}`
		}
	});
}

async function send(method, key, body, query) {
	for (let attempt = 0; ; attempt++) {
		const r = await call(method, key, body, query).catch((e) => ({ ok: false, status: e.message, text: async () => '' }));
		if (r.ok) return r;
		if (r.status === 404 && method === 'GET') return null;
		if (attempt === 3) throw new Error(`${method} ${key}: ${r.status} ${(await r.text()).slice(0, 300)}`);
		await new Promise((f) => setTimeout(f, 1000 * 2 ** attempt));
	}
}

if (process.argv.includes('--upload')) {
	if (!account || !id || !secret) throw new Error('Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.');
	// What is already there, so unchanged files are skipped and the free limit is respected.
	const there = new Map();
	for (let token = ''; ; ) {
		const xml = await (await send('GET', '', undefined, `${token && `continuation-token=${encodeURIComponent(token)}&`}list-type=2`)).text();
		for (const m of xml.matchAll(/<Contents>.*?<\/Contents>/gs)) {
			const f = (t) => new RegExp(`<${t}>(.*?)</${t}>`, 's').exec(m[0])?.[1] ?? '';
			there.set(f('Key'), { etag: f('ETag').replace(/&quot;|"/g, ''), size: +f('Size') });
		}
		token = /<NextContinuationToken>(.*?)</.exec(xml)?.[1] ?? '';
		if (!token) break;
	}
	// Regions built in other runs stay listed.
	const live = await send('GET', 'regions.json');
	if (live) metas = [...metas, ...(await live.json()).filter((r) => !built.includes(r.id) && wanted.includes(r.id))];

	const files = built.flatMap((r) =>
		readdirSync(join(out, r), { recursive: true, withFileTypes: true })
			.filter((f) => f.isFile() && !f.name.endsWith('.ndjson'))
			.map((f) => relative(out, join(f.parentPath, f.name)).replaceAll('\\', '/'))
	);
	const total = new Map([...there].map(([k, v]) => [k, v.size]));
	const jobs = [];
	for (const key of files) {
		const body = readFileSync(join(out, key));
		total.set(key, body.length);
		if (there.get(key)?.etag !== createHash('md5').update(body).digest('hex')) jobs.push(key);
	}
	const bytes = [...total.values()].reduce((a, b) => a + b, 0);
	if (bytes > MAX_BYTES) throw new Error(`Trail files would take ${(bytes / 1e9).toFixed(2)} GB, over the 5 GB limit. Nothing was uploaded.`);
	console.log(`${jobs.length} of ${files.length} files changed, ${(bytes / 1e6).toFixed(0)} MB in storage`);
	const queue = [...jobs];
	await Promise.all(
		Array.from({ length: 8 }, async () => {
			for (let k = queue.shift(); k; k = queue.shift()) await send('PUT', k, readFileSync(join(out, k)));
		})
	);
	await send('PUT', 'regions.json', Buffer.from(JSON.stringify(metas)));
}
writeFileSync(join(out, 'regions.json'), JSON.stringify(metas));
console.log(`regions: ${metas.map((r) => `${r.id} (${r.routes} trails)`).join(', ') || 'none'}`);
