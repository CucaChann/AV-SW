/** Turns thin strokes into tracks one pixel wide that run on through crossings. */
import { inkAt, type InkMap } from "./ink";
import type { Size } from "./mask";

/** Points along a stroke, in order. */
export type Trail = { x: number[]; y: number[]; /** One of its pixels. */ first: number };

/** Strokes run on through a crossing when they turn less than this. */
const ONWARD = Math.cos((25 * Math.PI) / 180);
/** Pixels to look along a stroke for its direction. */
const LOOK = 11;

/** For each pattern of the eight neighbors, counted from the right against the clock: whether the pixel can go without cutting a stroke or making it shorter. */
const SPARE = Uint8Array.from({ length: 256 }, (_, bits) => {
  const has = (k: number) => (bits >> (k % 8)) & 1;
  let [parts, count] = [0, 0];
  for (let k = 0; k < 8; k += 1) {
    count += has(k);
    if (k % 2 === 0 && !has(k) && (has(k + 1) || has(k + 2))) parts += 1;
  }
  return parts === 1 && count >= 2 ? 1 : 0;
});

/** Thins everything in the mask, in place, and returns the pixels that are left. */
function thin(mask: Uint8Array, width: number): number[] {
  const around = [1, -width + 1, -width, -width - 1, -1, width - 1, width, width + 1];
  let active: number[] = [];
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) active.push(i);
  for (let round = 0, gone = 1; gone > 0 && round < 40; round += 1) {
    gone = 0;
    for (const side of [-width, width, -1, 1]) {
      // Only what is at the edge now, or a sweep would eat through the whole stroke.
      const edge = active.filter((i) => mask[i] && !mask[i + side]);
      for (const i of edge) {
        let bits = 0;
        for (let k = 0; k < 8; k += 1) if (mask[i + around[k]]) bits |= 1 << k;
        if (!SPARE[bits]) continue;
        mask[i] = 0;
        gone += 1;
      }
    }
    active = active.filter((i) => mask[i]);
  }
  return active;
}

type Branch = { pixels: number[]; /** Crossings at both ends; -1 where the stroke just stops. */ ends: [number, number] };

/** The strokes between crossings. */
function branchesOf(mask: Uint8Array, pixels: number[], width: number) {
  const around = [1, -width + 1, -width, -width - 1, -1, width - 1, width, width + 1];
  const neighbors = (i: number) => around.reduce((sum, step) => sum + (mask[i + step] ? 1 : 0), 0);
  const crossing = new Map<number, number>();
  const counts = pixels.map(neighbors);
  pixels.forEach((i, k) => {
    if (counts[k] > 2) crossing.set(i, -1);
  });
  const middles: Array<[number, number]> = [];
  for (const start of crossing.keys()) {
    if (crossing.get(start) !== -1) continue;
    const id = middles.length;
    const stack = [start];
    crossing.set(start, id);
    let [sx, sy, count] = [0, 0, 0];
    while (stack.length > 0) {
      const i = stack.pop()!;
      sx += (i % width) + 0.5;
      sy += Math.floor(i / width) + 0.5;
      count += 1;
      for (const step of around) {
        if (crossing.get(i + step) !== -1) continue;
        crossing.set(i + step, id);
        stack.push(i + step);
      }
    }
    middles.push([sx / count, sy / count]);
  }

  const used = new Set<number>();
  const follow = (start: number, from: number): Branch => {
    const track = [start];
    used.add(start);
    for (let current = start; ; ) {
      let [next, node] = [-1, -1];
      for (const step of around) {
        const i = current + step;
        if (!mask[i]) continue;
        const id = crossing.get(i);
        if (id === undefined) {
          if (!used.has(i)) next = i;
        } else if (track.length > 1 || id !== from) node = id;
      }
      if (next < 0 || node >= 0) return { pixels: track, ends: [from, node] };
      used.add(next);
      track.push(next);
      current = next;
    }
  };
  const branches: Branch[] = [];
  for (const [i, id] of crossing) for (const step of around) if (mask[i + step] && !crossing.has(i + step) && !used.has(i + step)) branches.push(follow(i + step, id));
  // Strokes that touch no other: first the open ones, then rings.
  for (const least of [1, 2]) pixels.forEach((i, k) => {
    if (counts[k] === least && !used.has(i)) branches.push(follow(i, -1));
  });
  return { branches, middles };
}

