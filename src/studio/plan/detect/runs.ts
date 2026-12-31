/** Joins the pieces of lines that lie on each other or follow each other into whole ones. */
import { acrossOf, alongOf, wayOf, type Ready, type Stroke, type Way } from "./ready";
import type { LayerSort } from "./layers";
import type { Point } from "../types";

export type Part = { from: number; to: number; pen: number; sort: LayerSort; stroke?: Stroke };

/** A straight line as long as it goes on, in the terms of its way. */
export type Run = {
  way: number;
  at: number;
  from: number;
  to: number;
  parts: Part[];
  /** Edges of filled areas are solid only toward larger (1) or smaller (-1) places across; 0 for lines. */
  side: -1 | 0 | 1;
  /** One of many lines at the same distance from each other: stairs, tiles, hatching, planks. */
  pattern: boolean;
  /** The first or last line of a pattern. */
  edge?: boolean;
};

/** Ends closer than this to the next piece belong together, metres. */
const TOUCH = 0.012;

type Piece = Part & { at: number; side: -1 | 0 | 1 };

/** Pens at least this wide draw a whole wall, metres in the building. */
export const THICK_PEN = 0.06;
/** What must not be joined: edges with thick pens, thick pens with thin ones. */
const kindOf = ({ side, pen }: Piece) => side * 2 + (pen >= THICK_PEN ? 1 : 0);

function joinPieces(way: number, pieces: Piece[], blur: number): Run[] {
  pieces.sort((one, two) => kindOf(one) - kindOf(two) || one.at - two.at);
  const runs: Run[] = [];
  const near = Math.max(0.005, blur * 1.25);
  for (let i = 0; i < pieces.length; ) {
    let end = i + 1;
    while (end < pieces.length && kindOf(pieces[end]) === kindOf(pieces[i]) && pieces[end].at - pieces[i].at <= near) end += 1;
    const level = pieces.slice(i, end).sort((one, two) => one.from - two.from);
    let run: Run | null = null;
    let weight = 0;
    for (const { at, from, to, pen, sort, side, stroke } of level) {
      const length = to - from;
      if (run && from <= run.to + Math.max(TOUCH, blur)) {
        run.at = (run.at * weight + at * length) / (weight + length);
        weight += length;
        run.to = Math.max(run.to, to);
        run.parts.push({ from, to, pen, sort, stroke });
      } else {
        run = { way, at, from, to, parts: [{ from, to, pen, sort, stroke }], side, pattern: false };
        weight = length;
        runs.push(run);
      }
    }
    i = end;
  }
  return runs;
}

const span = (way: Way, a: Point, b: Point) => {
  const [p, q] = [alongOf(way, a), alongOf(way, b)];
  return { from: Math.min(p, q), to: Math.max(p, q), at: (acrossOf(way, a) + acrossOf(way, b)) / 2 };
};

/** The lines of a sheet as whole ones, sorted by their way. */
export function runsOf({ strokes, ways, blur }: Ready, uses: (sort: LayerSort) => boolean, leaves = true, pens: (pen: number) => boolean = () => true): Run[] {
  const pieces: Piece[][] = ways.map(() => []);
  for (const stroke of strokes) {
    const { a, b, pen, sort, way, dashed, leaf, hatch } = stroke;
    if (way >= 0 && !dashed && !hatch && uses(sort) && (leaves || !leaf) && pens(pen)) pieces[way].push({ ...span(ways[way], a, b), pen, sort, side: 0, stroke });
  }
  return pieces.flatMap((list, way) => joinPieces(way, list, blur));
}

/** The edges of filled areas, each with the side that is filled. */
export function edgesOf(edges: ReadonlyArray<readonly [Point, Point]>, { ways, blur }: Ready): Run[] {
  const pieces: Piece[][] = ways.map(() => []);
  for (const [a, b] of edges) {
    const way = wayOf(ways, a, b, blur);
    if (way < 0) continue;
    // Outlines have a positive area: the inside is across to the right of each edge.
    const forward = alongOf(ways[way], b) > alongOf(ways[way], a);
    pieces[way].push({ ...span(ways[way], a, b), pen: 0, sort: "unknown", side: forward ? 1 : -1 });
  }
  return pieces.flatMap((list, way) => joinPieces(way, list, blur));
}

/** The runs of each way by their place along it, sorted across: neighbours are next to each other. A long run is in several lanes. */
export function lanesOf(runs: readonly Run[], size: number): Array<{ index: number; lane: Run[] }> {
  const lanes = new Map<string, { index: number; lane: Run[] }>();
  for (const run of runs) {
    for (let index = Math.floor(run.from / size); index <= Math.floor(run.to / size); index += 1) {
      const key = `${run.way} ${index}`;
      const known = lanes.get(key);
      if (known) known.lane.push(run);
      else lanes.set(key, { index, lane: [run] });
    }
  }
  for (const { lane } of lanes.values()) lane.sort((one, two) => one.at - two.at);
  return [...lanes.values()];
}

/** Hatching is shorter than this, metres. */
const SHORT = 0.8;
/** Neighbours in a pattern are at most this far apart, metres. */
const PATTERN_STEP = 0.66;

/** Short lines with this many others beside them are hatching. Of slanted ones that climb like stairs, as lines across a wall do, fewer are enough. */
const CROWD = { beside: 4, climbing: 2 };

