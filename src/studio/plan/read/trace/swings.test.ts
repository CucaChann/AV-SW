import { describe, expect, it } from "vitest";
import { quartered, runsOn } from "./swings";

const arc = (from: number, to: number, radius = 60) => ({ x: 100, y: 100, radius, from, to, pen: 1, first: 0 });

describe("quartered", () => {
  it("ends a swing at its door and at the wall, also in a turned drawing", () => {
    expect(quartered(arc(268, 371), 0)).toMatchObject({ from: 270, to: 360 });
    expect(quartered(arc(2.5, 90), 2)).toMatchObject({ from: 2, to: 92 });
    expect(quartered(arc(-90, -2), 0)).toMatchObject({ from: 270, to: 360 });
  });

  it("leaves whole circles, other arcs, and doors in slanted walls alone", () => {
    for (const other of [arc(0, 360), arc(10, 50), arc(135, 226), arc(0, 91, 9)]) expect(quartered(other, 0)).toEqual(other);
  });
});

describe("runsOn", () => {
  it("gives the end of the wall that a swing ran on into", () => {
    const whole = arc(270, 372);
    const [line, ...others] = runsOn(whole, quartered(whole, 0));
    expect(others).toHaveLength(0);
    // From the end of the swing, straight on.
    expect(line.a).toEqual([expect.closeTo(160, 6), expect.closeTo(100, 6)]);
    expect(line.b).toEqual([expect.closeTo(160, 6), expect.closeTo(100 + (12 * Math.PI * 60) / 180, 6)]);
  });

  it("gives nothing for a clean swing, also when its angles are counted from another turn", () => {
    for (const whole of [arc(270, 361), arc(-90, 1), arc(271, 359)]) expect(runsOn(whole, quartered(whole, 0))).toEqual([]);
  });
});
