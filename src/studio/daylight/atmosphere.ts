/**
 * Colors of a cloudless sky, from noon to the end of twilight.
 *
 * Sunlight scattered by air and haze and thinned by ozone, followed along each
 * line of sight. Light scattered more than once is added the way Hillaire (2020)
 * does it. The air's properties are those of Bird's spectral daylight model
 * (SPECTRL2), at three wavelengths that together give the colors of natural light
 * to within 2 %. Only colors and how bright one part of the sky is against another
 * are taken from here; how much light there is in total comes from `sky.ts`.
 */
import type { Rgb } from "../photometry/color";

/** Kilometres. */
const GROUND = 6360;
const DEPTH = 100;
/** Scattering for each kilometre of air at sea level, at 610, 550 and 450 nm. */
const AIR: Rgb = [0.00806, 0.01229, 0.02795];
const AIR_HEIGHT = 8;
/** What haze takes out of light on a clear day (an optical depth of 0.12 at 500 nm), and the share of it that is scattered. */
const HAZE: Rgb = [0.0797, 0.0897, 0.1128];
const HAZE_SHARE = 0.945;
const HAZE_HEIGHT = 1.2;
/** How strongly haze sends light on ahead, which makes the glow around the sun. */
const FORWARD = 0.7;
/** Takes red and green out of light that passes it at a slant: the blue of the blue hour. */
const OZONE: Rgb = [0.00248, 0.001757, 0.000062];
const OZONE_MIDDLE = 25;
const OZONE_REACH = 15;
const LAND = 0.2;
/** From the three wavelengths to the red, green and blue of a screen. */
const TO_SCREEN = [
  [1.811, -0.7929, 0.0679],
  [-0.1427, 1.1234, 0],
  [-0.0372, -0.021, 0.9955],
];

const HEIGHTS = 32;
const ANGLES = 96;
const STEPS = 32;

/** Share of sunlight that gets through from space, by height and angle to the zenith. */
let clear: Float32Array | null = null;
/** Light from all other directions at a height, by the sun's angle there. */
let around: Float32Array | null = null;
const AROUND_HEIGHTS = 12;
const AROUND_ANGLES = 48;

const horizonOf = (height: number) => -Math.sqrt(Math.max(0, 1 - (GROUND / (GROUND + height)) ** 2));

/** Adds the losses over a stretch of air at a height to `loss`. */
function addLoss(height: number, length: number, loss: Float64Array) {
  const air = Math.exp(-height / AIR_HEIGHT) * length;
  const haze = Math.exp(-height / HAZE_HEIGHT) * length;
  const ozone = Math.max(0, 1 - Math.abs(height - OZONE_MIDDLE) / OZONE_REACH) * length;
  for (let k = 0; k < 3; k += 1) loss[k] += AIR[k] * air + HAZE[k] * haze + OZONE[k] * ozone;
}

/** Distance to the top of the air along a direction, or to the ground when that comes first (negative then). */
function reach(height: number, up: number) {
  const r = GROUND + height;
  const across = r * r * (up * up - 1);
  const ground = across + GROUND * GROUND;
  if (up < 0 && ground >= 0) return -(-r * up - Math.sqrt(ground));
  return -r * up + Math.sqrt(across + (GROUND + DEPTH) ** 2);
}

const heightAt = (height: number, up: number, distance: number) => {
  const r = GROUND + height;
  return Math.max(0, Math.sqrt(r * r + distance * distance + 2 * r * up * distance) - GROUND);
};

function buildClear() {
  const table = new Float32Array(HEIGHTS * ANGLES * 3);
  const loss = new Float64Array(3);
  for (let i = 0; i < HEIGHTS; i += 1) {
    const height = DEPTH * (i / (HEIGHTS - 1)) ** 2;
    const horizon = horizonOf(height);
    for (let j = 0; j < ANGLES; j += 1) {
      // More angles near the horizon, where the most air is.
      const up = horizon + (1 - horizon) * (j / (ANGLES - 1)) ** 2 + 1e-5;
      const length = Math.abs(reach(height, up));
      loss.fill(0);
      for (let s = 0; s < 64; s += 1) addLoss(heightAt(height, up, (length * (s + 0.5)) / 64), length / 64, loss);
      for (let k = 0; k < 3; k += 1) table[(i * ANGLES + j) * 3 + k] = Math.exp(-loss[k]);
    }
  }
  return table;
}

/** Interpolated value of a table by height and angle into `out`. */
function look(table: Float32Array, rows: number, columns: number, row: number, column: number, out: Float64Array) {
  const r = Math.min(rows - 1.0001, Math.max(0, row));
  const c = Math.min(columns - 1.0001, Math.max(0, column));
  const i = Math.floor(r);
  const j = Math.floor(c);
  const v = r - i;
  const u = c - j;
  const at = (i * columns + j) * 3;
  for (let k = 0; k < 3; k += 1) {
    const low = table[at + k] * (1 - u) + table[at + 3 + k] * u;
    const high = table[at + columns * 3 + k] * (1 - u) + table[at + columns * 3 + 3 + k] * u;
    out[k] = low * (1 - v) + high * v;
  }
}

/** Sunlight that arrives at a height, from space at an angle `up`; none when the earth is in between. */
function sunlight(table: Float32Array, height: number, up: number, out: Float64Array) {
  const horizon = horizonOf(height);
  // The sun is half a degree wide, so it sets over a quarter of a degree up and down.
  const above = (up - horizon) / 0.0046;
  if (above <= -1) {
    out.fill(0);
    return;
  }
  look(table, HEIGHTS, ANGLES, Math.sqrt(height / DEPTH) * (HEIGHTS - 1), Math.sqrt(Math.max(0, (up - horizon) / (1 - horizon))) * (ANGLES - 1), out);
  if (above < 1) for (let k = 0; k < 3; k += 1) out[k] *= (above + 1) / 2;
}

