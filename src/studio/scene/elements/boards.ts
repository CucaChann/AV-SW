/**
 * Boards for shelves and closets. Their grids have lines where the light under a
 * shelf begins, and their front edges have corners of their own: an edge that
 * shares them with a brightly lit face beside it shows as a dotted white line.
 */
import type { Vec3 } from "../../model/types";
import type { MeshBuilder } from "../meshBuilder";
import { LENS } from "./builder";

/** From corner to corner, in the element's own axes. */
export type Board = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };

/** Edges are eased this much. */
export const SOFT = 0.0016;
/** A lip hangs down along the front of a board, a little further than the light behind it. */
export const LIP = { drop: LENS + 0.003, thick: 0.0095 };

/** Places from 0 to `length`, at most `step` apart. `near` are extra ones close to the start. */
export function places(length: number, step: number, near: number[] = []): number[] {
  const first = near.filter((at) => at > 0.002 && at < length - 0.006);
  const from = first[first.length - 1] ?? 0;
  const count = Math.max(1, Math.round((length - from) / step));
  return [0, ...first, ...Array.from({ length: count }, (_, i) => from + ((length - from) * (i + 1)) / count)];
}

/** The same places counted from the other end. */
export const mirrored = (at: number[]) => at.map((a) => at[at.length - 1] - a).reverse();

type PanelOptions = { uv?: [number, number]; turnGrain?: boolean };

/** Flat grid with its lines at `us` and `vs`. The two directions are one metre long, and it faces u x v. */
export function panel(m: MeshBuilder, origin: Vec3, u: Vec3, v: Vec3, us: number[], vs: number[], { uv = [0, 0], turnGrain = false }: PanelOptions = {}) {
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const first = m.vertexCount;
  for (const b of vs) {
    for (const a of us) {
      const p = origin.map((value, axis) => value + u[axis] * a + v[axis] * b) as Vec3;
      m.vertex(p, n, turnGrain ? uv[1] + b : uv[0] + a, turnGrain ? uv[0] + a : uv[1] + b);
    }
  }
  weave(m, first, us.length, vs.length);
}

/** Triangles between corners that were made row by row; diagonals take turns, so that shading shows no direction. */
function weave(m: MeshBuilder, first: number, columns: number, rows: number) {
  for (let j = 0; j + 1 < rows; j += 1) {
    for (let i = 0; i + 1 < columns; i += 1) {
      const a = first + j * columns + i;
      const [b, c, d] = [a + 1, a + columns + 1, a + columns];
      if ((i + j) % 2 === 0) {
        m.triangle(a, b, c);
        m.triangle(a, c, d);
      } else {
        m.triangle(a, b, d);
        m.triangle(b, c, d);
      }
    }
  }
}

/**
 * Edge band facing the room at depth z, from `low` to `high` across and along the
 * given places. Its eased edges lean only a little, so they never outshine it.
 */
export function band(m: MeshBuilder, along: "x" | "y", start: number, at: number[], low: number, high: number, z: number, uv: [number, number] = [0, 0]) {
  const profile: Array<[number, number, number]> = [
    [low, z - SOFT, -0.36],
    [low + SOFT, z, -0.1],
    [high - SOFT, z, 0.1],
    [high, z - SOFT, 0.36],
  ];
  const first = m.vertexCount;
  const corner = (a: number, [side, depth, lean]: [number, number, number]) => {
    const forward = Math.sqrt(1 - lean * lean);
    if (along === "x") m.vertex([start + a, side, depth], [0, lean, forward], uv[0] + side, uv[1] + a);
    else m.vertex([side, start + a, depth], [lean, 0, forward], uv[0] + side, uv[1] + a);
  };
  if (along === "x") for (const point of profile) for (const a of at) corner(a, point);
  else for (const a of at) for (const point of profile) corner(a, point);
  weave(m, first, along === "x" ? at.length : profile.length, along === "x" ? profile.length : at.length);
}

