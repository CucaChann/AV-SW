import { BufferAttribute, BufferGeometry, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { sharedFaces } from "../../export/overlaps";
import { buildBvh, closestHit, HIT } from "../../light/bvh";
import type { Element, Room, Vec3 } from "../../model/types";
import { buildScene } from "../build";
import type { SceneMesh } from "../types";
import { getElementDefinition } from ".";
import { paramValue } from "./builder";

const room: Room = {
  width: 4,
  depth: 3,
  height: 4.6,
  ceiling: { type: "flat" },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
};
const NORTH = -room.depth / 2;

const place = (kind: string, params: Record<string, number> = {}, extra: Partial<Element> = {}, height = room.height) => {
  const definition = getElementDefinition(kind)!;
  const wall = definition.mount === "wall" ? "north" : null;
  const element: Element = { id: "e1", kind, name: kind, wall, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params, finishes: {}, ...extra };
  const scene = buildScene({ room: { ...room, height }, elements: [element] });
  const own = scene.meshes.filter((mesh) => mesh.owner.kind === "element");
  const size = definition.size(Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)])), room);
  return { ...scene, own, size, corners: own.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0), part: (name: string) => own.find((mesh) => mesh.id.includes(`/${name}`)) };
};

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
    Object.fromEntries(params.map(({ key, min }) => [key, key === "offset" ? 0 : min])),
    Object.fromEntries(params.map(({ key, max }) => [key, key === "offset" ? 0 : max])),
    ...params.flatMap(({ key, options, kind: type }) => (options?.map(({ value }) => value) ?? (type === "toggle" ? [0, 1] : [])).map((value) => ({ [key]: value }))),
  ] as Array<Record<string, number>>;
}

const KINDS = ["fireplace", "feature-panel", "art", "display", "stair", "plinth"];

describe.each(KINDS)("%s", (kind) => {
  it.each(variants(kind).map((params) => [JSON.stringify(params), params] as const))("is whole and within its size with %s", (_name, params) => {
    const { own, size } = place(kind, params);
    expect(faults(own)).toBe(0);
    const { low, high } = extent(own);
    const flat = getElementDefinition(kind)!.mount === "wall";
    // A picture that hangs a hair askew reaches past its size by as much; a stair starts with the nose of its first tread.
    const slack = kind === "stair" ? 0.06 : 0.008;
    expect(high[0]).toBeLessThanOrEqual(size.width / 2 + slack);
    expect(low[0]).toBeGreaterThanOrEqual(-size.width / 2 - slack);
    expect(high[1]).toBeLessThanOrEqual(size.height + 0.008);
    expect(low[1]).toBeGreaterThanOrEqual(-0.008);
    // The hearth has always come out further than the fireplace itself.
    const depth = size.depth + (kind === "fireplace" ? 0.341 : 0.001);
    expect(high[2]).toBeLessThanOrEqual(flat ? NORTH + depth : depth / 2);
    expect(low[2]).toBeGreaterThanOrEqual(flat ? NORTH - 0.0001 : -depth / 2);
  });
});

/** Everything of a scene, for rays to hit. */
function solid(meshes: SceneMesh[]) {
  const positions = new Float32Array(meshes.reduce((sum, mesh) => sum + mesh.positions.length, 0));
  const indices: number[] = [];
  let offset = 0;
  for (const mesh of meshes) {
    positions.set(mesh.positions, offset);
    for (const index of mesh.indices) indices.push(index + offset / 3);
    offset += mesh.positions.length;
  }
  return buildBvh(positions, new Uint32Array(indices));
}

/** The nearest thing in front of the lens of a strip in this slot, over its length. */
function clearance({ meshes, slots }: ReturnType<typeof place>, id: string) {
  const slot = slots.find((item) => item.id === `e1/${id}`)!;
  const bvh = solid(meshes);
  let nearest = Infinity;
  for (let i = 0; i <= 20; i += 1) {
    const from = slot.start.map((value, k) => value + ((slot.end[k] - value) * i) / 20 + slot.normal[k] * 0.001) as Vec3;
    if (closestHit(bvh, ...from, ...slot.normal, 10)) nearest = Math.min(nearest, HIT.distance);
  }
  return nearest;
}

