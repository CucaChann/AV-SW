import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { startFromPlan } from "../model/fromPlan";
import { HOUSES } from "../plan/testing/houses";
import { lensFor, lookInto, lookOver } from "./roomView";
import { isIn, shellOf } from "./shell";

describe.each(Object.keys(HOUSES) as Array<keyof typeof HOUSES>)("views of the %s", (id) => {
  const { room } = startFromPlan(HOUSES[id], { name: id, height: 2.8 });

  it("stand inside the room they look into, at eye level", () => {
    for (const space of shellOf(room).spaces) {
      const { position, target } = lookInto(space);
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
