import { describe, expect, it } from "vitest";
import { planOf } from "./testing/planOf";
import { holdOpening, tidyDraft } from "./tidy";
import type { PlanOpening } from "./types";

const door: PlanOpening = { id: "o", wallId: "w0", kind: "door", at: 1, width: 0.8, sill: 0, head: 2.05 };

describe("tidyDraft", () => {
  it("joins corners in the same place and drops what is left over", () => {
    const plan = planOf([[0, 0, 4, 0], [4.003, 0, 4, 3], [4, 3, 4, 3.002], [0, 0.001, 4, 0.002]]);
    const { plan: tidied } = tidyDraft({ plan: { ...plan, corners: [...plan.corners, { id: "loose", x: 9, z: 9 }] }, openings: [] });
    expect(tidied.walls.map(({ id }) => id)).toEqual(["w0", "w1"]);
    expect(tidied.corners).toHaveLength(3);
    expect(tidied.walls[1].from).toBe(tidied.walls[0].to);
  });

  it("keeps openings inside their walls and drops the ones that lost theirs", () => {
    const draft = { plan: planOf([[0, 0, 4, 0]]), openings: [{ ...door, at: 3.9 }, { ...door, id: "gone", wallId: "w7" }] };
    expect(tidyDraft(draft).openings).toEqual([{ ...door, at: 3.58 }]);
  });
});

describe("holdOpening", () => {
  it("moves, narrows or gives up an opening", () => {
    expect(holdOpening(door, 4)).toBe(door);
    expect(holdOpening({ ...door, at: 0 }, 4)?.at).toBeCloseTo(0.42, 9);
    expect(holdOpening(door, 0.6)?.width).toBeCloseTo(0.56, 9);
    expect(holdOpening(door, 0.2)).toBeNull();
  });
});