describe("light slots", () => {
  const ids = (kind: string, params: Record<string, number> = {}) => place(kind, params).slots.map(({ id }) => id.split("/")[1]);

  it("keep their names, so that lights in saved rooms stay where they are", () => {
    expect(ids("fireplace")).toEqual(["burner", "hearth", "left-reveal", "right-reveal"]);
    expect(ids("feature-panel")).toEqual(["graze", "floor-graze", "halo-top", "halo-left", "halo-right"]);
    expect(ids("display", { soundbar: 1 })).toEqual(["halo-top", "halo-bottom", "halo-left", "halo-right"]);
    expect(ids("stair", { risers: 3 })).toEqual(["tread-1", "tread-2", "tread-3"]);
  });

  it("light no gap over a feature wall that goes up to the ceiling", () => {
    const { slots } = place("feature-panel", {}, {}, 2.7);
    expect(slots.map(({ id }) => id.split("/")[1])).toEqual(["graze", "floor-graze", "halo-left", "halo-right"]);
    for (const { start, end } of slots) expect(Math.max(start[1], end[1])).toBeLessThanOrEqual(2.7);
  });

  it.each([
    ["fireplace", "burner", { media: 0 }, 0.35],
    ["fireplace", "burner", { media: 1 }, 0.35],
    ["fireplace", "burner", { media: 2 }, 0.35],
    ["fireplace", "hearth", {}, 0.2],
    ["stair", "tread-1", {}, 0.1],
    ["stair", "tread-5", {}, 0.1],
    ["display", "halo-top", {}, 0.5],
  ] as Array<[string, string, Record<string, number>, number]>)("leave the light of a %s free at its %s %o", (kind, slot, params, least) => {
    expect(clearance(place(kind, params), slot)).toBeGreaterThan(least);
  });

  it("have room for the flame along the whole burner, also with logs", () => {
    const scene = place("fireplace", { media: 2 });
    const { start, end } = scene.slots.find(({ id }) => id === "e1/burner")!;
    const { positions } = scene.part("logs")!;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i] < start[0] || positions[i] > end[0]) continue;
      expect(Math.abs(positions[i + 2] - start[2])).toBeGreaterThan(0.015);
    }
  });
});

describe("pictures", () => {
  const tilt = (id: string) => {
    const { positions } = place("art", {}, { id }).part("frame")!;
    let highest = 0;
    for (let i = 0; i < positions.length; i += 3) if (positions[i + 1] > positions[highest + 1]) highest = i;
    return positions[highest + 1] - place("art").size.height;
  };

  it("hang almost straight, each in its own way", () => {
    expect(tilt("a")).toBe(tilt("a"));
    expect(new Set(["a", "b", "c"].map(tilt)).size).toBe(3);
    // At the corner of a picture 1.2 m wide, a quarter of a degree is under 3 mm.
    for (const id of ["a", "b", "c", "d"]) expect(Math.abs(tilt(id))).toBeLessThan(0.003);
  });

  it("have glass over paper only", () => {
    expect(place("art").panes).toHaveLength(0);
    expect(place("art", { mounting: 1 }).panes.map(({ kind }) => kind)).toEqual(["glass"]);
    expect(place("art", { mounting: 1, frame: 0 }).panes).toHaveLength(0);
  });
});

