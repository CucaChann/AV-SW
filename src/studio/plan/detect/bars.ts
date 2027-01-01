/** Finds pieces of wall: two lines a wall's thickness apart, filled areas, thick pens. */
import { isInside, signedArea } from "../geometry";
import type { Point } from "../types";
import type { Grid } from "./grid";
import { acrossOf, alongOf, placeOn, type Ready, type Word } from "./ready";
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
const THINNEST = 0.045;
const THICKEST = 0.52;

/** Length of the lanes in which lines look for their other face, metres. */
const LANE = 4;

type Pair = { low: Run; high: Run; from: number; to: number; thick: number; /** Two other lines around these are the faces of the wall. */ wrapped: boolean };

/** How much heavier the pen of the faces is than that of what is drawn inside a wall. */
const HEAVIER = 1.3;

/** Tells whether a short line across joins two lines of a way within a stretch: the end of a wall, at its corner or beside a door. */
type Capped = (way: number, low: number, high: number, from: number, to: number) => boolean;

function capsOf(runs: readonly Run[], ways: Ready["ways"], blur: number): Capped {
  const cells = new Map<string, Array<{ s: number; low: number; high: number }>>();
  const short = runs.filter(({ from, to, pattern }) => !pattern && to - from > THINNEST && to - from < THICKEST + 0.02);
  ways.forEach((way, index) => {
    for (const run of short) {
      const other = ways[run.way];
      if (Math.abs(way.along[0] * other.along[0] + way.along[1] * other.along[1]) > 0.02) continue;
      const [p, q] = [placeOn(other, run.from, run.at), placeOn(other, run.to, run.at)];
      const [a, b] = [acrossOf(way, p), acrossOf(way, q)];
      const s = alongOf(way, p);
      const key = `${index} ${Math.floor(s)}`;
      const cap = { s, low: Math.min(a, b), high: Math.max(a, b) };
      const cell = cells.get(key);
      if (cell) cell.push(cap);
      else cells.set(key, [cap]);
    }
  });
  const near = 0.008 + blur;
  return (way, low, high, from, to) => {
    const reach = 0.3;
    for (let i = Math.floor(from - reach); i <= Math.floor(to + reach); i += 1) {
      if (cells.get(`${way} ${i}`)?.some((cap) => cap.s > from - reach && cap.s < to + reach && Math.abs(cap.low - low) < near && Math.abs(cap.high - high) < near)) return true;
    }
    return false;
  };
}

/** All that lies on one line: the face of a wall is broken where another one ends on it. */
type Row = { at: number; runs: Run[] };
/** The rows of each way, in order, and in which one a line is. */
type Rows = { byWay: ReadonlyMap<number, Row[]>; place: ReadonlyMap<Run, number>; isCapped: Capped };

function rowsOf(runs: readonly Run[], ready: Ready): Rows {
  const byWay = new Map<number, Row[]>();
  const place = new Map<Run, number>();
  for (const run of [...runs].sort((one, two) => one.at - two.at)) {
    let rows = byWay.get(run.way);
    if (!rows) byWay.set(run.way, (rows = []));
    const last = rows[rows.length - 1];
    if (last && run.at - last.at < 0.004 + ready.blur / 2) last.runs.push(run);
    else rows.push({ at: run.at, runs: [run] });
    place.set(run, rows.length - 1);
  }
  for (const rows of byWay.values()) for (const row of rows) row.runs.sort((one, two) => one.from - two.from);
  return { byWay, place, isCapped: capsOf(runs, ready.ways, ready.blur) };
}

/** What a row has beside a stretch: how much of it is drawn, with which pen, and how far it goes on. */
function besideOf({ at, runs }: Row, from: number, to: number) {
  let end = runs.length;
  for (let start = 0; start < end; ) {
    const middle = (start + end) >> 1;
    if (runs[middle].from < to + 0.05) start = middle + 1;
    else end = middle;
  }
  const near = runs.slice(Math.max(0, end - 24), end).filter((run) => run.to > from - 0.05);
  let [covered, ink] = [0, 0];
  for (const run of near) {
    const shared = Math.min(run.to, to) - Math.max(run.from, from);
    if (shared <= 0) continue;
    covered += shared;
    ink += penOf(run, from, to) * shared;
  }
  return {
    at,
    reaches: covered > (to - from) * 0.75,
    pen: covered > 0 ? ink / covered : 0,
    /** Goes on past both ends. */
    passes: near.some((run) => run.from < from - 0.05) && near.some((run) => run.to > to + 0.05),
    /** Begins and ends with it. */
    together: near.every((run) => run.from > from - 0.27 && run.to < to + 0.27),
    ofWall: near.some(({ parts }) => parts.some(({ sort }) => sort === "wall")),
  };
}

/** So many lines side by side that begin and end together are the layers of one wall. */
const LAYERS = 4;
/** No layer is thicker, metres: the rod in a closet is no part of its back wall. */
const CORE = 0.2;

