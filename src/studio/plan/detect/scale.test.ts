import { describe, expect, it } from "vitest";
import { boundsOf } from "../geometry";
import type { Sheet, SheetText } from "../read/types";
import { placeRooms, pointsOf } from "../rooms";
import { drawPlan, PLAIN, sheetOf, type Style } from "../testing/draw";
import { FLAT, VILLA } from "../testing/houses";
import { measuredLines } from "./dimensions";
import { guessScale } from "./index";
import { measuresOf, scaleNoteOf, sidesOf } from "./measures";

const POINT = 0.0254 / 72;
const near = (value: number, digits = 4) => expect.closeTo(value, digits);

describe("sizes in words", () => {
  it.each([
    ["12'-6\"", 3.81], ["12' 6 1/2\"", 3.8227], ["12'-6 1/2\"", 3.8227], ["12’–6”", 3.81], ["12'", 3.6576], ["12.5'", 3.81], ["0'-6\"", 0.1524], ["32\"", 0.8128], ["7 1/2\"", 0.1905], ["3/4\"", 0.01905],
    ["12 ft 6 in.", 3.81], ["3.81 m", 3.81], ["381 cm", 3.81], ["3810 mm", 3.81], ["3,81 m", 3.81], ["12'-6\" TYP.", 3.81], ["±12'-6\"", 3.81],
  ])("%s", (text, meters) => expect(measuresOf(text).map((one) => one.meters)).toEqual([near(meters)]));

  it("can mean several things without a unit", () => {
    expect(measuresOf("3810")).toEqual([{ meters: 3.81, unit: "mm" }, { meters: 38.1, unit: "cm" }]);
    expect(measuresOf("3.81")).toEqual([{ meters: 3.81, unit: "m" }]);
    expect(measuresOf("3 810")).toEqual(measuresOf("3810"));
  });

  it.each(["KITCHEN", "A-101", "1/4\" = 1'-0\"", "12/31/2026", "12", "", "R-19 INSUL.", "2x6"])("are not read from %s", (text) => expect(measuresOf(text)).toEqual([]));

  it.each([
    ["12'-0\" x 14'-6\"", [3.6576, 4.4196]], ["12'0 X 14'6", [3.6576, 4.4196]], ["(12'-0\" × 14'-6\")", [3.6576, 4.4196]], ["3.6 x 4.2 m", [3.6, 4.2]],
  ])("of a room: %s", (text, sides) => expect(sidesOf(text)).toEqual([sides.map((side) => near(side))]));

  it.each([
    ["1/4\" = 1'-0\"", 48], ["SCALE: 1/4\"=1'-0\"", 48], ["3/16\"=1'", 64], ["1/8” = 1’–0”", 96], ["1 1/2\" = 1'-0\"", 8], ["1\" = 20'", 240], ["SCALE 1:50", 50], ["1 : 100", 100], ["M 1:75", 75],
  ])("of a scale note: %s", (text, ratio) => expect(scaleNoteOf(text)?.ratio).toBeCloseTo(ratio, 6));

  it.each(["NTS", "N.T.S.", "AS NOTED", "SCALE: AS NOTED", "12:30", "1:1", "12'-0\"", "10:15:30"])("no scale in %s", (text) => expect(scaleNoteOf(text)).toBeNull());
});

const STYLE: Style = { ...PLAIN, dimensions: "feet", furniture: true, titleBlock: true };
const text = (value: string, at: [number, number], height = 9): SheetText => ({ text: value, at, height, width: value.length * height * 0.6, turn: 0, layer: 0 });
const page = (style: Partial<Style>, texts: SheetText[] = [], scale = 48): Sheet => {
  const sheet = sheetOf(drawPlan(FLAT, { ...STYLE, ...style }), { source: "pdf", meters: POINT * scale });
  return { ...sheet, paper: POINT, unit: null, texts: [...sheet.texts, ...texts] };
};
const file = (style: Partial<Style>, meters: number, says: number | null): Sheet => ({ ...sheetOf(drawPlan(VILLA, { ...STYLE, ...style }), { source: "dxf", meters }), unit: says ? { meters: says, because: "Units in the file: test" } : null });

