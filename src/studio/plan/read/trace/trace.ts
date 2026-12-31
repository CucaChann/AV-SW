/**
 * Finds walls, lines and door swings in a picture of a plan. Dark or gray areas
 * become outlines with straight sides, everything drawn with a thin pen becomes
 * lines and parts of circles. Letters aren't read; small separate marks are kept
 * on a layer of their own.
 */
import { distance, toward } from "../../geometry";
import type { Point } from "../../types";
import type { SheetArc, SheetFill, SheetLine } from "../types";
import { inkOf, percentile, type InkMap, type Pixels } from "./ink";
import { darkerThan, grown, opened, piecesOf, strokesIn, withCorners, type Piece, type Size } from "./mask";
import { cornersOf, loopsOf, openRings, type Edge, type Loop } from "./solids";
import { joinedLines, liesOn, onArc, overlaps, partsIn, settledArcs, settledLine, type Arc, type Line } from "./strokes";
import { quartered, runsOn, swingsAt } from "./swings";
import { trailsOf } from "./thin";

export const SMALL_MARKS = "Small marks";

/** What is in a picture, in its own pixels. Layer 0 is the drawing, layer 1 holds small separate marks. */
export type Traced = {
  lines: SheetLine[];
  arcs: SheetArc[];
  fills: SheetFill[];
  layers: string[];
  /** Degrees the drawing is turned clockwise on the picture, from its long lines; between -45 and 45. */
  tilt: number;
  inverted: boolean;
};

/** Letters and symbols are smaller than this share of the picture's long side. */
const LETTER = 0.02;
/** More separate marks than this are a texture and no letters; the small ones are left out then. */
const MARKS = 8000;
/** Arcs looked at; the longest come first. */
const ARCS = 1500;
/** Gray areas lighter than this are colors and shadows, 0 to 255. */
const GRAY = 64;
const DEGREES = 180 / Math.PI;

/** How wide strokes are: the thinnest pen that is used often, and the usual width with soft edges and a pixel to spare. */
function pensIn(ink: Uint8Array, { width, height }: Size, dark: number, least: number) {
  const counts = new Float64Array(66);
  const soft = new Float64Array(16);
  const measure = (start: number, step: number, count: number) => {
    let [run, wide, peak, sum] = [0, 0, 0, 0];
    for (let k = 0, i = start; k < count; k += 1, i += step) {
      const value = ink[i];
      if (value >= dark) run += 1;
      else if (run > 0) {
        if (run < 65) counts[run] += 1;
        run = 0;
      }
      if (value >= least) {
        wide += 1;
        sum += value;
        if (value > peak) peak = value;
      } else if (wide > 0) {
        // Strokes have a crest in the middle; areas are flat, or have lines at both sides.
        if (wide < 16 && peak >= dark && sum < peak * wide * 0.8 && ink[i - step * ((wide + 1) >> 1)] > peak * 0.75) soft[wide] += 1;
        wide = peak = sum = 0;
      }
    }
  };
  for (let y = 0; y < height; y += 1) measure(y * width, 1, width);
  for (let x = 0; x < width; x += 1) measure(x, width, height);
  const even = counts.map((count, i) => count + ((counts[i - 1] ?? 0) + (counts[i + 1] ?? 0)) / 2);
  const most = even.reduce((a, b) => Math.max(a, b), 0);
  let pen = 1;
  while (pen < 64 && !(counts[pen] > 0 && even[pen] >= most * 0.25 && even[pen] >= even[pen + 1])) pen += 1;
  // Letters are drawn with thicker pens than most lines.
  return { pen: pen < 64 ? pen : 1, soft: Math.max(2, percentile(soft, 0.6) + 1) };
}

