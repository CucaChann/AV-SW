/** Coordinate frames for walls and placed elements. */
import type { Element, Room, Vec3, WallId } from "../model/types";
import type { Frame } from "./meshBuilder";

export function wallLength(room: Room, wall: WallId) {
  return wall === "north" || wall === "south" ? room.width : room.depth;
}

/** Highest point of the walls: up to the slab when the ceiling panel floats. */
export function wallHeight(room: Room) {
  return room.ceiling.type === "floating" ? room.height + room.ceiling.drop : room.height;
}

/** Highest ceiling plane anywhere in the room. */
export function roomTop(room: Room) {
  if (room.ceiling.type === "tray") return room.height + room.ceiling.rise;
  return wallHeight(room);
}

/**
 * Frame of a wall seen from inside: x to the right, y up, z into the room. The
 * origin is on the floor at `along` from the wall's centre.
 */
export function wallFrame(room: Room, wall: WallId, along = 0): Frame {
  const y: Vec3 = [0, 1, 0];
  switch (wall) {
    case "north":
      return { origin: [along, 0, -room.depth / 2], x: [1, 0, 0], y, z: [0, 0, 1] };
    case "south":
      return { origin: [-along, 0, room.depth / 2], x: [-1, 0, 0], y, z: [0, 0, -1] };
    case "east":
      return { origin: [room.width / 2, 0, along], x: [0, 0, 1], y, z: [-1, 0, 0] };
    case "west":
      return { origin: [-room.width / 2, 0, -along], x: [0, 0, -1], y, z: [1, 0, 0] };
  }
}

/** Unit vector from a wall into the room. */
export function wallNormal(wall: WallId): Vec3 {
  switch (wall) {
    case "north":
      return [0, 0, 1];
    case "south":
      return [0, 0, -1];
    case "east":
      return [-1, 0, 0];
    case "west":
      return [1, 0, 0];
  }
}

/** Upright, with z to the front. For what is on the ceiling, everything is below its origin. */
export function floorFrame(x: number, y: number, z: number, rotationDeg: number): Frame {
  const angle = (rotationDeg * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { origin: [x, y, z], x: [c, 0, -s], y: [0, 1, 0], z: [s, 0, c] };
}

export function elementFrame(room: Room, element: Element): Frame {
  if (element.wall) {
    const frame = wallFrame(room, element.wall, element.along);
    // Art on a chimney breast, or furniture standing off the wall.
    const off = element.params.offset > 0 ? element.params.offset : 0;
    return { ...frame, origin: [frame.origin[0] + frame.z[0] * off, element.elevation, frame.origin[2] + frame.z[2] * off] };
  }
  const y = element.ceiling ? ceilingHeightAt(room, element.x, element.z) : element.elevation;
  return floorFrame(element.x, y, element.z, element.rotation);
}

/** Compass heading (degrees, 0 = north, 90 = east) of a horizontal direction. */
export function headingOf(direction: Vec3) {
  return ((Math.atan2(direction[0], -direction[2]) * 180) / Math.PI + 360) % 360;
}

export function headingToVector(headingDeg: number): Vec3 {
  const angle = (headingDeg * Math.PI) / 180;
  return [Math.sin(angle), 0, -Math.cos(angle)];
}

/** Closest wall to a point, with the distance to it and the position along it. */
export function nearestWall(room: Room, x: number, z: number): { wall: WallId; distance: number; along: number } {
  const candidates: Array<{ wall: WallId; distance: number; along: number }> = [
    { wall: "north", distance: z + room.depth / 2, along: x },
    { wall: "south", distance: room.depth / 2 - z, along: -x },
    { wall: "east", distance: room.width / 2 - x, along: z },
    { wall: "west", distance: x + room.width / 2, along: -z },
  ];
  return candidates.reduce((best, item) => (item.distance < best.distance ? item : best));
}

/** Height of the ceiling plane above a floor position. */
export function ceilingHeightAt(room: Room, x: number, z: number) {
  const { ceiling } = room;
  const inset = Math.min(room.width / 2 - Math.abs(x), room.depth / 2 - Math.abs(z));
  if (ceiling.type === "tray") return inset >= ceiling.border ? room.height + ceiling.rise : room.height;
  if (ceiling.type === "floating") return inset >= ceiling.gap ? room.height : room.height + ceiling.drop;
  return room.height;
}
