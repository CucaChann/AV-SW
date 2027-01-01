import { describe, expect, it } from "vitest";
import type { Element, Room } from "../../model/types";
import { buildScene } from "../build";
import type { SceneMesh } from "../types";
import { getElementDefinition } from ".";
import { paramValue } from "./builder";

const room: Room = {
  width: 8,
  depth: 6,
  height: 4,
  ceiling: { type: "flat" },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
};

const place = (kind: string, params: Record<string, number> = {}, extra: Partial<Element> = {}) => {
  const element: Element = { id: "e1", kind, name: kind, wall: "north", along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params, finishes: {}, ...extra };
  const scene = buildScene({ room, elements: [element] });
  const own = scene.meshes.filter((mesh) => mesh.owner.kind === "element");
  return { ...scene, own, element, part: (name: string) => own.find((mesh) => mesh.id.includes(`/${name}`)) };
};

const corners = (meshes: SceneMesh[]) => meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);

/** Smallest and largest coordinates. On the north wall, x is x and z is 3 less. */
function extent(meshes: SceneMesh[]) {
  const [low, high] = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
  for (const { positions } of meshes) {
    positions.forEach((value, i) => {
      low[i % 3] = Math.min(low[i % 3], value);
      high[i % 3] = Math.max(high[i % 3], value);
    });
  }
  return { low, high };
}

/** Triangles that face against their own shading, or numbers that are none. */
function faults(meshes: SceneMesh[]) {
  let wrong = 0;
  for (const { positions, normals, indices } of meshes) {
    if (!positions.every(Number.isFinite) || !normals.every(Number.isFinite)) wrong += 1;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
      const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const mean = [0, 1, 2].map((k) => normals[a + k] + normals[b + k] + normals[c + k]);
      if (n[0] * mean[0] + n[1] * mean[1] + n[2] * mean[2] < -1e-12) wrong += 1;
    }
  }
  return wrong;
}

/** Defaults with every parameter at its least and most, and every choice. */
function variants(kind: string) {
  const { params } = getElementDefinition(kind)!;
  return [
    {},
    Object.fromEntries(params.map(({ key, min }) => [key, min])),
    Object.fromEntries(params.map(({ key, max }) => [key, max])),
    ...params.flatMap(({ key, options }) => (options ?? []).map(({ value }) => ({ [key]: value }))),
  ] as Array<Record<string, number>>;
}

describe.each(["window", "door", "garage-door", "passage"])("%s", (kind) => {
  it.each(variants(kind).map((params) => [JSON.stringify(params), params] as const))("is whole and stays in its place with %s", (_name, params) => {
    const { own, element } = place(kind, params, { elevation: kind === "window" ? 0.3 : 0 });
    expect(faults(own)).toBe(0);
    const definition = getElementDefinition(kind)!;
    const size = definition.size(Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)])), room);
    const { low, high } = extent(own);
    // A sill has always reached a little past the window on either side.
    const past = kind === "window" ? 0.031 : 0.001;
    expect(high[0]).toBeLessThanOrEqual(size.width / 2 + past);
    expect(low[0]).toBeGreaterThanOrEqual(-size.width / 2 - past);
    expect(high[1]).toBeLessThanOrEqual(element.elevation + size.height + 0.02);
    expect(low[1]).toBeGreaterThanOrEqual(element.elevation - 0.03);
    expect(high[2]).toBeLessThanOrEqual(-3 + size.depth + 0.001);
    // Sunlight is blocked only this far behind a wall.
    expect(low[2]).toBeGreaterThanOrEqual(-3 - 0.25);
  });
});

describe("windows", () => {
  it("leave the opening and the glass where they were", () => {
    const { openings, panes } = place("window", { width: 2, height: 1.5 }, { elevation: 0.5 });
    expect(openings).toEqual([{ wall: "north", u0: -1, u1: 1, v0: 0.5, v1: 2, window: true, through: true }]);
    expect(panes).toHaveLength(1);
    expect(panes[0].kind).toBe("window");
    for (const [, , z] of panes[0].corners) expect(z).toBeCloseTo(-3.17, 5);
    const width = panes[0].corners[1][0] - panes[0].corners[0][0];
    expect(width).toBeGreaterThan(1.9);
    expect(width).toBeLessThan(2);
  });

  it("have a sill above the floor and the floor itself at the floor", () => {
    expect(place("window", {}, { elevation: 0.4 }).part("sill")).toBeDefined();
    const low = place("window", {}, { elevation: 0 });
    expect(low.part("sill")).toBeUndefined();
    expect(low.part("threshold")?.finish).toBe("oak-wide-plank");
  });

  it("open on the side asked for, if a pane is of a size that opens", () => {
    const handle = (params: Record<string, number>) => place("window", { width: 2.4, height: 1.6, columns: 3, ...params }, { elevation: 0.6 }).part("handle");
    const middle = (mesh?: SceneMesh) => (mesh ? extent([mesh]).low[0] : 0);
    expect(middle(handle({ opens: 1 }))).toBeLessThan(-0.3);
    expect(middle(handle({ opens: 2 }))).toBeGreaterThan(1);
    expect(handle({ opens: 0 })).toBeUndefined();
    expect(handle({ columns: 8 })).toBeUndefined();
  });

  it("stay within their corners", () => {
    expect(corners(place("window", {}, { elevation: 0.4 }).own)).toBeLessThan(1800);
    expect(corners(place("window", { columns: 3, rows: 4 }, { elevation: 0.4 }).own)).toBeLessThan(2500);
    expect(corners(place("window", { width: 7, height: 3.6, columns: 8, rows: 6 }).own)).toBeLessThan(9000);
  });
});

