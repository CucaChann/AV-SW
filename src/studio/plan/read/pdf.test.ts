import { describe, expect, it } from "vitest";
import { boundsOf, distance, signedArea } from "../geometry";
import { drawPlan, type Style } from "../testing/draw";
import { BAY, FLAT, VILLA } from "../testing/houses";
import type { Point } from "../types";
import { DrawingError, openDrawing, type Sheet } from "./index";
import { fileOf } from "./testing/writeDxf";
import { chainAlong, curvesAlong, placeOnPage, strokesToPdf, wide, writePdf, type PdfLayer, type PdfPage } from "./testing/writePdf";

const open = (content: Uint8Array<ArrayBuffer>, name = "test.pdf") => openDrawing(fileOf(content, name));
async function read(page: Omit<PdfPage, "size"> & { size?: PdfPage["size"] }, layers?: PdfLayer[]): Promise<Sheet> {
  const drawing = await open(writePdf([{ size: [600, 400], ...page }], layers));
  return drawing.read(0).finally(() => drawing.close());
}
const near = (value: number, digits = 3) => expect.closeTo(value, digits);
const close = (p: Point, digits = 3) => [near(p[0], digits), near(p[1], digits)];
const POINT = 0.0254 / 72;

describe("a home that goes out as PDF", () => {
  const FULL: Style = { walls: "double-filled", doors: "swing", windows: "glass", furniture: true, dimensions: "feet", labels: true, titleBlock: true, layers: true };

  it.each([["flat", FLAT, undefined], ["villa", VILLA, undefined], ["bay", BAY, undefined], ["flat with short lines for its curves", FLAT, 12]] as const)("comes back whole: %s", async (_, home, chains) => {
    const strokes = drawPlan(home, FULL);
    const style = { scale: 48, chains, at: [300, 320] as Point };
    const drawing = await open(strokesToPdf(strokes, style));
    const sheet = await drawing.read(0);
    drawing.close();
    const put = placeOnPage(style);
    // A tenth of a millimeter in the building, in points on paper.
    const off = 1e-4 / 48 / POINT;
    expect(sheet).toMatchObject({ source: "pdf", unit: null, paper: near(POINT, 12), bounds: { left: 0, top: 0, right: 2592, bottom: 1728 }, picture: null });
    const layer = ({ layer: number }: { layer: number }) => sheet.layers[number];
    expect(sheet.lines).toHaveLength(strokes.lines.length);
    strokes.lines.forEach((stroke, i) => {
      const line = sheet.lines[i];
      expect(Math.max(distance(line.a, put(stroke.a)), distance(line.b, put(stroke.b)))).toBeLessThan(off);
      expect(layer(line)).toBe(stroke.layer);
      expect(line.pen).toBeCloseTo(stroke.pen / 48 / POINT, 3);
    });
    expect(sheet.arcs).toHaveLength(strokes.arcs.length);
    for (const { center, radius, from, to, layer: name } of strokes.arcs) {
      const arc = sheet.arcs.find((other) => distance(other.center, put(center)) < off * 2 && Math.abs(other.radius - radius / 48 / POINT) < off * 2 && Math.abs(Math.sin(((other.from - from) * Math.PI) / 360)) < 2e-3)!;
      expect(arc).toBeDefined();
      expect(arc.to - arc.from).toBeCloseTo(to - from, 1);
      expect(layer(arc)).toBe(name);
    }
    expect(sheet.fills).toHaveLength(strokes.fills.length);
    strokes.fills.forEach(({ outline, shade, layer: name }, i) => {
      expect(outline.every((p, k) => distance(put(p), sheet.fills[i].outline[k]) < off)).toBe(true);
      expect(sheet.fills[i].shade).toBeCloseTo(shade, 1);
      expect(layer(sheet.fills[i])).toBe(name);
    });
    expect(sheet.texts).toHaveLength(strokes.texts.length);
    for (const { text, at, turn, height, layer: name } of strokes.texts) {
      const same = sheet.texts.find((other) => other.text === text && distance(other.at, put(at)) < off)!;
      expect(same).toBeDefined();
      expect(same.turn).toBeCloseTo(turn, 3);
      expect(same.height).toBeCloseTo(height / 48 / POINT, 3);
      expect(layer(same)).toBe(name);
    }
  });

  // Printer drivers write whole numbers of dots, and circles as short lines.
  it.each([[1200, 45], [600, 24], [600, 10], [400, 12]])("comes back from a printer driver with %i dots per inch and %i lines for a quarter circle", async (dots, chains) => {
    for (const home of [FLAT, VILLA, BAY]) {
      const strokes = drawPlan(home, FULL);
      const style = { dots, chains, at: [300, 320] as Point };
      const drawing = await open(strokesToPdf(strokes, style));
      const sheet = await drawing.read(0);
      drawing.close();
      const put = placeOnPage(style);
      const off = 72 / dots;
      expect(sheet.lines).toHaveLength(strokes.lines.length);
      expect(strokes.lines.every(({ a, b }, i) => distance(sheet.lines[i].a, put(a)) < off && distance(sheet.lines[i].b, put(b)) < off)).toBe(true);
      const missing = strokes.arcs.filter(({ center, radius, from, to }) => !sheet.arcs.some((arc) => distance(arc.center, put(center)) < off * 4 && Math.abs(arc.radius - radius / 48 / POINT) < off * 4 && Math.abs(arc.to - arc.from - to + from) < 3));
      expect(missing).toEqual([]);
      expect(sheet.arcs).toHaveLength(strokes.arcs.length);
    }
  });

  it("leaves out layers that are hidden", async () => {
    const strokes = drawPlan(FLAT, FULL);
    const drawing = await open(strokesToPdf(strokes, { hidden: ["A-FURN", "A-ANNO-DIMS"] }));
    const sheet = await drawing.read(0);
    drawing.close();
    expect(sheet.lines).toHaveLength(strokes.lines.filter(({ layer }) => layer !== "A-FURN" && layer !== "A-ANNO-DIMS").length);
    expect(sheet.texts.map(({ text }) => text)).not.toContain("35'-5 3/16\"");
    expect(sheet.layers).not.toContain("A-FURN");
  });
});

