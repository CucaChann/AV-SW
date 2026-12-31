import { describe, expect, it } from "vitest";
import { beamTable, lambertTable, omniTable } from "../photometry/distribution";
import { buildBvh, closestHit, HIT, isBlocked } from "./bvh";
import { directLight, type Light, type PointLight } from "./lights";
import { LightField, LightSolver, RAY_BATCH } from "./solver";
import { buildSurfaces } from "./surfaces";
import { boxRoom, patch } from "./testScene";

const downlight = (extra: Partial<PointLight> = {}): PointLight => ({
  id: "a",
  layer: 0,
  kind: "point",
  position: [0, 2.7, 0],
  axis: [0, -1, 0],
  front: [1, 0, 0],
  table: lambertTable(),
  output: 1000,
  ...extra,
});

/** Lux at one point facing up, with nothing in the way. */
function luxAt(light: Light, point: [number, number, number], normal: [number, number, number] = [0, 1, 0]) {
  const out = new Float32Array(1);
  const empty = buildBvh(new Float32Array(0), new Uint32Array(0));
  directLight(empty, { samples: new Float32Array(point), normals: new Float32Array(normal) }, light, 0, 1, out);
  return out[0] * light.output;
}

describe("ray tracing", () => {
  it("finds the nearest triangle and agrees with brute force", () => {
    // A cloud of random triangles; every ray is checked against all of them.
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const count = 400;
    const positions = new Float32Array(count * 9);
    const indices = new Uint32Array(count * 3);
    for (let t = 0; t < count; t += 1) {
      const centre = [random() * 4, random() * 4, random() * 4];
      for (let k = 0; k < 9; k += 1) positions[t * 9 + k] = centre[k % 3] + (random() - 0.5) * 0.6;
      for (let k = 0; k < 3; k += 1) indices[t * 3 + k] = t * 3 + k;
    }
    const bvh = buildBvh(positions, indices);
    const single = Array.from({ length: count }, (_, t) =>
      buildBvh(positions.slice(t * 9, t * 9 + 9), new Uint32Array([0, 1, 2])),
    );
    let hits = 0;
    for (let r = 0; r < 500; r += 1) {
      const o = [random() * 4, random() * 4, random() * 4] as const;
      const d = [random() - 0.5, random() - 0.5, random() - 0.5] as const;
      const l = Math.hypot(...d);
      const ray = [o[0], o[1], o[2], d[0] / l, d[1] / l, d[2] / l] as const;
      let nearest = Infinity;
      for (const one of single) if (closestHit(one, ...ray)) nearest = Math.min(nearest, HIT.distance);
      const found = closestHit(bvh, ...ray);
      expect(found).toBe(nearest < Infinity);
      if (found) {
        hits += 1;
        expect(HIT.distance).toBeCloseTo(nearest, 5);
        const beyond = nearest + 0.01;
        const before = nearest - 0.01;
        expect(isBlocked(bvh, o[0], o[1], o[2], o[0] + ray[3] * beyond, o[1] + ray[4] * beyond, o[2] + ray[5] * beyond)).toBe(true);
        if (before > 0.001) {
          expect(isBlocked(bvh, o[0], o[1], o[2], o[0] + ray[3] * before, o[1] + ray[4] * before, o[2] + ray[5] * before)).toBe(false);
        }
      }
    }
    expect(hits).toBeGreaterThan(100);
  });
});