type ShelfOptions = {
  /** Lip that hides a light under the front edge. */
  lip?: boolean;
  /** Draws the ends too, where the board isn't let in between two others. */
  ends?: boolean;
  /** Grid of the top, which catches the light of the shelf above, and of the underside. */
  step?: number;
  under?: number;
  uv?: [number, number];
};

/** Lying board with its grain along x; the back edge is against something. */
export function shelfBoard(m: MeshBuilder, { x0, x1, y0, y1, z0, z1 }: Board, { lip = false, ends = false, step = 0.07, under = 0.14, uv = [0, 0] }: ShelfOptions = {}) {
  const wide = places(x1 - x0, step);
  const coarse = places(x1 - x0, under);
  const low = lip ? y0 - LIP.drop : y0;
  const inner = lip ? z1 - LIP.thick : z1 - SOFT;
  // The light of the shelf above changes most toward the front.
  panel(m, [x0, y1, z0], [0, 0, 1], [1, 0, 0], mirrored(places(z1 - SOFT - z0, 0.072, [0.03])), wide, { uv });
  band(m, "x", x0, wide, low, y1, z1, uv);
  panel(m, [x0, y0, z0], [1, 0, 0], [0, 0, 1], coarse, places(inner - z0, under), { uv: [uv[1], uv[0] + 0.7], turnGrain: true });
  if (lip) {
    panel(m, [x0, low, inner], [1, 0, 0], [0, 0, 1], coarse, [0, LIP.thick - SOFT], { uv: [uv[1], uv[0]], turnGrain: true });
    panel(m, [x1, low, inner], [-1, 0, 0], [0, 1, 0], coarse, [0, LIP.drop], { uv: [uv[1], uv[0]], turnGrain: true });
  }
  if (!ends) return;
  const deep = places(z1 - SOFT - z0, 0.12);
  panel(m, [x0, y0, z0], [0, 0, 1], [0, 1, 0], deep, [0, y1 - y0], { uv, turnGrain: true });
  panel(m, [x1, y0, z1 - SOFT], [0, 0, -1], [0, 1, 0], mirrored(deep), [0, y1 - y0], { uv, turnGrain: true });
}

/** How far below a shelf the light under it changes most. */
const UNDER_LIGHT = [LIP.drop + 0.001, 0.03, 0.052, 0.084, 0.126];

/**
 * Back and both sides of a compartment. Its lines follow the shelf above, so no
 * light bleeds through it: `lit` is false where nothing shines from there.
 */
export function compartmentWalls(sides: MeshBuilder, back: MeshBuilder, { x0, x1, y0, y1, z0, z1 }: Board, step: number, lit: boolean, uv: [number, number]) {
  const up = mirrored(places(y1 - y0, step, lit ? UNDER_LIGHT : []));
  panel(back, [x0, y0, z0], [1, 0, 0], [0, 1, 0], places(x1 - x0, step), up, { uv: [uv[0] + x0, y0 + uv[1]] });
  const deep = places(z1 - z0, step * 1.1, lit ? [0.026, 0.062] : []);
  panel(sides, [x0, y0, z1], [0, 0, -1], [0, 1, 0], deep, up, { uv: [uv[0] + 0.3, y0] });
  panel(sides, [x1, y0, z0], [0, 0, 1], [0, 1, 0], mirrored(deep), up, { uv: [uv[0] + 0.9, y0] });
}

/** Front edge of an upright with the last bit of its sides, `reach` deep. */
export function stile(m: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z: number, reach: number, uv: [number, number]) {
  const up = places(y1 - y0, 0.09);
  band(m, "y", y0, up, x0, x1, z, uv);
  const deep = [0, reach - SOFT];
  panel(m, [x0, y0, z - reach], [0, 0, 1], [0, 1, 0], deep, up, { uv });
  panel(m, [x1, y0, z - SOFT], [0, 0, -1], [0, 1, 0], deep, up, { uv });
}
