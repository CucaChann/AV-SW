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
import { HIT } from "./bvh";
import { isTouched, samplesNow, type Change } from "./change";
import { directLight, type Light, type Receivers, type Vec3 } from "./lights";
import { NO_CELL, type Surfaces } from "./surfaces";
import { closestHit, isBlocked } from "./walls";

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
/** Another number whose multiples spread evenly, apart from those of the golden ratio. */
const PLASTIC = 0.7548776662466927;

/**
 * Traces cosine-weighted rays from points and records the cell each one hits.
 * `out` holds (to - from) rows of (rayTo - rayFrom) cell ids.
 *
 * Light is known at the corners of triangles, so a hit goes to one of the three, the near ones more often.
 * Always taking the same corner would move all light half a triangle to one side.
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
  const { bvh, cornerCell } = surfaces;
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
    const shiftCorner = jitter(p, 3);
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
      if (!hit) {
        out[(p - from) * rays + (r - rayFrom)] = NO_CELL;
        continue;
      }
      let pick = r * PLASTIC + shiftCorner;
      pick -= Math.floor(pick);
      const corner = pick < HIT.u ? 1 : pick < HIT.u + HIT.v ? 2 : 0;
      out[(p - from) * rays + (r - rayFrom)] = cornerCell[HIT.triangle * 3 + corner];
    }
  }
}

/** Paths followed from a point to tell whether it is inside something, and how many corners each may turn. */
const PATHS = 32;
const TURNS = 12;
/** Paths that may get away from a point inside: 1 in 10 does in a cabinet, 4 in 10 do between the leaves of a tree. */
const MAY_ESCAPE = 9;

/** Whether light that starts at a point ends up on the back of a surface. In the room it only ever meets fronts. */
function endsBehind({ bvh, cornerCell, cellNormal }: Surfaces, thin: Uint8Array, points: Float32Array, normals: Float32Array, i: number, path: number) {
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
    const cell = cornerCell[HIT.triangle * 3];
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

/** Light that falls on less than this share of a room is looked for on purpose. */
const FOCUSED = 0.05;
/** Rays sent there from each point, and how many look around at random to compare with. */
const AIMED = 32;
const AROUND = 256;

type Bright = {
  /** Chance that an aimed ray goes to a cell, 0 for most of them. */
  chance: Float32Array;
  /** The cells that have one, with the chance of it or one before it. */
  cells: Uint16Array;
  upTo: Float32Array;
  cellDirect: Float32Array;
};
type Focus = Bright & {
  /** Lux per cell from the aimed rays, RGB. */
  arriving: Float32Array;
};

/**
 * Finds the few places that give back most of a layer's light: the floor under a toe kick, a patch of sun.
 * Rays in random directions seldom hit them, so what they light would look blotchy. Null when the light is spread out.
 */
function findBright({ cellCount, cellArea, cellReflectance }: Surfaces, cellDirect: Float32Array): Bright | null {
  const back = cellDirect.map((lux, c) => lux * (0.2126 * cellReflectance[c * 3] + 0.7152 * cellReflectance[c * 3 + 1] + 0.0722 * cellReflectance[c * 3 + 2]));
  let room = 0;
  let sum = 0;
  let squares = 0;
  for (let c = 0; c < cellCount; c += 1) {
    room += cellArea[c];
    sum += back[c] * cellArea[c];
    squares += back[c] ** 2 * cellArea[c];
  }
  if (sum <= 0 || sum ** 2 / (squares * room) > FOCUSED) return null;
  const least = (4 * sum) / room;
  const chance = back.map((lux, c) => (lux > least ? lux * cellArea[c] : 0));
  const total = chance.reduce((all, value) => all + value, 0);
  const cells: number[] = [];
  const upTo: number[] = [];
  let before = 0;
  for (let c = 0; c < cellCount; c += 1) {
    if (chance[c] === 0) continue;
    chance[c] /= total;
    before += chance[c];
    cells.push(c);
    upTo.push(before);
  }
  return { chance, cells: Uint16Array.from(cells), upTo: Float32Array.from(upTo), cellDirect };
}

/** Share of what a point sees that is taken up by a cell, with nothing in between; 0 from behind. */
function formFactor({ cellPosition, cellNormal, cellArea }: Surfaces, points: Float32Array, normals: Float32Array, i: number, c: number) {
  const p = i * 3;
  const o = c * 3;
  const dx = cellPosition[o] - points[p];
  const dy = cellPosition[o + 1] - points[p + 1];
  const dz = cellPosition[o + 2] - points[p + 2];
  const facing = dx * normals[p] + dy * normals[p + 1] + dz * normals[p + 2];
  const turned = -(dx * cellNormal[o] + dy * cellNormal[o + 1] + dz * cellNormal[o + 2]);
  if (facing <= 0 || turned <= 0) return 0;
  const d2 = dx * dx + dy * dy + dz * dz;
  return (facing * turned * cellArea[c]) / (d2 * (Math.PI * d2 + cellArea[c]));
}

/**
 * Light can come from a bright cell by a random ray and by an aimed one. This is the part that counts
 * when it was a random one; `aim` adds the rest. Each has the larger part where it is the more reliable
 * (the balance heuristic, Veach 1997).
 */
function foundByChance(surfaces: Surfaces, { chance }: Bright, points: Float32Array, normals: Float32Array, i: number, c: number) {
  const seen = AROUND * formFactor(surfaces, points, normals, i, c);
  return seen === 0 ? 1 : seen / (seen + AIMED * chance[c]);
}

/** Adds the light that points get straight back from the bright cells, in lux (RGB). */
function aim(surfaces: Surfaces, { chance, cells, upTo, cellDirect }: Bright, points: Float32Array, normals: Float32Array, from: number, to: number, out: Float32Array) {
  const { bvh, cellPosition, cellReflectance } = surfaces;
  for (let i = from; i < to; i += 1) {
    for (let k = 0; k < AIMED; k += 1) {
      const u = (k + jitter(i, k + 11)) / AIMED;
      let low = 0;
      let high = cells.length - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (upTo[middle] < u) low = middle + 1;
        else high = middle;
      }
      const c = cells[low];
      const share = formFactor(surfaces, points, normals, i, c);
      if (share === 0) continue;
      const o = c * 3;
      if (isBlocked(bvh, points[i * 3], points[i * 3 + 1], points[i * 3 + 2], cellPosition[o], cellPosition[o + 1], cellPosition[o + 2])) continue;
      const lux = (cellDirect[c] * share) / (AROUND * share + AIMED * chance[c]);
      out[i * 3] += cellReflectance[o] * lux;
      out[i * 3 + 1] += cellReflectance[o + 1] * lux;
      out[i * 3 + 2] += cellReflectance[o + 2] * lux;
    }
  }
}

