/**
 * Light around a fixture. Lamps and their shades aren't lit by the solver, so
 * they borrow the light, with its color, from the surfaces closest to them.
 */
import { closest } from "../light/grid";
import type { Rgb } from "../photometry/color";

/** Surface points a fixture takes its light from, at most. */
const MOST = 48;

/** The points closest to a place, as positions in `samples` (three numbers each). */
export const closestSamples = (samples: Float32Array, at: readonly number[], most = MOST): Uint32Array => closest(samples, at, most);

/** Average of a color per point over some of them. */
export function averageOf(lux: Float32Array, points: Uint32Array): Rgb {
  const sum: Rgb = [0, 0, 0];
  for (const i of points) for (let k = 0; k < 3; k += 1) sum[k] += lux[i * 3 + k] / points.length;
  return sum;
}
