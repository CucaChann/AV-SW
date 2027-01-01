import { describe, expect, it } from "vitest";
import { beamTable, buildTable, hungTubeTable, lambertTable, omniTable, tubeTable } from "../photometry/distribution";
import { buildBvh, closestHit, HIT, isBlocked } from "./bvh";
import { directLight, normalize, type Light, type LineLight, type PointLight, type RingLight, type Vec3 } from "./lights";
import { LightField, lightPoint, LightSolver, packed, RAY_BATCH } from "./solver";
import { buildSurfaces, type SolverMesh } from "./surfaces";
import { boxRoom, join, moved, patch } from "./testScene";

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

  it("lets no shadow ray slip between two triangles", () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    // Rounding only shows on walls that don't line up with the axes.
    const wall = patch([-1.7, 0.03, -0.4], [2.9, 0, 0.23], [0, 2.6, 0.17], 0.19);
    const bvh = buildBvh(wall.positions, wall.indices);
    let slipped = 0;
    for (let ray = 0; ray < 4000; ray += 1) {
      // A point on the diagonal that the two triangles of a cell share.
      const cell = Math.floor(random() * (wall.indices.length / 6)) * 6;
      const [a, b] = [wall.indices[cell] * 3, wall.indices[cell + 2] * 3];
      const share = 0.02 + 0.96 * random();
      const [x, y, z] = [0, 1, 2].map((k) => wall.positions[a + k] * (1 - share) + wall.positions[b + k] * share);
      const [dx, dy, dz] = [random() - 0.5, random() - 0.5, 0.2 + random()];
      if (!isBlocked(bvh, x - dx, y - dy, z - dz, x + dx * 2, y + dy * 2, z + dz * 2)) slipped += 1;
    }
    expect(slipped).toBe(0);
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

  it("keeps a built-in light from the surface around it, however its lamp leans", () => {
    const leaning = (Math.PI * 35) / 180;
    const axis: Vec3 = [Math.sin(leaning), -Math.cos(leaning), 0];
    const open = downlight({ position: [0, 2.692, 0], axis });
    const lines: LineLight = { ...open, kind: "line", start: [-0.2, 2.692, 0], end: [0.2, 2.692, 0] };
    const ring: RingLight = { ...open, kind: "ring", center: [0, 2.692, 0], halfU: [0.3, 0, 0], halfV: [0, 0, 0.3] };
    for (const light of [open, lines, ring]) {
      const builtIn: Light = { ...light, horizon: [0, -1, 0] };
      // The ceiling it is in, which gets a bright patch without it, and one that is higher beside it.
      for (const height of [2.7, 2.9]) {
        expect(luxAt(light, [0.6, height, 0], [0, -1, 0]), light.kind).toBeGreaterThan(5);
        expect(luxAt(builtIn, [0.6, height, 0], [0, -1, 0]), light.kind).toBe(0);
      }
      for (const x of [-1, 0, 1, 3]) expect(luxAt(builtIn, [x, 0, 0]), light.kind).toBe(luxAt(light, [x, 0, 0]));
      expect(luxAt(builtIn, [2, 2.4, 0], [-1, 0, 0]), light.kind).toBe(luxAt(light, [2, 2.4, 0], [-1, 0, 0]));
    }
  });

  it("reaches the spot right above a light that shines all around", () => {
    const globe = downlight({ position: [0.3, 0, -0.2], table: omniTable() });
    for (let height = 0.5; height < 3; height += 0.13) {
      expect(luxAt(globe, [0.3, height, -0.2], [0, -1, 0])).toBeCloseTo(1000 / (4 * Math.PI) / height ** 2, 1);
    }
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

  it("agrees with a much finer strip next to a short run and in the edge of a shadow", () => {
    const run: LineLight = {
      id: "s", layer: 0, kind: "line", start: [-0.4, 2, 0], end: [0.4, 2, 0], axis: [0, -1, 0], table: lambertTable(), output: 1000,
    };
    // A shelf below the run shades part of the floor.
    const shelf = patch([-0.2, 1.4, 0.3], [2, 0, 0], [0, 0, -0.6], 0.3);
    const bvh = buildBvh(shelf.positions, shelf.indices);
    const lux = (light: LineLight, x: number) => {
      const out = new Float32Array(1);
      directLight(bvh, { samples: new Float32Array([x, 0, 0.02]), normals: new Float32Array([0, 1, 0]) }, light, 0, 1, out);
      return out[0] * light.output;
    };
    const count = 400;
    const tiny = Array.from({ length: count }, (_, k): LineLight => {
      const x = -0.4 + (0.8 * (k + 0.5)) / count;
      return { ...run, start: [x - 0.001, 2, 0], end: [x + 0.001, 2, 0], output: run.output / count };
    });
    let shaded = 0;
    for (let x = -2; x <= 2; x += 0.1) {
      const exact = tiny.reduce((sum, light) => sum + lux(light, x), 0);
      const open = lux({ ...run, start: [-0.4, 2, 0.001], end: [0.4, 2, 0.001] }, x);
      if (exact > 0 && exact < 60) shaded += 1;
      // One of the eight pieces at most is on the wrong side of the shadow's edge.
      expect(Math.abs(open - exact)).toBeLessThan(exact * 0.02 + 6);
    }
    expect(shaded).toBeGreaterThan(5);
    // Past the end of the run, with nothing in the way.
    const free = (light: LineLight) => luxAt(light, [0.9, 1.2, 0], [0, 1, 0]);
    expect(Math.abs(free(run) / tiny.reduce((sum, light) => sum + free(light), 0) - 1)).toBeLessThan(0.02);
  });

  describe("from a ring", () => {
    /** A glowing tube bent into a ring, level or upright. */
    const hoop: RingLight = {
      id: "r", layer: 0, kind: "ring", center: [0, 2, 0], halfU: [0.6, 0, 0], halfV: [0, 0, 0.6], axis: [0, -1, 0], front: null, table: tubeTable(), output: 1000,
    };
    const loop: RingLight = { ...hoop, halfV: [0, -0.6, 0], axis: [0, 0, -1] };
    /** A band that shines down, more to one side than to the other. */
    const band: RingLight = { ...hoop, front: [1, 0, 0], table: buildTable((g, c) => (g < Math.PI / 2 ? Math.cos(g) * (1 + 0.6 * Math.cos(c)) : 0), 36, 180) };
    /** The same ring as very many small lamps. */
    const inPieces = ({ center, halfU, halfV, axis, front, ...light }: RingLight, count = 2880) =>
      Array.from({ length: count }, (_, k): PointLight => {
        const [c, s] = [Math.cos((k * 2 * Math.PI) / count), Math.sin((k * 2 * Math.PI) / count)];
        const along = front ?? normalize([halfV[0] * c - halfU[0] * s, halfV[1] * c - halfU[1] * s, halfV[2] * c - halfU[2] * s]);
        const position: Vec3 = [center[0] + halfU[0] * c + halfV[0] * s, center[1] + halfU[1] * c + halfV[1] * s, center[2] + halfU[2] * c + halfV[2] * s];
        return { ...light, kind: "point", position, axis, front: along };
      });
    const exactly = (light: RingLight, point: [number, number, number], normal?: [number, number, number]) => {
      const pieces = inPieces(light);
      return pieces.reduce((sum, piece) => sum + luxAt(piece, point, normal), 0) / pieces.length;
    };

    it("gives what a tube gives by the formula, right below the middle of its ring", () => {
      // Every place on it is as far away and shines here squarely: I = lumens / pi^2, at the angle to the floor.
      for (const height of [0.4, 1, 2]) {
        const apart = Math.hypot(0.6, height);
        const exact = ((1000 / Math.PI ** 2) * (height / apart)) / apart ** 2;
        expect(luxAt({ ...hoop, center: [0, height, 0] }, [0, 0, 0]) / exact, `${height} m`).toBeCloseTo(1, 2);
      }
    });

    it("agrees with thousands of small lamps in its place, on every side and close to it", () => {
      const places: Array<[[number, number, number], [number, number, number]]> = [
        [[0.2, 0, 0.1], [0, 1, 0]],
        [[1.9, 0.9, -1.1], [-1, 0, 0]],
        [[0.1, 2.7, 0.3], [0, -1, 0]],
        [[0.7, 1.85, 0.1], [0, 1, 0]],
        [[0.1, 1.9, 0.75], [0, 0, -1]],
      ];
      for (const [name, light] of Object.entries({ hoop, loop, band })) {
        for (const [point, normal] of places) {
          const wanted = exactly(light, point, normal);
          expect(Math.abs(luxAt(light, point, normal) - wanted), `${name} at ${point}`).toBeLessThan(wanted * 0.02 + 0.05);
        }
      }
    });

    it("looks like one lamp with the beam of the whole piece from far away", () => {
      const far: Array<[number, number, number]> = [[0, -1, 0], [0.9, -0.4, 0.2], [0.1, 0.3, 1], [0.7, 0, -0.7], [-0.5, 0.8, 0.1]];
      const upright: LineLight = { ...hoop, kind: "line", start: [0, 1.4, 0], end: [0, 2.6, 0], axis: [1, 0, 0] };
      for (const [form, light] of [["hoop", hoop], ["loop", loop], ["tube", upright]] as const) {
        const whole = downlight({ position: [0, 2, 0], table: hungTubeTable(form) });
        for (const way of far.map(normalize)) {
          const point: [number, number, number] = [way[0] * 30, 2 + way[1] * 30, way[2] * 30];
          const back: [number, number, number] = [-way[0], -way[1], -way[2]];
          const wanted = luxAt({ ...whole, output: 1e6 }, point, back);
          // An upright tube sends nothing straight down.
          expect(Math.abs(luxAt({ ...light, output: 1e6 }, point, back) - wanted), `${form} toward ${way.map((v) => v.toFixed(1))}`).toBeLessThan(wanted * 0.015 + 0.05);
        }
      }
    });

    it("is half hidden by a board under half of it", () => {
      const board = patch([-1, 1, -1], [0, 0, 2], [1, 0, 0], 0.5);
      const bvh = buildBvh(board.positions, board.indices);
      const out = new Float32Array(1);
      directLight(bvh, { samples: new Float32Array([0, 0.9, 0]), normals: new Float32Array([0, 1, 0]) }, { ...hoop, center: [0.004, 2, 0] }, 0, 1, out);
      expect((out[0] * 1000) / luxAt(hoop, [0, 0.9, 0])).toBeCloseTo(0.5, 1);
    });

    it("says where the middle of its light is, which is toward its closer side", () => {
      const from = (light: RingLight, [x, y, z]: Vec3) => {
        const out: [number, number, number] = [0, 0, 0];
        lightPoint(light, x, y, z, out);
        // Every place counts with one over its distance squared.
        const pieces = inPieces(light, 720);
        const weights = pieces.map(({ position }) => 1 / ((position[0] - x) ** 2 + (position[1] - y) ** 2 + (position[2] - z) ** 2));
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        for (const axis of [0, 1, 2]) expect(out[axis]).toBeCloseTo(pieces.reduce((sum, { position }, k) => sum + position[axis] * weights[k], 0) / total, 4);
        return out;
      };
      expect(from(hoop, [0, 0.5, 0])[0]).toBeCloseTo(0, 6);
      expect(from(hoop, [0.9, 1.9, 0])[0]).toBeGreaterThan(0.3);
      expect(from(loop, [0.2, 1, 0.4])[1]).toBeLessThan(1.9);
    });
  });

  it("averages sunlight over the surface around a point, but not through a wall", () => {
    // Everything here is on the sill of one wide window: light from straight above could come through no other.
    const sun: Light = { id: "sun", layer: 0, kind: "sun", axis: [0, -1, 0], output: 1, panes: [{ center: [0, 0, 0.2], right: [1, 0], half: [9, 9], glass: 1 }] };
    // A roof from x = 0 to a wall at x = 1. The sun shines on both sides of it.
    const roof = patch([0, 2, 3], [1, 0, 0], [0, 0, -6], 1);
    const wall = patch([1, 0, -3], [0, 0, 6], [0, 3, 0], 1);
    const { bvh } = buildSurfaces([roof, wall]);
    const at = (x: number, area?: Float32Array) => {
      const out = new Float32Array(1);
      directLight(bvh, { samples: new Float32Array([x, 0.001, 0]), normals: new Float32Array([0, 1, 0]), area }, sun, 0, 1, out);
      return out[0];
    };
    const small = new Float32Array([0.01]);
    expect(at(-0.5, small)).toBe(1);
    expect(at(0.5, small)).toBe(0);
    // On the shadow's edge, half of the square is lit; a single ray can only say yes or no.
    expect(at(0, small)).toBe(0.5);
    expect(at(-0.001)).toBe(1);
    // In the corner the square reaches past the wall into the sun.
    expect(at(0.97, small)).toBe(0);
  });

  it("lets the sun in through windows only", () => {
    // The room lies north of a wall at z = 2 with two windows, and the sun stands in the south, 45 degrees up.
    const window = (x: number, glass: number) => ({ center: [x, 1.5, 2] as Vec3, right: [-1, 0] as [number, number], half: [0.5, 0.5] as [number, number], glass });
    const sun: Light = { id: "sun", layer: 0, kind: "sun", axis: [0, -Math.SQRT1_2, -Math.SQRT1_2], output: 1, panes: [window(0, 0.6), window(2, 0.4)] };
    // The wall around them: what is under, over, left of, between and right of the windows.
    const pieces: Array<[number, number, number, number]> = [[-3, 0, 3, 1], [-3, 2, 3, 3], [-3, 1, -0.5, 2], [0.5, 1, 1.5, 2], [2.5, 1, 3, 2]];
    const { bvh } = buildSurfaces(pieces.map(([x0, y0, x1, y1]) => patch([x1, y0, 2], [x0 - x1, 0, 0], [0, y1 - y0, 0], 1)));
    const at = (point: Vec3, area?: Float32Array) => {
      const out = new Float32Array(1);
      directLight(bvh, { samples: new Float32Array(point), normals: new Float32Array([0, 1, 0]), area }, sun, 0, 1, out);
      return out[0] / Math.SQRT1_2;
    };
    expect(at([0, 0, 0.5])).toBeCloseTo(0.6);
    expect(at([2, 0, 0.5])).toBeCloseTo(0.4);
    expect(at([1, 0, 0.5])).toBe(0);
    // A bracket set 2 mm into the wall, over the first window or between them: nothing shades it any more.
    for (const [x, y] of [[0, 2.4], [1, 1.5], [-2, 1.5]]) expect(at([x, y, 2.002])).toBe(0);
    // Half of the surface around a point at the edge of a patch of sunlight is lit, through the window next to it.
    expect(at([0.5, 0, 0.5], new Float32Array([0.01]))).toBeCloseTo(0.3);
    expect(at([1.5, 0, 0.5], new Float32Array([0.01]))).toBeCloseTo(0.2);
  });

  describe("at the edge of a shadow", () => {
    /** A floor with a board over it, turned so that its edges run across the grid at an angle, and a box that stands on the floor. */
    const turned = (angle: number): [Vec3, Vec3] => [[1.2 * Math.cos(angle), 0, 1.2 * Math.sin(angle)], [-0.8 * Math.sin(angle), 0, 0.8 * Math.cos(angle)]];
    const [u, v] = turned(0.4);
    const floor = patch([-1.5, 0, 1.5], [3, 0, 0], [0, 0, -3], 0.05);
    const board = patch([-u[0] / 2 - v[0] / 2, 0.4, -u[2] / 2 - v[2] / 2], u, v, 0.4, 0.5, { receives: false });
    const surfaces = buildSurfaces([floor, board]);
    const light = downlight({ position: [0.3, 2.7, 0.2] });
    const solve = (net: boolean, cuts: number[] = []) => {
      const out = new Float32Array(surfaces.sampleCount);
      [0, ...cuts].forEach((from, k) => directLight(surfaces.bvh, net ? surfaces : { ...surfaces, net: undefined }, light, from, cuts[k] ?? surfaces.sampleCount, out.subarray(from)));
      return out;
    };
    /** Light around a sample, averaged over the triangles that meet there: what a floor of far smaller triangles would show. */
    const truth = (i: number) => {
      const [x, z] = [surfaces.samples[i * 3], surfaces.samples[i * 3 + 2]];
      const at = Array.from({ length: 400 }, (_, k) => [x + (((k % 20) + 0.5) / 20 - 0.5) * 0.11, 0.002, z + ((Math.floor(k / 20) + 0.5) / 20 - 0.5) * 0.11]);
      const out = new Float32Array(400);
      directLight(surfaces.bvh, { samples: Float32Array.from(at.flat()), normals: Float32Array.from(at.flatMap(() => [0, 1, 0])) }, light, 0, 400, out);
      return out.reduce((sum, lux) => sum + lux, 0) / 400;
    };

    it("follows how much of the surface around a point is in the light", () => {
      const [smooth, plain] = [solve(true), solve(false)];
      const edge = [...smooth.keys()].filter((i) => smooth[i] !== plain[i]);
      expect(edge.length).toBeGreaterThan(80);
      const error = (values: Float32Array) => edge.reduce((sum, i) => sum + Math.abs(values[i] - truth(i)), 0) / edge.length;
      expect(error(smooth)).toBeLessThan(error(plain) / 3);
    });

    it("gives the same light however the work is shared out", () => {
      expect(solve(true, [700, 1501, 2222])).toEqual(solve(true));
    });
  });

  it("keeps the light on the floor right beside something that stands on it", () => {
    const side = (from: Vec3, along: Vec3) => patch(from, along, [0, 0.5, 0], 0.05);
    const box = join([side([-0.31, 0, 0.29], [0.6, 0, 0]), side([0.29, 0, 0.29], [0, 0, -0.6]), side([0.29, 0, -0.31], [-0.6, 0, 0]), side([-0.31, 0, -0.31], [0, 0, 0.6]), patch([-0.31, 0.5, 0.29], [0.6, 0, 0], [0, 0, -0.6], 0.05)]);
    const surfaces = buildSurfaces([patch([-1.5, 0, 1.5], [3, 0, 0], [0, 0, -3], 0.05), box]);
    const light = downlight({ position: [1.2, 2.7, 0] });
    const [out, plain] = [new Float32Array(surfaces.sampleCount), new Float32Array(surfaces.sampleCount)];
    directLight(surfaces.bvh, surfaces, light, 0, surfaces.sampleCount, out);
    directLight(surfaces.bvh, { ...surfaces, net: undefined }, light, 0, surfaces.sampleCount, plain);
    // On the side of the light, up to the box.
    const beside = [...out.keys()].slice(0, surfaces.meshOffset[1]).filter((i) => surfaces.samples[i * 3] > 0.29 && surfaces.samples[i * 3] < 0.4 && Math.abs(surfaces.samples[i * 3 + 2]) < 0.2);
    expect(beside.length).toBeGreaterThan(10);
    for (const i of beside) expect(out[i]).toBeCloseTo(plain[i], 9);
    for (const i of beside) expect(plain[i]).toBeGreaterThan(0);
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

  describe("from a small bright spot", () => {
    // A lamp 30 cm over the floor in a corner, as under a toe kick. Black walls send nothing back but the floor.
    const [x, height, z] = [2.6, 0.3, 2.6];
    const room = boxRoom(8, 3, 6, 0.13, 0).map((side, i) => (i === 0 ? { ...side, reflectance: [0.6, 0.6, 0.6] as [number, number, number] } : side));
    const rug = patch([-1.5, 0.012, 1], [3, 0, 0], [0, 0, -2], 0.13, 0);
    const surfaces = buildSurfaces([...room, rug]);
    const lamp = downlight({ position: [x, height, z] });
    const solver = new LightSolver(surfaces);
    for (let i = 0; i < 4; i += 1) solver.traceBatch();
    solver.solveLight(lamp);
    const { bounced } = solver.solveLayer(0);

    /** Light from the floor on a point with nothing in between, added up in 1 cm squares. */
    const exact = (at: number[], facing: number[]) => {
      let lux = 0;
      for (let u = -4 + 0.01; u < 4; u += 0.02) {
        for (let v = -3 + 0.01; v < 3; v += 0.02) {
          const away2 = (u - x) ** 2 + height ** 2 + (v - z) ** 2;
          const straight = ((1000 / Math.PI) * height ** 2) / away2 ** 2;
          const [dx, dy, dz] = [u - at[0], -at[1], v - at[2]];
          const d2 = dx * dx + dy * dy + dz * dz;
          lux += (0.6 * straight * Math.max(0, dx * facing[0] + dy * facing[1] + dz * facing[2]) * -dy * 0.0004) / (Math.PI * d2 * d2);
        }
      }
      return lux;
    };
    const cellAt = (at: number[], facing: number[]) => {
      let best = [Infinity, 0];
      for (let c = 0; c < surfaces.cellCount; c += 1) {
        if ([0, 1, 2].some((k) => Math.abs(surfaces.cellNormal[c * 3 + k] - facing[k]) > 0.01)) continue;
        const d = Math.hypot(...at.map((value, k) => surfaces.cellPosition[c * 3 + k] - value));
        if (d < best[0]) best = [d, c];
      }
      return best[1];
    };

    it.each([
      ["the ceiling above", [2, 3, 1], [0, -1, 0]],
      ["the middle of the ceiling", [0, 3, 0], [0, -1, 0]],
      ["the wall far away", [-4, 1.5, 0], [1, 0, 0]],
    ])("lights %s as much as it should, without blotches", (_, at, facing) => {
      const c = cellAt(at, facing);
      const around = Array.from({ length: surfaces.cellCount }, (_, n) => n).filter(
        (n) => Math.hypot(...[0, 1, 2].map((k) => surfaces.cellPosition[n * 3 + k] - surfaces.cellPosition[c * 3 + k])) < 0.4 && surfaces.cellNormal[n * 3 + 1] === surfaces.cellNormal[c * 3 + 1],
      );
      expect(around.length).toBeGreaterThan(8);
      for (const n of around) {
        const right = exact([...surfaces.cellPosition.slice(n * 3, n * 3 + 3)], facing);
        expect(Math.abs(bounced[n * 3 + 1] / right - 1)).toBeLessThan(0.08);
      }
    });

    it("is read right by the light meter", () => {
      const points = [[0, 1, 0], [-3.5, 2, -2.5], [2.6, 1.2, 0]];
      // Held upside down, to catch what comes from the floor. The rug hides none of it.
      const down = [0, -1, 0];
      const lux = solver.probe(new Float32Array(points.flat()), new Float32Array(points.flatMap(() => down)), [], 1024).get(0)!;
      points.forEach((point, i) => expect(Math.abs(lux[i * 3 + 1] / exact(point, down) - 1)).toBeLessThan(0.05));
    });
  });

  it("doesn't let the dark under a rug spread to the floor around it", () => {
    const [floor, ...rest] = boxRoom(4, 2.7, 4, 0.13, 0.6);
    const rug = patch([-1, 0.01, 0.8], [2, 0, 0], [0, 0, -1.6], 0.13, 0.6);
    const lit = (meshes: SolverMesh[]) => {
      const surfaces = buildSurfaces(meshes);
      const solver = new LightSolver(surfaces);
      for (let i = 0; i < 6; i += 1) solver.traceBatch();
      solver.solveLight(downlight({ position: [0, 1.5, 0], axis: [0, 1, 0] }));
      return { surfaces, bounced: solver.solveLayer(0).bounced };
    };
    const bare = lit([floor, ...rest]);
    const covered = lit([floor, ...rest, rug]);
    // Just outside its edge.
    for (let c = 0; c < bare.surfaces.cellCount; c += 1) {
      const [px, py, pz] = bare.surfaces.cellPosition.slice(c * 3, c * 3 + 3);
      if (py > 0.01 || Math.abs(pz) > 0.7 || Math.abs(px) < 1.05 || Math.abs(px) > 1.3) continue;
      expect(covered.bounced[c * 3 + 1] / bare.bounced[c * 3 + 1]).toBeGreaterThan(0.93);
    }
  });

  it("reads nothing inside a hollow cabinet, but everything in the open", () => {
    // Four sides that face out, no top or bottom, and a counter that is a slab of its own.
    const cabinet = [
      patch([-0.5, 0, 0.3], [1, 0, 0], [0, 0.86, 0], 0.1),
      patch([0.5, 0, -0.3], [-1, 0, 0], [0, 0.86, 0], 0.1),
      patch([0.5, 0, 0.3], [0, 0, -0.6], [0, 0.86, 0], 0.1),
      patch([-0.5, 0, -0.3], [0, 0, 0.6], [0, 0.86, 0], 0.1),
      patch([-0.5, 0.9, 0.3], [1, 0, 0], [0, 0, -0.6], 0.1),
      patch([-0.5, 0.86, -0.3], [1, 0, 0], [0, 0, 0.6], 0.1),
    ];
    // The top of a table, open below.
    const table = [patch([0.9, 0.8, 0.3], [0.6, 0, 0], [0, 0, -0.6], 0.1), patch([0.9, 0.77, -0.3], [0.6, 0, 0], [0, 0, 0.6], 0.1)];
    const solver = new LightSolver(buildSurfaces([...boxRoom(4, 2.7, 4, 0.3, 0.6), ...cabinet, ...table]));
    solver.traceBatch();
    const lights = [downlight({ position: [0.4, 2.68, 1] }), downlight({ id: "b", layer: 1, position: [-0.6, 2.68, 0] })];
    for (const light of lights) {
      solver.solveLight(light);
      solver.solveLayer(light.layer);
    }
    const inside = [[0, 0.75, 0], [-0.45, 0.4, 0.25], [0.4, 0.84, -0.2]];
    const open = [[0, 0.92, 0], [-0.55, 0.4, 0], [1.2, 0.4, 0], [1.2, 0.75, 0.25], [-1.95, 0.02, -1.95]];
    const points = new Float32Array([...inside, ...open].flat());
    const up = new Float32Array(points.length).map((_, i) => (i % 3 === 1 ? 1 : 0));
    const layers = solver.probe(points, up, lights);
    expect([...layers.keys()]).toEqual([0, 1]);
    for (const lux of layers.values()) {
      const green = Array.from({ length: points.length / 3 }, (_, i) => lux[i * 3 + 1]);
      expect(green.slice(0, inside.length)).toEqual([0, 0, 0]);
      for (const value of green.slice(inside.length)) expect(value).toBeGreaterThan(5);
    }
  });

  describe("on furniture with many parts in one mesh", () => {
    /** Light drawn on some parts of a piece, corner by corner, as a share of what a probe reads there. All of it comes from the ceiling. */
    const drawn = (seen: SolverMesh[], rest: SolverMesh[], room = boxRoom(4, 2.7, 4, 0.3, 0.7)) => {
      const surfaces = buildSurfaces([join([...seen, ...rest]), ...room]);
      const solver = new LightSolver(surfaces);
      for (let i = 0; i < 6; i += 1) solver.traceBatch();
      const light = downlight({ position: [1.2, 1.5, 0.6], axis: [0, 1, 0] });
      solver.solveLight(light);
      const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
      field.setLayer(0, solver.solveLayer(0));
      const lux = new Float32Array(surfaces.sampleCount * 3);
      field.compose(new Map([[0, { level: 1, color: [1, 1, 1] }]]), lux);
      const end = seen.reduce((sum, part) => sum + part.positions.length, 0);
      const right = solver.probe(surfaces.samples.slice(0, end), surfaces.normals.slice(0, end), [light], 256).get(0)!;
      return Array.from({ length: end / 3 }, (_, i) => lux[i * 3 + 1] / right[i * 3 + 1]);
    };
    const top = patch([-0.6, 0.7, 0.25], [1.2, 0, 0], [0, 0, -0.5], 0.1);

    it("keeps the dark inside a sideboard out of its top", () => {
      // The frame 4 cm under the top has more corners than the top.
      const frame = patch([-0.6, 0.66, 0.25], [1.2, 0, 0], [0, 0, -0.5], 0.04);
      const sides = [
        patch([-0.6, 0, 0.25], [1.2, 0, 0], [0, 0.7, 0], 0.1),
        patch([0.6, 0, -0.25], [-1.2, 0, 0], [0, 0.7, 0], 0.1),
        patch([0.6, 0, 0.25], [0, 0, -0.5], [0, 0.7, 0], 0.1),
        patch([-0.6, 0, -0.25], [0, 0, 0.5], [0, 0.7, 0], 0.1),
      ];
      const shares = drawn([top], [frame, ...sides]);
      expect(Math.min(...shares)).toBeGreaterThan(0.9);
    });

    it("lights slats from in front of them, not from the panel behind", () => {
      const slats = Array.from({ length: 15 }, (_, i) => -0.6 + i * 0.08);
      const fronts = slats.map((x) => patch([x, 0.1, 0.25], [0.04, 0, 0], [0, 0.6, 0], 0.05));
      const gaps = slats.flatMap((x) => [patch([x, 0.1, 0.22], [0, 0, 0.03], [0, 0.6, 0], 0.05), patch([x + 0.04, 0.1, 0.25], [0, 0, -0.03], [0, 0.6, 0], 0.05)]);
      const shares = drawn(fronts, [...gaps, patch([-0.6, 0.1, 0.22], [1.2, 0, 0], [0, 0.6, 0], 0.03)]);
      expect(Math.min(...shares)).toBeGreaterThan(0.9);
    });

    it("gives what lies deeper its own light, not that of the front", () => {
      // A cabinet and its toe-kick, 6 cm further back.
      const toeKick = patch([0, 0.02, 0.6], [0, 0, -1.2], [0, 0.08, 0], 0.08);
      const front = patch([0.06, 0.1, 0.6], [0, 0, -1.2], [0, 0.6, 0], 0.1);
      const under = patch([0, 0.1, -0.6], [0.06, 0, 0], [0, 0, 1.2], 0.06);
      const shares = drawn([toeKick], [front, under]);
      const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
      expect(mean).toBeGreaterThan(0.9);
      expect(mean).toBeLessThan(1.1);
    });

    it("counts a finely rounded edge by its size, not by its corners", () => {
      const turns = 24;
      const at = (turn: number): [number, number] => {
        const angle = ((turn / turns) * Math.PI) / 2;
        return [0.697 + 0.003 * Math.cos(angle), 0.25 + 0.003 * Math.sin(angle)];
      };
      const edge = Array.from({ length: turns }, (_, i) => {
        const [[y0, z0], [y1, z1]] = [at(i), at(i + 1)];
        return patch([-0.6, y1, z1], [1.2, 0, 0], [0, y0 - y1, z0 - z1], 0.03);
      });
      // The edge looks at a dark wall, the top only at the ceiling.
      const room = boxRoom(4, 2.7, 4, 0.3, 0.7);
      room[3].reflectance = [0, 0, 0];
      const shares = drawn([top], edge, room);
      expect(Math.min(...shares)).toBeGreaterThan(0.85);
    });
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

  it("takes up room for the places that a light reaches, not for the whole home", () => {
    /** Bytes of light straight from one lamp in each room of a row, every one a zone of its own. */
    const bytesIn = (rooms: number) => {
      const solver = new LightSolver(buildSurfaces(Array.from({ length: rooms }, (_, i) => boxRoom(3, 3, 3, 0.5, 0.5).map((side) => moved(side, [i * 4, 0, 0]))).flat()));
      solver.traceBatch();
      const layers = Array.from({ length: rooms }, (_, layer) => {
        solver.solveLight(downlight({ id: String(layer), layer, position: [layer * 4, 2.7, 0] }));
        return packed(solver.solveLayer(layer));
      });
      // Nothing per sample stays behind in the solver.
      for (const values of Object.values(solver.layerSolution(0)!)) expect(values.length).toBeLessThanOrEqual(solver.surfaces.cellCount * 3);
      return layers.reduce((sum, { index, direct, toward }) => sum + index.byteLength + direct.byteLength + toward.byteLength, 0);
    };
    expect(bytesIn(8) / bytesIn(2)).toBeCloseTo(4, 1);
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
