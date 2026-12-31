/** What the size of a drawing means, so that a wrong one is easy to see. */
import { roomsOf } from "../../plan/edit";
import { along, boundsOf, distance, distanceToSegment, meetingPoint, minus, shareAlong, toward, type Bounds } from "../../plan/geometry";
import { toSheet } from "../../plan/lay";
import { wallEnds } from "../../plan/tidy";
import type { Found } from "../../plan/detect";
import type { Sheet } from "../../plan/read";
import type { Point } from "../../plan/types";
import { sortWalls } from "./checks";
import type { LineIndex, Segment } from "./snap";

export type Door = { /** Both sides of the doorway, in units of the sheet. */ a: Point; b: Point };

const within = ({ left, right, top, bottom }: Bounds, [x, y]: Point) => x >= left && x <= right && y >= top && y <= bottom;

/** Everything on a sheet that a pointer can hold on to: its lines, and the edges of what is filled, as walls often are. */
export const edgesOf = ({ lines, fills }: Pick<Sheet, "lines" | "fills">): Segment[] => [
  ...lines.map(({ a, b }): Segment => [a, b]),
  ...fills.flatMap(({ outline }) => outline.map((p, i): Segment => [p, outline[(i + 1) % outline.length]])),
];

/** One of the doors that were found: as wide as most of them, near the middle. */
export function doorIn({ draft, laid }: Found): Door | null {
  const doors = draft.openings.flatMap((opening) => {
    const wall = opening.kind === "door" && draft.plan.walls.find(({ id }) => id === opening.wallId);
    const ends = wall && wallEnds(draft, wall);
    return ends ? [{ ...opening, from: ends[0], d: toward(...ends) }] : [];
  });
  if (doors.length === 0) return null;
  const usual = doors.map(({ width }) => width).sort((a, b) => a - b)[Math.floor(doors.length / 2)];
  const { left, right, top, bottom } = boundsOf(draft.plan.corners.map(({ x, z }) => [x, z] as Point));
  const away = ({ from, d, at }: (typeof doors)[number]) => distance(along(from, d, at), [(left + right) / 2, (top + bottom) / 2]);
  const { from, d, at, width } = doors.filter((door) => Math.abs(door.width / usual - 1) < 0.08).reduce((one, two) => (away(two) < away(one) ? two : one));
  const put = toSheet(laid);
  return { a: put(along(from, d, at - width / 2)), b: put(along(from, d, at + width / 2)) };
}

/** The same from the swings that are drawn, as long as no doors were found: one of the size most of them have. `area` is where the plan is. */
export function doorOf(sheet: Pick<Sheet, "arcs" | "bounds">, area: Bounds = sheet.bounds): Door | null {
  const swings = sheet.arcs.filter(({ from, to, center, radius }) => Math.abs(Math.abs(to - from) - 90) < 15 && radius > 0 && within(area, center));
  let best: typeof swings = [];
  const size = Math.max(area.right - area.left, area.bottom - area.top);
  for (const one of swings) {
    // Round letters and corners of furniture are far smaller than doors.
    if (one.radius < size / 200) continue;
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

/** Around the walls of the house, in units of the sheet. */
export function buildingOn({ draft, laid }: Found): Bounds | null {
  const { house } = sortWalls(draft.plan, roomsOf(draft.plan).rooms);
  if (house.length === 0) return null;
  const used = new Set(house.flatMap(({ from, to }) => [from, to]));
  const put = toSheet(laid);
  return boundsOf(draft.plan.corners.filter(({ id }) => used.has(id)).map(({ x, z }) => put([x, z])));
}

/** The end or crossing of lines next to a place, or the nearest place on one. Level or upright from `from`, when it nearly is. */
export function onLines(p: Point, lines: LineIndex | null, reach: number, from?: Point | null): Point {
  // Of many lines, as in a hatch, only the nearest count.
  const near = (lines?.near(p, reach) ?? []).map((line) => ({ line, away: distanceToSegment(...line, p) })).sort((one, two) => one.away - two.away).slice(0, 40).map(({ line }) => line);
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
