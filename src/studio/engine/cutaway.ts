/** What is left out of the picture while the camera looks into a home from outside or from above. */
import type { PlacedRun } from "../light/assemble";
import type { Element, Room, Vec3, WallId } from "../model/types";
import { dot2, isInside, minus } from "../plan/geometry";
import { faceOf, wallBehind } from "../scene/frames";
import { shellOf, spaceAt } from "../scene/shell";

/** What goes together: a wall with all that hangs on it, everything overhead, or the outer walls that belong to the view from a window. */
export type HideGroup = WallId | "ceiling" | "facade";

export type Cutaway = {
  /** The camera isn't in any room. */
  outside: boolean;
  hides(group: HideGroup | undefined): boolean;
};

const NOTHING_HIDDEN: Cutaway = { outside: false, hides: () => false };
/** From straight above every wall is only a line, which covers nothing. */
const PLAN_VIEW: Cutaway = { outside: true, hides: (group) => group === "ceiling" || group === "facade" };
/** A light that was drawn by hand is on a wall when it is no farther from it than this, metres. */
const ON_WALL = 0.05;

export function cutawayFrom(room: Room, [x, y, z]: Vec3, planView = false): Cutaway {
  if (planView) return PLAN_VIEW;
  const { spaces, faces, around } = shellOf(room);
  const space = spaceAt(room, x, z);
  // In a doorway the camera is in a wall, and still at home.
  const overhead = space?.height ?? Math.min(...spaces.map(({ height }) => height));
  const above = y > overhead;
  if (!above && (space || around.some((loop) => isInside(loop, [x, z])))) return NOTHING_HIDDEN;
  const known = new Map<HideGroup, boolean>([["ceiling", above], ["facade", true]]);
  return {
    outside: true,
    hides(group) {
      if (group === undefined) return false;
      let hidden = known.get(group);
      if (hidden === undefined) {
        const face = faces.get(group);
        // From behind.
        hidden = face !== undefined && (x - face.a[0]) * face.normal[0] + (z - face.a[1]) * face.normal[1] < 0;
        known.set(group, hidden);
      }
      return hidden;
    },
  };
}

/** The wall that linear light goes with: the one its millwork is on, or that it was drawn on. In the ceiling it stays to be seen from above, as downlights do. */
export function wallOfRun(room: Room, elements: readonly Element[], { slot, run }: Pick<PlacedRun, "slot" | "run">): WallId | null {
  if (slot) return elements.find(({ id }) => id === slot.ownerId)?.wall ?? null;
  const middle = run.start.map((value, i) => (value + run.end[i]) / 2) as Vec3;
  const wall = wallBehind(room, middle, run.normal);
  if (!wall) return null;
  const { a, normal } = faceOf(room, wall);
  return Math.abs(dot2(minus([middle[0], middle[2]], a), normal)) < ON_WALL ? wall : null;
}
