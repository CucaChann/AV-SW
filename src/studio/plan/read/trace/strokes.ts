/** Finds straight lines and parts of circles in thin strokes. */
import { cross2, distance, dot2, minus, toward } from "../../geometry";
import type { Point } from "../../types";
import { adjusted, circleThrough, steadyFit, straightThrough, type Circle, type Straight } from "./fit";
import { inkAt, type InkMap } from "./ink";
import type { Trail } from "./thin";

/** `first` is one of its pixels, to tell which piece of the picture it belongs to. */
export type Line = Straight & { a: Point; b: Point; pen: number; first: number; /** Gaps as in a dashed line. */ dashed: boolean };
/** Degrees clockwise from the right, `from` below `to`. */
export type Arc = Circle & { from: number; to: number; pen: number; first: number };

/** How far a track may be off its line or circle: usually, and at most. */
const NEAR = { mean: 0.5, most: 1.05, worst: 1.7 };
/** A line with a step in it: how long at least, and how far aside, pixels. */
const STEP = { long: 50, least: 1.3 };
/** A track turns a corner when its direction changes by more than this within a few pixels. */
const CORNER = (38 * Math.PI) / 180;
const CORNER_REACH = 5;
/** Smallest circles, pixels. */
const SMALLEST = 3.5;
/** Shortest arcs, degrees. */
const LEAST_SWEEP = 18;
const DEGREES = 180 / Math.PI;

type Part = { from: number; to: number; circle: Circle | null; line: Straight };
/** A line as its track gives it. */
export type Rough = { a: Point; b: Point; weight: number; first: number };

/** Places where a track turns a corner. */
function turns({ x, y }: Trail): number[] {
  const count = x.length;
  const turn = new Float32Array(count);
  for (let i = CORNER_REACH; i < count - CORNER_REACH; i += 1) {
    const [ux, uy] = [x[i] - x[i - CORNER_REACH], y[i] - y[i - CORNER_REACH]];
    const [vx, vy] = [x[i + CORNER_REACH] - x[i], y[i + CORNER_REACH] - y[i]];
    turn[i] = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
  }
  const found: number[] = [];
  for (let i = CORNER_REACH; i < count - CORNER_REACH; i += 1) {
    if (turn[i] < CORNER) continue;
    let top = true;
    for (let j = i - CORNER_REACH; j <= i + CORNER_REACH && top; j += 1) top = turn[j] < turn[i] || (turn[j] === turn[i] && j >= i);
    if (top) found.push(i);
  }
  return found;
}

const close = ({ mean, most }: { mean: number; most: number }) => most <= NEAR.most || (mean <= NEAR.mean && most <= NEAR.worst);

/**
 * Where a track that is almost a line steps aside: two panels of a sliding door
 * are only a pixel or two apart. Both sides have to be long, and parallel.
 */
function stepIn(trail: Trail, from: number, to: number): number | null {
  if (to - from < STEP.long) return null;
  let best = { at: 0, off: STEP.least };
  for (let share = 0.35; share < 0.66; share += 0.05) {
    const at = Math.round(from + (to - from) * share);
    const [one, two] = [straightThrough(trail, from, at - 4), straightThrough(trail, at + 4, to)];
    const turned = Math.abs(cross2([one.dx, one.dy], [two.dx, two.dy]));
    const off = Math.abs(cross2([one.dx, one.dy], [two.x - one.x, two.y - one.y]));
    if (Math.max(one.mean, two.mean) < 0.3 && turned * (to - from) < 1 && off > best.off) best = { at, off };
  }
  return best.at > 0 ? best.at : null;
}

/** A line or an arc through a stretch of a track; null when it is neither. */
function partOf(trail: Trail, from: number, to: number): Part | null {
  const line = straightThrough(trail, from, to);
  if (close(line) && (line.most < 0.6 || stepIn(trail, from, to) === null)) return { from, to, circle: null, line };
  if (to - from < 9) return null;
  const circle = circleThrough(trail, from, to);
  if (!circle || circle.radius < SMALLEST || !close(circle)) return null;
  return ((to - from) / circle.radius) * DEGREES >= LEAST_SWEEP ? { from, to, circle, line } : null;
}

