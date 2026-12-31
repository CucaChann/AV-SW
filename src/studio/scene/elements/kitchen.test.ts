import { describe, expect, it } from "vitest";
import { buildBvh, closestHit } from "../../light/bvh";
import type { Element, Room } from "../../model/types";
import { LENS } from "./builder";
import { baseUnits, KITCHEN } from "./kitchen";
import { buildElement, cornersOf, cornersOutside, flickering, insidesSeen, TEST_ROOM, testElement, wrongTriangles } from "./testElement";

type Params = Record<string, number>;

const place = (kind: string, params: Params = {}, extra: Partial<Element> = {}) => testElement(kind, params, { wall: kind === "kitchen" ? "north" : null, ...extra });

/** Every setting on its own, the smallest and largest of everything, and a few that meet in one cabinet. */
const variants = (kind: string): Params[] => {
  const { params } = KITCHEN.find((definition) => definition.kind === kind)!;
  const all = (end: "min" | "max") => Object.fromEntries(params.map((param) => [param.key, param[end]]));
  return [
    {},
    all("min"),
    all("max"),
    ...params.flatMap(({ key, min, max, options }) => (options ? options.map(({ value }) => ({ [key]: value })) : [{ [key]: min }, { [key]: max }])),
    ...(kind === "kitchen" ? [{ width: 2.5, appliances: 3 }, { width: 5.4, appliances: 3, burners: 1 }, { width: 1.2 }, { width: 3.2, uppers: 0 }] : [{ width: 3.1, depth: 1.15 }]),
  ];
};

describe.each(["kitchen", "island"])("%s", (kind) => {
  it.each(variants(kind).map((params) => [JSON.stringify(params), params] as const))("is whole with %s", (_, params) => {
    const element = place(kind, params);
    for (const mesh of buildElement(element).meshes) {
      expect(wrongTriangles(mesh), mesh.id).toBe(0);
      expect(cornersOutside(element, mesh), mesh.id).toBe(0);
    }
  });

  const settings: Params[] = [{}, { front: 1, pull: 1, uppers: 2, waterfall: 0 }, { front: 2, pull: 2, uppers: 0, appliances: 3, burners: 1, faucet: 1 }, { width: 11, uppers: 1, appliances: 1 }];

  it.each(settings.map((params) => [JSON.stringify(params), params] as const))("has no two faces in one place, and none missing, with %s", (_, params) => {
    const element = place(kind, params);
    expect(flickering(buildElement(element).meshes)).toEqual([]);
    // A few looks along an edge pass between two faces; a missing one would show far more often.
    const { seen, share } = insidesSeen(element, TEST_ROOM, 6000);
    expect(share, seen.slice(0, 5).join("; ")).toBeLessThan(0.0015);
  });

  it("looks the same every time", () => {
    const [one, two] = [buildElement(place(kind)), buildElement(place(kind))];
    expect(one.meshes.map(({ positions }) => [...positions])).toEqual(two.meshes.map(({ positions }) => [...positions]));
  });
});