/** Bounced light is averaged over this share of how far a place sees, and never further than this many meters. */
const REACH = 0.3;
const LONGEST_REACH = 0.9;
/** Cells that face another way count less: not at all from 25 degrees. */
const TURN = 3.27;
/** Side of the boxes that cells are sorted into, in meters. */
const BOX = 0.3;
/** Batches of rays that tell how far a cell sees. */
const LOOKS = 3;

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

/** The same with only the samples that its lights reach: in a home that is one room out of many. */
export type PackedLayer = LayerSolution & {
  /** Which samples `direct` and `toward` are about. */
  index: Uint32Array;
};

/** Which of these values aren't zero. */
function placesOf(values: Float32Array): Uint32Array {
  let used = 0;
  for (let i = 0; i < values.length; i += 1) if (values[i] > 0) used += 1;
  const index = new Uint32Array(used);
  let k = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] > 0) {
      index[k] = i;
      k += 1;
    }
  }
  return index;
}

export function packed({ direct, toward, bounced }: LayerSolution): PackedLayer {
  const index = placesOf(direct);
  const few = new Float32Array(index.length * 3);
  for (let k = 0; k < index.length; k += 1) for (let axis = 0; axis < 3; axis += 1) few[k * 3 + axis] = toward[index[k] * 3 + axis];
  return { index, direct: Float32Array.from(index, (i) => direct[i]), toward: few, bounced };
}

/** What is kept of a solved layer: lux on each cell, straight from the lights and, as RGB, from other surfaces. */
type Solved = { cellDirect: Float32Array; bounced: Float32Array };

type Contribution = { light: Light; index: Uint32Array; value: Float32Array; scale: number; layer: number };

