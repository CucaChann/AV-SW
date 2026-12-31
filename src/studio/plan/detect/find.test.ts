import { describe, expect, it } from "vitest";
import { boundsOf } from "../geometry";
import { toSheet } from "../lay";
import type { Sheet, SheetLine, SheetText } from "../read/types";
import { drawPlan, placeInBuilding, PLAIN, roughen, sheetOf, traced, type OnSheet, type Roughness, type Style } from "../testing/draw";
import { BAY, FLAT, HOUSES, THINGS, VILLA } from "../testing/houses";
import { movePlan, scorePlan } from "../testing/score";
import type { PlanDraft } from "../types";
import { findPlan } from "./index";

type Home = keyof typeof HOUSES;
const HOMES = Object.keys(HOUSES) as Home[];
const FULL: Style = { ...PLAIN, furniture: true, dimensions: "feet", titleBlock: true };
const PDF = (0.0254 / 72) * 48;

/** Draws a home, finds it again and compares. */
function again(home: Home, style: Partial<Style>, on: OnSheet, rough?: Roughness) {
  const strokes = drawPlan(HOUSES[home], { ...FULL, ...style }, THINGS[home]);
  const drawn = sheetOf(rough ? roughen(strokes, rough, 7) : strokes, on);
  const sheet = on.source === "picture" ? { ...traced(drawn, 3), arcs: drawn.arcs } : drawn;
  const found = findPlan(sheet, { meters: on.meters ?? 0.0254 });
  const [back, put] = [toSheet(found.laid), placeInBuilding(on)];
  return { found, score: scorePlan(movePlan(found.draft, (p) => put(back(p))), HOUSES[home], on.source === "picture" ? 0.1 : 0.08) };
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** How much must be found in a set of drawings on average, and what is right of it: walls, rooms, openings. */
type Goal = { walls: [found: number, right: number]; rooms: [number, number]; openings: [number, number] };

function expectGoal(scores: Array<ReturnType<typeof scorePlan>>, goal: Goal) {
  for (const part of ["walls", "rooms", "openings"] as const) {
    expect(average(scores.map((score) => score[part].found)), `${part} found`).toBeGreaterThanOrEqual(goal[part][0]);
    expect(average(scores.map((score) => score[part].right)), `${part} right`).toBeGreaterThanOrEqual(goal[part][1]);
  }
}

describe("the made-up homes, drawn in many ways with furniture, dimensions and a title block", () => {
  const CLEAN: Goal = { walls: [0.98, 0.97], rooms: [0.95, 0.95], openings: [0.93, 0.93] };
  it.each<[string, Partial<Style>, Goal]>([
    ["two lines", { walls: "double" }, CLEAN],
    ["two lines, windows as boxes, doors as open leaves", { walls: "double", windows: "box", doors: "leaf" }, CLEAN],
    ["two lines, filled", { walls: "double-filled" }, CLEAN],
    ["two lines, hatched", { walls: "hatched" }, { ...CLEAN, openings: [0.9, 0.93] }],
    ["dark areas", { walls: "filled" }, CLEAN],
    ["a thick pen", { walls: "single-thick" }, { ...CLEAN, openings: [0.92, 0.9] }],
    ["one thin line", { walls: "single-thin" }, { ...CLEAN, openings: [0.92, 0.9] }],
    ["two lines, doors as open slabs", { walls: "double", doors: "slab" }, CLEAN],
    ["two lines with those of the drywall inside", { walls: "layered" }, CLEAN],
  ])("walls as %s", (_, style, goal) => {
    expectGoal(HOMES.map((home) => again(home, style, { source: "dxf", meters: 0.0254 }).score), goal);
  }, 30_000);

  it("in a PDF, turned, with lines that are broken, doubled and a few millimeters off", () => {
    const rough = { loose: 0.004, doubled: 0.3, broken: 2 };
    expectGoal(HOMES.flatMap((home) => (["double", "filled", "single-thin"] as const).map((walls) => again(home, { walls }, { source: "pdf", meters: PDF, turn: -30 }, rough).score)), { walls: [0.98, 0.98], rooms: [0.95, 0.95], openings: [0.94, 0.93] });
  }, 30_000);

  it("traced from a picture with two centimeters to a pixel", () => {
    expectGoal(HOMES.flatMap((home) => (["double", "filled"] as const).map((walls) => again(home, { walls }, { source: "picture", meters: 0.02 }).score)), { walls: [0.98, 0.95], rooms: [0.85, 0.9], openings: [0.88, 0.88] });
  }, 30_000);

  it("finds the way every door swings", () => {
    for (const home of HOMES) expect(again(home, { walls: "double" }, { source: "dxf", meters: 0.0254 }).score.swings, home).toBe(1);
  });
});

describe("where the plan lies", () => {
  it("runs along x and z with the middle of the building at zero, however the sheet is turned", () => {
    for (const turn of [0, 17, 90]) {
      const { found } = again("flat", {}, { source: "dxf", meters: 0.001, turn });
      expect(((found.laid.turn + turn + 540) % 360) - 180).toBeCloseTo(0, 1);
      const { left, right, top, bottom } = boundsOf(found.draft.plan.corners.map(({ x, z }) => [x, z]));
      expect([left + right, top + bottom].map(Math.abs).every((off) => off < 0.001)).toBe(true);
      expect(Math.max(right - left, bottom - top)).toBeCloseTo(10.8, 0);
    }
  });

  it("is the same every time", () => {
    expect(again("villa", {}, { source: "dxf" }).found).toEqual(again("villa", {}, { source: "dxf" }).found);
  });
});

/** A sheet by hand, in inches, with every line on a layer. */
const byHand = (lines: Array<[layer: string, x0: number, y0: number, x1: number, y1: number]>, texts: Array<[text: string, x: number, y: number]> = []): Sheet => {
  const layers = [...new Set(["", ...lines.map(([layer]) => layer)])];
  return {
    name: "test",
    source: "dxf",
    bounds: boundsOf(lines.flatMap(([, x0, y0, x1, y1]) => [[x0, y0], [x1, y1]])),
    lines: lines.map(([layer, x0, y0, x1, y1]): SheetLine => ({ a: [x0, y0], b: [x1, y1], pen: 0, layer: layers.indexOf(layer) })),
    arcs: [],
    fills: [],
    texts: texts.map(([text, x, y]): SheetText => ({ text, at: [x, y], width: text.length * 5, height: 8, turn: 0, layer: 0 })),
    layers,
    unit: null,
    paper: null,
    picture: null,
  };
};
const box = (x: number, y: number, w: number, d: number, layer = ""): Array<[string, number, number, number, number]> => [[layer, x, y, x + w, y], [layer, x + w, y, x + w, y + d], [layer, x + w, y + d, x, y + d], [layer, x, y + d, x, y]];
const walled = (x: number, y: number, w: number, d: number) => [...box(x, y, w, d), ...box(x + 6, y + 6, w - 12, d - 12)];
const INCH = { meters: 0.0254 };
const kinds = ({ openings }: PlanDraft) => openings.map(({ kind }) => kind).sort();
const names = ({ plan }: PlanDraft) => plan.rooms.map(({ name }) => name).sort();

describe("drawings with one line for each wall", () => {
  it("takes doors and windows from their layers when the wall runs on, and says that the thickness is a guess", () => {
    const { draft, notes } = findPlan(
      byHand([...box(0, 0, 360, 240, "A-WALL"), ["A-WALL", 230, 0, 230, 240], ["A-WALL", 230, 120, 360, 120], ["A-DOOR", 230, 192, 260, 192], ["A-GLAZ", 55, 0, 145, 0], ["A-GLAZ", 275, 0, 335, 0]], [["LIVING ROOM", 110, 120], ["KITCHEN", 295, 60], ["OFFICE", 295, 200]]),
      INCH,
    );
    expect(names(draft)).toEqual(["Kitchen", "Living room", "Office"]);
    expect(kinds(draft)).toEqual(["door", "window", "window"]);
    expect(draft.openings.find(({ kind }) => kind === "door")!.width).toBeCloseTo(0.762, 3);
    expect(draft.plan.walls.map(({ thickness }) => thickness).sort()).toEqual([0.11, 0.11, 0.15, 0.15, 0.15, 0.15]);
    expect(notes).toEqual(["The walls are drawn as single lines, so their thickness is a guess."]);
  });
});

describe("pieces that are missing", () => {
  const corners = ({ plan }: PlanDraft) => plan.corners.map(({ x, z }) => [x, z].map((value) => Math.round(value * 100) / 100)).sort(([x, z], [u, w]) => x - u || z - w);
  const [w, d] = [394 * 0.0254 / 2, 234 * 0.0254 / 2].map((value) => Math.round(value * 100) / 100);
  const ROOM = [[-w, -d], [-w, d], [w, -d], [w, d]];

  it("closes a corner that isn't drawn", () => {
    const { draft, notes } = findPlan(byHand([["", 16, 0, 400, 0], ["", 400, 0, 400, 240], ["", 400, 240, 0, 240], ["", 0, 240, 0, 16], ["", 16, 6, 394, 6], ["", 394, 6, 394, 234], ["", 394, 234, 6, 234], ["", 6, 234, 6, 16]], [["STUDIO", 200, 120]]), INCH);
    expect(corners(draft)).toEqual(ROOM);
    expect(names(draft)).toEqual(["Studio"]);
    expect(notes).toEqual([]);
  });

  it("closes a gap that nobody could walk through", () => {
    const wall = (y0: number, y1: number): Array<[string, number, number, number, number]> => [["", 200, y0, 200, y1], ["", 206, y0, 206, y1]];
    const { draft } = findPlan(byHand([...walled(0, 0, 400, 240), ...wall(6, 180), ...wall(192, 192), ["", 200, 180, 206, 180]], [["DEN", 100, 120], ["STUDY", 300, 120]]), INCH);
    expect(names(draft)).toEqual(["Den", "Study"]);
  });

  it("isn't misled by a border of two lines around a drawing with one line for each wall", () => {
    const { draft } = findPlan(byHand([...box(-300, -300, 1400, 1000), ...box(-296, -296, 1392, 992), ...box(0, 0, 360, 240), ["", 230, 0, 230, 240], ["", 230, 120, 360, 120]], [["LIVING ROOM", 110, 120], ["KITCHEN", 295, 60], ["OFFICE", 295, 200]]), INCH);
    expect(names(draft)).toEqual(["Kitchen", "Living room", "Office"]);
    // Four of the house and the four ends of the two walls inside.
    expect(corners(draft)).toHaveLength(8);
  });

  it("isn't misled by the border of the sheet", () => {
    const { draft } = findPlan(byHand([...box(-300, -300, 1400, 1000), ...box(-296, -296, 1392, 992), ...walled(0, 0, 400, 240)], [["STUDIO", 200, 120]]), INCH);
    expect(corners(draft)).toEqual(ROOM);
    expect(names(draft)).toEqual(["Studio"]);
  });
});

describe("what isn't sure", () => {
  it("is said when two rooms are one space", () => {
    const { draft, notes } = findPlan(byHand(walled(0, 0, 400, 240), [["LIVING ROOM", 100, 120], ["KITCHEN", 300, 120]]), INCH);
    expect(names(draft)).toEqual(["Living room, kitchen"]);
    expect(notes).toEqual(["Living room and kitchen are one open space. Draw a dividing line to tell them apart."]);
  });

  it("is said when walls end in the open", () => {
    const { notes } = findPlan(byHand([...walled(0, 0, 400, 240), ["", 200, 6, 200, 150], ["", 206, 6, 206, 150], ["", 200, 150, 206, 150]], [["STUDIO", 100, 120]]), INCH);
    expect(notes).toEqual(["1 wall ends in the open near Studio."]);
  });

  it("is said when the building can't have that size", () => {
    expect(findPlan(byHand(walled(0, 0, 400, 240)), { meters: 0.0254 }).notes).toEqual([]);
    const [note] = findPlan(sheetOf(drawPlan(FLAT, PLAIN), { meters: 1 }), { meters: 20 }).notes;
    expect(note).toMatch(/^(No walls were found|The building would be)/);
  });

  it("is said when no walls close a room, and a bed isn't taken for one", () => {
    const three = ([x0, x1, y0, y1]: number[]): Array<[string, number, number, number, number]> => [["", x1, y0, x0, y0], ["", x0, y0, x0, y1], ["", x0, y1, x1, y1]];
    const { draft, notes } = findPlan(byHand([...three([0, 400, 0, 240]), ...three([6, 400, 6, 234]), ...box(100, 60, 76, 84)]), INCH);
    expect(draft.plan.rooms).toEqual([]);
    expect(draft.plan.walls).toHaveLength(3);
    expect(notes[0]).toBe("No closed rooms were found. Check that the walls meet.");
  });

  it("is a shaft: a small closed space without a door and a name", () => {
    const { draft } = findPlan(byHand([...walled(0, 0, 400, 240), ["", 300, 6, 300, 46], ["", 300, 46, 340, 46], ["", 340, 46, 340, 6], ["", 294, 6, 294, 52], ["", 294, 52, 346, 52], ["", 346, 52, 346, 6]], [["BEDROOM", 100, 120]]), INCH);
    expect(draft.plan.rooms.map(({ name, shaft }) => [name, shaft ?? false])).toEqual(expect.arrayContaining([["Bedroom", false], ["Shaft", true]]));
  });

  it("is left out: nothing comes of an empty sheet, and no rooms of a title block", () => {
    const none = { plan: { corners: [], walls: [], rooms: [] }, openings: [] };
    expect(findPlan(byHand([]), INCH)).toMatchObject({ draft: none, notes: [expect.stringMatching(/^No walls were found/)] });
    const frame = byHand([...box(0, 0, 1200, 800), ["", 1000, 0, 1000, 800], ["", 1000, 600, 1200, 600], ["", 1000, 700, 1200, 700], ["", 1000, 650, 1200, 650]], [["A-101", 1100, 730], ["FLOOR PLAN", 1100, 675]]);
    expect(findPlan(frame, INCH).draft.openings).toEqual([]);
  });
});

describe("parts of a drawing", () => {
  const [left, right] = [sheetOf(drawPlan(VILLA, FULL), { meters: 0.0254 }), sheetOf(drawPlan(BAY, FULL), { meters: 0.0254 })];
  const aside = left.bounds.right - right.bounds.left + 100;
  const move = ([x, y]: [number, number]): [number, number] => [x + aside, y];
  const both: Sheet = {
    ...left,
    bounds: boundsOf([[left.bounds.left, left.bounds.top], [left.bounds.right, left.bounds.bottom], move([right.bounds.right, right.bounds.bottom]), move([right.bounds.left, right.bounds.top])]),
    lines: [...left.lines, ...right.lines.map((line) => ({ ...line, a: move(line.a), b: move(line.b), layer: 0 }))],
    arcs: [...left.arcs, ...right.arcs.map((arc) => ({ ...arc, center: move(arc.center), layer: 0 }))],
    texts: [...left.texts, ...right.texts.map((text) => ({ ...text, at: move(text.at), layer: 0 }))],
  };

  it("uses the largest of two plans and says so", () => {
    const { draft, notes } = findPlan(both, INCH);
    expect(names(draft)).toContain("Primary bedroom");
    expect(draft.plan.rooms).toHaveLength(VILLA.plan.rooms.length);
    expect(notes[0]).toMatch(/^There is more than one plan/);
  });

  it("finds only what is in the part that was marked", () => {
    const within = { left: left.bounds.right + 40, right: both.bounds.right, top: both.bounds.top, bottom: both.bounds.bottom };
    const { draft, notes } = findPlan(both, { ...INCH, within });
    expect(names(draft)).toEqual(["Bedroom", "Kitchen", "Living room"]);
    expect(notes.join(" ")).not.toContain("more than one plan");
  });

  it("finds only what is on the layers that were chosen", () => {
    const sheet = sheetOf(drawPlan(FLAT, FULL), { meters: 0.0254, layers: true });
    const layers = sheet.layers.flatMap((name, i) => (/WALL/.test(name) ? [i] : []));
    const { draft } = findPlan(sheet, { ...INCH, layers });
    expect(draft.plan.walls.length).toBeGreaterThan(5);
    // Without their layers nothing tells doors from windows, and no room has a name.
    expect(names(draft).every((name) => /^(Room|Shaft)/.test(name))).toBe(true);
  });
});

it("gets through a drawing full of hatching", () => {
  const sheet = sheetOf(drawPlan(VILLA, FULL), { meters: 0.0254 });
  const hatching = Array.from({ length: 40_000 }, (_, i): SheetLine => {
    const [x, y] = [(i * 37) % 800, (i * 101) % 500];
    return { a: [x, y], b: [x + 4, y + 4], pen: 0, layer: 0 };
  });
  const { draft } = findPlan({ ...sheet, lines: [...sheet.lines, ...hatching] }, INCH);
  expect(draft.plan.rooms.length).toBeGreaterThanOrEqual(10);
}, 30_000);
