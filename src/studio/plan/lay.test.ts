import { describe, expect, it } from "vitest";
import { toPlan, toSheet, underlayOf, type Laid } from "./lay";
import { placeOnSheet } from "./testing/draw";
import type { Point } from "./types";

const laid: Laid = { meters: 0.0254, origin: [300, 200], turn: 30 };

describe("laying a sheet under a plan", () => {
  it("goes there and back", () => {
    expect(toPlan(laid)([300, 200])).toEqual([0, 0]);
    // 100 inches to the right on the sheet end up 30 degrees clockwise from there.
    const [x, z] = toPlan(laid)([400, 200]);
    expect([x, z]).toEqual([expect.closeTo(2.54 * Math.cos(Math.PI / 6), 9), expect.closeTo(1.27, 9)]);
    const p: Point = [123.4, -56.7];
    expect(toSheet(laid)(toPlan(laid)(p))).toEqual([expect.closeTo(p[0], 9), expect.closeTo(p[1], 9)]);
  });

  it("undoes what turned a drawing on its sheet", () => {
    const on = { meters: 0.01, turn: -25 };
    const back = toPlan({ meters: 0.01, origin: placeOnSheet(on)([0, 0]), turn: 25 });
    const [x, z] = back(placeOnSheet(on)([3, 4]));
    expect([x, z]).toEqual([expect.closeTo(3, 9), expect.closeTo(4, 9)]);
  });

  it("places the picture by its middle", () => {
    const sheet = { name: "plan.pdf", bounds: { left: 0, top: 0, right: 600, bottom: 400 }, picture: { image: "data:", width: 1200, height: 800 } };
    const under = underlayOf(sheet, { ...laid, turn: 0 })!;
    expect(under).toMatchObject({ name: "plan.pdf", x: 0, z: 0, turn: 0 });
    expect(under.width).toBeCloseTo(15.24, 9);
    expect(under.depth).toBeCloseTo(10.16, 9);
    expect(underlayOf({ ...sheet, picture: null }, laid)).toBeUndefined();
  });
});