/** Cuts a stretch of a track where it is farthest from a straight line, until every piece is a line or an arc. */
function partsOf(trail: Trail, from: number, to: number): Part[] {
  const open: Array<[number, number]> = [[from, to]];
  const parts: Part[] = [];
  while (open.length > 0) {
    const [start, end] = open.pop()!;
    if (end - start < 3) continue;
    const part = partOf(trail, start, end);
    if (part) {
      parts.push(part);
      continue;
    }
    const a: Point = [trail.x[start], trail.y[start]];
    const b: Point = [trail.x[end - 1], trail.y[end - 1]];
    const d = distance(a, b) < 3 ? null : toward(a, b);
    const step = stepIn(trail, start, end);
    let [cut, off] = [step ?? (start + end) >> 1, 0];
    for (let i = start + 2; i < end - 2 && step === null; i += 1) {
      const p: Point = [trail.x[i], trail.y[i]];
      const gap = d ? Math.abs(cross2(d, minus(p, a))) : distance(p, a);
      if (gap > off) [cut, off] = [i, gap];
    }
    open.push([cut, end], [start, cut]);
  }
  parts.sort((one, two) => one.from - two.from);
  // Halves of one arc find each other again.
  for (let i = 0; i + 1 < parts.length; ) {
    const both = partOf(trail, parts[i].from, parts[i + 1].to);
    if (both) {
      parts.splice(i, 2, both);
      i = Math.max(0, i - 1);
    } else i += 1;
  }
  return parts;
}

/** Lines and arcs in the tracks of all strokes. */
export function partsIn(trails: Trail[]): { lines: Rough[]; arcs: Array<{ circle: Circle; x: number[]; y: number[]; first: number }> } {
  const lines: Rough[] = [];
  const arcs: Array<{ circle: Circle; x: number[]; y: number[]; first: number }> = [];
  for (const trail of trails) {
    const cuts = [0, ...turns(trail), trail.x.length];
    for (let k = 1; k < cuts.length; k += 1) {
      // Corners are a little round in a track; the pixels right there would only pull a line off.
      const from = cuts[k - 1] + (k > 1 && cuts[k] - cuts[k - 1] > 6 ? 1 : 0);
      for (const part of partsOf(trail, from, cuts[k])) {
        const { line, circle } = part;
        if (circle) {
          arcs.push({ circle, x: trail.x.slice(part.from, part.to), y: trail.y.slice(part.from, part.to), first: trail.first });
          continue;
        }
        const end = (i: number): Point => {
          const t = (trail.x[i] - line.x) * line.dx + (trail.y[i] - line.y) * line.dy;
          return [line.x + line.dx * t, line.y + line.dy * t];
        };
        lines.push({ a: end(part.from), b: end(part.to - 1), weight: part.to - part.from, first: trail.first });
      }
    }
  }
  return { lines, arcs };
}

/** Joins lines that go on in each other after a gap. */
export function joinedLines(lines: Rough[], gap: number): Rough[] {
  const cell = 32;
  const key = (x: number, y: number) => Math.floor(y / cell) * 65536 + Math.floor(x / cell);
  const cells = new Map<number, number[]>();
  const all = [...lines].sort((one, two) => distance(two.a, two.b) - distance(one.a, one.b));
  all.forEach(({ a, b }, i) => {
    for (const k of new Set([key(...a), key(...b)])) {
      const list = cells.get(k);
      if (list) list.push(i);
      else cells.set(k, [i]);
    }
  });
  const taken = new Uint8Array(all.length);
  const out: Rough[] = [];
  all.forEach((seed, index) => {
    if (taken[index]) return;
    taken[index] = 1;
    let line = seed;
    for (const way of [1, -1]) {
      for (;;) {
        const end = way > 0 ? line.b : line.a;
        const start = way > 0 ? line.a : line.b;
        const d = toward(start, end);
        let best: { i: number; far: Point; at: number } | null = null;
        for (const [u, v] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          for (const i of cells.get(key(end[0] + u * (gap + 2), end[1] + v * (gap + 2))) ?? []) {
            if (taken[i]) continue;
            const other = all[i];
            const turned = dot2(minus(other.b, other.a), d) < 0;
            const [near, far] = turned ? [other.b, other.a] : [other.a, other.b];
            const at = dot2(minus(near, end), d);
            if (at < -3 || at > gap || (best && at >= best.at)) continue;
            const ahead = dot2(minus(far, end), d);
            if (ahead < 1 || Math.abs(cross2(d, minus(near, end))) > 1.3) continue;
            // Short pieces know their direction only roughly.
            if (Math.abs(cross2(d, minus(far, end))) > 1.3 + ahead * Math.min(0.12, 1.2 / distance(start, end))) continue;
            best = { i, far, at };
          }
        }
        if (!best) break;
        taken[best.i] = 1;
        // The longer one keeps the direction; the new end counts as much as it is long.
        const other = all[best.i];
        const [w, v] = [line.weight, other.weight];
        const length = distance(start, best.far);
        const d2 = toward(start, best.far);
        const off = cross2(d2, minus(end, start));
        const share = (w * v) / ((w + v) * (w + v));
        const shift: Point = [-d2[1] * off * share * 2, d2[0] * off * share * 2];
        const moved = (p: Point): Point => [p[0] + shift[0], p[1] + shift[1]];
        const [from, to] = [moved(start), moved([start[0] + d2[0] * length, start[1] + d2[1] * length])];
        line = { a: way > 0 ? from : to, b: way > 0 ? to : from, weight: w + v, first: line.first };
      }
    }
    out.push(line);
  });
  return out;
}