describe("paths on a page", () => {
  it("apply matrices, forms and pens", async () => {
    const sheet = await read({
      content: "2 w q 2 0 0 2 100 50 cm 0 0 m 10 0 l S Q /X0 Do",
      objects: [{ entries: "/Type /XObject /Subtype /Form /BBox [0 0 50 50] /Matrix [0 1 -1 0 300 100]", content: "0.5 w 0 0 m 30 0 l S 60 60 m 70 70 l S 40 10 m 90 10 l S" }],
    });
    expect(sheet.lines).toEqual([
      expect.objectContaining({ a: close([100, 350]), b: close([120, 350]), pen: near(4) }),
      expect.objectContaining({ a: close([300, 300]), b: close([300, 270]), pen: near(0.5) }),
      // Cut at the edge of the form; what is outside is gone.
      expect.objectContaining({ a: close([290, 260]), b: close([290, 250]) }),
    ]);
  });

  it("come once when the program closed a path of one line", async () => {
    const sheet = await read({ content: "10 10 m 100 10 l h S 10 50 m 100 50 l 100 90 l h S" });
    expect(sheet.lines).toHaveLength(4);
    expect(sheet.lines[0]).toMatchObject({ a: close([10, 390]), b: close([100, 390]) });
  });

  it("turn with the page, start at its crop box and grow with its unit", async () => {
    const content = "100 100 m 200 100 l S";
    expect((await read({ content, more: "/Rotate 90" })).lines[0]).toMatchObject({ a: close([100, 100]), b: close([100, 200]) });
    const cropped = await read({ content, more: "/CropBox [50 50 350 250]" });
    expect(cropped.lines[0]).toMatchObject({ a: close([50, 150]), b: close([150, 150]) });
    expect(cropped.bounds).toEqual({ left: 0, top: 0, right: 300, bottom: 200 });
    // A unit of two points: everything is twice as large on paper.
    const large = await read({ content, more: "/UserUnit 2" });
    expect(large.lines[0]).toMatchObject({ a: close([200, 600]), b: close([400, 600]) });
    expect(large.paper).toBeCloseTo(POINT, 12);
  });

  it("cut lines at a clip and drop what is outside", async () => {
    const sheet = await read({ content: "q 100 100 100 100 re W n 50 150 m 250 150 l S 50 50 m 250 50 l S 150 150 100 100 re f Q 0 0 m 10 0 l S" });
    expect(sheet.lines).toEqual([expect.objectContaining({ a: close([100, 250]), b: close([200, 250]) }), expect.objectContaining({ a: close([0, 400]), b: close([10, 400]) })]);
    expect(sheet.fills[0].outline).toHaveLength(4);
    expect(new Set(sheet.fills[0].outline.flat().map(Math.round))).toEqual(new Set([150, 200, 250]));
  });

  it("are cut to the shape of their clip, as the hatches of walls are", async () => {
    // An L of walls, hatched by lines across all of the box around it, and filled by one large box.
    const corner = "100 100 m 300 100 l 300 120 l 120 120 l 120 300 l 100 300 l h";
    const sheet = await read({ content: `q ${corner} W n 0.8 g 0 0 400 400 re f 100 110 m 300 110 l S 100 200 m 300 200 l S 90 90 m 310 310 l S 0 g 200 200 10 10 re f 105 200 10 10 re f Q 0 0 m 5 0 l S` });
    expect(sheet.lines.map(({ a: from, b: to }) => [from, to])).toEqual([
      [close([100, 290]), close([300, 290])],
      [close([100, 200]), close([120, 200])],
      [close([100, 300]), close([120, 280])],
      [close([0, 400]), close([5, 400])],
    ]);
    expect(sheet.fills.map(({ outline, shade }) => [outline.length, shade])).toEqual([[6, near(0.8)], [4, near(0)]]);
  });

  it("stay inside of groups, which move only once", async () => {
    const sheet = await read({ content: "/X0 Do", objects: [{ entries: "/Type /XObject /Subtype /Form /BBox [0 0 50 50] /Matrix [1 0 0 1 100 100] /Group << /S /Transparency >>", content: "10 10 m 90 10 l S" }] });
    expect(sheet.lines).toEqual([expect.objectContaining({ a: close([110, 290]), b: close([150, 290]) })]);
  });

  it("have shades, and white or clear ones can't be seen", async () => {
    const box = (x: number) => `${x} 0 20 20 re f`;
    const sheet = await read({ content: `1 g 0 0 600 400 re f 0 g ${box(0)} 1 0 0 rg ${box(30)} 0.8 g ${box(60)} q /Half gs 0 g ${box(90)} Q 1 G 0 100 m 90 100 l S 0 G 0 110 m 90 110 l S` });
    expect(sheet.fills.map(({ shade }) => Math.round(shade * 100))).toEqual([0, 30, 80, 50]);
    expect(sheet.lines).toHaveLength(1);
  });

  it("make thin filled bars lines, and keep holes", async () => {
    const sheet = await read({ content: "100 100 200 0.5 re f 100 200 100 100 re 120 220 60 60 re f* 300 200 100 100 re 320 220 60 60 re f" });
    expect(sheet.lines).toEqual([expect.objectContaining({ a: close([100, 299.75]), b: close([300, 299.75]), pen: near(0.5) })]);
    const size = (outline: Point[]) => Math.abs(outline.reduce((sum, [x, y], i) => sum + x * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * y, 0) / 2);
    // The second pair runs the same way around, so the inner one is no hole.
    expect(sheet.fills.map(({ outline }) => Math.round(size(outline)))).toEqual([10000 - 3600, 10000]);
  });
});

