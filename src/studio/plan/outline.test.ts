import { describe, expect, it } from "vitest";
import { distance, inward, isInside, toward } from "./geometry";
import { outlineOf, type Area } from "./outline";
import type { FloorPlan, Point } from "./types";

type Drawn = [x0: number, z0: number, x1: number, z1: number, thickness?: number | "open"];

/** A plan from straight lines; ends in the same place share a corner. */
export function planOf(lines: Drawn[]): FloorPlan {
  const corners = new Map<string, string>();
  const plan: FloorPlan = { corners: [], walls: [], rooms: [] };
  const corner = (x: number, z: number) => {
    const key = `${x},${z}`;
    if (!corners.has(key)) {
      corners.set(key, `c${corners.size}`);
      plan.corners.push({ id: corners.get(key)!, x, z });
    }
    return corners.get(key)!;
  };
  lines.forEach(([x0, z0, x1, z1, thickness = 0.1], i) =>
    plan.walls.push({
      id: `w${i}`,
      from: corner(x0, z0),
      to: corner(x1, z1),
      thickness: thickness === "open" ? 0 : thickness,
      ...(thickness === "open" ? { open: true } : {}),
    }),
  );
  return plan;
}

const BOX: Drawn[] = [[0, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0]];
const outline = (area: Area) => area.sides.map(({ a }) => a);
const holding = (areas: Area[], p: Point) => areas.filter((area) => isInside(outline(area), p) && !area.holes.some((hole) => isInside(hole.map(({ a }) => a), p)));

