import { describe, expect, it } from "vitest";
import { boundsOf } from "../geometry";
import { toSheet } from "../lay";
import { openRings } from "../read/trace/solids";
import type { Sheet, SheetLine, SheetText } from "../read/types";
import { drawPlan, placeInBuilding, PLAIN, roughen, sheetOf, traced, type OnSheet, type Roughness, type Style } from "../testing/draw";
import { BAY, FLAT, HOUSES, THINGS, VILLA } from "../testing/houses";
import { movePlan, scorePlan } from "../testing/score";
import type { PlanDraft, Point } from "../types";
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

  it("calls the wide opening of a garage its door", () => {
    const { found } = again("manor", { walls: "double" }, { source: "dxf", meters: 0.0254 });
    expect(found.draft.openings.filter(({ kind }) => kind === "garage-door").map(({ width }) => width)).toEqual([expect.closeTo(4.88, 1)]);
  });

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

describe("more lines than the two of a wall", () => {
  const thick = ({ plan }: PlanDraft) => [...new Set(plan.walls.map(({ thickness }) => Math.round(thickness / 0.0254)))].sort((a, b) => a - b);
  const size = ({ plan }: PlanDraft) => {
    const { left, right, top, bottom } = boundsOf(plan.corners.map(({ x, z }) => [x, z]));
    return [right - left, bottom - top].map((value) => Math.round(value / 0.0254));
  };
  const nested = (x: number, y: number, w: number, d: number, depths: number[]) => depths.flatMap((depth) => box(x + depth, y + depth, w - depth * 2, d - depth * 2));

  it("takes a wall with plaster, studs and siding for one wall, also where another one ends on it", () => {
    const inside = [200, 201, 204, 205].map((x): [string, number, number, number, number] => ["", x, 10, x, 230]);
    // The inner face stops where the wall between the rooms ends on it.
    const broken = [...nested(0, 0, 400, 240, [0, 1, 6]), ...[0, 1].flatMap((end) => [["", 10, end ? 230 : 10, 200, end ? 230 : 10], ["", 205, end ? 230 : 10, 390, end ? 230 : 10]] as Array<[string, number, number, number, number]>), ["", 10, 10, 10, 230], ["", 390, 10, 390, 230]] as Array<[string, number, number, number, number]>;
    const { draft } = findPlan(byHand([...broken, ...inside], [["DEN", 100, 120], ["STUDY", 300, 120]]), INCH);
    expect(names(draft)).toEqual(["Den", "Study"]);
    expect(thick(draft)).toEqual([5, 10]);
  });

  it("isn't misled by the glass of many windows in a thick wall", () => {
    const windows = [40, 120, 200, 280, 360].flatMap((x) => [0, 284].flatMap((y): Array<[string, number, number, number, number]> => [["", x, y + 8, x + 60, y + 8], ["", x, y, x, y + 16], ["", x + 60, y, x + 60, y + 16]]));
    const { draft } = findPlan(byHand([...box(0, 0, 460, 300), ...box(16, 16, 428, 268), ...windows], [["LOFT", 230, 150]]), INCH);
    expect(thick(draft)).toEqual([16]);
    expect(kinds(draft)).toEqual(Array.from({ length: 10 }, () => "window"));
  });

  it("makes no wall of tiles under a tub, or of a rod in a closet", () => {
    const tiles = Array.from({ length: 15 }, (_, i) => 12 + i * 12);
    const rows = [...tiles.map((x): [string, number, number, number, number] => ["", x, 6, x, 194]), ...tiles.map((y): [string, number, number, number, number] => ["", 6, y, 194, y])];
    const { draft } = findPlan(byHand([...walled(0, 0, 200, 200), ...rows, ...box(8, 20, 30, 60), ...box(10, 22, 26, 56), ...box(60, 7, 40, 19)], [["BATH", 120, 120]]), INCH);
    expect(draft.plan.walls).toHaveLength(4);
    const closet = findPlan(byHand([...walled(0, 0, 400, 240), ["", 300, 6, 300, 234], ["", 306, 6, 306, 234], ["", 320, 6, 320, 234]], [["BEDROOM", 150, 120], ["CLOSET", 360, 120]]), INCH).draft;
    expect(closet.plan.walls).toHaveLength(5);
  });

  it("keeps to one of two floors, with the lines of a dimension from one to the other", () => {
    const between: Array<[string, number, number, number, number]> = [["", 360, 0, 262, 0], ["", 360, 300, 262, 300], ["", 270, 0, 270, 300]];
    const { draft, notes } = findPlan(byHand([...walled(0, 0, 240, 300), ...walled(360, 0, 260, 300), ...between], [["KITCHEN", 120, 150], ["BEDROOM", 490, 150]]), INCH);
    expect(size(draft)).toEqual([254, 294]);
    expect(notes[0]).toMatch(/^There is more than one plan/);
  });

  it("doesn't take the border of the sheet for a small flat inside of it", () => {
    const { draft } = findPlan(byHand([...box(-200, -200, 900, 700), ...box(-192, -192, 884, 684), ["", -192, 420, 692, 420], ["", -192, 428, 692, 428], ...walled(0, 0, 300, 200), ["", 180, 6, 180, 194], ["", 185, 6, 185, 194]], [["STUDIO", 90, 100], ["BATH", 240, 100], ["A-101", 600, 460]]), INCH);
    expect(names(draft)).toEqual(["Bath", "Studio"]);
  });

  it("makes no walls of letters as broad as a wall", () => {
    const sheet = byHand([...box(3, 3, 394, 234), ["", 203, 3, 203, 237], ["", 80, 100, 80, 124], ["", 80, 100, 96, 100], ["", 104, 100, 104, 124], ["", 104, 124, 122, 124]]);
    const { draft } = findPlan({ ...sheet, lines: sheet.lines.map((line, i) => ({ ...line, pen: i < 5 ? 6 : 3 })) }, INCH);
    expect(draft.plan.walls).toHaveLength(5);
    expect(thick(draft)).toEqual([6]);
  });
});

