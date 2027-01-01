import { describe, expect, it } from "vitest";
import type { Vec3 } from "../model/types";
import { FINISHES, getFinish, rowsOf, TEXTURE_DATA } from "./finishes";
import { MeshBuilder, roundCorners, roundedRectangle, turned, type BoxFace, type BoxOptions, type MeshData, type TextureRows } from "./meshBuilder";

type Corner = { p: Vec3; n: Vec3; uv: [number, number] };

function triangles({ positions, normals, uvs, indices }: MeshData): Corner[][] {
  const corner = (i: number): Corner => ({
    p: [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]],
    n: [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]],
    uv: [uvs[i * 2], uvs[i * 2 + 1]],
  });
  return Array.from({ length: indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => corner(indices[t * 3 + k])));
}

const cross = (a: number[], b: number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: number[], b: number[]) => a.map((value, k) => value - b[k]);
const areaOf = ([a, b, c]: Corner[]) => Math.hypot(...cross(minus(b.p, a.p), minus(c.p, a.p))) / 2;

/** Direction in the room along which the texture's v grows. */
function grainOf([a, b, c]: Corner[]): Vec3 {
  const [e, f] = [minus(b.p, a.p), minus(c.p, a.p)];
  const [s, t] = [minus(b.uv, a.uv), minus(c.uv, a.uv)];
  const k = s[0] * t[1] - t[0] * s[1];
  return e.map((value, axis) => (f[axis] * s[0] - value * t[0]) / k) as Vec3;
}

const flatOnly = (all: Corner[][]) => all.filter((corners) => corners.every(({ n }) => n[0] === corners[0].n[0] && n[1] === corners[0].n[1] && n[2] === corners[0].n[2]));

describe("wood grain", () => {
  it("runs the way a box asks for, on every face it can", () => {
    for (const [axis, grain] of (["x", "y", "z"] as const).entries()) {
      const box = new MeshBuilder(undefined, { seed: "a" }).box([0, 0, 0], [0.9, 0.7, 0.3], { grain }).build();
      for (const corners of flatOnly(triangles(box))) {
        // The two ends across the grain show end grain; nothing to check there.
        if (Math.abs(corners[0].n[axis]) > 0.5) continue;
        expect(Math.abs(grainOf(corners)[axis])).toBeCloseTo(1, 4);
      }
    }
  });

  it("runs on from door to door in one plane, and starts afresh elsewhere", () => {
    const at = (min: Vec3, max: Vec3, seed: string) => {
      const front = flatOnly(triangles(new MeshBuilder(undefined, { seed }).box(min, max, { grain: "y" }).build())).filter(([{ n }]) => n[2] > 0.9);
      const { p, uv } = front[0][0];
      return [uv[0] - p[0], uv[1] - p[1]];
    };
    const door = at([0, 0, 0.5], [0.5, 0.7, 0.52], "a");
    const next = at([0.503, 0, 0.5], [1, 0.4, 0.52], "a");
    const behind = at([0, 0, 0.2], [0.5, 0.7, 0.22], "a");
    const other = at([0, 0, 0.5], [0.5, 0.7, 0.52], "b");
    for (const k of [0, 1]) expect(next[k]).toBeCloseTo(door[k], 4);
    expect(Math.abs(behind[0] - door[0])).toBeGreaterThan(0.01);
    expect(Math.abs(other[0] - door[0])).toBeGreaterThan(0.01);
  });
});