describe("white areas on a page", () => {
  const box = ([left, right, top, bottom]: number[]) => ({ left: near(left, 0), right: near(right, 0), top: near(top, 0), bottom: near(bottom, 0) });
  const size = (outline: Point[]) => Math.abs(signedArea(outline));

  it("make the gaps for doors and windows in walls that run on under them", async () => {
    // A wall with a door across it and a window inside of it, and a second wall that is drawn over a white box.
    const sheet = await read({ content: "0 g 100 100 200 10 re f 1 g 150 98 30 14 re f 220 103 40 4 re f 0 g 220 95 5 20 re f" });
    const dark = sheet.fills.filter(({ shade }) => shade < 0.5);
    expect(dark.map(({ outline }) => boundsOf(outline)).sort((one, two) => one.left - two.left)).toEqual([[100, 150, 290, 300], [180, 300, 290, 300], [220, 225, 285, 305]].map(box));
    // The holes are a hair larger than the boxes, so that nothing is left along their edges.
    const sizes = dark.map(({ outline }) => size(outline)).sort((one, two) => one - two);
    [100, 500, 1200 - 160].forEach((expected, i) => expect(Math.abs(sizes[i] - expected)).toBeLessThan(12));
  });

  it("cut rooms out of a dark house, and doors through the walls that are left", async () => {
    const sheet = await read({ content: "0 g 0 0 300 200 re f 1 g 10 10 100 180 re f 120 10 m 290 10 l 290 100 l 200 100 l 200 190 l 120 190 l h f 105 80 20 30 re f" });
    const [dark, ...more] = sheet.fills.filter(({ shade }) => shade < 0.5);
    expect(more).toHaveLength(0);
    // What the rooms and the ten points of wall in the door leave.
    expect(Math.abs(size(dark.outline) - (60000 - 18000 - (170 * 180 - 90 * 90) - 10 * 30))).toBeLessThan(150);
    expect(boundsOf(dark.outline)).toEqual(box([0, 300, 200, 400]));
  });

  it("can have a color, as floors do, but don't have to be cut for the walls that lie on them", async () => {
    const sheet = await read({ content: "0 g 0 0 300 200 re f 0.6 0.4 0.2 rg 10 10 280 180 re f 0.1 g 140 10 6 180 re f 0 0 m 300 0 l S" });
    const [walls, floor, wall] = sheet.fills;
    expect(sheet.fills).toHaveLength(3);
    expect(Math.abs(size(walls.outline) - (60000 - 280 * 180))).toBeLessThan(100);
    expect([size(floor.outline), size(wall.outline)].map(Math.round)).toEqual([280 * 180, 6 * 180]);
  });

  it("hide lines and circles, but not what is drawn later, on their edge or through them", async () => {
    const swing = curvesAlong([160, 260], 8, 0, 90);
    const sheet = await read({ content: `0 100 m 300 100 l S 100 200 m 200 200 l S ${swing} S 1 g 100 50 50 150 re f 150 250 40 30 re f q /Half gs 200 50 50 100 re f Q 0 g 110 120 m 140 120 l S ${curvesAlong([160, 260], 6, 0, 90)} S` });
    expect(sheet.lines.map(({ a, b }) => [a, b])).toEqual([
      [close([0, 300]), close([100, 300])],
      [close([150, 300]), close([300, 300])],
      [close([100, 200]), close([200, 200])],
      [close([110, 280]), close([140, 280])],
    ]);
    expect(sheet.arcs.map(({ radius }) => Math.round(radius))).toEqual([6]);
  });

  it("hide an older drawing when they fill the page", async () => {
    const sheet = await read({ content: "0 100 m 300 100 l S BT /F 12 Tf 50 50 Td (OLD) Tj ET 1 g 0 0 600 400 re f 0 g 0 200 m 300 200 l S BT /F 12 Tf 50 150 Td (NEW) Tj ET" });
    expect(sheet.lines.map(({ a }) => a)).toEqual([close([0, 200])]);
    expect(sheet.texts.map(({ text }) => text)).toEqual(["NEW"]);
    expect(sheet.fills).toEqual([]);
  });

  it("can be broad white lines", async () => {
    const sheet = await read({ content: "8 w 0 100 m 300 100 l S 1 G 10 w 100 100 m 140 100 l S 0.5 w 200 90 m 200 110 l S" });
    expect(sheet.fills).toEqual([]);
    expect(sheet.lines.map(({ a, b, pen }) => [a, b, pen])).toEqual([[close([0, 300]), close([100, 300], 0), near(8)], [close([140, 300], 0), close([300, 300]), near(8)]]);
  });

  it("leave both faces of a wall that is a broad dark line with a white one on it", async () => {
    const sheet = await read({ content: "10 w 50 100 m 250 100 l S 1 G 8 w 50 100 m 250 100 l S" });
    expect(sheet.fills).toEqual([]);
    expect(sheet.lines.map(({ a, b, pen }) => [Math.round(a[0]), Math.round(b[0]), (a[1] + b[1]) / 2, pen]).sort((one, two) => one[2] - two[2])).toEqual([[50, 250, near(295.5, 0), near(1, 0)], [50, 250, near(304.5, 0), near(1, 0)]]);
  });
});

