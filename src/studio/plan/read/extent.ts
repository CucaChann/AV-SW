/**
 * How far a drawing reaches. CAD files often hold a few lost lines far away from
 * the plan, or one that runs for miles; the plan would be a dot in between. What
 * is left out:
 * - things farther from the rest than the rest is wide, when they are less than
 *   a fiftieth of all lines and of their length;
 * - single long lines without which the drawing is less than an eighth as large;
 * - any number of things a thousand times as large as the smaller half of them together.
 */
import type { Bounds } from "../geometry";
import type { Point } from "../types";
import type { Ink } from "./ink";

const FEW = 0.02;
const LONGER = 8;
const ABSURD = 1000;
const BINS = 512;

type Boxes = {
  /** Left, top, right and bottom of each thing. */
  box: Float64Array;
  /** How much line it is. */
  ink: Float64Array;
  kept: Uint8Array;
};

function boxesOf({ lines, arcs, fills, texts }: Ink): Boxes {
  const count = lines.length + arcs.length + fills.length + texts.length;
  const box = new Float64Array(count * 4);
  const ink = new Float64Array(count);
  let i = 0;
  const add = (left: number, top: number, right: number, bottom: number, length: number) => {
    box.set([left, top, right, bottom], i * 4);
    ink[i] = length;
    i += 1;
  };
  for (const { a, b } of lines) add(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.hypot(a[0] - b[0], a[1] - b[1]));
  for (const arc of arcs) {
    const points = arcEnds(arc);
    add(...around(points), (arc.radius * (arc.to - arc.from) * Math.PI) / 180);
  }
  for (const { outline } of fills) {
    const [left, top, right, bottom] = around(outline);
    add(left, top, right, bottom, 2 * (right - left + bottom - top));
  }
  for (const { at, width, height, turn } of texts) {
    const upright = Math.abs(Math.sin((turn * Math.PI) / 180));
    const [x, y] = [width + (height - width) * upright, height + (width - height) * upright];
    add(at[0] - x / 2, at[1] - y / 2, at[0] + x / 2, at[1] + y / 2, 0);
  }
  return { box, ink, kept: new Uint8Array(count).fill(1) };
}

/** The ends of an arc and the places where it reaches farthest to each side. */
export function arcEnds({ center, radius, from, to }: { center: Point; radius: number; from: number; to: number }): Point[] {
  const spot = (degrees: number): Point => [center[0] + Math.cos((degrees * Math.PI) / 180) * radius, center[1] + Math.sin((degrees * Math.PI) / 180) * radius];
  const points = [spot(from), spot(to)];
  for (let quarter = Math.ceil(from / 90) * 90; quarter < to; quarter += 90) points.push(spot(quarter));
  return points;
}

function around(points: Point[]): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return [left, top, right, bottom];
}

function extentOf({ box, kept }: Boxes, but?: Set<number>): Bounds {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let i = 0; i < kept.length; i += 1) {
    if (!kept[i] || but?.has(i)) continue;
    bounds.left = Math.min(bounds.left, box[i * 4]);
    bounds.top = Math.min(bounds.top, box[i * 4 + 1]);
    bounds.right = Math.max(bounds.right, box[i * 4 + 2]);
    bounds.bottom = Math.max(bounds.bottom, box[i * 4 + 3]);
  }
  return bounds;
}

const sizeOf = ({ left, top, right, bottom }: Bounds) => Math.max(right - left, bottom - top);

