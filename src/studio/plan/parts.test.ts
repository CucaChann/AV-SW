import { describe, expect, it } from "vitest";
import { startFromPlan } from "../model/fromPlan";
import { shellOf } from "../scene/shell";
import { isInside } from "./geometry";
import { rectanglesIn, type Part } from "./parts";
import { HOUSES } from "./testing/houses";
import type { Point } from "./types";

const corners = ({ middle, right, width, depth }: Part): Point[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [middle[0] + (right[0] * a * width - right[1] * b * depth) / 2, middle[1] + (right[1] * a * width + right[0] * b * depth) / 2]);
const area = (parts: Part[]) => parts.reduce((sum, { width, depth }) => sum + width * depth, 0);

describe("the parts of a room", () => {
  it("is one for a plain room", () => {
    expect(rectanglesIn([[-3, -2.5], [3, -2.5], [3, 2.5], [-3, 2.5]])).toEqual([{ middle: [0, 0], right: [1, 0], width: 6, depth: 5 }]);
  });

  it("is two for an L, the larger one first", () => {
    const parts = rectanglesIn([[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]]);
    expect(parts.map(({ width, depth }) => [width, depth])).toEqual([[6, 2], [2, 3]]);
  });

  it("goes around something in the middle", () => {
    const parts = rectanglesIn([[0, 0], [8, 0], [8, 6], [0, 6]], [[[3, 2], [3, 3], [5, 3], [5, 2]]]);
    expect(area(parts)).toBeGreaterThan(40);
    for (const part of parts) expect(isInside(corners(part), [4, 2.5])).toBe(false);
  });

  it("turns with the walls", () => {
    const turn = ([x, z]: number[]): Point => [x * Math.cos(0.4) - z * Math.sin(0.4), x * Math.sin(0.4) + z * Math.cos(0.4)];
    const [part, ...rest] = rectanglesIn([[0, 0], [7, 0], [7, 3], [0, 3]].map(turn));
    expect(rest).toEqual([]);
    expect([part.width, part.depth]).toEqual([expect.closeTo(7, 6), expect.closeTo(3, 6)]);
    expect(Math.atan2(part.right[1], part.right[0])).toBeCloseTo(0.4, 6);
  });

  it.each(Object.entries(HOUSES))("stays inside every room of the %s and covers most of it", (_, draft) => {
    const { room } = startFromPlan(draft, { name: "Home", height: 2.8 });
    for (const { name, outline, holes, size } of shellOf(room).spaces) {
      const parts = rectanglesIn(outline, holes);
      for (const part of parts) for (const p of corners({ ...part, width: part.width - 0.02, depth: part.depth - 0.02 })) expect(isInside(outline, p), name).toBe(true);
      expect(area(parts), name).toBeGreaterThan(size * 0.75);
      expect(area(parts), name).toBeLessThan(size * 1.001);
    }
  });
});
