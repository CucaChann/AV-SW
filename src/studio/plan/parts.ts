/** Splits rooms into rectangles, for laying things out in even rows whatever the shape of the room. */
import { along, boundsOf, distance, dot2, inward, isInside, toward } from "./geometry";
import type { Point } from "./types";

/** A rectangle in a room; `right` leads along its width. */
export type Part = { middle: Point; right: Point; width: number; depth: number };

/** Steps for walls that run at an angle to the rest, metres. */
const STEP = 0.4;
/** Corners closer together than this count as one line, metres. */
const SAME = 0.02;
/** A corner of a room smaller than this doesn't get a part of its own. */
const NARROWEST = 0.9;
const SMALLEST = 1.5;

/** The direction most of the walls run in, as a unit vector closest to east. */
function mainDirection(outline: readonly Point[]): Point {
  const sides = outline.map((a, i) => ({ d: toward(a, outline[(i + 1) % outline.length]), length: distance(a, outline[(i + 1) % outline.length]) }));
  const quarter = ([x, z]: Point) => (((Math.atan2(z, x) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2));
  const apart = (a: number, b: number) => Math.min(Math.abs(a - b), Math.PI / 2 - Math.abs(a - b));
  const share = ({ d }: { d: Point }) => sides.reduce((sum, side) => sum + (apart(quarter(side.d), quarter(d)) < 0.02 ? side.length : 0), 0);
  const [{ d }] = [...sides].sort((one, two) => share(two) - share(one) || two.length - one.length);
  const angle = quarter(d);
  const turned = angle > Math.PI / 4 ? angle - Math.PI / 2 : angle;
  return Math.abs(turned) < 1e-6 ? [1, 0] : [Math.cos(turned), Math.sin(turned)];
}

/** Lines through every corner, and closer ones along slanted walls. */
function linesOf(values: Array<[from: number, to: number]>) {
  const all = values.flatMap(([from, to]) => {
    const steps = Math.max(1, Math.ceil(Math.abs(to - from) / STEP));
    return Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps);
  });
  return all.sort((a, b) => a - b).filter((value, i, sorted) => i === 0 || value - sorted[i - 1] > SAME);
}

/**
 * The largest rectangle that fits, then the largest in what is left, and so on.
 * A plain room is one; an L-shaped one is two. Nooks too small for a row of
 * their own are left out.
 */
export function rectanglesIn(outline: readonly Point[], holes: ReadonlyArray<readonly Point[]> = []): Part[] {
  const right = mainDirection(outline);
  const down = inward(right);
  const local = (p: Point): Point => [dot2(p, right), dot2(p, down)];
  const loops = [outline, ...holes].map((loop) => loop.map(local));
  const sides = loops.flatMap((loop) => loop.map((a, i) => [a, loop[(i + 1) % loop.length]] as const));
  // A straight wall only gives its own line. A slanted one gives a staircase of them.
  const slanted = sides.filter(([a, b]) => Math.abs(a[0] - b[0]) > SAME && Math.abs(a[1] - b[1]) > SAME);
  const xs = linesOf([...loops.flat().map(([x]): [number, number] => [x, x]), ...slanted.map(([a, b]): [number, number] => [a[0], b[0]])]);
  const zs = linesOf([...loops.flat().map(([, z]): [number, number] => [z, z]), ...slanted.map(([a, b]): [number, number] => [a[1], b[1]])]);
  const [walls, ...islands] = loops;
  const inside = (p: Point) => isInside(walls, p) && !islands.some((island) => isInside(island, p));
  const free = zs.slice(1).map((z1, j) =>
    xs.slice(1).map((x1, i) => {
      const [x0, z0] = [xs[i], zs[j]];
      const inset = 0.15 * SAME;
      return [[x0 + inset, z0 + inset], [x1 - inset, z0 + inset], [x1 - inset, z1 - inset], [x0 + inset, z1 - inset], [(x0 + x1) / 2, (z0 + z1) / 2]].every((p) => inside(p as Point));
    }),
  );

  const parts: Part[] = [];
  for (;;) {
    let best: { i0: number; i1: number; j0: number; j1: number; area: number } | null = null;
    for (let j0 = 0; j0 < free.length; j0 += 1) {
      // Columns that are free all the way from the first row down to this one.
      const open = xs.slice(1).map(() => true);
      for (let j1 = j0; j1 < free.length; j1 += 1) {
        free[j1].forEach((is, i) => (open[i] = open[i] && is));
        let start = -1;
        for (let i = 0; i <= open.length; i += 1) {
          if (open[i]) {
            if (start < 0) start = i;
            continue;
          }
          if (start >= 0) {
            const area = (xs[i] - xs[start]) * (zs[j1 + 1] - zs[j0]);
            if (!best || area > best.area + 1e-9) best = { i0: start, i1: i, j0, j1: j1 + 1, area };
          }
          start = -1;
        }
      }
    }
    if (!best) break;
    const { i0, i1, j0, j1, area } = best;
    const [width, depth] = [xs[i1] - xs[i0], zs[j1] - zs[j0]];
    if (parts.length > 0 && (area < SMALLEST || Math.min(width, depth) < NARROWEST)) {
      // A long narrow strip can hide a smaller, wider place.
      if (area < SMALLEST) break;
    } else {
      const [mx, mz] = [(xs[i0] + xs[i1]) / 2, (zs[j0] + zs[j1]) / 2];
      const middle = along(along([0, 0], right, mx), down, mz);
      parts.push({ middle: [middle[0] + 0, middle[1] + 0], right, width, depth });
    }
    for (let j = j0; j < j1; j += 1) free[j].fill(false, i0, i1);
  }
  if (parts.length > 0) return parts;
  const { left, right: far, top, bottom } = boundsOf(outline);
  return [{ middle: [(left + far) / 2, (top + bottom) / 2], right: [1, 0], width: far - left, depth: bottom - top }];
}