describe("eased edges", () => {
  const min: Vec3 = [-0.4, 0.1, -0.2];
  const max: Vec3 = [0.5, 0.8, 0.3];
  const build = (options: BoxOptions) => new MeshBuilder().box(min, max, { step: 0.1, ...options });

  it("need no extra points to light", () => {
    const square = build({});
    const eased = build({ bevel: 0.0012 });
    expect(eased.vertexCount).toBe(square.vertexCount);
    expect(eased.build().indices.length).toBeGreaterThan(square.build().indices.length);
  });

  it.each([
    ["eased", 0.0012],
    ["rounded", 0.02],
  ])("leave a closed box when %s", (_, bevel) => {
    const all = triangles(build({ bevel }).build());
    // Every edge of a closed shape is used once in each direction.
    const key = ({ p }: Corner) => p.map((value) => Math.round(value * 1e5)).join(",");
    const edges = new Map<string, number>();
    for (const corners of all) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const [from, to] = [key(corners[a]), key(corners[b])];
        if (from === to) continue;
        edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1);
      }
    }
    // The grid of a rounded edge is coarser than that of the faces, so only its corners are checked by volume.
    if (bevel < 0.006) for (const [edge] of edges) expect(edges.get(edge.split(">").reverse().join(">"))).toBe(1);
    const volume = all.reduce((sum, [a, b, c]) => sum + (a.p[0] * cross(b.p, c.p)[0] + a.p[1] * cross(b.p, c.p)[1] + a.p[2] * cross(b.p, c.p)[2]) / 6, 0);
    expect(volume).toBeGreaterThan(0.9 * 0.7 * 0.5 - 0.0015);
    expect(volume).toBeLessThan(0.9 * 0.7 * 0.5);
  });

  it("stay square where a face is left out", () => {
    const faces: BoxFace[] = ["+x", "-x", "+y", "-y", "+z", "-z"];
    for (const gone of faces) {
      const all = triangles(build({ bevel: 0.002, skip: [gone] }).build());
      const axis = "xyz".indexOf(gone[1]);
      const side = gone[0] === "+" ? 1 : -1;
      // Nothing faces the way of the missing side, and the neighbors reach all the way to it.
      expect(all.every((corners) => corners.every(({ n }) => n[axis] * side < 0.5))).toBe(true);
      const reach = Math.max(...all.flat().map(({ p }) => p[axis] * side));
      expect(reach).toBeCloseTo((side > 0 ? max : min)[axis] * side, 6);
      for (const [a, b, c] of all) {
        const n = cross(minus(b.p, a.p), minus(c.p, a.p));
        const mean = [0, 1, 2].map((k) => a.n[k] + b.n[k] + c.n[k]);
        expect(n[0] * mean[0] + n[1] * mean[1] + n[2] * mean[2]).toBeGreaterThan(0);
      }
    }
  });
});

