/**
 * Builds triangle meshes in world space for rooms and millwork.
 *
 * Light is stored per vertex, so flat surfaces are split into a grid ("step",
 * in metres): the finer the grid, the crisper scallops and shelf glow look.
 * UVs are in metres too, so every texture shows at its real size. The grain of
 * wood, and boards, run along v.
 */
import type { Vec3 } from "../model/types";

export type MeshData = {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
};

/** Local axes of an element placed in the room. Axes are unit length and perpendicular. */
export type Frame = { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 };

export const WORLD_FRAME: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export function toWorld(frame: Frame, p: Vec3): Vec3 {
  return [
    frame.origin[0] + frame.x[0] * p[0] + frame.y[0] * p[1] + frame.z[0] * p[2],
    frame.origin[1] + frame.x[1] * p[0] + frame.y[1] * p[1] + frame.z[1] * p[2],
    frame.origin[2] + frame.x[2] * p[0] + frame.y[2] * p[1] + frame.z[2] * p[2],
  ];
}

export function directionToWorld(frame: Frame, d: Vec3): Vec3 {
  return [
    frame.x[0] * d[0] + frame.y[0] * d[1] + frame.z[0] * d[2],
    frame.x[1] * d[0] + frame.y[1] * d[1] + frame.z[1] * d[2],
    frame.x[2] * d[0] + frame.y[2] * d[1] + frame.z[2] * d[2],
  ];
}

export type Rect = { u0: number; u1: number; v0: number; v1: number };

export type QuadOptions = {
  /** Grid size in metres; Infinity gives a single quad. */
  step?: number;
  /** Rectangles to leave out, in metres along u and v from the origin corner. */
  holes?: Rect[];
  /** Texture position of the origin corner, metres. */
  uv?: [number, number];
  /** Turns the texture a quarter turn: the grain runs along `u` instead of `v`. */
  turnGrain?: boolean;
  /** Metres of texture for each metre along u and v; negative runs it backwards. */
  uvStep?: [number, number];
  /** Stretches the texture once across the quad instead of tiling it in metres (artwork). */
  fitTexture?: boolean;
};

export type BoxFace = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

export type BoxOptions = {
  step?: number;
  /** Rounded edge radius; even a millimetre makes edges catch the light. Without it the material's own. */
  bevel?: number;
  /** Faces to leave out (hidden against another surface). The edges around them stay square. */
  skip?: BoxFace[];
  /** Direction wood grain runs on the visible faces. */
  grain?: "x" | "y" | "z";
};

/**
 * Rows of boards or stones in a texture. Surfaces are laid with them one by one,
 * in random order, so that the same knot doesn't come back every two metres.
 */
export type TextureRows = {
  /** Size of the whole texture, metres. */
  tile: number;
  /** Texture axis that crosses the rows. */
  across: "u" | "v";
  /** Where one row ends and the next begins, 0 to 1 in rising order. */
  joints: number[];
  /** The joints within each row, 0 to 1 in rising order. */
  ends: number[][];
};

/** What a shape is made of, as far as its edges and the place of its texture go. */
export type Stuff = {
  /** Every seed cuts other pieces from the same sheet of veneer or slab of stone. Without one the texture starts at the corner. */
  seed?: string;
  rows?: TextureRows;
  /** Edge radius of boxes that don't name one. */
  soft?: number;
};

/** Corners of a flat grid: `columns` along u in each of `rows` along v. */
type Grid = { first: number; columns: number; rows: number };

const DEFAULT_STEP = 0.06;
/** Above this radius an edge is round to the eye, below it one slanted strip will do. */
const ROUND_FROM = 0.0025;
/** Rows whose widths differ by less than this can swap boards. */
const SAME_WIDTH = 0.02;

