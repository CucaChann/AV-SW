/** Cuts lines and areas at the edges of what a page shows of them. */
import type { Bounds } from "../geometry";
import type { Point } from "../types";

/** Points that are this close count as inside, in points of a PDF. */
export const EDGE = 0.1;

export const overlap = (one: Bounds, two: Bounds): Bounds => ({ left: Math.max(one.left, two.left), top: Math.max(one.top, two.top), right: Math.min(one.right, two.right), bottom: Math.min(one.bottom, two.bottom) });
export const isEmpty = ({ left, top, right, bottom }: Bounds) => right < left || bottom < top;

export function boxAround(points: Iterable<Point>): Bounds {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const [x, y] of points) {
    if (x < box.left) box.left = x;
    if (x > box.right) box.right = x;
    if (y < box.top) box.top = y;
    if (y > box.bottom) box.bottom = y;
  }
  return box;
}

export const isWithin = (box: Bounds, clip: Bounds) => box.left >= clip.left - EDGE && box.right <= clip.right + EDGE && box.top >= clip.top - EDGE && box.bottom <= clip.bottom + EDGE;

/** What of a line lies inside a box. */
export function cutLine(a: Point, b: Point, { left, top, right, bottom }: Bounds): [Point, Point] | null {
  let [from, to] = [0, 1];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  for (const [step, room] of [[-dx, a[0] - left], [dx, right - a[0]], [-dy, a[1] - top], [dy, bottom - a[1]]]) {
    if (step === 0) {
      if (room < 0) return null;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  if (from > to) return null;
  return [from > 0 ? [a[0] + dx * from, a[1] + dy * from] : a, to < 1 ? [a[0] + dx * to, a[1] + dy * to] : b];
}

/** What of an area lies inside a box. */
export function cutArea(outline: Point[], { left, top, right, bottom }: Bounds): Point[] {
  const sides: Array<[axis: 0 | 1, limit: number, sign: 1 | -1]> = [[0, left, 1], [0, right, -1], [1, top, 1], [1, bottom, -1]];
  return sides.reduce((points, [axis, limit, sign]) => {
    const inside = (p: Point) => (p[axis] - limit) * sign >= 0;
    return points.flatMap((p, i) => {
      const before = points[(i + points.length - 1) % points.length];
      const share = (limit - before[axis]) / (p[axis] - before[axis]);
      const edge: Point[] = inside(p) !== inside(before) ? [[before[0] + (p[0] - before[0]) * share, before[1] + (p[1] - before[1]) * share]] : [];
      return inside(p) ? [...edge, p] : edge;
    });
  }, outline);
}

/** Something is only seen inside of these loops, which are more than an upright box: hatches are cut to their walls this way. */
export type Shape = { loops: Point[][]; evenOdd: boolean; box: Bounds; sides: number };

/** Shapes with more sides than this are taken for the box around them. */
const MOST_SIDES = 1000;

/** The shape of a clip, or null when the box around it says as much. */
export function shapeOf(loops: Point[][], evenOdd: boolean): Shape | null {
  const sides = loops.reduce((sum, loop) => sum + loop.length, 0);
  if (sides < 3 || sides > MOST_SIDES) return null;
  const isUpright = (loop: Point[]) => loop.length === 4 && loop.every((p, i) => Math.min(Math.abs(p[0] - loop[(i + 1) % 4][0]), Math.abs(p[1] - loop[(i + 1) % 4][1])) < EDGE);
  return loops.length === 1 && isUpright(loops[0]) ? null : { loops, evenOdd, box: boxAround(loops.flat()), sides };
}

const eachSide = ({ loops }: Shape, visit: (a: Point, b: Point) => void) => loops.forEach((loop) => loop.forEach((p, i) => visit(loop[(i + loop.length - 1) % loop.length], p)));

function placeIn([x, y]: Point, shape: Shape, edge: number): "inside" | "edge" | "outside" {
  let turns = 0;
  let onEdge = false;
  eachSide(shape, (a, b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const share = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    onEdge ||= Math.hypot(a[0] + dx * share - x, a[1] + dy * share - y) <= edge;
    if (a[1] <= y !== b[1] <= y && a[0] + ((y - a[1]) / dy) * dx > x) turns += dy > 0 ? 1 : -1;
  });
  if (onEdge) return "edge";
  return (shape.evenOdd ? turns % 2 !== 0 : turns !== 0) ? "inside" : "outside";
}

export const isInside = (p: Point, shape: Shape) => placeIn(p, shape, EDGE) !== "outside";
/** Inside, and not on the edge. */
export const isDeep = (p: Point, shape: Shape, edge: number) => placeIn(p, shape, edge) === "inside";

/** The parts of a line that lie inside a shape. */
export const partsInside = (a: Point, b: Point, shape: Shape) => partsWhere(a, b, shape, (p) => isInside(p, shape));
/** The parts of a line that lie outside of a shape or on its edge. */
export const partsOutside = (a: Point, b: Point, shape: Shape, edge: number) => partsWhere(a, b, shape, (p) => !isDeep(p, shape, edge));

function partsWhere(a: Point, b: Point, shape: Shape, isKept: (p: Point) => boolean): Array<[Point, Point]> {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const cuts = [0, 1];
  eachSide(shape, (p, q) => {
    const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
    const across = dx * ey - dy * ex;
    if (Math.abs(across) < 1e-9) return;
    const [t, u] = [((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / across, ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / across];
    if (t > 0 && t < 1 && u >= -1e-6 && u <= 1 + 1e-6) cuts.push(t);
  });
  cuts.sort((one, two) => one - two);
  const at = (t: number): Point => (t === 0 ? a : t === 1 ? b : [a[0] + dx * t, a[1] + dy * t]);
  const parts: Array<[number, number]> = [];
  for (let i = 1; i < cuts.length; i += 1) {
    if (cuts[i] - cuts[i - 1] < 1e-9 || !isKept(at((cuts[i - 1] + cuts[i]) / 2))) continue;
    const last = parts[parts.length - 1];
    if (last && last[1] === cuts[i - 1]) last[1] = cuts[i];
    else parts.push([cuts[i - 1], cuts[i]]);
  }
  return parts.map(([from, to]) => [at(from), at(to)]);
}
