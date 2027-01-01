import { BufferAttribute } from "three";
import { describe, expect, it } from "vitest";
import { LightField, LightSolver, type LayerMix } from "../light/solver";
import type { Light } from "../light/lights";
import { buildSurfaces, type SolverMesh } from "../light/surfaces";
import { boxRoom, moved, patch } from "../light/testScene";
import { lambertTable } from "../photometry/distribution";
import { exposureFor } from "./exposure";
import { RoomLight, type Lit } from "./roomLight";

const drawn = (solver: SolverMesh, id: string): Lit => {
  const count = solver.positions.length / 3;
  return { id, solver, light: new BufferAttribute(new Float32Array(count * 3), 3), toward: new BufferAttribute(new Float32Array(count * 3), 3), sun: new BufferAttribute(new Float32Array(count), 1) };
};
const on = (...layers: number[]) => new Map<number, LayerMix>(layers.map((layer) => [layer, { level: 1, color: [1, 1, 1] }]));
const stops = (a: number, b: number) => Math.abs(Math.log2(exposureFor(a) / exposureFor(b)));

/** Three closed rooms of the same size side by side, each with a lamp of its own on a zone of its own. */
function home(extra: SolverMesh[] = []) {
  const meshes = [0, 1, 2].flatMap((room) => boxRoom(3, 3, 3, 0.25, 0.5).map((side) => moved(side, [room * 4, 0, 0])));
  const all = [...meshes, ...extra];
  const surfaces = buildSurfaces(all);
  const solver = new LightSolver(surfaces);
  solver.traceBatch();
  const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
  const table = lambertTable();
  for (const room of [0, 1, 2]) {
    const lamp: Light = { kind: "point", id: String(room), layer: room, output: 1000, position: [room * 4, 2.7, 0], axis: [0, -1, 0], front: [0, 0, 1], table };
    solver.solveLight(lamp);
    field.setLayer(room, solver.solveLayer(room));
  }
  const light = new RoomLight<Lit>();
  const shown = all.map((mesh, i) => drawn(mesh, String(i)));
  light.adopt(surfaces, field, shown, ({ id }) => String(Math.min(2, Math.floor(Number(id) / 6))));
  return { light, shown };
}

describe("how bright the picture of a room gets", () => {
  const { light, shown } = home();
  const first = new Set(["0"]);

  it("doesn't depend on lamps behind closed walls", () => {
    light.compose(on(0), null, shown);
    const alone = light.brightness(first)!;
    light.compose(on(0, 1, 2), null, shown);
    expect(stops(light.brightness(first)!.luminance, alone.luminance)).toBeLessThan(0.01);
    expect(light.brightness(first)!.lux / alone.lux).toBeCloseTo(1, 2);
  });

  it("is as dark as the room when the lamps are on in the others", () => {
    light.compose(on(1, 2), null, shown);
    expect(light.brightness(first)!.luminance).toBeLessThan(light.brightness(null)!.luminance / 1000);
  });

  it("is that of the lit room in a dark home seen from outside", () => {
    light.compose(on(0), null, shown);
    expect(stops(light.brightness(null)!.luminance, light.brightness(first)!.luminance)).toBeLessThan(0.05);
    // With all of them on, it is what it is in each.
    light.compose(on(0, 1, 2), null, shown);
    expect(stops(light.brightness(null)!.luminance, light.brightness(first)!.luminance)).toBeLessThan(0.05);
  });

  it("goes by its own lamps for the white balance too", () => {
    const own = light.averages(first);
    expect(own.get(0)![1]).toBeGreaterThan(1);
    expect(own.get(1)![1]).toBeLessThan(0.001);
    expect(light.averages(null).get(1)![1]).toBeCloseTo(own.get(0)![1] / 3, 0);
  });

  it("isn't known for a room that has no surfaces yet", () => {
    expect(light.brightness(new Set(["new"]))).toBeNull();
    expect(new RoomLight().brightness(null)).toBeNull();
  });
});

describe("light on what came or moved since the calculation", () => {
  const board = patch([-0.5, 0.8, 0.5], [1, 0, 0], [0, 0, -1], 0.25);
  const { light, shown } = home([board]);
  const walls = shown.slice(0, -1);
  const luxOf = ({ light: { array } }: Lit) => Array.from(array).reduce((sum, value) => sum + value, 0) / array.length;

  it("follows the scene like all the rest", () => {
    const [pushed, bigger, added] = [drawn(moved(board, [0.1, 0, 0]), "18"), drawn(patch([-0.6, 0.8, 0.6], [1.2, 0, 0], [0, 0, -1.2], 0.2), "18"), drawn(board, "new")];
    for (const zones of [[0], [1], [0, 1, 2]]) {
      light.compose(on(...zones), null, [...walls, pushed, bigger, added]);
      // What it was before tells how much light it gets; it stands in the first room.
      expect(luxOf(pushed)).toBeCloseTo(luxOf(shown[18]), 3);
      expect(luxOf(bigger)).toBeCloseTo(luxOf(shown[18]), 1);
      expect(luxOf(pushed) > 50).toBe(zones.includes(0));
      // Of something new nobody knows, so it gets a part of the average.
      expect(luxOf(added) / light.brightness(null)!.lux).toBeCloseTo(0.6, 3);
    }
  });
});