describe("direct light", () => {
  it("follows the inverse-square law under a fixture", () => {
    // A Lambertian emitter of 1000 lm has 1000 / pi candela straight down.
    const candela = 1000 / Math.PI;
    expect(luxAt(downlight(), [0, 0, 0])).toBeCloseTo(candela / 2.7 ** 2, 0);
    expect(luxAt(downlight(), [0, 1.35, 0])).toBeCloseTo(candela / 1.35 ** 2, 0);
  });

  it("follows the cosine laws away from the axis", () => {
    // Lambertian emitter and a horizontal surface: lux falls with cos^4 of the angle.
    const straight = luxAt(downlight(), [0, 0, 0]);
    const angle = Math.atan(1.5 / 2.7);
    expect(luxAt(downlight(), [1.5, 0, 0]) / straight).toBeCloseTo(Math.cos(angle) ** 4, 2);
  });

  it("halves the center intensity at half the published beam angle", () => {
    const light = downlight({ table: beamTable({ beamDeg: 40 }) });
    const straight = luxAt(light, [0, 0, 0]);
    const offset = 2.7 * Math.tan((20 * Math.PI) / 180);
    const cos = Math.cos((20 * Math.PI) / 180);
    // Lux at the beam edge: half the candela, times cos^3 for distance and tilt.
    expect(luxAt(light, [offset, 0, 0]) / straight).toBeCloseTo(0.5 * cos ** 3, 2);
  });

  it("gives nothing behind the surface or behind the fixture", () => {
    expect(luxAt(downlight(), [0, 0, 0], [0, -1, 0])).toBe(0);
    expect(luxAt(downlight(), [0, 3.5, 0], [0, -1, 0])).toBe(0);
  });

  it("matches the exact solution for a diffuse strip light", () => {
    // 2 m strip, 1000 lm/m, 1 m above the point, lens down.
    // E = I' [ (L/2) / (h^2 + (L/2)^2) + (1/h) atan(L / 2h) ] with I' = lm per metre / pi.
    const strip: Light = {
      id: "s", layer: 0, kind: "line", start: [-1, 1, 0], end: [1, 1, 0], axis: [0, -1, 0], table: lambertTable(), output: 2000,
    };
    const exact = (1000 / Math.PI) * (1 / (1 + 1) + Math.atan(1));
    expect(luxAt(strip, [0, 0, 0]) / exact).toBeCloseTo(1, 1);
    expect(Math.abs(luxAt(strip, [0, 0, 0]) / exact - 1)).toBeLessThan(0.02);

    // Close to the strip, where treating it as one point would be badly wrong.
    const h = 0.1;
    const near: Light = { ...strip, start: [-1, h, 0], end: [1, h, 0] };
    const nearExact = (1000 / Math.PI) * (1 / (h * h + 1) + Math.atan(1 / h) / h);
    expect(Math.abs(luxAt(near, [0, 0, 0]) / nearExact - 1)).toBeLessThan(0.03);
  });

  it("casts shadows", () => {
    const table = patch([-0.5, 1, 0.5], [1, 0, 0], [0, 0, -1], 0.5);
    const floor = patch([-2, 0, 2], [4, 0, 0], [0, 0, -4], 0.25);
    const surfaces = buildSurfaces([table, floor]);
    const solver = new LightSolver(surfaces);
    solver.traceBatch();
    solver.solveLight(downlight());
    const { direct } = solver.solveLayer(0);
    const offset = surfaces.meshOffset[1];
    const at = (x: number, z: number) => {
      let best = 0;
      let distance = Infinity;
      for (let i = 0; i < floor.positions.length / 3; i += 1) {
        const d = Math.hypot(floor.positions[i * 3] - x, floor.positions[i * 3 + 2] - z);
        if (d < distance) {
          distance = d;
          best = direct[offset + i];
        }
      }
      return best;
    };
    expect(at(0, 0)).toBe(0);
    expect(at(1.75, 0)).toBeGreaterThan(5);
  });
});