describe("curves on a page", () => {
  it("become arcs when they are round", async () => {
    const sheet = await read({ content: `${curvesAlong([100, 100], 50, 0, 90)} S ${curvesAlong([300, 100], 40, 0, 360)} h S ${curvesAlong([500, 100], 60, 200, 80)} S` });
    expect(sheet.lines).toHaveLength(0);
    expect(sheet.arcs).toEqual([
      expect.objectContaining({ center: close([100, 300], 1), radius: near(50, 1), from: near(270, 1), to: near(360, 1) }),
      expect.objectContaining({ center: close([300, 300], 1), radius: near(40, 1), from: 0, to: 360 }),
      expect.objectContaining({ center: close([500, 300], 1), radius: near(60, 1), from: near(160, 1), to: near(280, 1) }),
    ]);
  });

  it("stay chains when they are not", async () => {
    const sheet = await read({ content: "100 100 m 100 200 300 200 300 100 c S" });
    expect(sheet.arcs).toHaveLength(0);
    expect(sheet.lines.length).toBeGreaterThan(8);
    expect(sheet.lines[sheet.lines.length - 1].b).toEqual(close([300, 300]));
  });

  it("are found in short lines, in one path or each on its own, with rounded numbers", async () => {
    const round = (text: string) => text.replace(/\d+\.\d+/g, (value) => (Math.round(Number(value) / 0.06) * 0.06).toFixed(2));
    const one = await read({ content: `${round(chainAlong([200, 200], 53, 10, 100, 16))} S` });
    expect(one.lines).toHaveLength(0);
    expect(one.arcs).toEqual([expect.objectContaining({ center: close([200, 200], 0), radius: near(53, 0), from: near(260, 0), to: near(350, 0) })]);
    const points = round(chainAlong([200, 200], 53, 0, 90, 10)).split(/ [ml] ?/).filter(Boolean);
    const apart = await read({ content: `${points.slice(1).map((p, i) => `${points[i]} m ${p} l S`).join(" ")} 253 200 m 253 40 l S` });
    expect(apart.arcs).toHaveLength(1);
    // The leaf of the door stays a line.
    expect(apart.lines).toHaveLength(1);
  });

  it("are not seen in boxes, octagons and bays", async () => {
    const octagon = chainAlong([200, 200], 80, 0, 360, 8);
    const sheet = await read({ content: `${octagon} h S 300 100 m 340 60 l 400 60 l 440 100 l S 20 20 60 60 re S` });
    expect(sheet.arcs).toHaveLength(0);
    expect(sheet.lines).toHaveLength(8 + 3 + 4);
  });
});

