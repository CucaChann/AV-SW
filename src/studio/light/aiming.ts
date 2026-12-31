/** Aiming math: which tilt and heading point a fixture at a target. */
import type { Vec3 } from "../model/types";
import { headingOf } from "../scene/frames";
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

/** Where a fixture's axis meets the first surface of the empty room box. */
export function aimPoint(position: Vec3, axis: Vec3, size: { width: number; depth: number; top: number }): Vec3 {
  let reach = 20;
  const limit = (p: number, d: number, low: number, high: number) => {
    if (d > 1e-6) reach = Math.min(reach, (high - p) / d);
    else if (d < -1e-6) reach = Math.min(reach, (low - p) / d);
  };
  limit(position[0], axis[0], -size.width / 2, size.width / 2);
  limit(position[1], axis[1], 0, size.top);
  limit(position[2], axis[2], -size.depth / 2, size.depth / 2);
  const t = Math.max(0, reach);
  return [position[0] + axis[0] * t, position[1] + axis[1] * t, position[2] + axis[2] * t];
}