/** Point a surface sample "sees" the light at. */
export function lightPoint(light: Light, x: number, y: number, z: number, out: Vec3) {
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
    case "ring": {
      // The middle of its light: toward the side of the ring that is closer, and more so the closer that is.
      const { center, halfU, halfV } = light;
      const [dx, dy, dz] = [x - center[0], y - center[1], z - center[2]];
      const radiusSq = halfU[0] ** 2 + halfU[1] ** 2 + halfU[2] ** 2;
      const u = dx * halfU[0] + dy * halfU[1] + dz * halfU[2];
      const v = dx * halfV[0] + dy * halfV[1] + dz * halfV[2];
      // Every piece counts with one over its distance squared, and that adds up to this.
      const around = dx * dx + dy * dy + dz * dz + radiusSq;
      const by = 2 / Math.max(1e-9, around + Math.sqrt(Math.max(0, around * around - 4 * (u * u + v * v))));
      for (let i = 0; i < 3; i += 1) out[i] = center[i] + by * (u * halfU[i] + v * halfV[i]);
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
  private layers = new Map<number, Solved>();
  private focus = new Map<number, Focus>();
  private smoothing: { looks: number; start: Uint32Array; cell: Uint16Array; weight: Float32Array } | null = null;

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
    const index = placesOf(dense);
    const value = Float32Array.from(index, (i) => dense[i]);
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

  /** Takes over the lights of the room as it was that the change doesn't touch. Returns their ids. */
  keepLights(last: LightSolver, { same, boxes }: Change): string[] {
    const now = samplesNow(last.surfaces, this.surfaces, same);
    const kept = [...last.contributions.values()].filter(({ light, index }) => !isTouched(light, last.surfaces.samples, index, boxes));
    for (const item of kept) this.contributions.set(item.light.id, { ...item, index: item.index.map((i) => now[i]) });
    return kept.map(({ light }) => light.id);
  }

  solveLight(light: Light) {
    const dense = new Float32Array(this.surfaces.sampleCount);
    directLight(this.surfaces.bvh, this.surfaces, light, 0, this.surfaces.sampleCount, dense);
    this.setContribution(light, dense);
  }

  dropLayer(layer: number) {
    this.layers.delete(layer);
    this.focus.delete(layer);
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
    // While something is being dragged there is no time for this.
    const focus = this.focusOf(layer, cellDirect, options.maxRays !== undefined);
    const bounced = this.bounce(cellDirect, focus, previous, options.maxRays ?? Infinity, options.maxBounces ?? 12);
    this.layers.set(layer, { cellDirect, bounced });
    return { direct, toward, bounced: this.smooth(bounced) };
  }

  /** The bright places of a layer with what every cell gets from them, when its light falls on a small part of the room. */
  private focusOf(layer: number, cellDirect: Float32Array, hurried: boolean) {
    const known = this.focus.get(layer);
    if (known && known.cellDirect.every((lux, c) => lux === cellDirect[c])) return known;
    this.focus.delete(layer);
    if (hurried) return null;
    const bright = findBright(this.surfaces, cellDirect);
    if (!bright) return null;
    const { cellCount, cellPosition, cellNormal } = this.surfaces;
    const focus = { ...bright, cellDirect, arriving: new Float32Array(cellCount * 3) };
    aim(this.surfaces, bright, cellPosition, cellNormal, 0, cellCount, focus.arriving);
    this.focus.set(layer, focus);
    return focus;
  }

  private bounce(cellDirect: Float32Array, focus: Focus | null, start: Float32Array | undefined, maxRays: number, maxBounces: number) {
    const { surfaces } = this;
    const { cellCount, cellReflectance, cellPosition, cellNormal } = surfaces;
    const batches = this.hits.slice(0, Math.max(1, Math.ceil(maxRays / RAY_BATCH)));
    if (batches.length === 0) return start?.slice() ?? new Float32Array(cellCount * 3);
    const scale = 1 / (batches.length * RAY_BATCH);

    // Straight light, back from the first surface it falls on.
    const first = focus?.arriving.slice() ?? new Float32Array(cellCount * 3);
    for (let c = 0; c < cellCount; c += 1) {
      const o = c * 3;
      for (const batch of batches) {
        const end = (c + 1) * RAY_BATCH;
        for (let k = c * RAY_BATCH; k < end; k += 1) {
          const h = batch[k];
          if (h === NO_CELL || cellDirect[h] === 0) continue;
          let lux = cellDirect[h] * scale;
          if (focus && focus.chance[h] > 0) lux *= foundByChance(surfaces, focus, cellPosition, cellNormal, c, h);
          first[o] += cellReflectance[h * 3] * lux;
          first[o + 1] += cellReflectance[h * 3 + 1] * lux;
          first[o + 2] += cellReflectance[h * 3 + 2] * lux;
        }
      }
    }

    // Then from everything that lights. Updated in place, so every pass already uses this pass's results.
    const bounced = start && start.length === cellCount * 3 ? start.slice() : first.slice();
    const leaving = bounced.map((lux, i) => lux * cellReflectance[i]);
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
        const o = c * 3;
        r = first[o] + r * scale;
        g = first[o + 1] + g * scale;
        b = first[o + 2] + b * scale;
        change += Math.abs(g - bounced[o + 1]);
        level += g;
        bounced[o] = r;
        bounced[o + 1] = g;
        bounced[o + 2] = b;
        leaving[o] = cellReflectance[o] * r;
        leaving[o + 1] = cellReflectance[o + 1] * g;
        leaving[o + 2] = cellReflectance[o + 2] * b;
      }
      if (change <= level * 0.003) break;
    }
    return bounced;
  }

  /** Averages each cell with others around it to remove sampling grain. */
  private smooth(bounced: Float32Array) {
    // The first few rays give a rough idea of how far each cell sees. It is made better once.
    const looks = Math.min(LOOKS, this.hits.length);
    if (this.smoothing?.looks !== looks) this.smoothing = { looks, ...this.buildSmoothing() };
    const { start, cell, weight } = this.smoothing;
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

  /** How far each cell sees: the harmonic mean, which one near surface pulls down a lot. */
  private views() {
    const { cellCount, cellPosition } = this.surfaces;
    const batches = this.hits.slice(0, LOOKS);
    return Float32Array.from({ length: cellCount }, (_, c) => {
      let sum = 0;
      for (const batch of batches) {
        for (let k = c * RAY_BATCH; k < (c + 1) * RAY_BATCH; k += 1) {
          const h = batch[k];
          if (h === NO_CELL) continue;
          const dx = cellPosition[h * 3] - cellPosition[c * 3];
          const dy = cellPosition[h * 3 + 1] - cellPosition[c * 3 + 1];
          const dz = cellPosition[h * 3 + 2] - cellPosition[c * 3 + 2];
          sum += 1 / Math.max(0.02, Math.sqrt(dx * dx + dy * dy + dz * dz));
        }
      }
      return sum > 0 ? (batches.length * RAY_BATCH) / sum : Infinity;
    });
  }

  /**
   * What each cell is averaged with. Bounced light changes slowly on an open ceiling and quickly in a corner or
   * a shelf, so the reach follows how far a cell sees, the rule irradiance caching goes by. Both cells have to
   * see that far: the floor under a rug lies right beside the floor around it, but in the dark.
   */
  private buildSmoothing() {
    const { cellCount, cellPosition: at, cellNormal: facing, cellArea } = this.surfaces;
    const reach = this.views().map((view) => Math.min(LONGEST_REACH, view * REACH));

    // Cells sorted into boxes, to find those nearby.
    const keys = new Int32Array(cellCount * 3).map((_, i) => Math.floor(at[i] / BOX));
    const slots = 1 << 15;
    const slotOf = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (slots - 1);
    const head = new Int32Array(slots).fill(-1);
    const next = new Int32Array(cellCount);
    for (let c = 0; c < cellCount; c += 1) {
      const slot = slotOf(keys[c * 3], keys[c * 3 + 1], keys[c * 3 + 2]);
      next[c] = head[slot];
      head[slot] = c;
    }

    const start = new Uint32Array(cellCount + 1);
    let cell = new Uint16Array(cellCount * 24);
    let weight = new Float32Array(cellCount * 24);
    let used = 0;
    for (let c = 0; c < cellCount; c += 1) {
      const o = c * 3;
      const own = reach[c];
      if (used + cellCount > cell.length) {
        const [ids, shares] = [new Uint16Array(cell.length * 2 + cellCount), new Float32Array(cell.length * 2 + cellCount)];
        ids.set(cell);
        shares.set(weight);
        [cell, weight] = [ids, shares];
      }
      const first = used;
      let total = 0;
      const [x0, y0, z0] = [0, 1, 2].map((axis) => Math.floor((at[o + axis] - own) / BOX));
      const [x1, y1, z1] = [0, 1, 2].map((axis) => Math.floor((at[o + axis] + own) / BOX));
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          for (let z = z0; z <= z1; z += 1) {
            for (let n = head[slotOf(x, y, z)]; n >= 0; n = next[n]) {
              const q = n * 3;
              if (n === c || keys[q] !== x || keys[q + 1] !== y || keys[q + 2] !== z) continue;
              const far = Math.min(own, reach[n]);
              const dx = at[q] - at[o];
              const dy = at[q + 1] - at[o + 1];
              const dz = at[q + 2] - at[o + 2];
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 >= far * far) continue;
              const alike = facing[o] * facing[q] + facing[o + 1] * facing[q + 1] + facing[o + 2] * facing[q + 2];
              // One above the other, like two shelves, isn't one surface.
              const step = (dx * (facing[o] + facing[q]) + dy * (facing[o + 1] + facing[q + 1]) + dz * (facing[o + 2] + facing[q + 2])) / 2;
              if (Math.abs(step) > 0.02 + far * 0.05) continue;
              const near = 1 - Math.sqrt(d2) / far - TURN * Math.sqrt(Math.max(0, 1 - alike));
              if (near <= 0) continue;
              cell[used] = n;
              weight[used] = near * near * cellArea[n];
              total += weight[used];
              used += 1;
            }
          }
        }
      }
      cell[used] = c;
      weight[used] = Math.max(cellArea[c], 1e-9);
      total += weight[used];
      used += 1;
      for (let k = first; k < used; k += 1) weight[k] /= total;
      start[c + 1] = used;
    }
    return { start, cell: cell.slice(0, used), weight: weight.slice(0, used) };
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
    for (const [layer, { cellDirect, bounced }] of this.layers) {
      const values = forLayer(layer);
      const focus = this.focus.get(layer);
      const aimed = new Float32Array(count * 3);
      if (focus) aim(surfaces, focus, points, normals, 0, count, aimed);
      for (let i = 0; i < count; i += 1) {
        if (enclosed[i]) continue;
        for (let k = 0; k < 3; k += 1) values[i * 3 + k] += aimed[i * 3 + k];
        for (let r = 0; r < rays; r += 1) {
          const h = hits[i * rays + r];
          if (h === NO_CELL) continue;
          let lux = cellDirect[h];
          if (focus && focus.chance[h] > 0) lux *= foundByChance(surfaces, focus, points, normals, i, h);
          for (let k = 0; k < 3; k += 1) {
            values[i * 3 + k] +=
              (surfaces.cellReflectance[h * 3 + k] * (lux + bounced[h * 3 + k])) / rays;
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
  private layers = new Map<number, PackedLayer>();
  private cells: Float32Array;

  constructor(
    readonly sampleCount: number,
    readonly cellCount: number,
    private readonly blendCell: Uint16Array,
    private readonly blendWeight: Float32Array,
  ) {
    this.cells = new Float32Array(cellCount * 3);
  }

  setLayer(layer: number, solution: LayerSolution | PackedLayer) {
    this.layers.set(layer, "index" in solution ? solution : packed(solution));
  }

  removeLayer(layer: number) {
    this.layers.delete(layer);
  }

  get layerIds() {
    return [...this.layers.keys()];
  }

  /** A layer's light at full output, or null while that isn't known. */
  layer(layer: number): PackedLayer | null {
    return this.layers.get(layer) ?? null;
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
    for (const [layer, { index, direct, bounced }] of this.layers) {
      let lamps = 0;
      for (let k = 0; k < index.length; k += 1) lamps += direct[k] * weights[index[k]];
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
    toward?.fill(0);
    const active = [...this.layers].flatMap(([layer, solution]) => {
      const { level, color } = mix.get(layer) ?? { level: 0, color: [0, 0, 0] };
      return level > 0 ? [{ ...solution, level, r: color[0] * level, g: color[1] * level, b: color[2] * level }] : [];
    });
    for (const { bounced, r, g, b } of active) {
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
      for (let k = i * 4; k < i * 4 + 4; k += 1) {
        const w = blendWeight[k];
        if (w === 0) continue;
        const c = blendCell[k] * 3;
        r += cells[c] * w;
        g += cells[c + 1] * w;
        b += cells[c + 2] * w;
      }
      out[i * 3] = r;
      out[i * 3 + 1] = g;
      out[i * 3 + 2] = b;
    }
    for (const { index, direct, toward: from, level, r, g, b } of active) {
      for (let k = 0; k < index.length; k += 1) {
        const o = index[k] * 3;
        out[o] += direct[k] * r;
        out[o + 1] += direct[k] * g;
        out[o + 2] += direct[k] * b;
        if (!toward) continue;
        toward[o] += from[k * 3] * level;
        toward[o + 1] += from[k * 3 + 1] * level;
        toward[o + 2] += from[k * 3 + 2] * level;
      }
    }
  }
}
