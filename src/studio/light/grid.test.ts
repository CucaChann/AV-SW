import { describe, expect, it } from "vitest";
import { closest } from "./grid";

describe("points near a place", () => {
  /** A floor, a far corner with a heap of points, and one point a long way off. */
  const points = new Float32Array(3 * 3001);
  for (let i = 0; i < 3000; i += 1) {
    const [a, b, c] = [1, 2, 3].map((k) => (i * 0.7548776662 * k) % 1);
    points.set(i < 2000 ? [a * 9, 0, b * 7] : [8 + a * 0.2, c, 6 + b * 0.2], i * 3);
  }
  points.set([-40, 3, 2], 9000);

  it("are the same as when every point is looked at", () => {
    const far = (i: number, at: number[]) => Math.hypot(...at.map((value, axis) => points[i * 3 + axis] - value));
    for (const at of [[4, 0.1, 3], [8.1, 0.5, 6.1], [0, 2.7, 0], [-39, 1, 2], [-20, 0, 50]]) {
      for (const most of [1, 48]) {
        const expected = Array.from({ length: 3001 }, (_, i) => i).sort((a, b) => far(a, at) - far(b, at) || a - b).slice(0, most);
        expect([...closest(points, at, most)]).toEqual(expected);
      }
    }
  });

  it("are all there are, when there are few", () => {
    expect(closest(new Float32Array(6), [1, 1, 1], 48)).toHaveLength(2);
    expect(closest(new Float32Array(0), [1, 1, 1], 48)).toHaveLength(0);
  });
});
