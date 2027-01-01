import { describe, expect, it } from "vitest";
import { dice } from "../testing/raster";
import { inkOf, type Pixels } from "./ink";

function picture(width: number, height: number, at: (x: number, y: number) => number, clear?: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = at(x, y);
    data.set([value, value, value, clear ? clear(x, y) : 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
/** A wall across and a thin line. */
const isWall = (x: number, y: number) => x > 60 && x < 540 && y >= 100 && y < 118;
const isLine = (x: number, y: number) => x > 60 && x < 540 && (y === 200 || y === 201);
const isInk = (x: number, y: number) => isWall(x, y) || isLine(x, y);
const at = ({ ink, width }: { ink: Uint8Array; width: number }, x: number, y: number) => ink[y * width + x];

describe("inkOf", () => {
  it("sees the same wall and line in even and in uneven light", () => {
    for (const light of [(): number => 255, (x: number, y: number) => 250 - x * 0.18 - y * 0.12]) {
      const map = inkOf(picture(600, 400, (x, y) => light(x, y) * (isInk(x, y) ? 0.15 : 1)));
      for (const [x, y] of [[80, 109], [500, 109], [80, 200], [500, 200]]) expect(at(map, x, y)).toBeGreaterThan(190);
      for (const [x, y] of [[80, 60], [500, 60], [80, 300], [560, 380]]) expect(at(map, x, y)).toBeLessThan(12);
      expect(map.inverted).toBe(false);
    }
  });

  it("turns light lines on a dark ground around", () => {
    const map = inkOf(picture(600, 400, (x, y) => (isInk(x, y) ? 240 : 30)));
    expect(map.inverted).toBe(true);
    expect(at(map, 300, 109)).toBeGreaterThan(190);
    expect(at(map, 300, 300)).toBeLessThan(12);
  });

  it("reads lines on nothing at all, dark and light ones", () => {
    for (const color of [0, 255]) {
      const map = inkOf(picture(600, 400, () => color, (x, y) => (isInk(x, y) ? 255 : 0)));
      expect(at(map, 300, 109)).toBeGreaterThan(190);
      expect(at(map, 300, 300)).toBeLessThan(12);
    }
  });

  it("measures the grain of the paper", () => {
    const roll = dice(3);
    const map = inkOf(picture(600, 400, (x, y) => (isInk(x, y) ? 40 : 235) + (roll() + roll() + roll() - 1.5) * 8));
    // A spread of 4 on paper that is a little gray.
    expect(map.noise).toBeGreaterThan(3.5);
    expect(map.noise).toBeLessThan(5.2);
    expect(inkOf(picture(600, 400, (x, y) => (isInk(x, y) ? 40 : 235))).noise).toBe(0);
  });

  it("leaves out the table around a sheet of paper, but not a shadow on it", () => {
    const roll = dice(4);
    const isSheet = (x: number, y: number) => x > 90 && x < 520 && y > 60 && y < 340;
    const table = (x: number, y: number) => (isSheet(x, y) ? (isInk(x, y) && x > 140 && x < 480 ? 40 : 230) : 70 + roll() * 30);
    const map = inkOf(picture(600, 400, table));
    expect(map.inverted).toBe(false);
    expect(at(map, 300, 109)).toBeGreaterThan(150);
    let beside = 0;
    for (let y = 0; y < 400; y += 1) for (let x = 0; x < 600; x += 1) if (!isSheet(x, y)) beside = Math.max(beside, at(map, x, y));
    expect(beside).toBe(0);

    // A narrow strip of a table that isn't lit evenly.
    const strip = inkOf(picture(600, 400, (x, y) => (x > 14 && x < 588 && y > 12 && y < 390 ? (isInk(x, y) ? 40 : 230) : 60 + x * 0.1)));
    expect(at(strip, 5, 200)).toBe(0);
    expect(at(strip, 300, 109)).toBeGreaterThan(150);

    const shaded = inkOf(picture(600, 400, (x, y) => (240 - x * 0.25) * (isInk(x, y) ? 0.2 : 1)));
    expect(at(shaded, 530, 109)).toBeGreaterThan(170);
  });

  it("keeps thick walls that run along the edge of the picture", () => {
    // One room up close, and a wall that the picture cuts off.
    const room = inkOf(picture(600, 400, (x, y) => (x < 34 || x >= 566 || y < 34 || y >= 366 ? 25 : 255)));
    for (const [x, y] of [[15, 200], [300, 15], [585, 200], [300, 385]]) expect(at(room, x, y)).toBeGreaterThan(190);
    const cut = inkOf(picture(600, 400, (x, y) => (x > 40 && x < 80 && y > 250 ? 25 : 255)));
    expect(at(cut, 60, 380)).toBeGreaterThan(190);
  });

  it("doesn't take thick walls around one room for a table with the room as the sheet on it", () => {
    const isRing = (x: number, y: number) => x >= 60 && x < 540 && y >= 50 && y < 350 && (x < 86 || x >= 514 || y < 76 || y >= 324);
    const room = inkOf(picture(600, 400, (x, y) => (isRing(x, y) ? 25 : 255)));
    for (const [x, y] of [[73, 200], [300, 63], [527, 200], [300, 337]]) expect(at(room, x, y)).toBeGreaterThan(190);
    for (const [x, y] of [[30, 200], [300, 200], [300, 380]]) expect(at(room, x, y)).toBeLessThan(12);
  });
});
