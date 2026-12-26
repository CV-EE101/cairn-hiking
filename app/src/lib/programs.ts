/**
 * Gets the map's drawing programs ready before they are needed.
 *
 * MapLibre builds a program when a layer first needs it and waits for the graphics driver each time. One after
 * another, that took a third of the time the map needs to open, and froze it again when the 3D ground came on.
 * Here the usual ones are started together, and handed over when MapLibre asks for them.
 *
 * This leans on parts of MapLibre that are not meant for others. When they are not as expected nothing is
 * prepared, and the map builds its programs itself, as it always did.
 */
import type { Map as MapLibre } from 'maplibre-gl';
import usual from './programs.json';

type Variant = {
	name: string;
	programConfiguration: { cacheKey: string } | null;
	projectionShaderVariant: { name: string };
	showOverdrawInspector: boolean;
	useTerrain: boolean;
	defines?: string[];
};
type Cache = { getProgram(v: Variant): unknown };
type Painter = { context: { gl: WebGL2RenderingContext }; programCache: Cache; render?: () => void };
type Ready = { variant: Variant; program: WebGLProgram };

/** Programs that are only used over 3D ground. The fog also shows without it, when the map leans far back. */
const RAISED = ['terrainDepth', 'terrain', 'fog'];

/** What each map has been given so far. A map gets a new painter when the graphics card drops its old one. */
const given = new WeakMap<Painter, { ready: Ready[]; sets: Map<boolean, Promise<void>> }>();

const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Starts the usual programs for flat or for 3D ground, which each have their own. Resolves when the map can
 * draw with them at once. A map that is in use (`drawing`) comes first, and gets them in between.
 */
export function prepare(map: MapLibre, raised: boolean, drawing = true): Promise<void> {
	const painter = map.painter as unknown as Painter;
	let mine = given.get(painter);
	if (!mine) given.set(painter, (mine = { ready: [], sets: new Map() }));
	let set = mine.sets.get(raised);
	if (!set) {
		set = start(map, raised, drawing, mine.ready, !mine.sets.size).catch((e) => console.warn('Drawing programs were not prepared:', e));
		mine.sets.set(raised, set);
	}
	return set;
}

/** For the opening: draws nothing until the programs are ready, because the first drawing would wait for all of them. */
export function holdUntilReady(map: MapLibre, raised: boolean) {
	const painter = map.painter as unknown as Painter;
	painter.render = () => {};
	void prepare(map, raised, false).then(() => {
		delete painter.render;
		map.triggerRepaint();
	});
}

async function start(map: MapLibre, raised: boolean, drawing: boolean, ready: Ready[], first: boolean) {
	const { programCache: cache, context: { gl } } = map.painter as unknown as Painter;
	const { shaderVariantName: name, shaderDefine: define, shaderPreludeCode: prelude } = map.style.projection!;
	if (first) handOver(cache, gl, ready);
	const together = gl.getExtension('KHR_parallel_shader_compile');
	const begun: WebGLProgram[] = [];
	for (const u of usual) {
		if (!raised && RAISED.includes(u.name) && !(u.name === 'fog' && map.getPitch() >= 60)) continue;
		while (drawing && map.isMoving()) await pause(100);
		const has = u.has?.split(' ').map((h) => `#define HAS_UNIFORM_${h}`) ?? [];
		const variant = {
			name: u.name,
			programConfiguration: u.key ? { cacheKey: u.key, defines: () => [...has], getBinderAttributes: () => [], getBinderUniforms: () => [], getUniforms: () => [] } : null,
			projectionShaderVariant: { name, define, prelude },
			showOverdrawInspector: false,
			useTerrain: raised,
			defines: u.defines ?? []
		};
		const [fragment, vertex] = text(cache, gl, variant);
		const program = gl.createProgram();
		for (const [kind, source] of [[gl.FRAGMENT_SHADER, fragment], [gl.VERTEX_SHADER, whole(vertex)]] as const) {
			const shader = gl.createShader(kind)!;
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
			gl.deleteShader(shader);
		}
		gl.linkProgram(program);
		begun.push(program);
		ready.push({ variant, program });
		// A browser that builds them one after another would hold up a map in use for all of them. This lets it draw in between.
		if (drawing && !together) await built(gl, null, [program]);
	}
	await built(gl, together, begun);
}

