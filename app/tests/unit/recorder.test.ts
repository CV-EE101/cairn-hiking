import { expect, it, vi } from 'vitest';
vi.mock('#lib/state.svelte.ts', () => ({ app: {} }));
vi.mock('#lib/db.ts', () => ({}));
import { OffRoute } from '#lib/recorder.svelte.ts';

it('warns once after 30 seconds off the route, and again only after coming back', () => {
	const g = new OffRoute();
	expect(g.check(80, 5, 0)).toBe(false);
	expect(g.check(80, 5, 29_000)).toBe(false);
	expect(g.check(80, 5, 30_000)).toBe(true);
	expect(g.check(90, 5, 60_000)).toBe(false);
	expect(g.check(10, 5, 61_000)).toBe(false);
	expect(g.check(80, 5, 62_000)).toBe(false);
	expect(g.check(80, 5, 93_000)).toBe(true);
});
it('does not blame the hiker for a vague GPS fix', () => {
	const g = new OffRoute();
	expect(g.check(80, 80, 0)).toBe(false);
	expect(g.check(80, 80, 60_000)).toBe(false);
});
