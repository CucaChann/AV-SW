/** What the size of a drawing means, so that a wrong one is easy to see. */
import { boundsOf, distance, distanceToSegment, meetingPoint, minus, shareAlong, type Bounds } from "../../plan/geometry";
import { toSheet } from "../../plan/lay";
import type { Found } from "../../plan/detect";
import type { Sheet } from "../../plan/read";
import type { Point } from "../../plan/types";
import type { LineIndex } from "./snap";

export type Door = { /** Both sides of the doorway, in units of the sheet. */ a: Point; b: Point };

const within = ({ left, right, top, bottom }: Bounds, [x, y]: Point) => x >= left && x <= right && y >= top && y <= bottom;

/** A door everyone can find in the drawing: one of the size most of its door swings have, near the middle. */
export function doorOf(sheet: Pick<Sheet, "arcs" | "bounds">, frame: Bounds | null): Door | null {
  const area = frame ?? sheet.bounds;
  const swings = sheet.arcs.filter(({ from, to, center, radius }) => Math.abs(Math.abs(to - from) - 90) < 15 && radius > 0 && within(area, center));
  let best: typeof swings = [];
  const size = Math.max(area.right - area.left, area.bottom - area.top);
  for (const one of swings) {
    // Rounded corners of furniture are far smaller than doors.
    if (one.radius < size / 400) continue;
    const alike = swings.filter(({ radius }) => Math.abs(radius / one.radius - 1) < 0.08);
    if (alike.length > best.length || (alike.length === best.length && (alike[0]?.radius ?? 0) > (best[0]?.radius ?? 0))) best = alike;
  }
  if (best.length === 0) return null;
  const middle: Point = [(area.left + area.right) / 2, (area.top + area.bottom) / 2];
  const { center, radius, from, to } = best.reduce((one, two) => (distance(two.center, middle) < distance(one.center, middle) ? two : one));
  // The doorway runs from the hinges to one end of the swing: the one that is level on most plans.
  const ends = [from, to].map((degrees): Point => [center[0] + radius * Math.cos((degrees * Math.PI) / 180), center[1] + radius * Math.sin((degrees * Math.PI) / 180)]);
  return { a: center, b: Math.abs(ends[0][1] - center[1]) <= Math.abs(ends[1][1] - center[1]) ? ends[0] : ends[1] };
}

/** Around all walls that were found, in units of the sheet. */
export function buildingOn({ draft, laid }: Found): Bounds | null {
  const { corners, walls } = draft.plan;
  if (walls.length === 0) return null;
  const put = toSheet(laid);
  return boundsOf(corners.map(({ x, z }) => put([x, z])));
}

/** The end or crossing of lines next to a place, or the nearest place on one. Level or upright from `from`, when it nearly is. */
export function onLines(p: Point, lines: LineIndex | null, reach: number, from?: Point | null): Point {
  const near = lines?.near(p, reach).slice(0, 40) ?? [];
  const level = from ? ([0, 1] as const).find((i) => Math.abs(p[i] - from[i]) < reach * 0.7 && distance(p, from) > reach * 2) : undefined;
  if (from && level !== undefined) {
    const straight: Point = level === 0 ? [from[0], p[1]] : [p[0], from[1]];
    const ahead = minus(straight, from);
    const met = near.flatMap(([a, b]) => {
      const at = meetingPoint(from, ahead, a, minus(b, a));
      return at && distanceToSegment(a, b, at) < reach * 0.5 && distance(at, straight) < reach ? [at] : [];
    });
    return met.reduce((best, at) => (distance(at, straight) < distance(best, straight) || best === straight ? at : best), straight);
  }
  let best: Point | null = null;
  const offer = (q: Point | null) => {
    if (q && distance(q, p) <= (best ? distance(best, p) : reach)) best = q;
  };
  near.forEach(([a, b], i) => {
    offer(a);
    offer(b);
    for (const [c, d] of near.slice(i + 1)) {
      const at = meetingPoint(a, minus(b, a), c, minus(d, c));
      if (at && distanceToSegment(a, b, at) < reach * 0.05 && distanceToSegment(c, d, at) < reach * 0.05) offer(at);
    }
  });
  if (best) return best;
  for (const [a, b] of near) {
    const share = shareAlong(a, b, p);
    offer([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
  }
  return best ?? p;
}
