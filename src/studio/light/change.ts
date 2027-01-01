/**
 * What a change of the room leaves as it was. A stool that moves only changes what the lamps do that shine past it,
 * and until that is calculated again, the light that was there before is a good guess.
 */
import { closest } from "./grid";
import type { Light, Vec3 } from "./lights";
import type { LightField } from "./solver";
import type { SolverMesh, Surfaces } from "./surfaces";

type Box = { low: Vec3; high: Vec3 };

export type Change = {
  /** For each mesh there is now, the one with the same shape and place before; -1 where there was none. */
  same: Int32Array;
  /** Around all that went, and around all that came. */
  boxes: Box[];
};

/** For each mesh the one of the same name before, or -1. */
function known(before: SolverMesh[], after: SolverMesh[]) {
  const keyOf = (mesh: SolverMesh) => mesh.name ?? mesh;
  const places = new Map(before.map((mesh, i) => [keyOf(mesh), i]));
  return Int32Array.from(after, (mesh) => places.get(keyOf(mesh)) ?? -1);
}

const equal = (a: Float32Array | Uint32Array, b: Float32Array | Uint32Array) => a === b || (a.length === b.length && a.every((value, i) => value === b[i]));

const sameShape = (a: SolverMesh, b: SolverMesh) =>
  a === b ||
  (a.occludes === b.occludes &&
    a.receives === b.receives &&
    a.twoSided === b.twoSided &&
    a.cellSize === b.cellSize &&
    equal(a.positions, b.positions) &&
    equal(a.normals, b.normals) &&
    equal(a.indices, b.indices));

function around(meshes: SolverMesh[]): Box[] {
  const box: Box = { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] };
  for (const { positions, occludes, receives } of meshes) {
    if (!occludes && !receives) continue;
    positions.forEach((value, i) => {
      box.low[i % 3] = Math.min(box.low[i % 3], value);
      box.high[i % 3] = Math.max(box.high[i % 3], value);
    });
  }
  return box.low[0] <= box.high[0] ? [box] : [];
}

export function changeOf(before: SolverMesh[], after: SolverMesh[]): Change {
  const same = known(before, after).map((place, i) => (place >= 0 && sameShape(before[place], after[i]) ? place : -1));
  const stays = new Set(same);
  return { same, boxes: [...around(before.filter((_, i) => !stays.has(i))), ...around(after.filter((_, i) => same[i] < 0))] };
}

/** First sample of each mesh and the one after its last; none for meshes that aren't lit. */
function spansOf({ meshOffset, sampleCount }: Surfaces) {
  const spans = Array.from(meshOffset, () => [0, 0]);
  let end = sampleCount;
  for (let mesh = meshOffset.length - 1; mesh >= 0; mesh -= 1) {
    if (meshOffset[mesh] < 0) continue;
    spans[mesh] = [meshOffset[mesh], end];
    end = meshOffset[mesh];
  }
  return spans;
}

/** Where each sample of the old room is in the new one, or -1. `before` has the old mesh for each new one, or -1. */
export function samplesNow(from: Surfaces, to: Surfaces, before: Int32Array): Int32Array {
  const now = new Int32Array(from.sampleCount).fill(-1);
  const [old, young] = [spansOf(from), spansOf(to)];
  before.forEach((place, mesh) => {
    if (place < 0) return;
    const [[first, last], [start, end]] = [old[place], young[mesh]];
    if (last - first !== end - start) return;
    for (let i = first; i < last; i += 1) now[i] = start + i - first;
  });
  return now;
}

/** Light that passes this close to a box may touch what is in it, in meters. More than samples are apart. */
const BESIDE = 0.3;

/** Points with all of a light between them. Null for the sun, which comes from far outside. */
function endsOf(light: Light): number[][] | null {
  switch (light.kind) {
    case "point":
      return [light.position];
    case "line":
      return [light.start, light.end];
    case "ring":
    case "area":
      return [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([u, v]) => light.center.map((value, k) => value + light.halfU[k] * u + light.halfV[k] * v));
    case "sun":
      return null;
  }
}

/** Whether a change in one of these boxes can change what a light does: it is in there, or shines past there at the samples it reaches. */
export function isTouched(light: Light, samples: Float32Array, index: Uint32Array, boxes: Box[]): boolean {
  const ends = endsOf(light);
  if (!ends) return boxes.length > 0;
  const [low, high] = [Math.min, Math.max].map((extreme) => [0, 1, 2].map((axis) => extreme(...ends.map((end) => end[axis]))));
  return boxes.some((box) => {
    const [from, to] = [box.low.map((value) => value - BESIDE), box.high.map((value) => value + BESIDE)];
    /** The way from the light to a place lies between these coordinates. */
    const meets = (axis: number, value: number) => Math.min(low[axis], value) <= to[axis] && Math.max(high[axis], value) >= from[axis];
    if (low.every((value, axis) => meets(axis, value))) return true;
    for (let k = 0; k < index.length; k += 1) {
      const o = index[k] * 3;
      if (meets(0, samples[o]) && meets(1, samples[o + 1]) && meets(2, samples[o + 2])) return true;
    }
    return false;
  });
}

type Lit = { meshes: SolverMesh[]; surfaces: Surfaces; field: LightField };

/** Share of the light that falls straight on its surroundings that something new is given on all sides. */
const LENT = 0.5;

/** Gives a field these layers of the room as it was. Pieces that moved bring their light along, and new ones get some from what is next to them. */
export function carryLight(from: Lit, to: Lit, layers: ReadonlySet<number>) {
  const old = from.surfaces;
  if (old.sampleCount === 0) return;
  const now = samplesNow(old, to.surfaces, known(from.meshes, to.meshes));
  const { cellCount, cellPosition, sampleCell } = to.surfaces;
  /** The old cell that each one gets its light from. */
  const source = new Int32Array(cellCount).fill(-1);
  now.forEach((sample, i) => {
    if (sample >= 0) source[sampleCell[sample]] = old.sampleCell[i];
  });
  const isNew = source.map((cell) => Number(cell < 0));
  source.forEach((cell, c) => {
    if (cell < 0) source[c] = old.sampleCell[closest(old.samples, cellPosition.subarray(c * 3, c * 3 + 3), 1)[0]];
  });
  for (const id of layers) {
    const last = from.field.layer(id);
    if (!last) continue;
    const index = new Uint32Array(last.index.length);
    const direct = new Float32Array(last.index.length);
    const toward = new Float32Array(last.index.length * 3);
    const straight = new Float32Array(old.cellCount);
    let used = 0;
    for (let k = 0; k < last.index.length; k += 1) {
      const i = last.index[k];
      const cell = old.sampleCell[i];
      straight[cell] += (last.direct[k] * old.area[i]) / old.cellArea[cell];
      if (now[i] < 0) continue;
      index[used] = now[i];
      direct[used] = last.direct[k];
      for (let axis = 0; axis < 3; axis += 1) toward[used * 3 + axis] = last.toward[k * 3 + axis];
      used += 1;
    }
    const bounced = new Float32Array(cellCount * 3);
    for (let c = 0; c < cellCount; c += 1) {
      const more = isNew[c] * LENT * straight[source[c]];
      for (let k = 0; k < 3; k += 1) bounced[c * 3 + k] = last.bounced[source[c] * 3 + k] + more;
    }
    to.field.setLayer(id, { index: index.slice(0, used), direct: direct.slice(0, used), toward: toward.slice(0, used * 3), bounced });
  }
}