/**
 * Corners reach the graphics card as whole numbers, but MapLibre's programs declare most of them as fractions.
 * On Windows the browser then builds a program again at its first drawing, once it sees the numbers. Declared as
 * what they are, once is enough. MapLibre asks the built program how to hand the numbers over, so it follows.
 */
const whole = (vertex: string) =>
	vertex.replace(/\bin (vec[234]) (a_(?:pos|pos3d|texture_pos|pos_offset|pixeloffset|offset_normal));/g, 'in i$1 $2;\n#define $2 $1($2)\n');

/** Asks MapLibre for the text of a program, by letting it build one on paper up to the point where it would wait. */
function text(cache: Cache, gl: WebGL2RenderingContext, v: Variant): string[] {
	const got: string[] = [];
	const paper = new Proxy(gl, {
		get(_, k) {
			if (k === 'shaderSource') return (_shader: unknown, source: string) => got.push(source);
			if (k === 'getProgramParameter') return () => { throw got; };
			const real = gl[k as keyof WebGL2RenderingContext];
			return typeof real === 'function' ? () => (k === 'isContextLost' ? false : {}) : real;
		}
	});
	try {
		new (cache.constructor as new (context: unknown) => Cache)({ gl: paper }).getProgram(v);
	} catch (e) {
		if (e === got && got.length === 2) return got;
		throw e;
	}
	throw new Error('MapLibre builds its programs in another way now');
}

/** Gives MapLibre a prepared program in place of the one it is about to build. */
function handOver(cache: Cache, gl: WebGL2RenderingContext, ready: Ready[]) {
	const build = cache.getProgram;
	const steps = ['createProgram', 'compileShader', 'attachShader', 'linkProgram'] as const;
	cache.getProgram = function (v) {
		const i = ready.findIndex(
			({ variant: r }) =>
				r.name === v.name &&
				r.useTerrain === v.useTerrain &&
				r.programConfiguration?.cacheKey === v.programConfiguration?.cacheKey &&
				r.projectionShaderVariant.name === v.projectionShaderVariant.name &&
				r.defines!.join() === (v.defines ?? []).join()
		);
		if (i < 0) return build.call(this, v);
		const [{ program }] = ready.splice(i, 1);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return build.call(this, v);
		for (const s of steps) gl[s] = (() => (s === 'createProgram' ? program : undefined)) as never;
		try {
			return build.call(this, v);
		} finally {
			for (const s of steps) delete (gl as Partial<WebGL2RenderingContext>)[s];
		}
	};
}

/** Waits until programs are built, but never longer than three seconds. */
async function built(gl: WebGL2RenderingContext, together: { COMPLETION_STATUS_KHR: number } | null, programs: WebGLProgram[]) {
	// Firefox can't say how far a program is. It works through everything in turn, so an empty count asked for now has its
	// answer once the programs before it are built. (A fence would do the same, but there it takes 1.2 seconds at the least.)
	const count = together ? null : gl.createQuery();
	if (count) {
		gl.beginQuery(gl.ANY_SAMPLES_PASSED, count);
		gl.endQuery(gl.ANY_SAMPLES_PASSED);
	}
	gl.flush();
	const late = performance.now() + 3000;
	const done = () =>
		together ? programs.every((p) => gl.getProgramParameter(p, together.COMPLETION_STATUS_KHR)) : !count || gl.getQueryParameter(count, gl.QUERY_RESULT_AVAILABLE);
	do await pause(8);
	while (!done() && performance.now() < late);
	gl.deleteQuery(count);
	// The browser remembers these answers. Asked for later, each one would wait for all the drawing sent before it.
	for (const p of programs) if (gl.getProgramParameter(p, gl.LINK_STATUS)) void [gl.getUniformLocation(p, 'u'), gl.getUniformBlockIndex(p, 'u')];
}
