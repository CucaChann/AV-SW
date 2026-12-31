/** Moving, turning, scaling and mirroring on a sheet: six numbers in the order PDF files and canvases use. */
import type { Point } from "../types";

export type Matrix = readonly [number, number, number, number, number, number];

export const SAME: Matrix = [1, 0, 0, 1, 0, 0];
/** Turns a sheet that counts up into one that counts down. */
export const FLIP: Matrix = [1, 0, 0, -1, 0, 0];

export const shift = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

export function turn(degrees: number): Matrix {
  // Quarter turns stay exact, so that walls stay straight.
  const quarters = degrees / 90;
  if (Number.isInteger(quarters)) {
    const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][((quarters % 4) + 4) % 4];
    return [c, s, -s, c, 0, 0];
  }
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
}

/** First `inner`, then `outer`. */
export const times = (outer: Matrix, inner: Matrix): Matrix => [
  outer[0] * inner[0] + outer[2] * inner[1],
  outer[1] * inner[0] + outer[3] * inner[1],
  outer[0] * inner[2] + outer[2] * inner[3],
  outer[1] * inner[2] + outer[3] * inner[3],
  outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
  outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];

export const inOrder = (...outerToInner: Matrix[]) => outerToInner.reduce(times);

export const put = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** Where a direction points afterwards; its length changes with the scale. */
export const aim = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];

const spread = (m: Matrix) => m[0] * m[3] - m[1] * m[2];
export const isMirrored = (m: Matrix) => spread(m) < 0;
/** How much larger things get; the average when it differs between directions. */
export const sizeOf = (m: Matrix) => Math.sqrt(Math.abs(spread(m)));

/** Whether circles stay circles. */
export function keepsCircles(m: Matrix) {
  const [one, two] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
  const larger = Math.max(one, two);
  return larger > 0 && Math.abs(one - two) < 1e-4 * larger && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-4 * larger * larger;
}

/** Degrees clockwise from the right, on a sheet that counts down. */
export const angleOf = ([x, y]: Point) => (Math.atan2(y, x) * 180) / Math.PI;
/** The same angle from -180 up to and including 180. */
export function sameAngle(degrees: number) {
  const rest = ((degrees % 360) + 360) % 360;
  return rest > 180 ? rest - 360 : rest;
}
