/**
 * Finds circles in what programs make of them: Bézier curves and chains of
 * short lines. Also joins the pieces of dashed lines that a file draws one by one.
 */
import type { Point } from "../types";
import { angleOf } from "./matrix";
import type { SheetArc, SheetLine } from "./types";

export type Circle = { center: Point; radius: number };

/** Circle that fits points best, by the squares of the distances. Null when they are on a line. */
export function circleAround(points: Point[]): Circle | null {
  const count = points.length;
  let [mx, my] = [0, 0];
  for (const [x, y] of points) {
    mx += x / count;
    my += y / count;
  }
  let [uu, uv, vv, u3, v3] = [0, 0, 0, 0, 0];
  for (const [x, y] of points) {
    const [u, v] = [x - mx, y - my];
    const square = u * u + v * v;
    uu += u * u;
    uv += u * v;
    vv += v * v;
    u3 += u * square;
    v3 += v * square;
  }
  const whole = uu * vv - uv * uv;
  if (!(whole > 1e-12 * (uu + vv) ** 2)) return null;
  const [u, v] = [(vv * u3 - uv * v3) / (2 * whole), (uu * v3 - uv * u3) / (2 * whole)];
  return { center: [mx + u, my + v], radius: Math.sqrt(u * u + v * v + (uu + vv) / count) };
}

const off = ({ center, radius }: Circle, [x, y]: Point) => Math.abs(Math.hypot(x - center[0], y - center[1]) - radius);

/** Degrees from one direction on to another, from -180 to 180. */
const between = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** Part of a circle on the way from one point to others, with the sense it is drawn in. */
export type Swing = Circle & { start: number; sweep: number };

const bezier = ([a, b, c, d]: Point[], t: number): Point => {
  const s = 1 - t;
  const [p, q, r, o] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return [p * a[0] + q * b[0] + r * c[0] + o * d[0], p * a[1] + q * b[1] + r * c[1] + o * d[1]];
};

/** The circle a Bézier curve runs along, or null. Curves for a quarter of a circle are off by a few thousandths of a percent. */
export function swingOf(curve: Point[], near: number): Swing | null {
  const points = [0, 0.25, 0.5, 0.75, 1].map((t) => bezier(curve, t));
  const circle = circleAround([points[0], points[2], points[4]]);
  if (!circle || circle.radius > 1e5 || points.some((p) => off(circle, p) > Math.max(near * 0.2, circle.radius * 0.0015))) return null;
  const angles = points.map((p) => angleOf([p[0] - circle.center[0], p[1] - circle.center[1]]));
  const turns = angles.slice(1).map((angle, i) => between(angles[i], angle));
  // Less than a circle in one sense; nearly straight pieces are better lines.
  if (!turns.every((turn) => Math.sign(turn) === Math.sign(turns[0]) && Math.abs(turn) < 80)) return null;
  const sweep = turns.reduce((sum, turn) => sum + turn, 0);
  return Math.abs(sweep) < 2 || circle.radius * (1 - Math.cos((sweep * Math.PI) / 360)) < near ? null : { ...circle, start: angles[0], sweep };
}

/** Points along a curve that is no circle, so close that the lines between them stay within `near`. */
export function pointsAlong(curve: Point[], near: number): Point[] {
  const [a, b, c, d] = curve;
  const bend = Math.max(Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1]), Math.hypot(b[0] - 2 * c[0] + d[0], b[1] - 2 * c[1] + d[1]));
  const pieces = Math.min(64, Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / near))));
  return Array.from({ length: pieces }, (_, i) => bezier(curve, (i + 1) / pieces));
}

/** Two swings that go on from each other on one circle. */
export function joinSwings(one: Swing, two: Swing, near: number): Swing | null {
  const close = Math.max(near * 2, one.radius * 0.01);
  if (Math.sign(one.sweep) !== Math.sign(two.sweep) || Math.abs(one.radius - two.radius) > close || Math.hypot(one.center[0] - two.center[0], one.center[1] - two.center[1]) > close) return null;
  if (Math.abs(between(one.start + one.sweep, two.start)) > 1 || Math.abs(one.sweep + two.sweep) > 361) return null;
  // The larger part knows the circle better.
  const { center, radius } = Math.abs(one.sweep) >= Math.abs(two.sweep) ? one : two;
  return { center, radius, start: one.start, sweep: one.sweep + two.sweep };
}

export function arcOf({ center, radius, start, sweep }: Swing, pen: number, layer: number): SheetArc {
  if (Math.abs(sweep) > 359) return { center, radius, from: 0, to: 360, pen, layer };
  const from = (((sweep > 0 ? start : start + sweep) % 360) + 360) % 360;
  return { center, radius, from, to: from + Math.abs(sweep), pen, layer };
}

