import { describe, expect, it } from "vitest";
import { averageOf, closestSamples } from "./nearby";

/** Points on a floor of 4 by 4 m, 10 cm apart. */
const floor = new Float32Array(41 * 41 * 3);
for (let i = 0; i < 41; i += 1) for (let j = 0; j < 41; j += 1) floor.set([i / 10 - 2, 0, j / 10 - 2], (i * 41 + j) * 3);

describe("light around a fixture", () => {
  it("comes from the closest points", () => {
    const found = closestSamples(floor, [0.52, 0.1, -1.01], 9);
    expect(found).toHaveLength(9);
    for (const i of found) expect(Math.hypot(floor[i * 3] - 0.5, floor[i * 3 + 2] + 1)).toBeLessThan(0.15);
    // Far from everything there are still some.
    expect(closestSamples(floor, [0, 9, 0], 9)).toHaveLength(9);
    expect(closestSamples(new Float32Array(6), [1, 1, 1])).toHaveLength(2);
    expect(closestSamples(new Float32Array(0), [1, 1, 1])).toHaveLength(0);
  });

  it("has the color of the light there", () => {
    const lux = new Float32Array(floor.length).map((_, i) => (floor[i - (i % 3)] > 0 ? [300, 200, 100] : [10, 20, 30])[i % 3]);
    expect(averageOf(lux, closestSamples(floor, [1, 0.3, 0]))).toEqual([300, 200, 100].map((value) => expect.closeTo(value, 3)));
    expect(averageOf(lux, closestSamples(floor, [-1, 0.3, 0]))).toEqual([10, 20, 30].map((value) => expect.closeTo(value, 3)));
  });
});
