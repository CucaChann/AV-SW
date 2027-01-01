/** In which order light is calculated: first for the rooms that the camera sees, then for those around them. */
import type { Light } from "../light/lights";
import type { Room } from "../model/types";
import { spaceNear } from "../scene/shell";
import type { Seen } from "./roomLight";

/** Zones that are off come after everything that is on, meters farther. */
const OFF = 1000;
/** From the glass into the room, meters. */
const INSIDE = 0.3;

/** Where on the floor a light is. Null for the sun, which comes into every room. */
function placeOf(light: Light): [x: number, z: number] | null {
  switch (light.kind) {
    case "point":
      return [light.position[0], light.position[2]];
    case "line":
      return [(light.start[0] + light.end[0]) / 2, (light.start[2] + light.end[2]) / 2];
    case "ring":
      return [light.center[0], light.center[2]];
    case "area":
      return [light.center[0] + light.axis[0] * INSIDE, light.center[2] + light.axis[2] * INSIDE];
    case "sun":
      return null;
  }
}

/** Below 1 for what has to be in the first picture. `at` is where the camera is, or what it looks at from outside. */
export function urgencyOf(room: Room, light: Light, isOn: boolean, seen: Seen, at: readonly number[]): number {
  const wait = isOn ? 0 : OFF;
  const place = placeOf(light);
  if (!place || seen?.has(spaceNear(room, ...place).id)) return wait;
  return 1 + wait + Math.hypot(place[0] - at[0], place[1] - at[2]);
}