describe("kitchen wall", () => {
  it("keeps its light slots where they were", () => {
    // From the wall, and from the middle of the run.
    const slots = (params: Params, where: Room = TEST_ROOM) =>
      buildElement(place("kitchen", { width: 4, ...params }), where).slots.map(({ id, start: [x, y, z], end }) => [id.slice(4), ...[x, y, z + where.depth / 2, end[0]].map((value) => Number(value.toFixed(4)))]);
    expect(slots({ uppers: 1, upperHeight: 0.9 })).toEqual([
      ["under-cabinet", -1.98, 1.426, 0.3, 1.98],
      ["above-cabinet", -1.98, 2.332, 0.17, 1.98],
      ["toe", -1.97, 0.088, 0.575, 1.97],
      ["nosing", -1.98, 0.8728, 0.637, 1.98],
    ]);
    // Up to the ceiling there is no room for light, and no gap either.
    expect(slots({ uppers: 1, upperHeight: 1.4 }).map(([id]) => id)).toEqual(["under-cabinet", "toe", "nosing"]);
    expect(slots({ uppers: 2 })).toEqual([
      ["shelf-1", -1.98, 1.408, 0.25, 1.98],
      ["shelf-2", -1.98, 1.808, 0.25, 1.98],
      ["toe", -1.97, 0.088, 0.575, 1.97],
      ["nosing", -1.98, 0.8728, 0.637, 1.98],
    ]);
  });

  it("lets the light under the wall cabinets down to the counter", () => {
    const settings: Params[] = [{ width: 5.4 }, { width: 3.6 }, { width: 5.4, burners: 1, faucet: 1 }];
    for (const params of settings) {
      const { meshes, slots } = buildElement(place("kitchen", params));
      const { start, end } = slots.find(({ id }) => id.endsWith("/under-cabinet"))!;
      const bvhs = meshes.map(({ positions, indices }) => buildBvh(positions, indices));
      for (let i = 0; i <= 200; i += 1) {
        const x = start[0] + ((end[0] - start[0]) * i) / 200;
        // Straight down and to both sides from the lens. A faucet farther down is no harm.
        for (const [dy, dz] of [[-1, 0], [-0.9, -0.43], [-0.9, 0.43]]) {
          const free = bvhs.every((bvh) => !closestHit(bvh, x, start[1] - 0.001, start[2], 0, dy, dz, 0.08));
          expect(free, `${JSON.stringify(params)} at ${x.toFixed(2)}`).toBe(true);
        }
      }
    }
  });

  it("puts cabinets side by side from end to end, with the sink and the cooktop in the middle of theirs", () => {
    for (let w = 0.9; w <= 10; w += 0.07) {
      const to = w / 2 - 0.026;
      const sink = w > 1.4 ? { x: w > 2.4 ? -w * 0.18 : 0, w: 0.72, d: 0.4, back: 0.12 } : null;
      const cooktop = w > 2.4 ? w * 0.22 : null;
      for (const dishwasher of [false, true]) {
        const units = baseUnits(-to, to, sink, cooktop, dishwasher);
        expect(units[0].x0).toBeCloseTo(-to, 6);
        expect(units[units.length - 1].x1).toBeCloseTo(to, 6);
        units.slice(1).forEach((unit, i) => expect(unit.x0).toBeCloseTo(units[i].x1, 6));
        for (const { x0, x1, use } of units) {
          expect(x1 - x0, `${use} in ${w.toFixed(2)}`).toBeGreaterThan(0.149);
          expect(x1 - x0).toBeLessThan(1.2);
        }
        const around = (use: string, x: number) => units.some((unit) => unit.use === use && unit.x0 <= x - 0.36 && unit.x1 >= x + 0.36);
        if (sink) expect(around("sink", sink.x), w.toFixed(2)).toBe(true);
        if (cooktop !== null) expect(around("cooktop", cooktop), w.toFixed(2)).toBe(true);
        expect(units.filter(({ use }) => use === "dishwasher").length).toBeLessThanOrEqual(dishwasher && sink ? 1 : 0);
      }
    }
  });

  it("stays within its share of the time it takes to light a room", () => {
    const { meshes } = buildElement(place("kitchen", { width: 5.4, uppers: 1, upperHeight: 1.02, appliances: 3 }));
    expect(cornersOf(meshes)).toBeLessThan(24000);
    // Every one is drawn on its own.
    expect(meshes.length).toBeLessThan(15);
  });

  it("shows no light channel through the ends", () => {
    // Lower than the doors, or people would look at the lens.
    const { slots, meshes } = buildElement(place("kitchen"));
    const lens = slots.find(({ id }) => id.endsWith("/under-cabinet"))!.start[1];
    const cabinets = meshes.find(({ id }) => id.endsWith("/cabinets"))!;
    const above = Array.from({ length: cabinets.positions.length / 3 }, (_, i) => cabinets.positions[i * 3 + 1]).filter((y) => y > 1);
    expect(Math.min(...above)).toBeLessThan(lens - LENS / 3);
  });
});

describe("island", () => {
  it("keeps its light slots where they were", () => {
    const { slots } = buildElement(place("island", { width: 3, depth: 1.1, overhang: 0.32, waterfall: 1 }));
    expect(slots.map(({ id, start, end }) => [id.slice(4), ...[...start, end[0]].map((value) => Number(value.toFixed(4)))])).toEqual([
      ["toe-front", -1.42, 0.088, 0.49, 1.42],
      ["toe-back", 1.42, 0.088, -0.195, -1.42],
      ["overhang", 1.43, 0.858, -0.49, -1.43],
    ]);
  });

  it("runs the pattern of the stone over the edge and down", () => {
    const { meshes } = buildElement(place("island", { width: 3, depth: 1.1 }));
    const { positions: p, normals: n, uvs } = meshes.find(({ id }) => id.endsWith("/counter"))!;
    const near = (x: number, y: number, z: number, up: number) => {
      let best = { far: Infinity, at: [0, 0] };
      for (let i = 0; i < p.length / 3; i += 1) {
        if (n[i * 3 + 1] !== up) continue;
        const far = Math.hypot(p[i * 3] - x, p[i * 3 + 1] - y, p[i * 3 + 2] - z);
        if (far < best.far) best = { far, at: [uvs[i * 2], uvs[i * 2 + 1]] };
      }
      return best.at;
    };
    for (const side of [1.5, -1.5]) {
      const [top, end] = [near(side, 0.92, 0.2, 1), near(side, 0.918, 0.2, 0)];
      expect(Math.hypot(top[0] - end[0], top[1] - end[1])).toBeLessThan(0.006);
    }
  });

  it("stays within its share of the time it takes to light a room", () => {
    expect(cornersOf(buildElement(place("island", { width: 3.1, depth: 1.15 })).meshes)).toBeLessThan(13000);
  });
});