describe("outlineOf", () => {
  it("measures a room between the faces of its walls", () => {
    const { areas, outside } = outlineOf(planOf(BOX));
    expect(areas).toHaveLength(1);
    expect(areas[0].size).toBeCloseTo(3.9 * 2.9, 6);
    expect(areas[0].sides).toHaveLength(4);
    // Outer corners are filled, so the building is as big as it is drawn.
    expect(outside).toHaveLength(1);
    expect(outside[0]).toHaveLength(4);
    for (const { a, b } of outside[0]) expect([4.1, 3.1].some((length) => Math.abs(distance(a, b) - length) < 1e-6)).toBe(true);
  });

  it("goes around rooms with their inside at the side that `inward` names", () => {
    const { areas } = outlineOf(planOf(BOX));
    for (const { a, b } of areas[0].sides) {
      const side = inward(toward(a, b));
      const beside: Point = [(a[0] + b[0]) / 2 + side[0] * 0.01, (a[1] + b[1]) / 2 + side[1] * 0.01];
      expect(isInside(outline(areas[0]), beside)).toBe(true);
    }
  });

  it("names the wall behind each side", () => {
    const { areas } = outlineOf(planOf(BOX));
    const north = areas[0].sides.find(({ a, b }) => a[1] < 0.1 && b[1] < 0.1)!;
    expect(north.walls).toEqual(["w0"]);
    // Left end first, seen from the room.
    expect(north.a[0]).toBeLessThan(north.b[0]);
  });

  it("divides a floor at walls that end on others, with or without a shared corner", () => {
    const joined = outlineOf(planOf([[0, 0, 2, 0], [2, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0], [2, 0, 2, 3]])).areas;
    const loose = outlineOf(planOf([...BOX, [2, 0, 2, 3]])).areas;
    for (const areas of [joined, loose]) {
      expect(areas).toHaveLength(2);
      for (const area of areas) {
        expect(area.size).toBeCloseTo(1.9 * 2.9, 6);
        expect(area.sides).toHaveLength(4);
      }
    }
  });

  it("keeps one side where another wall meets the back of a wall", () => {
    // Two rooms to the north, one long room to the south of them.
    const { areas } = outlineOf(planOf([...BOX, [4, 3, 4, 6], [4, 6, 0, 6], [0, 6, 0, 3], [2, 0, 2, 3]]));
    expect(areas).toHaveLength(3);
    const [south] = holding(areas, [2, 4.5]);
    expect(south.sides).toHaveLength(4);
    const [west] = holding(areas, [1, 1]);
    const below = west.sides.find(({ a, b }) => a[1] > 2.9 && b[1] > 2.9)!;
    expect(distance(below.a, below.b)).toBeCloseTo(1.9, 6);
  });

  it("joins walls that continue each other into one side", () => {
    const { areas } = outlineOf(planOf([[0, 0, 1, 0], [1, 0, 2.5, 0], [2.5, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0]]));
    const north = areas[0].sides.find(({ a, b }) => a[1] < 0.1 && b[1] < 0.1)!;
    expect(north.walls).toEqual(["w0", "w1", "w2"]);
    expect(distance(north.a, north.b)).toBeCloseTo(3.9, 6);
  });

  it("shows the step where a thick wall follows a thin one, and not one of a millimetre", () => {
    const walls = (thickness: number): Drawn[] => [[0, 0, 2, 0, 0.1], [2, 0, 4, 0, thickness], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0]];
    expect(outlineOf(planOf(walls(0.3))).areas[0].sides).toHaveLength(6);
    expect(outlineOf(planOf(walls(0.102))).areas[0].sides).toHaveLength(4);
  });

  it("goes around walls that stand in a room", () => {
    const stub = outlineOf(planOf([...BOX, [2, 0, 2, 1.5]])).areas;
    expect(stub).toHaveLength(1);
    expect(stub[0].sides).toHaveLength(8);
    expect(stub[0].size).toBeCloseTo(3.9 * 2.9 - 0.1 * 1.45, 6);
    const island = outlineOf(planOf([...BOX, [1, 1.5, 2, 1.5]])).areas;
    expect(island).toHaveLength(1);
    expect(island[0].holes).toHaveLength(1);
    expect(island[0].size).toBeCloseTo(3.9 * 2.9 - 0.1, 6);
  });

  it("finds the closet that stands free in a room, and the room around it", () => {
    const { areas } = outlineOf(planOf([[0, 0, 8, 0], [8, 0, 8, 6], [8, 6, 0, 6], [0, 6, 0, 0], [3, 2, 5, 2], [5, 2, 5, 4], [5, 4, 3, 4], [3, 4, 3, 2]]));
    expect(areas).toHaveLength(2);
    const [closet, room] = areas;
    expect(closet.size).toBeCloseTo(1.9 * 1.9, 6);
    expect(room.holes).toHaveLength(1);
    expect(room.size).toBeCloseTo(7.9 * 5.9 - 2.1 * 2.1, 6);
  });

  it("divides rooms at an open line, and ignores one that stops halfway", () => {
    const divided = outlineOf(planOf([...BOX, [2, 0, 2, 3, "open"]])).areas;
    expect(divided).toHaveLength(2);
    for (const area of divided) {
      expect(area.size).toBeCloseTo(1.95 * 2.9, 6);
      expect(area.sides.filter(({ walls }) => walls.length === 0)).toHaveLength(1);
    }
    expect(outlineOf(planOf([...BOX, [2, 0, 2, 2, "open"]])).areas).toHaveLength(1);
  });

  it("follows walls at any angle", () => {
    const { areas } = outlineOf(planOf([[0, 0, 4, 0], [4, 0, 5, 2], [5, 2, 2, 4], [2, 4, 0, 0]]));
    expect(areas).toHaveLength(1);
    expect(areas[0].sides).toHaveLength(4);
    // Every side is half a wall away from the line between its corners.
    const whole = 12;
    const around = 4 + Math.hypot(1, 2) + Math.hypot(3, 2) + Math.hypot(2, 4);
    expect(areas[0].size).toBeGreaterThan(whole - around * 0.05);
    expect(areas[0].size).toBeLessThan(whole - around * 0.05 + 0.05);
  });

  it("follows a round wall in short pieces", () => {
    const ring: Drawn[] = Array.from({ length: 48 }, (_, i) => {
      const at = (k: number): [number, number] => [Math.cos((k * Math.PI) / 24) * 3, Math.sin((k * Math.PI) / 24) * 3];
      return [...at(i), ...at((i + 1) % 48)];
    });
    const { areas } = outlineOf(planOf(ring));
    expect(areas).toHaveLength(1);
    expect(areas[0].size).toBeCloseTo(24 * Math.sin(Math.PI / 24) * 2.95 ** 2, 1);
  });

  it("has no rooms while a wall is missing", () => {
    expect(outlineOf(planOf(BOX.slice(0, 3))).areas).toHaveLength(0);
  });

  it("stands walls that cross and overlap", () => {
    const { areas } = outlineOf(planOf([[-1, 0, 5, 0], [4, -1, 4, 4], [5, 3, -1, 3], [0, 4, 0, -1], [1, 0.02, 3, 0.02, 0.14]]));
    expect(areas).toHaveLength(1);
    // The thicker piece in the middle of the north wall makes four more corners.
    expect(areas[0].sides).toHaveLength(8);
    expect(areas[0].size).toBeCloseTo(3.9 * 2.9 - 2 * 0.04, 6);
  });
});
