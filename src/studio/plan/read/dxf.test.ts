import { describe, expect, it } from "vitest";
import { distance } from "../geometry";
import { drawPlan, PLAIN, type Style } from "../testing/draw";
import { BAY, FLAT, VILLA } from "../testing/houses";
import type { Point } from "../types";
import { readDxf } from "./dxfRead";
import { DrawingError, isPlanFile, openDrawing } from "./index";
import { fileOf, strokesToDxf, writeDxf, type DxfParts, type Written } from "./testing/writeDxf";

const bytes = (text: string) => new TextEncoder().encode(text);
const read = (parts: DxfParts | Written[]) => readDxf(bytes(writeDxf(Array.isArray(parts) ? { entities: parts } : parts)), "test.dxf");
const near = (value: number) => expect.closeTo(value, 6);
const close = (p: Point) => [near(p[0]), near(p[1])];
const LINE: Written = ["LINE", 8, "0", 10, 0, 20, 0, 11, 10, 21, 0];

describe("a home that goes out as DXF", () => {
  const FULL: Style = { walls: "double-filled", doors: "swing", windows: "glass", furniture: true, dimensions: "feet", labels: true, titleBlock: true, layers: true };

  it.each([["flat", FLAT, 0.0254, 1], ["villa", VILLA, 0.001, 4], ["bay", BAY, 1, 6]] as const)("comes back whole: %s", (_, home, meters, units) => {
    const strokes = drawPlan(home, FULL);
    const sheet = readDxf(bytes(strokesToDxf(strokes, { meters, units, at: [1e4, -2e4] })), "home.dxf");
    const put = ([x, z]: Point): Point => [x / meters + 1e4, z / meters + 2e4];
    // A tenth of a millimeter in the building.
    const off = 1e-4 / meters;
    expect(sheet.unit?.meters).toBe(meters);
    expect(sheet.lines).toHaveLength(strokes.lines.length);
    strokes.lines.forEach(({ a, b, layer }, i) => {
      const line = sheet.lines[i];
      expect(distance(line.a, put(a)) < off && distance(line.b, put(b)) < off && sheet.layers[line.layer] === layer).toBe(true);
    });
    expect(sheet.arcs).toHaveLength(strokes.arcs.length);
    strokes.arcs.forEach(({ center, radius, from, to, layer }, i) => {
      const arc = sheet.arcs[i];
      expect(distance(arc.center, put(center)) < off && Math.abs(arc.radius - radius / meters) < off && sheet.layers[arc.layer] === layer).toBe(true);
      expect(arc.to - arc.from).toBeCloseTo(to - from, 6);
      expect(Math.abs(Math.sin(((arc.from - from) * Math.PI) / 360))).toBeLessThan(1e-6);
    });
    expect(sheet.fills.map(({ outline }) => outline.length)).toEqual(strokes.fills.map(({ outline }) => outline.length));
    strokes.fills.forEach(({ outline }, i) => expect(outline.every((p, k) => distance(put(p), sheet.fills[i].outline[k]) < off)).toBe(true));
    expect(sheet.texts.map(({ text }) => text)).toEqual(strokes.texts.map(({ text }) => text));
    strokes.texts.forEach(({ at, turn, height }, i) => {
      expect(distance(sheet.texts[i].at, put(at))).toBeLessThan(off);
      expect(sheet.texts[i].turn).toBeCloseTo(turn, 6);
      expect(sheet.texts[i].height).toBeCloseTo(height / meters, 6);
    });
  });

  it("opens as a file, with one page and no picture where nothing can be drawn", async () => {
    const drawing = await openDrawing(fileOf(strokesToDxf(drawPlan(FLAT, PLAIN)), "flat.dxf"));
    expect(drawing).toMatchObject({ name: "flat.dxf", source: "dxf", pages: [{ name: "flat.dxf", preview: null }] });
    const sheet = await drawing.read(0);
    expect(sheet.picture).toBeNull();
    expect(sheet.unit).toEqual({ meters: 0.0254, because: "Units in the file: inches" });
    const { left, right, top, bottom } = sheet.bounds;
    expect(drawing.pages[0].aspect).toBeCloseTo((right - left) / (bottom - top), 9);
    // Drawn far from zero, as buildings on a map are, it comes out the same.
    expect([left, top]).toEqual([0, 0]);
    const far = await (await openDrawing(fileOf(strokesToDxf(drawPlan(FLAT, PLAIN), { at: [6e6, -2e6] }), "far.dxf"))).read(0);
    expect(far.bounds).toEqual({ left: 0, top: 0, right: expect.closeTo(right, 5), bottom: expect.closeTo(bottom, 5) });
    expect(far.lines.every(({ a, b }, i) => distance(a, sheet.lines[i].a) < 1e-5 && distance(b, sheet.lines[i].b) < 1e-5)).toBe(true);
    expect(distance(far.texts[0].at, sheet.texts[0].at)).toBeLessThan(1e-5);
  });
});