describe("the size of a drawing", () => {
  it("comes from its written dimensions, in feet or in millimeters", () => {
    for (const dimensions of ["feet", "mm"] as const) {
      const [best] = guessScale(page({ dimensions }));
      expect(best.meters / (POINT * 48)).toBeCloseTo(1, 2);
      expect(best.trust).toBeGreaterThan(0.9);
      expect(best.because).toMatch(/^Dimension .+ and \d more/);
    }
  });

  it("is told at once, even with a number on the page that is as large as a town", () => {
    const start = performance.now();
    const [best] = guessScale(page({}, [text("12'-6\"", [300, 900], 1e5)]));
    expect(best.meters / (POINT * 48)).toBeCloseTo(1, 2);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("comes from a scale note on paper", () => {
    const [best] = guessScale(page({ dimensions: "none" }, [text("SCALE: 1/4\" = 1'-0\"", [300, 900])]));
    expect(best.meters).toBeCloseTo(POINT * 48, 8);
    expect(best.because).toMatch(/^Scale note 1\/4" = 1'-0"/);
    expect(best.trust).toBeGreaterThan(0.8);
  });

  it("reads a note that is split over several texts", () => {
    const [best] = guessScale(page({ dimensions: "none" }, [text("1/4\"", [300, 900]), text("=", [328, 900]), text("1'-0\"", [350, 900])]));
    expect(best.meters).toBeCloseTo(POINT * 48, 8);
  });

  it("takes the note under the plan when details have others", () => {
    const [best] = guessScale(page({ dimensions: "none" }, [text("FIRST FLOOR PLAN", [300, 885]), text("1/4\" = 1'-0\"", [300, 900]), text("1 1/2\" = 1'-0\"", [900, 900]), text("3\" = 1'-0\"", [1100, 900])]));
    expect(best.meters).toBeCloseTo(POINT * 48, 8);
  });

  it("doubts a note that the dimensions contradict, and says so", () => {
    const [best, ...rest] = guessScale(page({}, [text("SCALE 1:100", [300, 900])]));
    expect(best.meters / (POINT * 48)).toBeCloseTo(1, 2);
    expect(best.because).toContain("Scale note 1:100 doesn't agree");
    expect(best.trust).toBeLessThan(0.9);
    expect(rest.some(({ meters }) => Math.abs(meters / (POINT * 100) - 1) < 1e-6)).toBe(true);
  });

  it("learns nothing from NTS and AS NOTED", () => {
    const [best] = guessScale(page({ dimensions: "none" }, [text("NTS", [300, 900]), text("SCALE: AS NOTED", [900, 900])]));
    expect(best.because).toBe("Width of the doors");
    expect(best.trust).toBeLessThan(0.5);
    expect(best.meters / (POINT * 48)).toBeGreaterThan(0.7);
    expect(best.meters / (POINT * 48)).toBeLessThan(1.3);
  });

  it("uses the units of a file when doors and dimensions fit them", () => {
    const [best] = guessScale(file({}, 0.0254, 0.0254));
    expect(best.meters).toBeCloseTo(0.0254, 4);
    expect(best.trust).toBeGreaterThan(0.95);
    expect(guessScale(file({ dimensions: "none" }, 0.001, 0.001))[0]).toMatchObject({ meters: 0.001, because: expect.stringMatching(/^Units in the file/) });
  });

  it("doesn't believe units that would make doors of a finger's width", () => {
    // Drawn in inches, and saved as millimeters.
    const [best] = guessScale(file({ dimensions: "none" }, 0.0254, 0.001));
    expect(best.meters).toBeCloseTo(0.0254, 6);
    expect(best.because).toContain("sizes fit inches");
    expect(guessScale(file({}, 0.0254, 0.001))[0].meters / 0.0254).toBeCloseTo(1, 2);
  });

  it("checks room sizes against the rooms it finds", () => {
    const sheet = page({ dimensions: "none" }, []);
    const feet = (meters: number) => `${Math.floor(meters / 0.3048)}'-${Math.round((meters / 0.0254) % 12)}"`;
    const sizes = placeRooms(FLAT.plan).rooms.filter(({ room }) => /Bed|Bath/.test(room.name)).map(({ room, area }) => {
      const { left, right, top, bottom } = boundsOf(pointsOf(area.sides));
      const [x, y] = sheet.texts.find((one) => one.text === room.name.toUpperCase())!.at;
      return text(`${feet(right - left)} x ${feet(bottom - top)}`, [x, y + 14], 6);
    });
    const [best] = guessScale({ ...sheet, texts: [...sheet.texts, ...sizes] });
    expect(best.because).toMatch(/Room size/);
    expect(best.meters / (POINT * 48)).toBeGreaterThan(0.95);
    expect(best.meters / (POINT * 48)).toBeLessThan(1.05);
    expect(best.trust).toBeGreaterThan(0.6);
  });

  it("still gives a rough size when nothing tells it, and nothing for an empty sheet", () => {
    const sheet = page({ dimensions: "none", doors: "gap", labels: false, titleBlock: false });
    expect(guessScale(sheet)).toEqual([{ meters: expect.any(Number), because: "Size of an ordinary home", trust: 0.1 }]);
    expect(guessScale({ ...sheet, lines: [], arcs: [], fills: [], texts: [], bounds: { left: 0, right: 0, top: 0, bottom: 0 } })).toEqual([]);
  });
});

describe("the lines of dimensions", () => {
  const sheet = (lines: number[][], texts: Array<[text: string, x: number, y: number]>): Sheet => ({
    name: "test", source: "dxf", bounds: { left: -50, top: -50, right: 450, bottom: 300 }, arcs: [], fills: [], layers: [""], unit: null, paper: null, picture: null,
    lines: lines.map(([x0, y0, x1, y1]) => ({ a: [x0, y0], b: [x1, y1], pen: 0, layer: 0 })),
    texts: texts.map(([text, x, y]): SheetText => ({ text, at: [x, y], width: text.length * 5, height: 8, turn: 0, layer: 0 })),
  });

  it("are known both times when they are drawn there and back", () => {
    const lines = [[0, -30, 300, -30], [300, -30, 0, -30], [0, -36, 0, -4], [300, -36, 300, -4], [0, 0, 300, 0]];
    const drawing = sheet(lines, [["25'-0\"", 150, -36]]);
    expect(measuredLines(drawing, 0.0254)).toEqual(new Set(drawing.lines.slice(0, 4)));
  });

  it("aren't those of the box around the number of a room", () => {
    const boxed = [[100, 100, 124, 100], [124, 100, 124, 112], [124, 112, 100, 112], [100, 112, 100, 100]];
    expect(measuredLines(sheet([...boxed, [0, 0, 300, 0], [0, 6, 300, 6]], [["102", 112, 106]]), 0.0254).size).toBe(0);
  });

  it("tell nothing where a table is full of zeros", () => {
    const rows = [0, 20, 40, 60].map((y) => [0, y, 300, y]);
    const table = sheet(rows, rows.map(([, y]) => ["0.00", 150, y - 6]));
    expect(guessScale(table).every(({ meters }) => meters > 0 && Number.isFinite(meters))).toBe(true);
    expect(measuredLines(table, 0.0254).size).toBe(0);
  });
});