describe("garage doors", () => {
  it("hang in front of the wall and its baseboard, without a hole behind them", () => {
    const { own, openings, part } = place("garage-door");
    expect(openings).toHaveLength(0);
    // The leaf and what holds it stay off the 14 mm of the baseboard, up to its top.
    const low = own.flatMap(({ positions }) => Array.from({ length: positions.length / 3 }, (_, i) => [positions[i * 3 + 1], positions[i * 3 + 2] + 3])).filter(([y]) => y < 0.121);
    expect(Math.min(...low.map(([, z]) => z))).toBeGreaterThan(0.0145);
    // Wider and higher than the opening it closes: 16 by 7 feet.
    const { low: from, high: to } = extent([part("leaf")!]);
    expect(to[0] - from[0]).toBeGreaterThan(4.88);
    expect(to[1]).toBeGreaterThan(2.134);
    expect(extent(own).low[1]).toBeCloseTo(0, 5);
  });

  it("have springs above them where the ceiling leaves room for that", () => {
    expect(place("garage-door", { height: 2.1 }).part("springs")).toBeDefined();
    const below = { ...room, height: 2.4 };
    const element: Element = { id: "e1", kind: "garage-door", name: "", wall: "north", along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: { height: 2.1 }, finishes: {} };
    const { meshes } = buildScene({ room: below, elements: [element] });
    expect(meshes.some(({ id }) => id === "e1/springs")).toBe(false);
    expect(extent(meshes.filter(({ owner }) => owner.kind === "element")).high[1]).toBeLessThan(2.4);
  });

  it("stay within their corners", () => {
    expect(corners(place("garage-door").own)).toBeLessThan(9000);
    expect(corners(place("garage-door", { width: 6.1, height: 3.4 }).own)).toBeLessThan(16000);
  });
});

describe("open passages", () => {
  it("that lead nowhere are a niche with a floor, not a hole into the garden", () => {
    const { openings, part } = place("passage", { width: 1, height: 2.1 });
    expect(openings).toEqual([{ wall: "north", u0: -0.5, u1: 0.5, v0: 0, v1: 2.1, window: false }]);
    const floor = part("threshold")!;
    expect(floor.finish).toBe("oak-wide-plank");
    const { low, high } = extent([floor]);
    const back = extent([part("lining")!]).low[2];
    expect([low[0], high[0]]).toEqual([-0.5, 0.5]);
    expect(high[2]).toBeGreaterThanOrEqual(-3);
    expect(low[2]).toBeCloseTo(back, 3);
  });
});

describe("doors", () => {
  it("cut the wall, so that the baseboard ends at them", () => {
    const { openings, meshes } = place("door", { width: 1, height: 2.2 });
    expect(openings).toHaveLength(1);
    expect(openings[0].window).toBe(false);
    const board = meshes.find(({ id }) => id === "room/north-baseboard")!;
    for (let i = 0; i < board.positions.length; i += 3) expect(Math.abs(board.positions[i])).toBeGreaterThan(0.5);
  });

  it("have two leaves above the width of one", () => {
    const levers = (width: number) => extent([place("door", { width }).part("hardware")!]);
    // One lock side on a single leaf; hinges on both sides of a pair.
    expect(levers(1).high[0]).toBeLessThan(0.52);
    const pair = levers(1.8);
    expect(pair.low[0] + pair.high[0]).toBeCloseTo(0, 2);
  });

  it("hide their hinges in a frame with a shadow gap", () => {
    const reach = (trim: number) => extent([place("door", { width: 1, trim }).part("hardware")!]).low[0];
    expect(reach(0)).toBeLessThan(-0.49);
    expect(reach(1)).toBeGreaterThan(0);
  });

  it("stay within their corners", () => {
    expect(corners(place("door").own)).toBeLessThan(2800);
    expect(corners(place("door", { panels: 3 }).own)).toBeLessThan(3000);
  });
});
