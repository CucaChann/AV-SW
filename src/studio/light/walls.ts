/** What light meets on its way, asked of the WebAssembly kernel where a room was given to it. */
import { createRays, hasKernel, type Rays } from "../rays/rays";
import { widen } from "../rays/tree";
import { closestHit as nearest, HIT, isBlocked as inTheWay, type Bvh } from "./bvh";

/** The triangles of a room in boxes, or the kernel with its own copy of them. Both give the same answers. */
export type Walls = Bvh | Rays;

/** Worth it for the millions of rays of a worker, not for a few on the page. In JavaScript the boxes are faster as they are. */
export const inKernel = (walls: Walls): Walls => ("bounds" in walls && hasKernel() ? createRays(widen(walls)) : walls);

/** As in `bvh`. */
export function closestHit(walls: Walls, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): boolean {
  if ("bounds" in walls) return nearest(walls, ox, oy, oz, dx, dy, dz);
  if (!walls.closest(ox, oy, oz, dx, dy, dz, 1e-6, Infinity, 0)) return false;
  const { hit } = walls;
  HIT.triangle = hit.triangle;
  HIT.distance = hit.distance;
  HIT.u = hit.u;
  HIT.v = hit.v;
  return true;
}

/** As in `bvh`. */
export function isBlocked(walls: Walls, ox: number, oy: number, oz: number, tx: number, ty: number, tz: number): boolean {
  if ("bounds" in walls) return inTheWay(walls, ox, oy, oz, tx, ty, tz);
  return walls.blocked(ox, oy, oz, tx - ox, ty - oy, tz - oz, 1e-5, 0.9999, 0);
}
