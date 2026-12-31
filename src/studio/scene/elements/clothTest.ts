/** What the tests of beds, headboards, drapery and rugs have in common. */
import { BufferAttribute, BufferGeometry, Mesh } from "three";
import { expect } from "vitest";
import { sharedFaces } from "../../export/overlaps";
import type { Element, Room } from "../../model/types";
import { elementFrame } from "../frames";
import { getFinish } from "../finishes";
import type { SceneMesh } from "../types";
import { ElementBuilder, paramValue, type ElementSize } from "./builder";
import { getElementDefinition } from "./index";

const ROOM: Room = {
  width: 9.6,
  depth: 9.6,
  height: 2.75,
  ceiling: { type: "flat" },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
};

/** One element by itself, against the north wall or in the middle of the floor. */
export function build(kind: string, params: Record<string, number>, extra: Partial<Element> = {}, room = ROOM) {
  const definition = getElementDefinition(kind)!;
  const element: Element = { id: "e1", kind, name: kind, wall: definition.mount === "wall" ? "north" : null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params, finishes: {}, ...extra };
  const builder = new ElementBuilder(room, element, definition);
  definition.build(builder);
  const held = Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)]));
  return { meshes: builder.build(), slots: builder.slots, size: definition.size(held, room), frame: elementFrame(room, element) };
}

export const corners = (meshes: SceneMesh[]) => meshes.reduce((sum, { positions }) => sum + positions.length / 3, 0);

/** How far the element reaches out of its size, metres. For one against the north wall or in the middle of the floor. */
export function outside(meshes: SceneMesh[], { width, height, depth }: ElementSize, wall = true, room = ROOM) {
  let most = 0;
  for (const { positions } of meshes) {
    for (let i = 0; i < positions.length; i += 3) {
      const z = wall ? positions[i + 2] + room.depth / 2 : positions[i + 2];
      most = Math.max(most, Math.abs(positions[i]) - width / 2, positions[i + 1] - height, -positions[i + 1], wall ? -z : -z - depth / 2, wall ? z - depth : z - depth / 2);
    }
  }
  return most;
}

/** Real numbers, known finishes, triangles that have a size and face the way they are shaded, and no two in one place. */
export function sound(meshes: SceneMesh[]) {
  expect(sharedFaces(meshes.map(asMesh))).toEqual([]);
  for (const { id, finish, positions, normals, uvs, indices } of meshes) {
    expect(getFinish(finish).id, id).toBe(finish);
    expect([positions, normals, uvs].every((list) => list.every(Number.isFinite)), id).toBe(true);
    let [flipped, empty] = [0, 0];
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const [u, v] = [b, c].map((k) => [0, 1, 2].map((axis) => positions[k + axis] - positions[a + axis]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (Math.hypot(...n) < 1e-10) empty += 1;
      else if (n.reduce((sum, value, axis) => sum + value * (normals[a + axis] + normals[b + axis] + normals[c + axis]), 0) < 0) flipped += 1;
    }
    expect({ flipped, empty }, id).toEqual({ flipped: 0, empty: 0 });
  }
}

function asMesh({ id, positions, indices }: SceneMesh) {
  const mesh = new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(indices, 1)));
  mesh.name = id;
  return mesh;
}
