/** Finds points near a place without looking at all of them. */

/** Side of the boxes that points are sorted into, in meters. */
const BOX = 0.3;
/** Most boxes, for points that are spread far out. */
const MOST = 1e6;

type Grid = { low: number[]; side: number; counts: number[]; start: Uint32Array; order: Uint32Array };

/** Made once for each set of points. A home has hundreds of lamps that ask. */
const grids = new WeakMap<Float32Array, Grid>();

function sortPoints(points: Float32Array): Grid {
  const count = points.length / 3;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 1) {
    if (points[i] < low[i % 3]) low[i % 3] = points[i];
    if (points[i] > high[i % 3]) high[i % 3] = points[i];
  }
  const size = high.map((value, axis) => value - low[axis]);
  const side = Math.max(BOX, Math.cbrt((size[0] * size[1] * size[2]) / MOST));
  const counts = size.map((length) => Math.floor(length / side) + 1);
  // Boxes along z follow each other, then those along y.
  const boxes = new Uint32Array(count);
  for (let i = 0; i < points.length; i += 1) {
    const axis = i % 3;
    const point = (i - axis) / 3;
    boxes[point] = boxes[point] * counts[axis] + Math.floor((points[i] - low[axis]) / side);
  }
  const start = new Uint32Array(counts[0] * counts[1] * counts[2] + 1);
  for (const box of boxes) start[box + 1] += 1;
  for (let box = 1; box < start.length; box += 1) start[box] += start[box - 1];
  const next = start.slice();
  const order = new Uint32Array(count);
  boxes.forEach((box, i) => {
    order[next[box]] = i;
    next[box] += 1;
  });
  return { low, side, counts, start, order };
}

/** The points (three numbers each) closest to a place, nearest first, `most` of them if there are as many. */
export function closest(points: Float32Array, at: ArrayLike<number>, most: number): Uint32Array {
  const count = points.length / 3;
  if (count === 0) return new Uint32Array(0);
  let grid = grids.get(points);
  if (!grid) grids.set(points, (grid = sortPoints(points)));
  const { low, side, counts, start, order } = grid;
  const far = (i: number) => (points[i * 3] - at[0]) ** 2 + (points[i * 3 + 1] - at[1]) ** 2 + (points[i * 3 + 2] - at[2]) ** 2;
  // Widen the search until there are enough.
  for (let reach = 0.3; ; reach *= 2) {
    const [from, to] = [-reach, reach].map((by) => counts.map((count, axis) => Math.min(count - 1, Math.max(0, Math.floor((at[axis] + by - low[axis]) / side)))));
    const found: number[] = [];
    for (let x = from[0]; x <= to[0]; x += 1) {
      for (let y = from[1]; y <= to[1]; y += 1) {
        const row = (x * counts[1] + y) * counts[2];
        for (let k = start[row + from[2]]; k < start[row + to[2] + 1]; k += 1) if (far(order[k]) < reach * reach) found.push(order[k]);
      }
    }
    if (found.length >= Math.min(most, count) || reach > 50) {
      return Uint32Array.from(found.sort((a, b) => far(a) - far(b) || a - b).slice(0, most));
    }
  }
}
