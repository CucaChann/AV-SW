import { describe, expect, it } from "vitest";
import { distance, signedArea } from "../../geometry";
import type { Strokes } from "../../testing/draw";
import type { Point } from "../../types";
import { print, type Paper } from "../testing/raster";
import { SMALL_MARKS, tiltOf, trace } from "./trace";

/** Metres on a white sheet; a pen of 2 cm is 2 pixels wide at this scale. */
const SCALE = 100;
const line = (x1: number, y1: number, x2: number, y2: number, pen = 0.02) => ({ a: [x1, y1] as Point, b: [x2, y2] as Point, pen, layer: "0" });
const box = (left: number, top: number, right: number, bottom: number, shade = 0.1) => ({ outline: [[left, top], [right, top], [right, bottom], [left, bottom]] as Point[], shade, layer: "0" });
const swing = (x: number, y: number, radius: number, from: number, to: number) => ({ center: [x, y] as Point, radius, from, to, pen: 0.02, layer: "0" });
/** Traces strokes and gives the places on the picture in metres again. */
function traced(strokes: Partial<Strokes>, paper: Partial<Paper> = {}) {
  const all: Strokes = { lines: [], arcs: [], fills: [], texts: [], ...strokes };
  const scale = paper.scale ?? SCALE;
  const { pixels, put } = print(all, { scale, ...paper });
  const [x, y] = put([0, 0]);
  const angle = ((paper.turn ?? 0) * Math.PI) / 180;
  const back = (p: Point): Point => {
    const [u, v] = [(p[0] - x) / scale, (p[1] - y) / scale];
    return [u * Math.cos(angle) + v * Math.sin(angle), v * Math.cos(angle) - u * Math.sin(angle)];
  };
  const found = trace(pixels);
  return { ...found, back, main: found.lines.filter(({ layer }) => layer === 0) };
}
/** The line that has its ends within a pixel and a half of these places. */
const between = (lines: Array<{ a: Point; b: Point }>, back: (p: Point) => Point, a: Point, b: Point) =>
  lines.some((one) => [[one.a, one.b], [one.b, one.a]].some(([p, q]) => distance(back(p), a) < 0.015 && distance(back(q), b) < 0.015));