describe("floors and stonework laid piece by piece", () => {
  const laid = FINISHES.filter(({ id }) => rowsOf(id)).map(({ id }) => id);
  const floor = (rows: TextureRows, w: number, d: number, options = {}) =>
    new MeshBuilder(undefined, { seed: "floor", rows }).quad([0, 0, d], [w, 0, 0], [0, 0, -d], { step: 0.05, ...options }).build();

  it("knows the boards and stones of the textures that have them", () => {
    expect(laid).toEqual(expect.arrayContaining(["oak-wide-plank", "dark-oak-plank", "limestone"]));
    for (const id of laid) {
      const { joints, ends, tile } = rowsOf(id)!;
      expect(tile).toBe(TEXTURE_DATA[getFinish(id).texture!].tileMeters);
      expect(ends).toHaveLength(joints.length);
      for (const list of [joints, ...ends]) {
        expect([...list].sort((a, b) => a - b)).toEqual(list);
        expect(list.every((value) => value >= 0 && value < 1)).toBe(true);
      }
    }
  });

  it.each(laid)("covers the floor exactly once with %s", (id) => {
    const rows = rowsOf(id)!;
    for (const options of [{}, { turnGrain: true }, { holes: [{ u0: 0.7, u1: 1.9, v0: 0.5, v1: 1.6 }] }]) {
      const all = triangles(floor(rows, 3.3, 2.9, options));
      const open = "holes" in options ? 1.2 * 1.1 : 0;
      expect(all.reduce((sum, corners) => sum + areaOf(corners), 0)).toBeCloseTo(3.3 * 2.9 - open, 3);
      expect(all.every(([{ p }]) => p[0] >= -1e-6 && p[0] <= 3.3 + 1e-6 && p[2] >= -1e-6 && p[2] <= 2.9 + 1e-6)).toBe(true);
    }
  });

  it.each(laid)("leaves no gaps between the pieces of %s: none has a corner where its neighbor has only an edge", (id) => {
    const bay: Array<[number, number]> = [[0.1, 0.1], [3.1, 0.1], [3.1, 1.7], [2.2, 2.8], [0.1, 2.8]];
    for (const options of [{}, { turnGrain: true }, { step: Infinity }, { holes: [{ u0: 0.7, u1: 1.9, v0: 0.5, v1: 1.6 }] }, { inside: [bay] }]) {
      const all = triangles(floor(rowsOf(id)!, 3.3, 2.9, { step: 0.2, ...options }));
      const corners = [...new Map(all.flat().map(({ p }) => [p.map((value) => value.toFixed(5)).join(), p])).values()];
      const between = (a: Vec3, b: Vec3) =>
        corners.filter((p) => {
          const [along, to] = [minus(b, a), minus(p, a)];
          const length = Math.hypot(...along);
          const share = (to[0] * along[0] + to[2] * along[2]) / length;
          return share > 2e-5 && share < length - 2e-5 && Math.abs(to[0] * along[2] - to[2] * along[0]) / length < 1e-5;
        });
      expect(all.flatMap((three) => three.flatMap(({ p }, i) => between(p, three[(i + 1) % 3].p)))).toEqual([]);
    }
  });

  it.each(laid)("never shows a joint of %s in the middle of a piece", (id) => {
    const rows = rowsOf(id)!;
    const { tile, joints, ends } = rows;
    const inside = (list: number[], from: number, to: number) => {
      // Both ends of the stretch have to lie between the same two joints.
      const shift = Math.floor(from + 1e-4 - list[0]);
      const place = list.filter((value) => value + shift <= from + 1e-4).length - 1;
      const next = place + 1 < list.length ? list[place + 1] : list[0] + 1;
      return to <= next + shift + 1e-4 ? place : -1;
    };
    for (const corners of triangles(floor(rows, 4.1, 3.7))) {
      const at = (axis: number) => corners.map(({ uv }) => uv[axis] / tile);
      const [across, along] = rows.across === "u" ? [at(0), at(1)] : [at(1), at(0)];
      const row = inside(joints, Math.min(...across), Math.max(...across));
      expect(row).toBeGreaterThanOrEqual(0);
      expect(inside(ends[row], Math.min(...along), Math.max(...along))).toBeGreaterThanOrEqual(0);
    }
  });

  it("mixes the boards instead of repeating the picture, and keeps them when the room grows", () => {
    const rows = rowsOf("oak-wide-plank")!;
    const look = (mesh: MeshData) => {
      const seen = new Map<string, string>();
      for (const corners of triangles(mesh)) {
        for (const { p, uv } of corners) seen.set(`${p[0].toFixed(3)},${p[2].toFixed(3)}`, uv.map((value) => (value % rows.tile).toFixed(2)).join());
      }
      return seen;
    };
    const small = look(new MeshBuilder(undefined, { seed: "floor", rows }).quad([0, 0, 0], [3.4, 0, 0], [0, 0, -3.4], { step: Infinity }).build());
    const large = look(new MeshBuilder(undefined, { seed: "floor", rows }).quad([0, 0, 0], [5.1, 0, 0], [0, 0, -3.4], { step: Infinity }).build());
    let same = 0;
    for (const [place, uv] of small) if (large.get(place) === uv) same += 1;
    // Corners shared by two boards can show either of them.
    expect(same / small.size).toBeGreaterThan(0.6);
    expect(new Set(small.values()).size).toBeGreaterThan(small.size * 0.5);
  });
});

/** What a closed shape holds; negative when it is inside out. */
const volumeOf = (mesh: MeshData) => triangles(mesh).reduce((sum, [a, b, c]) => sum + (a.p[0] * cross(b.p, c.p)[0] + a.p[1] * cross(b.p, c.p)[1] + a.p[2] * cross(b.p, c.p)[2]) / 6, 0);

/** Shading and shape agree on which side is out. */
function facesOut(mesh: MeshData) {
  return triangles(mesh)
    .filter((corners) => areaOf(corners) > 1e-9)
    .every(([a, b, c]) => {
      const face = cross(minus(b.p, a.p), minus(c.p, a.p));
      return [a, b, c].every(({ n }) => n[0] * face[0] + n[1] * face[1] + n[2] * face[2] > 0);
    });
}

