import { Box3, Mesh, Object3D, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { Element } from "../model/types";
import { DEVICES } from "../scene/elements/devices";
import { ceilingHeightAt } from "../scene/frames";
import { buildExportScene } from "./exportScene";
import { sharedFaces } from "./overlaps";
import { kitInput, template } from "./testRoom";

const meshesOf = (root: Object3D) => {
  const meshes: Mesh[] = [];
  root.traverse((object) => object instanceof Mesh && meshes.push(object));
  return meshes;
};

/** One of each in the great room, which has a tray ceiling, with every type and shape they come in. */
const room = template("great-room");
const elements = DEVICES.flatMap((definition, row): Element[] => {
  const [first] = definition.params;
  const types = first?.options?.map(({ value }) => ({ [first.key]: value })) ?? [{}];
  return types.map((params, i): Element => ({
    id: `${definition.kind}-${i}`,
    kind: definition.kind,
    name: `${definition.label} ${"abc"[i]}`,
    ...(definition.mount === "ceiling" ? { wall: null, ceiling: true } : { wall: "south" as const }),
    along: -3.6 + row * 0.55 + i * 0.35,
    x: -3.2 + (row % 6) * 1.25 + i * 0.5,
    z: definition.kind === "smoke-detector" ? 3 : 0.4 * (row % 3),
    rotation: definition.mount === "ceiling" ? 25 : 0,
    elevation: definition.mount === "ceiling" ? 0 : 0.4 + i * 0.75,
    params,
    finishes: i === 1 ? { plate: "metal-bronze" } : {},
  }));
});
const document = { ...room, elements, fixtures: [], runs: [] };

describe("devices in other programs", () => {
  it("are part of the room and hang where the ceiling is", async () => {
    const { scene } = await buildExportScene(kitInput(document));
    scene.updateMatrixWorld(true);
    const folder = scene.getObjectByName("Room") as Object3D;
    for (const element of elements.filter(({ ceiling }) => ceiling)) {
      const piece = folder.getObjectByName(element.name) as Object3D;
      const height = ceilingHeightAt(document.room, element.x, element.z);
      expect(piece.getWorldPosition(new Vector3()).toArray().map((value) => Math.round(value * 1e4)), element.name).toEqual([element.x, height, element.z].map((value) => Math.round(value * 1e4)));
      expect(new Box3().setFromObject(piece, true).max.y, element.name).toBeLessThanOrEqual(height + 1e-5);
      // Hidden together with the ceiling when somebody looks in from above.
      expect(new Set(meshesOf(piece).map(({ userData }) => userData.studio_hide)), element.name).toEqual(new Set(["ceiling"]));
    }
    expect(new Set(elements.filter(({ ceiling }) => ceiling).map(({ x, z }) => ceilingHeightAt(document.room, x, z))).size).toBe(2);
  });

  it("have no two faces in one place", async () => {
    const { scene } = await buildExportScene(kitInput(document));
    scene.updateMatrixWorld(true);
    const folder = scene.getObjectByName("Room") as Object3D;
    expect(sharedFaces(elements.flatMap(({ name }) => meshesOf(folder.getObjectByName(name) as Object3D)))).toEqual([]);
  });
});
