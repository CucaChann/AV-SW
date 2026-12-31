/** Coordinate frames for walls and placed elements. */
import type { Element, Room, Vec3, WallId } from "../model/types";
import { distanceToSegment, dot2, minus } from "../plan/geometry";
import type { Frame } from "./meshBuilder";
import { ceilingOver, shellOf, spaceNear, topOf, type Face } from "./shell";

/** The wall with this name. A piece whose wall is gone gets the first one, until it is hung somewhere else. */
export function faceOf(room: Room, wall: WallId): Face {
  const { faces } = shellOf(room);
  return faces.get(wall) ?? [...faces.values()][0];
}

export function wallLength(room: Room, wall: WallId) {
  return faceOf(room, wall).length;
}

/** Highest point of a wall: up to the slab when the ceiling panel floats. */
export function wallHeight(room: Room, wall?: WallId | null) {
  return wall ? faceOf(room, wall).height : topOf(room);
}

/** Highest ceiling plane anywhere. */
export function roomTop(room: Room) {
  return Math.max(...shellOf(room).spaces.map((space) => (space.ceiling.type === "tray" ? space.height + space.ceiling.rise : topOf(space))));
}

/**
 * Frame of a wall seen from inside: x to the right, y up, z into the room. The
 * origin is on the floor at `along` from the wall's centre.
 */
export function wallFrame(room: Room, wall: WallId, along = 0): Frame {
  return faceFrame(faceOf(room, wall), along);
}

export function faceFrame({ a, b, right, normal }: Face, along = 0): Frame {
  return {
    origin: [(a[0] + b[0]) / 2 + right[0] * along, 0, (a[1] + b[1]) / 2 + right[1] * along],
    x: [right[0], 0, right[1]],
    y: [0, 1, 0],
    z: [normal[0], 0, normal[1]],
  };
}

/** Unit vector from a wall into the room. */
export function wallNormal(room: Room, wall: WallId): Vec3 {
  const [x, z] = faceOf(room, wall).normal;
  return [x, 0, z];
}

/** Which way the windows of a wall look, in whole degrees clockwise from the top of the plan. */
export function glassHeading(room: Room, wall: WallId) {
  const [x, , z] = wallNormal(room, wall);
  return Math.round(headingOf([-x, 0, -z])) % 360;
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

const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

/** 225 -> "southwest". */
export const compassName = (heading: number) => COMPASS[Math.round((((heading % 360) + 360) % 360) / 45) % 8];

export function headingToVector(headingDeg: number): Vec3 {
  const angle = (headingDeg * Math.PI) / 180;
  return [Math.sin(angle), 0, -Math.cos(angle)];
}

/** Closest wall to a point in its room, with the distance to it and the position along it. */
export function nearestWall(room: Room, x: number, z: number): { wall: WallId; distance: number; along: number } {
  const candidates = spaceNear(room, x, z).faces.map(({ id, a, b, right, normal, length }) => {
    const from = minus([x, z], a);
    return { wall: id, distance: dot2(from, normal), along: dot2(from, right) - length / 2, gap: distanceToSegment(a, b, [x, z]) };
  });
  // Beyond a corner two walls are equally near: the one that the point is farther behind.
  const { wall, distance, along } = candidates.reduce((best, item) => (item.gap < best.gap - 1e-9 || (item.gap < best.gap + 1e-9 && item.distance < best.distance) ? item : best));
  return { wall, distance, along };
}

/** The wall something hangs on, by where it is and the way it faces. Null for what faces up or down. */
export function wallBehind(room: Room, [x, , z]: Vec3, normal: Vec3): WallId | null {
  if (Math.hypot(normal[0], normal[2]) < 0.4) return null;
  const facing = spaceNear(room, x, z).faces.filter((face) => face.normal[0] * normal[0] + face.normal[1] * normal[2] > 0.7);
  const gaps = facing.map(({ id, a, b }) => ({ id, gap: distanceToSegment(a, b, [x, z]) }));
  return gaps.sort((one, two) => one.gap - two.gap)[0]?.id ?? null;
}

/** Height of the ceiling plane above a floor position. */
export function ceilingHeightAt(room: Room, x: number, z: number) {
  return ceilingOver(spaceNear(room, x, z), x, z);
}