/** Follows strokes through crossings: which end of a branch goes on in which other one. Ends are numbered 2 per branch. */
function linked(branches: Branch[], middles: Array<[number, number]>, width: number) {
  const at = middles.map((): number[] => []);
  branches.forEach(({ ends }, k) => ends.forEach((node, end) => node >= 0 && at[node].push(k * 2 + end)));
  const place = (i: number): [number, number] => [(i % width) + 0.5, Math.floor(i / width) + 0.5];
  const links = new Map<number, number>();
  at.forEach((ends, node) => {
    const heading = ends.map((end) => {
      const { pixels } = branches[end >> 1];
      const pixel = (k: number) => place(pixels[end % 2 === 0 ? k : pixels.length - 1 - k]);
      const near = pixels.length > 4 ? pixel(1) : middles[node];
      const far = pixel(Math.min(pixels.length - 1, LOOK));
      const length = Math.hypot(far[0] - near[0], far[1] - near[1]) || 1;
      return [(far[0] - near[0]) / length, (far[1] - near[1]) / length];
    });
    const pairs: Array<[number, number, number]> = [];
    for (let i = 0; i < ends.length; i += 1) {
      for (let j = i + 1; j < ends.length; j += 1) {
        const straight = -(heading[i][0] * heading[j][0] + heading[i][1] * heading[j][1]);
        if (straight > ONWARD || ends.length === 2) pairs.push([straight, i, j]);
      }
    }
    pairs.sort((one, two) => two[0] - one[0]);
    const taken = new Set<number>();
    for (const [, i, j] of pairs) {
      if (taken.has(i) || taken.has(j)) continue;
      taken.add(i).add(j);
      links.set(ends[i], ends[j]);
      links.set(ends[j], ends[i]);
    }
  });
  return links;
}

/** The middle of the ink around a pixel, so that a track doesn't jump from pixel to pixel. */
function centered(map: InkMap, x: number, y: number): [number, number] {
  let [sum, sx, sy] = [0, 0, 0];
  for (let v = -1; v <= 1; v += 1) {
    for (let u = -1; u <= 1; u += 1) {
      const ink = inkAt(map, x + u, y + v);
      sum += ink;
      sx += ink * u;
      sy += ink * v;
    }
  }
  return sum > 0 ? [x + sx / sum, y + sy / sum] : [x, y];
}

/** Every stroke in the mask from end to end. The mask is used up. `spur` is how long a side branch can be and still be only a rough edge. */
export function trailsOf(map: InkMap, mask: Uint8Array, { width }: Size, spur: number): Trail[] {
  const { branches: all, middles } = branchesOf(mask, thin(mask, width), width);
  const branches = all.filter(({ pixels, ends }) => pixels.length > spur || (ends[0] >= 0 && ends[1] >= 0) || (ends[0] < 0 && ends[1] < 0 && pixels.length > 2));
  const links = linked(branches, middles, width);
  const trails: Trail[] = [];
  const done = new Uint8Array(branches.length);
  const walk = (start: number) => {
    const trail: Trail = { x: [], y: [], first: branches[start >> 1].pixels[0] };
    for (let end: number | undefined = start; end !== undefined && !done[end >> 1]; ) {
      const { pixels } = branches[end >> 1];
      done[end >> 1] = 1;
      for (let k = 0; k < pixels.length; k += 1) {
        const i = pixels[end % 2 === 0 ? k : pixels.length - 1 - k];
        const [x, y] = centered(map, (i % width) + 0.5, Math.floor(i / width) + 0.5);
        trail.x.push(x);
        trail.y.push(y);
      }
      end = links.get(end ^ 1);
    }
    trails.push(trail);
  };
  branches.forEach((_, k) => {
    for (const end of [k * 2, k * 2 + 1]) if (!done[k] && !links.has(end)) walk(end);
  });
  branches.forEach((_, k) => {
    if (!done[k]) walk(k * 2);
  });
  return trails;
}
