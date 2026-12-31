/** Places and convex shapes on the floor: what a piece covers, the swing of a door, the strip in front of a window. */
import { distanceToSegment, dot2, inward, isInside, minus, toward } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { isIn, type Space } from "../../scene/shell";

export type Shape = readonly Point[];

/** Where something stands and the way it faces, degrees as in the document: 0 south, 90 east. */
export type Spot = { at: Point; turn: number };

const SLACK = 1e-6;
/** Right angles come out exact, so that saved files have round numbers. */
const tidy = (n: number) => Math.round(n * 1e9) / 1e9 + 0;

const angle = (degrees: number) => (degrees * Math.PI) / 180;
export const frontOf = (turn: number): Point => [tidy(Math.sin(angle(turn))), tidy(Math.cos(angle(turn)))];
export const rightOf = (turn: number): Point => [tidy(Math.cos(angle(turn))), tidy(-Math.sin(angle(turn)))];
export const turnOf = ([x, z]: Point) => (Math.round(((Math.atan2(x, z) * 180) / Math.PI) * 1e4) / 1e4 + 360) % 360;

/** A place as seen from another one: `x` to its right, `z` in front of it, turned by so many degrees. */
export function from({ at, turn }: Spot, x: number, z: number, by = 0): Spot {
  const [right, front] = [rightOf(turn), frontOf(turn)];
  return { at: [tidy(at[0] + right[0] * x + front[0] * z), tidy(at[1] + right[1] * x + front[1] * z)], turn: (((turn + by) % 360) + 360) % 360 };
}

/** The rectangle from x0 to x1 and z0 to z1 as seen from a place. */
export const rectangle = (spot: Spot, x0: number, x1: number, z0: number, z1: number): Shape => [from(spot, x0, z0).at, from(spot, x1, z0).at, from(spot, x1, z1).at, from(spot, x0, z1).at];

/** A rectangle around its middle. */
export const centered = (spot: Spot, width: number, depth: number) => rectangle(spot, -width / 2, width / 2, -depth / 2, depth / 2);

function reach(shape: Shape, axis: Point): [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const p of shape) {
    const t = dot2(p, axis);
    if (t < low) low = t;
    if (t > high) high = t;
  }
  return [low, high];
}

/** Distance between two shapes, below zero when they overlap. Corner to corner it says a little too little. */
export function gapBetween(a: Shape, b: Shape): number {
  let widest = -Infinity;
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i += 1) {
      const side = toward(shape[i], shape[(i + 1) % shape.length]);
      if (side[0] === 0 && side[1] === 0) continue;
      // A wall is a shape with two corners: its ends count too.
      for (const axis of shape.length === 2 ? [inward(side), side] : [inward(side)]) {
        const [a0, a1] = reach(a, axis);
        const [b0, b1] = reach(b, axis);
        widest = Math.max(widest, b0 - a1, a0 - b1);
      }
    }
  }
  return widest;
}

export const middleOf = (shape: Shape): Point => [shape.reduce((sum, [x]) => sum + x, 0) / shape.length, shape.reduce((sum, [, z]) => sum + z, 0) / shape.length];

/** How far a point is from a shape; zero inside. */
export function distanceTo(shape: Shape, p: Point) {
  if (isInside(shape, p)) return 0;
  let least = Infinity;
  for (let i = 0; i < shape.length; i += 1) least = Math.min(least, distanceToSegment(shape[i], shape[(i + 1) % shape.length], p));
  return least;
}

export type Side = { a: Point; b: Point; /** Null where the room is open. */ wall: string | null };

/** All sides of a room and of what stands in it. */
export const sidesOf = ({ faces, open }: Space): Side[] => [...faces.map(({ a, b, id }) => ({ a, b, wall: id })), ...open.map(({ a, b }) => ({ a, b, wall: null }))];

/** Whether all of a shape is in a room, so far from its walls. `own` is the wall it is on, which it may touch. */
export function isWithin(space: Space, sides: readonly Side[], shape: Shape, margin: number, own?: string | null) {
  if (!isIn(space, middleOf(shape))) return false;
  return sides.every(({ a, b, wall }) => gapBetween(shape, [a, b]) >= (wall === null || wall === own ? 0 : margin) - SLACK);
}

/** Straight ahead from a place, to where the room ends. */
export function aheadOf(sides: readonly Side[], { at, turn }: Spot) {
  const [right, front] = [rightOf(turn), frontOf(turn)];
  let least = Infinity;
  for (const { a, b } of sides) {
    const [s, t] = [dot2(minus(a, at), right), dot2(minus(b, at), right)];
    if (Math.min(s, t) > 0 || Math.max(s, t) <= 0) continue;
    const [near, far] = [dot2(minus(a, at), front), dot2(minus(b, at), front)];
    const depth = near + ((far - near) * s) / (s - t);
    if (depth > 0.01 && depth < least) least = depth;
  }
  return least;
}
