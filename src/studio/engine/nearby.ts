/**
 * Light around a fixture. Lamps and their shades aren't lit by the solver, so
 * they borrow the light, with its color, from the surfaces closest to them.
 */
import type { Rgb } from "../photometry/color";

/** Surface points a fixture takes its light from, at most. */
const MOST = 48;

/** The points closest to a place, as positions in `samples` (three numbers each). */
export function closestSamples(samples: Float32Array, [x, y, z]: readonly number[], most = MOST): Uint32Array {
  const count = samples.length / 3;
  const far = (i: number) => (samples[i * 3] - x) ** 2 + (samples[i * 3 + 1] - y) ** 2 + (samples[i * 3 + 2] - z) ** 2;
  // Widen the search until there are enough: sorting all points of a room would take long.
  for (let reach = 0.3; ; reach *= 2) {
    const found: number[] = [];
    for (let i = 0; i < count; i += 1) if (far(i) < reach * reach) found.push(i);
    if (found.length >= Math.min(most, count) || reach > 50) {
      return Uint32Array.from(found.sort((a, b) => far(a) - far(b)).slice(0, most));
    }
  }
}

/** Average of a color per point over some of them. */
export function averageOf(lux: Float32Array, points: Uint32Array): Rgb {
  const sum: Rgb = [0, 0, 0];
  for (const i of points) for (let k = 0; k < 3; k += 1) sum[k] += lux[i * 3 + k] / points.length;
  return sum;
}