describe("dashed lines on a page", () => {
  it("can be round", async () => {
    const sheet = await read({ content: `[4 2] 0 d ${curvesAlong([100, 100], 50, 0, 90)} S` });
    expect(sheet.arcs).toEqual([expect.objectContaining({ center: close([100, 300], 1), radius: near(50, 1), dashed: true })]);
  });

  it("are told by their pattern, and joined when each dash is drawn on its own", async () => {
    const dashes = (y: number, on: number[], off: number, length: number) => {
      let out = "";
      for (let x = 20, i = 0; x < 20 + length; i += 1) {
        const wide = Math.min(on[i % on.length], 20 + length - x);
        out += `${x} ${y} m ${(x + wide).toFixed(3)} ${y} l S `;
        x = Number((x + wide + off).toFixed(3));
      }
      return out;
    };
    const sheet = await read({ content: `[4 2] 0 d 20 50 m 400 50 l S [] 0 d ${dashes(100, [9], 4.5, 300)} ${dashes(150, [18, 4], 3, 400)} 20 200 m 60 200 l S 80 200 m 120 200 l S 140 200 m 180 200 l S 200 200 m 240 200 l S 260 200 m 300 200 l S` });
    expect(sheet.lines.filter(({ dashed }) => dashed).map(({ a, b }) => [a[1], Math.round(Math.abs(b[0] - a[0]))])).toEqual([[near(350), 380], [near(300), 300], [near(250), 400]]);
    // Five equal pieces of wall between windows are too long for dashes.
    expect(sheet.lines.filter(({ dashed }) => !dashed)).toHaveLength(5);
  });

  it("are joined up to the corners where they meet", async () => {
    const [across, down] = [[0, 12, 24, 36, 48, 60].map((x) => `${100 + x} 100 m ${106 + x} 100 l S`), [0, 12, 24, 36, 48, 60].map((y) => `100 ${100 + y} m 100 ${106 + y} l S`)];
    const sheet = await read({ content: [...across, ...down].join(" ") });
    expect(sheet.lines).toEqual([expect.objectContaining({ dashed: true }), expect.objectContaining({ dashed: true })]);
    expect(sheet.lines.map(({ a, b }) => distance(a, b))).toEqual([near(66), near(66)]);
  });

  it("are not seen in a line that is drawn in many pieces", async () => {
    const pieces = Array.from({ length: 40 }, (_, i) => `${20 + i * 3} 50 m ${23 + i * 3} 50 l S`).join(" ");
    const sheet = await read({ content: pieces });
    expect(sheet.lines.filter(({ dashed }) => dashed)).toHaveLength(0);
  });
});

