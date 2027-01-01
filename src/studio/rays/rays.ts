/**
 * Casting rays at a room: with the WebAssembly kernel where the browser allows
 * it, and with the same steps in JavaScript where it doesn't (a strict content
 * policy, or a browser without SIMD).
 */
import { EDGE, kernelBytes, ROUNDING } from "./kernel";
import { LEAF_BYTES, NODE_BYTES, NODES_AT, type RayTree } from "./tree";

const NODE = NODE_BYTES / 4;
const LEAF = LEAF_BYTES / 4;

export type RayHit = {
  /** Index of the triangle in the mesh the tree was built from. */
  triangle: number;
  distance: number;
  /** How far from corner a toward b and toward c. */
  u: number;
  v: number;
};

export type Rays = {
  /** Which of the two versions this is. */
  engine: "wasm" | "javascript";
  /** Details of the last hit `closest` found. */
  hit: RayHit;
  /**
   * Finds the nearest triangle between two distances along a ray; false when
   * there is none. Triangles with any of the bits in `skip` don't count.
   */
  closest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, from: number, to: number, skip: number): boolean;
  /** True when a triangle lies between two distances along a ray. */
  blocked(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, from: number, to: number, skip: number): boolean;
  /** Gives the triangles other kinds than the tree was built with. */
  setKinds(kinds: Uint16Array): void;
};

/** Writes kinds into a tree's leaves. `ints` starts where the leaves do. */
function mark(ints: Int32Array, triangleAt: Int32Array, kinds: Uint16Array) {
  for (let place = 0; place < triangleAt.length; place += 1) {
    if (triangleAt[place] >= 0) ints[(place >> 2) * LEAF + 36 + (place & 3)] = kinds[triangleAt[place]];
  }
}

export function createRays(tree: RayTree, kind: "best" | "javascript" = "best"): Rays {
  return (kind === "best" ? wasmRays(tree) : null) ?? plainRays(tree);
}

let compiled: WebAssembly.Module | null | undefined;

/** The kernel, or null where the browser doesn't allow it. */
function kernel(): WebAssembly.Module | null {
  if (compiled === undefined) {
    try {
      compiled = new WebAssembly.Module(kernelBytes());
    } catch {
      compiled = null;
    }
  }
  return compiled;
}

export const hasKernel = () => kernel() !== null;

type Cast = (leaves: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, from: number, to: number, skip: number) => number;

function wasmRays({ data, leavesAt, triangleAt }: RayTree): Rays | null {
  const module = kernel();
  if (!module) return null;
  let floats: Float32Array;
  let ints: Int32Array;
  let closest: Cast;
  let blocked: Cast;
  try {
    const room = new WebAssembly.Memory({ initial: Math.ceil((NODES_AT + data.byteLength) / 65536) });
    const { exports } = new WebAssembly.Instance(module, { env: { memory: room } });
    new Uint8Array(room.buffer, NODES_AT).set(new Uint8Array(data));
    floats = new Float32Array(room.buffer, 0, 3);
    ints = new Int32Array(room.buffer, leavesAt);
    closest = exports.closest as Cast;
    blocked = exports.blocked as Cast;
  } catch {
    return null;
  }
  const hit: RayHit = { triangle: -1, distance: Infinity, u: 0, v: 0 };
  return {
    engine: "wasm",
    hit,
    closest(ox, oy, oz, dx, dy, dz, from, to, skip) {
      const place = closest(leavesAt, ox, oy, oz, dx, dy, dz, from, to, skip);
      if (place < 0) return false;
      hit.triangle = triangleAt[place];
      hit.distance = floats[0];
      hit.u = floats[1];
      hit.v = floats[2];
      return true;
    },
    blocked: (ox, oy, oz, dx, dy, dz, from, to, skip) => blocked(leavesAt, ox, oy, oz, dx, dy, dz, from, to, skip) !== 0,
    setKinds: (kinds) => mark(ints, triangleAt, kinds),
  };
}

