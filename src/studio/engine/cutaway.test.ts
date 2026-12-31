import { describe, expect, it } from "vitest";
import type { Room, Vec3 } from "../model/types";
import { FLAT } from "../plan/testing/houses";
import { shellOf } from "../scene/shell";
import { cutawayFrom } from "./cutaway";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box: Room = { width: 6, depth: 4, height: 2.7, ceiling: { type: "flat" }, finishes, baseboard: true };
const flat: Room = { ...box, width: 21.6, depth: 16.8, plan: FLAT.plan };

const hiddenFrom = (room: Room, eye: Vec3) => {
  const { outside, hides } = cutawayFrom(room, eye);
  return { outside, hidden: [...shellOf(room).faces.keys(), "ceiling"].filter((group) => hides(group)) };
};

describe("what is left out of a view from outside", () => {
  it("is nothing while the camera is in the room", () => {
    expect(hiddenFrom(box, [0, 1.6, 0])).toEqual({ outside: false, hidden: [] });
    expect(hiddenFrom(box, [2.99, 2.69, -1.99])).toEqual({ outside: false, hidden: [] });
  });

  it("is whatever has its back to the camera", () => {
    expect(hiddenFrom(box, [0, 1.6, -5])).toEqual({ outside: true, hidden: ["north"] });
    expect(hiddenFrom(box, [5, 1.6, 4])).toEqual({ outside: true, hidden: ["east", "south"] });
    expect(hiddenFrom(box, [0, 6, 0])).toEqual({ outside: true, hidden: ["ceiling"] });
    expect(hiddenFrom(box, [-7, 5, 0])).toEqual({ outside: true, hidden: ["west", "ceiling"] });
    expect(cutawayFrom(box, [0, 6, 0]).hides(undefined)).toBe(false);
  });

  it("is nothing in a home, not even in a doorway", () => {
    expect(hiddenFrom(flat, [3, 1.6, 2])).toEqual({ outside: false, hidden: [] });
    // Between the living room and the hall, in the wall.
    expect(hiddenFrom(flat, [4.7, 1.6, 3.9])).toEqual({ outside: false, hidden: [] });
  });

  it("opens every room of a home on the side of the camera", () => {
    const { faces } = shellOf(flat);
    const { outside, hidden } = hiddenFrom(flat, [5, 9, 14]);
    expect(outside).toBe(true);
    expect(hidden).toContain("ceiling");
    // Seen from the south, the walls that look north are gone in every room, and those that look south are all there.
    for (const { id, normal } of faces.values()) if (Math.abs(normal[1]) > 0.5) expect(hidden.includes(id), id).toBe(normal[1] < 0);
    // From straight above only the ceilings are gone where the camera is, and one side of the walls elsewhere.
    const above = cutawayFrom(flat, [3, 12, 2]);
    for (const { id, spaceId } of faces.values()) if (spaceId === "r0") expect(above.hides(id), id).toBe(false);
  });

  it("goes by the height of the room below", () => {
    const tall: Room = { ...flat, plan: { ...FLAT.plan, rooms: FLAT.plan.rooms.map((room) => (room.id === "r0" ? { ...room, height: 4 } : room)) } };
    expect(cutawayFrom(tall, [3, 3.5, 2]).outside).toBe(false);
    expect(cutawayFrom(tall, [8.4, 3.5, 2]).outside).toBe(true);
  });
});