describe("blocks", () => {
  const door = { name: "Door", base: [1, 1] as Point, entities: [["LINE", 8, "0", 10, 1, 20, 1, 11, 1, 21, 4], ["ARC", 8, "A-SWING", 10, 1, 20, 1, 40, 3, 50, 0, 51, 90]] as Written[] };

  it("are moved, scaled and turned around their base", () => {
    const sheet = read({ blocks: [door], entities: [["INSERT", 8, "A-DOOR", 2, "DOOR", 10, 100, 20, 50, 41, 2, 42, 2, 50, 90]] });
    // The leaf points up in the block, and so to the left after a quarter turn.
    expect(sheet.lines[0]).toMatchObject({ a: close([100, -50]), b: close([94, -50]) });
    expect(sheet.arcs[0]).toMatchObject({ center: close([100, -50]), radius: near(6), from: near(180), to: near(270) });
    // Things on layer 0 belong to the layer of the block.
    expect(sheet.layers[sheet.lines[0].layer]).toBe("A-DOOR");
    expect(sheet.layers[sheet.arcs[0].layer]).toBe("A-SWING");
  });

  it("are mirrored by a scale below zero", () => {
    const sheet = read({ blocks: [door], entities: [["INSERT", 8, "0", 2, "Door", 10, 0, 20, 0, 41, -1, 42, 1]] });
    expect(sheet.arcs[0]).toMatchObject({ center: close([0, 0]), radius: near(3), from: near(180), to: near(270) });
    // Seen from below: the same, from the other side of the page.
    const below = read({ blocks: [door], entities: [["INSERT", 8, "0", 2, "Door", 10, -5, 20, 2, 210, 0, 220, 0, 230, -1]] });
    expect(below.arcs[0]).toMatchObject({ center: close([5, -2]), from: near(180), to: near(270) });
  });

  it("become short lines when their circles are squeezed", () => {
    const sheet = read({ blocks: [door], entities: [["INSERT", 8, "0", 2, "Door", 10, 0, 20, 0, 41, 2, 42, 1]] });
    expect(sheet.arcs).toHaveLength(0);
    expect(sheet.lines.length).toBeGreaterThan(10);
    for (const { a } of sheet.lines.slice(1)) expect(Math.hypot(a[0] / 6, a[1] / 3)).toBeCloseTo(1, 9);
  });

  it("hold other blocks, repeat in rows and columns, and can't hold themselves", () => {
    const nest = { name: "NEST", entities: [["INSERT", 8, "0", 2, "Door", 10, 10, 20, 0], ["INSERT", 8, "0", 2, "NEST", 10, 0, 20, 0]] as Written[] };
    const sheet = read({ blocks: [door, nest], entities: [["INSERT", 8, "A-DOOR", 2, "NEST", 10, 0, 20, 0, 70, 3, 71, 2, 44, 20, 45, 30, 50, 90]] });
    expect(sheet.lines).toHaveLength(6);
    // Columns run along the turned x of the insert.
    expect(sheet.lines.map(({ a }) => a.map(Math.round))).toEqual([[0, -10], [0, -30], [0, -50], [-30, -10], [-30, -30], [-30, -50]]);
    expect(new Set(sheet.lines.map(({ layer }) => sheet.layers[layer]))).toEqual(new Set(["A-DOOR"]));
  });

  it("come to an end when they are packed into each other again and again", () => {
    const levels = Array.from({ length: 12 }, (_, i) => ({ name: `B${i}`, entities: i === 0 ? [] : Array.from({ length: 30 }, (): Written => ["INSERT", 8, "0", 2, `B${i - 1}`, 10, 1, 20, 1]) }));
    expect(read({ blocks: levels, entities: [LINE, ["INSERT", 8, "0", 2, "B11", 10, 0, 20, 0]] }).lines).toHaveLength(1);
  });

  it("show their attributes, but not the patterns or hidden ones", () => {
    const tag = { name: "TAG", entities: [["ATTDEF", 8, "0", 10, 0, 20, 0, 40, 1, 1, "?", 2, "NO"], ["CIRCLE", 8, "0", 10, 0, 20, 0, 40, 2]] as Written[] };
    const sheet = read({
      blocks: [tag],
      entities: [["INSERT", 8, "TAGS", 2, "TAG", 10, 7, 20, 7, 66, 1], ["ATTRIB", 8, "0", 10, 7, 20, 7, 40, 1, 1, "D01", 2, "NO", 72, 1, 11, 7, 21, 7, 74, 2, 70, 0], ["ATTRIB", 8, "0", 10, 7, 20, 7, 40, 1, 1, "secret", 2, "X", 70, 1], ["SEQEND"], LINE],
    });
    expect(sheet.texts.map(({ text, at }) => [text, at])).toEqual([["D01", close([7, -7])]]);
    expect(sheet.lines).toHaveLength(1);
  });
});

