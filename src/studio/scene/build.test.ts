import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { startFromPlan } from "../model/fromPlan";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene, SceneBuilder } from "./build";
import { beyond } from "./shell";
import { faceOf } from "./frames";

const flat = startFromPlan(HOUSES.flat, { name: "Flat", height: 2.7 });
const bedroom = TEMPLATES.find(({ id }) => id === "bedroom")!.build(studioCatalog());

/** Names of the meshes that are made again when something moves, in order. */
function madeAgain(document: StudioDocument, id: string, move: Partial<Element>) {
  const builder = new SceneBuilder();
  const before = new Set(builder.build(document).meshes);
  const moved = { ...document, elements: document.elements.map((element) => (element.id === id ? { ...element, ...move } : element)) };
  const { meshes, slots } = builder.build(moved);
  const fresh = buildScene(moved);
  expect(meshes.map((mesh) => mesh.id)).toEqual(fresh.meshes.map((mesh) => mesh.id));
  expect(slots).toEqual(fresh.slots);
  const made = meshes.filter((mesh) => !before.has(mesh));
  // Kept or new, they are what a first build would give.
  for (const mesh of meshes) expect(mesh.positions, mesh.id).toEqual(fresh.meshes.find((other) => other.id === mesh.id)!.positions);
  return made.map((mesh) => mesh.id).filter((name) => name.startsWith("room/"));
}

describe("building a scene again", () => {
  it.each([["flat", flat], ["bedroom", bedroom]])("makes only the wall again that a window of the %s moves along", (_, document) => {
    const window = document.elements.find(({ kind, elevation }) => kind === "window" && elevation > 0.2)!;
    expect(madeAgain(document, window.id, { along: window.along + 0.03 })).toEqual([`room/${window.wall}`]);
  });

  it("makes the walls, baseboards and floors on both sides of a door again", () => {
    const door = flat.elements.find(({ kind, wall, along }) => kind === "door" && beyond(flat.room, faceOf(flat.room, wall!), along - 0.3, along + 0.3))!;
    const face = faceOf(flat.room, door.wall!);
    const other = beyond(flat.room, face, door.along - 0.3, door.along + 0.3)!.walls[0].face;
    const floors = [face, other].map(({ spaceId }) => `room/floor/${spaceId}`);
    const walls = [face, other].flatMap(({ id }) => [`room/${id}`, `room/${id}-baseboard`]);
    expect(madeAgain(flat, door.id, { along: door.along + 0.03 }).sort()).toEqual([...floors, ...walls].sort());
  });

  it("makes everything again for another ceiling height or finish", () => {
    const builder = new SceneBuilder();
    const before = builder.build(flat).meshes;
    const higher = builder.build({ ...flat, room: { ...flat.room, height: 3.1 } }).meshes;
    expect(higher.some((mesh) => before.includes(mesh))).toBe(false);
  });
});
