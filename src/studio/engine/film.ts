/**
 * How light becomes a picture: the film-like curve that Blender calls AgX, with its
 * "medium high contrast" look. A room then looks the same here and in the Blender kit.
 *
 * Blender keeps its version in a table. The curve below was fitted to what Blender 5.3
 * makes of known colors: grays come out within 0.001 of it and the colors of a room
 * within 0.025. Only pure red, green and blue light differ more.
 *
 * AgX is by Troy Sobotka, the version in Blender by Eary Chow.
 */

/** Rows of a 3 × 3 matrix. */
type Rows = readonly [Row, Row, Row];
type Row = readonly [number, number, number];

const MIDDLE_GRAY = 0.18;
/** Darkest and brightest light the film tells apart, in stops from middle gray. */
const DARKEST = -10;
const BRIGHTEST = 6.5;
/** Contrast of the look, around middle gray. */
const CONTRAST = 1.2;
/** The curve passes through this point with this slope, and bends into black and white with this sharpness. */
const PIVOT = [0.60631, 0.49011] as const;
const SLOPE = 2.3889;
const BEND = 1.507;

const SRGB_TO_REC2020: Rows = [
  [0.627403895934699, 0.329283038377884, 0.043313065687417],
  [0.069097289358232, 0.919540395075459, 0.011362315566309],
  [0.01639143887515, 0.088013307877226, 0.895595253247624],
];
const REC2020_TO_SRGB: Rows = [
  [1.66049100210843, -0.58764113878854, -0.0728498633198855],
  [-0.12455047452159, 1.13289989712596, -0.00834942260436947],
  [-0.0181507633549053, -0.10057889800800742, 1.11872966136291],
];
/** Mixes the colors a little before the curve, so bright colored light turns white instead of garish. */
const INSET: Rows = [
  [0.856627153315983, 0.0951212405381588, 0.0482516061458583],
  [0.137318972929847, 0.761241990602591, 0.101439036467562],
  [0.11189821299995, 0.0767994186031903, 0.811302368396859],
];
/** Takes most of that mixing back afterwards. */
const OUTSET: Rows = [
  [1.1271005818144368, -0.11060664309660323, -0.016493938717834573],
  [-0.1413297634984383, 1.157823702216272, -0.016493938717834257],
  [-0.14132976349843826, -0.11060664309660294, 1.2519364065950405],
];

/** How far the straight middle part would run before the curve levels out at 0 or at 1. */
const reach = (across: number, up: number) => {
  const straight = SLOPE * across;
  return ((straight / up) ** BEND - 1) ** (-1 / BEND) * straight;
};
const TOE = reach(PIVOT[0], PIVOT[1]);
const SHOULDER = reach(1 - PIVOT[0], 1 - PIVOT[1]);

const apply = (rows: Rows, [x, y, z]: Row): Row => rows.map((row) => row[0] * x + row[1] * y + row[2] * z) as unknown as Row;

const curve = (light: number) => {
  const stops = Math.log2(Math.max(light, 1e-10) / MIDDLE_GRAY) * CONTRAST;
  const x = Math.min(1, Math.max(0, (stops - DARKEST) / (BRIGHTEST - DARKEST)));
  const rise = SLOPE * (x - PIVOT[0]);
  return PIVOT[1] + rise / (1 + (Math.abs(rise) / (rise < 0 ? TOE : SHOULDER)) ** BEND) ** (1 / BEND);
};

const encode = (value: number) => {
  const v = Math.min(1, Math.max(0, value));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
};

/** Linear light (sRGB primaries, middle gray at 0.18) to the red, green and blue of a screen, 0–1. */
export function develop(light: Row): Row {
  const film = apply(INSET, apply(SRGB_TO_REC2020, light)).map(curve) as unknown as Row;
  const shown = apply(OUTSET, film).map((value) => Math.max(0, value) ** 2.4) as unknown as Row;
  return apply(REC2020_TO_SRGB, shown).map(encode) as unknown as Row;
}

const float = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));
/** Shaders list a matrix by columns. */
const matrix = (rows: Rows) => `mat3(${[0, 1, 2].flatMap((column) => rows.map((row) => float(row[column]))).join(", ")})`;

/** The same as `develop`, for shaders: `vec3 developFilm(vec3 light)`. */
export const FILM_GLSL = `
vec3 filmCurve(vec3 light) {
  vec3 stops = log2(max(light, vec3(1e-10)) / ${float(MIDDLE_GRAY)}) * ${float(CONTRAST)};
  vec3 x = clamp((stops - ${float(DARKEST)}) / ${float(BRIGHTEST - DARKEST)}, 0.0, 1.0);
  vec3 rise = ${float(SLOPE)} * (x - ${float(PIVOT[0])});
  vec3 reach = mix(vec3(${float(SHOULDER)}), vec3(${float(TOE)}), step(rise, vec3(0.0)));
  return ${float(PIVOT[1])} + rise / pow(1.0 + pow(abs(rise) / reach, vec3(${float(BEND)})), vec3(${float(1 / BEND)}));
}
vec3 developFilm(vec3 light) {
  vec3 film = filmCurve(${matrix(INSET)} * (${matrix(SRGB_TO_REC2020)} * light));
  vec3 shown = pow(max(${matrix(OUTSET)} * film, vec3(0.0)), vec3(2.4));
  shown = clamp(${matrix(REC2020_TO_SRGB)} * shown, 0.0, 1.0);
  return mix(1.055 * pow(shown, vec3(1.0 / 2.4)) - 0.055, shown * 12.92, step(shown, vec3(0.0031308)));
}`;