function plainRays({ data, leavesAt, triangleAt }: RayTree): Rays {
  const floats = new Float32Array(data);
  const ints = new Int32Array(data);
  const leaves = (leavesAt - NODES_AT) / 4;
  const links = new Int32Array(384);
  const distances = new Float64Array(384);
  const hit: RayHit = { triangle: -1, distance: Infinity, u: 0, v: 0 };

  /** Both searches in one; `any` stops at the first triangle. */
  const cast = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, from: number, to: number, skip: number, any: boolean) => {
    // Adding 0 turns a negative zero into a plain one.
    const ix = 1 / (dx + 0);
    const iy = 1 / (dy + 0);
    const iz = 1 / (dz + 0);
    const nx = dx >= 0 ? 0 : 12;
    const ny = dy >= 0 ? 4 : 16;
    const nz = dz >= 0 ? 8 : 20;
    let best = to;
    let place = -1;
    let top = 0;
    let link = 0;
    for (;;) {
      if (link >= 0) {
        const at = (link / NODE_BYTES) * NODE;
        let next = 0;
        let nearest = Infinity;
        let any4 = false;
        for (let i = 0; i < 4; i += 1) {
          let near = from;
          let far = best;
          // Written so that a value that isn't a number changes nothing.
          let t = (floats[at + nx + i] - ox) * ix;
          if (t > near) near = t;
          t = (floats[at + 12 - nx + i] - ox) * ix;
          if (t < far) far = t;
          t = (floats[at + ny + i] - oy) * iy;
          if (t > near) near = t;
          t = (floats[at + 20 - ny + i] - oy) * iy;
          if (t < far) far = t;
          t = (floats[at + nz + i] - oz) * iz;
          if (t > near) near = t;
          t = (floats[at + 28 - nz + i] - oz) * iz;
          if (t < far) far = t;
          if (near > far * ROUNDING) continue;
          const one = ints[at + 24 + i];
          if (!any4) {
            next = one;
            nearest = near;
            any4 = true;
            continue;
          }
          const closer = near < nearest;
          links[top] = closer ? next : one;
          distances[top] = closer ? nearest : near;
          top += 1;
          if (closer) {
            next = one;
            nearest = near;
          }
        }
        if (any4) {
          link = next;
          continue;
        }
      } else {
        const leaf = ~link;
        const at = leaves + leaf * LEAF;
        for (let i = at; i < at + 4; i += 1) {
          if ((ints[i + 36] & skip) !== 0) continue;
          const bx = floats[i + 12];
          const by = floats[i + 16];
          const bz = floats[i + 20];
          const cx = floats[i + 24];
          const cy = floats[i + 28];
          const cz = floats[i + 32];
          const px = dy * cz - dz * cy;
          const py = dz * cx - dx * cz;
          const pz = dx * cy - dy * cx;
          const inverse = 1 / (bx * px + by * py + bz * pz);
          const sx = ox - floats[i];
          const sy = oy - floats[i + 4];
          const sz = oz - floats[i + 8];
          const u = (sx * px + sy * py + sz * pz) * inverse;
          if (!(u >= -EDGE)) continue;
          const qx = sy * bz - sz * by;
          const qy = sz * bx - sx * bz;
          const qz = sx * by - sy * bx;
          const v = (dx * qx + dy * qy + dz * qz) * inverse;
          if (!(v >= -EDGE && u + v <= 1 + EDGE)) continue;
          const t = (cx * qx + cy * qy + cz * qz) * inverse;
          if (!(t > from && t < best)) continue;
          if (any) return 1;
          best = t;
          place = leaf * 4 + i - at;
          hit.u = u;
          hit.v = v;
        }
      }
      do {
        if (top === 0) {
          if (place >= 0) {
            hit.triangle = triangleAt[place];
            hit.distance = best;
          }
          return place;
        }
        top -= 1;
      } while (!any && distances[top] >= best);
      link = links[top];
    }
  };
  return {
    engine: "javascript",
    hit,
    closest: (ox, oy, oz, dx, dy, dz, from, to, skip) => cast(ox, oy, oz, dx, dy, dz, from, to, skip, false) >= 0,
    blocked: (ox, oy, oz, dx, dy, dz, from, to, skip) => cast(ox, oy, oz, dx, dy, dz, from, to, skip, true) >= 0,
    setKinds: (kinds) => mark(ints.subarray(leaves), triangleAt, kinds),
  };
}