describe("the shapes of a DXF file", () => {
  it("bends polylines by their bulges and closes them", () => {
    const sheet = read([["LWPOLYLINE", 8, "0", 90, 3, 70, 1, 43, 0.5, 10, 0, 20, 0, 42, 1, 10, 4, 20, 0, 10, 4, 20, 6]]);
    // Bulge 1 is half a circle to the right of the way, below the line on paper.
    expect(sheet.arcs[0]).toMatchObject({ center: close([2, 0]), radius: near(2), from: near(0), to: near(180), pen: near(0.5) });
    expect(sheet.lines.map(({ a, b }) => [a, b])).toEqual([[close([4, 0]), close([4, -6])], [close([4, -6]), close([0, 0])]]);
    const old = read([["POLYLINE", 8, "0", 66, 1, 70, 1], ["VERTEX", 8, "0", 10, 0, 20, 0, 42, 1], ["VERTEX", 8, "0", 10, 4, 20, 0], ["VERTEX", 8, "0", 10, 4, 20, 6], ["SEQEND"]]);
    expect(old.arcs[0]).toMatchObject({ center: close([2, 0]), radius: near(2), from: near(0), to: near(180) });
    expect(old.lines).toHaveLength(2);
  });

  it("turns circles, arcs and round ellipses around when they are seen from below", () => {
    const sheet = read([["ARC", 8, "0", 10, 3, 20, 1, 40, 2, 50, 0, 51, 90, 210, 0, 220, 0, 230, -1], ["CIRCLE", 8, "0", 10, 0, 20, 0, 40, 5], ["ELLIPSE", 8, "0", 10, 0, 20, 0, 11, 3, 21, 0, 40, 1, 41, 0, 42, Math.PI / 2]]);
    expect(sheet.arcs).toEqual([
      expect.objectContaining({ center: close([-3, -1]), radius: near(2), from: near(180), to: near(270) }),
      expect.objectContaining({ center: close([0, 0]), radius: near(5), from: 0, to: 360 }),
      expect.objectContaining({ center: close([0, 0]), radius: near(3), from: near(270), to: near(360) }),
    ]);
  });

  it("draws ellipses and splines as chains, and round chains as arcs", () => {
    const flat = read([["ELLIPSE", 8, "0", 10, 0, 20, 0, 11, 4, 21, 0, 40, 0.5, 41, 0, 42, 2 * Math.PI]]);
    expect(flat.arcs).toHaveLength(0);
    for (const { a } of flat.lines) expect(Math.hypot(a[0] / 4, a[1] / 2)).toBeCloseTo(1, 9);
    // A quarter of a circle as a weighted curve.
    const round = read([["SPLINE", 8, "0", 71, 2, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 10, 5, 20, 0, 41, 1, 10, 5, 20, 5, 41, Math.SQRT1_2, 10, 0, 20, 5, 41, 1]]);
    expect(round.lines).toHaveLength(0);
    expect(round.arcs).toEqual([expect.objectContaining({ center: close([0, 0]), radius: near(5), from: near(270), to: near(360) })]);
  });

  it("fills solids and hatches, darker without a pattern", () => {
    const square = [10, 0, 20, 0, 10, 8, 20, 0, 10, 8, 20, 8, 10, 0, 20, 8];
    const sheet = read([
      ["SOLID", 8, "0", 10, 0, 20, 0, 11, 4, 21, 0, 12, 0, 22, 1, 13, 4, 23, 1],
      ["HATCH", 8, "0", 2, "ANSI31", 70, 0, 91, 1, 92, 3, 72, 0, 73, 1, 93, 4, ...square, 97, 0, 75, 0, 76, 1, 52, 45, 41, 1, 77, 0, 78, 1, 53, 45, 43, 0, 44, 0, 45, -1, 46, 1, 79, 0, 98, 1, 10, 4, 20, 4],
      ["HATCH", 8, "0", 2, "SOLID", 70, 1, 62, 9, 91, 1, 92, 1, 93, 2, 72, 1, 10, 0, 20, 0, 11, 6, 21, 0, 72, 2, 10, 3, 20, 0, 40, 3, 50, 0, 51, 180, 73, 1, 97, 0, 75, 0, 76, 1, 98, 0],
    ]);
    expect(sheet.fills[0].outline).toEqual([close([0, 0]), close([4, 0]), close([4, -1]), close([0, -1])]);
    expect(sheet.fills.map(({ shade }) => shade)).toEqual([0.15, 0.6, 0.75]);
    expect(sheet.fills[1].outline).toHaveLength(4);
    for (const [x, y] of sheet.fills[2].outline) expect(Math.hypot(x - 3, y)).toBeCloseTo(3, 6);
  });

  it("goes around the holes of a hatch", () => {
    const box = (x: number, y: number, size: number) => [92, 3, 72, 0, 73, 1, 93, 4, 10, x, 20, y, 10, x + size, 20, y, 10, x + size, 20, y + size, 10, x, 20, y + size, 97, 0];
    const sheet = read([["HATCH", 8, "0", 2, "SOLID", 70, 1, 91, 4, ...box(0, 0, 10), ...box(1, 1, 3), ...box(5, 5, 4), ...box(6, 6, 1), 75, 0, 76, 1, 98, 0]]);
    expect(sheet.fills).toHaveLength(2);
    const size = (outline: Point[]) => Math.abs(outline.reduce((sum, [x, y], i) => sum + x * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * y, 0) / 2);
    expect(sheet.fills.map(({ outline }) => size(outline))).toEqual([near(100 - 9 - 16), near(1)]);
  });

  it("takes multilines apart, cuts included", () => {
    // A wall 6 thick around a corner, with a door cut into its first piece.
    const corner = (x: number, y: number, dx: number, dy: number, ax: number, ay: number, cuts: number[][]) => [11, x, 21, y, 12, dx, 22, dy, 13, ax, 23, ay, ...cuts.flatMap((list) => [74, list.length, ...list.flatMap((value) => [41, value]), 75, 0])];
    const sheet = read([["MLINE", 8, "WALLS", 40, 1, 70, 0, 71, 1, 72, 3, 73, 2, 10, 0, 20, 0, ...corner(0, 0, 1, 0, 0, 1, [[3, 0, 20, 50], [-3, 0, 20, 50]]), ...corner(100, 0, 0, 1, -Math.SQRT1_2, Math.SQRT1_2, [[3 * Math.SQRT2, 0], [-3 * Math.SQRT2, 0]]), ...corner(100, 80, 0, 1, -1, 0, [[3, 0], [-3, 0]])]]);
    expect(sheet.lines.map(({ a, b }) => [a, b])).toEqual([
      [close([0, -3]), close([20, -3])], [close([50, -3]), close([97, -3])], [close([0, 3]), close([20, 3])], [close([50, 3]), close([103, 3])], [close([97, -3]), close([97, -80])], [close([103, 3]), close([103, -80])],
    ]);
  });

  it("draws faces and meshes by their visible sides", () => {
    const sheet = read([
      ["3DFACE", 8, "0", 10, 0, 20, 0, 11, 4, 21, 0, 12, 4, 22, 4, 13, 0, 23, 4, 70, 2],
      ["POLYLINE", 8, "0", 66, 1, 70, 64], ...[[0, 0], [5, 0], [5, 5]].map(([x, y]): Written => ["VERTEX", 8, "0", 10, x, 20, y, 70, 192]), ["VERTEX", 8, "0", 10, 0, 20, 0, 70, 128, 71, 1, 72, -2, 73, 3], ["SEQEND"],
    ]);
    expect(sheet.lines).toHaveLength(5);
  });
});

