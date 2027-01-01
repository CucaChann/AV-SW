/**
 * Turns scene meshes into what the light solver works on:
 *
 * - samples: one point per vertex, where direct light is measured and drawn;
 * - cells: small patches of neighbouring samples (about 12 cm) that exchange
 *   bounced light with each other;
 * - a smooth interpolation from cells back to samples.
 */
import { buildBvh } from "./bvh";
import { NET_RUN, type Net } from "./lights";
import type { Walls } from "./walls";

export type SolverMesh = {
  /** Tells it from the others, and by which it is known again after a change. */
  name?: string;
  /** World-space metres. */
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Average diffuse reflectance (linear RGB) used for bounced light. */
  reflectance: [number, number, number];
  /** Blocks light and catches bounce rays. */
  occludes: boolean;
  /** Lit and drawn; false for shadow-only stand-ins. */
  receives: boolean;
  /** Thin surfaces (leaves, drapery) lit from either side. */
  twoSided?: boolean;
  /** Size of the bounce cells, metres. */
  cellSize?: number;
};

export type Surfaces = {
  sampleCount: number;
  /** xyz per sample, nudged off the surface so rays start in the open. */
  samples: Float32Array;
  normals: Float32Array;
  twoSided: Uint8Array;
  /** Surface area each sample stands for, m2. */
  area: Float32Array;
  /** Neighboring samples, on surfaces coarse enough to show where a shadow falls between them. */
  net: Net;
  /** First sample of every receiving mesh, in input order; -1 for meshes that aren't lit. */
  meshOffset: Int32Array;

  cellCount: number;
  cellPosition: Float32Array;
  cellNormal: Float32Array;
  cellReflectance: Float32Array;
  cellArea: Float32Array;
  /** Cell of each sample. */
  sampleCell: Uint16Array;
  /** Four cells and weights per sample, for smooth bounced light. */
  blendCell: Uint16Array;
  blendWeight: Float32Array;

  bvh: Walls;
  /** Cells at the three corners of each occluding triangle (original order), or NO_CELL. */
  cornerCell: Uint16Array;
};

/** All that another thread can take over instead of copying it. */
export const buffersOf = ({ bvh, net, ...own }: Surfaces): ArrayBuffer[] =>
  [own, net, bvh].flatMap((part) => Object.values(part)).flatMap((value) => (ArrayBuffer.isView(value) ? [value.buffer as ArrayBuffer] : []));

export const NO_CELL = 65535;
/** Highest cell count; leaves room for the NO_CELL marker in 16 bits. */
export const MAX_CELLS = 60000;
const SURFACE_OFFSET = 0.002;
const DEFAULT_CELL = 0.14;
/** Cells this far above or below a sample's surface, as a share of the blending distance, belong to another surface. */
const OTHER_LEVEL = 0.2;
/** A flat surface this much deeper than another, as a share of a cell, gets cells of its own: a frame in the wall behind its casing. */
const DEEPER = 0.25;

/** Mixes five small integers into a table slot. */
function hash5(a: number, b: number, c: number, d: number, e: number, mask: number) {
  let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae3d) ^ Math.imul(c, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 13), 0x165667b1) ^ Math.imul(d, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca77) ^ Math.imul(e, 0xc2b2ae3d);
  return (h ^ (h >>> 14)) & mask;
}

/** Cells found by (mesh, facing, grid position), open addressing. */
class CellTable {
  private slots = new Int32Array(1 << 18).fill(-1);
  private keys: number[] = [];
  count = 0;

  /** Index of the cell with this key, and whether it is new. */
  find(mesh: number, side: number, x: number, y: number, z: number): number {
    const mask = this.slots.length - 1;
    let slot = hash5(mesh, side, x, y, z, mask);
    for (;;) {
      const cell = this.slots[slot];
      if (cell < 0) {
        const created = this.count;
        this.slots[slot] = created;
        this.keys.push(mesh, side, x, y, z);
        this.count += 1;
        return created;
      }
      const k = cell * 5;
      if (
        this.keys[k] === mesh &&
        this.keys[k + 1] === side &&
        this.keys[k + 2] === x &&
        this.keys[k + 3] === y &&
        this.keys[k + 4] === z
      ) {
        return cell;
      }
      slot = (slot + 1) & mask;
    }
  }
}

