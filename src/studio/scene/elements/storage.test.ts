import { describe, expect, it } from "vitest";
import type { Element, Room, Vec3 } from "../../model/types";
import { getFinish } from "../finishes";
import type { MeshData } from "../meshBuilder";
import type { SceneMesh } from "../types";
import { ElementBuilder, LENS, paramValue } from "./builder";
import { MILLWORK } from "./storage";
import { flickering } from "./testElement";

const ROOM: Room = {
  width: 9.6,
  depth: 9.6,
  height: 3.7,
  ceiling: { type: "flat" },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: false,
};

/** Built on the north wall: x stays x, y stays y, and the wall is at z = -4.8. */
function build(kind: string, params: Record<string, number> = {}, id = "e1") {
  const definition = MILLWORK.find((item) => item.kind === kind)!;
  const element: Element = { id, kind, name: kind, wall: "north", along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params, finishes: {} };
  const builder = new ElementBuilder(ROOM, element, definition);
  definition.build(builder);
  const values = Object.fromEntries(definition.params.map((spec) => [spec.key, paramValue(definition, element, spec.key)]));
  return { meshes: builder.build(), slots: builder.slots, size: definition.size(values, ROOM), definition };
}

const corners = (meshes: MeshData[]) => meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
const parts = (kind: string, params: Record<string, number>, id?: string) => build(kind, params, id).meshes.map((mesh) => mesh.id.split("/")[1]);

/** Lowest and highest point, with z measured from the wall. */
function bounds(meshes: MeshData[]): [Vec3, Vec3] {
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of meshes) {
    for (let i = 0; i < positions.length; i += 1) {
      const value = positions[i] + (i % 3 === 2 ? ROOM.depth / 2 : 0);
      low[i % 3] = Math.min(low[i % 3], value);
      high[i % 3] = Math.max(high[i % 3], value);
    }
  }
  return [low, high];
}

/** Triangles without an area, or that face away from their own shading. */
function wrongTriangles({ positions, normals, indices }: MeshData) {
  let wrong = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const [u, v] = [b, c].map((to) => [0, 1, 2].map((k) => positions[to + k] - positions[a + k]));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const along = [0, 1, 2].reduce((sum, k) => sum + n[k] * (normals[a + k] + normals[b + k] + normals[c + k]), 0);
    if (!(Math.hypot(...n) > 1e-10) || !(along > 0)) wrong += 1;
  }
  return wrong;
}

const extremes = (kind: string): Array<Record<string, number>> => {
  const { params } = MILLWORK.find((item) => item.kind === kind)!;
  const all = (end: "min" | "max") => Object.fromEntries(params.map((spec) => [spec.key, spec[end]]));
  return [{}, all("max"), all("min"), { ...all("min"), decor: 1 }, { ...all("max"), decor: 1 }];
};

/** Distance along a ray to the first face it meets. */
function clear(meshes: MeshData[], [ox, oy, oz]: Vec3, [dx, dy, dz]: Vec3) {
  let nearest = Infinity;
  for (const { positions, indices } of meshes) {
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => indices[t + k] * 3);
      const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
      const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
      const [px, py, pz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx];
      const determinant = ux * px + uy * py + uz * pz;
      if (Math.abs(determinant) < 1e-12) continue;
      const [sx, sy, sz] = [ox - positions[a], oy - positions[a + 1], oz - positions[a + 2]];
      const s = (sx * px + sy * py + sz * pz) / determinant;
      const [qx, qy, qz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux];
      const r = (dx * qx + dy * qy + dz * qz) / determinant;
      const distance = (vx * qx + vy * qy + vz * qz) / determinant;
      if (s >= 0 && r >= 0 && s + r <= 1 && distance > 1e-5) nearest = Math.min(nearest, distance);
    }
  }
  return nearest;
}

