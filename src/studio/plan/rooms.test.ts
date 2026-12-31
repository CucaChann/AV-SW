import { describe, expect, it } from "vitest";
import { placeRooms } from "./rooms";
import { planOf } from "./testing/planOf";
import type { FloorPlan } from "./types";

/** Two rooms side by side, 4 m and 3 m wide, divided at x = 4. */
const twoRooms = (at = 4) => planOf([[0, 0, at, 0], [at, 0, 7, 0], [7, 0, 7, 3], [7, 3, at, 3], [at, 3, 0, 3], [0, 3, 0, 0], [at, 0, at, 3]]);
const names = (plan: FloorPlan) => plan.rooms.map(({ name }) => name);

describe("placeRooms", () => {
  it("finds the rooms and numbers them the way a plan is read", () => {
    const { plan, rooms } = placeRooms(twoRooms());
    expect(names(plan)).toEqual(["Room 1", "Room 2"]);
    expect(rooms.map(({ area }) => Math.round(area.size * 100) / 100)).toEqual([11.31, 8.41]);
    expect(plan.rooms[0].x).toBeLessThan(plan.rooms[1].x);
    // Their names are written in the middle.
    expect(plan.rooms[1]).toMatchObject({ x: 5.5, z: 1.5 });
  });

  it("changes nothing the second time", () => {
    const { plan } = placeRooms(twoRooms());
    expect(placeRooms(plan).plan).toBe(plan);
  });

  it("keeps names and heights while walls move, even past the middle of a room", () => {
    const first = placeRooms(twoRooms()).plan;
    const named = { ...first, rooms: [{ ...first.rooms[0], name: "Kitchen", height: 2.7 }, { ...first.rooms[1], name: "Bath" }] };
    for (const at of [3.9, 2.6, 1.2, 6]) {
      const moved = placeRooms({ ...twoRooms(at), rooms: named.rooms }).plan;
      expect(names(moved)).toEqual(["Kitchen", "Bath"]);
      expect(moved.rooms[0]).toMatchObject({ height: 2.7 });
      expect(moved.rooms[0].x).toBeLessThan(at);
      expect(moved.rooms[1].x).toBeGreaterThan(at);
    }
  });

  it("joins two rooms when the wall between them goes, and names the new one when it is back", () => {
    const first = placeRooms(twoRooms()).plan;
    const named = { ...first, rooms: [{ ...first.rooms[0], name: "Living room" }, { ...first.rooms[1], name: "Den" }] };
    const joined = placeRooms({ ...named, walls: named.walls.slice(0, -1) }).plan;
    expect(names(joined)).toEqual(["Living room"]);
    const divided = placeRooms({ ...joined, walls: named.walls }).plan;
    expect(names(divided)).toEqual(["Living room", "Room 1"]);
  });

  it("leaves out gaps that are too small for a room", () => {
    const { plan } = placeRooms(planOf([[0, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0], [0.5, 0, 0.5, 0.6], [0.5, 0.6, 0, 0.6]]));
    expect(plan.rooms).toHaveLength(1);
  });
});