describe("texts in a DXF file", () => {
  it("puts the middle of a text where it is, however it is aligned", () => {
    const codes = (more: Array<string | number>): Written => ["TEXT", 8, "0", 10, 10, 20, 20, 40, 2, 1, "KITCHEN", ...more];
    const [plain, right, top, turned, fitted] = read([codes([]), codes([72, 2, 11, 10, 21, 20]), codes([72, 1, 73, 3, 11, 10, 21, 20]), codes([50, 90]), codes([72, 5, 11, 30, 21, 20]), LINE]).texts;
    expect(plain).toMatchObject({ text: "KITCHEN", height: near(2), turn: near(0), at: close([10 + plain.width / 2, -21]) });
    expect(right.at).toEqual(close([10 - plain.width / 2, -21]));
    expect(top.at).toEqual(close([10, -19]));
    // Up the page: a quarter turn against the clock.
    expect(turned).toMatchObject({ turn: near(-90), at: close([9, -20 - plain.width / 2]) });
    expect(fitted).toMatchObject({ width: near(20), at: close([20, -21]) });
  });

  it("leaves out formatting and splits lines", () => {
    const { texts } = read([
      ["MTEXT", 8, "0", 10, 0, 20, 0, 40, 3, 71, 5, 3, "{\\fArial|b1|i0;\\H1.2x;PRIMARY ", 1, "BEDROOM}\\P12'-6\\S1#2;\" x 10'\\~0\"", 50, 0],
      ["MTEXT", 8, "0", 10, 0, 20, 0, 40, 3, 71, 1, 1, "\\A1;\\C3;caf\\U+00E9 \\{A\\}", 11, 0, 21, 1],
      ["TEXT", 8, "0", 10, 0, 20, 0, 40, 1, 1, "%%UHALL%%U 90%%d %%c5 %%p1"],
      LINE,
    ]);
    expect(texts.map(({ text }) => text)).toEqual(["PRIMARY BEDROOM", "12'-6 1/2\" x 10' 0\"", "café {A}", "HALL 90° ⌀5 ±1"]);
    // Two lines five apart around the middle, and a text that hangs down from its top left corner, turned.
    expect(texts[0].at).toEqual(close([0, -2.5]));
    expect(texts[1].at).toEqual(close([0, 2.5]));
    expect(texts[2]).toMatchObject({ turn: near(-90), at: close([1.5, -texts[2].width / 2]) });
  });

  it("breaks lines at the width of their column", () => {
    const { texts } = read([["MTEXT", 8, "0", 10, 0, 20, 0, 40, 1, 41, 9, 71, 2, 1, "PRIMARY BEDROOM SUITE"], LINE]);
    expect(texts.map(({ text, at }) => [text, at])).toEqual([["PRIMARY", close([0, 0.5])], ["BEDROOM", close([0, 0.5 + 5 / 3])], ["SUITE", close([0, 0.5 + 10 / 3])]]);
  });

  it("reads old code pages and new files alike", () => {
    const parts: DxfParts = { header: { $ACADVER: [1, "AC1015"], $DWGCODEPAGE: [3, "ANSI_1252"] }, entities: [["TEXT", 8, "KÜCHE", 10, 0, 20, 0, 40, 1, 1, "KÜCHE"], LINE] };
    const old = Uint8Array.from(writeDxf(parts), (c) => c.charCodeAt(0));
    expect(readDxf(old, "old.dxf").texts[0].text).toBe("KÜCHE");
    expect(readDxf(bytes(writeDxf(parts)), "new.dxf").texts[0].text).toBe("KÜCHE");
    const japanese = writeDxf({ header: { $DWGCODEPAGE: [3, "ANSI_932"] }, entities: [["TEXT", 8, "0", 10, 0, 20, 0, 40, 1, 1, "##"], LINE] });
    // 台所, kitchen.
    const shifted = Uint8Array.from(japanese.replace("##", "\x91\xe4\x8f\x8a"), (c) => c.charCodeAt(0));
    expect(readDxf(shifted, "jp.dxf").texts[0].text).toBe("台所");
  });

  it("is still read from left to right in a mirrored block", () => {
    const { texts } = read({ blocks: [{ name: "B", entities: [["TEXT", 8, "0", 10, 0, 20, 0, 40, 1, 1, "UP"]] }], entities: [["INSERT", 8, "0", 2, "B", 10, 0, 20, 0, 41, -1], LINE] });
    expect(texts[0].turn).toBeCloseTo(0, 9);
    expect(texts[0].at[0]).toBeLessThan(0);
  });
});

