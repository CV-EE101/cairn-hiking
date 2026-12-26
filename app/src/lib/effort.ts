const LEVELS = ['Easy', 'Moderate', 'Moderately strenuous', 'Strenuous', 'Very strenuous'];

/** The US National Park Service's effort formula: the square root of 2 × climb in feet × miles, in steps of 50.
 *  It knows nothing about steep drops, scrambling or snow, so it never stands in for a mapped grade. */
export function effort(length: number, up: number): string {
	const rating = Math.sqrt(2 * (up / 0.3048) * (length / 1609.344));
	return LEVELS[Math.min(4, Math.floor(rating / 50))];
}
