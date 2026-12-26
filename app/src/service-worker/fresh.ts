/**
 * Fetches a file of this version of the app, asking again when another version answers.
 *
 * In the first seconds after publishing, the site can still answer with the version before. For a file it doesn't
 * know it sends its front page, as if all were well. Kept like that, the app would open as an empty page.
 */
export async function fresh(file: string, version: string, wait = 1000): Promise<Response> {
	for (let tries = 1; ; tries++) {
		const r = await fetch(file, { cache: 'no-cache' }).catch(() => null);
		const page = r?.headers.get('Content-Type')?.includes('text/html');
		if (r?.ok && (file === '/' ? (await r.clone().text()).includes(`"${version}"`) : !page)) return r;
		if (tries === 6) throw new Error(`The site has no ${file} of version ${version}`);
		await new Promise((ok) => setTimeout(ok, wait * 2 ** (tries - 1)));
	}
}