describe("dimensions", () => {
  const measured: Written = ["DIMENSION", 8, "A-DIMS", 2, "*D1", 3, "ARCH", 70, 32, 10, 150, 20, 40, 11, 75, 21, 44, 13, 0, 23, 0, 14, 150, 24, 0, 50, 0, 42, 150];

  it("are drawn as their block says", () => {
    const sheet = read({ blocks: [{ name: "*D1", entities: [["LINE", 8, "0", 10, 0, 20, 40, 11, 150, 21, 40], ["MTEXT", 8, "0", 10, 75, 20, 44, 40, 4, 71, 5, 1, "12'-6\""], ["POINT", 8, "Defpoints", 10, 0, 20, 0]] }], entities: [measured] });
    expect(sheet.lines).toHaveLength(1);
    expect(sheet.layers).toEqual(["A-DIMS"]);
    expect(sheet.texts).toEqual([expect.objectContaining({ text: "12'-6\"", at: close([75, -44]) })]);
  });

  it("are made from their points when the drawing of them is missing", () => {
    const style: Written = ["DIMSTYLE", 2, "Arch", 70, 0, 40, 48, 140, 0.125, 277, 4];
    const sheet = read({ styles: [style], entities: [measured, [...measured, 1, "<> CLEAR"], [...measured, 1, " "]] });
    expect(sheet.lines.slice(0, 3).map(({ a, b }) => [a, b])).toEqual([[close([0, -40]), close([150, -40])], [close([0, 0]), close([0, -40])], [close([150, 0]), close([150, -40])]]);
    expect(sheet.texts.map(({ text, height }) => [text, height])).toEqual([["12'-6\"", near(6)], ["12'-6\" CLEAR", near(6)]]);
  });
});