/**
 * Whether a wall goes on around two lines: then these are the glass of a window
 * in it, or its plaster and studs. Its faces run past both ends of what is in
 * it, are drawn with a heavier pen, or are joined where the wall ends. Lines on
 * the layer of the walls and many lines together are layers of one wall as well.
 */
function isWrapped({ byWay, place, isCapped }: Rows, low: Run, high: Run, from: number, to: number) {
  const rows = byWay.get(low.way) ?? [];
  const [i, j] = [place.get(low), place.get(high)];
  if (i === undefined || j === undefined) return false;
  const all = new Map<number, ReturnType<typeof besideOf>>();
  const look = (k: number) => {
    const known = all.get(k) ?? besideOf(rows[k], from, to);
    all.set(k, known);
    return known;
  };
  const [below, above] = [[i], [j]];
  for (let k = i - 1; k >= Math.max(0, i - 24) && rows[j].at - rows[k].at <= THICKEST; k -= 1) if (look(k).reaches) below.push(k);
  for (let k = j + 1; k < Math.min(rows.length, j + 24) && rows[k].at - rows[i].at <= THICKEST; k += 1) if (look(k).reaches) above.push(k);
  if (below.length + above.length === 2) return false;
  /** Whether so many lines lie from one row to another, and close enough, that they are the layers of one wall. */
  const isLayered = (one: number, two: number) => {
    const stack = Array.from({ length: Math.min(48, two - one + 1) }, (_, k) => one + k).filter((k) => look(k).reaches && look(k).together);
    return stack.length >= LAYERS && stack[0] === one && stack[stack.length - 1] === two && stack.every((k, m) => m === 0 || rows[k].at - rows[stack[m - 1]].at < CORE);
  };
  for (const one of below) {
    for (const two of above) {
      if ((one === i && two === j) || rows[two].at - rows[one].at > THICKEST) continue;
      const faces = [look(one), look(two)];
      const own = [i, j].filter((k) => k !== one && k !== two).map(look);
      const [outer, inner] = [Math.min(...faces.map(({ pen }) => pen)), Math.max(...own.map(({ pen }) => pen))];
      if (outer > inner * HEAVIER) return true;
      if (outer < inner * 0.75) continue;
      const both = [...faces, ...own];
      if (both.every(({ ofWall }) => ofWall)) return true;
      if (to - from > 1 && isLayered(one, two)) return true;
      if (faces.every(({ passes }) => passes) && !own.some(({ passes }) => passes)) return true;
      if (isCapped(low.way, rows[one].at, rows[two].at, from, to) && !isCapped(low.way, rows[i].at, rows[j].at, from, to)) return true;
    }
  }
  return false;
}

