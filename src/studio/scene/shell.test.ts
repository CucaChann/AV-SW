import { describe, expect, it } from "vitest";
import type { CeilingSpec, Room, Vec3, WallId } from "../model/types";
import { BAY, FLAT, VILLA } from "../plan/testing/houses";
import { planOf } from "../plan/testing/planOf";
import type { FloorPlan } from "../plan/types";
import { ceilingHeightAt, glassHeading, nearestWall, roomTop, wallBehind, wallFrame, wallHeight, wallLength, wallNormal } from "./frames";
import { ceilingOver, finishOf, kindOfSurface, shellOf, spaceAt, spaceNear } from "./shell";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box = (width: number, depth: number, ceiling: CeilingSpec = { type: "flat" }): Room => ({ width, depth, height: 2.7, ceiling, finishes, baseboard: true });
const floor = (plan: FloorPlan, ceiling: CeilingSpec = { type: "flat" }): Room => ({ ...box(12, 9, ceiling), plan });
const TRAY: CeilingSpec = { type: "tray", border: 0.8, rise: 0.3, trough: 0.15, lip: 0.07 };
const FLOATING: CeilingSpec = { type: "floating", gap: 0.3, drop: 0.2 };

/** A box room written down wall by wall: where each one's origin is, its right, and the way into the room. */
const WRITTEN: Record<string, (room: Room, along: number) => { origin: Vec3; x: Vec3; z: Vec3 }> = {
  north: ({ depth }, along) => ({ origin: [along, 0, -depth / 2], x: [1, 0, 0], z: [0, 0, 1] }),
  east: ({ width }, along) => ({ origin: [width / 2, 0, along], x: [0, 0, 1], z: [-1, 0, 0] }),
  south: ({ depth }, along) => ({ origin: [0 - along, 0, depth / 2], x: [-1, 0, 0], z: [0, 0, -1] }),
  west: ({ width }, along) => ({ origin: [-width / 2, 0, 0 - along], x: [0, 0, -1], z: [1, 0, 0] }),
};

describe("a box-shaped room", () => {
  it("has a wall on each side", () => {
    const room = box(6, 4, FLOATING);
    expect([...shellOf(room).faces.keys()]).toEqual(Object.keys(WRITTEN));
    expect(shellOf(room).spaces).toHaveLength(1);
    for (const [wall, written] of Object.entries(WRITTEN)) {
      for (const along of [0, 0.7, -1.3]) expect(wallFrame(room, wall, along)).toEqual({ ...written(room, along), y: [0, 1, 0] });
      expect(wallNormal(room, wall)).toEqual(written(room, 0).z);
      expect(wallLength(room, wall)).toBe(wall === "north" || wall === "south" ? 6 : 4);
      expect(wallHeight(room, wall)).toBeCloseTo(2.9, 9);
    }
    expect(["north", "east", "south", "west"].map((wall) => glassHeading(room, wall))).toEqual([0, 90, 180, 270]);
  });

  it("has its ceiling where the drawing says", () => {
    const planned = ({ width, depth, height, ceiling }: Room, x: number, z: number) => {
      const inset = Math.min(width / 2 - Math.abs(x), depth / 2 - Math.abs(z));
      if (ceiling.type === "tray") return inset >= ceiling.border ? height + ceiling.rise : height;
      if (ceiling.type === "floating") return inset >= ceiling.gap ? height : height + ceiling.drop;
      return height;
    };
    for (const ceiling of [TRAY, FLOATING, { type: "flat" } as const]) {
      const room = box(6, 4, ceiling);
      for (let x = -2.95; x < 3; x += 0.31) for (let z = -1.95; z < 2; z += 0.23) expect(ceilingHeightAt(room, x, z)).toBe(planned(room, x, z));
    }
    [3, 2.9].forEach((top, i) => expect(roomTop(box(6, 4, [TRAY, FLOATING][i]))).toBeCloseTo(top, 9));
  });

  it("knows the closest wall and how far along it is", () => {
    const room = box(6, 4);
    const closest = ([
      [0.4, -1.5],
      [2.2, 0.3],
      [-0.5, 1.9],
      [-2.9, -0.6],
      [-3.4, 0.2],
    ] as const).map(([x, z]) => nearestWall(room, x, z));
    expect(closest.map(({ wall }) => wall)).toEqual(["north", "east", "south", "west", "west"]);
    [0.5, 0.8, 0.1, 0.1, -0.4].forEach((distance, i) => expect(closest[i].distance).toBeCloseTo(distance, 9));
    [0.4, 0.3, 0.5, 0.6, -0.2].forEach((along, i) => expect(closest[i].along).toBeCloseTo(along, 9));
  });

  it("knows which wall something hangs on", () => {
    const room = box(6, 4);
    const behind = (at: Vec3, normal: Vec3) => wallBehind(room, at, normal);
    expect([behind([0, 1.6, -1.95], [0, 0, 1]), behind([2.9, 1.6, 0], [-1, 0, 0]), behind([0, 2.7, 0], [0, -1, 0])]).toEqual(["north", "east", null]);
  });

  it("has a finish for each of its surfaces", () => {
    const room = { ...box(6, 4), finishes: { floor: "oak", ceiling: "plaster", north: "n", east: "e", south: "s", west: "w" } };
    expect(["floor", "ceiling", "north", "east", "south", "west"].map((id) => finishOf(room, id))).toEqual(["oak", "plaster", "n", "e", "s", "w"]);
    expect(["floor", "ceiling", "west", "floor/living", "ceiling/bath", "living/w3", "floorboards"].map(kindOfSurface)).toEqual(["floor", "ceiling", "wall", "floor", "ceiling", "wall", "wall"]);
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
