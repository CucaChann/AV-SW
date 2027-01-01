import { describe, expect, it } from "vitest";
import { daylightAt, DEFAULT_SITE } from "../daylight/daylight";
import { startFromPlan } from "../model/fromPlan";
import type { Moment } from "../model/types";
import { luminanceOf, type Rgb } from "../photometry/color";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { facadeOf } from "../scene/facade";
import { FacadeLook, facadeTones } from "./facade";

const villa = startFromPlan(HOUSES.villa, { name: "villa", height: 2.7 });
const shape = facadeOf(villa, buildScene(villa).openings)!;
const south = (face: { normal: readonly number[] }) => face.normal[1] > 0.99;

/** Brightness of every corner of a kind on the south wall or the east wall of the notch. */
function tonesOf(moment: Partial<Moment>, kind: "wall" | "trim", isSouth: boolean) {
  const tones = facadeTones(shape, daylightAt(DEFAULT_SITE, { day: 265, time: 720, sky: "clear", moon: false, ...moment }));
  return shape.parts.flatMap(({ face, kind: own, to }, i) => {
    if (own !== kind || south(face) !== isSouth) return [];
    const from = shape.parts[i - 1]?.to ?? 0;
    return Array.from({ length: to - from }, (_, k) => [...tones.subarray((from + k) * 3, (from + k) * 3 + 3)] as unknown as Rgb);
  });
}
const brightest = (tones: Rgb[]) => Math.max(...tones.map(luminanceOf));
const darkest = (tones: Rgb[]) => Math.min(...tones.map(luminanceOf));

describe("how the outside of a home looks", () => {
  it("is bright in the sun, dim in its own shadow, and never more than white", () => {
    // In the morning the sun is on the east wall. The west side of the notch keeps it off the south wall in the afternoon.
    const [east, later] = [tonesOf({ time: 9 * 60 }, "wall", false), tonesOf({ time: 16 * 60 }, "wall", false)];
    expect(brightest(east)).toBeGreaterThan(2 * brightest(later));
    const afternoon = tonesOf({ time: 16 * 60 }, "wall", true);
    expect(brightest(afternoon)).toBeGreaterThan(1.8 * darkest(afternoon));
    for (const tones of [east, later, afternoon]) for (const tone of tones) for (const value of tone) expect(value).toBeLessThanOrEqual(1);
  });

  it("has darker doors and roof edges than walls, and is all but black at night", () => {
    for (const isSouth of [true, false]) expect(brightest(tonesOf({ sky: "overcast" }, "trim", isSouth))).toBeLessThan(0.4 * darkest(tonesOf({ sky: "overcast" }, "wall", isSouth)));
    const night = brightest(tonesOf({ time: 23 * 60 }, "wall", true));
    expect(night).toBeLessThan(0.1);
    expect(brightest(tonesOf({ time: 23 * 60, moon: true }, "wall", true))).toBeGreaterThan(night);
  });

  it("goes over from one moment to the next, and is a number at any time", () => {
    const look = new FacadeLook();
    const [noon, night] = [720, 1380].map((time) => daylightAt(DEFAULT_SITE, { day: 265, time, sky: "clear", moon: false }));
    const painted = (white: number, whiteBefore: number) => {
      const out = new Float32Array(shape.positions.length);
      look.paint(out, white, whiteBefore);
      return out;
    };
    const ofWhite = (moment: typeof noon, white: number) => facadeTones(shape, moment).map((tone) => tone * white);
    // Walls and sky come in any order, and the first look has none before it.
    look.build(shape);
    look.show(noon, true);
    expect(painted(10, 0)).toEqual(ofWhite(noon, 10));
    look.show(night, true);
    expect(painted(0, 10)).toEqual(ofWhite(noon, 10));
    expect(painted(1, 0)).toEqual(ofWhite(night, 1));
    look.build(shape);
    expect(painted(0, 1)).toEqual(ofWhite(night, 1));
    look.build(null);
    expect(painted(1, 1).every((value) => value === 0)).toBe(true);
  });
});