describe("bounced light", () => {
  const solve = (reflectance: number, batches = 6) => {
    const surfaces = buildSurfaces(boxRoom(4, 3, 5, 0.25, reflectance));
    const solver = new LightSolver(surfaces);
    for (let i = 0; i < batches; i += 1) solver.traceBatch();
    solver.solveLight(downlight({ position: [0, 1.5, 0], table: omniTable() }));
    const solution = solver.solveLayer(0, { maxBounces: 60 });
    const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
    field.setLayer(0, solution);
    const lux = new Float32Array(surfaces.sampleCount * 3);
    field.compose(new Map([[0, { level: 1, color: [1, 1, 1] }]]), lux);
    let arriving = 0;
    for (let i = 0; i < surfaces.sampleCount; i += 1) arriving += lux[i * 3 + 1] * surfaces.area[i];
    return { arriving, solver, surfaces, lux };
  };

  it("conserves energy in a closed room", () => {
    // Every lumen lands somewhere, and a share `reflectance` of it lands again:
    // total = 1000 / (1 - reflectance).
    for (const reflectance of [0, 0.3, 0.6]) {
      const { arriving } = solve(reflectance);
      expect(Math.abs(arriving / (1000 / (1 - reflectance)) - 1)).toBeLessThan(0.03);
    }
  });

  it("adds nothing when surfaces are black", () => {
    const { solver, surfaces } = solve(0, 2);
    const { bounced } = solver.layerSolution(0)!;
    expect(bounced.length).toBe(surfaces.cellCount * 3);
    expect(Math.max(...bounced)).toBe(0);
  });

  it("reads the same lux from a probe as from the surface", () => {
    const { solver, surfaces, lux } = solve(0.5);
    // Middle of the floor (mesh 0).
    const offset = surfaces.meshOffset[0];
    const middle = offset + Math.floor((17 * 21) / 2);
    const p = [...surfaces.samples.slice(middle * 3, middle * 3 + 3)] as [number, number, number];
    const light = downlight({ position: [0, 1.5, 0], table: omniTable() });
    const probe = solver.probe(new Float32Array(p), new Float32Array([0, 1, 0]), [light], 512).get(0)!;
    expect(Math.abs(probe[1] / lux[middle * 3 + 1] - 1)).toBeLessThan(0.06);
  });

  it("dims and tints as a weighted sum of layers", () => {
    const surfaces = buildSurfaces(boxRoom(3, 3, 3, 0.5, 0.5));
    const solver = new LightSolver(surfaces);
    solver.traceBatch();
    expect(solver.rays).toBe(RAY_BATCH);
    solver.solveLight(downlight({ id: "a", layer: 0 }));
    solver.solveLight(downlight({ id: "b", layer: 1, position: [0.8, 2.7, 0.8] }));
    const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
    field.setLayer(0, solver.solveLayer(0));
    field.setLayer(1, solver.solveLayer(1));
    const mix = (a: number, b: number) => {
      const out = new Float32Array(surfaces.sampleCount * 3);
      field.compose(new Map([[0, { level: a, color: [1, 1, 1] }], [1, { level: b, color: [2, 0.5, 0] }]]), out);
      return out;
    };
    const both = mix(0.5, 1);
    const first = mix(1, 0);
    const second = mix(0, 1);
    for (let i = 0; i < both.length; i += 37) expect(both[i]).toBeCloseTo(first[i] * 0.5 + second[i], 2);
    expect(mix(0, 0).every((value) => value === 0)).toBe(true);
  });

  it("averages each layer over the surfaces without composing a picture", () => {
    const surfaces = buildSurfaces(boxRoom(3, 3, 3, 0.5, 0.5));
    const solver = new LightSolver(surfaces);
    solver.traceBatch();
    solver.solveLight(downlight({ id: "b", layer: 1, position: [0.8, 2.7, 0.8] }));
    const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
    field.setLayer(1, solver.solveLayer(1));
    const total = surfaces.area.reduce((sum, area) => sum + area, 0);
    const weights = surfaces.area.map((area) => area / total);
    const lux = new Float32Array(surfaces.sampleCount * 3);
    field.compose(new Map([[1, { level: 1, color: [1, 1, 1] }]]), lux);
    const expected = [0, 0, 0];
    lux.forEach((value, i) => (expected[i % 3] += value * weights[Math.floor(i / 3)]));
    const average = field.averages(weights);
    expect([...average.keys()]).toEqual([1]);
    average.get(1)!.forEach((value, i) => expect(value / expected[i]).toBeCloseTo(1, 3));
  });

  it("remembers which way the light comes from", () => {
    const surfaces = buildSurfaces(boxRoom(3, 3, 3, 0.5, 0));
    const solver = new LightSolver(surfaces);
    solver.traceBatch();
    solver.solveLight(downlight({ position: [0, 2.7, 0] }));
    const { direct, toward } = solver.solveLayer(0);
    for (let i = 0; i < surfaces.sampleCount; i += 7) {
      if (direct[i] < 1) continue;
      const to = [0 - surfaces.samples[i * 3], 2.7 - surfaces.samples[i * 3 + 1], 0 - surfaces.samples[i * 3 + 2]];
      const length = Math.hypot(...to);
      // One light: the vector is exactly (direction to it) x lux.
      for (let k = 0; k < 3; k += 1) expect(toward[i * 3 + k] / direct[i]).toBeCloseTo(to[k] / length, 3);
    }
  });

  it("gives the same result when only brightness changes as solving again", () => {
    const surfaces = buildSurfaces(boxRoom(3, 3, 3, 0.5, 0.5));
    const solver = new LightSolver(surfaces);
    solver.traceBatch();
    solver.solveLight(downlight({ output: 400 }));
    solver.rescale("a", 1200, 0);
    const rescaled = solver.solveLayer(0).direct.slice();
    solver.solveLight(downlight({ output: 1200 }));
    const fresh = solver.solveLayer(0).direct;
    for (let i = 0; i < fresh.length; i += 11) expect(rescaled[i]).toBeCloseTo(fresh[i], 1);
  });
});
