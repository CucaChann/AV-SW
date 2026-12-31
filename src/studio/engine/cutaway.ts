/** What is left out of the picture while the camera looks into a home from outside or from above. */
import type { Room, Vec3, WallId } from "../model/types";
import { isInside } from "../plan/geometry";
import { shellOf, spaceAt } from "../scene/shell";

/** What goes together: a wall with all that hangs on it, or everything overhead. */
export type HideGroup = WallId | "ceiling";

export type Cutaway = {
  /** The camera isn't in any room. */
  outside: boolean;
  hides(group: HideGroup | undefined): boolean;
};

const NOTHING_HIDDEN: Cutaway = { outside: false, hides: () => false };

export function cutawayFrom(room: Room, [x, y, z]: Vec3): Cutaway {
  const { spaces, faces, around } = shellOf(room);
  const space = spaceAt(room, x, z);
  // In a doorway the camera is in a wall, and still at home.
  const overhead = space?.height ?? Math.min(...spaces.map(({ height }) => height));
  const above = y > overhead;
  if (!above && (space || around.some((loop) => isInside(loop, [x, z])))) return NOTHING_HIDDEN;
  const known = new Map<HideGroup, boolean>([["ceiling", above]]);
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
