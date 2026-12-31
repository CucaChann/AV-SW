import { describe, expect, it } from "vitest";
import { HOUSES } from "../plan/testing/houses";
import type { Point } from "../plan/types";
import { isIn, shellOf } from "../scene/shell";
import { startFromPlan } from "./fromPlan";
import type { Room } from "./types";
import { bar, footprint, holdInside, ring, wallAhead, wallsAround } from "./within";

const home = (name: keyof typeof HOUSES) => startFromPlan(HOUSES[name], { name, height: 2.8 }).room;
const box: Room = { width: 4, depth: 6, height: 2.7, ceiling: { type: "flat" }, finishes: { floor: "", ceiling: "", north: "", east: "", south: "", west: "" }, baseboard: true };
const space = (room: Room, name: string) => shellOf(room).spaces.find((item) => item.name === name)!;
const close = (p: Point, q: Point) => {
  expect(p[0]).toBeCloseTo(q[0], 6);
  expect(p[1]).toBeCloseTo(q[1], 6);
};

describe("staying inside", () => {
  it("leaves alone what fits", () => {
    expect(holdInside(box, [1, 1], ring(0.5))).toEqual([1, 1]);
  });

  it("brings things in from two walls at once", () => {
    close(holdInside(box, [3, 9], ring(0.5)), [1.5, 2.5]);
  });

  it("turns with the piece", () => {
    close(holdInside(box, [2, 0], footprint(2, 1, 0)), [1, 0]);
    close(holdInside(box, [2, 0], footprint(2, 1, 90)), [1.5, 0]);
    close(holdInside(box, [2, 0], footprint(2, 1, 45)), [2 - 1.5 / Math.SQRT2, 0]);
  });

  it("puts what is too long in the middle, and leaves the other direction free", () => {
    close(holdInside(box, [1, 1.2], footprint(5, 1)), [0, 1.2]);
    close(holdInside(box, [-1.4, 2.9], bar([3, 0], 0.1)), [0, 2.9]);
  });

  it("lets something that was closer to a wall stay as close", () => {
    close(holdInside(box, [1.98, 1], ring(0.08), [1.97, 0]), [1.97, 1]);
    close(holdInside(box, [1.98, 1], ring(0.08), [0, 0]), [1.92, 1]);
  });

  it("goes around a corner that sticks out into the room", () => {
    const room = home("flat");
    // Kitchen, hall and living room meet around the corner of the bedroom wing.
    const kitchen = space(room, "Kitchen");
    const living = space(room, "Living room");
    for (const [x, z] of [...grid(room)]) {
      const from = kitchen.middle;
      const p = holdInside(room, [x, z], ring(0.3), from);
      expect([kitchen, living].some((item) => isIn(item, p))).toBe(true);
      for (const { faces } of [kitchen, living]) for (const face of faces) expect(clear(face, p)).toBeGreaterThan(0.3 - 1e-5);
    }
  });

  it.each(["flat", "villa", "bay"] as const)("holds a sofa inside every room of the %s", (name) => {
    const room = home(name);
    for (const at of grid(room)) {
      const reach = footprint(1.2, 0.7, 30);
      const p = holdInside(room, at, reach);
      expect(shellOf(room).spaces.some((item) => isIn(item, p))).toBe(true);
      for (const { faces } of shellOf(room).spaces.filter((item) => isIn(item, p))) {
        for (const face of faces) {
          const over = -clear(face, p, reach);
          // Between two walls that are too close for it, the same on both sides.
          const across = faces.filter(({ normal }) => normal[0] * face.normal[0] + normal[1] * face.normal[1] < -0.99).map((other) => -clear(other, p, reach));
          if (over > 1e-5) expect(across.some((value) => Math.abs(value - over) < 1e-5)).toBe(true);
        }
      }
    }
  });
});

describe("the walls around a place", () => {
  it("measures to each side of a box room", () => {
    const { west, east, north, south } = wallsAround(box, [1, 1]);
    expect([west, east, north, south].map(({ wall, distance }) => [wall, Math.round(distance * 1e6) / 1e6])).toEqual([["west", 3], ["east", 1], ["north", 4], ["south", 2]]);
  });

  it("looks through to the room that this one is open to", () => {
    const room = home("flat");
    const { north } = wallsAround(room, [...space(room, "Kitchen").middle]);
    expect(space(room, "Living room").faces.map(({ id }) => id)).toContain(north.wall);
  });

  it("stops at the fireplace that stands free in a room", () => {
    const room = home("villa");
    const great = space(room, "Great room");
    const [hole] = great.holes;
    const x = hole.reduce((sum, p) => sum + p[0], 0) / hole.length;
    const z = Math.max(...hole.map((p) => p[1]));
    const ahead = wallAhead(room, [x, z + 1], [0, -1])!;
    expect(ahead.distance).toBeCloseTo(1, 6);
    expect(great.faces.map(({ id }) => id)).toContain(ahead.wall);
  });
});

/** Places all over a home, in and out of its rooms. */
function* grid({ width, depth }: Room): Generator<Point> {
  for (let x = -width / 2 - 0.4; x < width / 2 + 0.4; x += 0.77) for (let z = -depth / 2 - 0.4; z < depth / 2 + 0.4; z += 0.69) yield [x, z];
}

/** Room left between something and a wall that it is in front of. */
function clear({ a, right, normal, length }: { a: Point; right: Point; normal: Point; length: number }, p: Point, reach = ring(0)) {
  const [dx, dz] = [p[0] - a[0], p[1] - a[1]];
  const t = dx * right[0] + dz * right[1];
  const gap = dx * normal[0] + dz * normal[1];
  const half = reach(right);
  return gap < 0 || t + half < 1e-6 || t - half > length - 1e-6 ? Infinity : gap - reach(normal);
}