describe("wide openings in outer walls", () => {
  type Line = [string, number, number, number, number];
  // A house of 40 by 30 ft with walls of 8 in, and what is drawn in a gap of its south wall.
  const T = 8;
  const house = (gap: [number, number], inside: Line[], name: string) => {
    const [from, to] = gap;
    const south: Line[] = [["", 0, 360, from, 360], ["", T, 360 - T, from, 360 - T], ["", from, 360 - T, from, 360], ["", to, 360, 480, 360], ["", to, 360 - T, 480 - T, 360 - T], ["", to, 360 - T, to, 360]];
    const rest: Line[] = [["", 0, 0, 480, 0], ["", T, T, 480 - T, T], ["", 0, 0, 0, 360], ["", T, T, T, 360 - T], ["", 480, 0, 480, 360], ["", 480 - T, T, 480 - T, 360 - T]];
    return byHand([...rest, ...south, ...inside], [[name, 240, 180]]);
  };
  const seen = (sheet: Sheet) => findPlan(sheet, INCH).draft.openings.map(({ kind, width }) => [kind, Math.round(width / 0.0254)]);

  it("are sliding doors when three panels stand behind each other", () => {
    // Outside, middle and outside: no pane runs through more than half of it.
    const [y1, y2] = [360 - T / 2 - 1.2, 360 - T / 2 + 1.2];
    const panels: Line[] = [["", 150, y1, 186, y1], ["", 186, y2, 258, y2], ["", 258, y1, 294, y1]];
    expect(seen(house([150, 294], panels, "GREAT ROOM"))).toEqual([["sliding-door", 144]]);
    // Also where the faces of the wall go on as the edges of a threshold.
    expect(seen(house([150, 294], [...panels, ["", 150, 360, 294, 360], ["", 150, 360 - T, 294, 360 - T]], "GREAT ROOM"))).toEqual([["sliding-door", 144]]);
  });

  it("are windows when their glass goes on from frame to frame", () => {
    // Three frames with two lines of glass in each.
    const glass = [150, 198, 246].flatMap((x): Line[] => [355.4, 356.6].map((y): Line => ["", x + 1, y, x + 47, y]));
    const faces: Line[] = [["", 150, 360, 294, 360], ["", 150, 360 - T, 294, 360 - T]];
    expect(seen(house([150, 294], [...glass, ...faces], "GREAT ROOM"))).toEqual([["window", 144]]);
    expect(seen(house([150, 294], glass, "GREAT ROOM"))).toEqual([["window", 144]]);
  });

  it("are garage doors, two with a post between them, with a dashed line for each", () => {
    const post = box(228, 360 - T, 6, T);
    const sheet = house([60, 432], [...post, ["", 60, 356, 228, 356], ["", 234, 356, 432, 356]], "GARAGE");
    const dashed = { ...sheet, lines: sheet.lines.map((line, i, all) => (i >= all.length - 2 ? { ...line, dashed: true } : line)) };
    expect(seen(dashed)).toEqual([["garage-door", 168], ["garage-door", 198]]);
    expect(names(findPlan(dashed, INCH).draft)).toEqual(["Garage"]);
  });

  it("aren't seen between two wings with the edge of a porch roof, or between columns with a beam", () => {
    const over = (sheet: Sheet, count: number): Sheet => ({ ...sheet, lines: sheet.lines.map((line, i, all) => (i >= all.length - count ? { ...line, dashed: true } : line)) });
    const outline = [[0, 0], [480, 0], [480, 360], [330, 360], [330, 280], [150, 280], [150, 360], [0, 360]];
    // The inner face of a wall is its thickness away from the outer one.
    const inner = [[T, T], [480 - T, T], [480 - T, 360 - T], [330 + T, 360 - T], [330 + T, 280 - T], [150 - T, 280 - T], [150 - T, 360 - T], [T, 360 - T]];
    const round = (points: number[][]) => points.map(([x, y], i): Line => ["", x, y, ...(points[(i + 1) % points.length] as [number, number])]);
    const porch = findPlan(over(byHand([...round(outline), ...round(inner), ["", 150, 356, 330, 356]], [["GREAT ROOM", 240, 120]]), 1), INCH).draft;
    expect([porch.plan.walls.length, porch.openings]).toEqual([8, []]);

    const columns = [120, 236, 352].flatMap((x) => box(x, 176, T, T));
    const beams: Line[] = [["", 128, 180, 236, 180], ["", 244, 180, 352, 180]];
    const loft = findPlan(over(byHand([...walled(0, 0, 480, 360), ...columns, ...beams], [["LOFT", 240, 90]]), 2), INCH).draft;
    expect([loft.plan.walls.length, loft.openings]).toEqual([4, []]);
  });

  it("stay windows with furniture that begins right at their edge", () => {
    // The side of a washer, as long as the window is wide.
    const panes: Line[] = [["", 200, 355, 230, 355], ["", 200, 357, 230, 357], ...box(200, 322, 32, 29)];
    expect(seen(house([200, 230], panes, "LAUNDRY"))).toEqual([["window", 30]]);
  });
});