describe("the units of a DXF file", () => {
  it("come from the file, as far as it says something", () => {
    const unit = (header: DxfParts["header"]) => read({ header, entities: [LINE] }).unit;
    expect(unit({ $INSUNITS: [70, 4] })).toEqual({ meters: 0.001, because: "Units in the file: millimeters" });
    expect(unit({ $INSUNITS: [70, 6], $LUNITS: [70, 4] })).toEqual({ meters: 1, because: "Units in the file: meters" });
    expect(unit({ $INSUNITS: [70, 0], $LUNITS: [70, 4] })).toEqual({ meters: 0.0254, because: "The file writes lengths in feet and inches" });
    expect(unit({ $INSUNITS: [70, 0], $LUNITS: [70, 2] })).toBeNull();
    expect(unit({})).toBeNull();
  });
});

describe("what is left out", () => {
  it("layers that are off or frozen, paper, hidden things and helper points", () => {
    const on = (layer: string, ...more: Array<string | number>): Written => ["LINE", 8, layer, 10, 0, 20, 0, 11, 10, 21, 0, ...more];
    const sheet = read({
      layers: [["ON"], ["OFF", 62, -7], ["FROZEN", 70, 1], ["DEFPOINTS"]],
      blocks: [{ name: "B", entities: [on("0"), on("ON")] }],
      entities: [on("ON"), on("off"), on("Frozen"), on("Defpoints"), on("ON", 60, 1), on("ON", 67, 1), ["INSERT", 8, "OFF", 2, "B", 10, 0, 20, 5], ["INSERT", 8, "FROZEN", 2, "B", 10, 0, 20, 9]],
    });
    // A block on a layer that is off still shows what it has on other layers; on a frozen one it is gone.
    expect(sheet.lines.map(({ a, layer }) => [a[1], sheet.layers[layer]])).toEqual([[near(0), "ON"], [near(-5), "ON"]]);
  });

  it("keeps the paper when the model is empty", () => {
    expect(read([["LINE", 8, "0", 67, 1, 10, 0, 20, 0, 11, 10, 21, 0]]).lines).toHaveLength(1);
  });

  it("tells dashed lines by their own type, their layer's or their block's", () => {
    const sheet = read({
      layers: [["HIDDEN-LAYER", 6, "HIDDEN2"], ["0"]],
      lineTypes: { HIDDEN2: [0.125, -0.0625], Continuous: [], WALL: [5] },
      blocks: [{ name: "B", entities: [["LINE", 8, "0", 6, "ByBlock", 10, 0, 20, 0, 11, 1, 21, 0]] }],
      entities: [LINE, [...LINE, 6, "HIDDEN2"], ["LINE", 8, "HIDDEN-LAYER", 10, 0, 20, 1, 11, 5, 21, 1], [...LINE, 6, "WALL"], ["INSERT", 8, "0", 6, "HIDDEN2", 2, "B", 10, 0, 20, 0], ["CIRCLE", 8, "0", 6, "HIDDEN2", 10, 0, 20, 0, 40, 3]],
    });
    expect(sheet.lines.map(({ dashed }) => dashed ?? false)).toEqual([false, true, true, false, true]);
    expect(sheet.arcs).toEqual([expect.objectContaining({ radius: 3, dashed: true })]);
  });

  it("draws the pictures that objects of special programs carry", () => {
    const words = (kind: number, ...parts: Array<["real" | "whole" | "text", ...Array<number | string>]>) => {
      const bytes: number[] = [];
      for (const [sort, ...values] of parts) {
        for (const value of values) {
          const view = new DataView(new ArrayBuffer(sort === "real" ? 8 : 4));
          if (sort === "real") view.setFloat64(0, Number(value), true);
          if (sort === "whole") view.setInt32(0, Number(value), true);
          bytes.push(...(sort === "text" ? [...`${value}\0`].map((c) => c.charCodeAt(0)) : new Uint8Array(view.buffer)));
          while (bytes.length % 4) bytes.push(0);
        }
      }
      const head = new Uint8Array(new Uint32Array([bytes.length + 8, kind]).buffer);
      return [...head, ...bytes];
    };
    const steps = [
      ...words(16, ["whole", 1]),
      ...words(6, ["whole", 2], ["real", 0, 0, 0, 10, 0, 0]),
      ...words(20, ["whole", 1]),
      ...words(7, ["whole", 3], ["real", 0, 0, 0, 4, 0, 0, 0, 4, 0]),
      ...words(29, ["real", 1, 0, 0, 100, 0, 1, 0, 50, 0, 0, 1, 0, 0, 0, 0, 1]),
      // A quarter circle that runs clockwise, as seen from below.
      ...words(4, ["real", 0, 0, 0, 3, 0, 0, -1, 0, 1, 0, Math.PI / 2], ["whole", 0]),
      ...words(31),
      ...words(5, ["real", 5, 0, 0, 0, 5, 0, -5, 0, 0], ["whole", 0]),
      ...words(9, ["whole", 3], ["real", 0, 0, 0, 1, 0, 0, 1, 1, 0], ["whole", 4, 3, 0, 1, 2]),
      ...words(10, ["real", 20, 20, 0, 0, 0, 1, 1, 0, 0, 2, 1, 0], ["text", "DOOR 1"]),
    ];
    const hex = steps.map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
    const data = `${"00".repeat(8)}${hex}`;
    const lines = data.match(/.{1,254}/g)!.flatMap((part) => [310, part]);
    const sheet = read({ layers: [["0"], ["A-WALL"]], entities: [["AEC_WALL", 8, "0", 160, data.length / 2, ...lines, 100, "AecDbWall"], ["ACAD_PROXY_ENTITY", 8, "0", 90, 498, 92, 0, 93, 8, 310, "FF"]] });
    expect(sheet.lines.map(({ a, b }) => [...a, ...b])).toEqual([[0, 0, 10, 0], [0, 0, 1, 0], [1, 0, 1, -1], [1, -1, 0, 0]].map((line) => line.map((value) => expect.closeTo(value, 6))));
    expect(sheet.fills).toEqual([expect.objectContaining({ shade: 0.15 })]);
    expect(sheet.arcs).toEqual([
      expect.objectContaining({ center: close([100, -50]), radius: 3, from: expect.closeTo(270, 6), to: expect.closeTo(360, 6) }),
      expect.objectContaining({ center: close([0, 0]), radius: expect.closeTo(5, 6), from: expect.closeTo(180, 6), to: expect.closeTo(360, 6) }),
    ]);
    expect(sheet.texts).toEqual([expect.objectContaining({ text: "DOOR 1", height: 2, turn: 0 })]);
    expect(sheet.layers[sheet.lines[0].layer]).toBe("A-WALL");
  });

  it("what lies under white patches: the wall behind a door, but not the door", () => {
    const patch = (...corners: number[]): Written => ["WIPEOUT", 8, "0", 10, 0, 20, 0, 11, 40, 21, 0, 12, 0, 22, 10, 13, 1, 23, 1, 71, corners.length > 4 ? 2 : 1, 91, corners.length / 2, ...corners.flatMap((value, i) => [i % 2 ? 24 : 14, value])];
    const face = (y: number): Written => ["LINE", 8, "0", 10, 0, 20, y, 11, 100, 21, y];
    const leaf: Written = ["LINE", 8, "0", 10, 2, 20, 1, 11, 2, 21, 9];
    // 40 by 10, from its lower left corner.
    const door = { name: "D", entities: [leaf, patch(-0.5, -0.5, 0.5, 0.5)] };
    const sheet = read({ blocks: [door], entities: [face(2), ["INSERT", 8, "0", 2, "D", 10, 30, 20, 0], face(8), patch(-0.5, -0.5, -0.25, -0.5, -0.25, 0.5, -0.5, 0.5, -0.5, -0.5)] });
    expect(sheet.lines.map(({ a, b }) => [close(a), close(b)])).toEqual([[[10, -2], [30, -2]], [[70, -2], [100, -2]], [[32, -1], [32, -9]], [[10, -8], [30, -8]], [[70, -8], [100, -8]]].map((line) => line.map((p) => close(p as Point))));
  });

  it("lost lines far away and lines that run for miles", () => {
    const home = drawPlan(FLAT, PLAIN);
    const text = strokesToDxf(home, { at: [5e6, 5e6] });
    const clean = readDxf(bytes(text), "a.dxf");
    const lost: Written[] = [LINE, ["LINE", 8, "0", 10, 5e6, 20, 5e6, 11, 9e7, 21, 9e7], ["TEXT", 8, "0", 10, 0, 20, 0, 40, 1, 1, "x"]];
    const messy = readDxf(bytes(text.replace("0\nENDSEC\n0\nEOF", `${lost.flatMap(([type, ...codes]) => [0, type, ...codes]).join("\n")}\n0\nENDSEC\n0\nEOF`)), "b.dxf");
    expect(messy.bounds).toEqual(clean.bounds);
    expect(messy.lines).toHaveLength(clean.lines.length);
    // Two plans beside each other are both kept, however far apart.
    const pair = readDxf(bytes(strokesToDxf({ ...home, lines: [...home.lines, ...home.lines.map((line) => ({ ...line, a: [line.a[0] + 90, line.a[1]] as Point, b: [line.b[0] + 90, line.b[1]] as Point }))] })), "c.dxf");
    expect(pair.lines).toHaveLength(home.lines.length * 2);
  });

  it("lines to nowhere, however many a broken program wrote", () => {
    const text = strokesToDxf(drawPlan(FLAT, PLAIN));
    const clean = readDxf(bytes(text), "a.dxf");
    for (const nowhere of [1e7, 1e9, 1e20, 1e308]) {
      const wild = Array.from({ length: Math.round(clean.lines.length / 3) }, (_, i) => [0, "LINE", 8, "0", 10, i, 20, 0, 11, i % 2 ? nowhere : -nowhere, 21, i].join("\n"));
      const messy = readDxf(bytes(text.replace("0\nENDSEC\n0\nEOF", `${wild.join("\n")}\n0\nENDSEC\n0\nEOF`)), "b.dxf");
      expect([messy.bounds, messy.lines.length], `to ${nowhere}`).toEqual([clean.bounds, clean.lines.length]);
    }
  });
});

