/** Follows the drawing steps of a PDF page and notes the lines, areas and texts it leaves on the paper. */
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Bounds } from "../geometry";
import type { Point } from "../types";
import { areasOf } from "./areas";
import { arcOf, joinSwings, pointsAlong, swingOf, type Swing } from "./curves";
import { arcEnds } from "./extent";
import { arcPoints, Collector } from "./ink";
import { aim, angleOf, put, SAME, shift, sizeOf, times, type Matrix } from "./matrix";
import type { Piece } from "./pdfText";

/** Font as pdf.js keeps it, as far as it is needed here. */
export type Font = { fontMatrix?: number[]; vertical?: boolean };
type Glyph = { unicode?: string; width?: number; isSpace?: boolean };

export type Steps = { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> };

export type Surroundings = {
  /** From the page's own units to the sheet. */
  matrix: Matrix;
  page: Bounds;
  font(name: string): Font | null;
  /** Whether a layer is shown, and its name; for layers in the file's own form. */
  isShown(layer: unknown): boolean;
  nameOf(layer: unknown): string | null;
};

export type Walked = {
  ink: Collector;
  pieces: Piece[];
  /** Where pictures are. */
  pictures: Bounds[];
  /** Points between two places a line can end at, when a printer driver has rounded them to dots; otherwise 0. */
  grain: number;
};

type Pen = { shade: number | null; pattern: boolean; alpha: number };

type State = {
  m: Matrix;
  clip: Bounds;
  stroke: Pen;
  fill: Pen;
  pen: number;
  dashed: boolean;
  font: Font | null;
  size: number;
  flipped: boolean;
  letterGap: number;
  wordGap: number;
  stretch: number;
  leading: number;
  rise: number;
  words: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
};

/** How exactly curves are followed, in points: a hundredth of a millimeter on paper. */
const NEAR = 0.03;
/** Lighter than this can't be seen on white paper. */
const UNSEEN = 0.94;
const PATTERN = 0.6;
/** Areas thinner than this are lines that a program filled instead of drawing them, in points. */
const THIN = 1.1;
/** Milliseconds of work between two rests. */
const SLICE = 24;

const BLACK: Pen = { shade: 0, pattern: false, alpha: 1 };
const PAINTS: Record<number, [stroke: boolean, fill: boolean, evenOdd: boolean]> = {
  [OPS.stroke]: [true, false, false],
  [OPS.closeStroke]: [true, false, false],
  [OPS.fill]: [false, true, false],
  [OPS.eoFill]: [false, true, true],
  [OPS.fillStroke]: [true, true, false],
  [OPS.eoFillStroke]: [true, true, true],
  [OPS.closeFillStroke]: [true, true, false],
  [OPS.closeEOFillStroke]: [true, true, true],
};

const rest = () => new Promise<void>((done) => setTimeout(done, 0));

