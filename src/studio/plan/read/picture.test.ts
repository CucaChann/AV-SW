import { describe, expect, it } from "vitest";
import { findPlan } from "../detect";
import { boundsOf } from "../geometry";
import { placeRooms, pointsOf } from "../rooms";
import { drawPlan, PLAIN, type Style } from "../testing/draw";
import { HOUSES } from "../testing/houses";
import { planOf } from "../testing/planOf";
import type { PlanDraft } from "../types";
import { traceImage, traceScan } from "./picture";
import { compare } from "./testing/compare";
import { photograph, print, type Paper } from "./testing/raster";

const FULL: Partial<Style> = { furniture: true, dimensions: "feet" };
type Case = [
  name: string,
  home: keyof typeof HOUSES,
  style: Partial<Style>,
  paper: Paper & { colored?: boolean },
  /** At least this share of the wall faces and of the door swings; at most this many false walls, and pixels off on average. */
  wanted: { walls: number; swings: number; falseWalls?: number; off?: number },
];

/** Small versions of what comes in. Measured results are a little better than what is asked for here. */
const CASES: Case[] = [
  ["a sharp plan with two lines per wall", "flat", { walls: "double", ...FULL }, { scale: 70 }, { walls: 0.99, swings: 1, off: 0.1 }],
  ["black walls, small", "villa", { walls: "filled", ...FULL }, { scale: 42 }, { walls: 0.99, swings: 0.9, off: 0.15 }],
  // The faces of the fill are half a pen outside of the lines that were compared.
  ["gray walls between lines", "flat", { walls: "double-filled", ...FULL }, { scale: 70, shade: 0.6 }, { walls: 0.98, swings: 1, off: 0.7 }],
  ["hatched walls", "flat", { walls: "hatched", ...FULL }, { scale: 90 }, { walls: 0.98, swings: 1, off: 0.15 }],
  ["one thick line per wall", "flat", { walls: "single-thick", ...FULL }, { scale: 70 }, { walls: 0.98, swings: 1, off: 0.2 }],
  ["a scan, turned and with specks", "flat", { walls: "filled", ...FULL }, { scale: 75, turn: -1.7, blur: 0.8, noise: 0.04, specks: 60 }, { walls: 0.98, swings: 0.75, off: 0.2 }],
  ["a photo of thin lines in uneven light", "flat", { walls: "double", ...FULL }, { scale: 100, turn: 2.4, blur: 1, noise: 0.03, shadow: 0.5, jpeg: 75 }, { walls: 0.97, swings: 0.75, falseWalls: 2, off: 0.15 }],
  ["a listing with colored rooms", "flat", { walls: "filled", ...FULL }, { scale: 60, jpeg: 60, colored: true }, { walls: 0.99, swings: 1, off: 0.15 }],
  ["a listing with gray walls", "bay", { walls: "filled", ...FULL }, { scale: 70, jpeg: 60, shade: 0.55, colored: true }, { walls: 0.98, swings: 0.75, off: 0.25 }],
  ["white lines on blue", "flat", { walls: "double", ...FULL }, { scale: 70, ground: "blue" }, { walls: 0.99, swings: 1, off: 0.1 }],
];

describe("traceImage", () => {
  it.each(CASES)("reads %s", (name, home, style, { colored, ...paper }, wanted) => {
    const strokes = drawPlan(HOUSES[home], { ...PLAIN, ...style });
    const rooms = colored ? placeRooms(HOUSES[home].plan).rooms.map(({ area }) => pointsOf(area.sides)) : undefined;
    const made = print(strokes, { ...paper, rooms });
    const found = compare(traceImage(made.pixels, { name, paper: null }), HOUSES[home], strokes, made, paper.scale, paper.turn ?? 0);
    expect(found.walls).toBeGreaterThanOrEqual(wanted.walls);
    expect(found.off).toBeLessThan(wanted.off ?? 0.2);
    expect(found.falseWalls).toBeLessThanOrEqual(wanted.falseWalls ?? 0);
    expect(found.swings).toBeGreaterThanOrEqual(wanted.swings);
    // Mostly letters that touch furniture.
    expect(found.falseLines).toBeLessThan(0.1);
  }, 30_000);

  it("finds every room where the walls are drawn right through, without a gap for a door", () => {
    const thick = planOf([[0, 0, 6.687, 0, 0.3], [6.687, 0, 6.687, 6.453, 0.3], [6.687, 6.453, 0, 6.453, 0.3], [0, 6.453, 0, 0, 0.3]]);
    const homes: Array<[name: string, draft: PlanDraft, rooms: number]> = [["villa", HOUSES.villa, 12], ["manor", HOUSES.manor, 10], ["one room with thick walls", { plan: placeRooms(thick).plan, openings: [] }, 1]];
    for (const [name, { plan }, rooms] of homes) for (const scale of [60, 86.7]) {
      const { pixels } = print(drawPlan({ plan, openings: [] }, { ...PLAIN, walls: "filled", labels: false }), { scale });
      expect(findPlan(traceImage(pixels, { name, paper: null }), { meters: 1 / scale }).draft.plan.rooms, `${name}, ${scale}`).toHaveLength(rooms);
    }
  }, 60_000);

  it("makes a photo that was taken at an angle square, and finds every room in its true proportions", () => {
    const shapeOf = ({ corners }: PlanDraft["plan"]) => {
      const { left, right, top, bottom } = boundsOf(corners.map(({ x, z }) => [x, z]));
      return (right - left) / (bottom - top);
    };
    const scale = 90;
    for (const [home, walls, angles] of [["villa", "filled", [[2, 0], [9, 4]]], ["flat", "double", [[-3, 3]]]] as const) {
      const sheet = print(drawPlan(HOUSES[home], { ...PLAIN, walls, ...FULL }), { scale, blur: 0.6, noise: 0.01, shadow: 0.3, jpeg: 85 }).pixels;
      // On a scanner and on a screen nothing is at an angle.
      const straight = traceScan(sheet, { name: home, paper: null });
      expect(straight.square).toBeNull();
      const { plan: known } = findPlan(straight.sheet, { meters: 1 / scale }).draft;
      for (const [upper, left] of angles) {
        const which = `${home}, ${upper} and ${left} degrees`;
        const { sheet: found, square } = traceScan(photograph(sheet, upper, left), { name: home, paper: null });
        expect(found.bounds, which).toEqual({ left: 0, top: 0, right: square?.width, bottom: square?.height });
        const { plan } = findPlan(found, { meters: 1 / scale }).draft;
        expect(plan.rooms, which).toHaveLength(known.rooms.length);
        expect(Math.abs(shapeOf(plan) / shapeOf(known) - 1), which).toBeLessThan(0.01);
      }
    }
  }, 120_000);

  it("describes the picture as a sheet in pixels, the same every time", () => {
    const { pixels } = print(drawPlan(HOUSES.flat, { ...PLAIN, walls: "filled" }), { scale: 45 });
    const sheet = traceImage(pixels, { name: "plan.png", paper: 0.0001 });
    expect(sheet).toMatchObject({ name: "plan.png", source: "picture", unit: null, paper: 0.0001, picture: null, texts: [], layers: [""] });
    expect(sheet.bounds).toEqual({ left: 0, top: 0, right: pixels.width, bottom: pixels.height });
    expect(sheet.fills.length).toBeGreaterThan(3);
    for (const { from, to } of sheet.arcs) expect(to).toBeGreaterThan(from);
    expect(traceImage(pixels, { name: "plan.png", paper: 0.0001 })).toEqual(sheet);
  }, 30_000);
});
