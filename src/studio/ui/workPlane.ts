/** Light at table height across a room, the number most lighting guides are written around. */
import { pickSurface } from "../engine/picking";
import type { StudioEngine } from "../engine/studioEngine";
import type { StudioDocument } from "../model/types";
import { feet } from "../model/units";
import { boundsOf } from "../plan/geometry";
import type { Point } from "../plan/types";
import { isIn, shellOf, type Space } from "../scene/shell";

export type PlaneReading = { average: number; low: number; high: number };

/** With anything closer above it than this, a point is on a shelf or under the edge of a stair, where no table stands. */
const HEADROOM = feet(1);

/** Points of a room at most half a metre apart, half a step in from its walls. */
export function planePoints({ room, view }: Pick<StudioDocument, "room" | "view">, space: Space = shellOf(room).spaces[0]): Float32Array {
  const { left, right, top, bottom } = boundsOf(space.outline);
  const columns = Math.max(2, Math.ceil((right - left) / 0.5));
  const rows = Math.max(2, Math.ceil((bottom - top) / 0.5));
  const points: number[] = [];
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < columns; i += 1) {
      const at: Point = [left + ((i + 0.5) / columns) * (right - left), top + ((j + 0.5) / rows) * (bottom - top)];
      if (isIn(space, at)) points.push(at[0], view.workPlane, at[1]);
    }
  }
  return Float32Array.from(points);
}

/** Points inside cabinets and sofas read zero; they aren't part of the plane. */
export function summarize(lux: ArrayLike<number>): PlaneReading | null {
  const open = Array.from(lux).filter((value) => value > 0.05);
  if (open.length === 0) return null;
  return { average: open.reduce((sum, value) => sum + value, 0) / open.length, low: Math.min(...open), high: Math.max(...open) };
}

export async function readPlane(engine: StudioEngine, document: StudioDocument, space?: Space): Promise<PlaneReading | null> {
  const points = planePoints(document, space);
  const normals = new Float32Array(points.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  const lux = await engine.measure(points, normals);
  if (!lux) return null;
  // Walls and what stands on them count too while the view from outside hides them.
  const meshes = engine.pickables.map((mesh) => ({ ...mesh, visible: true }));
  return summarize(lux.map((value, i) => (pickSurface(meshes, [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]], [0, 1, 0], HEADROOM) ? 0 : value)));
}
