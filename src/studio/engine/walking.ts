/** Where a person can walk: anywhere a step away from the walls, and through doorways. */
import type { Room } from "../model/types";
import { along, distance, distanceToSegment } from "../plan/geometry";
import type { Point } from "../plan/types";
import { faceFrame } from "../scene/frames";
import { isIn, shellOf, spaceNear } from "../scene/shell";
import type { Opening } from "../scene/types";

/** Closest that eyes get to a wall, and how far they stay off a door frame, metres. */
const REACH = 0.25;
const SHOULDER = 0.16;

type Doorway = { middle: Point; right: Point; normal: Point; half: number; depth: number };

export class Paths {
  private readonly doorways: Doorway[];

  /** Only openings with a depth lead somewhere. */
  constructor(
    private readonly room: Room,
    openings: readonly Opening[],
  ) {
    const { faces } = shellOf(room);
    this.doorways = openings.flatMap(({ wall, u0, u1, v0, depth }) => {
      const face = faces.get(wall);
      if (!face || !depth || v0 > 0.05) return [];
      const { origin } = faceFrame(face, (u0 + u1) / 2);
      return [{ middle: [origin[0], origin[2]], right: face.right, normal: face.normal, half: Math.max(0.05, (u1 - u0) / 2 - SHOULDER), depth }];
    });
  }

  private isFree(at: Point) {
    const inDoorway = this.doorways.some(({ middle, right, normal, half, depth }) => {
      const [x, z] = [at[0] - middle[0], at[1] - middle[1]];
      const off = x * normal[0] + z * normal[1];
      return Math.abs(x * right[0] + z * right[1]) <= half && off <= REACH + 0.02 && off >= -depth - REACH - 0.02;
    });
    if (inDoorway) return true;
    const space = shellOf(this.room).spaces.find((one) => isIn(one, at));
    return space !== undefined && space.faces.every(({ a, b }) => distanceToSegment(a, b, at) >= REACH - 1e-6);
  }

  /** Where a step ends. One that leads into a wall goes along it instead. */
  step(from: Point, to: Point): Point {
    if (this.isFree(to)) return to;
    const beside = this.nearest(to);
    // Farther away than the step was long, it is behind the wall. Whoever starts inside of one may leave it, though.
    return distance(from, beside) <= distance(from, to) + 1e-6 || !this.isFree(from) ? beside : from;
  }

  /** The closest place to stand. */
  nearest(at: Point): Point {
    if (this.isFree(at)) return at;
    const space = spaceNear(this.room, ...at);
    let place = at;
    // Away from the closest wall, then from the one that is closest there, and so on.
    for (let i = 0; i < 12; i += 1) {
      let closest = { at: space.middle, away: space.faces[0]?.normal ?? [0, 1], gap: Infinity };
      for (const { a, b, length, right, normal } of space.faces) {
        const on = along(a, right, Math.min(length, Math.max(0, (place[0] - a[0]) * right[0] + (place[1] - a[1]) * right[1])));
        const gap = distance(place, on);
        if (gap < closest.gap) closest = { at: on, away: normal, gap };
      }
      const { at: on, away, gap } = closest;
      const side = isIn(space, place) ? 1 : -1;
      const direction: Point = gap > 1e-6 ? [((place[0] - on[0]) / gap) * side, ((place[1] - on[1]) / gap) * side] : away;
      place = along(on, direction, REACH + 0.001);
      if (this.isFree(place)) return place;
    }
    return space.middle;
  }
}