describe("texts on a page", () => {
  it("are joined from letters and words, but not across columns", async () => {
    const letters = [..."KITCHEN"].reduce<{ out: string; x: number }>(({ out, x }, c) => ({ out: `${out}1 0 0 1 ${x.toFixed(3)} 300 Tm (${c}) Tj `, x: x + wide(c) * 10 }), { out: "", x: 50 }).out;
    const sheet = await read({ content: `BT /F 10 Tf ${letters} 1 0 0 1 50 250 Tm (PRIMARY) Tj 1 0 0 1 ${50 + wide("PRIMARY ") * 10} 250 Tm (BEDROOM) Tj 1 0 0 1 50 200 Tm [(BA) 20 (TH) -300 (2) -3000 (WC)] TJ ET` });
    expect(sheet.texts.map(({ text }) => text)).toEqual(["BATH 2", "WC", "PRIMARY BEDROOM", "KITCHEN"].sort((a, b) => ["KITCHEN", "PRIMARY BEDROOM", "BATH 2", "WC"].indexOf(a) - ["KITCHEN", "PRIMARY BEDROOM", "BATH 2", "WC"].indexOf(b)));
    expect(sheet.texts[0]).toMatchObject({ at: close([50 + (wide("KITCHEN") * 10) / 2, 400 - 300 - 3.6]), height: near(7.2), turn: near(0), width: near(wide("KITCHEN") * 10) });
  });

  it("know their direction", async () => {
    const sheet = await read({ content: "BT /F 20 Tf 0 1 -1 0 100 100 Tm (UP) Tj ET BT /F 20 Tf 0.5 0 0 0.5 300 100 Tm 5 0 Td (HALF) Tj T* ET" });
    const [half, up] = ["HALF", "UP"].map((word) => sheet.texts.find(({ text }) => text === word)!);
    expect(up).toMatchObject({ turn: near(-90), at: close([100 - 7.2, 300 - wide("UP") * 10]) });
    expect(half).toMatchObject({ height: near(7.2), at: close([302.5 + wide("HALF") * 5, 300 - 3.6]) });
  });

  it("are read from the notes that AutoCAD leaves for its own fonts", async () => {
    const note = (rect: string, text: string) => `<< /Type /Annot /Subtype /Square /Rect [${rect}] /T (AutoCAD SHX Text) /Contents (${text}) /F 4 >>`;
    const sheet = await read({ content: "0 0 m 9 9 l S", more: `/Annots [${note("100 100 160 110", "GREAT ROOM")} ${note("300 100 310 170", "12'-6")}]` });
    expect(sheet.texts).toEqual([expect.objectContaining({ text: "GREAT ROOM", at: close([130, 295]), height: near(10), turn: 0 }), expect.objectContaining({ text: "12'-6", at: close([305, 265]), width: near(70), turn: -90 })]);
  });
});