/**
 * Follows a line of sight and adds up the light it meets into `light`. With
 * `even` the air scatters alike in all directions, and `share` gets the part of
 * an even glow that would be scattered back.
 */
function follow(height: number, up: number, sunUp: number, towardSun: number, even: boolean, light: Float64Array, share: Float64Array | null) {
  const end = reach(height, up);
  const length = Math.abs(end);
  const here = new Float64Array(3);
  const sun = new Float64Array(3);
  const glow = new Float64Array(3);
  const passed: Rgb = [1, 1, 1];
  const airPhase = even ? 1 / (4 * Math.PI) : (3 / (16 * Math.PI)) * (1 + towardSun * towardSun);
  const hazePhase = even
    ? 1 / (4 * Math.PI)
    : ((3 / (8 * Math.PI)) * (1 - FORWARD ** 2) * (1 + towardSun ** 2)) / ((2 + FORWARD ** 2) * (1 + FORWARD ** 2 - 2 * FORWARD * towardSun) ** 1.5);
  let from = 0;
  for (let s = 0; s < STEPS; s += 1) {
    const to = length * ((s + 1) / STEPS) ** 2;
    const step = to - from;
    const middle = from + step * 0.5;
    from = to;
    const h = heightAt(height, up, middle);
    here.fill(0);
    addLoss(h, 1, here);
    const air = Math.exp(-h / AIR_HEIGHT);
    const haze = HAZE_SHARE * Math.exp(-h / HAZE_HEIGHT);
    // The sun's angle there: the ground curves away under the line of sight.
    const localUp = ((GROUND + height) * sunUp + middle * towardSun) / (GROUND + h);
    sunlight(clear!, h, localUp, sun);
    if (around && !even) look(around, AROUND_HEIGHTS, AROUND_ANGLES, Math.sqrt(h / DEPTH) * (AROUND_HEIGHTS - 1), aroundColumn(localUp), glow);
    for (let k = 0; k < 3; k += 1) {
      const scattered = sun[k] * (AIR[k] * air * airPhase + HAZE[k] * haze * hazePhase) + glow[k] * (AIR[k] * air + HAZE[k] * haze);
      const loss = Math.max(1e-9, here[k]);
      const kept = Math.exp(-loss * step);
      const part = (passed[k] * (1 - kept)) / loss;
      light[k] += scattered * part;
      if (share) share[k] += (AIR[k] * air + HAZE[k] * haze) * part;
      passed[k] *= kept;
    }
  }
  if (even && end < 0) {
    const localUp = ((GROUND + height) * sunUp + length * towardSun) / GROUND;
    sunlight(clear!, 0, localUp, sun);
    for (let k = 0; k < 3; k += 1) light[k] += (passed[k] * sun[k] * Math.max(0, localUp) * LAND) / Math.PI;
  }
}

// More angles near the horizon, where the light changes fastest.
const aroundColumn = (up: number) => ((Math.sign(up) * Math.sqrt(Math.abs(up)) + 1) / 2) * (AROUND_ANGLES - 1);

function buildAround() {
  const table = new Float32Array(AROUND_HEIGHTS * AROUND_ANGLES * 3);
  const directions = 8;
  for (let i = 0; i < AROUND_HEIGHTS; i += 1) {
    const height = Math.min(DEPTH - 0.01, DEPTH * (i / (AROUND_HEIGHTS - 1)) ** 2 + 0.01);
    for (let j = 0; j < AROUND_ANGLES; j += 1) {
      const root = (j / (AROUND_ANGLES - 1)) * 2 - 1;
      const sunUp = Math.sign(root) * root * root;
      const light = new Float64Array(3);
      const share = new Float64Array(3);
      for (let a = 0; a < directions; a += 1) {
        for (let b = 0; b < directions; b += 1) {
          const up = 1 - (2 * (a + 0.5)) / directions;
          const turn = (2 * Math.PI * (b + 0.5)) / directions;
          const towardSun = up * sunUp + Math.sqrt(1 - up * up) * Math.sqrt(Math.max(0, 1 - sunUp * sunUp)) * Math.cos(turn);
          follow(height, up, sunUp, towardSun, true, light, share);
        }
      }
      for (let k = 0; k < 3; k += 1) {
        const mean = light[k] / directions ** 2;
        const back = share[k] / directions ** 2;
        // Light scattered twice, three times and so on, each time by the same share.
        table[(i * AROUND_ANGLES + j) * 3 + k] = mean / (1 - Math.min(0.95, back));
      }
    }
  }
  return table;
}

/**
 * Brightness of the sky in a direction, for red, green and blue, against that of
 * the sun outside the air. `up` and `sunUp` are the sines of the heights,
 * `towardSun` the cosine of the angle to the sun.
 */
export function skyGlow(up: number, sunUp: number, towardSun: number): Rgb {
  clear ??= buildClear();
  around ??= buildAround();
  const light = new Float64Array(3);
  // Seen from a little above the ground, so that a line along the horizon doesn't touch it.
  follow(0.05, Math.max(up, 0.0005), sunUp, towardSun, false, light, null);
  const [red, green, blue] = TO_SCREEN.map(([a, b, c]) => Math.max(0, a * light[0] + b * light[1] + c * light[2]));
  return [red, green, blue];
}