/** What is across a stroke at one place: its middle, how much ink there is, and how dark it gets. Null where something else touches it. */
export function across(map: InkMap, x: number, y: number, nx: number, ny: number, reach: number): { off: number; amount: number; peak: number } | null {
  let [peak, top] = [0, 0];
  const steps = Math.round(reach * 2);
  const at = (j: number) => inkAt(map, x + (nx * j) / 2, y + (ny * j) / 2);
  for (let j = -3; j <= 3; j += 1) {
    const value = at(j);
    if (value > peak) [peak, top] = [value, j];
  }
  if (peak < map.full * 0.15) return null;
  const least = Math.max(peak * 0.25, map.noise * 3);
  let [sum, weighted] = [peak, peak * top];
  for (const way of [-1, 1]) {
    for (let j = top + way; ; j += way) {
      if (Math.abs(j) > steps) return null;
      const value = at(j);
      if (value < least) break;
      // Another stroke begins where the ink gets darker again.
      if (value > at(j - way) + peak * 0.12 && at(j - way) < peak * 0.6) break;
      sum += value;
      weighted += value * j;
    }
  }
  return { off: weighted / sum / 2, amount: sum / 2 / map.full, peak };
}

const middleOf = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Lays a line exactly on its stroke, measures the pen, and lets it end where the ink does. */
export function settledLine(map: InkMap, solid: Uint8Array, rough: Rough, reach: number): Line | null {
  const { a, b, first } = rough;
  const length = distance(a, b);
  const [dx, dy] = toward(a, b);
  const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const count = Math.max(3, Math.min(300, Math.round(length)));
  const places: number[] = [];
  const offsets: number[] = [];
  const amounts: number[] = [];
  const peaks: number[] = [];
  let [inked, gaps, gap] = [0, 0, false];
  for (let k = 0; k < count; k += 1) {
    const s = ((k + 0.5) / count - 0.5) * length;
    const [x, y] = [mx + dx * s, my + dy * s];
    const seen = Math.max(inkAt(map, x, y), inkAt(map, x - dy, y + dx), inkAt(map, x + dy, y - dx)) > map.full * 0.15;
    if (seen) inked += 1;
    if (!seen && !gap) gaps += 1;
    gap = !seen;
    const profile = across(map, x, y, -dy, dx, reach);
    if (!profile) continue;
    places.push(s);
    offsets.push(profile.off);
    amounts.push(profile.amount);
    peaks.push(profile.peak);
  }
  if (inked < count * 0.35) return null;
  const fit = steadyFit(places, offsets);
  const [offset, slope] = fit && Math.abs(fit.slope) * length < 5 && Math.abs(fit.offset) < 2 ? [fit.offset, fit.slope] : [0, 0];
  const pen = amounts.length > 0 ? middleOf(amounts) : 1;
  const scale = Math.hypot(1, slope);
  const line = { x: mx - dy * offset, y: my + dx * offset, dx: (dx - dy * slope) / scale, dy: (dy + dx * slope) / scale };
  const { width } = map;
  const least = Math.max(map.full * 0.1, map.noise * 3, (peaks.length > 0 ? middleOf(peaks) : map.full) * 0.45);
  /** Goes on from an end for as long as there is ink, or back to where it begins. */
  const end = (s: number, way: number) => {
    const at = (t: number) => {
      const [x, y] = [line.x + line.dx * t, line.y + line.dy * t];
      return Math.max(inkAt(map, x, y), inkAt(map, x - line.dy * 0.6, y + line.dx * 0.6), inkAt(map, x + line.dy * 0.6, y - line.dx * 0.6));
    };
    let t = s;
    for (let k = 0; k < 12 && at(t) < least; k += 1) t -= way * 0.5;
    for (let k = 0; k < 16; k += 1) {
      const next = t + way * 0.5;
      if (at(next) < least) break;
      t = next;
      // It ends at a wall, also when it runs along its face.
      const [x, y] = [line.x + line.dx * t, line.y + line.dy * t];
      if ([-1, 0, 1].some((side) => solid[Math.floor(y + side * line.dx) * width + Math.floor(x - side * line.dy)])) break;
    }
    return t;
  };
  const [from, to] = [end(-length / 2, -1), end(length / 2, 1)];
  if (to - from < 2) return null;
  const point = (t: number): Point => [line.x + line.dx * t, line.y + line.dy * t];
  return { ...line, a: point(from), b: point(to), pen, first, dashed: gaps >= 3 && inked < count * 0.85 };
}

