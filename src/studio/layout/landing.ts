/** What a single light does where it lands: the numbers on a maker's cone-of-light chart. */
import { aimPoint } from "../light/aiming";
import type { PlacedFixture } from "../light/assemble";
import type { Room } from "../model/types";
import { sampleTable } from "../photometry/distribution";
import { roomTop } from "../scene/frames";
import { beamWidth } from "./spacing";

export type Landing = {
  surface: "floor" | "wall" | "ceiling";
  /** From the light along its aim, metres. */
  distance: number;
  /** At the middle of the beam, from this light alone at full output. */
  lux: number;
  /** Across the beam where it reaches half brightness, metres. */
  width: number;
};

/** Follows the aim to the first side of the empty room. Null for light without a beam to follow. */
export function landing(room: Room, { product, position, axis }: Pick<PlacedFixture, "product" | "position" | "axis">): Landing | null {
  if (product.beamDeg === null || product.lumens <= 0) return null;
  const top = roomTop(room);
  const point = aimPoint(position, axis, { width: room.width, depth: room.depth, top });
  const distance = Math.hypot(point[0] - position[0], point[1] - position[1], point[2] - position[2]);
  if (distance < 0.05) return null;
  const surface = point[1] < 0.001 ? "floor" : point[1] > top - 0.001 ? "ceiling" : "wall";
  const intensity = sampleTable(product.table, 0, 0);
  // Some files are of lights that only shine up or to the side: nothing lands where they are aimed.
  if (intensity < product.table.peak * 0.02) return null;
  const across = Math.abs(Math.abs(point[0]) - room.width / 2) < 0.001 ? 0 : 2;
  const slant = Math.abs(surface === "wall" ? axis[across] : axis[1]);
  return {
    surface,
    distance,
    lux: (intensity * product.lumens * slant) / distance ** 2,
    width: beamWidth(distance, product.beamDeg),
  };
}
