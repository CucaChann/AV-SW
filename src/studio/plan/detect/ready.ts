/** Makes a sheet ready for finding walls: in metres, upright, with its lines sorted by direction. */
import { distance, dot2, inward, minus, type Bounds } from "../geometry";
import { toPlan, type Laid } from "../lay";
import type { Sheet, SheetLine } from "../read/types";
import type { Point } from "../types";
import { layerSort, type LayerSort } from "./layers";
import type { FindOptions } from "./types";

/** A direction that lines of the drawing share. Places are told as `s` along it and `at` across it. */
export type Way = { along: Point; across: Point; degrees: number };

export type Stroke = { a: Point; b: Point; pen: number; sort: LayerSort; /** Its place in the layers of the sheet. */ layer?: number; way: number; dashed: boolean; /** The open leaf of a door. */ leaf?: boolean; /** One of many short lines side by side. */ hatch?: boolean };
export type Round = { center: Point; radius: number; from: number; to: number; pen: number; sort: LayerSort };
export type Shape = { outline: Point[]; shade: number; sort: LayerSort };
export type Word = { text: string; at: Point; width: number; height: number; turn: number };

export type Ready = {
  strokes: Stroke[];
  rounds: Round[];
  shapes: Shape[];
  words: Word[];
  /** The first two run along x and z. */
  ways: Way[];
  /** How far lines can be off, metres. */
  blur: number;
  /** How the sheet was laid, with its own zero as the middle. */
  laid: Laid;
};

/** Filled areas lighter than this are paper. */
const PAPER = 0.93;
/** Lines shorter than this say nothing about the direction of the walls, metres. */
const TELLING = 0.4;
/** Directions this close to a main one are meant to be the same, degrees. */
const SNAP = 0.6;
const MOST_WAYS = 72;
/** More than this is no floor plan, and would take too long. */
const MOST_LINES = 400_000;

const degreesOf = (a: Point, b: Point) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
const wrap = (degrees: number, around: number) => ((degrees % around) + around) % around;
/** From one direction to another the short way round, in a circle of `around` degrees. */
const turnTo = (from: number, to: number, around: number) => wrap(to - from + around / 2, around) - around / 2;

type Heading = { degrees: number; length: number };

/** The most common direction in a circle of `around` degrees, in which long lines count more. */
function peakOf(headings: readonly Heading[], around: number, favor?: (degrees: number) => number): { degrees: number; weight: number } | null {
  const bins = around * 4;
  const heights = new Float64Array(bins);
  for (const { degrees, length } of headings) heights[Math.floor(wrap(degrees, around) * 4) % bins] += Math.min(length, 6) ** 1.5;
  let best = -1;
  let most = 0;
  for (let i = 0; i < bins; i += 1) {
    const height = (heights[i] + heights[(i + 1) % bins] + heights[(i + bins - 1) % bins]) * (favor?.((i + 0.5) / 4) ?? 1);
    if (height > most) [best, most] = [i, height];
  }
  if (best < 0) return null;
  let degrees = (best + 0.5) / 4;
  // Long lines tell the direction best: their ends are as exact as those of short ones.
  for (let i = 0; i < 3; i += 1) {
    let sum = 0;
    let weight = 0;
    for (const heading of headings) {
      const off = turnTo(degrees, heading.degrees, around);
      if (Math.abs(off) > 0.8 - i * 0.2) continue;
      sum += off * heading.length ** 2;
      weight += heading.length ** 2;
    }
    if (weight > 0) degrees += sum / weight;
  }
  return { degrees: wrap(degrees, around), weight: most };
}

/** How far to turn the sheet clockwise so that its walls run along x and z and its words can be read. */
function turnOf(headings: Heading[], words: Array<{ turn: number; text: string }>): number {
  const letters = (wanted: (turn: number) => boolean) => words.reduce((sum, { text, turn }) => sum + (wanted(turn) ? text.length : 0), 0);
  const all = letters(() => true);
  const written = (degrees: number) => letters((turn) => Math.abs(turnTo(degrees, turn, 90)) < 1);
  const peak = peakOf(headings, 90, all > 20 ? (degrees) => 1 + written(degrees) / all : undefined);
  if (!peak) return 0;
  const upright = -turnTo(0, peak.degrees, 90);
  const quarter = [90, 180, 270].find((extra) => letters((turn) => Math.abs(turnTo(0, turn + upright + extra, 360)) < 10) > all * 0.65);
  return all > 20 && quarter ? turnTo(0, upright + quarter, 360) : upright;
}