/** Splits a direction into 14 rough facings, so cells never wrap around an edge. */
function facing(x: number, y: number, z: number) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  if (ax > 0.8) return x > 0 ? 0 : 1;
  if (ay > 0.8) return y > 0 ? 2 : 3;
  if (az > 0.8) return z > 0 ? 4 : 5;
  return 6 + (x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0);
}

/** What of a mesh lies in one place of the grid and faces one way: from the lowest to the highest level, or all around a bend. */
type Flat = { normal: [number, number, number]; low: number; high: number; bent: boolean };

const levelIn = ({ normal }: Flat, samples: Float32Array, s: number) => samples[s] * normal[0] + samples[s + 1] * normal[1] + samples[s + 2] * normal[2];

export function buildSurfaces(meshes: SolverMesh[]): Surfaces {
  let scale = 1;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const surfaces = tryBuild(meshes, scale);
    if (surfaces) return surfaces;
    // Too many cells for 16-bit ids: use larger ones. Only very large scenes get here.
    scale *= 1.35;
  }
  throw new RangeError("There is too much in the room.");
}

function tryBuild(meshes: SolverMesh[], cellScale: number): Surfaces | null {
  let sampleCount = 0;
  let triangleCount = 0;
  const meshOffset = new Int32Array(meshes.length).fill(-1);
  meshes.forEach((mesh, index) => {
    if (mesh.receives) {
      meshOffset[index] = sampleCount;
      sampleCount += mesh.positions.length / 3;
    }
    if (mesh.occludes) triangleCount += mesh.indices.length / 3;
  });

  const samples = new Float32Array(sampleCount * 3);
  const normals = new Float32Array(sampleCount * 3);
  const twoSided = new Uint8Array(sampleCount);
  const area = new Float32Array(sampleCount);
  const sampleCell = new Uint16Array(sampleCount);

  const places = new CellTable();
  const flats: Flat[] = [];
  const table = new CellTable();
  const cellSum: number[] = [];
  const cellMesh: number[] = [];
  const cellSizeOf: number[] = [];

  meshes.forEach((mesh, meshIndex) => {
    if (!mesh.receives) return;
    const offset = meshOffset[meshIndex];
    const count = mesh.positions.length / 3;
    const { positions, indices } = mesh;

    // Pull every sample slightly toward its neighbours' centre. In the middle of
    // a surface that changes nothing; at an edge it moves the sample off the
    // seam, where rays would otherwise slip between two touching surfaces.
    const centre = new Float32Array(count * 3);
    const weight = new Float32Array(count);
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3;
      const b = indices[t + 1] * 3;
      const c = indices[t + 2] * 3;
      const ux = positions[b] - positions[a];
      const uy = positions[b + 1] - positions[a + 1];
      const uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a];
      const vy = positions[c + 1] - positions[a + 1];
      const vz = positions[c + 2] - positions[a + 2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const triangleArea = Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
      const w = triangleArea + 1e-12;
      const mx = (positions[a] + positions[b] + positions[c]) / 3;
      const my = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
      const mz = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
      for (const v of [indices[t], indices[t + 1], indices[t + 2]]) {
        centre[v * 3] += mx * w;
        centre[v * 3 + 1] += my * w;
        centre[v * 3 + 2] += mz * w;
        weight[v] += w;
        area[offset + v] += triangleArea / 3;
      }
    }

    const size = (mesh.cellSize ?? DEFAULT_CELL) * cellScale;
    const placeOf = new Int32Array(count);
    for (let v = 0; v < count; v += 1) {
      const s = (offset + v) * 3;
      const nx = mesh.normals[v * 3];
      const ny = mesh.normals[v * 3 + 1];
      const nz = mesh.normals[v * 3 + 2];
      normals[s] = nx;
      normals[s + 1] = ny;
      normals[s + 2] = nz;
      twoSided[offset + v] = mesh.twoSided ? 1 : 0;
      for (let axis = 0; axis < 3; axis += 1) {
        const p = positions[v * 3 + axis];
        const toward = weight[v] > 0 ? centre[v * 3 + axis] / weight[v] - p : 0;
        samples[s + axis] = p + toward * 0.2 + mesh.normals[v * 3 + axis] * SURFACE_OFFSET;
      }
      const place = places.find(
        meshIndex,
        facing(nx, ny, nz),
        Math.floor(samples[s] / size),
        Math.floor(samples[s + 1] / size),
        Math.floor(samples[s + 2] / size),
      );
      placeOf[v] = place;
      if (place === flats.length) flats.push({ normal: [nx, ny, nz], low: Infinity, high: -Infinity, bent: false });
      const flat = flats[place];
      const level = levelIn(flat, samples, s);
      flat.low = Math.min(flat.low, level);
      flat.high = Math.max(flat.high, level);
      flat.bent ||= nx * flat.normal[0] + ny * flat.normal[1] + nz * flat.normal[2] < 0.9999;
    }

    for (let v = 0; v < count; v += 1) {
      const s = (offset + v) * 3;
      const place = placeOf[v];
      const flat = flats[place];
      const step = size * DEEPER;
      const depth = flat.bent || flat.high - flat.low < step ? 0 : Math.floor((flat.high - levelIn(flat, samples, s)) / step);
      const cell = table.find(place, depth, 0, 0, 0);
      if (cell === cellMesh.length) {
        cellMesh.push(meshIndex);
        cellSizeOf.push(size);
        cellSum.push(0, 0, 0, 0, 0, 0, 0);
        if (cellMesh.length > MAX_CELLS) return;
      }
      sampleCell[offset + v] = cell;
      const w = area[offset + v] + 1e-9;
      const c = cell * 7;
      cellSum[c] += samples[s] * w;
      cellSum[c + 1] += samples[s + 1] * w;
      cellSum[c + 2] += samples[s + 2] * w;
      cellSum[c + 3] += normals[s] * w;
      cellSum[c + 4] += normals[s + 1] * w;
      cellSum[c + 5] += normals[s + 2] * w;
      cellSum[c + 6] += w;
    }
  });
  if (cellMesh.length > MAX_CELLS) return null;

  const cellCount = cellMesh.length;
  const cellPosition = new Float32Array(cellCount * 3);
  const cellNormal = new Float32Array(cellCount * 3);
  const cellReflectance = new Float32Array(cellCount * 3);
  const cellArea = new Float32Array(cellCount);
  for (let c = 0; c < cellCount; c += 1) {
    const w = cellSum[c * 7 + 6];
    cellArea[c] = w;
    const nx = cellSum[c * 7 + 3];
    const ny = cellSum[c * 7 + 4];
    const nz = cellSum[c * 7 + 5];
    const length = Math.hypot(nx, ny, nz) || 1;
    for (let axis = 0; axis < 3; axis += 1) {
      cellPosition[c * 3 + axis] = cellSum[c * 7 + axis] / w;
      cellNormal[c * 3 + axis] = [nx, ny, nz][axis] / length;
      cellReflectance[c * 3 + axis] = meshes[cellMesh[c]].reflectance[axis];
    }
  }

  // Move each cell's position onto its own closest sample: the average of a
  // curved patch lies inside the object, where every ray would be blocked.
  // Samples further in count as further away. Often other parts hide them, like
  // the panel behind slats.
  const outward = (i: number, c: number) =>
    samples[i * 3] * cellNormal[c * 3] + samples[i * 3 + 1] * cellNormal[c * 3 + 1] + samples[i * 3 + 2] * cellNormal[c * 3 + 2];
  const front = new Float32Array(cellCount).fill(-Infinity);
  for (let i = 0; i < sampleCount; i += 1) front[sampleCell[i]] = Math.max(front[sampleCell[i]], outward(i, sampleCell[i]));
  const closest = new Float32Array(cellCount).fill(Infinity);
  const anchor = new Int32Array(cellCount).fill(-1);
  for (let i = 0; i < sampleCount; i += 1) {
    const c = sampleCell[i];
    const dx = samples[i * 3] - cellPosition[c * 3];
    const dy = samples[i * 3 + 1] - cellPosition[c * 3 + 1];
    const dz = samples[i * 3 + 2] - cellPosition[c * 3 + 2];
    const behind = (front[c] - outward(i, c)) * 4;
    const d = dx * dx + dy * dy + dz * dz + behind * behind;
    if (d < closest[c]) {
      closest[c] = d;
      anchor[c] = i;
    }
  }
  for (let c = 0; c < cellCount; c += 1) {
    const i = anchor[c];
    if (i < 0) continue;
    for (let axis = 0; axis < 3; axis += 1) {
      cellPosition[c * 3 + axis] = samples[i * 3 + axis];
    }
  }

  const { blendCell, blendWeight } = buildBlend({
    sampleCount,
    samples,
    normals,
    sampleCell,
    cellCount,
    cellPosition,
    cellNormal,
    cellArea,
    cellMesh,
    cellSizeOf,
  });

  const positions = new Float32Array(triangleCount * 9);
  const indices = new Uint32Array(triangleCount * 3);
  const cornerCell = new Uint16Array(triangleCount * 3);
  let t = 0;
  meshes.forEach((mesh, meshIndex) => {
    if (!mesh.occludes) return;
    const offset = meshOffset[meshIndex];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        const v = mesh.indices[i + k] * 3;
        positions[t * 9 + k * 3] = mesh.positions[v];
        positions[t * 9 + k * 3 + 1] = mesh.positions[v + 1];
        positions[t * 9 + k * 3 + 2] = mesh.positions[v + 2];
        indices[t * 3 + k] = t * 3 + k;
        cornerCell[t * 3 + k] = offset < 0 ? NO_CELL : sampleCell[offset + mesh.indices[i + k]];
      }
      t += 1;
    }
  });

  return {
    sampleCount,
    samples,
    normals,
    twoSided,
    area,
    net: buildNet(meshes, meshOffset, area),
    meshOffset,
    cellCount,
    cellPosition,
    cellNormal,
    cellReflectance,
    cellArea,
    sampleCell,
    blendCell,
    blendWeight,
    bvh: buildBvh(positions, indices),
    cornerCell,
  };
}