describe("trace", () => {
  it("finds one straight line from end to end, with its pen, through everything that crosses it", () => {
    const crossing = Array.from({ length: 12 }, (_, i) => line(0.5 + i * 0.4, 0.5, 0.5 + i * 0.4, 1.5));
    const { main, back } = traced({ lines: [line(0, 1, 6, 1, 0.03), ...crossing] });
    expect(main).toHaveLength(13);
    expect(between(main, back, [0, 1], [6, 1])).toBe(true);
    const long = main.find(({ a, b }) => distance(a, b) > 500)!;
    expect(long.pen).toBeGreaterThan(2.7);
    expect(long.pen).toBeLessThan(3.4);
  });

  it("keeps the two faces of a wall apart", () => {
    const { main, back } = traced({ lines: [line(0, 1, 5, 1, 0.01), line(0, 1.08, 5, 1.08, 0.01), line(0, 3, 5, 3)] });
    expect(main).toHaveLength(3);
    expect(between(main, back, [0, 1], [5, 1])).toBe(true);
    expect(between(main, back, [0, 1.08], [5, 1.08])).toBe(true);
  });

  it("gives a dark wall its four corners, and the shade it has", () => {
    for (const turn of [0, 1.7]) {
      const { fills, back, tilt } = traced({ fills: [box(0.5, 1, 5.5, 1.2)], lines: [line(0, 2, 6, 2), line(2, 1.2, 2, 2)] }, { turn });
      expect(fills).toHaveLength(1);
      const { outline, shade } = fills[0];
      expect(outline).toHaveLength(4);
      expect(shade).toBeLessThan(0.25);
      expect(signedArea(outline)).toBeGreaterThan(0);
      for (const corner of [[0.5, 1], [5.5, 1], [5.5, 1.2], [0.5, 1.2]] as Point[]) expect(Math.min(...outline.map((p) => distance(back(p), corner)))).toBeLessThan(0.006);
      expect(tilt).toBeCloseTo(turn, 1);
    }
  });

  it("opens the outline of walls all around a room", () => {
    const { fills, back } = traced({ fills: [box(0, 0, 4, 0.2), box(0, 2.8, 4, 3), box(0, 0, 0.2, 3), box(3.8, 0, 4, 3)] });
    expect(fills).toHaveLength(1);
    expect(signedArea(fills[0].outline.map(back))).toBeCloseTo(4 * 3 - 3.6 * 2.6, 1);
  });

  it("tells gray walls from black lines and from colored rooms", () => {
    const { fills } = traced({ fills: [box(0, 0, 5, 0.25, 0.55), box(1, 1, 4, 3, 0.9)], lines: [line(0, 0, 5, 0), line(0, 0.25, 5, 0.25)] });
    expect(fills).toHaveLength(1);
    expect(fills[0].shade).toBeGreaterThan(0.45);
    expect(fills[0].shade).toBeLessThan(0.7);
  });

  it("finds a door swing that furniture and stairs cross", () => {
    const stairs = Array.from({ length: 6 }, (_, i) => line(0.6, 0.3 + i * 0.13, 2.5, 0.3 + i * 0.13));
    const { arcs, back } = traced({ lines: [line(0, 1.5, 1, 1.5), line(1.9, 1.5, 3, 1.5), line(1, 1.5, 1, 0.6), ...stairs], arcs: [swing(1, 1.5, 0.9, -90, 0)] });
    const door = arcs.filter(({ layer, radius }) => layer === 0 && radius > 40);
    expect(door).toHaveLength(1);
    expect(distance(back(door[0].center), [1, 1.5])).toBeLessThan(0.02);
    expect(door[0].radius).toBeCloseTo(90, -0.5);
    expect([door[0].from, door[0].to]).toEqual([expect.closeTo(270, 0), expect.closeTo(360, 0)]);
  });

  it("keeps the two panels of a sliding door apart, two pixels aside from each other", () => {
    const { main, back } = traced({ lines: [line(0, 1, 1.5, 1), line(1.48, 1.022, 3, 1.022), line(0, 2, 3, 2)] });
    expect(main).toHaveLength(3);
    for (const { a, b } of main) expect(Math.abs(back(a)[1] - back(b)[1])).toBeLessThan(0.004);
  });

  it("gives back the end of a wall beside a door", () => {
    const { main, back } = traced({
      lines: [line(0, 1, 1, 1), line(0, 1.12, 1, 1.12), line(1, 1.12, 1, 0.1), line(1.9, 1, 3, 1), line(1.9, 1.12, 3, 1.12), line(1.9, 1, 1.9, 1.12)],
      arcs: [swing(1, 1, 0.9, -90, 0)],
    });
    // It may begin a little early, where the swing already runs the same way.
    const ends = main.map(({ a, b }) => [back(a), back(b)].sort((p, q) => p[1] - q[1])).filter((pair) => pair.every(([x]) => Math.abs(x - 1.9) < 0.01));
    expect(ends).toHaveLength(1);
    expect(ends[0][0][1]).toBeLessThan(1.01);
    expect(ends[0][0][1]).toBeGreaterThan(0.85);
    expect(ends[0][1][1]).toBeCloseTo(1.12, 1);
  });

  it("finds whole circles where they touch a line", () => {
    const { arcs, back } = traced({ lines: [line(0, 1, 4, 1)], arcs: [swing(2, 1.5, 0.5, 0, 360)] });
    expect(arcs).toHaveLength(1);
    expect(arcs[0].to - arcs[0].from).toBe(360);
    expect(distance(back(arcs[0].center), [2, 1.5])).toBeLessThan(0.01);
  });

  it("puts letters on a layer of their own and finds no walls in them", () => {
    const texts = ["BEDROOM", "12-6 X 14-0"].map((text, i) => ({ text, at: [4, 2 + i * 0.4] as Point, height: 0.16, turn: 0, layer: "0" }));
    const { layers, fills, main, lines, arcs } = traced({ lines: [line(0, 0, 9, 0), line(0, 4, 9, 4)], texts });
    expect(layers[1]).toBe(SMALL_MARKS);
    expect(fills).toHaveLength(0);
    expect(main).toHaveLength(2);
    expect(lines.length).toBeGreaterThan(20);
    expect(arcs.every(({ layer }) => layer === 1)).toBe(true);
  });

  it("joins a line that was printed with small flaws", () => {
    const { main, back } = traced({ lines: [line(0, 1, 2, 1), line(2.04, 1, 3.5, 1), line(3.53, 1, 5, 1), line(0, 2, 5, 2)] });
    expect(main).toHaveLength(2);
    expect(between(main, back, [0, 1], [5, 1])).toBe(true);
  });

  it("finds nothing on empty paper, in plain black, and in tiny pictures", () => {
    for (const [width, height, value] of [[400, 300, 255], [400, 300, 0], [3, 2, 0], [1, 1, 255], [300, 8, 255]]) {
      const data = new Uint8ClampedArray(width * height * 4).fill(value);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      const { lines, arcs, fills } = trace({ width, height, data });
      expect([lines.length, arcs.length, fills.length]).toEqual([0, 0, 0]);
    }
  });
});

describe("tiltOf", () => {
  const side = (degrees: number, length: number) => ({ dx: Math.cos((degrees * Math.PI) / 180), dy: Math.sin((degrees * Math.PI) / 180), length });
  it("follows the long lines, both ways and around the corner", () => {
    expect(tiltOf([side(2, 300), side(92, 200), side(182, 100), side(45, 150), side(-88, 90)])).toBeCloseTo(2, 6);
    expect(tiltOf([side(-1, 300), side(89, 200), side(0.4, 20)])).toBeCloseTo(-1, 1);
    expect(tiltOf([])).toBeCloseTo(0, 0);
  });
});