const angleOf = (x: number, y: number) => (Math.atan2(y, x) * DEGREES + 360) % 360;

/** The part of the circle that points cover: from, and how far around. */
function coverage(circle: Circle, x: ArrayLike<number>, y: ArrayLike<number>): { from: number; sweep: number } {
  const angles = Array.from(x, (value, i) => angleOf(value - circle.x, y[i] - circle.y)).sort((a, b) => a - b);
  let [widest, after] = [-1, 0];
  for (let i = 0; i < angles.length; i += 1) {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 360;
    if (next - angles[i] > widest) [widest, after] = [next - angles[i], next % 360];
  }
  return { from: after, sweep: 360 - widest };
}

/** Whether a short line is only a piece of an arc. */
export function onArc({ a, b }: { a: Point; b: Point }, arcs: readonly Arc[]) {
  const middle = (a[0] + b[0]) / 2;
  return arcs.some(({ x, y, radius, from, to }) => {
    if (Math.abs(middle - x) > radius + 2 || distance(a, b) > radius * 0.7) return false;
    return [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point, b].every((p) => {
      const angle = angleOf(p[0] - x, p[1] - y);
      const slack = (3 / radius) * DEGREES;
      const inside = [angle - 360, angle, angle + 360].some((turn) => turn > from - slack && turn < to + slack);
      return inside && Math.abs(Math.hypot(p[0] - x, p[1] - y) - radius) < 1.5;
    });
  });
}

/** Follows an arc along its circle for as long as there is ink, fitting it again on the way: other lines may cross it. */
function followed(map: InkMap, solid: Uint8Array, start: Circle, begin: number, sweep: number, reach: number, first: number): Arc | null {
  let circle = start;
  let [from, to] = [begin, begin + sweep];
  let [pen, peak] = [1, map.full];
  const place = (degrees: number, off = 0): Point => [circle.x + Math.cos(degrees / DEGREES) * (circle.radius + off), circle.y + Math.sin(degrees / DEGREES) * (circle.radius + off)];
  const profileAt = (degrees: number) => across(map, ...place(degrees), Math.cos(degrees / DEGREES), Math.sin(degrees / DEGREES), reach);
  const fit = () => {
    const amounts: number[] = [];
    const peaks: number[] = [];
    const count = Math.max(8, Math.min(240, Math.round(((to - from) / DEGREES) * circle.radius)));
    const found = adjusted(0, count, (i) => {
      const angle = from + ((to - from) * (i + 0.5)) / count;
      const profile = profileAt(angle);
      if (!profile || Math.abs(profile.off) > 1.6) return null;
      amounts.push(profile.amount);
      peaks.push(profile.peak);
      return [Math.cos(angle / DEGREES), Math.sin(angle / DEGREES), profile.off];
    });
    if (amounts.length > 0) [pen, peak] = [middleOf(amounts), middleOf(peaks)];
    if (!found || Math.hypot(found[0], found[1]) > 3 || Math.abs(found[2]) > 3) return false;
    circle = { x: circle.x + found[0], y: circle.y + found[1], radius: circle.radius + found[2] };
    return true;
  };
  for (let round = 0; round < 12 && to - from < 345; round += 1) {
    if (!fit()) break;
    const least = Math.max(map.full * 0.1, map.noise * 3, peak * 0.4);
    const step = (0.5 / circle.radius) * DEGREES;
    const inked = (angle: number) => {
      const [x, y] = place(angle);
      return !solid[Math.floor(y) * map.width + Math.floor(x)] && Math.max(...[-0.7, 0, 0.7].map((off) => inkAt(map, ...place(angle, off)))) >= least;
    };
    /** A gap of two pixels may be a flaw, a longer one is the end. Beside the circle is where a line crosses it, or a line that leaves it: only what comes back counts. */
    const end = (angle: number, way: number, most: number) => {
      let t = angle;
      for (let k = 0; k < 12 && !inked(t); k += 1) t -= way * step;
      let last = t;
      for (let k = 0, gap = 0, beside = 0; k < most && gap < 5 && beside < 24; k += 1) {
        t += way * step;
        if (!inked(t)) {
          gap += 1;
          continue;
        }
        gap = 0;
        const profile = profileAt(t);
        if (profile && Math.abs(profile.off) > 0.75) beside += 1;
        else if (profile) [last, beside] = [t, 0];
        else if (beside === 0) last = t;
      }
      return last;
    };
    // Not farther than the circle is known.
    const ahead = Math.max(32, ((to - from) / step) * 0.35);
    const [low, high] = [end(from, -1, ahead), end(to, 1, ahead)];
    const grew = low < from - step * 2 || high > to + step * 2;
    [from, to] = [low, Math.min(high, low + 360)];
    if (!grew) break;
  }
  if (to - from >= 345) return { ...circle, from: 0, to: 360, pen, first };
  return to - from >= LEAST_SWEEP ? { ...circle, from, to, pen, first } : null;
}

