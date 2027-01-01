import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { furnish } from "../layout/furnish";
import { madeUpHome } from "../layout/furnish/testing/homes";
import { startFromPlan } from "../model/fromPlan";
import type { StudioDocument } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "./build";
import { lensFor, lookInto, lookOver, type LookAt } from "./roomView";
import { isIn, shellOf } from "./shell";

describe.each(Object.keys(HOUSES) as Array<keyof typeof HOUSES>)("views of the %s", (id) => {
  const home = startFromPlan(HOUSES[id], { name: id, height: 2.8 });
  const { room } = home;

  it("stand inside the room they look into, at eye level", () => {
    for (const space of shellOf(room).spaces) {
      const { position, target } = lookInto(home, space);
      expect(isIn(space, [position[0], position[2]]), `${space.name} from ${position}`).toBe(true);
      expect(position[1]).toBeGreaterThan(1.2);
      expect(position[1]).toBeLessThan(1.8);
      expect(Math.hypot(target[0] - position[0], target[2] - position[2])).toBeGreaterThan(0.4);
    }
  });

  it("look down on the whole floor", () => {
    const { position, target } = lookOver(room);
    expect(position[1]).toBeGreaterThan(room.height * 2);
    const { left, right, top, bottom } = shellOf(room).bounds;
    expect(target[0]).toBeCloseTo((left + right) / 2, 6);
    expect(target[2]).toBeCloseTo((top + bottom) / 2, 6);
    expect(position[2]).toBeGreaterThan(target[2]);
    // On a wide screen, next to an open panel and on a phone all of it is in the picture, and not lost in it.
    for (const aspect of [2.1, 1.2, 0.5]) {
      const { position, target, fov } = lookOver(room, aspect);
      const camera = new PerspectiveCamera(lensFor(fov, aspect), aspect, 0.1, 1000);
      camera.position.set(...position);
      camera.lookAt(...target);
      camera.updateMatrixWorld();
      const seen = [left, right].flatMap((x) => [top, bottom].flatMap((z) => [0, room.height].map((y) => new Vector3(x, y, z).project(camera))));
      const most = Math.max(...seen.map(({ x, y }) => Math.max(Math.abs(x), Math.abs(y))));
      expect(most).toBeLessThan(0.95);
      expect(Math.max(...seen.map(({ x }) => Math.abs(x))) > 0.9 || Math.max(...seen.map(({ y }) => Math.abs(y))) > 0.8).toBe(true);
    }
  });
});

/** Tells how much of a picture shows something less than 45 cm away. */
function blocked(document: StudioDocument) {
  const meshes = buildScene(document).meshes.filter(({ finish }) => !finish.includes("glass")).map(({ positions, indices }) => {
    const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(Float32Array.from(positions), 3)).setIndex(Array.from(indices));
    shape.computeBoundingBox();
    return new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide }));
  });
  return ({ position, target, fov }: LookAt) => {
    const camera = new PerspectiveCamera(fov, 1.6, 0.01, 100);
    camera.position.set(...position);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
    const near = meshes.filter(({ geometry }) => geometry.boundingBox!.distanceToPoint(camera.position) < 0.45);
    const caster = new Raycaster(undefined, undefined, 0.02, 0.45);
    const spots = [-0.9, -0.7, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, 0.7, 0.9].flatMap((x) => [-0.8, -0.4, 0, 0.4, 0.8].map((y) => new Vector2(x, y)));
    return spots.filter((spot) => {
      caster.setFromCamera(spot, camera);
      return caster.intersectObjects(near, false).length > 0;
    }).length / spots.length;
  };
}

describe("the first view into a furnished room", () => {
  // Doors stand open there right where one would look from, and closets leave no place to stand.
  it.each([["made-up home 18", madeUpHome(18)], ["made-up home 22", madeUpHome(22)], ["manor", startFromPlan(HOUSES.manor, { name: "manor", height: 2.8 })]])("is no door and no closet right before the eyes: %s", (_, empty) => {
    const { document } = furnish(empty);
    const share = blocked(document);
    for (const space of shellOf(document.room).spaces) expect(share(lookInto(document, space)), space.name).toBeLessThan(0.25);
  }, 60_000);
});