export class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];

  constructor(
    private readonly frame: Frame = WORLD_FRAME,
    private readonly stuff: Stuff = {},
  ) {}

  get vertexCount() {
    return this.positions.length / 3;
  }

  get empty() {
    return this.indices.length === 0;
  }

  vertex(p: Vec3, n: Vec3, u: number, v: number) {
    this.positions.push(...toWorld(this.frame, p));
    this.normals.push(...directionToWorld(this.frame, n));
    this.uvs.push(u, v);
    return this.vertexCount - 1;
  }

  triangle(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  /**
   * Flat rectangle from `origin` along `u` and `v` (full-length vectors). It
   * faces `u x v`.
   */
  quad(origin: Vec3, u: Vec3, v: Vec3, options: QuadOptions = {}) {
    const lengthU = Math.hypot(...u);
    const lengthV = Math.hypot(...v);
    if (lengthU < 1e-5 || lengthV < 1e-5) return this;
    const { rows } = this.stuff;
    if (rows && !options.fitTexture) return this.lay(rows, origin, u, v, options);
    this.sheet(origin, u, v, options);
    return this;
  }

  /** A quad laid with the boards or stones of a texture. */
  private lay({ tile, across, joints, ends }: TextureRows, origin: Vec3, u: Vec3, v: Vec3, options: QuadOptions) {
    // Rows cross the quad's own u unless they run along it.
    const crossU = (across === "u") !== (options.turnGrain === true);
    const [side, along] = crossU ? [u, v] : [v, u];
    const width = Math.hypot(...side);
    const length = Math.hypot(...along);
    const base = options.uv?.[crossU ? 0 : 1] ?? 0;
    const count = joints.length;
    const spanOf = (list: number[], i: number) => (i + 1 < list.length ? list[i + 1] : list[0] + 1) - list[i];
    // One row before the start, as the quad can begin in the middle of it.
    for (let k = Math.floor(base / tile) * count - 1; ; k += 1) {
      const row = ((k % count) + count) % count;
      const wide = spanOf(joints, row);
      const start = (Math.floor(k / count) + joints[row]) * tile - base;
      if (start >= width - 1e-5) break;
      const [from, to] = [Math.max(0, start), Math.min(width, start + wide * tile)];
      if (to - from < 1e-5) continue;
      // Numbers of its own, so that a row stays the same when the surface grows.
      const random = seededNumbers(`${this.stuff.seed ?? ""}|${Math.round(origin[1] * 100)}|${k}`);
      // Boards and stones of any row about as wide fit in.
      const stock = joints.flatMap((_, source) =>
        Math.abs(spanOf(joints, source) / wide - 1) < SAME_WIDTH ? ends[source].map((_end, piece) => ({ source, piece })) : [],
      );
      const deal = dealer(stock, random);
      let at = Number.NaN;
      while (!(at >= length - 1e-5)) {
        const { source, piece } = deal();
        const long = spanOf(ends[source], piece) * tile;
        const turned = random() < 0.5;
        if (Number.isNaN(at)) at = -random() * long;
        const [begin, end] = [Math.max(0, at), Math.min(length, at + long)];
        if (end - begin > 1e-5) {
          const fit = spanOf(joints, source) / wide;
          // Where the corner of this piece is in the texture, across the rows and along them.
          const inRow = turned ? spanOf(joints, source) * tile - (from - start) * fit : (from - start) * fit;
          const inPiece = turned ? long - (begin - at) : begin - at;
          const place: [number, number] = [joints[source] * tile + inRow, ends[source][piece] * tile + inPiece];
          const pace: [number, number] = turned ? [-fit, -1] : [fit, 1];
          const corner = origin.map((value, axis) => value + (side[axis] * from) / width + (along[axis] * begin) / length) as Vec3;
          const sideways = side.map((value) => (value * (to - from)) / width) as Vec3;
          const onward = along.map((value) => (value * (end - begin)) / length) as Vec3;
          const [du, dv] = crossU ? [from, begin] : [begin, from];
          this.sheet(corner, crossU ? sideways : onward, crossU ? onward : sideways, {
            ...options,
            uv: crossU ? place : [place[1], place[0]],
            uvStep: crossU ? pace : [pace[1], pace[0]],
            holes: options.holes?.map((hole) => ({ u0: hole.u0 - du, u1: hole.u1 - du, v0: hole.v0 - dv, v1: hole.v1 - dv })),
          });
        }
        at += long;
      }
    }
    return this;
  }

  /** The grid of a quad; tells where its corners are. */
  private sheet(origin: Vec3, u: Vec3, v: Vec3, options: QuadOptions): Grid {
    const lengthU = Math.hypot(...u);
    const lengthV = Math.hypot(...v);
    const step = options.step ?? DEFAULT_STEP;
    const holes = (options.holes ?? []).filter((h) => h.u1 > 0 && h.u0 < lengthU && h.v1 > 0 && h.v0 < lengthV);
    const nx = u[1] * v[2] - u[2] * v[1];
    const ny = u[2] * v[0] - u[0] * v[2];
    const nz = u[0] * v[1] - u[1] * v[0];
    const nl = Math.hypot(nx, ny, nz);
    const normal: Vec3 = [nx / nl, ny / nl, nz / nl];
    const linesU = gridLines(lengthU, step, holes.flatMap((h) => [h.u0, h.u1]));
    const linesV = gridLines(lengthV, step, holes.flatMap((h) => [h.v0, h.v1]));
    const [baseU, baseV] = options.uv ?? [0, 0];
    const [stepU, stepV] = options.uvStep ?? [1, 1];

    const first = this.vertexCount;
    for (const b of linesV) {
      for (const a of linesU) {
        const s = a / lengthU;
        const t = b / lengthV;
        this.vertex(
          [origin[0] + u[0] * s + v[0] * t, origin[1] + u[1] * s + v[1] * t, origin[2] + u[2] * s + v[2] * t],
          normal,
          options.fitTexture ? s : options.turnGrain ? baseV + b * stepV : baseU + a * stepU,
          options.fitTexture ? t : options.turnGrain ? baseU + a * stepU : baseV + b * stepV,
        );
      }
    }
    const row = linesU.length;
    for (let j = 0; j + 1 < linesV.length; j += 1) {
      const midV = (linesV[j] + linesV[j + 1]) / 2;
      for (let i = 0; i + 1 < linesU.length; i += 1) {
        const midU = (linesU[i] + linesU[i + 1]) / 2;
        if (holes.some((h) => midU > h.u0 && midU < h.u1 && midV > h.v0 && midV < h.v1)) continue;
        const a = first + j * row + i;
        // Alternate the diagonal so gradients don't show a direction.
        if ((i + j) % 2 === 0) this.indices.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
        else this.indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
      }
    }
    return { first, columns: linesU.length, rows: linesV.length };
  }

  /**
   * Box from corner to corner, faces outward. Faces in the same plane continue
   * each other's grain, as on doors cut from one sheet.
   */
  box(min: Vec3, max: Vec3, options: BoxOptions = {}) {
    const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    if (size.some((length) => length <= 1e-5)) return this;
    const step = options.step ?? DEFAULT_STEP;
    const r = Math.max(0, Math.min(options.bevel ?? this.stuff.soft ?? 0, ...size.map((length) => length / 2.01)));
    const grain = options.grain ?? (size[0] >= size[1] && size[0] >= size[2] ? "x" : size[1] >= size[2] ? "y" : "z");
    const skip = new Set(options.skip ?? []);
    const has = (axis: number, side: number) => !skip.has(`${side > 0 ? "+" : "-"}${"xyz"[axis]}` as BoxFace);
    /** How far a face stays away from the edge it shares with its neighbor. */
    const inset = (axis: number, side: number) => (r > 0 && has(axis, side) ? r : 0);
    const low = (axis: number) => min[axis] + inset(axis, -1);
    const high = (axis: number) => max[axis] - inset(axis, 1);

    const faces = new Map<string, Grid & { across: number; flip: number }>();
    for (const axis of [0, 1, 2]) {
      const across = axis === 0 ? 2 : 0;
      const up = axis === 1 ? 2 : 1;
      for (const side of [1, -1]) {
        if (!has(axis, side)) continue;
        // `u` runs so that u x v points outward.
        const flip = axis === 2 ? side : -side;
        const origin: Vec3 = [0, 0, 0];
        origin[axis] = side > 0 ? max[axis] : min[axis];
        origin[across] = flip > 0 ? low(across) : high(across);
        origin[up] = low(up);
        const u: Vec3 = [0, 0, 0];
        const v: Vec3 = [0, 0, 0];
        u[across] = flip * (high(across) - low(across));
        v[up] = high(up) - low(up);
        const [du, dv] = this.piece(axis, side, origin[axis]);
        const options: QuadOptions = { step, turnGrain: grain === "xyz"[across], uv: [flip * origin[across] + du, origin[up] + dv] };
        if (this.stuff.rows) this.lay(this.stuff.rows, origin, u, v, options);
        else faces.set(`${axis}|${side}`, { ...this.sheet(origin, u, v, options), across, flip });
      }
    }
    // Edges of stonework stay square: its faces come in pieces.
    if (r > 0 && !this.stuff.rows) {
      if (r > ROUND_FROM) this.roundEdges(min, max, r, step, grain, has);
      else this.slantEdges(faces, has);
    }
    return this;
  }

  /** Where in its sheet or slab a face is cut. The same for all faces in one plane. */
  private piece(axis: number, side: number, at: number): [number, number] {
    const { seed } = this.stuff;
    if (!seed) return [0, 0];
    const random = seededNumbers(`${seed}|${axis}|${side}|${Math.round(at * 250)}`);
    return [random() * 7, random() * 7];
  }

  /**
   * Slanted strips along the edges of a box, and a triangle on each corner. They
   * share the corners of the faces they join, so the shading rolls over the edge
   * and there is nothing more to light.
   */
  private slantEdges(faces: Map<string, Grid & { across: number; flip: number }>, has: (axis: number, side: number) => boolean) {
    /** Corner of a face, counted along its two axes from the low end; -1 is the high end. */
    const corner = (axis: number, side: number, place: Record<number, number>) => {
      const { first, columns, rows, across, flip } = faces.get(`${axis}|${side}`)!;
      const up = axis === 1 ? 2 : 1;
      const i = place[across] < 0 ? columns - 1 : place[across];
      const j = place[up] < 0 ? rows - 1 : place[up];
      return first + j * columns + (flip > 0 ? i : columns - 1 - i);
    };
    const end = (side: number) => (side > 0 ? -1 : 0);
    for (const along of [0, 1, 2]) {
      const [a, b] = [0, 1, 2].filter((axis) => axis !== along);
      for (const sa of [1, -1]) {
        for (const sb of [1, -1]) {
          if (!has(a, sa) || !has(b, sb)) continue;
          const { columns, rows, across } = faces.get(`${a}|${sa}`)!;
          const steps = (across === along ? columns : rows) - 1;
          const outward = sa * sb * (along === 1 ? -1 : 1) > 0;
          for (let i = 0; i < steps; i += 1) {
            const k = corner(a, sa, { [along]: i, [b]: end(sb) });
            const l = corner(b, sb, { [along]: i, [a]: end(sa) });
            const m = corner(a, sa, { [along]: i + 1, [b]: end(sb) });
            const n = corner(b, sb, { [along]: i + 1, [a]: end(sa) });
            if (outward) this.indices.push(k, l, m, l, n, m);
            else this.indices.push(k, m, l, l, m, n);
          }
        }
      }
    }
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        for (const sz of [1, -1]) {
          if (!has(0, sx) || !has(1, sy) || !has(2, sz)) continue;
          const x = corner(0, sx, { 1: end(sy), 2: end(sz) });
          const y = corner(1, sy, { 0: end(sx), 2: end(sz) });
          const z = corner(2, sz, { 0: end(sx), 1: end(sy) });
          if (sx * sy * sz > 0) this.indices.push(x, y, z);
          else this.indices.push(x, z, y);
        }
      }
    }
  }

  /** Quarter rounds along the edges of a box and an eighth of a ball on each corner. */
  private roundEdges(min: Vec3, max: Vec3, r: number, step: number, grain: "x" | "y" | "z", has: (axis: number, side: number) => boolean) {
    const parts = r > 0.02 ? 5 : 3;
    /** Middle of the rounding at a corner or edge. */
    const inner = (axis: number, side: number) => (side > 0 ? max[axis] - (has(axis, 1) ? r : 0) : min[axis] + (has(axis, -1) ? r : 0));
    for (const along of [0, 1, 2]) {
      const [a, b] = [0, 1, 2].filter((axis) => axis !== along);
      const from = inner(along, -1);
      const length = inner(along, 1) - from;
      const steps = Number.isFinite(step) ? Math.max(1, Math.round(length / Math.max(step, 0.04))) : 1;
      for (const sa of [1, -1]) {
        for (const sb of [1, -1]) {
          if (!has(a, sa) || !has(b, sb)) continue;
          const first = this.vertexCount;
          for (let i = 0; i <= steps; i += 1) {
            for (let j = 0; j <= parts; j += 1) {
              const turn = (j / parts) * (Math.PI / 2);
              const n: Vec3 = [0, 0, 0];
              n[a] = sa * Math.cos(turn);
              n[b] = sb * Math.sin(turn);
              const p: Vec3 = [0, 0, 0];
              p[along] = from + (length * i) / steps;
              p[a] = inner(a, sa) + n[a] * r;
              p[b] = inner(b, sb) + n[b] * r;
              if (grain === "xyz"[along]) this.vertex(p, n, turn * r, p[along]);
              else this.vertex(p, n, p[along], turn * r);
            }
          }
          const outward = sa * sb * (along === 1 ? -1 : 1) > 0;
          for (let i = 0; i < steps; i += 1) {
            for (let j = 0; j < parts; j += 1) {
              const k = first + i * (parts + 1) + j;
              const m = k + parts + 1;
              if (outward) this.indices.push(k, k + 1, m, k + 1, m + 1, m);
              else this.indices.push(k, m, k + 1, k + 1, m, m + 1);
            }
          }
        }
      }
    }
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        for (const sz of [1, -1]) {
          if (!has(0, sx) || !has(1, sy) || !has(2, sz)) continue;
          const first = this.vertexCount;
          // Rows from the pole at the top or bottom down to the vertical edge.
          for (let j = 0; j <= parts; j += 1) {
            const down = (j / parts) * (Math.PI / 2);
            for (let i = 0; i <= parts; i += 1) {
              const turn = (i / parts) * (Math.PI / 2);
              const n: Vec3 = [sx * Math.sin(down) * Math.cos(turn), sy * Math.cos(down), sz * Math.sin(down) * Math.sin(turn)];
              this.vertex([inner(0, sx) + n[0] * r, inner(1, sy) + n[1] * r, inner(2, sz) + n[2] * r], n, turn * r, down * r);
            }
          }
          const outward = sx * sy * sz > 0;
          for (let j = 0; j < parts; j += 1) {
            for (let i = 0; i < parts; i += 1) {
              const k = first + j * (parts + 1) + i;
              const m = k + parts + 1;
              const triangles = j === 0 ? [[k, m + 1, m]] : [[k, k + 1, m + 1], [k, m + 1, m]];
              for (const [p, q, t] of triangles) {
                if (outward) this.indices.push(p, q, t);
                else this.indices.push(p, t, q);
              }
            }
          }
        }
      }
    }
  }

  /** Upright cylinder (or cone frustum) standing on `base`. */
  cylinder(base: Vec3, radius: number, height: number, options: { segments?: number; topRadius?: number; caps?: boolean; step?: number } = {}) {
    const segments = options.segments ?? 32;
    const top = options.topRadius ?? radius;
    const rows = Math.max(1, Math.round(height / (options.step ?? 0.1)));
    const slope = (radius - top) / height;
    const nl = Math.hypot(1, slope);
    const first = this.vertexCount;
    for (let j = 0; j <= rows; j += 1) {
      const t = j / rows;
      const r = radius + (top - radius) * t;
      for (let i = 0; i <= segments; i += 1) {
        const angle = (i / segments) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        this.vertex(
          [base[0] + c * r, base[1] + height * t, base[2] - s * r],
          [c / nl, slope / nl, -s / nl],
          angle * radius,
          height * t,
        );
      }
    }
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < segments; i += 1) {
        const a = first + j * (segments + 1) + i;
        this.indices.push(a, a + 1, a + segments + 2, a, a + segments + 2, a + segments + 1);
      }
    }
    if (options.caps !== false) {
      this.disc([base[0], base[1] + height, base[2]], top, [0, 1, 0], segments);
      this.disc(base, radius, [0, -1, 0], segments);
    }
    return this;
  }

  /** Flat disc facing up or down (or any axis direction given as `normal`). */
  disc(centre: Vec3, radius: number, normal: Vec3 = [0, 1, 0], segments = 32) {
    if (radius <= 1e-6) return this;
    const helper: Vec3 = Math.abs(normal[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = helper[1] * normal[2] - helper[2] * normal[1];
    let uy = helper[2] * normal[0] - helper[0] * normal[2];
    let uz = helper[0] * normal[1] - helper[1] * normal[0];
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = normal[1] * uz - normal[2] * uy;
    const vy = normal[2] * ux - normal[0] * uz;
    const vz = normal[0] * uy - normal[1] * ux;
    const rings = Math.max(1, Math.round(radius / 0.12));
    const middle = this.vertex(centre, normal, 0, 0);
    let previous = -1;
    for (let ring = 1; ring <= rings; ring += 1) {
      const r = (radius * ring) / rings;
      const first = this.vertexCount;
      for (let i = 0; i <= segments; i += 1) {
        const angle = (i / segments) * Math.PI * 2;
        const c = Math.cos(angle) * r;
        const s = Math.sin(angle) * r;
        this.vertex([centre[0] + ux * c + vx * s, centre[1] + uy * c + vy * s, centre[2] + uz * c + vz * s], normal, c, s);
      }
      for (let i = 0; i < segments; i += 1) {
        if (previous < 0) this.indices.push(middle, first + i, first + i + 1);
        else {
          this.indices.push(previous + i, first + i, first + i + 1, previous + i, first + i + 1, previous + i + 1);
        }
      }
      previous = first;
    }
    return this;
  }

  /**
   * Surface of revolution around a vertical axis through `base`. `profile` lists
   * [radius, height] from bottom to top along the outside, then down the inside
   * for open vessels. Shading is smooth except at corners sharper than 50 degrees.
   */
  lathe(base: Vec3, profile: Array<[number, number]>, segments = 32) {
    const count = profile.length - 1;
    // Outward normal (radial, vertical) of each profile segment.
    const flat = Array.from({ length: count }, (_, j): [number, number] => {
      const dr = profile[j + 1][0] - profile[j][0];
      const dy = profile[j + 1][1] - profile[j][1];
      const l = Math.hypot(dr, dy) || 1;
      return [dy / l, -dr / l];
    });
    const blend = (j: number, other: number): [number, number] => {
      const own = flat[j];
      const next = flat[other];
      if (!next || own[0] * next[0] + own[1] * next[1] < 0.64) return own;
      const x = own[0] + next[0];
      const y = own[1] + next[1];
      const l = Math.hypot(x, y);
      return [x / l, y / l];
    };
    const ring = ([r, y]: [number, number], [nr, ny]: [number, number]) => {
      const first = this.vertexCount;
      for (let i = 0; i <= segments; i += 1) {
        const angle = (i / segments) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        this.vertex([base[0] + c * r, base[1] + y, base[2] - s * r], [c * nr, ny, -s * nr], angle * r, y);
      }
      return first;
    };
    for (let j = 0; j < count; j += 1) {
      const low = ring(profile[j], blend(j, j - 1));
      const high = ring(profile[j + 1], blend(j, j + 1));
      for (let i = 0; i < segments; i += 1) {
        if (profile[j][0] > 0.002) this.indices.push(low + i, low + i + 1, high + i + 1);
        if (profile[j + 1][0] > 0.002) this.indices.push(low + i, high + i + 1, high + i);
      }
    }
    return this;
  }

  /**
   * Smooth surface through `at(u, v)` for u and v from 0 to 1, facing
   * dP/du x dP/dv. For cushions, bedding and basins that no box or lathe makes.
   */
  surface(columns: number, rows: number, at: (u: number, v: number) => Vec3) {
    const row = columns + 1;
    const points: Vec3[] = [];
    for (let j = 0; j <= rows; j += 1) for (let i = 0; i <= columns; i += 1) points.push(at(i / columns, j / rows));
    const triangles: Array<[number, number, number]> = [];
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < columns; i += 1) {
        const a = j * row + i;
        triangles.push([a, a + 1, a + row + 1], [a, a + row + 1, a + row]);
      }
    }
    // Vertex normals are the average of the triangles around them, so they can't
    // disagree with the shape even where it pinches to a point.
    const sums = points.map((): Vec3 => [0, 0, 0]);
    for (const triangle of triangles) {
      const [p, q, r] = triangle.map((index) => points[index]);
      const ux = q[0] - p[0];
      const uy = q[1] - p[1];
      const uz = q[2] - p[2];
      const vx = r[0] - p[0];
      const vy = r[1] - p[1];
      const vz = r[2] - p[2];
      for (const index of triangle) {
        sums[index][0] += uy * vz - uz * vy;
        sums[index][1] += uz * vx - ux * vz;
        sums[index][2] += ux * vy - uy * vx;
      }
    }
    // A surface that closes on itself shares normals across its seam.
    for (let j = 0; j <= rows; j += 1) {
      const a = j * row;
      const b = a + columns;
      if (Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1], points[a][2] - points[b][2]) > 1e-6) continue;
      const joined: Vec3 = [sums[a][0] + sums[b][0], sums[a][1] + sums[b][1], sums[a][2] + sums[b][2]];
      sums[a] = joined;
      sums[b] = joined;
    }
    const first = this.vertexCount;
    points.forEach((p, index) => {
      const n = sums[index];
      const l = Math.hypot(...n);
      // Horizontal position plus height is close enough to metres for cloth textures.
      this.vertex(p, l > 1e-14 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 1, 0], p[0] + p[1], p[2] + p[1] * 0.6);
    });
    for (const [a, b, c] of triangles) this.indices.push(first + a, first + b, first + c);
    return this;
  }

  build(): MeshData {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      indices: new Uint32Array(this.indices),
    };
  }
}