/** The part of a line inside a box; null when it is outside. */
function clip(a: Point, b: Point, box: Bounds): [Point, Point] | null {
  const d = minus(b, a);
  let [from, to] = [0, 1];
  for (const [start, step, low, high] of [[a[0], d[0], box.left, box.right], [a[1], d[1], box.top, box.bottom]]) {
    if (step === 0) {
      if (start < low || start > high) return null;
      continue;
    }
    const [p, q] = [(low - start) / step, (high - start) / step];
    from = Math.max(from, Math.min(p, q));
    to = Math.min(to, Math.max(p, q));
  }
  return from < to ? [[a[0] + d[0] * from, a[1] + d[1] * from], [a[0] + d[0] * to, a[1] + d[1] * to]] : null;
}

const isIn = ([x, y]: Point, { left, right, top, bottom }: Bounds) => x >= left && x <= right && y >= top && y <= bottom;

/** `measured` are lines known to belong to dimensions. */
export function makeReady(sheet: Sheet, { meters, within, layers }: FindOptions, measured: ReadonlySet<SheetLine> = new Set()): Ready {
  const wanted = layers && new Set(layers);
  const sorts = sheet.layers.map(layerSort);
  // The pattern in a wall is drawn on a layer of its own: its area is wall, its lines are no faces.
  const lineSorts = sheet.layers.map((name) => (/patt|hatch|schraff|poche/i.test(name) ? "other" : layerSort(name)));
  const uses = (layer: number) => !wanted || wanted.has(layer);
  const box = within ?? sheet.bounds;
  const blur = sheet.source === "picture" ? Math.min(0.04, Math.max(0.004, meters)) : 0.004;

  const lines = sheet.lines.slice(0, MOST_LINES).flatMap((line) => {
    if (!uses(line.layer)) return [];
    const part = within ? clip(line.a, line.b, box) : ([line.a, line.b] as [Point, Point]);
    return part && distance(...part) * meters > 0.003 ? [{ ...line, a: part[0], b: part[1], sort: measured.has(line) ? ("other" as const) : lineSorts[line.layer] ?? ("unknown" as const) }] : [];
  });
  const fills = sheet.fills.filter(({ outline, layer, shade }) => uses(layer) && shade < PAPER && outline.length > 2 && (!within || outline.some((p) => isIn(p, box))));
  const texts = sheet.texts.filter(({ at, layer }) => uses(layer) && (!within || isIn(at, box)));

  const headings: Heading[] = [];
  const heading = (a: Point, b: Point) => {
    const length = distance(a, b) * meters;
    if (length >= TELLING) headings.push({ degrees: degreesOf(a, b), length });
  };
  for (const { a, b, dashed } of lines) if (!dashed) heading(a, b);
  for (const { outline } of fills) outline.forEach((p, i) => heading(p, outline[(i + 1) % outline.length]));
  const turn = turnOf(headings, texts);

  const laid: Laid = { meters, origin: [0, 0], turn };
  const put = toPlan(laid);
  const arcs = sheet.arcs.filter(({ layer, center }) => uses(layer) && (!within || isIn(center, box))).map(({ center, radius, from, to, pen, layer }): Round => ({ center: put(center), radius: radius * meters, from: from + turn, to: to + turn, pen: pen * meters, sort: sorts[layer] ?? "unknown" }));
  const round = roundWalls(arcs);
  const strokes = [...lines.map(({ a, b, pen, sort, layer, dashed }): Stroke => ({ a: put(a), b: put(b), pen: pen * meters, sort, layer, way: -1, dashed: dashed ?? false })), ...round.strokes];
  const shapes = fills.map(({ outline, shade, layer }): Shape => ({ outline: outline.map(put), shade, sort: sorts[layer] ?? "unknown" }));
  const edges = shapes.flatMap(({ outline }) => outline.map((p, i) => ({ a: p, b: outline[(i + 1) % outline.length] })));
  const ways = waysOf([...strokes.filter(({ dashed }) => !dashed), ...edges], blur);
  for (const stroke of strokes) stroke.way = wayOf(ways, stroke.a, stroke.b, blur);
  return {
    strokes,
    rounds: arcs.filter((arc) => !round.used.has(arc)),
    shapes,
    words: texts.map(({ text, at, width, height, turn: own }) => ({ text, at: put(at), width: width * meters, height: height * meters, turn: turnTo(0, own + turn, 360) })),
    ways,
    blur,
    laid,
  };
}

/** Arcs with a larger radius are no doors, metres. */
const WIDEST_DOOR = 1.35;
/** How far the pieces of a round wall may be from the curve, metres. */
const BULGE = 0.015;

