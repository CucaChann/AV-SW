/** Everything in a document as closed shapes, models from their files included. For tests. */
import { readFileSync } from "node:fs";
import type { StudioDocument } from "../../../model/types";
import { buildScene } from "../../../scene/build";
import type { Solid } from "../../../scene/clipping";

type Shape = Pick<Solid, "positions" | "indices">;
type Reader = "getInt8" | "getUint8" | "getInt16" | "getUint16" | "getUint32" | "getFloat32";

const NUMBERS: Record<number, [size: number, read: Reader]> = { 5120: [1, "getInt8"], 5121: [1, "getUint8"], 5122: [2, "getInt16"], 5123: [2, "getUint16"], 5125: [4, "getUint32"], 5126: [4, "getFloat32"] };
const PER_ITEM: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

type Accessor = { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string };
type Gltf = { accessors: Accessor[]; bufferViews: Array<{ byteOffset?: number; byteStride?: number }>; meshes: Array<{ primitives: Array<{ attributes: { POSITION: number }; indices: number }> }> };

const models = new Map<string, Shape>();

/** Corners and triangles of a furniture model, from its file. */
function modelShape(id: string): Shape {
  const known = models.get(id);
  if (known) return known;
  const file = readFileSync(`${__dirname}/../../../../../public/studio/models/${id}.glb`);
  const length = file.readUInt32LE(12);
  const { accessors, bufferViews, meshes } = JSON.parse(file.toString("utf8", 20, 20 + length)) as Gltf;
  const data = new DataView(file.buffer, file.byteOffset + 20 + length + 8);
  const read = (index: number) => {
    const { bufferView, byteOffset = 0, componentType, count, type } = accessors[index];
    const [size, reader] = NUMBERS[componentType];
    const each = PER_ITEM[type];
    const { byteStride = size * each, byteOffset: start = 0 } = bufferViews[bufferView];
    return Array.from({ length: count * each }, (_, i) => data[reader](start + byteOffset + Math.floor(i / each) * byteStride + (i % each) * size, true));
  };
  const positions: number[] = [];
  const indices: number[] = [];
  for (const { attributes, indices: order } of meshes.flatMap(({ primitives }) => primitives)) {
    const base = positions.length / 3;
    for (const value of read(attributes.POSITION)) positions.push(value);
    for (const value of read(order)) indices.push(value + base);
  }
  const made = { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
  models.set(id, made);
  return made;
}

/** One solid for each element, by its id, and one for each part of the rooms, whose ids start with "room/". */
export function solidsOf(document: StudioDocument): Solid[] {
  const scene = buildScene(document);
  const groups = new Map<string, { positions: number[]; indices: number[] }>();
  for (const { id, owner, positions, indices } of scene.meshes) {
    const key = owner.kind === "element" ? owner.id : id;
    const group = groups.get(key) ?? { positions: [], indices: [] };
    groups.set(key, group);
    const base = group.positions.length / 3;
    for (const value of positions) group.positions.push(value);
    for (const value of indices) group.indices.push(value + base);
  }
  const solids = [...groups].map(([id, { positions, indices }]): Solid => ({ id, positions: new Float32Array(positions), indices: new Uint32Array(indices) }));
  for (const { modelId, elementId, position, rotation, scale } of scene.models) {
    const { positions, indices } = modelShape(modelId);
    const angle = (rotation * Math.PI) / 180;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const placed = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i] * scale, positions[i + 1] * scale, positions[i + 2] * scale];
      placed[i] = position[0] + x * c + z * s;
      placed[i + 1] = position[1] + y;
      placed[i + 2] = position[2] - x * s + z * c;
    }
    solids.push({ id: elementId, positions: placed, indices });
  }
  return solids;
}
