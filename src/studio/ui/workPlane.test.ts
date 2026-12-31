import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { TEMPLATES } from "../model/templates";
import { planePoints, summarize } from "./workPlane";

describe("light at table height", () => {
  it("covers the room evenly, half a step in from the walls", () => {
    const room = TEMPLATES.find((template) => template.id === "empty")!.build(studioCatalog());
    const points = planePoints(room);
    const xs = [...new Set(Array.from(points).filter((_, i) => i % 3 === 0))].sort((a, b) => a - b);
    const gap = xs[1] - xs[0];
    expect(gap).toBeLessThanOrEqual(0.5);
    expect(xs[0] + room.room.width / 2).toBeCloseTo(gap / 2, 4);
    expect(xs[xs.length - 1]).toBeCloseTo(-xs[0], 4);
    expect(points[1]).toBeCloseTo(room.view.workPlane, 5);
  });

  it("leaves out points inside furniture", () => {
    expect(summarize([0, 100, 0, 300, 200])).toEqual({ average: 200, low: 100, high: 300 });
    expect(summarize([0, 0])).toBeNull();
  });
});