/** Drops what lies beyond a wide empty strip along one axis; true when something was dropped. */
function dropFar(boxes: Boxes, axis: 0 | 1, few: { count: number; ink: number }): boolean {
  const { box, ink, kept } = boxes;
  const extent = extentOf(boxes);
  const [low, high] = axis === 0 ? [extent.left, extent.right] : [extent.top, extent.bottom];
  if (!(high > low)) return false;
  const width = (high - low) / BINS;
  const binOf = (value: number) => Math.min(BINS - 1, Math.floor((value - low) / width));
  const covered = new Int32Array(BINS + 1);
  const counts = new Float64Array(BINS);
  const inks = new Float64Array(BINS);
  for (let i = 0; i < kept.length; i += 1) {
    if (!kept[i]) continue;
    const [first, last] = [binOf(box[i * 4 + axis]), binOf(box[i * 4 + 2 + axis])];
    covered[first] += 1;
    covered[last + 1] -= 1;
    counts[first] += 1;
    inks[first] += ink[i];
  }
  // The widest empty strip.
  let [strip, end, run, open] = [0, 0, 0, 0];
  for (let i = 0; i < BINS; i += 1) {
    open += covered[i];
    run = open === 0 ? run + 1 : 0;
    if (run > strip) [strip, end] = [run, i];
  }
  if (strip === 0) return false;
  const sum = (list: Float64Array, from: number, to: number) => list.subarray(from, to).reduce((all, value) => all + value, 0);
  const [before, after] = [{ from: 0, to: end - strip + 1 }, { from: end + 1, to: BINS }].map(({ from, to }) => ({ from, to, count: sum(counts, from, to), ink: sum(inks, from, to) }));
  const [less, more] = before.ink < after.ink ? [before, after] : [after, before];
  if (strip < more.to - more.from || less.count > few.count || less.ink > few.ink) return false;
  for (let i = 0; i < kept.length; i += 1) {
    const bin = kept[i] ? binOf(box[i * 4 + axis]) : -1;
    if (bin >= less.from && bin < less.to) kept[i] = 0;
  }
  return true;
}

/** Drops the longest things when everything else is far smaller. */
function dropLong(boxes: Boxes, few: number): boolean {
  const { box, kept } = boxes;
  const sizes: Array<[size: number, index: number]> = [];
  for (let i = 0; i < kept.length; i += 1) {
    if (!kept[i]) continue;
    const size = Math.max(box[i * 4 + 2] - box[i * 4], box[i * 4 + 3] - box[i * 4 + 1]);
    if (sizes.length === few && size <= sizes[few - 1][0]) continue;
    const at = sizes.findIndex(([other]) => other < size);
    sizes.splice(at < 0 ? sizes.length : at, 0, [size, i]);
    if (sizes.length > few) sizes.pop();
  }
  const rest = sizeOf(extentOf(boxes, new Set(sizes.map(([, i]) => i))));
  if (!(rest > 0) || sizeOf(extentOf(boxes)) < rest * LONGER) return false;
  const long = sizes.filter(([size]) => size > (rest * LONGER) / 2);
  for (const [, i] of long) kept[i] = 0;
  return long.length > 0;
}

/** Drops what can't belong to the rest at all: broken files hold lines that end nowhere by the dozen. */
function dropAbsurd(boxes: Boxes) {
  const { box, kept } = boxes;
  const sizes = Float64Array.from(kept, (_, i) => Math.max(box[i * 4 + 2] - box[i * 4], box[i * 4 + 3] - box[i * 4 + 1]));
  const middle = sizes.slice().sort()[sizes.length >> 1];
  const large = new Set<number>();
  sizes.forEach((size, i) => {
    if (size > middle) large.add(i);
  });
  const rest = sizeOf(extentOf(boxes, large));
  if (rest > 0) for (const i of large) if (sizes[i] > rest * ABSURD) kept[i] = 0;
}

/** Takes lost lines out of a drawing and says how far the rest reaches; null when nothing is there. */
export function keepMain<T extends Ink>(ink: T): Bounds | null {
  const boxes = boxesOf(ink);
  const count = boxes.kept.length;
  if (count === 0) return null;
  if (count >= 12) {
    dropAbsurd(boxes);
    const all = boxes.ink.reduce((sum, value, i) => sum + value * boxes.kept[i], 0);
    const few = Math.max(1, Math.floor(count * FEW));
    for (let round = 0; round < 24; round += 1) {
      const longest = dropLong(boxes, Math.min(12, few));
      const total = longest ? boxes.ink.reduce((sum, value, i) => sum + value * boxes.kept[i], 0) : all;
      const lost = { count: few, ink: total * FEW };
      if (![dropFar(boxes, 0, lost), dropFar(boxes, 1, lost), longest].includes(true)) break;
    }
  }
  let i = 0;
  const here = () => boxes.kept[i++] === 1;
  if (boxes.kept.includes(0)) {
    ink.lines = ink.lines.filter(here);
    ink.arcs = ink.arcs.filter(here);
    ink.fills = ink.fills.filter(here);
    ink.texts = ink.texts.filter(here);
  }
  return extentOf(boxes);
}
