/** Which room of a floor something is in, and what it sees of it. */
import type { Element, Fixture, LinearRun, Room, Vec3 } from "../model/types";
import { finishOf, shellOf, spaceNear, type Space } from "./shell";
import type { LightSlot, MeshOwner } from "./types";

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

/** Tells the room of each part of a scene by its owner; empty when that is gone. */
export function roomsOfParts(room: Room, elements: readonly Element[]) {
  const { faces } = shellOf(room);
  const rooms = new Map(elements.map((element) => [element.id, roomOf(room, element).id]));
  return ({ kind, id }: MeshOwner) => (kind === "element" ? (rooms.get(id) ?? "") : (faces.get(id)?.spaceId ?? id.replace(/^(floor|ceiling)\/?/, "")));
}

const seen = new WeakMap<Space, Room>();

/** The room as something in it sees it: with the height, the ceiling and the floor of its own part of a home. */
export function roomAround(room: Room, item: Placed): Room {
  const space = roomOf(room, item);
  if (!space.id) return room;
  const known = seen.get(space);
  if (known) return known;
  const { id, height, ceiling } = space;
  const own: Room = { ...room, height, ceiling, finishes: { ...room.finishes, floor: finishOf(room, `floor/${id}`), ceiling: finishOf(room, `ceiling/${id}`) } };
  seen.set(space, own);
  return own;
}