/**
 * Round walls as short straight pieces. The two faces of a wall are cut at the
 * same angles, so that their pieces run side by side.
 */
function roundWalls(arcs: readonly Round[]) {
  const strokes: Stroke[] = [];
  const used = new Set<Round>();
  const large = arcs.filter(({ radius, sort }) => radius > 0.6 && radius < 60 && sort !== "other" && sort !== "door").slice(0, 2000);
  for (const arc of large) {
    const twin = large.find(({ center, radius, from, to }) => {
      const off = Math.abs(radius - arc.radius);
      const shared = Math.min(to, arc.to) - Math.max(from, arc.from);
      return off > 0.05 && off < 0.55 && distance(center, arc.center) < 0.03 && (shared > 20 || arc.to - arc.from >= 360);
    });
    if (!twin && arc.radius < WIDEST_DOOR) continue;
    used.add(arc);
    const [middle, radius] = [twin ? twin.center : arc.center, twin ? (twin.radius + arc.radius) / 2 : arc.radius];
    const step = 90 / Math.ceil(90 / Math.min(30, (2 * Math.acos(1 - BULGE / radius) * 180) / Math.PI));
    const center = twin && large.indexOf(twin) < large.indexOf(arc) ? middle : arc.center;
    const at = (degrees: number): Point => [center[0] + arc.radius * Math.cos((degrees * Math.PI) / 180), center[1] + arc.radius * Math.sin((degrees * Math.PI) / 180)];
    // Degrees where the pieces start: the same for both faces, and at the ends of the arc.
    const cuts = [arc.from];
    for (let i = Math.floor(arc.from / step) + 1; i * step < arc.to; i += 1) if (i * step > arc.from + 1 && i * step < arc.to - 1) cuts.push(i * step);
    cuts.push(arc.to);
    cuts.slice(1).forEach((to, i) => strokes.push({ a: at(cuts[i]), b: at(to), pen: arc.pen, sort: arc.sort, way: -1, dashed: false }));
  }
  return { strokes, used };
}

const makeWay = (degrees: number): Way => {
  const right = degrees === 90;
  const along: Point = right ? [0, 1] : degrees === 0 ? [1, 0] : [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return { along, across: inward(along), degrees };
};

/** How far a line may be off a direction: short lines tell their direction badly. */
const leeway = (length: number, blur: number) => Math.min(8, Math.max(SNAP, (Math.atan2(blur * 3, length) * 180) / Math.PI));

/** The direction of a line among the known ones; -1 when it has none of them. */
export function wayOf(ways: readonly Way[], a: Point, b: Point, blur: number) {
  const degrees = degreesOf(a, b);
  const near = leeway(distance(a, b), blur);
  let best = -1;
  let least = near;
  for (let i = 0; i < ways.length; i += 1) {
    const off = Math.abs(turnTo(ways[i].degrees, degrees, 180));
    // The two main directions are the likeliest ones.
    if (off <= least && (i < 2 || off < least - 1e-9)) {
      [best, least] = [i, off];
      if (i < 2) return i;
    }
  }
  return best;
}

/** Slanted walls mostly stand at 45 degrees, or at 30 or 60. */
function rounded(degrees: number, blur: number) {
  const whole = Math.round(degrees / 15) * 15;
  return Math.abs(degrees - whole) < (blur > 0.006 ? 2 : 0.5) ? whole % 180 : degrees;
}

function waysOf(lines: Array<{ a: Point; b: Point }>, blur: number): Way[] {
  const ways = [makeWay(0), makeWay(90)];
  let rest = lines.map(({ a, b }) => ({ a, b, degrees: wrap(degreesOf(a, b), 180), length: distance(a, b) })).filter(({ a, b, length }) => length > 0.12 && wayOf(ways, a, b, blur) < 0);
  while (rest.length > 0 && ways.length < MOST_WAYS) {
    const peak = peakOf(rest, 180);
    if (!peak) break;
    const way = makeWay(rounded(peak.degrees, blur));
    const before = rest.length;
    rest = rest.filter(({ a, b }) => wayOf([way], a, b, blur) < 0);
    if (rest.length === before) break;
    ways.push(way);
  }
  return ways;
}

export const placeOn = ({ along: d, across }: Way, s: number, at: number): Point => [d[0] * s + across[0] * at, d[1] * s + across[1] * at];
export const alongOf = ({ along: d }: Way, p: Point) => dot2(p, d);
export const acrossOf = ({ across }: Way, p: Point) => dot2(p, across);
