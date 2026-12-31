/**
 * Finds pieces that go through each other, through a rug, or through the floor,
 * the walls and the ceiling. Things that only touch are fine: a vase stands on
 * its table, and a bookcase against the wall.
 */
import { buildBvh, isBlocked, type Bvh } from "../light/bvh";
import type { Vec3 } from "../model/types";

export type Solid = { id: string; positions: Float32Array; indices: Uint32Array };

/** Two solids that go through each other, and how far one has to move until they only touch, metres. */
export type Clip = { a: string; b: string; depth: number; at: Vec3 };

/** Up to this much is contact and rounding. */
const CONTACT = 0.0025;
/** Distances to try, from a deep scratch to standing right in each other. */
const DEPTHS = [CONTACT, 0.005, 0.01, 0.02, 0.04, 0.08, 0.16, 0.32];
const WAYS: readonly Vec3[] = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

type Prepared = Solid & { bvh: Bvh; min: Vec3; max: Vec3; edges: Uint32Array };

function prepare(solid: Solid): Prepared {
  const { positions, indices } = solid;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 1) {
    const axis = i % 3;
    min[axis] = Math.min(min[axis], positions[i]);
    max[axis] = Math.max(max[axis], positions[i]);
  }
  // Every edge once: neighbors share theirs.
  const seen = new Set<number>();
  const edges: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    for (const [a, b] of [[indices[i], indices[i + 1]], [indices[i + 1], indices[i + 2]], [indices[i + 2], indices[i]]]) {
      const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(a, b);
    }
  }
  return { ...solid, bvh: buildBvh(positions, indices), min, max, edges: new Uint32Array(edges) };
}

/** Where an edge of `a`, moved by `by`, goes through a face of `b`. */
function crossing(a: Prepared, b: Prepared, by: Vec3): Vec3 | null {
  const { positions: p, edges } = a;
  const low = b.min.map((value, i) => value - by[i]);
  const high = b.max.map((value, i) => value - by[i]);
  for (let i = 0; i < edges.length; i += 2) {
    const [s, e] = [edges[i] * 3, edges[i + 1] * 3];
    if (Math.max(p[s], p[e]) < low[0] || Math.min(p[s], p[e]) > high[0]) continue;
    if (Math.max(p[s + 1], p[e + 1]) < low[1] || Math.min(p[s + 1], p[e + 1]) > high[1]) continue;
    if (Math.max(p[s + 2], p[e + 2]) < low[2] || Math.min(p[s + 2], p[e + 2]) > high[2]) continue;
    if (isBlocked(b.bvh, p[s] + by[0], p[s + 1] + by[1], p[s + 2] + by[2], p[e] + by[0], p[e + 1] + by[1], p[e + 2] + by[2])) {
      return [(p[s] + p[e]) / 2 + by[0], (p[s + 1] + p[e + 1]) / 2 + by[1], (p[s + 2] + p[e + 2]) / 2 + by[2]];
    }
  }
  return null;
}

const NOWHERE: Vec3 = [0, 0, 0];
const through = (a: Prepared, b: Prepared, by: Vec3 = NOWHERE) => crossing(a, b, by) ?? crossing(b, a, [-by[0], -by[1], -by[2]]);

/** Every pair that goes through each other, worst first. `ignore` leaves out pairs that are meant to. */
export function findClips(solids: Solid[], ignore: (a: string, b: string) => boolean = () => false): Clip[] {
  const ready = solids.filter(({ indices }) => indices.length > 0).map(prepare);
  const clips: Clip[] = [];
  ready.forEach((a, i) => {
    for (const b of ready.slice(i + 1)) {
      if (a.min.some((value, axis) => value > b.max[axis] - CONTACT || b.min[axis] > a.max[axis] - CONTACT) || ignore(a.id, b.id)) continue;
      const at = through(a, b);
      if (!at) continue;
      const depth = DEPTHS.find((step) => WAYS.some((way) => !through(a, b, [way[0] * step, way[1] * step, way[2] * step]))) ?? Infinity;
      if (depth > CONTACT) clips.push({ a: a.id, b: b.id, depth, at });
    }
  });
  return clips.sort((one, two) => two.depth - one.depth);
}