describe.each(MILLWORK.map((definition) => definition.kind))("%s", (kind) => {
  it("stays inside its size and faces outward, however large or small", () => {
    for (const params of extremes(kind)) {
      const { meshes, size } = build(kind, params);
      const [low, high] = bounds(meshes);
      // Faces may stand out by a millimetre or two where they would touch others; pulls a little more.
      const slack = 0.004;
      expect(low[0]).toBeGreaterThan(-size.width / 2 - slack);
      expect(high[0]).toBeLessThan(size.width / 2 + slack);
      expect(low[1]).toBeGreaterThan(-slack);
      expect(high[1]).toBeLessThan(size.height + slack);
      expect(high[2]).toBeLessThan(size.depth + slack);
      if (kind !== "niche") expect(low[2]).toBeGreaterThan(-slack);
      for (const mesh of meshes) {
        expect(wrongTriangles(mesh), `${mesh.id} with ${JSON.stringify(params)}`).toBe(0);
        expect(getFinish(mesh.finish).id).toBe(mesh.finish);
      }
    }
  });

  it("looks the same every time, and different from its neighbor", () => {
    const [once, again, other] = ["e1", "e1", "e2"].map((id) => build(kind, {}, id).meshes);
    expect(once.map((mesh) => mesh.positions)).toEqual(again.map((mesh) => mesh.positions));
    expect(once.map((mesh) => mesh.positions)).not.toEqual(other.map((mesh) => mesh.positions));
  });

  it("lets every light shine", () => {
    const { meshes, slots } = build(kind, { decor: 0 });
    for (const { id, start, end, normal } of slots) {
      const middle = start.map((value, k) => value * 0.6 + end[k] * 0.4 + normal[k] * 0.001) as Vec3;
      expect(clear(meshes, middle, normal), id).toBeGreaterThan(0.045);
    }
  });
});

describe("at the ends of the settings", () => {
  it.each([
    ["bookcase", { height: 0.8 }],
    ["bookcase", { height: 0.8, base: 1 }],
    ["bookcase", { height: 0.8, base: 0.89, shelves: 9 }],
    ["bookcase", { height: 0.8, base: 0, shelves: 9 }],
    ["bookcase", { height: 1.3, base: 1, shelves: 9, decor: 0 }],
    ["niche", { width: 4, height: 0.25, depth: 0.6, shelves: 8, decor: 0 }],
    ["niche", { height: 0.5, shelves: 8 }],
  ])("the shelves of a %s with %o lie clear of each other and inside it", (kind, params: Record<string, number>) => {
    const { meshes, size } = build(kind, params);
    expect(flickering(meshes as SceneMesh[])).toEqual([]);
    expect(bounds(meshes)[1][1]).toBeLessThan(size.height + 0.001);
    for (const mesh of meshes) expect(wrongTriangles(mesh), mesh.id).toBe(0);
  });

  it("a bookcase of usual height has every shelf that was asked for", () => {
    const shelves = ({ height, base, count }: Record<string, number>) => build("bookcase", { height, base, shelves: count, bays: 1, decor: 0 }).slots.filter(({ id }) => id.includes("-shelf")).length;
    for (const height of [2, 2.44, 3.6]) expect(shelves({ height, base: 0.6, count: 9 })).toBe(9);
    expect(shelves({ height: 1.2, base: 0, count: 6 })).toBe(6);
  });

  it("clothes and shoes stay between the back and the front of a closet, however shallow", () => {
    for (const depth of [0.35, 0.4, 0.45, 0.5, 0.6]) {
      for (const id of ["e1", "e2", "e3", "e4"]) {
        const clothes = build("closet", { depth, width: 4, bays: 6 }, id).meshes.filter((mesh) => /clothes|hangers|leather/.test(mesh.id));
        expect(clothes.length).toBeGreaterThan(3);
        const [low, high] = bounds(clothes);
        expect(low[2], `${id} at ${depth}`).toBeGreaterThan(0.019);
        expect(high[2], `${id} at ${depth}`).toBeLessThan(depth);
      }
    }
  });
});

