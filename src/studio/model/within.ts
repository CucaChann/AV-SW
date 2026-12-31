/**
 * Keeps things inside the room they are in, whatever its shape. What a room is
 * open to counts as part of it: only walls stop anything.
 */
import { along, distance, dot2, minus, shareAlong } from "../plan/geometry";
import type { Point } from "../plan/types";
import { isIn, openSpace, spaceNear, type Space } from "../scene/shell";
import type { Room, WallId } from "./types";

/** How far a thing reaches from its middle, in a direction on the floor. */
export type Reach = (direction: Point) => number;

/** The same all around: a light with the distance it keeps. */
export const ring = (radius: number): Reach => () => radius;

/** A rectangle, turned by so many degrees. */
export function footprint(width: number, depth: number, rotation = 0): Reach {
  const angle = (rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return ([x, z]) => (Math.abs(x * c - z * s) * width + Math.abs(x * s + z * c) * depth) / 2;
}

/** A straight piece; `half` leads from its middle to one end. */
export const bar = (half: Point, thickness: number): Reach => (direction) => Math.abs(dot2(half, direction)) + thickness;

/** Things stay on the side of it that `normal` points to. */
export type Edge = { a: Point; right: Point; normal: Point; length: number };

const SLACK = 1e-6;
const gapTo = ({ a, normal }: Edge, p: Point) => dot2(minus(p, a), normal);

/**
 * Moves something just far enough that it doesn't reach over any of the edges
 * around it. What is too big for the space between two of them ends up in the
 * middle. An edge that was closer than that at `from` can stay as close.
 */
export function holdBetween(edges: readonly Edge[], at: Point, reach: Reach, from?: Point): Point {
  let open = [...edges];
  let p = at;
  /** Those it has been in front of. In a sharp corner a step off one wall can lead through the other. */
  const passed = new Set<Edge>();
  const wanted = (edge: Edge) => {
    const before = from ? gapTo(edge, from) : -1;
    return before > -SLACK ? Math.min(Math.max(0, before), reach(edge.normal)) : reach(edge.normal);
  };
  // In a sharp corner every step only does part of the way.
  for (let step = 0, since = at; step < 200; step += 1) {
    // Only those it is in front of; the rest belongs to other parts of the room.
    const near = open.filter((edge) => {
      const t = dot2(minus(p, edge.a), edge.right);
      const half = reach(edge.right);
      return t + half > SLACK && t - half < edge.length - SLACK && (gapTo(edge, p) > -SLACK || passed.has(edge));
    });
    for (const edge of near) passed.add(edge);
    const spare = (edge: Edge) => gapTo(edge, p) - wanted(edge);
    // The shortest way first: around a corner that sticks out, one step is often enough.
    const over = near.filter((edge) => spare(edge) < -SLACK).sort((one, two) => spare(two) - spare(one))[0];
    if (!over) {
      // It may have moved out from between two walls that were too close.
      if (open.length === edges.length || distance(p, since) < SLACK) break;
      [open, since] = [[...edges], p];
      continue;
    }
    const parallel = near.filter((edge) => Math.abs(dot2(edge.normal, over.normal)) > 0.99);
    const opposite = parallel.filter((edge) => dot2(edge.normal, over.normal) < 0).sort((one, two) => spare(one) - spare(two))[0];
    if (opposite && spare(opposite) < -spare(over)) {
      p = along(p, over.normal, (gapTo(opposite, p) - gapTo(over, p)) / 2);
      open = open.filter((edge) => !parallel.includes(edge));
    } else p = along(p, over.normal, -spare(over));
  }
  return p;
}

/** The closest place where all of a thing is inside a room: the one it is over, or the one that `from` is in. */
export function holdInside(room: Room, at: Point, reach: Reach, from?: Point): Point {
  const own = spaceNear(room, ...(from ?? at));
  const spaces = openSpace(room, own);
  const within = (p: Point) => spaces.some((space) => isIn(space, p));
  const start = within(at) ? at : closestOn(spaces, at);
  const held = holdBetween(spaces.flatMap(({ faces }) => faces), start, reach, from);
  // Where nothing fits, at least its middle is in the room. Right on a wall is fine for what hangs there.
  return within(held) || distance(closestOn(spaces, held), held) < 0.001 ? held : own.middle;
}

function closestOn(spaces: Space[], at: Point): Point {
  let best = at;
  let least = Infinity;
  for (const loop of spaces.flatMap(({ outline, holes }) => [outline, ...holes])) {
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      const p = along(a, minus(b, a), shareAlong(a, b, at));
      const gap = distance(p, at);
      if (gap < least) [best, least] = [p, gap];
    });
  }
  return best;
}

/** The wall that a straight line along the floor meets first. */
export function wallAhead(room: Room, from: Point, direction: Point): { wall: WallId; distance: number } | null {
  let found: { wall: WallId; distance: number } | null = null;
  for (const face of openSpace(room, spaceNear(room, ...from)).flatMap(({ faces }) => faces)) {
    const facing = -dot2(direction, face.normal);
    const gap = gapTo(face, from);
    if (facing < SLACK || gap < -SLACK) continue;
    const distance = Math.max(0, gap / facing);
    const t = dot2(minus(along(from, direction, distance), face.a), face.right);
    if (t < -SLACK || t > face.length + SLACK || (found && found.distance <= distance)) continue;
    found = { wall: face.id, distance };
  }
  return found;
}

export type Side = "west" | "east" | "north" | "south";
const SIDES: Record<Side, Point> = { west: [-1, 0], east: [1, 0], north: [0, -1], south: [0, 1] };

/** The walls left and right of a place and above and below it on the plan. */
export function wallsAround(room: Room, at: Point): Record<Side, { wall: WallId; distance: number }> {
  const ahead = (side: Side) => wallAhead(room, at, SIDES[side]) ?? { wall: "", distance: 0 };
  return { west: ahead("west"), east: ahead("east"), north: ahead("north"), south: ahead("south") };
}
