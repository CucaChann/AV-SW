/**
 * Cuts real openings for recessed fixtures. The app hides ceiling pixels with a
 * shader; other programs need a hole in the mesh, or the trims are buried.
 */
import type { MeshData } from "../scene/meshBuilder";

export type CeilingHole = {
  x: number;
  y: number;
  z: number;
  /** Half its width. */
  radius: number;
  square: boolean;
  /** Which way it faces, seen from above; its long side runs across that. */
  turn: number;
  /** How much longer than wide a square-edged one is, to both sides. */
  long?: number;
};

/** From the middle of a hole to its farthest edge. */
export const reachOfHole = ({ radius, square, long = 0 }: CeilingHole) => (square ? Math.hypot(radius + long, radius) : radius);

/** Position, normal and texture coordinates in one row, so they are cut together. */
type Corner = number[];
type Point2 = [number, number];

const ROUND_SIDES = 32;
/** A hole belongs to a surface no further away than this. */
const REACH = 0.03;

/** Outline of a hole seen from above, always turning the same way. */
export function holeOutline(hole: CeilingHole): Point2[] {
  if (!hole.square) {
    return Array.from({ length: ROUND_SIDES }, (_, i): Point2 => {
      const angle = (i / ROUND_SIDES) * 2 * Math.PI;
      return [hole.x + Math.cos(angle) * hole.radius, hole.z + Math.sin(angle) * hole.radius];
    });
  }
  const cos = Math.cos(hole.turn);
  const sin = Math.sin(hole.turn);
  const [x, z] = [hole.radius + (hole.long ?? 0), hole.radius];
  const corners: Point2[] = [[x, z], [-x, z], [-x, -z], [x, -z]];
  return corners.map(([a, b]): Point2 => [hole.x + a * cos + b * sin, hole.z - a * sin + b * cos]);
}

/** Splits a convex polygon by a line; `side` is positive on the kept half. */
function split(polygon: Corner[], side: (corner: Corner) => number): { inside: Corner[]; outside: Corner[] } {
  const inside: Corner[] = [];
  const outside: Corner[] = [];
  polygon.forEach((corner, i) => {
    const next = polygon[(i + 1) % polygon.length];
    const a = side(corner);
    const b = side(next);
    (a >= 0 ? inside : outside).push(corner);
    if (a >= 0 !== b >= 0) {
      const t = a / (a - b);
      const cut = corner.map((value, k) => value + (next[k] - value) * t);
      inside.push(cut);
      outside.push(cut);
    }
  });
  return { inside, outside };
}

/** The mesh with every hole that lies in it cut out; the same object when nothing changes. */
export function cutHoles<T extends MeshData>(mesh: T, holes: CeilingHole[]): T {
  if (holes.length === 0) return mesh;
  const outlines = holes.map((hole) => ({ hole, points: holeOutline(hole), reach: reachOfHole(hole) }));
  const corner = (index: number): Corner => [
    ...mesh.positions.subarray(index * 3, index * 3 + 3),
    ...mesh.normals.subarray(index * 3, index * 3 + 3),
    ...mesh.uvs.subarray(index * 2, index * 2 + 2),
  ];
  const kept: number[] = [];
  const added: Corner[] = [];
  const count = mesh.positions.length / 3;
  let changed = false;

  for (let i = 0; i < mesh.indices.length; i += 3) {
    const triangle = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
    const xs = triangle.map((v) => mesh.positions[v * 3]);
    const ys = triangle.map((v) => mesh.positions[v * 3 + 1]);
    const zs = triangle.map((v) => mesh.positions[v * 3 + 2]);
    const level = Math.abs(mesh.normals[triangle[0] * 3 + 1]) > 0.7;
    const touching = level
      ? outlines.filter(
          ({ hole, reach }) =>
            Math.abs((ys[0] + ys[1] + ys[2]) / 3 - hole.y) < REACH &&
            Math.min(...xs) < hole.x + reach &&
            Math.max(...xs) > hole.x - reach &&
            Math.min(...zs) < hole.z + reach &&
            Math.max(...zs) > hole.z - reach,
        )
      : [];
    if (touching.length === 0) {
      kept.push(...triangle);
      continue;
    }
    let pieces: Corner[][] = [triangle.map(corner)];
    for (const { points } of touching) {
      pieces = pieces.flatMap((piece) => {
        // Peel off what lies outside each edge; what is left over lies in the hole.
        const outside: Corner[][] = [];
        let rest = piece;
        for (let k = 0; k < points.length && rest.length >= 3; k += 1) {
          const [ax, az] = points[k];
          const [bx, bz] = points[(k + 1) % points.length];
          const halves = split(rest, (c) => (bx - ax) * (c[2] - az) - (bz - az) * (c[0] - ax));
          if (halves.outside.length >= 3) outside.push(halves.outside);
          rest = halves.inside;
        }
        // Nothing fell in the hole, so there is no reason to keep the pieces apart.
        return rest.length >= 3 ? outside : [piece];
      });
    }
    changed = true;
    for (const piece of pieces) {
      const first = count + added.length;
      added.push(...piece);
      for (let k = 1; k < piece.length - 1; k += 1) kept.push(first, first + k, first + k + 1);
    }
  }
  if (!changed) return mesh;

  const grow = (source: Float32Array, width: number, offset: number) => {
    const result = new Float32Array(source.length + added.length * width);
    result.set(source);
    added.forEach((values, i) => result.set(values.slice(offset, offset + width), source.length + i * width));
    return result;
  };
  return {
    ...mesh,
    positions: grow(mesh.positions, 3, 0),
    normals: grow(mesh.normals, 3, 3),
    uvs: grow(mesh.uvs, 2, 6),
    indices: Uint32Array.from(kept),
  };
}