/** Marks short lines in a crowd of parallel ones about as long as they are. */
function markCrowds(runs: Run[]) {
  const short = runs.filter(({ from, to }) => to - from < SHORT);
  for (const { index, lane } of lanesOf(short, 1)) {
    lane.forEach((run, i) => {
      if (Math.floor(run.from) !== index) return;
      const length = run.to - run.from;
      const middle = (run.from + run.to) / 2;
      let [count, climbing] = [0, 0];
      for (const step of [-1, 1]) {
        for (let j = i + step; j >= 0 && j < lane.length && Math.abs(lane[j].at - run.at) < Math.max(0.12, length * 1.2) && count < CROWD.beside; j += step) {
          const other = lane[j];
          const size = other.to - other.from;
          const apart = Math.abs(other.at - run.at);
          if (apart <= 0.012 || size < length * 0.6 || size > length * 1.6 || Math.min(run.to, other.to) - Math.max(run.from, other.from) < -length * 0.2) continue;
          count += 1;
          if (Math.abs((other.from + other.to) / 2 - middle) > apart * 0.35) climbing += 1;
        }
      }
      if (count < CROWD.beside && (run.way < 2 || climbing < CROWD.climbing)) return;
      run.pattern = true;
    });
  }
}

/** Lines of tiles, planks and treads begin and end together, this close. */
const TOGETHER = 0.05;

const finest = ({ parts }: Run) => Math.min(...parts.map(({ pen }) => pen));
/** The lines of one pattern are drawn with one pen on one layer. */
const isAlike = (one: Run, two: Run) => {
  const [p, q] = [finest(one), finest(two)];
  return Math.abs(p - q) <= Math.max(p, q) * 0.2 && one.parts.some(({ stroke }) => two.parts.some((other) => other.stroke?.layer === stroke?.layer));
};

/**
 * Marks lines that begin and end together at even distances, whatever else is
 * drawn between them: a tub on the tiles doesn't hide that they are tiles.
 */
function markRows(runs: Run[]) {
  const rows = new Map<string, Run[]>();
  for (const run of runs) {
    if (run.pattern || run.side !== 0) continue;
    // In cells and once more between them, so that no row is torn apart where two cells meet.
    for (const shift of [0, 0.5]) {
      const key = `${run.way} ${shift} ${Math.floor(run.from / TOGETHER / 2 + shift)} ${Math.floor(run.to / TOGETHER / 2 + shift)}`;
      const row = rows.get(key);
      if (row) row.push(run);
      else rows.set(key, [run]);
    }
  }
  for (const row of rows.values()) {
    if (row.length < 5) continue;
    row.sort((one, two) => one.at - two.at);
    const seen = new Set<Run>();
    row.forEach((first, i) => {
      if (seen.has(first)) return;
      for (let j = i + 1; j < Math.min(row.length, i + 5) && row[j].at - first.at <= PATTERN_STEP; j += 1) {
        const step = row[j].at - first.at;
        if (step < 0.02 || !isAlike(first, row[j])) continue;
        const near = Math.max(0.008, step * 0.04);
        const chain = [first, row[j]];
        for (let k = j + 1; k < row.length && row[k].at - chain[chain.length - 1].at < step + near; k += 1) if (Math.abs(row[k].at - chain[chain.length - 1].at - step) <= near && isAlike(first, row[k])) chain.push(row[k]);
        if (chain.length < 5) continue;
        chain.forEach((run) => seen.add(run));
        const pen = finest(chain[chain.length >> 1]);
        for (const run of chain.slice(1, -1)) run.pattern = true;
        // The first and the last one can be the face of the wall that the tiles end on.
        for (const run of [chain[0], chain[chain.length - 1]]) {
          run.edge = true;
          if (pen > 0 && finest(run) < pen * 1.2) run.pattern = true;
        }
        return;
      }
    });
  }
}

/** Marks lines that repeat at the same distance. The outermost ones stay: they can be the faces of walls. */
export function markPatterns(runs: Run[]) {
  markCrowds(runs);
  markRows(runs);
  const above = new Map<Run, { run: Run; gap: number }>();
  for (const { index, lane } of lanesOf(runs, 2)) {
    lane.forEach((run, i) => {
      const middle = (run.from + run.to) / 2;
      if (Math.floor(middle / 2) !== index) return;
      for (let j = i + 1; j < lane.length && lane[j].at - run.at <= PATTERN_STEP; j += 1) {
        const other = lane[j];
        if (other.at - run.at < 0.006 || other.side !== run.side || !isAlike(run, other)) continue;
        const shared = Math.min(run.to, other.to) - Math.max(run.from, other.from);
        if (shared < 0.45 * Math.min(run.to - run.from, other.to - other.from)) continue;
        above.set(run, { run: other, gap: other.at - run.at });
        return;
      }
    });
  }
  const done = new Set<Run>();
  for (const first of runs) {
    if (done.has(first)) continue;
    const chain = [first];
    const step = above.get(first)?.gap;
    if (step === undefined) continue;
    for (let next = above.get(first); next && Math.abs(next.gap - step) <= Math.max(0.008, step * 0.08); next = above.get(next.run)) {
      chain.push(next.run);
      if (chain.length > 5000) break;
    }
    const wide = chain[chain.length - 1].at - first.at;
    const same = chain.filter(({ from, to }) => Math.abs(from - first.from) < 0.06 && Math.abs(to - first.to) < 0.06).length;
    if (chain.length < 4 || (chain.length < 5 && (same < 4 || wide < 0.45))) continue;
    for (const run of chain) done.add(run);
    for (const run of chain.slice(1, -1)) run.pattern = true;
    // Of short lines also the first and last one: treads and hatching, not faces.
    for (const run of [chain[0], chain[chain.length - 1]]) run.edge = true;
    for (const run of [chain[0], chain[chain.length - 1]]) if (run.to - run.from < 1.4 && same >= chain.length - 1) run.pattern = true;
  }
  // Known once, short lines aren't looked at again: hatching can be most of a drawing.
  for (const { pattern, from, to, parts } of runs) if (pattern && to - from < SHORT) for (const { stroke } of parts) if (stroke && !stroke.leaf) stroke.hatch = true;
}
