import { describe, expect, it } from "vitest";
import { studioCatalog } from "../../catalog";
import { buildBvh, closestHit } from "../../light/bvh";
import { TEMPLATES } from "../../model/templates";
import type { SceneMesh } from "../types";
import { build, corners, outside, sound } from "./clothTest";

const named = (meshes: SceneMesh[], name: string) => meshes.find(({ id }) => id === `e1/${name}`)!;

describe("bed", () => {
  const cases = [0.97, 1.52, 1.93].flatMap((size) => [0, 1].map((blanket) => ({ size, throw: blanket })));

  it.each(cases)("is sound and inside its size: %o", (params) => {
    const { meshes, size } = build("bed", params);
    sound(meshes);
    expect(outside(meshes, size)).toBeLessThan(1e-6);
    expect(meshes.some(({ id }) => id === "e1/throw")).toBe(params.throw === 1);
  });

  it("spends no more corners than it may", () => {
    expect(corners(build("bed", {}).meshes)).toBeLessThan(22000);
  });

  it("stays inside its size, however its folds happen to fall", () => {
    for (const id of ["a", "bed-2", "guest", "k7f", "master", "x"]) {
      const { meshes, size } = build("bed", {}, { id });
      expect(outside(meshes, size), id).toBeLessThan(1e-6);
    }
  });

  it("lays the blanket on the duvet, never through it", () => {
    for (const { size } of cases) {
      const { meshes } = build("bed", { size });
      const [duvet, blanket] = [named(meshes, "bedding"), named(meshes, "throw")];
      const [under, over] = [duvet, blanket].map((mesh) => buildBvh(mesh.positions, mesh.indices));
      const hits = (bvh: typeof under, { positions, normals }: SceneMesh, i: number, sign: number, far: number) =>
        closestHit(bvh, positions[i], positions[i + 1], positions[i + 2], normals[i] * sign, normals[i + 1] * sign, normals[i + 2] * sign, far);
      let through = 0;
      let lying = 0;
      for (let i = 0; i < blanket.positions.length; i += 3) {
        // From its upper side: the duvet is below and never above.
        if (!hits(under, blanket, i, -1, 0.05)) continue;
        lying += 1;
        if (hits(under, blanket, i, 1, 0.04)) through += 1;
      }
      for (let i = 0; i < duvet.positions.length; i += 3) if (hits(over, duvet, i, -1, 0.015)) through += 1;
      expect(through).toBe(0);
      expect(lying).toBeGreaterThan(500);
    }
  });

  it("is made the same every time, and differently for another bed", () => {
    const [a, b, c] = ["e1", "e1", "e2"].map((id) => build("bed", {}, { id }).meshes.find((mesh) => mesh.id === `${id}/bedding`)!.positions);
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it("stays when a view from above leaves out the wall it is at", () => {
    expect(build("bed", {}).meshes.every(({ hideBehind }) => hideBehind === undefined)).toBe(true);
    expect(build("headboard", {}).meshes.every(({ hideBehind }) => hideBehind !== undefined)).toBe(true);
  });
});

describe("headboard", () => {
  it.each<Record<string, number>>([{}, { nightstands: 0 }, { styled: 0 }, { width: 1.2, height: 0.8 }, { width: 7, height: 2.6, channel: 0.08 }, { width: 2.4, bed: 1.4 }])("is sound and inside its size: %o", (params) => {
    const { meshes, size } = build("headboard", params);
    sound(meshes);
    expect(outside(meshes, size)).toBeLessThan(1e-6);
  });

  it("keeps the names of its lights", () => {
    const keys = (params: Record<string, number>) => build("headboard", params).slots.map(({ id }) => id.replace("e1/", ""));
    expect(keys({})).toEqual(["top", "left", "right", "nightstand-right", "nightstand-left"]);
    expect(keys({ nightstands: 0 })).toEqual(["top", "left", "right"]);
  });

  it("leaves the lights around it free", () => {
    const { meshes, slots } = build("headboard", {});
    const bvhs = meshes.map((mesh) => buildBvh(mesh.positions, mesh.indices));
    for (const { start, end, normal } of slots) {
      for (const share of [0.1, 0.35, 0.5, 0.8]) {
        const [x, y, z] = start.map((value, k) => value + (end[k] - value) * share);
        for (const bvh of bvhs) expect(closestHit(bvh, x, y, z, normal[0], normal[1], normal[2], 0.3)).toBe(false);
      }
    }
  });

  it("keeps books and dishes away from the lamps in the starter bedroom", () => {
    const bedroom = TEMPLATES.find(({ id }) => id === "bedroom")!.build(studioCatalog());
    const headboard = bedroom.elements.find(({ kind }) => kind === "headboard")!;
    const { meshes } = build("headboard", headboard.params, { ...headboard, id: "e1" }, bedroom.room);
    const lamps = bedroom.fixtures.filter(({ mount }) => mount === "floor");
    expect(lamps).toHaveLength(2);
    const things = meshes.filter(({ id }) => !["e1/upholstery", "e1/nightstands"].includes(id));
    expect(things.length).toBeGreaterThan(2);
    for (const { positions } of things) {
      for (let i = 0; i < positions.length; i += 3) {
        for (const { position } of lamps) {
          expect(Math.hypot(positions[i] - position[0], positions[i + 2] - position[2])).toBeGreaterThan(0.1);
          expect(positions[i + 1] - position[1]).toBeLessThan(0.22);
        }
      }
    }
  });
});
