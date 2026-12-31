import { describe, expect, it } from "vitest";
import { depthInside, insetOutline, meetingPoint, roomiestPoint, signedArea } from "./geometry";
import type { Point } from "./types";

const box = (x: number, z: number, w: number, d: number): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const EL: Point[] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 7], [0, 7]];

describe("roomiestPoint", () => {
  it("takes the exact middle of a plain room", () => {
    expect(roomiestPoint(box(1, 2, 4, 3))).toEqual({ point: [3, 3.5], radius: 1.5 });
    // A long one has many places that are just as roomy.
    expect(roomiestPoint(box(0, 0, 30, 2)).point).toEqual([15, 1]);
  });

  it("stays inside a room with a corner cut out, where the circle that fits is largest", () => {
    const { point, radius } = roomiestPoint(EL, [], 0.01);
    // The circle touches the outer two walls and the inner corner.
    expect(radius).toBeCloseTo(2 / (1 + Math.SQRT1_2), 1);
    expect(depthInside(EL, [], point)).toBeCloseTo(radius, 9);
  });

  it("keeps off what stands free in the room", () => {
    const { point, radius } = roomiestPoint(box(0, 0, 6, 6), [box(2.5, 2.5, 1, 1)]);
    expect(radius).toBeGreaterThan(1.4);
    expect(depthInside(box(0, 0, 6, 6), [box(2.5, 2.5, 1, 1)], point)).toBeCloseTo(radius, 9);
  });

  it("comes to an end for rooms of any size", () => {
    for (let i = 1; i < 400; i += 1) {
      const [w, d] = [1 + (i % 37) * 0.217, 0.8 + (i % 23) * 0.31];
      expect(roomiestPoint([[0, 0], [w, 0], [w, d * 0.6], [w * 0.97, d * 0.6], [w * 0.97, d], [0, d]]).radius).toBeGreaterThan(0.3);
    }
  });
});

describe("depthInside", () => {
  it("is negative outside and in holes", () => {
    expect(depthInside(EL, [], [1, 1])).toBe(1);
    expect(depthInside(EL, [], [4, 5])).toBeCloseTo(-2, 9);
    expect(depthInside(box(0, 0, 6, 6), [box(2, 2, 2, 2)], [3, 3])).toBe(-1);
  });
});

describe("meetingPoint", () => {
  it("finds where lines cross, and nothing for parallel ones", () => {
    expect(meetingPoint([0, 0], [1, 1], [4, 0], [0, 2])).toEqual([4, 4]);
    expect(meetingPoint([0, 0], [1, 1], [4, 0], [-2, -2])).toBeNull();
  });
});

describe("insetOutline", () => {
  const near = (points: Point[] | null) => points?.map(([x, z]) => [Number(x.toFixed(6)), Number(z.toFixed(6))]);

  it("moves every side by the same distance, in or out", () => {
    expect(near(insetOutline(box(0, 0, 6, 4), 1))).toEqual([[1, 1], [5, 1], [5, 3], [1, 3]]);
    expect(near(insetOutline(box(0, 0, 6, 4), -0.5))).toEqual([[-0.5, -0.5], [6.5, -0.5], [6.5, 4.5], [-0.5, 4.5]]);
    expect(near(insetOutline(EL, 0.5))).toEqual([[0.5, 0.5], [5.5, 0.5], [5.5, 1.5], [1.5, 1.5], [1.5, 6.5], [0.5, 6.5]]);
    // A slanted side stays parallel to where it was.
    const slanted = insetOutline([[0, 0], [6, 0], [6, 3], [3, 6], [0, 6]], 1)!;
    expect(slanted[2][0] - slanted[3][0]).toBeCloseTo(slanted[3][1] - slanted[2][1], 9);
    expect(depthInside([[0, 0], [6, 0], [6, 3], [3, 6], [0, 6]], [], slanted[2])).toBeCloseTo(1, 9);
  });

  it("lets a small recess disappear and keeps a chimney", () => {
    // A bay of 1.4 m, too narrow for a border of 1 m.
    expect(near(insetOutline([[0, 0], [2, 0], [2, -0.6], [3.4, -0.6], [3.4, 0], [6, 0], [6, 5], [0, 5]], 1))).toEqual([[1, 1], [5, 1], [5, 4], [1, 4]]);
    const chimney = insetOutline([[0, 0], [2, 0], [2, 0.5], [3.4, 0.5], [3.4, 0], [6, 0], [6, 5], [0, 5]], 0.8)!;
    expect(chimney).toHaveLength(8);
    expect(signedArea(chimney)).toBeCloseTo((6 - 1.6) * (5 - 1.6) - (1.4 + 1.6) * 0.5, 9);
  });

  it("gives up when nothing sensible is left", () => {
    expect(insetOutline(box(0, 0, 6, 1.5), 1)).toBeNull();
    expect(insetOutline(EL, 1.2)).toBeNull();
  });
});
