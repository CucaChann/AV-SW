/** Light at table height across the room, the number most lighting guides are written around. */
import type { StudioEngine } from "../engine/studioEngine";
import type { StudioDocument } from "../model/types";

export type PlaneReading = { average: number; low: number; high: number };

/** Points at most half a metre apart, half a step in from the walls. */
export function planePoints({ room, view }: Pick<StudioDocument, "room" | "view">): Float32Array {
  const columns = Math.max(2, Math.ceil(room.width / 0.5));
  const rows = Math.max(2, Math.ceil(room.depth / 0.5));
  const points = new Float32Array(columns * rows * 3);
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < columns; i += 1) {
      points.set([((i + 0.5) / columns - 0.5) * room.width, view.workPlane, ((j + 0.5) / rows - 0.5) * room.depth], (j * columns + i) * 3);
    }
  }
  return points;
}

/** Points inside cabinets and sofas read zero; they aren't part of the plane. */
export function summarize(lux: ArrayLike<number>): PlaneReading | null {
  const open = Array.from(lux).filter((value) => value > 0.05);
  if (open.length === 0) return null;
  return { average: open.reduce((sum, value) => sum + value, 0) / open.length, low: Math.min(...open), high: Math.max(...open) };
}

export async function readPlane(engine: StudioEngine, document: StudioDocument): Promise<PlaneReading | null> {
  const points = planePoints(document);
  const normals = new Float32Array(points.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  const lux = await engine.measure(points, normals);
  return lux && summarize(lux);
}
