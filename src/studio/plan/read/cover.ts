/** Takes away what can't be seen. Simple programs draw walls without gaps and put white boxes on them for the doors and windows. */
import type { Bounds } from "../geometry";
import { isInside, signedArea } from "../geometry";
import type { Point } from "../types";
import { areasOf } from "./areas";
import { boxAround, isDeep, isEmpty, overlap, partsOutside, type Shape } from "./clip";
import { arcPoints, type Collector, type Cover, type Counts } from "./ink";
import type { SheetFill, SheetLine } from "./types";

/** Covers that are looked at, and places in the grid they may take up in all. */
const MOST_COVERS = 20_000;
const MOST_PLACES = 1_000_000;
const CELLS = 48;
/** Outlines with more sides than this cut no holes into areas. */
const MOST_SIDES = 200;
/** An area hides another one only when it is this much lighter. */
const LIGHTER = 0.1;

type Known = Cover & { shape: Shape; edge: number; loops: Point[][]; number: number };

/** Finds the covers around a place without looking at all of them. */
function gridOf(covers: Known[]): (box: Bounds) => Known[] {
  const all = boxAround(covers.flatMap(({ shape: { box } }): Point[] => [[box.left, box.top], [box.right, box.bottom]]));
  const size = Math.max(all.right - all.left, all.bottom - all.top) / CELLS || 1;
  const cells = new Map<number, number[]>();
  const range = (from: number, to: number, start: number) => [Math.max(0, Math.floor((from - start) / size)), Math.min(CELLS, Math.floor((to - start) / size))];
  const visit = ({ left, right, top, bottom }: Bounds, see: (key: number) => void) => {
    const [[i0, i1], [j0, j1]] = [range(left, right, all.left), range(top, bottom, all.top)];
    for (let i = i0; i <= i1; i += 1) for (let j = j0; j <= j1; j += 1) see(i * 1000 + j);
  };
  let places = 0;
  covers.forEach(({ shape }, number) => {
    if (places > MOST_PLACES) return;
    visit(shape.box, (key) => {
      places += 1;
      const cell = cells.get(key);
      if (cell) cell.push(number);
      else cells.set(key, [number]);
    });
  });
  return (box) => {
    if (isEmpty(overlap(box, all))) return [];
    const found = new Set<number>();
    visit(box, (key) => cells.get(key)?.forEach((number) => found.add(number)));
    return [...found].map((number) => covers[number]).filter(({ shape }) => !isEmpty(overlap(shape.box, box)));
  };
}

const hides = ({ first, last }: Cover, list: keyof Counts, i: number) => i < first[list] || (last !== null && i >= last[list]);

/** The loops of an outline that goes to its holes and back by the same way. */
export function loopsFrom(outline: Point[]): Point[][] {
  const loops: Point[][] = [];
  const open: Point[] = [];
  const places = new Map<string, number>();
  for (const p of outline) {
    const key = `${p[0]} ${p[1]}`;
    const before = places.get(key);
    if (before === undefined) {
      places.set(key, open.length);
      open.push(p);
      continue;
    }
    const loop = open.splice(before + 1);
    for (const [x, y] of loop) places.delete(`${x} ${y}`);
    if (loop.length > 1) loops.push([p, ...loop]);
  }
  return [open, ...loops].filter((loop) => loop.length > 2);
}

/** Loops that all have their inside on the same hand: the outer ones count up, holes count down. */
function sameHand(loops: Point[][]) {
  const largest = loops.reduce((most, loop) => (Math.abs(signedArea(loop)) > Math.abs(most) ? signedArea(loop) : most), 0);
  return largest < 0 ? loops.map((loop) => [...loop].reverse()) : loops;
}

/** The outline a little larger, so that its sides never lie exactly on those of the area it cuts. */
function grown(outline: Point[], by: number): Point[] {
  const count = outline.length;
  const out = (a: Point, b: Point): Point => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[1] - a[1]) / length, (a[0] - b[0]) / length];
  };
  return outline.map((p, i) => {
    const [one, two] = [out(outline[(i + count - 1) % count], p), out(p, outline[(i + 1) % count])];
    const reach = by / Math.max(0.3, 1 + one[0] * two[0] + one[1] * two[1]);
    return [p[0] + (one[0] + two[0]) * reach, p[1] + (one[1] + two[1]) * reach];
  });
}