/** A chain needs this many lines, and has to turn by this many degrees in all, to be a circle and no corner. */
const PIECES = 4;
const LEAST_TURN = 24;
/** Part of a longer chain, such as one of an ellipse, has to turn more. */
const LEAST_PART = 60;
/** Lines that turn more than this from one to the next are corners. */
const MOST_TURN = 33;
const LONGEST_CHAIN = 720;
const CROWD = 8;
/** Rounded numbers turn short lines by up to this many degrees. */
const MOST_NOISE = 25;

/** Replaces chains of short lines that run along a circle by arcs. `near`: how exact the file's numbers are. */
export function straightChains(lines: SheetLine[], near = 0): { lines: SheetLine[]; arcs: SheetArc[] } {
  const count = lines.length;
  if (count < PIECES) return { lines, arcs: [] };
  // Ends that lie on one place are found by their numbers: programs write the same point twice the same way.
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { a, b } of lines) {
    left = Math.min(left, a[0], b[0]);
    right = Math.max(right, a[0], b[0]);
    top = Math.min(top, a[1], b[1]);
    bottom = Math.max(bottom, a[1], b[1]);
  }
  const step = Math.max(right - left, bottom - top) / 2 ** 25 || 1;
  const keyAt = ([x, y]: Point) => Math.round((x - left) / step) * 2 ** 26 + Math.round((y - top) / step);
  const first = new Map<number, number>();
  /** The next line end on the same place; ends are numbered 2i and 2i + 1. */
  const next = new Int32Array(count * 2).fill(-1);
  /** How many line ends lie there, counted at the first one of the list. */
  const crowd = new Uint32Array(count * 2);
  const keys = new Float64Array(count * 2);
  lines.forEach(({ a, b }, i) => {
    for (const [end, p] of [[2 * i, a], [2 * i + 1, b]] as Array<[number, Point]>) {
      const key = keyAt(p);
      keys[end] = key;
      const before = first.get(key) ?? -1;
      next[end] = before;
      crowd[end] = before < 0 ? 1 : crowd[before] + 1;
      first.set(key, end);
    }
  });
  const pointAt = (end: number) => (end % 2 === 0 ? lines[end >> 1].a : lines[end >> 1].b);
  const lengthOf = (i: number) => Math.hypot(lines[i].b[0] - lines[i].a[0], lines[i].b[1] - lines[i].a[1]);
  const used = new Uint8Array(count);
  const arcs: SheetArc[] = [];
  const noiseAt = (length: number) => Math.min(MOST_NOISE, ((3 * near) / length) * (180 / Math.PI));

  /** Goes on from the end of a line along lines that turn a little to the same side. Gives the ends they are entered by. */
  const follow = (start: number, sense: number, seen: Set<number>): { ends: number[]; sense: number } => {
    const ends: number[] = [];
    let end = start;
    while (ends.length < LONGEST_CHAIN) {
      const line = lines[end >> 1];
      const [from, to] = [pointAt(end ^ 1), pointAt(end)];
      const heading = angleOf([to[0] - from[0], to[1] - from[1]]);
      const length = lengthOf(end >> 1);
      let best = -1;
      let least = Infinity;
      let side = 0;
      const list = first.get(keys[end]) ?? -1;
      // Many lines that meet in one point are a star or a plant.
      for (let other = list >= 0 && crowd[list] <= CROWD ? list : -1; other >= 0; other = next[other]) {
        const i = other >> 1;
        const size = lengthOf(i);
        if (used[i] || seen.has(i) || lines[i].layer !== line.layer || lines[i].pen !== line.pen || lines[i].dashed || size > length * 2.5 + near * 4) continue;
        const [p, q] = [pointAt(other), pointAt(other ^ 1)];
        const turn = between(heading, angleOf([q[0] - p[0], q[1] - p[1]]));
        const noise = noiseAt(Math.min(size, length));
        if (Math.abs(turn) > MOST_TURN + noise || Math.abs(turn) < 0.05 - noise || turn * sense < -noise) continue;
        if (Math.abs(turn) < least) [best, least, side] = [other, Math.abs(turn), Math.abs(turn) > noise ? Math.sign(turn) : sense];
      }
      if (best < 0) break;
      sense = side;
      ends.push(best);
      seen.add(best >> 1);
      end = best ^ 1;
      // Much shorter than the one before: the last piece of an arc.
      if (lengthOf(best >> 1) < length * 0.4 - near) break;
    }
    return { ends, sense };
  };

  const fits = (points: Point[], noise = near * 1.5): Circle | null => {
    const circle = circleAround(points);
    return circle && points.every((p) => off(circle, p) <= Math.max(noise, circle.radius * 0.0008)) ? circle : null;
  };
  /** Pieces of other curves are only nearly round. */
  const fitsWell = (points: Point[]) => fits(points, near * 0.6);

  for (let i = 0; i < count; i += 1) {
    if (used[i] || lines[i].dashed) continue;
    // Most lines end here: nothing goes on softly from them.
    const seen = new Set([i]);
    const ahead = follow(2 * i + 1, 0, seen);
    const back = follow(2 * i, -ahead.sense, seen);
    if (ahead.ends.length + back.ends.length + 1 < PIECES) continue;
    if (ahead.sense !== 0 && back.sense === ahead.sense) continue;
    const chain = [...back.ends.map((end) => end >> 1).reverse(), i, ...ahead.ends.map((end) => end >> 1)];
    const points = [...back.ends.map((end) => pointAt(end ^ 1)).reverse(), lines[i].a, lines[i].b, ...ahead.ends.map((end) => pointAt(end ^ 1))];
    // The longest part from here that runs along one circle.
    let [from, to] = [0, chain.length];
    let circle = fits(points);
    if (!circle) {
      const here = back.ends.length;
      [from, to] = [here, here + 1];
      let size = PIECES;
      while (size > 0) {
        const wider: [number, number] | null = to + size <= chain.length ? [from, to + size] : from - size >= 0 ? [from - size, to] : null;
        const fitting = wider && fitsWell(points.slice(wider[0], wider[1] + 1));
        if (wider && fitting) {
          [from, to] = wider;
          circle = fitting;
        } else {
          const other: [number, number] | null = from - size >= 0 ? [from - size, to] : null;
          const second = other && fitsWell(points.slice(other[0], other[1] + 1));
          if (other && second) {
            [from, to] = other;
            circle = second;
          } else size = circle ? size >> 1 : 0;
        }
      }
    }
    if (!circle || to - from < PIECES) continue;
    const angles = points.slice(from, to + 1).map(([x, y]) => angleOf([x - circle.center[0], y - circle.center[1]]));
    const sweep = angles.slice(1).reduce((sum, angle, k) => sum + between(angles[k], angle), 0);
    if (Math.abs(sweep) < (to - from < chain.length ? LEAST_PART : LEAST_TURN) || Math.abs(sweep) > 361) continue;
    for (const k of chain.slice(from, to)) used[k] = 1;
    const { pen, layer } = lines[i];
    // Corners of a chain lie on the circle it stands for, as that is how programs make them.
    arcs.push(arcOf({ ...circle, start: angles[0], sweep }, pen, layer));
  }
  return arcs.length > 0 ? { lines: lines.filter((_, i) => !used[i]), arcs } : { lines, arcs };
}

