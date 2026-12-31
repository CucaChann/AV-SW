/**
 * Builds triangle meshes in world space for rooms and millwork.
 *
 * Light is stored per vertex, so flat surfaces are split into a grid ("step",
 * in metres): the finer the grid, the crisper scallops and shelf glow look.
 * UVs are in metres too, so every texture shows at its real size.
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
  /** Turns the texture a quarter turn, for grain running the other way. */
  turnGrain?: boolean;
  /** Stretches the texture once across the quad instead of tiling it in metres (artwork). */
  fitTexture?: boolean;
};

export type BoxFace = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

export type BoxOptions = {
  step?: number;
  /** Rounded edge radius; small values make edges catch the light. */
  bevel?: number;
  /** Faces to leave out (hidden against another surface). Ignored when beveled. */
  skip?: BoxFace[];
  /** Direction wood grain runs on the visible faces. */
  grain?: "x" | "y" | "z";
};

const DEFAULT_STEP = 0.06;

export class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];

  constructor(private readonly frame: Frame = WORLD_FRAME) {}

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

    const first = this.vertexCount;
    for (const b of linesV) {
      for (const a of linesU) {
        const s = a / lengthU;
        const t = b / lengthV;
        this.vertex(
          [origin[0] + u[0] * s + v[0] * t, origin[1] + u[1] * s + v[1] * t, origin[2] + u[2] * s + v[2] * t],
          normal,
          options.fitTexture ? s : options.turnGrain ? baseV + b : baseU + a,
          options.fitTexture ? t : options.turnGrain ? baseU + a : baseV + b,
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
    return this;
  }

  /** Box from corner to corner, faces outward. */
  box(min: Vec3, max: Vec3, options: BoxOptions = {}) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const w = x1 - x0;
    const h = y1 - y0;
    const d = z1 - z0;
    if (w <= 1e-5 || h <= 1e-5 || d <= 1e-5) return this;
    const step = options.step ?? DEFAULT_STEP;
    const bevel = Math.min(options.bevel ?? 0, w / 2.01, h / 2.01, d / 2.01);
    if (bevel > 0) return this.bevelBox(min, max, bevel, step, options.grain);
    const skip = new Set(options.skip ?? []);
    const grain = options.grain ?? (w >= h && w >= d ? "x" : h >= d ? "y" : "z");
    const q = (origin: Vec3, u: Vec3, v: Vec3, turnGrain: boolean) => this.quad(origin, u, v, { step, turnGrain });
    if (!skip.has("+z")) q([x0, y0, z1], [w, 0, 0], [0, h, 0], grain === "y");
    if (!skip.has("-z")) q([x1, y0, z0], [-w, 0, 0], [0, h, 0], grain === "y");
    if (!skip.has("+x")) q([x1, y0, z1], [0, 0, -d], [0, h, 0], grain === "y");
    if (!skip.has("-x")) q([x0, y0, z0], [0, 0, d], [0, h, 0], grain === "y");
    if (!skip.has("+y")) q([x0, y1, z1], [w, 0, 0], [0, 0, -d], grain === "z");
    if (!skip.has("-y")) q([x0, y0, z0], [w, 0, 0], [0, 0, d], grain === "z");
    return this;
  }

  /** Box whose edges are softened by a narrow bevel with smooth shading. */
  private bevelBox(min: Vec3, max: Vec3, r: number, step: number, grainAxis?: "x" | "y" | "z") {
    const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const grain = grainAxis ?? (size[0] >= size[1] && size[0] >= size[2] ? "x" : size[1] >= size[2] ? "y" : "z");
    const axes = [0, 1, 2] as const;
    // Six inset faces.
    for (const axis of axes) {
      const ua = axis === 0 ? 2 : 0;
      const va = axis === 1 ? 2 : 1;
      for (const side of [1, -1]) {
        const origin: Vec3 = [...centre];
        origin[axis] += (side * size[axis]) / 2;
        const u: Vec3 = [0, 0, 0];
        const v: Vec3 = [0, 0, 0];
        // Pick the u direction so that u x v points outward.
        const flip = (axis === 1 ? -1 : axis === 0 ? -1 : 1) * side;
        u[ua] = flip * (size[ua] - 2 * r);
        v[va] = size[va] - 2 * r;
        origin[ua] -= u[ua] / 2;
        origin[va] -= v[va] / 2;
        const alongV = (va === 1 && grain === "y") || (va === 2 && grain === "z") || (ua === 2 && grain === "y");
        this.quad(origin, u, v, { step, turnGrain: alongV });
      }
    }
    // Twelve edge strips; each side keeps the normal of the face it meets, so
    // the shading rolls over the edge.
    for (const along of axes) {
      const [a, b] = axes.filter((axis) => axis !== along);
      for (const sa of [1, -1]) {
        for (const sb of [1, -1]) {
          const steps = Math.max(1, Math.round((size[along] - 2 * r) / Math.max(step, 0.04)));
          const na: Vec3 = [0, 0, 0];
          const nb: Vec3 = [0, 0, 0];
          na[a] = sa;
          nb[b] = sb;
          const first = this.vertexCount;
          for (let i = 0; i <= steps; i += 1) {
            const t = -size[along] / 2 + r + ((size[along] - 2 * r) * i) / steps;
            const pa: Vec3 = [...centre];
            const pb: Vec3 = [...centre];
            pa[along] += t;
            pb[along] += t;
            pa[a] += (sa * size[a]) / 2;
            pa[b] += sb * (size[b] / 2 - r);
            pb[a] += sa * (size[a] / 2 - r);
            pb[b] += (sb * size[b]) / 2;
            this.vertex(pa, na, t, 0);
            this.vertex(pb, nb, t, r);
          }
          // Orientation: compare the strip's face normal with the outward diagonal.
          const outward = sa * sb * (along === 1 ? -1 : 1);
          for (let i = 0; i < steps; i += 1) {
            const k = first + i * 2;
            if (outward > 0) this.indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
            else this.indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          }
        }
      }
    }
    // Eight corner triangles.
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        for (const sz of [1, -1]) {
          const at = (dx: number, dy: number, dz: number): Vec3 => [
            centre[0] + sx * (size[0] / 2 - dx),
            centre[1] + sy * (size[1] / 2 - dy),
            centre[2] + sz * (size[2] / 2 - dz),
          ];
          const x = this.vertex(at(0, r, r), [sx, 0, 0], 0, 0);
          const y = this.vertex(at(r, 0, r), [0, sy, 0], r, 0);
          const z = this.vertex(at(r, r, 0), [0, 0, sz], 0, r);
          if (sx * sy * sz > 0) this.indices.push(x, y, z);
          else this.indices.push(x, z, y);
        }
      }
    }
    return this;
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
