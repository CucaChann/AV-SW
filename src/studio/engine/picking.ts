/** Finds what is under the pointer. */
import type { Vec3 } from "../model/types";
import { buildBvh, closestHit, HIT, type Bvh } from "../light/bvh";
import type { MeshOwner } from "../scene/types";

export type Pickable = {
  id: string;
  owner: MeshOwner;
  finish: string | null;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  visible: boolean;
};

export type SurfaceHit = {
  id: string;
  owner: MeshOwner;
  finish: string | null;
  point: Vec3;
  normal: Vec3;
  distance: number;
  /** Corners of the triangle that was hit and their weights, for reading values at the point. */
  vertices: Vec3;
  weights: Vec3;
};

type Entry = { bvh: Bvh; low: Vec3; high: Vec3 };

const entries = new WeakMap<Float32Array, Entry>();

function entryOf(mesh: Pickable): Entry {
  let entry = entries.get(mesh.positions);
  if (!entry) {
    const low: Vec3 = [Infinity, Infinity, Infinity];
    const high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i += 1) {
      const axis = i % 3;
      low[axis] = Math.min(low[axis], mesh.positions[i]);
      high[axis] = Math.max(high[axis], mesh.positions[i]);
    }
    entry = { bvh: buildBvh(mesh.positions, mesh.indices), low, high };
    entries.set(mesh.positions, entry);
  }
  return entry;
}

function meetsBox(origin: Vec3, direction: Vec3, low: Vec3, high: Vec3, limit: number) {
  let near = 0;
  let far = limit;
  for (let axis = 0; axis < 3; axis += 1) {
    const inverse = 1 / direction[axis];
    let t0 = (low[axis] - 1e-4 - origin[axis]) * inverse;
    let t1 = (high[axis] + 1e-4 - origin[axis]) * inverse;
    if (t0 > t1) [t0, t1] = [t1, t0];
    near = Math.max(near, t0);
    far = Math.min(far, t1);
    if (near > far) return false;
  }
  return true;
}

/** First visible surface along a ray. Surfaces facing away are looked through, as they are drawn. */
export function pickSurface(meshes: Pickable[], origin: Vec3, direction: Vec3, limit = Infinity): SurfaceHit | null {
  let best: SurfaceHit | null = null;
  for (const mesh of meshes) {
    if (!mesh.visible || mesh.indices.length === 0) continue;
    const { bvh, low, high } = entryOf(mesh);
    let from = 0;
    // A few steps through back faces before giving up on this mesh.
    for (let step = 0; step < 6; step += 1) {
      const reach = Math.min(limit, best?.distance ?? Infinity) - from;
      if (reach <= 0) break;
      const start: Vec3 = [origin[0] + direction[0] * from, origin[1] + direction[1] * from, origin[2] + direction[2] * from];
      if (!meetsBox(start, direction, low, high, reach)) break;
      if (!closestHit(bvh, start[0], start[1], start[2], direction[0], direction[1], direction[2], reach)) break;
      const { triangle, distance, u, v } = HIT;
      const vertices = [0, 1, 2].map((k) => mesh.indices[triangle * 3 + k]) as Vec3;
      const at = vertices.map((index) => index * 3);
      const normal = [0, 1, 2].map(
        (axis) => mesh.normals[at[0] + axis] * (1 - u - v) + mesh.normals[at[1] + axis] * u + mesh.normals[at[2] + axis] * v,
      ) as Vec3;
      const total = from + distance;
      if (normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2] < 0) {
        const l = Math.hypot(...normal) || 1;
        best = {
          id: mesh.id,
          owner: mesh.owner,
          finish: mesh.finish,
          point: [origin[0] + direction[0] * total, origin[1] + direction[1] * total, origin[2] + direction[2] * total],
          normal: [normal[0] / l, normal[1] / l, normal[2] / l],
          distance: total,
          vertices,
          weights: [1 - u - v, u, v],
        };
        break;
      }
      from = total + 1e-3;
    }
  }
  return best;
}
