/** What a single light does where it lands: the numbers on a maker's cone-of-light chart. */
import { aimedAt, type Aimed } from "../light/aiming";
import type { PlacedFixture } from "../light/assemble";
import { dot } from "../light/lights";
import type { Room, Vec3 } from "../model/types";
import { sampleTable } from "../photometry/distribution";
import type { MeshOwner } from "../scene/types";
import { beamWidth } from "./spacing";

export type Landing = {
  /** Null on a piece that is in the way, such as a table. */
  surface: Aimed["surface"] | null;
  /** From the light along its aim, metres. */
  distance: number;
  /** At the middle of the beam, from this light alone at full output. */
  lux: number;
  /** Across the beam where it reaches half brightness, metres. */
  width: number;
};

/** What the aim meets in the room as it is built. */
type Hit = { point: Vec3; normal: Vec3; owner: MeshOwner };

const sideOf = ({ normal: [, up], owner }: Hit): Landing["surface"] => (owner.kind === "element" ? null : up > 0.7 ? "floor" : up < -0.7 ? "ceiling" : "wall");

/** Follows the aim to what it meets first; without a `hit` that is the first side of the empty room. Null for light without a beam to follow. */
export function landing(room: Room, { product, position, axis }: Pick<PlacedFixture, "product" | "position" | "axis">, hit: Hit | null = null): Landing | null {
  if (product.beamDeg === null || product.lumens <= 0) return null;
  const { point, surface, normal } = hit ? { ...hit, surface: sideOf(hit) } : aimedAt(room, position, axis);
  const distance = Math.hypot(point[0] - position[0], point[1] - position[1], point[2] - position[2]);
  if (distance < 0.05) return null;
  const intensity = sampleTable(product.table, 0, 0);
  // Some files are of lights that only shine up or to the side: nothing lands where they are aimed.
  if (intensity < product.table.peak * 0.02) return null;
  return {
    surface,
    distance,
    lux: (intensity * product.lumens * Math.abs(dot(axis, normal))) / distance ** 2,
    width: beamWidth(distance, product.beamDeg),
  };
}