/** Repeatable random numbers from 0 to 1, so that nothing changes between rebuilds. */
export function seededNumbers(text: string) {
  let state = 2166136261;
  for (let i = 0; i < text.length; i += 1) state = Math.imul(state ^ text.charCodeAt(i), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d);
    state = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    state ^= state >>> 15;
    return (state >>> 0) / 4294967296;
  };
}

/** Hands out a stock in random order, all of it before anything comes back. */
function dealer<T>(stock: T[], random: () => number): () => T {
  let left: T[] = [];
  let last: T | undefined;
  return () => {
    if (left.length === 0) left = [...stock];
    let pick = Math.floor(random() * left.length);
    if (left[pick] === last && left.length > 1) pick = (pick + 1) % left.length;
    [last] = left.splice(pick, 1);
    return last;
  };
}

/** Evenly spaced lines from 0 to `length`, plus exact lines at `extra` (hole edges). */
export function gridLines(length: number, step: number, extra: number[] = []) {
  const fixed = [0, ...extra.filter((value) => value > 1e-4 && value < length - 1e-4), length].sort((a, b) => a - b);
  const lines: number[] = [0];
  for (let i = 0; i + 1 < fixed.length; i += 1) {
    const from = fixed[i];
    const to = fixed[i + 1];
    if (to - from < 1e-5) continue;
    const parts = Number.isFinite(step) ? Math.max(1, Math.round((to - from) / step)) : 1;
    for (let k = 1; k <= parts; k += 1) lines.push(from + ((to - from) * k) / parts);
  }
  return lines;
}