const AROUND = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => [i, j]));

/** Whether lengths repeat in ones, twos or threes, as the dashes and dots of a line do. */
function repeats(lengths: number[], near: number) {
  return [1, 2, 3].some((period) => lengths.length >= period * 2 + 1 && lengths.every((length, i) => i < period || Math.abs(length - lengths[i - period]) <= Math.max(near * 3, length * 0.15)));
}

/**
 * Joins dashes that are drawn one by one into whole dashed lines. `longest` is
 * how long a dash can be: what is longer is a wall between two openings.
 */
export function joinDashes(lines: SheetLine[], longest: number, near: number): SheetLine[] {
  const pointAt = (end: number) => (end % 2 === 0 ? lines[end >> 1].a : lines[end >> 1].b);
  // Ends of all lines by their place, to leave out lines that touch others at both ends: those are parts of shapes and curves.
  const touch = near * 2;
  const spotAt = (x: number, y: number) => Math.round(x / touch) * 2 ** 26 + Math.round(y / touch);
  const spots = new Map<number, number>();
  for (const { a, b } of lines) for (const [x, y] of [a, b]) spots.set(spotAt(x, y), (spots.get(spotAt(x, y)) ?? 0) + 1);
  const isFree = ([x, y]: Point) => {
    let ends = 0;
    for (const [i, j] of AROUND) ends += spots.get(spotAt(x + i * touch, y + j * touch)) ?? 0;
    return ends === 1;
  };
  const short: number[] = [];
  lines.forEach(({ a, b, dashed }, i) => {
    if (!dashed && Math.hypot(b[0] - a[0], b[1] - a[1]) <= longest && (isFree(a) || isFree(b))) short.push(i);
  });
  if (short.length < 5) return lines;
  const cell = longest / 4;
  const keyAt = (x: number, y: number) => Math.floor(x / cell) * 2 ** 26 + Math.floor(y / cell);
  const grid = new Map<number, number[]>();
  for (const i of short) {
    for (const [end, p] of [[2 * i, lines[i].a], [2 * i + 1, lines[i].b]] as Array<[number, Point]>) {
      const key = keyAt(...p);
      const list = grid.get(key);
      // So many ends in one place are a hatch or a letter, and no dashed line.
      if (!list) grid.set(key, [end]);
      else if (list.length < 120) list.push(end);
    }
  }
  const used = new Uint8Array(lines.length);
  const made: SheetLine[] = [];

  /** The next dash straight ahead of an end: the end where it starts, and the gap to it. */
  const ahead = (end: number, d: Point): { end: number; gap: number } | null => {
    const line = lines[end >> 1];
    const [x, y] = pointAt(end);
    const aside = (qx: number, qy: number) => Math.abs((qx - x) * d[1] - (qy - y) * d[0]);
    const width = near * 2 + longest * 0.02;
    const visited: number[] = [];
    let best: { end: number; gap: number } | null = null;
    // Along the line and a little to both sides of it.
    for (let far = 0; far <= longest * 0.8 + cell && !(best && best.gap < far - cell); far += cell * 0.5) {
      for (const side of [-width, width]) {
        const key = keyAt(x + d[0] * far - d[1] * side, y + d[1] * far + d[0] * side);
        if (visited.includes(key)) continue;
        visited.push(key);
        for (const other of grid.get(key) ?? []) {
          const dash = lines[other >> 1];
          if (other >> 1 === end >> 1 || used[other >> 1] || dash.layer !== line.layer || dash.pen !== line.pen) continue;
          const [px, py] = pointAt(other);
          const gap = (px - x) * d[0] + (py - y) * d[1];
          if (gap < near * 2 || gap > longest * 0.8 || (best && gap >= best.gap)) continue;
          const [qx, qy] = pointAt(other ^ 1);
          if (aside(px, py) > near * 2 + gap * 0.02 || aside(qx, qy) > near * 3 + (gap + longest) * 0.03 || (qx - px) * d[0] + (qy - py) * d[1] < 0) continue;
          best = { end: other, gap };
        }
      }
    }
    return best;
  };

  for (const i of short) {
    if (used[i]) continue;
    const { a, b } = lines[i];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Dots have no direction of their own.
    if (length < near * 4) continue;
    const walk = (end: number, d: Point) => {
      const run: Array<{ end: number; gap: number }> = [];
      for (let at = end; run.length < 4000; ) {
        const found = ahead(at, d);
        if (!found || run.some(({ end: other }) => other >> 1 === found.end >> 1)) break;
        run.push(found);
        at = found.end ^ 1;
        // Long lines correct the direction.
        const [p, q] = [pointAt(end ^ 1), pointAt(at)];
        const far = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (far > length * 2) d = [(q[0] - p[0]) / far, (q[1] - p[1]) / far];
        if (run.length > 64 && run.length % 64 === 0 && !repeats(run.slice(-32).map(({ gap }) => gap), near)) break;
      }
      return run;
    };
    const d: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const [onward, back] = [walk(2 * i + 1, d), walk(2 * i, [-d[0], -d[1]])];
    const count = onward.length + back.length + 1;
    if (count < 5) continue;
    const pieces = [...back.map(({ end }) => end >> 1).reverse(), i, ...onward.map(({ end }) => end >> 1)];
    const lengths = pieces.map((k) => Math.hypot(lines[k].b[0] - lines[k].a[0], lines[k].b[1] - lines[k].a[1]));
    const gaps = [...back.map(({ gap }) => gap).reverse(), ...onward.map(({ gap }) => gap)];
    // The first and the last dash are cut to fit.
    if (!repeats(lengths.slice(1, -1), near) || !repeats(gaps.slice(0, -1), near) || Math.max(...gaps) > Math.max(...lengths) * 1.6) continue;
    for (const k of pieces) used[k] = 1;
    const start = back.length > 0 ? pointAt(back[back.length - 1].end ^ 1) : a;
    const stop = onward.length > 0 ? pointAt(onward[onward.length - 1].end ^ 1) : b;
    made.push({ a: start, b: stop, pen: lines[i].pen, layer: lines[i].layer, dashed: true });
  }
  return made.length > 0 ? [...lines.filter((_, i) => !used[i]), ...made] : lines;
}
