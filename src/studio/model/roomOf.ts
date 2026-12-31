/** Which room of a floor something is in. */
import type { LightSlot } from "../scene/types";
import { shellOf, spaceNear, type Space } from "../scene/shell";
import type { Element, Fixture, LinearRun, Room, Vec3 } from "./types";

export type Placed = Pick<Fixture, "position"> | Pick<LinearRun | LightSlot, "start" | "end"> | Pick<Element, "wall" | "x" | "z">;

const middleOf = (start: Vec3, end: Vec3): [number, number] => [(start[0] + end[0]) / 2, (start[2] + end[2]) / 2];

/** For things in a doorway or in a wall, the room they are nearest to. */
export function roomOf(room: Room, item: Placed): Space {
  if ("position" in item) return spaceNear(room, item.position[0], item.position[2]);
  if ("start" in item) return spaceNear(room, ...middleOf(item.start, item.end));
  const { spaces, faces } = shellOf(room);
  const face = item.wall ? faces.get(item.wall) : undefined;
  return (face && spaces.find(({ id }) => id === face.spaceId)) ?? spaceNear(room, item.x, item.z);
}
