import { describe, expect, it } from "vitest";
import { circleThrough, steadyFit, straightThrough } from "./fit";

const track = (count: number, at: (i: number) => [number, number]) => {
  const points = Array.from({ length: count }, (_, i) => at(i));
  return { x: points.map(([x]) => x), y: points.map(([, y]) => y) };
};
/** Rounded to whole pixels, like the track of a stroke. */
const rounded = ([x, y]: [number, number]): [number, number] => [Math.round(x), Math.round(y)];

describe("straightThrough", () => {
  it("finds the direction the points run in", () => {
    const line = straightThrough(track(50, (i) => [100 - i * 0.6, 20 + i * 0.8]), 0, 50);
    expect([line.dx, line.dy]).toEqual([expect.closeTo(-0.6, 6), expect.closeTo(0.8, 6)]);
    expect(line.most).toBeLessThan(1e-6);
  });

  it("isn't thrown off by the steps of the pixels", () => {
    const line = straightThrough(track(200, (i) => rounded([i, i * 0.03])), 0, 200);
    expect(line.dy / line.dx).toBeCloseTo(0.03, 2);
    expect(line.most).toBeLessThan(0.8);
  });
});

describe("circleThrough", () => {
  it("finds the circle of a quarter turn in whole pixels", () => {
    const circle = circleThrough(track(90, (i) => rounded([200 + Math.cos((i * Math.PI) / 180) * 64, 100 + Math.sin((i * Math.PI) / 180) * 64])), 0, 90)!;
    expect(Math.hypot(circle.x - 200, circle.y - 100)).toBeLessThan(0.6);
    expect(Math.abs(circle.radius - 64)).toBeLessThan(0.6);
  });

  it("finds none in points on a line", () => {
    expect(circleThrough(track(40, (i) => [i * 3, i * 2]), 0, 40)).toBeNull();
  });
});

describe("steadyFit", () => {
  it("leaves out the places where another line is attached", () => {
    const places = Array.from({ length: 60 }, (_, i) => i - 30);
    const fit = steadyFit(places, places.map((place, i) => (i > 20 && i < 30 ? 3 : 0.4 + place * 0.01)))!;
    expect(fit.offset).toBeCloseTo(0.4, 6);
    expect(fit.slope).toBeCloseTo(0.01, 6);
    expect(fit.share).toBeCloseTo(51 / 60, 6);
  });
});