/** Joins arcs of the same circle, lays them exactly on their strokes, and lets them end where the ink does. The longest come first. */
export function settledArcs(map: InkMap, solid: Uint8Array, rough: ReturnType<typeof partsIn>["arcs"], reach: number): Arc[] {
  const groups: typeof rough = [];
  for (const arc of rough) {
    const same = groups.find(({ circle }) => Math.abs(circle.radius - arc.circle.radius) < Math.max(1.5, circle.radius * 0.05) && Math.hypot(circle.x - arc.circle.x, circle.y - arc.circle.y) < Math.max(2, circle.radius * 0.05));
    const [x, y] = same ? [[...same.x, ...arc.x], [...same.y, ...arc.y]] : [arc.x, arc.y];
    const circle = same && circleThrough({ x, y }, 0, x.length);
    if (same && circle && circle.most < 2.2 && circle.mean < 0.8) Object.assign(same, { circle, x, y });
    else groups.push({ ...arc });
  }
  const arcs: Arc[] = [];
  for (const { circle, x, y, first } of groups) {
    // Followed from its longest stretch, a piece further on may be covered already.
    const { from, sweep } = coverage(circle, x, y);
    if (arcs.some((arc) => covers(arc, x, y))) continue;
    const arc = followed(map, solid, circle, from, sweep, reach, first);
    if (arc) arcs.push(arc);
  }
  return arcs;
}

/** Whether two arcs are the same swing, or one is a piece of the other. */
export function overlaps(one: Arc, two: Arc) {
  const slack = Math.max(2.5, one.radius * 0.05);
  if (Math.hypot(one.x - two.x, one.y - two.y) > slack * 1.5 || Math.abs(one.radius - two.radius) > slack) return false;
  const shared = Math.max(...[-360, 0, 360].map((turn) => Math.min(one.to, two.to + turn) - Math.max(one.from, two.from + turn)));
  return shared > Math.min(one.to - one.from, two.to - two.from) * 0.5;
}

/** Whether an arc lies on another one for the most part, also when its own circle was found badly. */
export function liesOn(arc: Arc, other: Arc) {
  const places = Array.from({ length: 13 }, (_, i) => ((arc.from + ((arc.to - arc.from) * i) / 12) / DEGREES));
  return covers(other, places.map((t) => arc.x + Math.cos(t) * arc.radius), places.map((t) => arc.y + Math.sin(t) * arc.radius));
}

/** Whether most of the points lie on an arc. */
function covers({ x: cx, y: cy, radius, from, to }: Arc, x: readonly number[], y: readonly number[]) {
  let hits = 0;
  for (let i = 0; i < x.length; i += 1) {
    const angle = angleOf(x[i] - cx, y[i] - cy);
    if (Math.abs(Math.hypot(x[i] - cx, y[i] - cy) - radius) < 1.6 && [angle - 360, angle, angle + 360].some((turn) => turn >= from && turn <= to)) hits += 1;
  }
  return hits > x.length * 0.7;
}