describe("files that can't be read", () => {
  const says = async (content: string | Uint8Array<ArrayBuffer>, name: string) => {
    const error = await openDrawing(fileOf(content, name)).then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(DrawingError);
    return (error as DrawingError).message;
  };

  it("say what to do instead", async () => {
    expect(await says("AC1032\0\0\0\0\0", "plan.dxf")).toMatch(/can't read DWG files/);
    expect(await says("AutoCAD Binary DXF\r\n\x1a\0", "plan.dxf")).toMatch(/binary DXF/);
    expect(await says("", "plan.dxf")).toMatch(/is empty/);
    expect(await says("PK\x03\x04", "plans.zip")).toMatch(/Unpack it/);
    expect(await says('<?xml version="1.0"?>\n<svg></svg>', "plan.svg")).toMatch(/print it to a PDF/);
    expect(await says("hello", "plan.txt")).toMatch(/Use a PDF, a DXF file or a picture/);
    expect(await says("0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n", "plan.dxf")).toMatch(/damaged/);
    expect(await says(writeDxf({ entities: [] }), "plan.dxf")).toMatch(/Nothing is drawn/);
    expect(await says(writeDxf({ entities: [["AEC_WALL", 8, "A-WALL"]] }), "plan.dxf")).toMatch(/AutoCAD Architecture/);
    expect(await says(writeDxf({ blocks: [{ name: "X", flags: 4, entities: [] }], entities: [["INSERT", 8, "0", 2, "X", 10, 0, 20, 0]] }), "plan.dxf")).toMatch(/bind the external references/);
  });

  it("are told from files that are no plans", () => {
    expect(["A-101.PDF", "house.dxf", "photo.jpeg", "house.dwg", "scan.tif"].filter((name) => isPlanFile({ name }))).toHaveLength(5);
    expect(["kitchen.studio.json", "notes.txt", "dxf"].filter((name) => isPlanFile({ name }))).toEqual([]);
  });

  it("are read as far as they go when their end is missing", () => {
    const text = strokesToDxf(drawPlan(FLAT, PLAIN));
    const whole = readDxf(bytes(text), "a.dxf").lines.length;
    const half = readDxf(bytes(text.slice(0, text.indexOf("ENTITIES") + 6000)), "b.dxf").lines.length;
    expect(half).toBeGreaterThan(10);
    expect(half).toBeLessThan(whole);
    // Windows line ends, and a name without its ending.
    expect(readDxf(bytes(text.replace(/\n/g, "\r\n")), "c").lines).toHaveLength(whole);
  });
});