/** The direction most of the lines have or are square to, weighted by their length. */
export function tiltOf(sides: ReadonlyArray<{ dx: number; dy: number; length: number }>) {
  const steps = 360;
  const votes = new Float64Array(steps);
  const angles = sides.map(({ dx, dy }) => (((Math.atan2(dy, dx) * DEGREES) % 90) + 90) % 90);
  sides.forEach(({ length }, i) => {
    votes[Math.floor((angles[i] / 90) * steps) % steps] += length;
  });
  const around = (i: number) => [-2, -1, 0, 1, 2].reduce((sum, k) => sum + votes[(i + k + steps) % steps] * (3 - Math.abs(k)), 0);
  let best = 0;
  for (let i = 1; i < steps; i += 1) if (around(i) > around(best)) best = i;
  let tilt = ((best + 0.5) / steps) * 90;
  for (const near of [1, 0.4]) {
    let [sum, weight] = [0, 0];
    sides.forEach(({ length }, i) => {
      const off = ((angles[i] - tilt + 135) % 90) - 45;
      if (Math.abs(off) > near) return;
      sum += off * length * length;
      weight += length * length;
    });
    if (weight > 0) tilt += sum / weight;
  }
  return tilt > 45 ? tilt - 90 : tilt;
}

/** The main direction for a line that is almost along it: its ends may move by `most` pixels. */
function squared<T extends { dx: number; dy: number }>(line: T, length: number, tilt: number, most: number): T {
  const angle = Math.atan2(line.dy, line.dx) * DEGREES;
  const square = Math.round((angle - tilt) / 90) * 90 + tilt;
  const off = Math.abs(angle - square);
  if (off > 0.12 && (off / DEGREES) * (length / 2) > most) return line;
  return { ...line, dx: Math.cos(square / DEGREES), dy: Math.sin(square / DEGREES) };
}

type Solid = { loops: Loop[]; shade: number; small: boolean };

/** How dark each numbered piece is inside, 0 to 255. */
function darkness(ink: Uint8Array, labels: Int32Array, count: number) {
  const counts = Array.from({ length: count }, () => new Uint32Array(256));
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) counts[labels[i] - 1][ink[i]] += 1;
  // Above the middle: the edges of thin pieces are lighter.
  return counts.map((values) => percentile(values, 0.6));
}

const extent = ({ left, right, top, bottom }: Piece) => Math.max(right - left, bottom - top);

/** Where dark areas end and lighter ones begin: the level that the fewest pixels of the wide areas have, around half as dark as the darkest of them. */
function middleLevel(ink: Uint8Array, wide: Uint8Array, usual: number, least: number) {
  const counts = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < ink.length; i += 1) if (wide[i]) {
    counts[ink[i]] += 1;
    total += 1;
  }
  if (total < ink.length * 0.001) return usual;
  const even = counts.map((_, i) => {
    let sum = 0;
    for (let k = Math.max(0, i - 7); k <= Math.min(255, i + 7); k += 1) sum += counts[k];
    return sum;
  });
  const top = even.reduce((a, b) => Math.max(a, b), 0);
  let dark = 255;
  while (dark > 1 && !(even[dark] >= top * 0.15 && even[dark] >= even[dark - 1])) dark -= 1;
  let best = Math.round(dark * 0.5);
  for (let i = Math.round(dark * 0.36); i <= dark * 0.72; i += 1) if (even[i] < even[best] * 0.8) best = i;
  return Math.max(best, least);
}

/** Blots where strokes meet and thick letters: neither as large nor as plain as a piece of wall. */
function isBlot({ pixels, left, right, top, bottom }: Piece, side: number) {
  const [wide, tall] = [right - left, bottom - top];
  if (Math.max(wide, tall) >= side * 6) return false;
  return Math.min(wide, tall) < side * 1.6 || pixels < wide * tall * 0.65 || pixels < side * side * 2.5;
}

