import { describe, expect, it } from "vitest";
import type { CeilingSpec, Room } from "../model/types";
import { BAY, FLAT, VILLA } from "../plan/testing/houses";
import { planOf } from "../plan/testing/planOf";
import type { FloorPlan } from "../plan/types";
import { ceilingHeightAt, wallFrame, wallHeight, wallLength, wallNormal } from "./frames";
import { ceilingOver, shellOf, spaceAt, spaceNear } from "./shell";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box = (width: number, depth: number, ceiling: CeilingSpec = { type: "flat" }): Room => ({ width, depth, height: 2.7, ceiling, finishes, baseboard: true });
const floor = (plan: FloorPlan, ceiling: CeilingSpec = { type: "flat" }): Room => ({ ...box(12, 9, ceiling), plan });
const TRAY: CeilingSpec = { type: "tray", border: 0.8, rise: 0.3, trough: 0.15, lip: 0.07 };
const FLOATING: CeilingSpec = { type: "floating", gap: 0.3, drop: 0.2 };

describe("a box-shaped room", () => {
  it("has the walls it always had", () => {
    const room = box(6, 4, FLOATING);
    const { faces, spaces } = shellOf(room);
    expect(spaces).toHaveLength(1);
    for (const wall of ["north", "east", "south", "west"] as const) {
      const face = faces.get(wall)!;
      const frame = wallFrame(room, wall);
      expect([face.length, face.height]).toEqual([wallLength(room, wall), wallHeight(room)]);
      expect([face.right[0], 0, face.right[1]]).toEqual(frame.x.map((value) => value + 0));
      expect([face.normal[0], 0, face.normal[1]]).toEqual(wallNormal(wall).map((value) => value + 0));
      expect([(face.a[0] + face.b[0]) / 2, 0, (face.a[1] + face.b[1]) / 2]).toEqual(frame.origin.map((value) => value + 0));
    }
  });

  it("has its ceiling at the height it always had", () => {
    for (const ceiling of [TRAY, FLOATING, { type: "flat" } as const]) {
      const room = box(6, 4, ceiling);
      const [space] = shellOf(room).spaces;
      for (let x = -2.95; x < 3; x += 0.31) for (let z = -1.95; z < 2; z += 0.23) expect(ceilingOver(space, x, z)).toBe(ceilingHeightAt(room, x, z));
    }
  });

  it("is worked out once", () => {
    const room = box(6, 4);
    expect(shellOf(room)).toBe(shellOf(room));
    expect(shellOf({ ...room })).not.toBe(shellOf(room));
  });
});

describe("a floor plan", () => {
  it("gives every room its own walls, seen from inside", () => {
    const { spaces, faces } = shellOf(floor(FLAT.plan));
    expect(spaces.map(({ name }) => name)).toEqual(["Living room", "Kitchen", "Hall", "Bedroom 1", "Bath", "Bedroom 2"]);
    const [living, kitchen] = spaces;
    expect([living.open.length, kitchen.open.length]).toEqual([1, 1]);
    for (const { id, normal, right, a, b, length } of faces.values()) {
      const space = spaces.find((item) => item.faces.some((face) => face.id === id))!;
      // A step from the middle of the wall into the room is in the room.
      const [x, z] = [(a[0] + b[0]) / 2 + normal[0] * 0.02, (a[1] + b[1]) / 2 + normal[1] * 0.02];
      expect(spaceAt(floor(FLAT.plan), x, z)?.id).toBe(space.id);
      expect(Math.hypot(...normal)).toBeCloseTo(1, 9);
      expect(right[0] * normal[0] + right[1] * normal[1]).toBeCloseTo(0, 9);
      expect(length).toBeGreaterThan(0.04);
    }
    expect(faces.size).toBe(spaces.reduce((sum, item) => sum + item.faces.length, 0));
  });

  it("tells the two sides of a wall apart, and the stretches of a long one", () => {
    const { faces } = shellOf(floor(VILLA.plan));
    const ids = [...faces.keys()];
    expect(new Set(ids).size).toBe(ids.length);
    // The wall between the hall and what is south of it: one face to the hall, one to each room.
    expect(ids.filter((id) => id.split("/")[1] === "w13")).toHaveLength(5);
  });

  it("has room for a tray where the room is large enough, whatever its shape", () => {
    const { spaces } = shellOf(floor(BAY.plan, TRAY));
    expect(spaces.map(({ ceiling }) => ceiling.type)).toEqual(["tray", "tray", "tray"]);
    const living = spaces[2];
    expect([ceilingOver(living, 8.5, 3), ceilingOver(living, 11.5, 3), ceilingOver(living, 7.2, -0.9)]).toEqual([3, 2.7, 2.7]);
    const small = shellOf(floor(FLAT.plan, { ...TRAY, border: 1 })).spaces.find(({ name }) => name === "Hall")!;
    expect(small.ceiling.type).toBe("flat");
  });

  it("takes heights from the room first and leaves shafts out", () => {
    const plan = { ...FLAT.plan, rooms: FLAT.plan.rooms.map((room, i) => (i === 0 ? { ...room, height: 3.4 } : i === 4 ? { ...room, shaft: true } : room)) };
    const { spaces } = shellOf(floor(plan));
    expect(spaces.map(({ height }) => height)).toEqual([3.4, 2.7, 2.7, 2.7, 2.7]);
    expect(spaceAt(floor(plan), 7, 7)).toBeNull();
    expect(spaceNear(floor(plan), 6.02, 7).name).toBe("Hall");
  });

  it("goes around what stands free in a room", () => {
    const { spaces } = shellOf(floor(planOf([[0, 0, 6, 0], [6, 0, 6, 5], [6, 5, 0, 5], [0, 5, 0, 0], [2.5, 2.5, 3.5, 2.5, 0.4]]), TRAY));
    expect(spaces).toHaveLength(1);
    expect([spaces[0].holes.length, spaces[0].faces.length, spaces[0].ceiling.type]).toEqual([1, 8, "flat"]);
  });
});
