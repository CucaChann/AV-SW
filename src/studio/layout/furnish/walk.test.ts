import { describe, expect, it } from "vitest";
import { startFromPlan } from "../../model/fromPlan";
import { placeRooms } from "../../plan/rooms";
import { planOf } from "../../plan/testing/planOf";
import { shellOf } from "../../scene/shell";
import type { Shape } from "./shapes";
import { Walk } from "./walk";

/** A room of 8 x 4 m, seen from above. */
function room() {
  const plan = planOf([[0, 0, 8, 0, 0.2], [8, 0, 8, 4, 0.2], [8, 4, 0, 4, 0.2], [0, 4, 0, 0, 0.2]]);
  const { plan: named } = placeRooms({ ...plan, rooms: [{ id: "a", name: "Living room", x: 4, z: 2 }] });
  const { spaces } = shellOf(startFromPlan({ plan: named, openings: [] }, { name: "One room", height: 2.7 }).room);
  const xs = spaces[0].outline.map(([x]) => x);
  const zs = spaces[0].outline.map(([, z]) => z);
  const [left, top] = [Math.min(...xs), Math.min(...zs)];
  const box = (x0: number, z0: number, x1: number, z1: number): Shape => [[left + x0, top + z0], [left + x1, top + z0], [left + x1, top + z1], [left + x0, top + z1]];
  return { walk: new Walk(spaces), box };
}

describe("ways through a room", () => {
  const { walk, box } = room();
  // Doors in the left part, one at each side.
  const doors = [box(0.5, 0, 1.4, 0.9), box(0.5, 2.9, 1.4, 3.8)];
  const ways = walk.connected(doors);

  it("start at the doors that people get to and from", () => {
    expect(ways).toHaveLength(2);
    expect(walk.allows([box(0, 1.5, 3, 2.3)], ways, [])).toBe(true);
    expect(walk.allows([box(0, 1.5, 7.6, 2.3)], ways, [])).toBe(false);
  });

  it("are at least 0.7 m wide", () => {
    expect(walk.allows([box(0, 1.5, 6.6, 2.3)], ways, [])).toBe(true);
    expect(walk.allows([box(0, 1.5, 7.2, 2.3)], ways, [])).toBe(false);
  });

  it("lead to every part of the room, but not to the corner behind a chair", () => {
    // A sofa that leaves half a metre at each end, and what is behind it.
    expect(walk.allows([box(4, 0.5, 5, 3.3)], ways, [])).toBe(false);
    expect(walk.allows([box(4, 0.5, 5, 2.6)], ways, [])).toBe(true);
    expect(walk.allows([box(6.6, 0.5, 7, 3.8)], ways, [])).toBe(true);
  });

  it("lead to the pieces that a room is for", () => {
    const far = box(6.6, 1.2, 7.6, 2.4);
    expect(walk.allows([far], ways, [far])).toBe(true);
    expect(walk.allows([far, box(5.6, 0, 5.8, 3.8)], ways, [far])).toBe(false);
  });
});
