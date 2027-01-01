/**
 * Builds triangle meshes in world space for rooms and millwork.
 *
 * Light is stored per vertex, so flat surfaces are split into a grid ("step",
 * in metres): the finer the grid, the crisper scallops and shelf glow look.
 * UVs are in metres too, so every texture shows at its real size. The grain of
 * wood, and boards, run along v.
 */
import type { Vec3 } from "../model/types";
import { Outline, type Loop } from "./cut";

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

/** A frame turned around one of its own axes, for `MeshBuilder.placed`. With 90 degrees around x, "up" points out of the wall. */
export function turned(origin: Vec3, axis: "x" | "y" | "z", degrees: number): Frame {
  const angle = (degrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === "x") return { origin, x: [1, 0, 0], y: [0, c, s], z: [0, -s, c] };
  if (axis === "y") return { origin, x: [c, 0, -s], y: [0, 1, 0], z: [s, 0, c] };
  return { origin, x: [c, s, 0], y: [-s, c, 0], z: [0, 0, 1] };
}

export type Rect = { u0: number; u1: number; v0: number; v1: number };

export type QuadOptions = {
  /** Grid size in metres; Infinity gives a single quad. */
  step?: number;
  /** Rectangles to leave out, in metres along u and v from the origin corner. */
  holes?: Rect[];
  /** Draws only what is inside these outlines, for rooms of any shape. An outline inside another one cuts a hole. Measured like holes. */
  inside?: readonly Loop[];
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

/** How a board or stone joins the rows beside it. */
type Joined = {
  /** Whether rows run along the quad's own u. */
  alongU: boolean;
  /** Lines of its grid, metres from its start: along the row, and across it, where they are the same in the whole row. */
  lines: number[];
  across: number[];
  /** Corners that the rows beside it have on the edges they share with it. */
  before: number[];
  after: number[];
};

const DEFAULT_STEP = 0.06;
/** Closer than this two corners are one, metres. */
const SAME_PLACE = 1e-6;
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

  /** The same mesh, drawn on in another place or at another angle: for what leans or lies on its side. */
  placed(local: Frame): MeshBuilder {
    const twin = new MeshBuilder(
      {
        origin: toWorld(this.frame, local.origin),
        x: directionToWorld(this.frame, local.x),
        y: directionToWorld(this.frame, local.y),
        z: directionToWorld(this.frame, local.z),
      },
      this.stuff,
    );
    twin.positions = this.positions;
    twin.normals = this.normals;
    twin.uvs = this.uvs;
    twin.indices = this.indices;
    return twin;
  }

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
    const outline = options.inside && new Outline(options.inside);
    const count = joints.length;
    const step = options.step ?? DEFAULT_STEP;
    const spanOf = (list: number[], i: number) => (i + 1 < list.length ? list[i + 1] : list[0] + 1) - list[i];
    const laid: Array<Array<{ from: number; to: number; begin: number; end: number; place: [number, number]; pace: [number, number]; lines: number[]; across: number[] }>> = [];
    /** Edges of holes and walls that run along or across the rows through a part of them. */
    const edgesIn = (from: number, to: number, begin: number, end: number) => {
      const [x0, y0, x1, y1] = crossU ? [from, begin, to, end] : [begin, from, end, to];
      const through = outline?.linesThrough(x0, y0, x1, y1);
      const holes = (options.holes ?? []).filter((hole) => hole.u1 > x0 && hole.u0 < x1 && hole.v1 > y0 && hole.v0 < y1);
      const [us, vs] = [[...holes.flatMap((hole) => [hole.u0, hole.u1]), ...(through?.xs ?? [])], [...holes.flatMap((hole) => [hole.v0, hole.v1]), ...(through?.ys ?? [])]];
      return crossU ? { along: vs, across: us } : { along: us, across: vs };
    };
    /**
     * Lines across a piece, metres from the start of the surface. Most are the
     * same in every row: where pieces share no corners, pixels between them stay empty.
     */
    const linesIn = (from: number, to: number, begin: number, end: number) => {
      const fixed = [begin, ...edgesIn(from, to, begin, end).along.filter((s) => s > begin + 1e-4 && s < end - 1e-4), end];
      if (Number.isFinite(step))
        for (let k = Math.ceil(begin / step), { length: known } = fixed; k * step < end; k += 1)
          if (fixed.slice(0, known).every((s) => Math.abs(k * step - s) > step / 4)) fixed.push(k * step);
      return inLine(fixed);
    };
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
      const pieces: (typeof laid)[number] = [];
      laid.push(pieces);
      const across = gridLines(to - from, step, edgesIn(from, to, 0, length).across.map((s) => s - from));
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
          at += long;
          const box = crossU ? ([from, begin, to, end] as const) : ([begin, from, end, to] as const);
          if (!outline || outline.touches(...box)) pieces.push({ from, to, begin, end, place, pace, lines: linesIn(from, to, begin, end), across });
        } else at += long;
      }
    }
    laid.forEach((pieces, k) => {
      for (const { from, to, begin, end, place, pace, lines, across: wide } of pieces) {
        const corner = origin.map((value, axis) => value + (side[axis] * from) / width + (along[axis] * begin) / length) as Vec3;
        const sideways = side.map((value) => (value * (to - from)) / width) as Vec3;
        const onward = along.map((value) => (value * (end - begin)) / length) as Vec3;
        const [du, dv] = crossU ? [from, begin] : [begin, from];
        /** Corners of another row that this piece has none at. */
        const extra = (row: typeof pieces = []) => {
          const beside = row.filter((other) => other.end > begin && other.begin < end).flatMap((other) => other.lines);
          return inLine(beside.filter((s) => s > begin && s < end && lines.every((own) => Math.abs(own - s) > SAME_PLACE))).map((s) => s - begin);
        };
        this.sheet(
          corner,
          crossU ? sideways : onward,
          crossU ? onward : sideways,
          {
            ...options,
            uv: crossU ? place : [place[1], place[0]],
            uvStep: crossU ? pace : [pace[1], pace[0]],
            holes: options.holes?.map((hole) => ({ u0: hole.u0 - du, u1: hole.u1 - du, v0: hole.v0 - dv, v1: hole.v1 - dv })),
            inside: options.inside?.map((loop) => loop.map(([x, y]): [number, number] => [x - du, y - dv])),
          },
          { alongU: !crossU, lines: lines.map((s) => s - begin), across: wide, before: extra(laid[k - 1]), after: extra(laid[k + 1]) },
        );
      }
    });
    return this;
  }

  /** The grid of a quad; tells where its corners are. */
  private sheet(origin: Vec3, u: Vec3, v: Vec3, options: QuadOptions, joined?: Joined): Grid {
    const lengthU = Math.hypot(...u);
    const lengthV = Math.hypot(...v);
    const step = options.step ?? DEFAULT_STEP;
    const holes = (options.holes ?? []).filter((h) => h.u1 > 0 && h.u0 < lengthU && h.v1 > 0 && h.v0 < lengthV);
    const nx = u[1] * v[2] - u[2] * v[1];
    const ny = u[2] * v[0] - u[0] * v[2];
    const nz = u[0] * v[1] - u[1] * v[0];
    const nl = Math.hypot(nx, ny, nz);
    const normal: Vec3 = [nx / nl, ny / nl, nz / nl];
    const outline = options.inside && new Outline(options.inside);
    const through = outline?.linesThrough(0, 0, lengthU, lengthV) ?? { xs: [], ys: [] };
    const linesU = joined ? (joined.alongU ? joined.lines : joined.across) : gridLines(lengthU, step, [...holes.flatMap((h) => [h.u0, h.u1]), ...through.xs]);
    const linesV = joined ? (joined.alongU ? joined.across : joined.lines) : gridLines(lengthV, step, [...holes.flatMap((h) => [h.v0, h.v1]), ...through.ys]);
    const [baseU, baseV] = options.uv ?? [0, 0];
    const [stepU, stepV] = options.uvStep ?? [1, 1];

    const first = this.vertexCount;
    const place = (a: number, b: number) => {
      const s = a / lengthU;
      const t = b / lengthV;
      return this.vertex(
        [origin[0] + u[0] * s + v[0] * t, origin[1] + u[1] * s + v[1] * t, origin[2] + u[2] * s + v[2] * t],
        normal,
        options.fitTexture ? s : options.turnGrain ? baseV + b * stepV : baseU + a * stepU,
        options.fitTexture ? t : options.turnGrain ? baseU + a * stepU : baseV + b * stepV,
      );
    };
    const row = linesU.length;
    // Only corners that are drawn: every one of them has to be lit.
    const places = new Map<number, number>();
    const whole = holes.length === 0 && !outline;
    if (whole) for (const b of linesV) for (const a of linesU) place(a, b);
    const corner = (i: number, j: number) => {
      const key = j * row + i;
      if (whole) return first + key;
      let index = places.get(key);
      if (index === undefined) places.set(key, (index = place(linesU[i], linesV[j])));
      return index;
    };
    /** Corners of the next row between two points, where both are on the edge shared with it. */
    const shared = ([x0, y0]: readonly [number, number], [x1, y1]: readonly [number, number]): Array<[number, number]> => {
      if (!joined) return [];
      const [from, to, side, otherSide, wide] = joined.alongU ? [x0, x1, y0, y1, lengthV] : [y0, y1, x0, x1, lengthU];
      const on = (edge: number) => Math.abs(side - edge) < SAME_PLACE && Math.abs(otherSide - edge) < SAME_PLACE;
      const found = (on(0) ? joined.before : on(wide) ? joined.after : []).filter((s) => s > Math.min(from, to) + SAME_PLACE && s < Math.max(from, to) - SAME_PLACE);
      if (from > to) found.reverse();
      return found.map((s) => (joined.alongU ? [s, side] : [side, s]));
    };
    /** Draws a convex piece that has corners of the next row on its edges, in triangles from one point to all of them. Without any it has to be drawn otherwise. */
    const join = (piece: ReadonlyArray<readonly [number, number]>, indexOf: (p: readonly [number, number]) => number) => {
      const extra = joined ? piece.map((p, i) => shared(p, piece[(i + 1) % piece.length])) : [];
      if (!extra.some(({ length }) => length > 0)) return false;
      const own = piece.map(indexOf);
      const ring = own.flatMap((index, i) => [index, ...extra[i].map(([x, y]) => place(x, y))]);
      // From a corner between two plain edges, else from the middle.
      const plain = own.find((_, i) => extra[i].length === 0 && extra[(i + piece.length - 1) % piece.length].length === 0);
      const from = plain ?? place(piece.reduce((sum, [x]) => sum + x, 0) / piece.length, piece.reduce((sum, [, y]) => sum + y, 0) / piece.length);
      ring.forEach((index, i) => {
        const next = ring[(i + 1) % ring.length];
        if (index !== from && next !== from) this.indices.push(from, index, next);
      });
      return true;
    };
    const cells = outline?.sort(linesU, linesV);
    for (let j = 0; j + 1 < linesV.length; j += 1) {
      const midV = (linesV[j] + linesV[j + 1]) / 2;
      for (let i = 0; i + 1 < linesU.length; i += 1) {
        const midU = (linesU[i] + linesU[i + 1]) / 2;
        if (holes.some((h) => midU > h.u0 && midU < h.u1 && midV > h.v0 && midV < h.v1)) continue;
        const cell = j * (row - 1) + i;
        if (outline && cells?.cut[cell] === 1) {
          const indexOf = ([x, y]: readonly [number, number]) => {
            const [atU, atV] = [linesU.indexOf(x, i), linesV.indexOf(y, j)];
            return atU >= 0 && atU <= i + 1 && atV >= 0 && atV <= j + 1 ? corner(atU, atV) : place(x, y);
          };
          for (const piece of outline.cutOut(linesU[i], linesV[j], linesU[i + 1], linesV[j + 1])) {
            if (join(piece, indexOf)) continue;
            const [a, ...others] = piece.map(indexOf);
            for (let k = 0; k + 1 < others.length; k += 1) this.indices.push(a, others[k], others[k + 1]);
          }
          continue;
        }
        if (cells && cells.inside[cell] === 0) continue;
        if (joined && (joined.alongU ? j === 0 || j + 2 === linesV.length : i === 0 || i + 2 === linesU.length)) {
          const [x0, x1, y0, y1] = [linesU[i], linesU[i + 1], linesV[j], linesV[j + 1]];
          if (join([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ([x, y]) => corner(x === x0 ? i : i + 1, y === y0 ? j : j + 1))) continue;
        }
        const [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)];
        // Alternate the diagonal so gradients don't show a direction.
        if ((i + j) % 2 === 0) this.indices.push(a, b, d, a, d, c);
        else this.indices.push(a, b, c, b, d, c);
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
    // Edges of stonework stay square: its faces come in pieces.
    const r = this.stuff.rows ? 0 : Math.max(0, Math.min(options.bevel ?? this.stuff.soft ?? 0, ...size.map((length) => length / 2.01)));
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
    if (r > 0) {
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
   * Round bar, pipe or cord along a path. Bends are as round as the points make
   * them; see `roundCorners`. `taper` gives the radius along the way as a share.
   */
  tube(path: Vec3[], radius: number, options: { segments?: number; closed?: boolean; caps?: boolean; taper?: (t: number) => number } = {}) {
    const points = path.filter((p, i) => i === 0 || distance(p, path[i - 1]) > 1e-6);
    const { segments = 12, closed = false, taper } = options;
    if (closed && points.length > 1 && distance(points[0], points[points.length - 1]) < 1e-6) points.pop();
    const count = points.length;
    if (count < 2) return this;
    const at = (i: number) => points[closed ? (i + count) % count : Math.min(count - 1, Math.max(0, i))];
    const ahead = (i: number) => unit(minus(at(i + 1), at(i - 1)));
    let side = across(ahead(0));
    const rings: number[] = [];
    let along = 0;
    const last = closed ? count : count - 1;
    for (let i = 0; i <= last; i += 1) {
      const forward = ahead(i);
      // Carried from ring to ring, so the bar never twists.
      side = unit(minus(side, scaled(forward, dotted(side, forward))));
      const other = crossed(forward, side);
      if (i > 0) along += distance(at(i), at(i - 1));
      const r = radius * (taper ? taper(i / last) : 1);
      rings.push(this.vertexCount);
      for (let k = 0; k <= segments; k += 1) {
        const angle = (k / segments) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const n: Vec3 = [side[0] * c + other[0] * s, side[1] * c + other[1] * s, side[2] * c + other[2] * s];
        const p = at(i);
        this.vertex([p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r], n, angle * radius, along);
      }
    }
    for (let i = 0; i < last; i += 1) {
      for (let k = 0; k < segments; k += 1) {
        const [a, b] = [rings[i] + k, rings[i + 1] + k];
        this.indices.push(a, a + 1, b + 1, a, b + 1, b);
      }
    }
    if (!closed && options.caps !== false) {
      this.disc(at(0), radius * (taper ? taper(0) : 1), scaled(ahead(0), -1), segments);
      this.disc(at(last), radius * (taper ? taper(1) : 1), ahead(last), segments);
    }
    return this;
  }

  /**
   * Flat piece from z0 to z1, such as a wall plate, a tray or a cutting board. The
   * outline runs counter-clockwise seen from +z, and all of it can be seen from its
   * middle. The front edge is slanted by `bevel`; `back` closes the other side too.
   */
  slab(outline: Array<[number, number]>, z0: number, z1: number, options: { bevel?: number; back?: boolean } = {}) {
    const count = outline.length;
    if (count < 3 || z1 - z0 < 1e-6) return this;
    const bevel = Math.min(options.bevel ?? this.stuff.soft ?? 0, (z1 - z0) / 2);
    const edges = outline.map(([x, y], i): [number, number] => {
      const [nextX, nextY] = outline[(i + 1) % count];
      const l = Math.hypot(nextX - x, nextY - y) || 1;
      return [(nextY - y) / l, (x - nextX) / l];
    });
    const middle: [number, number] = [0, 0];
    for (const [x, y] of outline) {
      middle[0] += x / count;
      middle[1] += y / count;
    }
    /** Corner moved inward by `by`, keeping the edges parallel. */
    const inset = (i: number, by: number): [number, number] => {
      const [a, b] = [edges[(i + count - 1) % count], edges[i]];
      const share = by / Math.max(0.3, 1 + a[0] * b[0] + a[1] * b[1]);
      return [outline[i][0] - (a[0] + b[0]) * share, outline[i][1] - (a[1] + b[1]) * share];
    };
    const face = (z: number, facing: 1 | -1, by: number) => {
      const centre = this.vertex([middle[0], middle[1], z], [0, 0, facing], middle[0], middle[1]);
      outline.forEach((_, i) => {
        const [x, y] = inset(i, by);
        this.vertex([x, y, z], [0, 0, facing], x, y);
      });
      for (let i = 0; i < count; i += 1) {
        const [a, b] = [centre + 1 + i, centre + 1 + ((i + 1) % count)];
        this.indices.push(centre, facing > 0 ? a : b, facing > 0 ? b : a);
      }
      return centre + 1;
    };
    const front = face(z1, 1, bevel);
    if (options.back) face(z0, -1, 0);
    // One upright pair of corners where the outline bends gently, two at a sharp corner.
    const upright = (i: number, [nx, ny]: [number, number], along: number) => {
      const l = Math.hypot(nx, ny) || 1;
      const low = this.vertex([outline[i][0], outline[i][1], z0], [nx / l, ny / l, 0], along, z0);
      this.vertex([outline[i][0], outline[i][1], z1 - bevel], [nx / l, ny / l, 0], along, z1 - bevel);
      return low;
    };
    let along = 0;
    const pairs = outline.map((point, i) => {
      const [a, b] = [edges[(i + count - 1) % count], edges[i]];
      if (i > 0) along += Math.hypot(point[0] - outline[i - 1][0], point[1] - outline[i - 1][1]);
      if (a[0] * b[0] + a[1] * b[1] > 0.7) {
        const shared = upright(i, [a[0] + b[0], a[1] + b[1]], along);
        return [shared, shared];
      }
      return [upright(i, a, along), upright(i, b, along)];
    });
    for (let i = 0; i < count; i += 1) {
      const next = (i + 1) % count;
      const [a, b] = [pairs[i][1], pairs[next][0]];
      this.indices.push(a, b, b + 1, a, b + 1, a + 1);
      if (bevel > 0) this.indices.push(a + 1, b + 1, front + next, a + 1, front + next, front + i);
    }
    return this;
  }

  /**
   * Smooth surface through `at(u, v)` for u and v from 0 to 1, facing
   * dP/du x dP/dv. For cushions, bedding and basins that no box or lathe makes.
   * `cloth` is the size in metres when laid flat, so a weave isn't stretched, or
   * the place on the flat cloth where rows and columns are not evenly spaced.
   */
  surface(columns: number, rows: number, at: (u: number, v: number) => Vec3, cloth?: [number, number] | ((u: number, v: number) => [number, number])) {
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
      // Without a size, horizontal position plus height is close enough to metres.
      const [u, v] = [(index % row) / columns, Math.floor(index / row) / rows];
      const [s, t] = typeof cloth === "function" ? cloth(u, v) : cloth ? [u * cloth[0], v * cloth[1]] : [p[0] + p[1], p[2] + p[1] * 0.6];
      this.vertex(p, l > 1e-14 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 1, 0], s, t);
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

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scaled = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];
const dotted = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossed = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a: Vec3): Vec3 => scaled(a, 1 / (Math.hypot(...a) || 1));
/** Some direction at a right angle to this one. */
const across = (a: Vec3): Vec3 => unit(crossed(a, Math.abs(a[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));

/** The same path with its corners rounded, for `MeshBuilder.tube`: handles, faucets, rails. */
export function roundCorners(path: Vec3[], radius: number, steps = 6): Vec3[] {
  return path.flatMap((corner, i) => {
    if (i === 0 || i === path.length - 1) return [corner];
    const back = minus(path[i - 1], corner);
    const on = minus(path[i + 1], corner);
    const [a, b] = [unit(back), unit(on)];
    const half = Math.acos(Math.min(1, Math.max(-1, dotted(a, b)))) / 2;
    // Straight on, or straight back: nothing to round.
    if (half > Math.PI / 2 - 1e-3 || half < 1e-3) return [corner];
    const cut = Math.min(radius / Math.tan(half), Math.hypot(...back) / 2, Math.hypot(...on) / 2);
    const r = cut * Math.tan(half);
    const middle = scaled(unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]), r / Math.sin(half));
    const [from, to] = [minus(scaled(a, cut), middle), minus(scaled(b, cut), middle)];
    const turn = Math.PI - half * 2;
    return Array.from({ length: steps + 1 }, (_, k): Vec3 => {
      const [p, q] = [Math.sin(turn * (1 - k / steps)) / Math.sin(turn), Math.sin((turn * k) / steps) / Math.sin(turn)];
      return [0, 1, 2].map((axis) => corner[axis] + middle[axis] + from[axis] * p + to[axis] * q) as Vec3;
    });
  });
}

/** Outline of a rectangle with rounded corners around the middle, for `MeshBuilder.slab`. */
export function roundedRectangle(width: number, height: number, radius: number, steps = 4): Array<[number, number]> {
  const r = Math.min(radius, width / 2, height / 2);
  return [0, 1, 2, 3].flatMap((corner) => {
    const [sx, sy] = [corner === 0 || corner === 3 ? 1 : -1, corner < 2 ? 1 : -1];
    return Array.from({ length: steps + 1 }, (_, k): [number, number] => {
      const angle = ((corner + k / steps) * Math.PI) / 2;
      return [sx * (width / 2 - r) + Math.cos(angle) * r, sy * (height / 2 - r) + Math.sin(angle) * r];
    });
  });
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

/** In order, each place once. */
const inLine = (places: number[]) => places.sort((a, b) => a - b).filter((s, i, all) => i === 0 || s - all[i - 1] > SAME_PLACE);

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