export function trace(pixels: Pixels): Traced {
  const map = inkOf(pixels);
  const { width, height, ink, full, noise } = map;
  const long = Math.max(width, height);
  const middle = full * 0.5;
  const least = Math.max(full * 0.2, noise * 5, 26);
  const most = Math.max(5, Math.round(long * 0.006));
  const { pen, soft } = pensIn(ink, map, middle, least);
  const lighter = darkerThan(ink, map, least);
  const usual = Math.min(most, Math.max(4, Math.round(pen * 2.2), soft + 1));
  const level = middleLevel(ink, opened(lighter, map, usual + 1), middle, least);
  // At a low level strokes are as wide as their soft edges.
  const side = level < middle * 0.8 ? Math.max(usual, soft + 2) : usual;

  const strokes = strokesIn(ink, map, middle, Math.max(full * 0.12, noise * 4.5, 16), Math.max(3, soft));
  const marks = piecesOf(strokes, map, true);
  // Grain in the paper is never as dark as a stroke.
  const strong = new Uint32Array(marks.pieces.length);
  for (let i = 0; i < ink.length; i += 1) if (marks.labels[i] && ink[i] >= least * 1.25) strong[marks.labels[i] - 1] += 1;
  const isGrain = (label: number) => label > 0 && (marks.pieces[label - 1].pixels < 6 || strong[label - 1] < Math.max(3, marks.pieces[label - 1].pixels * 0.1));
  const letter = Math.max(10, long * LETTER);
  const isSmall = (i: number) => {
    const mark = marks.pieces[marks.labels[i] - 1];
    return mark !== undefined && extent(mark) <= letter;
  };
  const isTexture = marks.pieces.length > MARKS;

  // Areas darker than half, then the gray ones between them.
  const solids: Solid[] = [];
  /** Takes the pieces out of a mask that aren't wanted. */
  const keep = (mask: Uint8Array, wanted: (piece: Piece, shade: number) => boolean) => {
    const { labels, pieces } = piecesOf(mask, map, false);
    const shades = darkness(ink, labels, pieces.length);
    const good = pieces.map((piece, k) => wanted(piece, shades[k]));
    for (let i = 0; i < labels.length; i += 1) if (labels[i] && !good[labels[i] - 1]) mask[i] = 0;
    return mask;
  };
  const outline = (mask: Uint8Array) => {
    const { labels, pieces } = piecesOf(mask, map, false);
    const shades = darkness(ink, labels, pieces.length);
    for (const [label, loops] of loopsOf(map, mask, labels)) {
      const piece = pieces[label - 1];
      const plain = piece.pixels > (piece.right - piece.left) * (piece.bottom - piece.top) * 0.8;
      solids.push({ loops, shade: 1 - shades[label - 1] / 255, small: !plain && isSmall(piece.first) });
    }
  };
  const dark = darkerThan(ink, map, level);
  const breadth = Math.max(side, Math.min(Math.max(most, 7), soft * 2 + 2));
  const rim = soft > 3 ? 2 : 1;
  const besides = (mask: Uint8Array) => lighter.map((value, i) => (value && !mask[i] ? 1 : 0));
  const solid = keep(withCorners(opened(dark, map, side), dark, map, side * side * 0.6), (piece) => !isBlot(piece, side));
  // Inner walls that the square just didn't fit into belong to the walls they meet.
  const thin = keep(opened(besides(grown(solid, map, rim)), map, breadth), (piece, shade) => shade >= level && !isBlot(piece, breadth));
  const joint = grown(thin, map, rim + 1);
  for (let i = 0; i < solid.length; i += 1) if (joint[i] && dark[i]) solid[i] = 1;
  outline(solid);
  const beside = grown(solid, map, rim);
  const wide = opened(besides(beside), map, breadth);
  // Colored corners and closets hold no lines; blots do.
  const colored = keep(wide, (piece) => !isBlot(piece, breadth));
  const gray = keep(colored.slice(), (_, shade) => shade >= GRAY);
  outline(gray);

  // What is left is drawn with a thin pen.
  const covered = grown(colored, map, 1);
  for (let i = 0; i < strokes.length; i += 1) if (covered[i] || beside[i] || isGrain(marks.labels[i]) || (isTexture && isSmall(i))) strokes[i] = 0;
  const rough = partsIn(trailsOf(map, strokes, map, Math.max(3, soft)));
  const reach = Math.max(3, soft * 1.2 + 2);
  const near = grown(solid, map, 4);
  const filled = solid.map((value, i) => value | gray[i]);
  /** The direction of the drawing, from its long sides and lines. */
  const directionOf = (some: ReadonlyArray<{ a: Point; b: Point }>) => {
    const straight = some.map(({ a, b }) => {
      const [dx, dy] = toward(a, b);
      return { dx, dy, length: distance(a, b) };
    });
    return tiltOf([...solids.flatMap(({ loops }) => loops.flatMap(({ edges }) => edges)), ...straight].filter(({ length }) => length > long * 0.012));
  };
  const direction = directionOf(rough.lines);
  const whole = settledArcs(map, filled, rough.arcs.sort((one, two) => two.x.length - one.x.length).slice(0, ARCS), reach);
  const tracked = whole.map((arc) => quartered(arc, direction));
  const ends = whole.flatMap((arc, i) => runsOn(arc, tracked[i]));
  // Tracks end half a pen early, so a gap is that much wider for them.
  const drawn = joinedLines([...rough.lines.filter((line) => !onArc(line, tracked)), ...ends], Math.max(5, long * 0.002) + Math.min(3, pen)).flatMap((line) => {
    const settled = settledLine(map, filled, line, reach);
    if (!settled || distance(settled.a, settled.b) < Math.max(4, settled.pen * 1.5) || alongside(settled, near, map)) return [];
    return [settled];
  });
  // What a door tells about its swing is better than a track that other lines cross.
  const swings: Arc[] = [];
  for (const swing of swingsAt(map, strokes, drawn.filter(({ first }) => !isSmall(first)), reach)) {
    if (!swings.some((arc) => overlaps(arc, swing)) && !tracked.some((arc) => arc.to - arc.from > 200 && overlaps(arc, swing))) swings.push(swing);
  }
  const arcs = [...swings, ...tracked.filter((arc) => !swings.some((swing) => liesOn(arc, swing)))];
  const lines = drawn.filter((line) => !onArc(line, swings));

  const tilt = directionOf(lines);
  return {
    lines: lines.map((line): SheetLine => ({ ...straightened(line, tilt), pen: line.pen, layer: isSmall(line.first) ? 1 : 0, ...(line.dashed ? { dashed: true } : {}) })),
    arcs: arcs.map((arc) => quartered(arc, tilt)).map(({ x, y, radius, from, to, pen: thickness, first }): SheetArc => ({ center: [x, y], radius, from, to, pen: thickness, layer: isSmall(first) ? 1 : 0 })),
    fills: solids.flatMap(({ loops, shade, small }): SheetFill[] => {
      const square = ({ edges, hole }: Loop) => cornersOf({ hole, edges: edges.map((edge): Edge => squared(edge, edge.length, tilt, 0.7)) });
      const outer = loops.find(({ hole }) => !hole);
      if (!outer) return [];
      return [{ outline: openRings(square(outer), loops.filter(({ hole }) => hole).map(square)), shade, layer: small ? 1 : 0 }];
    }),
    layers: ["", SMALL_MARKS],
    tilt,
    inverted: map.inverted,
  };
}

/** Whether most of a line runs right beside a dark area: then it is only the soft edge of that. */
function alongside({ a, b }: Line, near: Uint8Array, { width }: Pick<InkMap, "width">) {
  const count = Math.max(2, Math.round(distance(a, b)));
  let hits = 0;
  for (let i = 0; i <= count; i += 1) {
    const [x, y] = [a[0] + ((b[0] - a[0]) * i) / count, a[1] + ((b[1] - a[1]) * i) / count];
    hits += near[Math.floor(y) * width + Math.floor(x)] ?? 0;
  }
  return hits > (count + 1) * 0.75;
}

/** A line turned to the main direction when it is almost along it. */
function straightened({ a, b }: Pick<Line, "a" | "b">, tilt: number): { a: Point; b: Point } {
  const length = distance(a, b);
  const [dx, dy] = toward(a, b);
  const { dx: ux, dy: uy } = squared({ dx, dy }, length, tilt, 0.6);
  const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return { a: [x - (ux * length) / 2, y - (uy * length) / 2], b: [x + (ux * length) / 2, y + (uy * length) / 2] };
}
