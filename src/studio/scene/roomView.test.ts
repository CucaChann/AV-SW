import { describe, expect, it } from "vitest";
import { startFromPlan } from "../model/fromPlan";
import { HOUSES } from "../plan/testing/houses";
import { lookInto, lookOver } from "./roomView";
import { isIn, shellOf } from "./shell";

describe.each(Object.keys(HOUSES) as Array<keyof typeof HOUSES>)("views of the %s", (id) => {
  const { room } = startFromPlan(HOUSES[id], { name: id, height: 2.8 });

  it("stand inside the room they look into, at eye level", () => {
    for (const space of shellOf(room).spaces) {
      const { position, target } = lookInto(space);
      expect(isIn(space, [position[0], position[2]]), `${space.name} from ${position}`).toBe(true);
      expect(position[1]).toBeGreaterThan(1.2);
      expect(position[1]).toBeLessThan(1.8);
      expect(Math.hypot(target[0] - position[0], target[2] - position[2])).toBeGreaterThan(0.4);
    }
  });

  it("look down on the whole floor", () => {
    const { position, target } = lookOver(room);
    expect(position[1]).toBeGreaterThan(room.height * 2);
    const { left, right, top, bottom } = shellOf(room).bounds;
    expect(target[0]).toBeCloseTo((left + right) / 2, 6);
    expect(target[2]).toBeCloseTo((top + bottom) / 2, 6);
    expect(position[2]).toBeGreaterThan(target[2]);
  });
});