describe("walls filled in one piece", () => {
  const loop = (x: number, y: number, w: number, d: number): Point[] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
  /** Walls of 6 in around rooms, without a gap for a door, cut open the way it is done for pictures. */
  const solid = (w: number, d: number, across: number, down: number): Sheet => {
    const [cellW, cellD] = [(w - 6) / across, (d - 6) / down];
    const rooms = Array.from({ length: across * down }, (_, i) => loop(6 + (i % across) * cellW, 6 + Math.floor(i / across) * cellD, cellW - 6, cellD - 6).reverse());
    return { ...byHand(box(0, 0, w, d)), lines: [], fills: [{ outline: openRings(loop(0, 0, w, d), rooms), shade: 0.1, layer: 0 }] };
  };

  it.each([[1, 1, 4], [2, 1, 5], [3, 1, 6], [2, 2, 6]])("are all found around %i by %i rooms of any size", (across, down, walls) => {
    for (const w of [301, 360, 412.6]) for (const d of [240, 333, 500.2]) {
      const { draft, notes } = findPlan(solid(w, d, across, down), INCH);
      expect([draft.plan.rooms.length, draft.plan.walls.length, notes], `${w} by ${d} in`).toEqual([across * down, walls, []]);
    }
  });
});

describe("pens", () => {
  it("of the walls are found below a border drawn with a heavier one", () => {
    // Tiles and shelves an ordinary wall's thickness apart, all drawn finer than the walls.
    const tiles = Array.from({ length: 24 }, (_, i): [string, number, number, number, number] => ["", 6, 12 + i * 12, 194, 12 + i * 12]);
    const shelves = [...box(206, 20, 12, 120), ...box(206, 150, 12, 120)];
    const walls = [...walled(0, 0, 400, 300), ["", 200, 6, 200, 294], ["", 206, 6, 206, 294]] as Array<[string, number, number, number, number]>;
    const sheet = byHand([...box(-300, -300, 1000, 900), ...walls, ...tiles, ...shelves], [["BATH", 100, 150], ["PANTRY", 300, 150]]);
    const pens = sheet.lines.map((line, i) => ({ ...line, pen: i < 4 ? 2.4 : i < 4 + walls.length ? 1.2 : 0.4 }));
    const { draft } = findPlan({ ...sheet, lines: pens }, INCH);
    expect(draft.plan.walls).toHaveLength(5);
    expect(names(draft)).toEqual(["Bath", "Pantry"]);
  });
});

