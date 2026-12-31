/** Finds pieces of wall: two lines a wall's thickness apart, filled areas, thick pens. */
import { isInside, signedArea } from "../geometry";
import type { Point } from "../types";
import type { Grid } from "./grid";
import { placeOn, type Ready, type Word } from "./ready";
import { edgesOf, lanesOf, type Run } from "./runs";

/** A piece of wall without a break. */
export type Bar = {
  way: number;
  at: number;
  from: number;
  to: number;
  thick: number;
  /** What shows it: an area filled dark, two lines, or one line. */
  made: "fill" | "pair" | "line";
  /** How sure it is a wall; about 1 for an ordinary one. */
  proof: number;
};

/** Thinnest and thickest walls, metres. */
export const THINNEST = 0.045;
export const THICKEST = 0.52;

/** Length of the lanes in which lines look for their other face, metres. */
const LANE = 4;

type Pair = { low: Run; high: Run; from: number; to: number; thick: number };

/** All lines that run alongside each other a wall's thickness apart. */
function pairsOf(runs: readonly Run[], most = 40): Pair[] {
  const pairs: Pair[] = [];
  for (const { index, lane } of lanesOf(runs, LANE)) {
    for (let i = 0; i < lane.length; i += 1) {
      const low = lane[i];
      if (low.side === -1) continue;
      const last = Math.min(lane.length, i + 1 + most);
      for (let j = i + 1; j < last && lane[j].at - low.at <= THICKEST; j += 1) {
        const high = lane[j];
        const thick = high.at - low.at;
        if (thick < THINNEST || high.side === 1 || high.side !== -low.side) continue;
        const from = Math.max(low.from, high.from);
        const to = Math.min(low.to, high.to);
        // Each pair once, in the first lane that has both.
        if (to - from < 0.1 || Math.floor(from / LANE) !== index) continue;
        pairs.push({ low, high, from, to, thick });
      }
    }
  }
  return pairs;
}

/** What is left of a stretch after others took their part. */
export function leftOf(from: number, to: number, taken: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  let left: Array<[number, number]> = [[from, to]];
  for (const [start, end] of taken) left = left.flatMap(([a, b]) => (end <= a || start >= b ? [[a, b]] : ([[a, start], [end, b]] as Array<[number, number]>).filter(([p, q]) => q - p > 1e-4)));
  return left;
}

/** Takes the best pairs first. A line is the face of one wall only: what is used of it can't be the face of another. */
function choose(pairs: Array<Pair & { score: number }>, make: (pair: Pair & { score: number }, from: number, to: number) => Bar | null): Bar[] {
  const taken = new Map<Run, Array<[number, number]>>();
  const bars: Bar[] = [];
  for (const pair of pairs.sort((one, two) => two.score - one.score)) {
    const used = [...(taken.get(pair.low) ?? []), ...(taken.get(pair.high) ?? [])];
    for (const [from, to] of leftOf(pair.from, pair.to, used)) {
      if (to - from < Math.min(0.1, pair.to - pair.from)) continue;
      const bar = make(pair, from, to);
      if (!bar) continue;
      bars.push(bar);
      for (const run of [pair.low, pair.high]) {
        const list = taken.get(run);
        if (list) list.push([from, to]);
        else taken.set(run, [[from, to]]);
      }
    }
  }
  return bars;
}

/** How usual a thickness is for walls. */
const usual = (thick: number) => (thick < 0.065 ? 0.4 : thick < 0.36 ? 1 : 0.5);

/** Lengths of wall by thickness, to the centimetre, each spread over its neighbours. */
function tally(pairs: readonly Pair[]) {
  const heights = new Float64Array(64);
  for (const { thick, from, to } of pairs) heights[Math.round(thick * 100)] += Math.min(6, to - from) * usual(thick);
  const smooth = heights.map((height, i) => height + (heights[i - 1] ?? 0) + (heights[i + 1] ?? 0));
  const most = Math.max(1e-6, ...smooth);
  return (thick: number) => smooth[Math.round(thick * 100)] / most;
}

const penOf = ({ parts }: Run, from: number, to: number) => {
  let sum = 0;
  let length = 0;
  for (const part of parts) {
    const shared = Math.min(to, part.to) - Math.max(from, part.from);
    if (shared <= 0) continue;
    sum += part.pen * shared;
    length += shared;
  }
  return length > 0 ? sum / length : 0;
};

