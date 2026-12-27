/** Forecast and photos for a trail. Both need signal, and neither is needed for the trail itself. */
import { services } from './config.ts';
import { dist, nearest, resample, type Pt } from './geo.ts';

export type Day = { date: string; code: number; hi: number; lo: number; rain: number; chance: number | null; gust: number; snow: number; rise: string; set: string };

/** What the weather codes of the World Meteorological Organization mean. */
export function sky(code: number): string {
	if (code === 0) return 'Clear';
	if (code <= 2) return 'Some cloud';
	if (code === 3) return 'Cloudy';
	if (code <= 48) return 'Fog';
	if (code <= 57) return 'Drizzle';
	if (code <= 67) return 'Rain';
	if (code <= 77) return 'Snow';
	if (code <= 82) return 'Showers';
	if (code <= 86) return 'Snow showers';
	return 'Thunderstorm';
}

/** The next days at the trail's highest point, where the weather is worst. */
export async function forecast(at: Pt, height: number, signal: AbortSignal): Promise<Day[]> {
	const q = new URLSearchParams({
		latitude: at[1].toFixed(3),
		longitude: at[0].toFixed(3),
		elevation: String(Math.round(height)),
		daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,snowfall_sum,sunrise,sunset',
		timezone: 'auto',
		forecast_days: '5'
	});
	const r = await fetch(`${services.weather}?${q}`, { signal });
	if (!r.ok) throw new Error(`Forecast: ${r.status}`);
	const d = (await r.json()).daily;
	return (d.time as string[]).map((date, i) => ({
		date,
		code: d.weather_code[i],
		hi: d.temperature_2m_max[i],
		lo: d.temperature_2m_min[i],
		rain: d.precipitation_sum[i],
		chance: d.precipitation_probability_max[i],
		gust: d.wind_gusts_10m_max[i],
		snow: d.snowfall_sum[i],
		rise: d.sunrise[i].slice(11),
		set: d.sunset[i].slice(11)
	}));
}

export type Photo = { id: number; title: string; thumb: string; page: string; by: string; license: string; licenseUrl?: string; at: Pt; along: number };
/** Credits arrive as HTML. Only the words are kept. */
const words = (html = '') => (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Keeps photos taken on the trail, spread along it rather than bunched at one spot. */
export function spread<T extends { along: number }>(photos: T[], total: number, most: number): T[] {
	const sorted = [...photos].sort((a, b) => a.along - b.along);
	if (sorted.length <= most) return sorted;
	const left = new Set(sorted);
	const out: T[] = [];
	for (let i = 0; i < most; i++) {
		const want = (total * (i + 0.5)) / most;
		let best: T | undefined;
		for (const p of left) if (!best || Math.abs(p.along - want) < Math.abs(best.along - want)) best = p;
		left.delete(best!);
		out.push(best!);
	}
	return out.sort((a, b) => a.along - b.along);
}

/** Openly licensed photos taken within 150 m of the trail, from Wikimedia Commons. */
export async function photosAlong(parts: Pt[][], signal: AbortSignal, most = 8): Promise<Photo[]> {
	const line = parts.flat();
	const { pts, total } = resample(line, 100);
	const stops = Math.min(4, Math.max(1, Math.ceil(total / 2500)));
	const radius = Math.round(Math.min(5000, Math.max(400, total / stops / 2)));
	const found = new Map<number, Photo>();
	await Promise.all(
		Array.from({ length: stops }, async (_, i) => {
			const c = pts[Math.floor(((i + 0.5) / stops) * (pts.length - 1))];
			const q = new URLSearchParams({
				action: 'query', format: 'json', origin: '*', generator: 'search', gsrnamespace: '6', gsrlimit: '50',
				// Whole drives of dashboard camera pictures were copied over from Mapillary. They would crowd out the rest.
				gsrsearch: `nearcoord:${radius}m,${c[1].toFixed(5)},${c[0].toFixed(5)} -intitle:Mapillary filemime:image/jpeg`,
				prop: 'imageinfo|coordinates', colimit: '50', iilimit: '1', iiprop: 'url|mime|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl'
			});
			const r = await fetch(`${services.photos}?${q}`, { signal });
			if (!r.ok) throw new Error(`Photos: ${r.status}`);
			for (const p of Object.values((await r.json()).query?.pages ?? {}) as any[]) {
				const info = p.imageinfo?.[0];
				const spot = p.coordinates?.[0];
				if (info?.mime !== 'image/jpeg' || !spot || !info.thumburl) continue;
				const at: Pt = [spot.lon, spot.lat];
				const n = nearest(line, at);
				if (n.off > 150) continue;
				const m = info.extmetadata ?? {};
				const url = m.LicenseUrl?.value as string | undefined;
				found.set(p.pageid, {
					id: p.pageid,
					title: p.title.replace(/^File:|\.\w+$/g, ''),
					thumb: info.thumburl,
					page: info.descriptionurl,
					by: words(m.Artist?.value).slice(0, 60) || 'Unknown photographer',
					license: words(m.LicenseShortName?.value) || 'See the photo page',
					licenseUrl: url && /^https?:/.test(url) ? url : undefined,
					at,
					along: n.along
				});
			}
		})
	);
	return spread([...found.values()], total || dist(line[0], line.at(-1)!), most);
}