describe("shelf lights", () => {
  it("keep the places that lights in saved rooms hang on", () => {
    const keys = (kind: string, params: Record<string, number>) => build(kind, params).slots.map((slot) => slot.id.slice(3));
    expect(keys("bookcase", { bays: 2, shelves: 1 })).toEqual(["toe", "bay1-shelf1", "bay1-top", "bay2-shelf1", "bay2-top", "crown"]);
    expect(keys("niche", { shelves: 1 })).toEqual(["top", "shelf-1", "bottom", "left", "right"]);
    expect(keys("floating-shelves", { count: 2 })).toEqual(["shelf-1", "shelf-2"]);
    expect(keys("closet", { bays: 3 })).toEqual(["bay1-left", "bay1-right", "bay1-top-shelf", "bay2-left", "bay2-right", "bay2-top-shelf", "bay2-mid-shelf", "bay3-left", "bay3-right", "bay3-top-shelf", "bay3-mid-shelf"]);

    const { slots } = build("bookcase", { width: 2, height: 2.4, depth: 0.35, bays: 2, shelves: 1, base: 0.6 });
    const first = slots.find((slot) => slot.id === "e1/bay1-shelf1")!;
    const place = [first.start[0], first.start[1], first.start[2] + ROOM.depth / 2, first.end[0]];
    [-0.97, 1.462, 0.318, -0.017].forEach((value, k) => expect(place[k]).toBeCloseTo(value, 6));
  });

  it("are hidden from the front by the edge of the shelf", () => {
    const { meshes, slots } = build("bookcase", { decor: 0 });
    const light = slots.find((slot) => slot.id === "e1/bay2-shelf2")!;
    // The middle of the channel, half as high as the lens hangs below the shelf.
    const channel: Vec3 = [(light.start[0] + light.end[0]) / 2, light.start[1] + LENS / 2, light.start[2]];
    expect(clear(meshes, channel, [0, 0, 1])).toBeLessThan(0.03);
    // Room for a channel 24 mm wide and as deep as the space above the lens.
    expect(clear(meshes, channel, [0, 0, 1])).toBeGreaterThan(0.012);
  });
});

describe("what is on the shelves", () => {
  it("can be left out", () => {
    for (const { kind } of MILLWORK) {
      const names = parts(kind, { decor: 0 });
      expect(names.filter((name) => /decor|books|clothes|leather|towels|leaves/.test(name))).toEqual([]);
    }
  });

  it("suits a bath when asked to", () => {
    const params = { width: 1.2, height: 0.42, depth: 0.12, shelves: 0 };
    const bath = parts("niche", { ...params, decor: 2 });
    expect(bath).toContain("towels");
    expect(bath).toContain("decor-soap");
    expect(bath).not.toContain("books");
    expect(parts("niche", { decor: 1 })).toContain("books");
    expect(parts("niche", {})).toEqual(parts("niche", { decor: 1 }));
  });

  it("doesn't go through the back of a niche, however shallow", () => {
    const niches: Array<{ depth: number } & Record<string, number>> = [{ depth: 0.3 }, { depth: 0.1 }, { width: 1.2, height: 0.42, depth: 0.114, shelves: 0 }];
    for (const size of niches) {
      for (const decor of [1, 2]) {
        const things = build("niche", { ...size, decor }).meshes.filter((mesh) => !mesh.id.endsWith("/inside"));
        const [low, high] = bounds(things);
        expect(low[2]).toBeGreaterThan(-size.depth - 1e-4);
        expect(high[2]).toBeLessThan(0.001);
      }
    }
  });

  it("keeps to its share of the light calculation", () => {
    const great = ["shelves-left", "shelves-right"].map((id) => corners(build("bookcase", { width: 2.95, height: 2.6, depth: 0.34, bays: 3, shelves: 4, base: 0.56 }, id).meshes));
    expect(great[0] + great[1]).toBeLessThan(62000);
    const closets = [3.5, 2.9, 2.9].map((width, i) => corners(build("closet", { width, height: 2.45, depth: 0.58, bays: i === 0 ? 4 : 3 }, `closet-${i}`).meshes));
    expect(closets.reduce((sum, each) => sum + each, 0)).toBeLessThan(95000);
  });
});