describe("a thick wall that stands on its own", () => {
  const own = ({ plan }: PlanDraft) => plan.walls.filter(({ thickness }) => Math.round(thickness / 0.0254) === 18);
  const words: Array<[string, number, number]> = [["LIVING ROOM", 120, 200], ["DINING ROOM", 380, 200]];
  // The outer walls are 6 in thick; the fireplace between the two halves of the room is 18 in by 9 ft.
  const outer = [...box(0, 0, 500, 300, "A-WALL"), ...box(6, 6, 488, 288, "A-WALL")];

  it("is found on the layer of the walls, and no bench of the same shape on another one", () => {
    const { draft } = findPlan(byHand([...outer, ...box(241, 90, 18, 108, "A-WALL"), ...box(60, 100, 18, 80, "A-FURN"), ...box(420, 100, 18, 80, "A-MILLWORK")], words), INCH);
    expect(draft.plan.walls).toHaveLength(5);
    expect(own(draft)).toHaveLength(1);
  });

  it("is found by its heavy pen or by its fill where a file has no layers", () => {
    const flat = (list: ReturnType<typeof box>) => list.map(([, ...rest]): [string, number, number, number, number] => ["", ...rest]);
    const [block, bench] = [box(241, 90, 18, 108), box(60, 100, 18, 80)];
    const sheet = byHand([...flat(outer), ...block, ...bench], words);
    const heavy = { ...sheet, lines: sheet.lines.map((line, i) => ({ ...line, pen: i < outer.length + block.length ? 1.4 : 0.5 })) };
    expect(own(findPlan(heavy, INCH).draft)).toHaveLength(1);
    const dark = [{ outline: [[241, 90], [259, 90], [259, 198], [241, 198]] as Array<[number, number]>, shade: 0.2, layer: 0 }];
    expect(own(findPlan({ ...sheet, fills: dark }, INCH).draft)).toHaveLength(1);
    // Nothing tells it from the bench then.
    expect(own(findPlan(sheet, INCH).draft)).toHaveLength(0);
  });

  it("isn't made of a wall that ends in the open on one side, where the faces go on", () => {
    // A niche: two lines 18 in apart that only one end joins.
    const niche: Array<[string, number, number, number, number]> = [["A-WALL", 241, 90, 241, 198], ["A-WALL", 259, 90, 259, 198], ["A-WALL", 241, 90, 259, 90]];
    expect(own(findPlan(byHand([...outer, ...niche], words), INCH).draft)).toHaveLength(0);
  });
});