/** All lines that run alongside each other a wall's thickness apart. */
function pairsOf(runs: readonly Run[], most = 40, rows: Rows | null = null): Pair[] {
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
        pairs.push({ low, high, from, to, thick, wrapped: rows !== null && isWrapped(rows, low, high, from, to) });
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

type Scored = Pair & { score: number; proof: number; block?: boolean };
type Chosen = Bar & Pick<Pair, "wrapped">;

/** Takes the best pairs first. A line is the face of one wall only: what is used of it, or lies inside of a wall, can't be the face of another. */
function choose(pairs: Scored[], made: Bar["made"]): Chosen[] {
  const taken = new Map<Run, Array<[number, number]>>();
  const solid = new Map<string, Scored[]>();
  const bars: Chosen[] = [];
  const insideOf = ({ way, at }: Run) => (solid.get(`${way} ${Math.floor(at)}`) ?? []).filter(({ low, high }) => at > low.at + 0.004 && at < high.at - 0.004).map(({ from, to }): [number, number] => [from, to]);
  for (const pair of pairs.sort((one, two) => two.score - one.score)) {
    const used = [...(taken.get(pair.low) ?? []), ...(taken.get(pair.high) ?? []), ...insideOf(pair.low), ...insideOf(pair.high)];
    for (const [from, to] of leftOf(pair.from, pair.to, used)) {
      if (to - from < Math.min(0.1, pair.to - pair.from)) continue;
      const { low, high, thick, proof, wrapped, block } = pair;
      bars.push({ way: low.way, at: (low.at + high.at) / 2, from, to, thick, made: block ? "fill" : made, proof, wrapped });
      for (const run of [pair.low, pair.high]) {
        const list = taken.get(run);
        if (list) list.push([from, to]);
        else taken.set(run, [[from, to]]);
      }
      if (made === "fill" || wrapped) continue;
      for (const cell of new Set([Math.floor(low.at), Math.floor(high.at)])) {
        const key = `${low.way} ${cell}`;
        const list = solid.get(key);
        if (list) list.push({ ...pair, from, to });
        else solid.set(key, [{ ...pair, from, to }]);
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

/** Thinner walls don't stand on their own, metres. */
const BLOCK = { thick: 0.28, long: 0.9 };
/** As sure as a filled area: more than what is taken for furniture. */
const BLOCK_PROOF = 1.35;

/**
 * Finds walls that stand on their own, such as a fireplace between two rooms: outlines that are closed at both
 * ends, and drawn or filled the way walls are. A bench or a table has the same shape, but a lighter pen or a
 * layer of its own.
 */
function blocksOf(runs: readonly Run[], ready: Ready) {
  const isCapped = capsOf(runs, ready.ways, ready.blur);
  const dark = ready.shapes.filter(({ shade, sort }) => sort !== "other" && (shade < 0.55 || sort === "wall"));
  return ({ low, high, from, to, thick, wrapped }: Pair, drawnAsWall: boolean, middle: Point) => {
    const length = to - from;
    if (wrapped || thick < BLOCK.thick || length < Math.max(BLOCK.long, thick * 1.5)) return false;
    // Both faces end where the outline does.
    const end = 0.03 + ready.blur;
    if ([low, high].some((run) => run.from < from - end || run.to > to + end)) return false;
    if (!isCapped(low.way, low.at, high.at, from - end, from + end) || !isCapped(low.way, low.at, high.at, to - end, to + end)) return false;
    return drawnAsWall || dark.some(({ outline }) => Math.abs(signedArea(outline)) < thick * length * 1.15 && isInside(outline, middle));
  };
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
  const plain = runs.filter(({ pattern }) => !pattern);
  // The last line of a row of tiles or boards is no layer of the wall beside it.
  const pairs = pairsOf(plain, 40, rowsOf(plain.filter(({ edge }) => !edge), ready));
  const common = tally(pairs.filter(({ wrapped }) => !wrapped));
  const isBlock = blocksOf(plain, ready);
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
    const proof = usual(thick) * (0.25 + 0.75 * common(thick)) * (walls === 2 ? 2 : 1) * (pen >= 0.75 ? 1 : 0.6) * stubby * (pair.wrapped ? 0.2 : 1) * (low.edge || high.edge ? 0.7 : 1);
    if (isBlock(pair, walls === 2 || (heavy > 0 && pen >= 0.75), middle)) return [{ ...pair, score: BLOCK_PROOF * Math.min(4, length), proof: BLOCK_PROOF, block: true }];
    return [{ ...pair, score: proof * Math.min(4, length), proof }];
  });
  return withoutWrapped(choose(scored, "pair"));
}

/** Without what lies inside of a wall that was found around it. */
function withoutWrapped(bars: Chosen[]): Bar[] {
  const walls = new Map<number, Chosen[]>();
  for (const bar of bars) if (!bar.wrapped) walls.set(bar.way, [...(walls.get(bar.way) ?? []), bar]);
  return bars.filter(({ wrapped, way, at, from, to }) => !wrapped || !walls.get(way)?.some((wall) => Math.abs(wall.at - at) < wall.thick / 2 && Math.min(wall.to, to) - Math.max(wall.from, from) > (to - from) * 0.3));
}

/** The outline without the cuts that open its holes: there and back along the same line. */
function withoutCuts(outline: Point[]): Array<[Point, Point]> {
  const key = ([x, y]: Point) => `${Math.round(x * 500)},${Math.round(y * 500)}`;
  const edges = outline.map((p, i) => [p, outline[(i + 1) % outline.length]] as [Point, Point]);
  const known = new Map<string, number>();
  for (const [a, b] of edges) known.set(`${key(a)} ${key(b)}`, (known.get(`${key(a)} ${key(b)}`) ?? 0) + 1);
  return edges.filter(([a, b]) => key(a) !== key(b) && !known.has(`${key(b)} ${key(a)}`));
}

/** Areas with holes are cut open by a slit thinner than a hair, which is right in the middle of a wall more often than not: this far beside it there is wall, metres. */
const BESIDE = 0.01;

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
    const isSolid = ({ low, high, from, to }: Pair) => [-BESIDE, BESIDE].some((off) => isInside(outline, placeOn(ready.ways[low.way], (from + to) / 2 + off, (low.at + high.at) / 2)));
    const pairs = pairsOf(runs, 400).filter(isSolid);
    const own = choose(pairs.map((pair) => ({ ...pair, score: -pair.thick, proof })), "fill");
    // A piece shorter than it is thick is only the end of another one, unless it is all there is.
    const long = own.filter(({ from, to, thick }) => to - from >= thick * 0.95);
    bars.push(...(long.length > 0 ? long : own));
  }
  return bars;
}

/** Pieces of wall drawn with one thick pen. */
export function barsOfPens(runs: readonly Run[], least: number): Bar[] {
  return runs.flatMap((run) => {
    if (run.pattern) return [];
    // A thick wall can go on as a thin one on the same line.
    const pieces: Array<{ from: number; to: number; pen: number }> = [];
    for (const { from, to, pen } of [...run.parts].sort((one, two) => one.from - two.from)) {
      const last = pieces[pieces.length - 1];
      if (last && Math.abs(last.pen - pen) < 0.02 + pen * 0.1) last.to = Math.max(last.to, to);
      else pieces.push({ from, to, pen });
    }
    return pieces.filter(({ from, to, pen }) => pen >= least && pen <= THICKEST && to - from > pen * 0.8).map(({ from, to, pen }) => ({ way: run.way, at: run.at, from, to, thick: pen, made: "fill" as const, proof: 2 }));
  });
}
