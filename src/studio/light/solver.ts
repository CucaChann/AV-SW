/**
 * Light solver: direct light with shadows plus bounced light, in lux.
 *
 * Bounced light is a radiosity solution over small surface cells. The rays that
 * say which cell sees which are traced once per room; after that, moving or
 * swapping a fixture only re-solves that fixture's layer, which is what makes
 * dragging a light update the room live.
 *
 * Every layer is solved for an output of 1 (white, full brightness). Dimming
 * and color changes are a weighted sum, done by `LightField.compose`.
 */
import type { Rgb } from "../photometry/color";
import { closestHit, HIT } from "./bvh";
import { directLight, type Light, type Receivers, type Vec3 } from "./lights";
import { NO_CELL, type Surfaces } from "./surfaces";

/** Rays per cell are traced in batches of this size. */
export const RAY_BATCH = 32;

/** Radical inverse in base 2: evenly spread values in 0..1. */
function radicalInverse(index: number) {
  let bits = index >>> 0;
  bits = ((bits << 16) | (bits >>> 16)) >>> 0;
  bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
  bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
  bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
  bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
  return bits * 2.3283064365386963e-10;
}

/** Repeatable pseudo-random value in 0..1 for a cell. */
function jitter(index: number, salt: number) {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const GOLDEN = 0.6180339887498949;

/**
 * Traces cosine-weighted rays from points and records the cell each one hits.
 * `out` holds (to - from) rows of (rayTo - rayFrom) cell ids.
 */
export function traceRays(
  surfaces: Surfaces,
  points: Float32Array,
  normals: Float32Array,
  from: number,
  to: number,
  rayFrom: number,
  rayTo: number,
  out: Uint16Array,
) {
  const { bvh, triangleCell } = surfaces;
  const rays = rayTo - rayFrom;
  for (let p = from; p < to; p += 1) {
    const nx = normals[p * 3];
    const ny = normals[p * 3 + 1];
    const nz = normals[p * 3 + 2];
    // Orthonormal frame around the normal (Duff et al. 2017).
    const sign = nz >= 0 ? 1 : -1;
    const a = -1 / (sign + nz);
    const b = nx * ny * a;
    const tx = 1 + sign * nx * nx * a;
    const ty = sign * b;
    const tz = -sign * nx;
    const bx = b;
    const by = sign + ny * ny * a;
    const bz = -ny;
    const shiftU = jitter(p, 1);
    const shiftV = jitter(p, 2);
    const ox = points[p * 3];
    const oy = points[p * 3 + 1];
    const oz = points[p * 3 + 2];
    for (let r = rayFrom; r < rayTo; r += 1) {
      let u = radicalInverse(r) + shiftU;
      if (u >= 1) u -= 1;
      let v = r * GOLDEN + shiftV;
      v -= Math.floor(v);
      const radius = Math.sqrt(u);
      const phi = 2 * Math.PI * v;
      const lx = radius * Math.cos(phi);
      const ly = radius * Math.sin(phi);
      const lz = Math.sqrt(Math.max(1e-6, 1 - u));
      const hit = closestHit(
        bvh,
        ox,
        oy,
        oz,
        lx * tx + ly * bx + lz * nx,
        lx * ty + ly * by + lz * ny,
        lx * tz + ly * bz + lz * nz,
      );
      out[(p - from) * rays + (r - rayFrom)] = hit ? triangleCell[HIT.triangle] : NO_CELL;
    }
  }
}

/** Paths followed from a point to tell whether it is inside something, and how many corners each may turn. */
const PATHS = 32;
const TURNS = 12;
/** Paths that may get away from a point inside: 1 in 10 does in a cabinet, 4 in 10 do between the leaves of a tree. */
const MAY_ESCAPE = 9;

/** Whether light that starts at a point ends up on the back of a surface. In the room it only ever meets fronts. */
function endsBehind({ bvh, triangleCell, cellNormal }: Surfaces, thin: Uint8Array, points: Float32Array, normals: Float32Array, i: number, path: number) {
  let [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
  let [nx, ny, nz] = [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
  for (let turn = 0; turn <= TURNS; turn += 1) {
    // Any direction plus the normal: spread the way a matt surface gives light back.
    const height = 1 - 2 * jitter(i * PATHS + path, turn * 2);
    const around = 2 * Math.PI * jitter(i * PATHS + path, turn * 2 + 1);
    const radius = Math.sqrt(1 - height * height);
    let dx = nx + radius * Math.cos(around);
    let dy = ny + height;
    let dz = nz + radius * Math.sin(around);
    const length = Math.hypot(dx, dy, dz) || 1;
    dx /= length;
    dy /= length;
    dz /= length;
    if (!closestHit(bvh, x, y, z, dx, dy, dz)) return false;
    const cell = triangleCell[HIT.triangle];
    if (cell === NO_CELL) return false;
    const o = cell * 3;
    const behind = dx * cellNormal[o] + dy * cellNormal[o + 1] + dz * cellNormal[o + 2] > 0;
    if (behind && thin[cell] === 0) return true;
    const side = behind ? -1 : 1;
    nx = cellNormal[o] * side;
    ny = cellNormal[o + 1] * side;
    nz = cellNormal[o + 2] * side;
    x += dx * HIT.distance + nx * 0.002;
    y += dy * HIT.distance + ny * 0.002;
    z += dz * HIT.distance + nz * 0.002;
  }
  return false;
}

/**
 * Finds points inside cabinets, mattresses and plinths. One look around isn't enough: many cabinets are hollow,
 * and what is seen first in there can be the underside of a counter, a front like any other.
 */
function findEnclosed(surfaces: Surfaces, points: Float32Array, normals: Float32Array) {
  const thin = new Uint8Array(surfaces.cellCount);
  surfaces.twoSided.forEach((value, i) => {
    if (value) thin[surfaces.sampleCell[i]] = 1;
  });
  return Uint8Array.from({ length: points.length / 3 }, (_, i) => {
    let escaped = 0;
    // Most points are out in the open, which shows after a few paths.
    for (let path = 0; path < PATHS && escaped <= MAY_ESCAPE; path += 1) if (!endsBehind(surfaces, thin, points, normals, i, path)) escaped += 1;
    return escaped <= MAY_ESCAPE ? 1 : 0;
  });
}

export type LayerSolution = {
  /** Lux per sample with every light in the layer at full output. */
  direct: Float32Array;
  /**
   * Sum of (direction to light x lux) per sample, xyz. Its length against
   * `direct` says how one-sided the light is; rough stone and slats need it to
   * show relief under a grazing light.
   */
  toward: Float32Array;
  /** Bounced lux per cell, RGB. */
  bounced: Float32Array;
};

type Contribution = { light: Light; index: Uint32Array; value: Float32Array; scale: number; layer: number };

/** Point a surface sample "sees" the light at. */
function lightPoint(light: Light, x: number, y: number, z: number, out: Vec3) {
  switch (light.kind) {
    case "point":
      out[0] = light.position[0];
      out[1] = light.position[1];
      out[2] = light.position[2];
      return;
    case "line": {
      const { start, end } = light;
      const vx = end[0] - start[0];
      const vy = end[1] - start[1];
      const vz = end[2] - start[2];
      const lengthSq = vx * vx + vy * vy + vz * vz || 1;
      const t = Math.min(1, Math.max(0, ((x - start[0]) * vx + (y - start[1]) * vy + (z - start[2]) * vz) / lengthSq));
      out[0] = start[0] + vx * t;
      out[1] = start[1] + vy * t;
      out[2] = start[2] + vz * t;
      return;
    }
    case "area":
      out[0] = light.center[0];
      out[1] = light.center[1];
      out[2] = light.center[2];
      return;
    case "sun":
      out[0] = x - light.axis[0] * 100;
      out[1] = y - light.axis[1] * 100;
      out[2] = z - light.axis[2] * 100;
  }
}

export class LightSolver {
  readonly surfaces: Surfaces;
  /** Rays traced so far per cell; grows in batches of RAY_BATCH. */
  rays = 0;
  private hits: Uint16Array[] = [];
  private contributions = new Map<string, Contribution>();
  private layers = new Map<number, LayerSolution>();
  private smoothing: { start: Uint32Array; cell: Uint16Array; weight: Float32Array } | null = null;

  constructor(surfaces: Surfaces) {
    this.surfaces = surfaces;
  }

  get receivers(): Receivers {
    return this.surfaces;
  }

  layerSolution(layer: number) {
    return this.layers.get(layer) ?? null;
  }

  /** Adds a finished batch of rays (rows of RAY_BATCH ids for every cell). */
  addRays(batch: Uint16Array) {
    this.hits.push(batch);
    this.rays += RAY_BATCH;
  }

  traceBatch() {
    const { surfaces } = this;
    const batch = new Uint16Array(surfaces.cellCount * RAY_BATCH);
    traceRays(
      surfaces,
      surfaces.cellPosition,
      surfaces.cellNormal,
      0,
      surfaces.cellCount,
      this.rays,
      this.rays + RAY_BATCH,
      batch,
    );
    this.addRays(batch);
  }

  /** Stores one light's direct light (lux per sample at an output of 1). */
  setContribution(light: Light, dense: Float32Array) {
    let used = 0;
    for (let i = 0; i < dense.length; i += 1) if (dense[i] > 0) used += 1;
    const index = new Uint32Array(used);
    const value = new Float32Array(used);
    let k = 0;
    for (let i = 0; i < dense.length; i += 1) {
      if (dense[i] > 0) {
        index[k] = i;
        value[k] = dense[i];
        k += 1;
      }
    }
    this.contributions.set(light.id, { light, index, value, scale: light.output, layer: light.layer });
  }

  /** Changes only the brightness or layer of a light whose shape is unchanged. */
  rescale(id: string, output: number, layer: number) {
    const existing = this.contributions.get(id);
    if (existing) {
      existing.scale = output;
      existing.layer = layer;
    }
  }

  removeLight(id: string) {
    this.contributions.delete(id);
  }

  solveLight(light: Light) {
    const dense = new Float32Array(this.surfaces.sampleCount);
    directLight(this.surfaces.bvh, this.surfaces, light, 0, this.surfaces.sampleCount, dense);
    this.setContribution(light, dense);
  }

  dropLayer(layer: number) {
    this.layers.delete(layer);
  }

  /**
   * Sums a layer's lights and lets the light bounce. `maxRays` trades accuracy
   * for speed while something is being dragged.
   */
  solveLayer(layer: number, options: { maxRays?: number; maxBounces?: number } = {}): LayerSolution {
    const { surfaces } = this;
    const { samples } = surfaces;
    const direct = new Float32Array(surfaces.sampleCount);
    const toward = new Float32Array(surfaces.sampleCount * 3);
    const at: Vec3 = [0, 0, 0];
    for (const item of this.contributions.values()) {
      if (item.layer !== layer) continue;
      const { light, index, value, scale } = item;
      for (let k = 0; k < index.length; k += 1) {
        const i = index[k];
        const o = i * 3;
        const lux = value[k] * scale;
        direct[i] += lux;
        lightPoint(light, samples[o], samples[o + 1], samples[o + 2], at);
        const dx = at[0] - samples[o];
        const dy = at[1] - samples[o + 1];
        const dz = at[2] - samples[o + 2];
        const share = lux / Math.max(1e-6, Math.sqrt(dx * dx + dy * dy + dz * dz));
        toward[o] += dx * share;
        toward[o + 1] += dy * share;
        toward[o + 2] += dz * share;
      }
    }

    const cellDirect = new Float32Array(surfaces.cellCount);
    for (let i = 0; i < surfaces.sampleCount; i += 1) {
      cellDirect[surfaces.sampleCell[i]] += direct[i] * (surfaces.area[i] + 1e-9);
    }
    for (let c = 0; c < surfaces.cellCount; c += 1) cellDirect[c] /= surfaces.cellArea[c];

    const previous = this.layers.get(layer)?.bounced;
    const bounced = this.bounce(cellDirect, previous, options.maxRays ?? Infinity, options.maxBounces ?? 12);
    this.layers.set(layer, { direct, toward, bounced });
    return { direct, toward, bounced: this.smooth(bounced) };
  }

  private bounce(cellDirect: Float32Array, start: Float32Array | undefined, maxRays: number, maxBounces: number) {
    const { cellCount, cellReflectance } = this.surfaces;
    const bounced = start && start.length === cellCount * 3 ? start.slice() : new Float32Array(cellCount * 3);
    const batches = this.hits.slice(0, Math.max(1, Math.ceil(maxRays / RAY_BATCH)));
    if (batches.length === 0) return bounced;
    const scale = 1 / (batches.length * RAY_BATCH);

    // Light leaving each cell. Updated in place, so every pass already uses this pass's results.
    const leaving = new Float32Array(cellCount * 3);
    for (let c = 0; c < cellCount; c += 1) {
      for (let k = 0; k < 3; k += 1) {
        leaving[c * 3 + k] = cellReflectance[c * 3 + k] * (cellDirect[c] + bounced[c * 3 + k]);
      }
    }
    for (let pass = 0; pass < maxBounces; pass += 1) {
      let change = 0;
      let level = 0;
      for (let c = 0; c < cellCount; c += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (const batch of batches) {
          const end = (c + 1) * RAY_BATCH;
          for (let k = c * RAY_BATCH; k < end; k += 1) {
            const h = batch[k] * 3;
            // Rays that left through a window point past the array.
            if (h >= leaving.length) continue;
            r += leaving[h];
            g += leaving[h + 1];
            b += leaving[h + 2];
          }
        }
        r *= scale;
        g *= scale;
        b *= scale;
        const o = c * 3;
        change += Math.abs(g - bounced[o + 1]);
        level += g;
        bounced[o] = r;
        bounced[o + 1] = g;
        bounced[o + 2] = b;
        leaving[o] = cellReflectance[o] * (cellDirect[c] + r);
        leaving[o + 1] = cellReflectance[o + 1] * (cellDirect[c] + g);
        leaving[o + 2] = cellReflectance[o + 2] * (cellDirect[c] + b);
      }
      if (change <= level * 0.003) break;
    }
    return bounced;
  }

  /** Averages each cell with its close neighbours to remove sampling grain. */
  private smooth(bounced: Float32Array) {
    const { start, cell, weight } = (this.smoothing ??= this.buildSmoothing());
    const { cellCount } = this.surfaces;
    const out = new Float32Array(cellCount * 3);
    for (let c = 0; c < cellCount; c += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = start[c]; k < start[c + 1]; k += 1) {
        const n = cell[k] * 3;
        const w = weight[k];
        r += bounced[n] * w;
        g += bounced[n + 1] * w;
        b += bounced[n + 2] * w;
      }
      out[c * 3] = r;
      out[c * 3 + 1] = g;
      out[c * 3 + 2] = b;
    }
    return out;
  }

  /** Neighbour lists come from cells that share samples in the blend table. Samples count by area: a rounded edge has many tiny ones. */
  private buildSmoothing() {
    const { sampleCount, sampleCell, blendCell, blendWeight, cellCount, area } = this.surfaces;
    const lists: Array<Map<number, number>> = Array.from({ length: cellCount }, () => new Map());
    for (let i = 0; i < sampleCount; i += 1) {
      const own = lists[sampleCell[i]];
      for (let k = 0; k < 4; k += 1) {
        const w = blendWeight[i * 4 + k] * (area[i] + 1e-9);
        if (w > 0) own.set(blendCell[i * 4 + k], (own.get(blendCell[i * 4 + k]) ?? 0) + w);
      }
    }
    const start = new Uint32Array(cellCount + 1);
    for (let c = 0; c < cellCount; c += 1) start[c + 1] = start[c] + Math.max(1, lists[c].size);
    const cell = new Uint16Array(start[cellCount]);
    const weight = new Float32Array(start[cellCount]);
    for (let c = 0; c < cellCount; c += 1) {
      let k = start[c];
      if (lists[c].size === 0) {
        cell[k] = c;
        weight[k] = 1;
        continue;
      }
      let total = 0;
      for (const w of lists[c].values()) total += w;
      for (const [n, w] of lists[c]) {
        cell[k] = n;
        weight[k] = w / total;
        k += 1;
      }
    }
    return { start, cell, weight };
  }

  /**
   * Lux at free points (a work-plane grid, a light meter) for each layer.
   * Returns, per layer, RGB triples for white light at full output. Points
   * inside something are dark, whatever shines on the outside of it.
   */
  probe(points: Float32Array, normals: Float32Array, lights: Light[], rays = 192) {
    const count = points.length / 3;
    const { surfaces } = this;
    const hits = new Uint16Array(count * rays);
    traceRays(surfaces, points, normals, 0, count, 0, rays, hits);
    const enclosed = findEnclosed(surfaces, points, normals);
    const results = new Map<number, Float32Array>();
    const forLayer = (layer: number) => {
      let values = results.get(layer);
      if (!values) results.set(layer, (values = new Float32Array(count * 3)));
      return values;
    };
    const dense = new Float32Array(count);
    for (const light of lights) {
      directLight(surfaces.bvh, { samples: points, normals }, light, 0, count, dense);
      const values = forLayer(light.layer);
      for (let i = 0; i < count; i += 1) {
        if (enclosed[i]) continue;
        const lux = dense[i] * light.output;
        values[i * 3] += lux;
        values[i * 3 + 1] += lux;
        values[i * 3 + 2] += lux;
      }
    }
    for (const [layer, solution] of this.layers) {
      const values = forLayer(layer);
      const cellDirect = new Float32Array(surfaces.cellCount);
      for (let i = 0; i < surfaces.sampleCount; i += 1) {
        cellDirect[surfaces.sampleCell[i]] += solution.direct[i] * (surfaces.area[i] + 1e-9);
      }
      for (let i = 0; i < count; i += 1) {
        if (enclosed[i]) continue;
        for (let r = 0; r < rays; r += 1) {
          const h = hits[i * rays + r];
          if (h === NO_CELL) continue;
          const lux = cellDirect[h] / surfaces.cellArea[h];
          for (let k = 0; k < 3; k += 1) {
            values[i * 3 + k] +=
              (surfaces.cellReflectance[h * 3 + k] * (lux + solution.bounced[h * 3 + k])) / rays;
          }
        }
      }
    }
    return results;
  }
}

export type LayerMix = {
  /** 0 to 1 light output (not dimmer position). */
  level: number;
  /** Tint with luminance 1. */
  color: [number, number, number];
};

/** Combines solved layers into the light each vertex shows. Runs on the main thread. */
export class LightField {
  private layers = new Map<number, LayerSolution>();
  private cells: Float32Array;

  constructor(
    readonly sampleCount: number,
    readonly cellCount: number,
    private readonly blendCell: Uint16Array,
    private readonly blendWeight: Float32Array,
  ) {
    this.cells = new Float32Array(cellCount * 3);
  }

  setLayer(layer: number, solution: LayerSolution) {
    this.layers.set(layer, solution);
  }

  removeLayer(layer: number) {
    this.layers.delete(layer);
  }

  get layerIds() {
    return [...this.layers.keys()];
  }

  /** Lux per sample straight from a layer's lights at full output, or null while that isn't known. */
  directOf(layer: number): Float32Array | null {
    return this.layers.get(layer)?.direct ?? null;
  }

  /**
   * Average light on the surfaces per layer, as RGB lux for white lamps at full
   * output. The tint is what the room's own colors add. `weights` holds the
   * share of each sample.
   */
  averages(weights: Float32Array): Map<number, Rgb> {
    const { sampleCount, cellCount, blendCell, blendWeight } = this;
    const share = new Float32Array(cellCount);
    for (let k = 0; k < sampleCount * 4; k += 1) share[blendCell[k]] += blendWeight[k] * weights[k >> 2];
    const result = new Map<number, Rgb>();
    for (const [layer, { direct, bounced }] of this.layers) {
      let lamps = 0;
      for (let i = 0; i < sampleCount; i += 1) lamps += direct[i] * weights[i];
      const rgb: Rgb = [lamps, lamps, lamps];
      for (let c = 0; c < cellCount; c += 1) {
        rgb[0] += bounced[c * 3] * share[c];
        rgb[1] += bounced[c * 3 + 1] * share[c];
        rgb[2] += bounced[c * 3 + 2] * share[c];
      }
      result.set(layer, rgb);
    }
    return result;
  }

  /**
   * Lux (RGB) per sample into `out`, and the direction-weighted direct light
   * into `toward` when given (both 3 floats per sample).
   */
  compose(mix: Map<number, LayerMix>, out: Float32Array, toward?: Float32Array) {
    const { sampleCount, cellCount, cells, blendCell, blendWeight } = this;
    cells.fill(0);
    const active: Array<{ direct: Float32Array; toward: Float32Array; level: number; r: number; g: number; b: number }> = [];
    for (const [layer, solution] of this.layers) {
      const settings = mix.get(layer);
      if (!settings || settings.level <= 0) continue;
      const r = settings.color[0] * settings.level;
      const g = settings.color[1] * settings.level;
      const b = settings.color[2] * settings.level;
      active.push({ direct: solution.direct, toward: solution.toward, level: settings.level, r, g, b });
      const { bounced } = solution;
      for (let c = 0; c < cellCount; c += 1) {
        cells[c * 3] += bounced[c * 3] * r;
        cells[c * 3 + 1] += bounced[c * 3 + 1] * g;
        cells[c * 3 + 2] += bounced[c * 3 + 2] * b;
      }
    }
    for (let i = 0; i < sampleCount; i += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let x = 0;
      let y = 0;
      let z = 0;
      for (let k = i * 4; k < i * 4 + 4; k += 1) {
        const w = blendWeight[k];
        if (w === 0) continue;
        const c = blendCell[k] * 3;
        r += cells[c] * w;
        g += cells[c + 1] * w;
        b += cells[c + 2] * w;
      }
      for (let a = 0; a < active.length; a += 1) {
        const item = active[a];
        const lux = item.direct[i];
        if (lux === 0) continue;
        r += lux * item.r;
        g += lux * item.g;
        b += lux * item.b;
        x += item.toward[i * 3] * item.level;
        y += item.toward[i * 3 + 1] * item.level;
        z += item.toward[i * 3 + 2] * item.level;
      }
      out[i * 3] = r;
      out[i * 3 + 1] = g;
      out[i * 3 + 2] = b;
      if (toward) {
        toward[i * 3] = x;
        toward[i * 3 + 1] = y;
        toward[i * 3 + 2] = z;
      }
    }
  }
}
