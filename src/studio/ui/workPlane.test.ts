import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import type { StudioEngine } from "../engine/studioEngine";
import { buildBvh, closestHit } from "../light/bvh";
import type { PointLight } from "../light/lights";
import { LightSolver } from "../light/solver";
import { buildSurfaces } from "../light/surfaces";
import { startFromPlan } from "../model/fromPlan";
import { addElement } from "../model/operations";
import { elementSize } from "../model/placement";
import { TEMPLATES } from "../model/templates";
import { omniTable } from "../photometry/distribution";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { isIn, shellOf } from "../scene/shell";
import { planePoints, readPlane, summarize } from "./workPlane";

describe("light at table height", () => {
  it("covers the room evenly, half a step in from the walls", () => {
    const room = TEMPLATES.find((template) => template.id === "empty")!.build(studioCatalog());
    const points = planePoints(room);
    const xs = [...new Set(Array.from(points).filter((_, i) => i % 3 === 0))].sort((a, b) => a - b);
    const gap = xs[1] - xs[0];
    expect(gap).toBeLessThanOrEqual(0.5);
    expect(xs[0] + room.room.width / 2).toBeCloseTo(gap / 2, 4);
    expect(xs[xs.length - 1]).toBeCloseTo(-xs[0], 4);
    expect(points[1]).toBeCloseTo(room.view.workPlane, 5);
  });

  it("covers one room of a home, whatever its shape", () => {
    const home = startFromPlan(HOUSES.bay, { name: "Bay", height: 2.7 });
    for (const space of shellOf(home.room).spaces) {
      const points = planePoints(home, space);
      expect(points.length).toBeGreaterThan(9);
      for (let i = 0; i < points.length; i += 3) expect(isIn(space, [points[i], points[i + 2]])).toBe(true);
      // About one per quarter of a square metre.
      expect(space.size / (points.length / 3)).toBeLessThan(0.3);
    }
  });

  it("leaves out points inside furniture", () => {
    expect(summarize([0, 100, 0, 300, 200])).toEqual({ average: 200, low: 100, high: 300 });
    expect(summarize([0, 0])).toBeNull();
  });

  it("reads the open room, not the inside of its cabinets", async () => {
    let room = TEMPLATES.find((template) => template.id === "empty")!.build(studioCatalog());
    const place = { along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {} };
    room = addElement(room, { ...place, kind: "island", name: "Island", wall: null, params: { overhang: 0 } }).document;
    room = addElement(room, { ...place, kind: "vanity", name: "Vanity", wall: "north" }).document;
    room = addElement(room, { ...place, kind: "plinth", name: "Plinth", wall: null, x: 2.34, z: 1.2 }).document;
    const solver = new LightSolver(buildSurfaces(buildScene(room).meshes.map((mesh) => ({ ...mesh, reflectance: [0.5, 0.5, 0.5] as [number, number, number] }))));
    solver.traceBatch();
    const lamp: PointLight = { id: "a", layer: 0, kind: "point", position: [1.2, 2.3, 0.4], axis: [0, -1, 0], front: [1, 0, 0], table: omniTable(), output: 3000 };
    solver.solveLight(lamp);
    solver.solveLayer(0);

    let green: number[] = [];
    const measure = async (points: Float32Array, normals: Float32Array) => {
      green = Array.from(solver.probe(points, normals, [lamp]).get(0)!).filter((_, i) => i % 3 === 1);
      return Float32Array.from(green);
    };
    const reading = await readPlane({ measure, pickables: [] } as unknown as StudioEngine, room);
    const points = planePoints(room);
    const boxes = room.elements.map((element) => {
      const { width, depth } = elementSize(element, room.room);
      return element.wall ? { x: 0, z: (depth - room.room.depth) / 2, width, depth } : { x: element.x, z: element.z, width, depth };
    });
    const inside = green.map((_, i) => boxes.some(({ x, z, width, depth }) => Math.abs(points[i * 3] - x) < width / 2 - 0.05 && Math.abs(points[i * 3 + 2] - z) < depth / 2 - 0.05));
    expect(inside.filter(Boolean).length).toBeGreaterThan(8);
    green.forEach((lux, i) => (inside[i] ? expect(lux).toBe(0) : expect(lux).toBeGreaterThan(5)));
    expect(reading!.low).toBeCloseTo(Math.min(...green.filter((_, i) => !inside[i])), 3);
  });

  it("leaves out points on a shelf or right under a stair's light, also when they are hidden from view", async () => {
    const stair = TEMPLATES.find((template) => template.id === "stair")!.build(studioCatalog());
    const { meshes } = buildScene(stair);
    const points = planePoints(stair);
    // The light strips under the treads, 4 cm from some points, against an even light in the room.
    const strips = meshes.filter((mesh) => mesh.id === "stair/treads").map((mesh) => buildBvh(mesh.positions, mesh.indices));
    const under = Array.from({ length: points.length / 3 }, (_, i) => strips.some((bvh) => closestHit(bvh, points[i * 3], points[i * 3 + 1], points[i * 3 + 2], 0, 1, 0, 0.1)));
    expect(under.filter(Boolean).length).toBeGreaterThan(2);
    const measure = async () => Float32Array.from(under, (yes) => (yes ? 6000 : 100));
    for (const visible of [true, false]) {
      const pickables = meshes.map((mesh) => ({ ...mesh, visible }));
      expect(await readPlane({ measure, pickables } as unknown as StudioEngine, stair)).toEqual({ average: 100, low: 100, high: 100 });
    }
  });
});