function shadeOf(color: unknown): number | null {
  const hex = typeof color === "string" ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color) : null;
  if (!hex) return color === "transparent" ? null : 0;
  const [r, g, b] = hex.slice(1).map((part) => Number.parseInt(part, 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

const seen = ({ shade, alpha }: Pen) => (shade === null || alpha <= 0.02 ? 1 : 1 - (1 - shade) * alpha);

const overlap = (one: Bounds, two: Bounds): Bounds => ({ left: Math.max(one.left, two.left), top: Math.max(one.top, two.top), right: Math.min(one.right, two.right), bottom: Math.min(one.bottom, two.bottom) });
const isEmpty = ({ left, top, right, bottom }: Bounds) => right < left || bottom < top;

export function boxAround(points: Iterable<Point>): Bounds {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const [x, y] of points) {
    if (x < box.left) box.left = x;
    if (x > box.right) box.right = x;
    if (y < box.top) box.top = y;
    if (y > box.bottom) box.bottom = y;
  }
  return box;
}

const isWithin = (box: Bounds, clip: Bounds) => box.left >= clip.left - NEAR && box.right <= clip.right + NEAR && box.top >= clip.top - NEAR && box.bottom <= clip.bottom + NEAR;

/** What of a line lies inside a box. */
function cutLine(a: Point, b: Point, { left, top, right, bottom }: Bounds): [Point, Point] | null {
  let [from, to] = [0, 1];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  for (const [step, room] of [[-dx, a[0] - left], [dx, right - a[0]], [-dy, a[1] - top], [dy, bottom - a[1]]]) {
    if (step === 0) {
      if (room < 0) return null;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  if (from > to) return null;
  return [from > 0 ? [a[0] + dx * from, a[1] + dy * from] : a, to < 1 ? [a[0] + dx * to, a[1] + dy * to] : b];
}

/** What of an area lies inside a box. */
function cutArea(outline: Point[], { left, top, right, bottom }: Bounds): Point[] {
  const sides: Array<[axis: 0 | 1, limit: number, sign: 1 | -1]> = [[0, left, 1], [0, right, -1], [1, top, 1], [1, bottom, -1]];
  return sides.reduce((points, [axis, limit, sign]) => {
    const inside = (p: Point) => (p[axis] - limit) * sign >= 0;
    return points.flatMap((p, i) => {
      const before = points[(i + points.length - 1) % points.length];
      const share = (limit - before[axis]) / (p[axis] - before[axis]);
      const edge: Point[] = inside(p) !== inside(before) ? [[before[0] + (p[0] - before[0]) * share, before[1] + (p[1] - before[1]) * share]] : [];
      return inside(p) ? [...edge, p] : edge;
    });
  }, outline);
}

type Part = { line: Point } | { swing: Swing; end: Point } | { chain: Point[] };
type Loop = { start: Point; parts: Part[]; closed: boolean };

/** The lines, circles and other curves of a path, on the sheet. */
function loopsOf(data: ArrayLike<number>, m: Matrix): Loop[] {
  const loops: Loop[] = [];
  let loop: Loop | null = null;
  let last: Point = [0, 0];
  const at = (i: number) => put(m, [data[i], data[i + 1]]);
  const begin = (p: Point) => {
    loop = { start: p, parts: [], closed: false };
    loops.push(loop);
    return loop;
  };
  for (let i = 0; i < data.length; ) {
    const kind = data[i];
    i += 1;
    if (kind === 0) {
      last = at(i);
      begin(last);
      i += 2;
    } else if (kind === 1) {
      const p = at(i);
      (loop ?? begin(last)).parts.push({ line: p });
      last = p;
      i += 2;
    } else if (kind === 2 || kind === 3) {
      const target: Loop = loop ?? begin(last);
      let [one, two] = [at(i), at(i + 2)];
      let end = two;
      if (kind === 2) end = at(i + 4);
      else [one, two] = [[last[0] + (2 * (one[0] - last[0])) / 3, last[1] + (2 * (one[1] - last[1])) / 3], [end[0] + (2 * (one[0] - end[0])) / 3, end[1] + (2 * (one[1] - end[1])) / 3]];
      const curve = [last, one, two, end];
      const swing = swingOf(curve, NEAR);
      const before = target.parts[target.parts.length - 1];
      const joined = swing && before && "swing" in before ? joinSwings(before.swing, swing, NEAR) : null;
      if (joined) target.parts[target.parts.length - 1] = { swing: joined, end };
      else target.parts.push(swing ? { swing, end } : { chain: pointsAlong(curve, NEAR) });
      last = end;
      i += kind === 2 ? 6 : 4;
    } else if (kind === 4) {
      const target = loops[loops.length - 1];
      if (target && loop) {
        target.closed = true;
        last = target.start;
      }
      // What follows without a new start goes on from here.
      loop = null;
    } else break;
  }
  return loops;
}

const cornersOf = ({ start, parts }: Loop): Point[] => {
  const points: Point[] = [start];
  for (const part of parts) {
    if ("line" in part) points.push(part.line);
    else if ("chain" in part) points.push(...part.chain);
    else points.push(...arcPoints(part.swing.center, part.swing.radius, part.swing.start, part.swing.sweep).slice(1));
  }
  const last = points[points.length - 1];
  if (points.length > 1 && last[0] === start[0] && last[1] === start[1]) points.pop();
  return points;
};

/** A long thin area as the line it stands for. */
function asLine(points: Point[]): { a: Point; b: Point; pen: number } | null {
  if (points.length !== 4) return null;
  const [p, q, r, s] = points;
  const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [one, two] = [Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(r[0] - q[0], r[1] - q[1])];
  if (Math.abs(p[0] + r[0] - q[0] - s[0]) + Math.abs(p[1] + r[1] - q[1] - s[1]) > 0.1) return null;
  const [thin, long] = [Math.min(one, two), Math.max(one, two)];
  if (thin > THIN || long < thin * 4) return null;
  return one > two ? { a: middle(p, s), b: middle(q, r), pen: thin } : { a: middle(p, q), b: middle(s, r), pen: thin };
}

export async function walkPage({ fnArray, argsArray }: Steps, { matrix, page, font, isShown, nameOf }: Surroundings): Promise<Walked> {
  const ink = new Collector();
  /** White lines, in case the page itself is dark. */
  const pale = new Collector();
  const pieces: Piece[] = [];
  const pictures: Bounds[] = [];
  const fresh = (m: Matrix): State => ({
    m, clip: page, stroke: BLACK, fill: BLACK, pen: 1, dashed: false,
    font: null, size: 0, flipped: false, letterGap: 0, wordGap: 0, stretch: 1, leading: 0, rise: 0, words: SAME, x: 0, y: 0, lineX: 0, lineY: 0,
  });
  let state = fresh(matrix);
  const stack: State[] = [];
  let clipping = false;
  const marked: Array<{ shown: boolean; name: string | null }> = [];
  let hidden = false;
  let layer = "";
  const mark = () => {
    hidden = marked.some(({ shown }) => !shown);
    layer = [...marked].reverse().find(({ name }) => name !== null)?.name ?? "";
  };

  const strokeLoop = (loop: Loop, into: Collector, number: number) => {
    const { clip, dashed } = state;
    const pen = state.pen * sizeOf(state.m);
    let last = loop.start;
    const line = (p: Point) => {
      const cut = isWithin(boxAround([last, p]), clip) ? [last, p] : cutLine(last, p, clip);
      if (cut) into.line(cut[0], cut[1], pen, number, dashed);
      last = p;
    };
    for (const part of loop.parts) {
      if ("line" in part) line(part.line);
      else if ("chain" in part) part.chain.forEach(line);
      else {
        const arc = arcOf(part.swing, pen, number);
        if (isWithin(boxAround(arcEnds(arc)), clip)) into.arcs.push(dashed ? { ...arc, dashed } : arc);
        else arcPoints(part.swing.center, part.swing.radius, part.swing.start, part.swing.sweep).slice(1).forEach(line);
        last = part.end;
      }
    }
    if (loop.closed) line(loop.start);
  };

  const fillLoops = (loops: Loop[], evenOdd: boolean, number: number) => {
    const { clip, fill } = state;
    const shade = fill.pattern ? PATTERN : seen(fill);
    if (fill.shade === null && !fill.pattern) return;
    for (const outline of areasOf(loops.map(cornersOf).filter((points) => points.length > 2), !evenOdd)) {
      const thin = asLine(outline);
      if (thin) {
        const cut = cutLine(thin.a, thin.b, clip);
        if (cut && shade < UNSEEN) ink.line(cut[0], cut[1], thin.pen, number);
        continue;
      }
      const box = boxAround(outline);
      const cut = isWithin(box, clip) ? outline : isEmpty(overlap(box, clip)) ? [] : cutArea(outline, clip);
      // White over all of the page is only the paper.
      const { left, top, right, bottom } = overlap(box, page);
      const whole = (right - left) * (bottom - top) > 0.9 * (page.right - page.left) * (page.bottom - page.top);
      if (!(whole && shade > UNSEEN)) ink.fill(cut, shade, number);
    }
  };

  const path = (op: number, data: ArrayLike<number> | null) => {
    const paint = PAINTS[op];
    const loops = data && (clipping || (paint && !hidden)) ? loopsOf(data, state.m) : [];
    if (paint && !hidden && data && loops.length > 0) {
      weigh(data);
      const number = ink.layer(layer);
      pale.layer(layer);
      if (paint[1]) fillLoops(loops, paint[2], number);
      if (paint[0] && state.stroke.shade !== null) for (const loop of loops) strokeLoop(loop, seen(state.stroke) < UNSEEN || state.stroke.pattern ? ink : pale, number);
    }
    if (clipping) state.clip = loops.length > 0 ? overlap(state.clip, boxAround(loops.flatMap(cornersOf))) : { left: 1, top: 1, right: 0, bottom: 0 };
    clipping = false;
  };

  /** How many paths have only whole numbers, by the size of a unit. */
  const whole = new Map<string, number>();
  let paths = 0;
  const weigh = (data: ArrayLike<number>) => {
    paths += 1;
    for (let i = 0; i < Math.min(data.length, 24); i += 1) if (!Number.isInteger(data[i])) return;
    const unit = sizeOf(state.m).toFixed(4);
    whole.set(unit, (whole.get(unit) ?? 0) + 1);
  };
  const grainOf = () => {
    const [unit, count] = [...whole].reduce((most, one) => (one[1] > most[1] ? one : most), ["0", 0]);
    // Steps wider than this are the numbers of someone who writes PDFs by hand.
    return count > paths * 0.6 && Number(unit) <= 0.3 ? Number(unit) : 0;
  };

  const box = (points: Point[]) => boxAround(points.map((p) => put(state.m, p)));
  const picture = (m: Matrix = SAME) => {
    if (hidden) return;
    const inner = state.m;
    const place = overlap(boxAround(([[0, 0], [1, 0], [1, 1], [0, 1]] as Point[]).map((p) => put(times(inner, m), p))), state.clip);
    if (!isEmpty(place)) pictures.push(place);
  };

  const show = (glyphs: Array<Glyph | number>) => {
    if (!state.font || state.size === 0 || !Array.isArray(glyphs)) return;
    const { font: shown, size, letterGap, wordGap } = state;
    const step = size * (shown.fontMatrix?.[0] ?? 0.001);
    const across = state.stretch * (state.flipped ? -1 : 1);
    const frame = (x: number) => times(times(state.m, state.words), shift(state.x + x * across, state.y + state.rise));
    let x = 0;
    let [text, start] = ["", 0];
    const note = (end: number) => {
      const m = frame(start);
      const reading = aim(m, [across, 0]);
      const height = Math.hypot(...aim(m, [0, 1])) * size * 0.72;
      const [a, b] = [put(m, [0, 0]), put(frame(end), [0, 0])];
      if (text.trim() && !hidden && height > 0 && !shown.vertical && !isEmpty(overlap(boxAround([a, b]), state.clip))) {
        pieces.push({ text, a, b, turn: angleOf(reading), height, layer: ink.layer(layer) });
      }
      text = "";
    };
    for (const glyph of glyphs) {
      if (typeof glyph === "number") {
        const gap = (-glyph * size) / 1000;
        // Columns of a table can come in one go.
        if (gap > size * 1.2 && text) note(x);
        else if (gap > size * 0.19 && text && !text.endsWith(" ")) text += " ";
        x += gap;
        if (!text) start = x;
        continue;
      }
      if (!text) start = x;
      text += glyph.unicode ?? "";
      const spacing = (glyph.isSpace ? wordGap : 0) + letterGap;
      const wide = (glyph.width ?? 0) * step;
      x += wide + (state.flipped ? -spacing : spacing);
    }
    note(x);
    state.x += x * across;
  };

  const setPen = (width: number) => {
    state.pen = width;
  };
  const setDash = (dashes: unknown) => {
    state.dashed = Array.isArray(dashes) && dashes.length > 0 && dashes.some((length) => typeof length === "number" && length > 0);
  };
  const setFont = (name: string, size: number) => {
    state.font = font(name);
    state.flipped = size < 0;
    state.size = Math.abs(size);
  };
  const moveWords = (x: number, y: number) => {
    state.lineX += x;
    state.lineY += y;
    [state.x, state.y] = [state.lineX, state.lineY];
  };
  const save = () => {
    stack.push(state);
    state = { ...state };
  };
  const restore = () => {
    state = stack.pop() ?? state;
  };

  const steps: Record<number, (...args: never[]) => void> = {
    [OPS.save]: save,
    [OPS.restore]: restore,
    [OPS.transform]: (...m: number[]) => (state.m = times(state.m, m as unknown as Matrix)),
    [OPS.setLineWidth]: setPen,
    [OPS.setDash]: setDash,
    [OPS.setGState]: (changes: Array<[string, unknown]>) => {
      for (const [key, value] of changes) {
        if (key === "LW") setPen(Number(value));
        else if (key === "D" && Array.isArray(value)) setDash(value[0]);
        else if (key === "Font" && Array.isArray(value)) setFont(String(value[0]), Number(value[1]));
        else if (key === "CA") state.stroke = { ...state.stroke, alpha: Number(value) };
        else if (key === "ca") state.fill = { ...state.fill, alpha: Number(value) };
      }
    },
    [OPS.setStrokeRGBColor]: (color: unknown) => (state.stroke = { ...state.stroke, shade: shadeOf(color), pattern: false }),
    [OPS.setFillRGBColor]: (color: unknown) => (state.fill = { ...state.fill, shade: shadeOf(color), pattern: false }),
    [OPS.setStrokeTransparent]: () => (state.stroke = { ...state.stroke, shade: null, pattern: false }),
    [OPS.setFillTransparent]: () => (state.fill = { ...state.fill, shade: null, pattern: false }),
    [OPS.setStrokeColorN]: () => (state.stroke = { ...state.stroke, shade: 0, pattern: true }),
    [OPS.setFillColorN]: () => (state.fill = { ...state.fill, shade: 0, pattern: true }),
    [OPS.clip]: () => (clipping = true),
    [OPS.eoClip]: () => (clipping = true),
    [OPS.constructPath]: (op: number, [data]: [ArrayLike<number> | null]) => path(op, data),
    [OPS.paintFormXObjectBegin]: (inner: number[] | null, area: number[] | null) => {
      save();
      if (inner) state.m = times(state.m, inner as unknown as Matrix);
      if (area) state.clip = overlap(state.clip, box([[area[0], area[1]], [area[2], area[1]], [area[2], area[3]], [area[0], area[3]]]));
    },
    [OPS.paintFormXObjectEnd]: restore,
    [OPS.beginMarkedContent]: () => {
      marked.push({ shown: true, name: null });
      mark();
    },
    [OPS.beginMarkedContentProps]: (tag: string, group: unknown) => {
      marked.push(tag === "OC" ? { shown: isShown(group), name: nameOf(group) } : { shown: true, name: null });
      mark();
    },
    [OPS.endMarkedContent]: () => {
      marked.pop();
      mark();
    },
    [OPS.beginText]: () => {
      state.words = SAME;
      state.x = state.y = state.lineX = state.lineY = 0;
    },
    [OPS.setCharSpacing]: (value: number) => (state.letterGap = value),
    [OPS.setWordSpacing]: (value: number) => (state.wordGap = value),
    [OPS.setHScale]: (value: number) => (state.stretch = value / 100),
    [OPS.setLeading]: (value: number) => (state.leading = -value),
    [OPS.setTextRise]: (value: number) => (state.rise = value),
    [OPS.setFont]: setFont,
    [OPS.moveText]: moveWords,
    [OPS.setLeadingMoveText]: (x: number, y: number) => {
      state.leading = y;
      moveWords(x, y);
    },
    [OPS.setTextMatrix]: (m: ArrayLike<number>) => {
      state.words = [m[0], m[1], m[2], m[3], m[4], m[5]];
      state.x = state.y = state.lineX = state.lineY = 0;
    },
    [OPS.nextLine]: () => moveWords(0, state.leading),
    [OPS.showText]: show,
    [OPS.showSpacedText]: show,
    [OPS.paintImageXObject]: () => picture(),
    [OPS.paintInlineImageXObject]: () => picture(),
    [OPS.paintImageMaskXObject]: () => picture(),
    [OPS.rawFillPath]: () => picture(),
    [OPS.paintImageXObjectRepeat]: (_id: string, wide: number, high: number, places: ArrayLike<number>) => {
      for (let i = 0; i + 1 < places.length; i += 2) picture([wide, 0, 0, high, places[i], places[i + 1]]);
    },
    [OPS.paintInlineImageXObjectGroup]: (_image: unknown, places: Array<{ transform: number[] }>) => {
      for (const { transform } of places) picture(transform as unknown as Matrix);
    },
  };

  let start = performance.now();
  for (let i = 0; i < fnArray.length; i += 1) {
    steps[fnArray[i]]?.(...((argsArray[i] ?? []) as never[]));
    if (i % 256 === 255 && performance.now() - start > SLICE) {
      await rest();
      start = performance.now();
    }
  }
  // White on black, as drawings look on the screen of a CAD program.
  if (pale.lines.length > 20 && ink.lines.length < pale.lines.length / 20) {
    ink.lines.push(...pale.lines);
    ink.arcs.push(...pale.arcs);
  }
  return { ink, pieces, pictures, grain: grainOf() };
}