/** Whether the sides of an outline cross each other nowhere. */
function isSimple(outline: Point[]) {
  const side = (a: Point, b: Point, p: Point) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  return outline.every((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return outline.every((c, j) => {
      const d = outline[(j + 1) % outline.length];
      return j <= i + 1 || (i === 0 && j === outline.length - 1) || side(a, b, c) * side(a, b, d) >= 0 || side(c, d, a) * side(c, d, b) >= 0;
    });
  });
}

/** What is left of an area when a hole is cut into it, or over its edge. All outer loops and the hole go round the same way. */
export function cutOut(loops: Point[][], hole: Point[]): Point[][] {
  const count = hole.length;
  const inHole = (a: Point, b: Point) => isInside(hole, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  /** Pieces of the loops outside of the hole, and where along its edge they start and end. */
  const pieces: Array<{ points: Point[]; from: number; to: number }> = [];
  const whole: Point[][] = [];
  for (const loop of loops) {
    const stops: Array<{ p: Point; along: number }> = [];
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const crossings: Array<{ t: number; along: number }> = [];
      hole.forEach((p, k) => {
        const q = hole[(k + 1) % count];
        const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
        const across = dx * ey - dy * ex;
        if (across === 0) return;
        const [t, u] = [((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / across, ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / across];
        if (t >= 0 && t < 1 && u >= 0 && u < 1) crossings.push({ t, along: k + u });
      });
      stops.push({ p: a, along: -1 }, ...crossings.sort((one, two) => one.t - two.t).map(({ t, along }) => ({ p: [a[0] + dx * t, a[1] + dy * t] as Point, along })));
    });
    const cuts = stops.flatMap(({ along }, i) => (along < 0 ? [] : [i]));
    if (cuts.length === 0) {
      if (!inHole(loop[0], loop[1])) whole.push(loop);
      continue;
    }
    cuts.forEach((start, k) => {
      const end = cuts[(k + 1) % cuts.length];
      const steps = end > start ? end - start : end - start + stops.length;
      const points = Array.from({ length: steps + 1 }, (_, i) => stops[(start + i) % stops.length].p);
      const next = points.findIndex((p, i) => i > 0 && Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-9);
      if (next > 0 && !inHole(points[next - 1], points[next])) pieces.push({ points, from: stops[start].along, to: stops[end].along });
    });
  }
  if (pieces.length === 0) {
    const inside = whole.length === loops.length && loops.reduce((turns, loop) => turns + (isInside(loop, hole[0]) ? Math.sign(signedArea(loop)) : 0), 0) > 0;
    return inside ? [...whole, [...hole].reverse()] : whole;
  }
  const left = new Set(pieces);
  for (const first of pieces) {
    if (!left.has(first)) continue;
    const loop: Point[] = [];
    let piece = first;
    // Along a piece, then back along the hole to where the next one starts.
    while (left.delete(piece)) {
      loop.push(...piece.points);
      const back = ({ from }: { from: number }) => (piece.to - from + count) % count;
      const next = [first, ...left].reduce((near, one) => (back(one) < back(near) ? one : near));
      const way = back(next);
      for (let k = Math.floor(piece.to), gone = piece.to - k; gone < way; k -= 1, gone += 1) loop.push(hole[((k % count) + count) % count]);
      piece = next;
    }
    if (Math.abs(signedArea(loop)) > 1e-9) whole.push(loop);
  }
  return whole;
}

const sizeOf = (loops: Point[][]) => loops.reduce((sum, loop) => sum + signedArea(loop), 0);

/** Parts of the edge that a cover is made larger by. Boxes in a plan share their sides; each a little larger than the next, no two lie on each other. */
const growths = (number: number) => [0, 1, 2, 3].map((i) => 0.6 + 0.4 * (((number + 1) * 0.6180339887 + i * 0.27) % 1));

function cutFill(fill: SheetFill, covers: Known[]): SheetFill[] {
  let loops = sameHand(loopsFrom(fill.outline));
  for (const { loops: own, edge, number } of covers) {
    if (own.length !== 1 || own[0].length > MOST_SIDES || !isSimple(own[0])) continue;
    const before = sizeOf(loops);
    for (const growth of growths(number)) {
      const hole = grown(sameHand(own)[0], edge * growth);
      const left = cutOut(loops, hole);
      const gone = before - sizeOf(left);
      // A cut takes away no more than the hole is large; anything else went wrong on sides that lie on each other.
      if (gone < -1e-6 * before || gone > signedArea(hole) + 1e-6 * before) continue;
      loops = left;
      break;
    }
  }
  return areasOf(loops, true).map((outline) => ({ ...fill, outline }));
}

/** A broad line is an area: a box across it cuts it in two, but a narrower white line on it leaves both of its edges. */
function cutBroad(line: SheetLine, covers: Known[]): { lines: SheetLine[]; fills: SheetFill[] } {
  const { a, b, pen, layer } = line;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  /** A place from how far it is along the line and beside it. */
  const at = (along: number, beside: number): Point => [a[0] + dx * along - dy * beside, a[1] + dy * along + dx * beside];
  const half = pen / 2;
  const lines: Array<{ from: number; line: SheetLine }> = [];
  const fills: SheetFill[] = [];
  for (const fill of cutFill({ outline: [at(0, -half), at(length, -half), at(length, half), at(0, half)], shade: 0, layer }, covers)) {
    const along = fill.outline.map(([x, y]) => (x - a[0]) * dx + (y - a[1]) * dy);
    const beside = fill.outline.map(([x, y]) => (y - a[1]) * dx - (x - a[0]) * dy);
    const [from, to, low, high] = [Math.min(...along), Math.max(...along), Math.min(...beside), Math.max(...beside)];
    const isBox = fill.outline.length === 4 && Math.abs(signedArea(fill.outline)) > (to - from) * (high - low) * 0.98;
    if (isBox) lines.push({ from, line: { ...line, a: at(from, (low + high) / 2), b: at(to, (low + high) / 2), pen: high - low } });
    else fills.push(fill);
  }
  return { lines: lines.sort((one, two) => one.from - two.from).map(({ line: part }) => part), fills };
}

export type Eyes = {
  /** How far a line may lie inside a cover and still count as its edge. */
  most?: number;
  /** Lines broader than this are looked at as areas. */
  broad?: number;
};

/**
 * Leaves only what can be seen of the lines, circles and areas under other
 * areas. Stops now and then so that the page can go on.
 */
export function* uncover(ink: Collector, { most = Infinity, broad = 0 }: Eyes = {}): Generator<void> {
  const covers = ink.covers.slice(0, MOST_COVERS).map((cover, number): Known => {
    const loops = loopsFrom(cover.outline);
    const box = boxAround(cover.outline);
    const [short, long] = [box.right - box.left, box.bottom - box.top].sort((one, two) => one - two);
    return { ...cover, number, loops, edge: Math.min(short * 0.02, long * 0.002, most), shape: { loops, evenOdd: true, box, sides: cover.outline.length } };
  });
  if (covers.length === 0) return;
  const near = gridOf(covers);
  const lines: SheetLine[] = [];
  const rests: SheetFill[] = [];
  for (let i = 0; i < ink.lines.length; i += 1) {
    if (i % 32 === 31) yield;
    const line = ink.lines[i];
    const over = near(boxAround([line.a, line.b])).filter((cover) => hides(cover, "lines", i));
    if (over.length > 0 && line.pen > broad) {
      const left = cutBroad(line, over);
      lines.push(...left.lines);
      rests.push(...left.fills);
      continue;
    }
    const parts = over.reduce((rest, { shape, edge }) => rest.flatMap(([a, b]) => partsOutside(a, b, shape, edge)), [[line.a, line.b]] as Array<[Point, Point]>);
    for (const [a, b] of parts) lines.push(a === line.a && b === line.b ? line : { ...line, a, b });
  }
  const arcs = ink.arcs.filter(({ center, radius, from, to }, i) => {
    const points = arcPoints(center, radius, from, to - from);
    const over = near(boxAround(points)).filter((cover) => hides(cover, "arcs", i));
    return over.length === 0 || !points.every((p) => over.some(({ shape, edge }) => isDeep(p, shape, edge)));
  });
  yield;
  const fills: SheetFill[] = [];
  for (let i = 0; i < ink.fills.length; i += 1) {
    if (i % 8 === 7) yield;
    const fill = ink.fills[i];
    const over = near(boxAround(fill.outline)).filter((cover) => hides(cover, "fills", i) && cover.shade > fill.shade + LIGHTER);
    fills.push(...(over.length > 0 ? cutFill(fill, over) : [fill]));
  }
  [ink.lines, ink.arcs, ink.fills] = [lines, arcs, [...fills, ...rests]];
}