/** One line on a small page, locked with the password "x". */
const LOCKED =
  "JVBERi0xLjcKJcK1wrYKJSBXcml0dGVuIGJ5IE11UERGIDEuMjguNwoKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFIvSW5mbzw8L1Byb2R1Y2VyPDVCNjgwQkU5RjdBNjk5RDA4NTJCQzlENT4+Pj4+CmVuZG9iagoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0NvdW50IDEvS2lkc1s0IDAgUl0+PgplbmRvYmoKCjMgMCBvYmoKPDw+PgplbmRvYmoKCjQgMCBvYmoKPDwvVHlwZS9QYWdlL01lZGlhQm94WzAgMCAxMDAgMTAwXS9Sb3RhdGUgMC9SZXNvdXJjZXMgMyAwIFIvUGFyZW50IDIgMCBSL0NvbnRlbnRzWzUgMCBSXT4+CmVuZG9iagoKNSAwIG9iago8PC9MZW5ndGggMzEvRmlsdGVyL0ZsYXRlRGVjb2RlPj4Kc3RyZWFtCnpeWPN9lPDccwCduk94wpcl7BUubZoCJ7ERcJBwSJkKZW5kc3RyZWFtCmVuZG9iagoKeHJlZgowIDYKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDQyIDAwMDAwIG4gCjAwMDAwMDAxMzIgMDAwMDAgbiAKMDAwMDAwMDE4NCAwMDAwMCBuIAowMDAwMDAwMjA1IDAwMDAwIG4gCjAwMDAwMDAzMTIgMDAwMDAgbiAKCnRyYWlsZXIKPDwvU2l6ZSA2L1Jvb3QgMSAwIFIvSURbPDYyNTI0RTExODZCMDZBQkM2Qzg5MEMzMTgyQTY2QjVFPjwyQjIwQTczN0EzRTE4NDdCMDc3NkFCRDAyREFDRTY2NT5dL0VuY3J5cHQ8PC9GaWx0ZXIvU3RhbmRhcmQvUiAyL1YgMS9MZW5ndGggNDAvUCAtNC9FbmNyeXB0TWV0YWRhdGEgdHJ1ZS9PPDQwMDhFQjRGOTA5MUJCMjQ1NjEzQUMxRDhBNERBNkYwMkNCMDE1QTgzNkFGRTBGMjg0NDVCMUIzQjUwOTZBQzM+L1U8NzJENzMyNENEQkQxODVCMThBMzc2QTkxRkNBMkZBRUQyNjIyOTA3NjkyRUM1MEYxQ0IyODIwRjJERkZEMThFND4+Pj4+CnN0YXJ0eHJlZgo0MTEKJSVFT0YK";

describe("a PDF file", () => {
  it("has pages with names and shapes", async () => {
    const page = (label: string): PdfPage => ({ size: [600, 400], content: "0 0 m 9 9 l S", label });
    const drawing = await open(writePdf([page("A-101"), { ...page("A-102"), more: "/Rotate 90" }]), "set.pdf");
    expect(drawing.pages).toEqual([{ name: "A-101", aspect: 1.5, preview: null }, { name: "A-102", aspect: near(2 / 3), preview: null }]);
    expect((await drawing.read(1)).name).toBe("set.pdf, A-102");
    drawing.close();
    const plain = await open(writePdf([{ size: [600, 400], content: "" }, { size: [600, 400], content: "" }]));
    expect(plain.pages.map(({ name }) => name)).toEqual(["Page 1", "Page 2"]);
    plain.close();
  });

  it("says what is wrong when it can't be read", async () => {
    const says = async (content: Uint8Array<ArrayBuffer>, name = "plan.pdf") => {
      const error = await open(content, name).then(() => null, (reason: unknown) => reason);
      expect(error).toBeInstanceOf(DrawingError);
      return (error as DrawingError).message;
    };
    const text = (value: string) => new TextEncoder().encode(value);
    expect(await says(text("%PDF-1.7\nnothing else"))).toMatch(/damaged or no PDF/);
    expect(await says(text("not a pdf"))).toMatch(/isn't a PDF/);
    expect(await says(new Uint8Array(0))).toMatch(/is empty/);
    expect(await says(writePdf([]))).toMatch(/has no pages/);
    expect(await says(Uint8Array.from(atob(LOCKED), (c) => c.charCodeAt(0)))).toMatch(/locked with a password/);
  });
});
