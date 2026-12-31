/** Compares what was traced in a picture with the strokes it was made from. */
import { along, distance, dot2, minus, shareAlong, toward } from "../../geometry";
import { drawPlan, PLAIN, type Strokes } from "../../testing/draw";
import type { PlanDraft, Point } from "../../types";
import type { Sheet } from "../types";
import type { Print } from "./raster";

export type Likeness = {
  /** Share of the wall faces that were found, as sides of fills or as lines. */
  walls: number;
  /** How far those are off, pixels: on average, and 95 of 100 are closer than. */
  off: number;
  worst: number;
  /** Fills that are no wall. */
  falseWalls: number;
  /** Share of the length of the lines that nobody drew. */
  falseLines: number;
  /** How much of a long line is found in one piece, on average. */
  whole: number;
  /** Share of the door swings. */
  swings: number;
  falseSwings: number;
  lines: number;
  arcs: number;
  fills: number;
};

type Segment = { a: Point; b: Point };

/** Looks up segments that are close by and run the same way. */
class Nearby {
  private cells = new Map<string, Segment[]>();
  private readonly size = 24;

  constructor(segments: Segment[]) {
    for (const segment of segments) {
      const { a, b } = segment;
      const steps = Math.max(1, Math.ceil(distance(a, b) / (this.size / 2)));
      const keys = new Set<string>();
      for (let i = 0; i <= steps; i += 1) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps];
        for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) keys.add(`${Math.floor(x / this.size) + u},${Math.floor(y / this.size) + v}`);
      }
      for (const key of keys) this.cells.set(key, [...(this.cells.get(key) ?? []), segment]);
    }
  }

  /** Distance to the closest one; the direction counts when it is given. */
  gap([x, y]: Point, d?: Point) {
    let least = Infinity;
    for (const { a, b } of this.cells.get(`${Math.floor(x / this.size)},${Math.floor(y / this.size)}`) ?? []) {
      if (d && Math.abs(dot2(d, toward(a, b))) < 0.99) continue;
      const t = shareAlong(a, b, [x, y]);
      least = Math.min(least, Math.hypot(a[0] + (b[0] - a[0]) * t - x, a[1] + (b[1] - a[1]) * t - y));
    }
    return least;
  }
}

/** Places along a segment, without its very ends. */
function samples({ a, b }: Segment, step: number, margin: number): Point[] {
  const length = distance(a, b);
  const count = Math.floor((length - 2 * margin) / step);
  return Array.from({ length: Math.max(0, count) }, (_, i) => along(a, toward(a, b), margin + (i + 0.5) * step));
}

const loop = (outline: Point[]): Segment[] => outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length] }));

/** `centered`: the walls are single thin lines. */
export function compare(sheet: Pick<Sheet, "lines" | "arcs" | "fills">, home: PlanDraft, strokes: Strokes, { put }: Print, scale: number, turn: number, centered = false): Likeness {
  const at = ({ a, b }: Segment): Segment => ({ a: put(a), b: put(b) });
  const faces = (centered ? strokes : drawPlan(home, { ...PLAIN, labels: false })).lines.filter(({ layer }) => layer === "A-WALL").map(at);
  const lines = sheet.lines.filter(({ layer }) => layer === 0);
  const fills = sheet.fills.filter(({ layer }) => layer === 0);
  const arcs = sheet.arcs.filter(({ layer }) => layer === 0);

  const found = new Nearby([...lines, ...fills.flatMap(({ outline }) => loop(outline))]);
  const gaps = faces.flatMap((face) => samples(face, 0.04 * scale, 0.04 * scale).map((p) => found.gap(p, toward(face.a, face.b))));
  const good = gaps.filter((gap) => gap < 1.6).sort((a, b) => a - b);

  const real = new Nearby(faces);
  const falseWalls = fills.filter(({ outline }) => {
    const points = loop(outline).flatMap((side) => samples(side, 2, 0));
    return points.filter((p) => real.gap(p) < 2.5).length < points.length * 0.6;
  });

  const round = strokes.arcs.flatMap(({ center, radius, from, to }) => {
    const count = Math.ceil((to - from) / 6);
    const point = (i: number): Point => {
      const angle = ((from + ((to - from) * i) / count) * Math.PI) / 180;
      return put([center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius]);
    };
    return Array.from({ length: count }, (_, i) => ({ a: point(i), b: point(i + 1) }));
  });
  const drawn = new Nearby([...strokes.lines.map(at), ...round, ...faces]);
  let [total, wrong] = [0, 0];
  for (const line of lines) for (const p of samples(line, 1, 0)) {
    total += 1;
    if (drawn.gap(p) > 2) wrong += 1;
  }

  // Walls of filled plans have no lines of their own.
  const long = strokes.lines.filter(({ a, b, pen }) => distance(a, b) > 0.5 && pen < 0.05).map(at);
  const whole = long.map((line) => {
    const d = toward(line.a, line.b);
    const parts = lines.filter(({ a, b }) => Math.abs(dot2(d, toward(a, b))) > 0.995 && [a, b].every((p) => Math.abs((p[0] - line.a[0]) * d[1] - (p[1] - line.a[1]) * d[0]) < 2.5)).map(({ a, b }) => {
      const [from, to] = [a, b].map((p) => dot2(minus(p, line.a), d)).sort((one, two) => one - two);
      return Math.max(0, Math.min(distance(line.a, line.b), to) - Math.max(0, from));
    });
    return Math.max(0, ...parts) / distance(line.a, line.b);
  });

  const swings = strokes.arcs.filter(({ layer }) => layer === "A-DOOR").map(({ center, radius, from, to }) => ({ center: put(center), radius: radius * scale, from: from + turn, to: to + turn }));
  const same = (one: { center: Point; radius: number; from: number; to: number }, two: typeof one) => {
    if (distance(one.center, two.center) > Math.max(2.5, one.radius * 0.04) || Math.abs(one.radius - two.radius) > Math.max(2, one.radius * 0.04)) return false;
    // Turned by whole circles until they overlap most.
    const overlap = Math.max(...[-720, -360, 0, 360, 720].map((shift) => Math.min(one.to, two.to + shift) - Math.max(one.from, two.from + shift)));
    return overlap > (one.to - one.from) * 0.8;
  };
  const circles = strokes.arcs.map(({ center, radius, from, to }) => ({ center: put(center), radius: radius * scale, from: from + turn, to: to + turn }));
  const share = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  return {
    walls: good.length / Math.max(1, gaps.length),
    off: share(good),
    worst: good[Math.floor(good.length * 0.95)] ?? 0,
    falseWalls: falseWalls.length,
    falseLines: wrong / Math.max(1, total),
    whole: long.length > 0 ? share(whole) : 1,
    swings: swings.length > 0 ? swings.filter((swing) => arcs.some((arc) => same(swing, arc))).length / swings.length : 1,
    falseSwings: arcs.filter((arc) => arc.radius > 0.4 * scale && !circles.some((circle) => distance(circle.center, arc.center) < Math.max(4, circle.radius * 0.1) && Math.abs(circle.radius - arc.radius) < Math.max(4, circle.radius * 0.1))).length,
    lines: lines.length,
    arcs: arcs.length,
    fills: fills.length,
  };
}
