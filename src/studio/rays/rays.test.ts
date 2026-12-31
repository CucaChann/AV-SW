import { describe, expect, it } from "vitest";
import { buildBvh, closestHit, HIT, isBlocked } from "../light/bvh";
import { createRays, type Rays } from "./rays";
import { buildRayTree } from "./tree";

/** Repeatable random numbers from 0 to 1. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Triangles of many sizes scattered through a cube, some of them flat against its sides. */
function scatter(count: number, seed = 1) {
  const next = random(seed);
  const positions = new Float32Array(count * 9);
  for (let t = 0; t < count; t += 1) {
    const size = 0.02 + next() ** 4 * 2;
    const center = [next() * 4 - 2, next() * 4 - 2, next() * 4 - 2];
    const flat = t % 5 === 0 ? Math.floor(next() * 3) : -1;
    for (let k = 0; k < 9; k += 1) positions[t * 9 + k] = k % 3 === flat ? -2 : center[k % 3] + (next() - 0.5) * size;
  }
  return { positions, indices: Uint32Array.from({ length: count * 3 }, (_, i) => i) };
}

function directions(count: number, seed: number) {
  const next = random(seed);
  return Array.from({ length: count }, (_, i) => {
    const from = [next() * 6 - 3, next() * 6 - 3, next() * 6 - 3];
    let to = [next() - 0.5, next() - 0.5, next() - 0.5];
    // Straight along an axis, where dividing by the direction gives infinity.
    if (i % 7 === 0) to = [0, 1, 2].map((axis) => (axis === i % 3 ? (i % 2 ? 1 : -1) : i % 4 < 2 ? 0 : -0));
    const length = Math.hypot(...to);
    return [...from, ...to.map((value) => value / length)] as [number, number, number, number, number, number];
  });
}

const scene = scatter(3000);
const tree = buildRayTree(scene.positions, scene.indices);
const engines: Rays[] = [createRays(tree), createRays(tree, "javascript")];

