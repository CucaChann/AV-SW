import { describe, expect, it } from "vitest";
import { distance, isInside, signedArea } from "../../geometry";
import type { Point } from "../../types";
import { openRings, simplified, walksAround } from "./solids";

const box = (left: number, top: number, right: number, bottom: number): Point[] => [[left, top], [right, top], [right, bottom], [left, bottom]];
/** Holes run the other way around. */
const hole = (...sides: [number, number, number, number]) => box(...sides).reverse();

/** Sides that cross each other; neighbors touch and don't count. */
function crossings(outline: Point[]) {
  const side = (a: Point, b: Point, p: Point) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  let found = 0;
  for (let i = 0; i < outline.length; i += 1) for (let j = i + 2; j < outline.length; j += 1) {
    if (i === 0 && j === outline.length - 1) continue;
    const [a, b, c, d] = [outline[i], outline[i + 1], outline[j], outline[(j + 1) % outline.length]];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) found += 1;
  }
  return found;
}

describe("walksAround", () => {
  it("goes around an area with its inside to the right, and around its hole the other way", () => {
    const [width, height] = [12, 10];
    const mask = new Uint8Array(width * height);
    for (let y = 2; y < 8; y += 1) for (let x = 2; x < 10; x += 1) mask[y * width + x] = x >= 4 && x < 7 && y >= 4 && y < 6 ? 0 : 1;
    const areas = walksAround(mask, { width, height }).map(({ corners }) => signedArea(corners));
    expect(areas).toEqual([48, -6]);
  });
});

describe("simplified", () => {
  it("turns the steps of a slanted edge into one side", () => {
    const steps: Point[] = Array.from({ length: 20 }, (_, i): Point[] => [[i * 10, i], [i * 10 + 10, i]]).flat();
    expect(simplified([...steps, [200, 60], [0, 60]], 1.15)).toHaveLength(4);
  });
});

describe("openRings", () => {
  it("leaves an area without holes alone", () => {
    expect(openRings(box(0, 0, 10, 5), [])).toEqual(box(0, 0, 10, 5));
  });

  it("cuts a house with many rooms open into one simple outline", () => {
    const rooms = Array.from({ length: 12 }, (_, i) => hole(5 + (i % 4) * 50, 5 + Math.floor(i / 4) * 40, 50 + (i % 4) * 50, 40 + Math.floor(i / 4) * 40));
    const outline = openRings(box(0, 0, 205, 125), rooms);
    const size = 205 * 125 - 12 * 45 * 35;
    expect(Math.abs(signedArea(outline) - size)).toBeLessThan(12 * 5 * 0.03);
    expect(signedArea(outline)).toBeGreaterThan(0);
    expect(crossings(outline)).toBe(0);
    for (const [x, y, inside] of [[2, 60, true], [52, 20, true], [25, 20, false], [190, 100, false], [100, 42, true]] as const) expect(isInside(outline, [x, y])).toBe(inside);
    // The cuts are where the walls are thin, and no two corners are at the same place.
    for (const [i, p] of outline.entries()) expect(distance(p, outline[(i + 1) % outline.length])).toBeGreaterThan(0.005);
  });

  it("joins rooms that are inside a thick block through each other", () => {
    const outline = openRings(box(0, 0, 300, 300), [hole(100, 100, 140, 200), hole(144, 100, 200, 200)]);
    expect(crossings(outline)).toBe(0);
    expect(signedArea(outline)).toBeCloseTo(90000 - 4000 - 5600, -1);
  });
});
