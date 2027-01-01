import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { autoLight } from "../layout/autoLight";
import { furnish } from "../layout/furnish";
import { assembleLights, LayerTable } from "../light/assemble";
import { startFromPlan } from "../model/fromPlan";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { roomsOfParts } from "../scene/roomOf";
import { shellOf } from "../scene/shell";
import { urgencyOf } from "./urgency";

describe("which light of a home is calculated first", () => {
  const catalog = studioCatalog();
  const furnished = furnish(startFromPlan(HOUSES.flat, { name: "Flat", height: 2.7 })).document;
  const { document } = autoLight(furnished, buildScene(furnished), catalog, {});
  const { room } = document;
  const scene = buildScene(document);
  const { lights } = assembleLights(document, scene, catalog, new LayerTable());
  const { spaces } = shellOf(room);

  it("is that of the room with the camera: its lamps, its windows and the sun", () => {
    for (const space of spaces) {
      const at = [space.middle[0], 1.5, space.middle[1]];
      const first = lights.filter((light) => urgencyOf(room, light, true, new Set([space.id]), at) < 1);
      const windows = document.elements.filter(({ kind, wall }) => kind === "window" && wall?.startsWith(`${space.id}/`));
      // Three bands of sky for each.
      expect(first.filter(({ kind }) => kind === "area").length).toBe(windows.length * 3);
      expect(first.filter(({ kind }) => kind !== "area" && kind !== "sun").length).toBeGreaterThan(0);
      expect(first.length).toBeLessThan(lights.length * 0.75);
    }
    for (const light of lights) if (light.kind === "sun") expect(urgencyOf(room, light, true, new Set(["any"]), [0, 0, 0])).toBe(0);
  });

  it("is never that of a zone that is off", () => {
    const [space] = spaces;
    const at = [space.middle[0], 1.5, space.middle[1]];
    const last = Math.max(...lights.map((light) => urgencyOf(room, light, true, new Set([space.id]), at)));
    for (const light of lights) expect(urgencyOf(room, light, false, new Set([space.id]), at)).toBeGreaterThan(last);
  });

  it("is what the camera looks at from outside, and nothing has to wait for the rest", () => {
    const at = [spaces[0].middle[0], 0, spaces[0].middle[1]];
    const lamps = lights.filter(({ kind }) => kind !== "sun");
    expect(Math.min(...lamps.map((light) => urgencyOf(room, light, true, null, at)))).toBeGreaterThanOrEqual(1);
  });

  it("knows the room of everything that is lit", () => {
    const roomOf = roomsOfParts(room, document.elements);
    const ids = spaces.map(({ id }) => id);
    for (const mesh of scene.meshes) if (mesh.receives) expect(ids, mesh.id).toContain(roomOf(mesh.owner));
    expect(new Set(scene.meshes.map(({ owner }) => roomOf(owner))).size).toBe(spaces.length);
  });
});
