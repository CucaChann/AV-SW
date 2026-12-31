import { describe, expect, it } from "vitest";
import type { Room } from "../model/types";
import { FLAT } from "../plan/testing/houses";
import { distance, distanceToSegment } from "../plan/geometry";
import type { Point } from "../plan/types";
import { shellOf, spaceAt } from "../scene/shell";
import type { Opening } from "../scene/types";
import { Paths } from "./walking";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box: Room = { width: 6, depth: 4, height: 2.7, ceiling: { type: "flat" }, finishes, baseboard: true };
const flat: Room = { ...box, width: 21.6, depth: 16.8, plan: FLAT.plan };

/** A walk of many small steps in one direction. */
function walk(paths: Paths, from: Point, [dx, dz]: Point, length: number): Point {
  let at = from;
  for (let i = 0; i < Math.round(length / 0.05); i += 1) at = paths.step(at, [at[0] + dx * 0.05, at[1] + dz * 0.05]);
  return at;
}

const near = ([x, z]: Point, digits = 2) => [Number(x.toFixed(digits)), Number(z.toFixed(digits))];

describe("walking", () => {
  it("stops an arm's length from a wall and goes along it", () => {
    const paths = new Paths(box, []);
    expect(near(walk(paths, [0, 0], [1, 0], 9), 1)).toEqual([2.7, 0]);
    expect(near(walk(paths, [-2, 0], [Math.SQRT1_2, Math.SQRT1_2], 4), 1)).toEqual([0.8, 1.7]);
    // Into a corner, and it ends there.
    expect(near(walk(paths, [0, 0], [Math.SQRT1_2, Math.SQRT1_2], 12), 1)).toEqual([2.7, 1.7]);
  });

  it("starts inside, wherever the camera was", () => {
    const paths = new Paths(box, []);
    for (const at of [[-9, 0.5], [8, 8], [2.95, -1.99], [0, -2]] as Point[]) {
      const [x, z] = paths.nearest(at);
      expect(Math.abs(x)).toBeLessThanOrEqual(2.7501);
      expect(Math.abs(z)).toBeLessThanOrEqual(1.7501);
    }
    expect(paths.nearest([1, 1])).toEqual([1, 1]);
  });

  it("goes through doorways and nowhere else", () => {
    // From the living room (r0) into the hall (r2) through the opening at x = 4.7, which is 1.2 m wide.
    const face = [...shellOf(flat).faces.values()].find(({ spaceId, a, b }) => spaceId === "r0" && distanceToSegment(a, b, [4.7, 3.85]) < 0.01)!;
    const middle = (4.7 - (face.a[0] + face.b[0]) / 2) * face.right[0];
    const door: Opening = { wall: face.id, u0: middle - 0.6, u1: middle + 0.6, v0: 0, v1: 2.1, window: false, depth: 0.1 };
    const start: Point = [4.7, 2];
    expect(spaceAt(flat, ...walk(new Paths(flat, []), start, [0, 1], 3))?.name).toBe("Living room");
    const paths = new Paths(flat, [door]);
    const through = walk(paths, start, [0, 1], 3);
    expect(spaceAt(flat, ...through)?.name).toBe("Hall");
    expect(through[0]).toBeCloseTo(4.7, 6);
    // Next to the door there is a wall, also for long steps.
    expect(spaceAt(flat, ...walk(paths, [5.6, 2], [0, 1], 3))?.name).toBe("Living room");
    expect(spaceAt(flat, ...paths.step([5.6, 3.55], [5.6, 4.1]))?.name).toBe("Living room");
    // A window is no way out.
    const window = { ...door, v0: 0.9, depth: undefined };
    expect(spaceAt(flat, ...walk(new Paths(flat, [window]), start, [0, 1], 3))?.name).toBe("Living room");
  });

  it("doesn't notice where one room is open to the next", () => {
    const end = walk(new Paths(flat, []), [1.7, 2], [0, 1], 3);
    expect(spaceAt(flat, ...end)?.name).toBe("Kitchen");
    expect(end[0]).toBeCloseTo(1.7, 6);
  });

  it("never ends in a wall", () => {
    const paths = new Paths(flat, []);
    // Round and round, slowly south: no step ever ends in a wall or far away.
    let at: Point = [5.7, 1];
    for (let i = 0; i < 400; i += 1) {
      const turn = i * 0.37;
      const next = paths.step(at, [at[0] + Math.cos(turn) * 0.2, at[1] + Math.sin(turn) * 0.2 + 0.02]);
      expect(distance(at, next)).toBeLessThan(0.23);
      expect(spaceAt(flat, ...next)).not.toBeNull();
      at = next;
    }
  });
});
