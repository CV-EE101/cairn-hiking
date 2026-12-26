import { afterEach, expect, test, vi } from 'vitest';
import { fresh } from '../../src/service-worker/fresh.ts';

const page = (version: string) => new Response(`<script>{ version: "${version}" }</script>`, { headers: { 'Content-Type': 'text/html' } });
const script = () => new Response('export {}', { headers: { 'Content-Type': 'text/javascript' } });
const answer = (...all: (() => Response)[]) => {
	const asked = vi.fn(async () => (all.length > 1 ? all.shift()! : all[0])());
	vi.stubGlobal('fetch', asked);
	return asked;
};
afterEach(() => vi.unstubAllGlobals());

test('the front page of the version before is not kept', async () => {
	const asked = answer(() => page('1'), () => page('1'), () => page('2'));
	expect(await (await fresh('/', '2', 1)).text()).toContain('"2"');
	expect(asked).toHaveBeenCalledTimes(3);
});

test('a front page sent in place of a script is not kept', async () => {
	const asked = answer(() => page('1'), () => new Response('', { status: 503 }), script);
	expect(await (await fresh('/_app/immutable/entry/app.js', '2', 1)).text()).toBe('export {}');
	expect(asked).toHaveBeenCalledTimes(3);
});

test('without the right file the update is given up, and the version before stays', async () => {
	answer(() => page('1'));
	await expect(fresh('/_app/immutable/entry/app.js', '2', 1)).rejects.toThrow('version 2');
});
