const LEVELS = ['Easy', 'Moderate', 'Moderately strenuous', 'Strenuous', 'Very strenuous'];

/** The US National Park Service's effort formula: the square root of 2 × climb in feet × miles, in steps of 50.
 *  It knows nothing about steep drops, scrambling or snow, so it never stands in for a mapped grade. */
const step = (length: number, up: number) => Math.min(4, Math.floor(Math.sqrt(2 * (up / 0.3048) * (length / 1609.344)) / 50));
export const effort = (length: number, up: number): string => LEVELS[step(length, up)];

/** Four levels to filter and colour trails by. */
export const DIFFICULTY = [
	{ name: 'Easy', graded: 'T1', color: '#2b8a3e' },
	{ name: 'Moderate', graded: 'T2', color: '#1971c2' },
	{ name: 'Hard', graded: 'T3', color: '#c92a2a' },
	{ name: 'Very hard', graded: 'T4 and up', color: '#212529' }
];
/** Which of the four a trail falls in, 0 to 3: by its mapped grade, or by effort where nobody graded it. */
export const difficulty = (t: { g: number; l: number; up: number }) => Math.min(3, t.g ? t.g - 1 : step(t.l, t.up));