describe("what only looks like a wall or a window", () => {
  type Line = [string, number, number, number, number];

  it("makes no walls of beds, nightstands and tubs that stand at a wall", () => {
    // A headboard between two nightstands, two pillows in front of it, and a tub with its edge.
    const bed = [...box(36, 6.5, 20, 13), ...box(140, 6.5, 20, 13), ["", 56, 6.5, 140, 6.5] as Line, ["", 56, 19.5, 140, 19.5] as Line, ...box(68, 19.5, 60, 80), ...box(70, 22, 27, 14), ...box(99, 22, 27, 14)];
    const tub = [...box(200, 6, 60, 30), ...box(203, 9, 54, 24)];
    const { draft } = findPlan(byHand([...walled(0, 0, 266, 200), ["", 194, 6, 194, 194], ["", 199, 6, 199, 194], ...bed, ...tub], [["BEDROOM", 90, 140], ["BATH", 230, 120]]), INCH);
    expect(draft.plan.walls).toHaveLength(5);
    expect(names(draft)).toEqual(["Bath", "Bedroom"]);
  });

  it("opens the walls between rooms for doors that slide, and keeps the windows to the outside", () => {
    // Panes in the middle of the outer wall and of the wall of a closet, both with lines across at their ends.
    const glass = (x: number, y: number, w: number, thick: number): Line[] => [["", x, y + thick / 2, x + w, y + thick / 2], ["", x, y, x, y + thick], ["", x + w, y, x + w, y + thick]];
    const { draft } = findPlan(byHand([...box(0, 0, 300, 220), ...box(8, 8, 284, 204), ["", 8, 60, 292, 60], ["", 8, 64, 292, 64], ...glass(100, 60, 72, 4), ...glass(110, 212, 60, 8)], [["CLOSET", 150, 34], ["BEDROOM", 150, 140]]), INCH);
    expect(kinds(draft)).toEqual(["passage", "window"]);
  });

  it("doesn't take the layers of the wall between two windows for glass", () => {
    // Studs and plaster stop at the windows; the glass is in the middle.
    const layers = [3, 7].flatMap((y): Line[] => [["", 4, y, 60, y], ["", 120, y, 280, y], ["", 340, y, 396, y]]);
    const windows = [60, 280].flatMap((x): Line[] => [["", x, 5, x + 60, 5], ["", x, 0, x, 10], ["", x + 60, 0, x + 60, 10]]);
    const { draft } = findPlan(byHand([...box(0, 0, 400, 240), ...box(10, 10, 380, 220), ...layers, ...windows], [["DEN", 200, 120]]), INCH);
    expect(draft.openings.map(({ kind, width }) => [kind, Math.round(width / 0.0254)])).toEqual([["window", 60], ["window", 60]]);
  });

  it("takes a sliding door for as wide as its jambs when one panel is drawn half open", () => {
    const panels = [...box(100, 1.5, 36, 1), ...box(118, 3.5, 36, 1), ["", 100, 0, 100, 6] as Line, ["", 172, 0, 172, 6] as Line];
    const { draft } = findPlan(byHand([...walled(0, 0, 300, 220), ...panels], [["DEN", 150, 110], ["6068 S.G.D.", 136, -8]]), INCH);
    expect(draft.openings.map(({ kind, width }) => [kind, Math.round(width / 0.0254)])).toEqual([["sliding-door", 72]]);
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