describe("casting rays", () => {
  it("has the fast version here", () => {
    expect(engines.map(({ engine }) => engine)).toEqual(["wasm", "javascript"]);
  });

  it.each(engines)("finds the same triangles as the light solver ($engine)", (rays) => {
    const plain = buildBvh(scene.positions, scene.indices);
    let hits = 0;
    for (const ray of directions(4000, 7)) {
      const expected = closestHit(plain, ...ray);
      expect(rays.closest(...ray, 1e-6, Infinity, 0)).toBe(expected);
      if (!expected) continue;
      hits += 1;
      expect(rays.hit.distance).toBeCloseTo(HIT.distance, 4);
      // Where two triangles cross, either one is right.
      if (rays.hit.triangle !== HIT.triangle) continue;
      expect(rays.hit.u).toBeCloseTo(HIT.u, 2);
      expect(rays.hit.v).toBeCloseTo(HIT.v, 2);
    }
    expect(hits).toBeGreaterThan(1500);
  });

  it.each(engines)("sees the same shadows ($engine)", (rays) => {
    const plain = buildBvh(scene.positions, scene.indices);
    const next = random(3);
    let blocked = 0;
    for (const [ox, oy, oz] of directions(4000, 11)) {
      const [x, y, z] = [next() * 4 - 2, next() * 4 - 2, next() * 4 - 2];
      const expected = isBlocked(plain, ox, oy, oz, x, y, z);
      expect(rays.blocked(ox, oy, oz, x - ox, y - oy, z - oz, 1e-5, 0.9999, 0)).toBe(expected);
      blocked += Number(expected);
    }
    expect(blocked).toBeGreaterThan(1000);
    expect(blocked).toBeLessThan(3900);
  });

  it.each(engines)("stays between the two distances ($engine)", (rays) => {
    // Three sheets, one metre apart, straight ahead.
    const positions = new Float32Array([1, 2, 3].flatMap((x) => [x, -1, -1, x, 3, -1, x, -1, 3]));
    const sheets = createRays(buildRayTree(positions, Uint32Array.from({ length: 9 }, (_, i) => i)), rays.engine === "wasm" ? "best" : "javascript");
    const from = [0, 0, 0, 1, 0, 0] as const;
    const seen = [];
    let start = 0;
    while (sheets.closest(...from, start, Infinity, 0)) {
      seen.push([sheets.hit.triangle, sheets.hit.distance]);
      start = sheets.hit.distance;
    }
    expect(seen).toEqual([[0, 1], [1, 2], [2, 3]]);
    expect(sheets.closest(...from, 0, 1, 0)).toBe(false);
    expect(sheets.blocked(...from, 2.5, 2.9, 0)).toBe(false);
    expect(sheets.blocked(...from, 2.5, 3.1, 0)).toBe(true);
  });

  it.each(["best", "javascript"] as const)("passes through what it is told to skip (%s)", (kind) => {
    const kinds = Uint16Array.from({ length: 3000 }, (_, i) => 1 << ((i % 3) * 5));
    const rays = createRays(buildRayTree(scene.positions, scene.indices, kinds), kind);
    const only = (bit: number) => {
      const chosen = Array.from({ length: 3000 }, (_, i) => i).filter((i) => kinds[i] === bit);
      return { chosen, rays: createRays(buildRayTree(scene.positions, new Uint32Array(chosen.flatMap((i) => [i * 3, i * 3 + 1, i * 3 + 2])))) };
    };
    const second = only(1 << 5);
    for (const ray of directions(1500, 23)) {
      const found = second.rays.closest(...ray, 1e-6, Infinity, 0);
      expect(rays.closest(...ray, 1e-6, Infinity, 1 | (1 << 10))).toBe(found);
      expect(rays.blocked(...ray, 1e-6, Infinity, 1 | (1 << 10))).toBe(found);
      if (found) expect(rays.hit.distance).toBeCloseTo(second.rays.hit.distance, 4);
    }
    expect(rays.closest(0, 0, 0, 1, 0, 0, 0, Infinity, 0xffff)).toBe(false);
  });

  it.each(["best", "javascript"] as const)("can be told later what each triangle is (%s)", (kind) => {
    const all = new Uint16Array(3000).fill(1);
    const rays = createRays(buildRayTree(scene.positions, scene.indices, all), kind);
    const marked = Uint16Array.from({ length: 3000 }, (_, i) => (i % 2 === 0 ? 1 : 1 | 16));
    const expected = createRays(buildRayTree(scene.positions, scene.indices, marked), kind);
    const seen = (one: Rays, ray: [number, number, number, number, number, number]) => (one.closest(...ray, 1e-6, Infinity, 16) ? one.hit.triangle : -1);
    rays.setKinds(marked);
    let passed = 0;
    for (const ray of directions(800, 31)) {
      expect(seen(rays, ray)).toBe(seen(expected, ray));
      if (rays.closest(...ray, 1e-6, Infinity, 0) && rays.hit.triangle % 2 === 1) passed += 1;
    }
    expect(passed).toBeGreaterThan(100);
    // And back again.
    rays.setKinds(all);
    for (const ray of directions(200, 32)) expect(rays.closest(...ray, 1e-6, Infinity, 16)).toBe(rays.closest(...ray, 1e-6, Infinity, 0));
  });

  it.each(["best", "javascript"] as const)("lets nothing through a wall made of many triangles (%s)", (kind) => {
    // A wavy sheet of 40 x 40 squares; every ray from above has to land on it.
    const side = 41;
    const positions = new Float32Array(side * side * 3);
    for (let i = 0; i < side * side; i += 1) positions.set([(i % side) / 7, Math.sin(i) * 0.02, Math.floor(i / side) / 7], i * 3);
    const indices: number[] = [];
    for (let z = 0; z < side - 1; z += 1) {
      for (let x = 0; x < side - 1; x += 1) {
        const a = z * side + x;
        indices.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
      }
    }
    const rays = createRays(buildRayTree(positions, new Uint32Array(indices)), kind);
    const next = random(5);
    for (let i = 0; i < 20000; i += 1) {
      // Every other ray aims exactly at an edge or a corner.
      const [x, z] = i % 2 ? [Math.floor(next() * 38 + 1) / 7, Math.floor(next() * 38 + 1) / 7] : [0.2 + next() * 5, 0.2 + next() * 5];
      const [ox, oz] = [x + next() * 0.4 - 0.2, z + next() * 0.4 - 0.2];
      expect(rays.closest(ox, 1, oz, x - ox, -1, z - oz, 0, Infinity, 0)).toBe(true);
    }
  });

  it.each(["best", "javascript"] as const)("copes with no triangles, one, and ones without size (%s)", (kind) => {
    const none = createRays(buildRayTree(new Float32Array(0), new Uint32Array(0)), kind);
    expect(none.closest(0, 0, 0, 0, 0, 1, 0, Infinity, 0)).toBe(false);
    expect(none.blocked(0, 0, 0, 0, 0, 1, 0, Infinity, 0)).toBe(false);
    const positions = new Float32Array([-1, -1, 2, 3, -1, 2, -1, 3, 2, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const few = createRays(buildRayTree(positions, new Uint32Array([3, 4, 5, 0, 1, 2])), kind);
    expect(few.closest(0, 0, 0, 0, 0, 1, 0, Infinity, 0)).toBe(true);
    expect(few.hit).toEqual({ triangle: 1, distance: 2, u: 0.25, v: 0.25 });
  });

  it.each(["best", "javascript"] as const)("copes with many triangles in one place (%s)", (kind) => {
    // Too many copies for one leaf, which the tree can't separate.
    const copies = 37;
    const positions = new Float32Array(Array.from({ length: copies }, () => [-1, 1, -1, 3, 1, -1, -1, 1, 3]).flat());
    const rays = createRays(buildRayTree(positions, Uint32Array.from({ length: copies * 3 }, (_, i) => i)), kind);
    expect(rays.closest(0, 0, 0, 0, 1, 0, 0, Infinity, 0)).toBe(true);
    expect(rays.hit.distance).toBe(1);
  });
});