/** Pieces of wall drawn as two lines. */
export function barsOfLines(runs: readonly Run[], ready: Ready, words: Grid<Word>, heavy: number): Bar[] {
  const pairs = pairsOf(runs.filter(({ pattern }) => !pattern));
  const common = tally(pairs);
  const scored = pairs.flatMap((pair) => {
    const { low, high, from, to, thick } = pair;
    const length = to - from;
    const middle = placeOn(ready.ways[low.way], (from + to) / 2, (low.at + high.at) / 2);
    // Nobody writes inside a wall; between the lines of two dimensions they do.
    if (thick > 0.16) {
      const way = ready.ways[low.way];
      const inside = [...words.near(middle, length / 2 + 0.3)].some(({ at }) => {
        const s = at[0] * way.along[0] + at[1] * way.along[1];
        const o = at[0] * way.across[0] + at[1] * way.across[1];
        return s > from && s < to && o > low.at + thick * 0.15 && o < high.at - thick * 0.15;
      });
      if (inside) return [];
    }
    const walls = [low, high].filter(({ parts }) => parts.some(({ sort }) => sort === "wall")).length;
    const pen = heavy > 0 ? Math.min(penOf(low, from, to), penOf(high, from, to)) / heavy : 1;
    const stubby = length < thick ? 0.5 : 1;
    const proof = usual(thick) * (0.25 + 0.75 * common(thick)) * (walls === 2 ? 2 : 1) * (pen >= 0.75 ? 1 : 0.6) * stubby;
    return [{ ...pair, score: proof * Math.min(4, length), proof }];
  });
  return choose(scored, (pair, from, to) => ({ way: pair.low.way, at: (pair.low.at + pair.high.at) / 2, from, to, thick: pair.thick, made: "pair", proof: (pair as unknown as { proof: number }).proof }));
}

/** The outline without the cuts that open its holes: there and back along the same line. */
function withoutCuts(outline: Point[]): Array<[Point, Point]> {
  const key = ([x, y]: Point) => `${Math.round(x * 500)},${Math.round(y * 500)}`;
  const edges = outline.map((p, i) => [p, outline[(i + 1) % outline.length]] as [Point, Point]);
  const known = new Map<string, number>();
  for (const [a, b] of edges) known.set(`${key(a)} ${key(b)}`, (known.get(`${key(a)} ${key(b)}`) ?? 0) + 1);
  return edges.filter(([a, b]) => key(a) !== key(b) && !known.has(`${key(b)} ${key(a)}`));
}

/** Pieces of wall drawn as dark areas. */
export function barsOfFills(ready: Ready, uses: (shape: Ready["shapes"][number]) => boolean): Bar[] {
  const bars: Bar[] = [];
  for (const shape of ready.shapes) {
    if (!uses(shape)) continue;
    const outline = signedArea(shape.outline) < 0 ? [...shape.outline].reverse() : shape.outline;
    const size = signedArea(outline);
    if (size < 0.003) continue;
    const edges = withoutCuts(outline);
    const proof = (shape.shade < 0.55 ? 2 : 1.3) * (shape.sort === "wall" ? 1.5 : 1);
    const runs = edgesOf(edges, ready);
    const pairs = pairsOf(runs, 400).filter(({ low, high, from, to }) => {
      const way = ready.ways[low.way];
      const p = placeOn(way, (from + to) / 2, (low.at + high.at) / 2);
      return isInside(outline, p);
    });
    const own = choose(pairs.map((pair) => ({ ...pair, score: -pair.thick })), (pair, from, to) => ({ way: pair.low.way, at: (pair.low.at + pair.high.at) / 2, from, to, thick: pair.thick, made: "fill", proof }));
    // A piece shorter than it is thick is only the end of another one, unless it is all there is.
    const long = own.filter(({ from, to, thick }) => to - from >= thick * 0.95);
    bars.push(...(long.length > 0 ? long : own));
  }
  return bars;
}

/** Pieces of wall drawn with one thick pen. */
export function barsOfPens(runs: readonly Run[], least: number): Bar[] {
  return runs.flatMap((run) => {
    const pen = penOf(run, run.from, run.to);
    return !run.pattern && pen >= least && pen <= THICKEST && run.to - run.from > pen * 0.8 ? [{ way: run.way, at: run.at, from: run.from, to: run.to, thick: pen, made: "fill" as const, proof: 2 }] : [];
  });
}