/** Samples closer than this need no net: the edge of a shadow is as fine as they are. */
const FINE = 0.012;

/** Leaves and drapery are left out: in a tree every leaf has a shadow's edge on it. */
function buildNet(meshes: SolverMesh[], meshOffset: Int32Array, area: Float32Array): Net {
  const corners: number[] = [];
  meshes.forEach(({ receives, twoSided, indices }, index) => {
    if (!receives || twoSided) return;
    const offset = meshOffset[index];
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [offset + indices[t], offset + indices[t + 1], offset + indices[t + 2]];
      if (Math.max(area[a], area[b], area[c]) > FINE * FINE) corners.push(a, b, c);
    }
  });
  const runs = Math.ceil(corners.length / 3 / NET_RUN);
  const spans = new Uint32Array(runs * 2);
  for (let run = 0; run < runs; run += 1) {
    let low = Infinity;
    let high = 0;
    for (let k = run * NET_RUN * 3; k < Math.min(corners.length, (run + 1) * NET_RUN * 3); k += 1) {
      low = Math.min(low, corners[k]);
      high = Math.max(high, corners[k]);
    }
    spans[run * 2] = low;
    spans[run * 2 + 1] = high;
  }
  return { corners: Uint32Array.from(corners), spans };
}

function buildBlend(input: {
  sampleCount: number;
  samples: Float32Array;
  normals: Float32Array;
  sampleCell: Uint16Array;
  cellCount: number;
  cellPosition: Float32Array;
  cellNormal: Float32Array;
  cellArea: Float32Array;
  cellMesh: number[];
  cellSizeOf: number[];
}) {
  const { sampleCount, samples, normals, sampleCell, cellCount, cellPosition, cellNormal, cellArea, cellMesh, cellSizeOf } = input;
  const blendCell = new Uint16Array(sampleCount * 4);
  const blendWeight = new Float32Array(sampleCount * 4);

  // Cells bucketed by position: chained hash with the grid position kept for exact matches.
  const buckets = 1 << 17;
  const head = new Int32Array(buckets).fill(-1);
  const next = new Int32Array(cellCount);
  const at = new Int32Array(cellCount * 3);
  for (let c = 0; c < cellCount; c += 1) {
    const size = cellSizeOf[c] * 1.5;
    for (let axis = 0; axis < 3; axis += 1) at[c * 3 + axis] = Math.floor(cellPosition[c * 3 + axis] / size);
    const slot = hash5(cellMesh[c], 0, at[c * 3], at[c * 3 + 1], at[c * 3 + 2], buckets - 1);
    next[c] = head[slot];
    head[slot] = c;
  }

  const bestCell = [0, 0, 0, 0];
  const bestWeight = [0, 0, 0, 0];
  for (let i = 0; i < sampleCount; i += 1) {
    const own = sampleCell[i];
    const mesh = cellMesh[own];
    const size = cellSizeOf[own] * 1.5;
    const x = samples[i * 3];
    const y = samples[i * 3 + 1];
    const z = samples[i * 3 + 2];
    const gx = Math.floor(x / size);
    const gy = Math.floor(y / size);
    const gz = Math.floor(z / size);
    bestWeight[0] = bestWeight[1] = bestWeight[2] = bestWeight[3] = 0;

    for (let ix = gx - 1; ix <= gx + 1; ix += 1) {
      for (let iy = gy - 1; iy <= gy + 1; iy += 1) {
        for (let iz = gz - 1; iz <= gz + 1; iz += 1) {
          for (let c = head[hash5(mesh, 0, ix, iy, iz, buckets - 1)]; c >= 0; c = next[c]) {
            if (cellMesh[c] !== mesh || at[c * 3] !== ix || at[c * 3 + 1] !== iy || at[c * 3 + 2] !== iz) continue;
            const facingDot =
              normals[i * 3] * cellNormal[c * 3] +
              normals[i * 3 + 1] * cellNormal[c * 3 + 1] +
              normals[i * 3 + 2] * cellNormal[c * 3 + 2];
            if (facingDot < 0.35) continue;
            const dx = x - cellPosition[c * 3];
            const dy = y - cellPosition[c * 3 + 1];
            const dz = z - cellPosition[c * 3 + 2];
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / size;
            const level = Math.abs(dx * normals[i * 3] + dy * normals[i * 3 + 1] + dz * normals[i * 3 + 2]) / (size * OTHER_LEVEL);
            if (d >= 1 || level >= 1) continue;
            const falloff = (1 - d) * (1 - level);
            // The narrow rounding of an edge hardly counts for the table top beside it.
            const narrow = Math.min(1, (10 * cellArea[c]) / cellArea[own]);
            const w = falloff * falloff * facingDot * narrow;
            let slot = -1;
            let lowest = w;
            for (let k = 0; k < 4; k += 1) {
              if (bestWeight[k] < lowest) {
                lowest = bestWeight[k];
                slot = k;
              }
            }
            if (slot >= 0) {
              bestWeight[slot] = w;
              bestCell[slot] = c;
            }
          }
        }
      }
    }

    const total = bestWeight[0] + bestWeight[1] + bestWeight[2] + bestWeight[3];
    for (let k = 0; k < 4; k += 1) {
      if (total > 0) {
        blendCell[i * 4 + k] = bestCell[k];
        blendWeight[i * 4 + k] = bestWeight[k] / total;
      } else {
        blendCell[i * 4 + k] = own;
        blendWeight[i * 4 + k] = k === 0 ? 1 : 0;
      }
    }
  }
  return { blendCell, blendWeight };
}
