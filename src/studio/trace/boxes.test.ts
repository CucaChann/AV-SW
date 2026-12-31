import { describe, expect, it } from "vitest";
import { BOX, createBoxes } from "./boxes";
import { createGuide } from "./guide";
import { hash, OUT, pair } from "./sampling";

/** Smallest x, y and z of a room, then the largest. */
const ROOM = [-2, 0, -3, 2, 2.6, 3];

describe("boxes", () => {
  it("tells places and the way surfaces face apart", () => {
    const boxes = createBoxes(ROOM);
    const floor = boxes.sideOf(0.1, 0, 0.1, 0, 1, 0);
    expect(boxes.sideOf(0.2, 0, 0.2, 0, 1, 0)).toBe(floor);
    expect(boxes.sideOf(0.1, 0, 0.1, 0, -1, 0)).not.toBe(floor);
    expect(boxes.sideOf(0.1 + BOX, 0, 0.1, 0, 1, 0)).not.toBe(floor);
    for (const [x, y, z] of [[-9, -9, -9], [9, 9, 9], [2, 2.6, 3]]) {
      const side = boxes.sideOf(x, y, z, 1, 0, 0);
      expect(side).toBeGreaterThanOrEqual(0);
      expect(side).toBeLessThan(boxes.sides);
    }
  });
});

describe("guide", () => {
  it("sends more rays where light came from, and says how many more", () => {
    const boxes = createBoxes(ROOM);
    const guide = createGuide(boxes);
    const side = boxes.sideOf(0, 0, 0, 0, 1, 0);
    // Light comes from one corner of the directions only.
    const bright = (a: number, b: number) => (a > 0.5 && b < 0.25 ? 8 : 0);
    let there = 0;
    let estimate = 0;
    const rounds = 60000;
    for (let i = 0; i < rounds; i += 1) {
      pair(i, hash(7, 1), 0);
      const likelier = guide.aim(side, OUT[0], OUT[1]);
      const light = bright(OUT[0], OUT[1]);
      guide.learn(light);
      if (i < rounds / 2) continue;
      if (light > 0) there += 1;
      estimate += light / likelier;
    }
    // One in eight without guiding.
    expect(there / (rounds / 2)).toBeGreaterThan(0.5);
    // And the average stays what it is: 8 / 8.
    expect(estimate / (rounds / 2)).toBeCloseTo(1, 1);
  });
});
