/** Closes the hairline gaps between walls, floor and ceiling. */
import type { MeshData } from "../scene/meshBuilder";

const OVERLAP = 0.003;

/**
 * Positions with the outer edges pushed out a few millimetres, for drawing only.
 *
 * Walls and ceilings are divided into different grids, so along their shared
 * edge the rounding differs and single background pixels show through. The
 * light keeps using the exact geometry.
 */
export function overlapEdges({ positions, normals }: Pick<MeshData, "positions" | "normals">) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  positions.forEach((value, i) => {
    const axis = i % 3;
    low[axis] = Math.min(low[axis], value);
    high[axis] = Math.max(high[axis], value);
  });
  return positions.map((value, i) => {
    const axis = i % 3;
    // Along the normal the surface has to stay where it is.
    if (Math.abs(normals[i]) > 0.01 || high[axis] - low[axis] < OVERLAP) return value;
    if (value < low[axis] + 1e-4) return value - OVERLAP;
    if (value > high[axis] - 1e-4) return value + OVERLAP;
    return value;
  });
}
