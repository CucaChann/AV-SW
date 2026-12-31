/** Aiming math: which tilt and heading point a fixture at a target. */
import type { Room, Vec3 } from "../model/types";
import { wallAhead } from "../model/within";
import type { Point } from "../plan/types";
import { headingOf, wallNormal } from "../scene/frames";
import { spaceNear, topOf } from "../scene/shell";
import { jointOf, type PlacedFixture } from "./assemble";
import { cross, dot, normalize, perpendicular } from "./lights";

/** Tilt and heading that aim a fixture at `target`; the inverse of `fixtureAxes`. */
export function aimAt(position: Vec3, normal: Vec3, target: Vec3): { tilt: number; heading: number } {
  const n = normalize(normal);
  const toward: Vec3 = [target[0] - position[0], target[1] - position[1], target[2] - position[2]];
  if (Math.hypot(...toward) < 1e-6) return { tilt: 0, heading: 0 };
  const d = normalize(toward);
  const tilt = (Math.acos(Math.min(1, Math.max(-1, dot(d, n)))) * 180) / Math.PI;
  if (Math.abs(n[1]) > 0.7) {
    const heading = Math.hypot(d[0], d[2]) < 1e-6 ? 0 : headingOf([d[0], 0, d[2]]);
    return { tilt, heading };
  }
  // Same convention as fixtureAxes: 0 is straight down, clockwise seen from the room.
  const down = perpendicular(n, [0, -1, 0]);
  const side = cross(n, down);
  const heading = ((Math.atan2(dot(d, side), dot(d, down)) * 180) / Math.PI + 360) % 360;
  return { tilt, heading };
}

/** Tilt and heading that point a placed light at `target`. One on a wall bracket hangs down; its heading counts from straight away from the wall. */
export function aimFixture({ fixture, product, position }: Pick<PlacedFixture, "fixture" | "product" | "position">, target: Vec3): { tilt: number; heading: number } {
  if (product.option.form !== "wall-cylinder") return aimAt(jointOf(fixture, product) ?? position, fixture.normal, target);
  const { tilt, heading } = aimAt(position, [0, -1, 0], target);
  return { tilt, heading: (heading - headingOf(fixture.normal) + 360) % 360 };
}

export type Aimed = { point: Vec3; surface: "floor" | "wall" | "ceiling"; /** Which way that surface faces. */ normal: Vec3 };

/** What a fixture's axis meets first in the empty room it is in. */
export function aimedAt(room: Room, position: Vec3, axis: Vec3): Aimed {
  const [x, y, z] = position;
  const { height, ceiling } = spaceNear(room, x, z);
  const top = ceiling.type === "tray" ? height + ceiling.rise : topOf({ height, ceiling });
  const hits: Array<{ t: number } & Omit<Aimed, "point">> = [];
  if (axis[1] < -1e-6) hits.push({ t: y / -axis[1], surface: "floor", normal: [0, 1, 0] });
  if (axis[1] > 1e-6) hits.push({ t: (top - y) / axis[1], surface: "ceiling", normal: [0, -1, 0] });
  const ahead = wallAhead(room, [x, z], [axis[0], axis[2]]);
  if (ahead) hits.push({ t: ahead.distance, surface: "wall", normal: wallNormal(room, ahead.wall) });
  const first = hits.reduce<(typeof hits)[number] | null>((best, hit) => (best && best.t <= hit.t ? best : hit), null) ?? { t: 20, surface: "wall", normal: [-axis[0], -axis[1], -axis[2]] };
  const t = Math.min(20, Math.max(0, first.t));
  return { point: [x + axis[0] * t, y + axis[1] * t, z + axis[2] * t], surface: first.surface, normal: first.normal };
}

/**
 * Whether a run needs turning end for end so an asymmetric lens throws the
 * useful way: at the nearest wall from a ceiling or cabinet, but into the room
 * from a cove that shines up.
 */
export function needsFlip(room: Room, start: Vec3, end: Vec3, normal: Vec3): boolean {
  const along: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const long = Math.hypot(along[0], along[2]);
  if (Math.hypot(...along) < 1e-6) return false;
  const throws = cross(normalize(normal), normalize(along));
  // Only walls beside the run count; one across a room ends at two others. The side with the larger step east or south.
  const side: Point = long < 1e-6 ? [1, 0] : [-along[2] / long, along[0] / long];
  const across: Point = (Math.abs(side[0]) > Math.abs(side[1]) ? side[0] : side[1]) < 0 ? [-side[0], -side[1]] : side;
  const middle: Point = [(start[0] + end[0]) / 2, (start[2] + end[2]) / 2];
  const gap = (sign: 1 | -1) => wallAhead(room, middle, [across[0] * sign, across[1] * sign])?.distance ?? Infinity;
  const toWall = gap(-1) < gap(1) - 1e-6 ? -1 : 1;
  const wanted = normal[1] > 0.5 ? -toWall : toWall;
  return (throws[0] * across[0] + throws[2] * across[1]) * wanted < -1e-6;
}
