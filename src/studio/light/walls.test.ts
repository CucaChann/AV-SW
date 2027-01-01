import { afterEach, describe, expect, it, vi } from "vitest";
import { HIT, type Bvh } from "./bvh";
import { buildSurfaces } from "./surfaces";
import { boxRoom, patch } from "./testScene";
import { closestHit, inKernel, isBlocked } from "./walls";

describe("what light meets on its way", () => {
  it("is the same with the kernel and without", () => {
    const table = patch([-0.6, 0.75, 0.4], [1.2, 0, 0], [0, 0, -0.8], 0.1);
    const plain = buildSurfaces([...boxRoom(4, 2.7, 5, 0.3, 0.5), table]).bvh as Bvh;
    const kernel = inKernel(plain);
    expect(kernel).toMatchObject({ engine: "wasm" });
    expect(inKernel(kernel)).toBe(kernel);
    let underTheTable = 0;
    for (let i = 0; i < 2000; i += 1) {
      const at = (k: number, size: number) => (((i * 0.7548776662 * (k + 1) + k * 0.31) % 1) - 0.5) * size;
      const [from, to] = [[at(0, 3.9), 1.35 + at(1, 2.6), at(2, 4.9)], [at(3, 3.9), 1.35 + at(4, 2.6), at(5, 4.9)]] as [[number, number, number], [number, number, number]];
      const blocked = isBlocked(plain, ...from, ...to);
      expect(isBlocked(kernel, ...from, ...to)).toBe(blocked);
      underTheTable += Number(blocked);
      const long = Math.hypot(...to.map((value, k) => value - from[k]));
      const way = to.map((value, k) => (value - from[k]) / long) as [number, number, number];
      expect(closestHit(plain, ...from, ...way)).toBe(true);
      const { triangle, distance } = HIT;
      expect(closestHit(kernel, ...from, ...way)).toBe(true);
      expect(HIT.distance).toBeCloseTo(distance, 4);
      // On the edge between two triangles either one is right.
      if (HIT.triangle !== triangle) expect(Math.min(HIT.u, HIT.v, 1 - HIT.u - HIT.v)).toBeCloseTo(0, 3);
    }
    expect(underTheTable).toBeGreaterThan(50);
  });

  describe("where a page isn't allowed to use WebAssembly", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("is asked of the boxes as they are, which are faster in JavaScript", async () => {
      class Refused {
        constructor() {
          throw new Error("Refused by the content policy");
        }
      }
      vi.stubGlobal("WebAssembly", { Module: Refused });
      vi.resetModules();
      const fresh = await import("./walls");
      const plain = buildSurfaces(boxRoom(4, 2.7, 5, 0.3, 0.5)).bvh as Bvh;
      expect(fresh.inKernel(plain)).toBe(plain);
      expect(fresh.closestHit(plain, 0, 1, 0, 0, -1, 0)).toBe(true);
    });
  });
});
