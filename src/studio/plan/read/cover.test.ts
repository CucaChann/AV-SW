import { expect, it } from "vitest";
import { isInside } from "../geometry";
import type { Point } from "../types";
import { loopsFrom, uncover } from "./cover";
import { Collector } from "./ink";

const box = (x: number, y: number, wide: number, high: number): Point[] => [[x, y], [x + wide, y], [x + wide, y + high], [x, y + high]];
/** Whole numbers below `count` that look random and are the same every time. */
let seed = 4;
const pick = (count: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * count);
};
const run = (ink: Collector) => {
  const hiding = uncover(ink, { most: 0.1 });
  while (!hiding.next().done);
};

it("takes an outline that goes to its holes and back apart again", () => {
  const outline: Point[] = [[0, 0], [2, 2], [2, 4], [4, 4], [4, 2], [2, 2], [0, 0], [10, 0], [10, 10], [0, 10]];
  expect(loopsFrom(outline).map((loop) => loop.length).sort()).toEqual([4, 4]);
  expect(loopsFrom(box(0, 0, 5, 5))).toEqual([box(0, 0, 5, 5)]);
});

it("leaves the walls of houses that are painted as white rooms, doors and windows on a dark floor", () => {
  let wrong = 0;
  for (let round = 0; round < 150; round += 1) {
    const floor = box(0, 0, 100, 80);
    // Rooms with walls of 4 between them, then boxes whose sides often lie exactly on those of the rooms and of each other.
    const [columns, rows] = [1 + pick(3), 1 + pick(3)];
    const [wide, high] = [Math.floor(96 / columns), Math.floor(76 / rows)];
    const covers = Array.from({ length: columns * rows }, (_, i) => box(4 + (i % columns) * wide, 4 + Math.floor(i / columns) * high, wide - 4, high - 4));
    for (let k = 0; k < 8; k += 1) {
      const [x, y, over, step] = [pick(columns + 1) * wide, pick(rows + 1) * high, pick(2), pick(3) * 5];
      covers.push(pick(2) ? box(x - over, Math.min(76, 4 + y + step), 4 + over * 2, 10) : box(Math.min(90, 4 + x + step), y - over, 10, 4 + over * 2));
    }
    const ink = new Collector();
    ink.fill(floor, 0, ink.layer("walls"));
    for (const cover of covers) ink.cover(pick(2) ? cover : [...cover].reverse(), 1);
    run(ink);
    for (let k = 0; k < 60; k += 1) {
      const p: Point = [pick(100) + 0.5, pick(80) + 0.5];
      const dark = ink.fills.filter(({ outline }) => isInside(outline, p)).length;
      if (dark !== (covers.some((cover) => isInside(cover, p)) ? 0 : 1)) wrong += 1;
    }
  }
  expect(wrong).toBe(0);
});
