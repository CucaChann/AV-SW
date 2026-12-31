import { describe, expect, it } from "vitest";
import { grown, opened, piecesOf, withCorners } from "./mask";

/** Pictures as text: # is dark. */
const maskOf = (rows: string[]) => ({ mask: Uint8Array.from(rows.join(""), (letter) => (letter === "#" ? 1 : 0)), size: { width: rows[0].length, height: rows.length } });
const shown = (mask: Uint8Array, width: number) => Array.from({ length: mask.length / width }, (_, y) => Array.from(mask.subarray(y * width, (y + 1) * width), (v) => (v ? "#" : ".")).join(""));

const WALL = [
  "............",
  ".########...",
  ".########...",
  ".########...",
  "....#.......",
  "....#.......",
  "....#.......",
  "............",
];

describe("opened", () => {
  it("keeps a wall and loses the line that ends at it", () => {
    const { mask, size } = maskOf(WALL);
    expect(shown(opened(mask, size, 3), 12)).toEqual(WALL.map((row, y) => (y > 3 ? "............" : row)));
    expect(opened(mask, size, 4).some((value) => value > 0)).toBe(false);
  });
});

describe("grown", () => {
  it("adds pixels on every side, also at the edges of the picture", () => {
    const { mask, size } = maskOf(["#....", ".....", ".....", "....."]);
    expect(shown(grown(mask, size, 1), 5)).toEqual(["##...", "##...", ".....", "....."]);
    const { mask: middle } = maskOf([".....", "..#..", ".....", "....."]);
    expect(shown(grown(middle, size, 1), 5)).toEqual([".###.", ".###.", ".###.", "....."]);
  });
});

describe("piecesOf", () => {
  it("numbers what is connected, across corners only when asked to", () => {
    const { mask, size } = maskOf(["##...", "..#..", "....#"]);
    expect(piecesOf(mask, size, false).pieces.map(({ pixels }) => pixels)).toEqual([2, 1, 1]);
    const { pieces } = piecesOf(mask, size, true);
    expect(pieces[0]).toMatchObject({ pixels: 3, left: 0, right: 3, top: 0, bottom: 2 });
  });
});

describe("withCorners", () => {
  it("gives a cut corner back, and leaves out a line that only ends at the wall", () => {
    const { mask, size } = maskOf(WALL);
    const cut = maskOf(WALL.map((row, y) => (y === 1 ? "...######..." : y > 3 ? "............" : row)));
    expect(shown(withCorners(cut.mask, mask, size, 9), 12)).toEqual(WALL.map((row, y) => (y > 3 ? "............" : row)));
  });
});