describe("bars and pipes", () => {
  it("follow a path in space, round and closed at the ends", () => {
    const path = roundCorners([[0, 0, 0], [0, 0.3, 0], [0.2, 0.3, 0], [0.2, 0.3, 0.2]], 0.05, 8);
    const pipe = new MeshBuilder().tube(path, 0.01, { segments: 48 }).build();
    const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(...minus(p, path[i])), 0);
    // 48 sides hold a little less than a circle does.
    expect(volumeOf(pipe) / (Math.PI * 0.01 ** 2 * length)).toBeCloseTo(0.997, 2);
    expect(facesOut(pipe)).toBe(true);
  });

  it("close into a ring without a seam", () => {
    const ring = Array.from({ length: 64 }, (_, i): Vec3 => [Math.cos((i / 32) * Math.PI) * 0.08, 0.5, Math.sin((i / 32) * Math.PI) * 0.08]);
    const mesh = new MeshBuilder().tube(ring, 0.006, { segments: 32, closed: true }).build();
    expect(volumeOf(mesh)).toBeCloseTo(2 * Math.PI ** 2 * 0.08 * 0.006 ** 2, 6);
    expect(facesOut(mesh)).toBe(true);
    // The first point given once more at the end changes nothing.
    expect(new MeshBuilder().tube([...ring, ring[0]], 0.006, { segments: 32, closed: true }).build().positions).toEqual(mesh.positions);
  });

  it("round corners off by a radius, less where there is no room for it", () => {
    const rounded = roundCorners([[0, 0, 0], [1, 0, 0], [1, 1, 0]], 0.2, 10);
    for (const p of rounded.slice(1, -1)) expect(Math.hypot(p[0] - 0.8, p[1] - 0.2)).toBeCloseTo(0.2, 9);
    expect(rounded[1]).toEqual([expect.closeTo(0.8), expect.closeTo(0), 0]);
    const tight = roundCorners([[0, 0, 0], [0.1, 0, 0], [0.1, 1, 0]], 0.2, 4);
    expect(tight[1][0]).toBeCloseTo(0.05, 9);
    expect(roundCorners([[0, 0, 0], [1, 0, 0], [2, 0, 0]], 0.2)).toEqual([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  });
});

describe("plates", () => {
  it("face out all round, with and without a slanted edge", () => {
    const outline = roundedRectangle(0.07, 0.115, 0.004);
    for (const bevel of [0, 0.001]) {
      const plate = new MeshBuilder().slab(outline, 0, 0.005, { bevel, back: true }).build();
      expect(facesOut(plate)).toBe(true);
      expect(volumeOf(plate)).toBeCloseTo((0.07 * 0.115 - (4 - Math.PI) * 0.004 ** 2) * 0.005, 6);
    }
  });

  it("keep sharp corners sharp", () => {
    const plate = new MeshBuilder().slab([[-1, -1], [1, -1], [1, 1], [-1, 1]], 0, 0.5, { bevel: 0 }).build();
    const upright = new Set<string>();
    for (let i = 0; i < plate.normals.length; i += 3) upright.add(Array.from(plate.normals.slice(i, i + 3), (v) => Math.round(v * 1000) / 1000 + 0).join());
    expect([...upright].sort()).toEqual(["-1,0,0", "0,-1,0", "0,0,1", "0,1,0", "1,0,0"].sort());
  });
});

describe("drawing on at an angle", () => {
  it("puts the same shape somewhere else in the same mesh", () => {
    const builder = new MeshBuilder({ origin: [2, 0, 0], x: [0, 0, 1], y: [0, 1, 0], z: [-1, 0, 0] });
    builder.placed(turned([0.5, 1, 0.1], "x", 90)).cylinder([0, 0, 0], 0.02, 0.05, { segments: 24 });
    const { positions } = builder.build();
    // A quarter turn around x: what stood upright now sticks out of the wall, which looks toward -x.
    const xs = [...positions].filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(1.85, 5);
    expect(Math.max(...xs)).toBeCloseTo(1.9, 5);
    expect(facesOut(builder.build())).toBe(true);
    expect(volumeOf(builder.build())).toBeGreaterThan(0);
  });

  it("turns around each axis the way its name says", () => {
    expect(turned([0, 0, 0], "x", 90).y).toEqual([0, expect.closeTo(0), 1]);
    expect(turned([0, 0, 0], "y", 90).x).toEqual([expect.closeTo(0), 0, -1]);
    expect(turned([0, 0, 0], "z", 90).x).toEqual([expect.closeTo(0), 1, 0]);
  });
});

it("lays a weave on cloth at its real size", () => {
  const cloth = new MeshBuilder().surface(4, 2, (u, v) => [u * 0.5, 0.1 * Math.sin(u * 3), -v * 0.3], [0.52, 0.3]).build();
  expect(cloth.uvs.slice(0, 2)).toEqual(new Float32Array([0, 0]));
  expect([...cloth.uvs.slice(-2)]).toEqual([expect.closeTo(0.52), expect.closeTo(0.3)]);
});
