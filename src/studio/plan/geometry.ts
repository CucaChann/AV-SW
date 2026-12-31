/** Plane geometry for floor plans. Outlines run so that x·z' - x'·z is positive; their inside is then toward `inward`. */
import type { Point } from "./types";

export const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
/** `a` moved by `length` along `d`. */
export const along = (a: Point, d: Point, length: number): Point => [a[0] + d[0] * length, a[1] + d[1] * length];
export const dot2 = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
export const cross2 = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Unit vector from one point to another; zero when they are the same. */
export function toward(a: Point, b: Point): Point {
  const length = distance(a, b);
  return length > 0 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [0, 0];
}

/** A direction turned to the inside of an outline: to the right on a plan with north up. */
export const inward = ([x, z]: Point): Point => [z === 0 ? 0 : -z, x];

export function signedArea(outline: readonly Point[]) {
  let sum = 0;
  for (let i = 0; i < outline.length; i += 1) sum += cross2(outline[i], outline[(i + 1) % outline.length]);
  return sum / 2;
}

/** Whether a point is inside an outline. On the line itself it can be either. */
export function isInside(outline: readonly Point[], [x, z]: Point) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const [ax, az] = outline[i];
    const [bx, bz] = outline[j];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

/** Closest point of a segment, as the share of the way from `a` to `b`. */
export function shareAlong(a: Point, b: Point, p: Point) {
  const d = minus(b, a);
  const length = dot2(d, d);
  return length > 0 ? Math.min(1, Math.max(0, dot2(minus(p, a), d) / length)) : 0;
}

export function distanceToSegment(a: Point, b: Point, p: Point) {
  const t = shareAlong(a, b, p);
  return Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]);
}

/** Where two lines meet, each through a point along a direction; null when they run alongside. */
export function meetingPoint(p: Point, d: Point, q: Point, e: Point): Point | null {
  const across = cross2(d, e);
  if (Math.abs(across) < 1e-9 * Math.hypot(...d) * Math.hypot(...e)) return null;
  return along(p, d, cross2(minus(q, p), e) / across);
}

export type Bounds = { left: number; top: number; right: number; bottom: number };

export function boundsOf(points: Iterable<Point>): Bounds {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const [x, z] of points) {
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, z);
    box.bottom = Math.max(box.bottom, z);
  }
  return box;
}

/** How far a point is inside an area with holes; negative outside. */
export function depthInside(outline: readonly Point[], holes: ReadonlyArray<readonly Point[]>, p: Point) {
  let inside = isInside(outline, p);
  let least = Infinity;
  for (const loop of [outline, ...holes]) {
    if (loop !== outline && isInside(loop, p)) inside = false;
    for (let i = 0; i < loop.length; i += 1) least = Math.min(least, distanceToSegment(loop[i], loop[(i + 1) % loop.length], p));
  }
  return inside ? least : -least;
}

/**
 * The point farthest from all walls, where a room's name fits best and where a
 * person would stand: the middle of the largest circle that fits, to a few
 * centimetres. Squares that can still hold a better point are split further.
 */
export function roomiestPoint(outline: readonly Point[], holes: ReadonlyArray<readonly Point[]> = [], precision = 0.04): { point: Point; radius: number } {
  const { left, top, right, bottom } = boundsOf(outline);
  const size = Math.min(right - left, bottom - top);
  const start: Point = [(left + right) / 2, (top + bottom) / 2];
  if (!(size > 0)) return { point: outline[0] ?? start, radius: 0 };
  type Square = { point: Point; half: number; depth: number };
  const square = (point: Point, half: number): Square => ({ point, half, depth: depthInside(outline, holes, point) });
  const middle = square(start, 0);
  let best = middle;
  const open: Square[] = [];
  const half = size / 2;
  for (let x = left; x < right; x += size) for (let z = top; z < bottom; z += size) open.push(square([x + half, z + half], half));
  while (open.length > 0) {
    const next = open.pop()!;
    if (next.depth > best.depth) best = next;
    if (next.depth + next.half * Math.SQRT2 <= best.depth + precision) continue;
    const quarter = next.half / 2;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) open.push(square([next.point[0] + sx * quarter, next.point[1] + sz * quarter], quarter));
  }
  // Plain rooms get their exact middle: it only gives way to something clearly better.
  const { point, depth } = best.depth > middle.depth + precision ? best : middle;
  return { point, radius: Math.max(0, depth) };
}