describe("stairs", () => {
  it("keep the height of every tread, for what stands on them", () => {
    const { positions, normals } = place("stair", { risers: 4, rise: 0.17, run: 0.28 }).part("treads")!;
    const tops = new Set<number>();
    for (let i = 0; i < positions.length; i += 3) if (normals[i + 1] > 0.999) tops.add(Math.round(positions[i + 1] * 1000));
    expect([...tops].sort((a, b) => a - b)).toEqual([170, 340, 510, 680]);
  });

  it("have a back and a bottom, or the wall and the floor would be lit by the treads and shine out below", () => {
    const [rise, run, risers] = [0.17, 0.28, 9];
    const bvh = solid(place("stair", { rise, run, risers }).own);
    for (let i = 0; i <= 24; i += 1) {
      const x = -0.9 + (i * 2.1) / 24;
      // Halfway between the underside of the flight and the inner corners of its steps.
      const y = (rise / run) * (x + (risers * run) / 2) - 0.08;
      expect(closestHit(bvh, x, y, NORTH + 0.002, 0, 0, 1, 10)).toBe(true);
      // Before the baseboard of the room, which is there too.
      expect(HIT.distance).toBeLessThan(0.015);
    }
    for (const x of [-1.2, -1, -0.8]) {
      expect(closestHit(bvh, x, 0.001, NORTH + 0.5, 0, 1, 0, 10)).toBe(true);
      expect(HIT.distance).toBeLessThan(0.005);
    }
  });

  it("are closed where the space below them gets too low to clean", () => {
    const [rise, run, risers] = [0.17, 0.28, 9];
    const bvh = solid(place("stair", { rise, run, risers }).own);
    const [start, end] = [(-risers * run) / 2, (risers * run) / 2];
    for (const y of [0.01, 0.07, 0.13]) {
      expect(closestHit(bvh, end + 0.2, y, NORTH + 0.5, -1, 0, 0, 10)).toBe(true);
      const x = end + 0.2 - HIT.distance;
      expect(x - start).toBeGreaterThan(0.3);
      expect(x - start).toBeLessThan(0.7);
    }
    // A stair of two low steps is closed all the way.
    const low = solid(place("stair", { rise: 0.12, run: 0.36, risers: 2 }).own);
    expect(closestHit(low, 0.5, 0.05, NORTH + 0.5, -1, 0, 0, 10)).toBe(true);
    expect(HIT.distance).toBeCloseTo(0.5 - 0.36, 3);
  });

  it("carry their railing on the treads", () => {
    const { part } = place("stair", { rail: 1, risers: 6, rise: 0.17 });
    const { low, high } = extent([part("railing")!]);
    expect(low[1]).toBeCloseTo(0.17, 3);
    expect(high[1]).toBeGreaterThan(1.7);
    expect(place("stair", { rail: 2 }).panes.length).toBeGreaterThan(1);
    // A flight up to the next floor: the railing stops below the ceiling.
    const tall = place("stair", { rail: 1, risers: 18, rise: 0.2 });
    expect(extent([tall.part("railing")!]).high[1]).toBeLessThan(room.height);
  });
});

it.each([
  ["window", {}],
  ["window", { columns: 1, rows: 3, opens: 2 }],
  ["door", { panels: 2 }],
  ["door", { width: 1.8, trim: 1, handle: 1 }],
  ["fireplace", { media: 1 }],
  ["fireplace", { media: 2, hearth: 0 }],
  ["art", {}],
  ["art", { mounting: 1 }],
  ["display", { soundbar: 1 }],
  ["feature-panel", {}],
  ["stair", { rail: 1 }],
  ["stair", { rail: 2 }],
  ["plinth", {}],
] as Array<[string, Record<string, number>]>)("has no two faces of a %s with %o in one place, or they would flicker", (kind, params) => {
  const { meshes } = place(kind, params, kind === "window" || kind === "art" || kind === "display" ? { elevation: 0.7 } : {});
  const faces = meshes.map(({ id, positions, normals, indices }) => {
    const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setAttribute("normal", new BufferAttribute(normals, 3));
    const mesh = new Mesh(shape.setIndex(new BufferAttribute(indices, 1)));
    mesh.name = id;
    return mesh;
  });
  expect(sharedFaces(faces)).toEqual([]);
});

it("closes the edges of a hearth also when it is laid of small stones", () => {
  const hearth = place("fireplace", {}, { finishes: { hearth: "limestone" } }).part("hearth")!;
  const front = extent([hearth]).high[2];
  const tops = Array.from(hearth.normals.keys()).filter((i) => i % 3 === 1 && hearth.normals[i] > 0.999);
  expect(Math.max(...tops.map((i) => hearth.positions[i + 1]))).toBeCloseTo(front, 6);
});

it("leaves the top of a plinth where it was", () => {
  expect(extent([place("plinth", { height: 0.9 }).part("body")!]).high[1]).toBeCloseTo(0.9, 5);
});

it.each([
  ["fireplace", { width: 2.438, height: 3.66 }, 12000],
  ["fireplace", { width: 2.438, height: 3.66, media: 2 }, 12000],
  ["art", {}, 1900],
  ["art", { mounting: 1 }, 1900],
  ["display", { soundbar: 1 }, 800],
  ["stair", { risers: 18, rail: 1 }, 14000],
  ["feature-panel", {}, 5700],
  ["plinth", {}, 900],
] as Array<[string, Record<string, number>, number]>)("keeps a %s with %o within its corners", (kind, params, most) => {
  expect(place(kind, params).corners).toBeLessThan(most);
});
