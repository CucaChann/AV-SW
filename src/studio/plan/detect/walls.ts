/** Joins pieces of wall into whole walls, across their doors and windows, and out to the walls they end on. */
import { cross2, dot2 } from "../geometry";
import { leftOf, type Bar } from "./bars";
import { drawnAt, isBridged, type Evidence, type Sighting, type Spot } from "./evidence";
import { Grid } from "./grid";
import { alongOf, placeOn, type Way } from "./ready";

export type Span = { from: number; to: number; made: Bar["made"] };

export type Wall = {
  way: number;
  at: number;
  thick: number;
  from: number;
  to: number;
  /** Where the drawing shows wall, in order. */
  spans: Span[];
  gaps: Sighting[];
  proof: number;
  alone: boolean;
};

/** Nobody leaves a wider hole in a wall without a door or a window in it, metres. */
const WIDEST_PASSAGE = 5.2;
/** With a line through it that shows a beam or a garage door overhead it can be this wide, metres. */
const WIDEST_BRIDGED = 6.4;
/** From the end of a wall to the next one across: a passage too, when it isn't wider than this. */
const SIDE_PASSAGE = 1.6;
const NARROWEST = 0.45;
/** How far to look along a wall for the other side of a window or a door. */
const FAR = 7;

type Axis = { way: number; at: number; thick: number; weight: number; from: number; to: number; bars: Bar[]; /** Drawn as single lines, so that the thickness is only a guess. */ alone: boolean };

/** Pieces that lie on the same line and are about as thick. */
function axesOf(bars: readonly Bar[], blur: number): Axis[] {
  const axes: Axis[] = [];
  const byPlace = new Map<string, Axis[]>();
  const cell = (at: number) => Math.round(at * 10);
  const strong = [...bars].sort((one, two) => (two.to - two.from) * two.proof - (one.to - one.from) * one.proof);
  for (const bar of strong) {
    const weight = (bar.to - bar.from) * bar.proof;
    let home: Axis | null = null;
    let least = Infinity;
    for (const i of [-1, 0, 1]) {
      for (const axis of byPlace.get(`${bar.way} ${cell(bar.at) + i}`) ?? []) {
        const off = Math.abs(axis.at - bar.at);
        // Short pieces between a door and a corner are drawn less exactly.
        if (off > 0.02 + blur || Math.abs(axis.thick - bar.thick) > 0.025 + blur * 1.5 + axis.thick * 0.1) continue;
        if (off >= least) continue;
        [home, least] = [axis, off];
      }
    }
    if (!home) {
      home = { way: bar.way, at: bar.at, thick: bar.thick, weight, from: bar.from, to: bar.to, bars: [bar], alone: bar.made === "line" };
      axes.push(home);
      const key = `${bar.way} ${cell(bar.at)}`;
      const list = byPlace.get(key);
      if (list) list.push(home);
      else byPlace.set(key, [home]);
      continue;
    }
    home.at = (home.at * home.weight + bar.at * weight) / (home.weight + weight);
    home.thick = (home.thick * home.weight + bar.thick * weight) / (home.weight + weight);
    home.weight += weight;
    home.from = Math.min(home.from, bar.from);
    home.to = Math.max(home.to, bar.to);
    home.bars.push(bar);
  }
  return axes;
}

/** The solid stretches of a line, each with what shows it: filled areas count before lines. */
function spansOf(bars: readonly Bar[], blur: number): Span[] {
  const cuts = [...new Set(bars.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  const spans: Span[] = [];
  for (let i = 1; i < cuts.length; i += 1) {
    const middle = (cuts[i - 1] + cuts[i]) / 2;
    const here = bars.filter(({ from, to }) => from < middle && to > middle);
    if (here.length === 0) continue;
    const made = here.some((bar) => bar.made === "fill") ? "fill" : here.some((bar) => bar.made === "pair") ? "pair" : "line";
    const last = spans[spans.length - 1];
    if (last && last.made === made && cuts[i - 1] - last.to < 0.03 + blur) last.to = cuts[i];
    else spans.push({ from: cuts[i - 1], to: cuts[i], made });
  }
  return spans;
}

export type Crossing = { from: number; to: number; piece: Bar; /** Where the middle lines meet, along both. */ s: number; q: number; sine: number };

/** Pieces of wall by their place, to find those that a line meets. */
export class Pieces {
  private readonly grid = new Grid<Bar>(1);

  constructor(
    private readonly ways: readonly Way[],
    bars: readonly Bar[],
    private readonly blur: number,
  ) {
    for (const bar of bars) this.grid.addLine(bar, placeOn(ways[bar.way], bar.from, bar.at), placeOn(ways[bar.way], bar.to, bar.at));
  }

  /** Where other pieces go through a line or end on it, up to `beyond` metres past its ends. */
  crossings(line: { way: number; at: number; thick: number; from: number; to: number }, beyond = 0.6): Crossing[] {
    const { ways, blur } = this;
    const way = ways[line.way];
    const near = new Set<Bar>();
    for (let s = line.from - beyond; ; s = Math.min(line.to + beyond, s + 1)) {
      for (const bar of this.grid.near(placeOn(way, s, line.at), 1)) near.add(bar);
      if (s >= line.to + beyond) break;
    }
    return [...near].flatMap((piece) => {
      const other = ways[piece.way];
      const sine = Math.abs(cross2(way.along, other.along));
      if (piece.way === line.way || sine < 0.2) return [];
      // Points on both middle lines: s along this one, q along the other one.
      const turn = dot2(way.along, other.across);
      const s = (piece.at - line.at * dot2(way.across, other.across)) / turn;
      const q = alongOf(other, placeOn(way, s, line.at));
      const reach = line.thick / 2 / sine + 0.07 + blur * 1.5;
      if (q < piece.from - reach || q > piece.to + reach) return [];
      const half = (piece.thick / 2 + (line.thick / 2) * Math.sqrt(1 - sine * sine)) / sine;
      return [{ from: s - half, to: s + half, piece, s, q, sine }];
    });
  }
}

type Judge = (spot: Spot, ends: { from: boolean; to: boolean }) => Sighting | null;

/** Tells what a gap in a wall is, or null when it is no part of that wall. */
export function judgeOf(evidence: Evidence, ways: readonly Way[]) {
  return (line: { way: number; at: number; thick: number; alone: boolean }, from: number, to: number, free: number, aside: boolean): Sighting | null => {
    const spot: Spot = { way: ways[line.way], at: line.at, thick: line.thick, from, to, more: line.alone ? 0.1 : 0 };
    const width = to - from;
    const seen = drawnAt(evidence, spot);
    if (seen) return seen;
    // Single lines also come from dimensions and furniture: only a gap between two loose ends is a passage there.
    if (line.alone && (aside || free < 2)) return null;
    const most = aside ? SIDE_PASSAGE : free === 2 ? WIDEST_PASSAGE : SIDE_PASSAGE;
    return free > 0 && width >= NARROWEST && width <= most ? { kind: "passage", from, to, bare: true } : null;
  };
}

/** A door belongs to one wall only. */
const use = (sightings: readonly Sighting[]) => sightings.forEach(({ swings }) => swings?.forEach((swing) => (swing.used = true)));

/** Whole walls from pieces. */
export function wallsOf(bars: readonly Bar[], evidence: Evidence): Wall[] {
  const { ways, blur } = evidence.ready;
  const judge = judgeOf(evidence, ways);
  const walls: Wall[] = [];
  const pieces = new Pieces(ways, bars, blur);
  for (const axis of axesOf(bars, blur)) {
    const crossings = pieces.crossings(axis);
    const coveredBy = (list: readonly Crossing[]) => list.map(({ from, to }) => [from - 0.035 - blur, to + 0.035 + blur] as [number, number]);
    const covered = coveredBy(crossings);
    const isFree = (s: number) => !covered.some(([from, to]) => s >= from && s <= to);
    const spans = spansOf(axis.bars, blur);
    // The post between two garage doors looks like a short wall across, but no other wall ends there.
    const isPost = ({ from, to, piece }: Crossing) => piece.to - piece.from < axis.thick + 0.03 + blur && spans.some((span) => from > span.from - 0.03 - blur && to < span.to + 0.03 + blur);
    const corners = coveredBy(crossings.filter((crossing) => !isPost(crossing)));
    const isWall = ({ from, to }: { from: number; to: number }) => to - from > axis.thick * 1.5;
    /** Whether a dashed line leads from one end of the wall to the next. Between two wings it is the edge of a roof, and between columns a beam. */
    const goesOver = (wall: Wall, from: number, next: (typeof spans)[number]): Sighting | null => {
      const width = next.from - from;
      if (axis.alone || width < NARROWEST || width > WIDEST_BRIDGED || !(wall.spans.some(isWall) || isWall(next))) return null;
      if (corners.some(([start, stop]) => [from, next.from].some((s) => s >= start && s <= stop))) return null;
      return isBridged(evidence, { way: ways[axis.way], at: axis.at, thick: axis.thick, from, to: next.from, more: 0 }) ? { kind: "passage", from, to: next.from } : null;
    };
    let wall: Wall | null = null;
    for (const span of spans) {
      const before = wall && wall.spans[wall.spans.length - 1];
      if (wall && before) {
        const gap = span.from - before.to;
        const whole = gap > 0.4 ? judge(axis, before.to, span.from, 0, false) ?? goesOver(wall, before.to, span) : null;
        const holes = whole || gap < 0.045 + blur ? [] : leftOf(before.to, span.from, covered).filter(([from, to]) => to - from > 0.06 + blur);
        const seen = whole ? [whole] : holes.map(([from, to]) => judge(axis, from, to, (from === before.to && isFree(from) ? 1 : 0) + (to === span.from && isFree(to) ? 1 : 0), false));
        if (seen.every((sighting) => sighting !== null)) {
          use(seen as Sighting[]);
          wall.gaps.push(...(seen as Sighting[]));
          wall.spans.push(span);
          wall.to = span.to;
          continue;
        }
      }
      wall = { way: axis.way, at: axis.at, thick: axis.thick, from: span.from, to: span.to, spans: [span], gaps: [], proof: 0, alone: axis.alone };
      walls.push(wall);
    }
  }
  const byWay = new Map<number, Bar[]>();
  for (const bar of bars) byWay.set(bar.way, byWay.get(bar.way) ?? []).get(bar.way)!.push(bar);
  for (const wall of walls) settle(wall, byWay.get(wall.way) ?? []);
  return withoutDoubles(walls);
}

/** The place and thickness of a wall from its own pieces only. */
function settle(wall: Wall, bars: readonly Bar[]) {
  let [weight, at, thick, proof] = [0, 0, 0, 0];
  for (const bar of bars) {
    if (Math.abs(bar.at - wall.at) > 0.06 || Math.abs(bar.thick - wall.thick) > 0.09) continue;
    const length = Math.min(bar.to, wall.to) - Math.max(bar.from, wall.from);
    if (length <= 0) continue;
    weight += length * bar.proof;
    at += bar.at * length * bar.proof;
    thick += bar.thick * length * bar.proof;
    proof += length * bar.proof;
  }
  if (weight > 0) [wall.at, wall.thick] = [at / weight, thick / weight];
  wall.proof = proof;
}

/** The part of a wall from one place to another. */
const partOf = (wall: Wall, from: number, to: number): Wall => ({
  ...wall,
  from,
  to,
  spans: wall.spans.filter((span) => span.from > from - 0.01 && span.to < to + 0.01),
  gaps: wall.gaps.filter((gap) => gap.from > from - 0.01 && gap.to < to + 0.01),
  proof: (wall.proof * (to - from)) / Math.max(0.01, wall.to - wall.from),
});

/** Of walls that lie on each other only the surer one stays, as long as both together. */
export function withoutDoubles(walls: Wall[]): Wall[] {
  const kept: Wall[] = [];
  const queue = [...walls].sort((one, two) => two.proof - one.proof);
  for (let i = 0; i < queue.length; i += 1) {
    const wall = queue[i];
    const twin = kept.find((other) => {
      if (other.way !== wall.way || Math.abs(other.at - wall.at) > (other.thick + wall.thick) * 0.42) return false;
      const shared = Math.min(other.to, wall.to) - Math.max(other.from, wall.from);
      return shared > 0.5 * (wall.to - wall.from) || (shared > 0.3 && Math.abs(other.at - wall.at) < 0.06);
    });
    if (!twin) {
      kept.push(wall);
      continue;
    }
    // What sticks out goes on as the same wall when it is on the same line.
    if (Math.abs(twin.at - wall.at) > 0.07) continue;
    const { from: first, to: last } = twin;
    for (const [start, stop] of leftOf(wall.from, wall.to, [[first, last]])) {
      const edge = start >= last ? last : first;
      const hole = wall.gaps.find(({ bare, from, to }) => bare && from < edge - 0.05 && to > edge + 0.05);
      if (hole) {
        // The surer wall ends in the open there: what comes after the hole is another wall.
        const [from, to] = edge === last ? [hole.to, wall.to] : [wall.from, hole.from];
        if (to - from > 0.1) queue.push(partOf(wall, from, to));
        continue;
      }
      twin.gaps.push(...wall.gaps.filter(({ from, to }) => from < stop && to > start && !(from < last - 0.05 && to > first + 0.05)));
      twin.spans.push(...wall.spans.flatMap(({ from, to, made }) => (Math.min(to, stop) - Math.max(from, start) > 1e-4 ? [{ from: Math.max(from, start), to: Math.min(to, stop), made }] : [])));
      twin.from = Math.min(twin.from, start);
      twin.to = Math.max(twin.to, stop);
    }
    twin.spans.sort((one, two) => one.from - two.from);
  }
  return kept;
}

/** A wall as a piece without breaks, for the others to end on. */
export const wholeBar = ({ way, at, from, to, thick, proof }: Wall): Bar => ({ way, at, from, to, thick, made: "pair", proof });

/** Is a thicker or thinner wall on the same line there already? Its faces are no glass. */
const goesOn = (other: Wall, { way, at, thick }: Wall, from: number, to: number) =>
  other.way === way && Math.abs(other.at - at) < (other.thick + thick) * 0.42 && Math.min(other.to, to) - Math.max(other.from, from) > (to - from) * 0.5;

/** Lets walls go on through a door or a window beside a corner, to the wall it ends on. */
export function reachAcross(walls: Wall[], evidence: Evidence) {
  const { ways, blur } = evidence.ready;
  const judge = judgeOf(evidence, ways);
  const pieces = new Pieces(ways, walls.map(wholeBar), blur);
  for (const wall of walls) {
    const crossings = pieces.crossings(wall, FAR + 0.6);
    const meets = (place: number) => crossings.some(({ from, to }) => place > from - 0.05 - blur && place < to + 0.05 + blur);
    // Only a wall that hangs on another one leaves a passage; a table in the middle of a room doesn't.
    const hangs = meets(wall.from) || meets(wall.to);
    for (const end of ["from", "to"] as const) {
      const place = wall[end];
      if (meets(place)) continue;
      const sign = end === "to" ? 1 : -1;
      const ahead = crossings.map(({ from, to }) => (end === "to" ? from : to)).filter((s) => (s - place) * sign > 0.2 && (s - place) * sign < FAR);
      if (ahead.length === 0) continue;
      const next = ahead.reduce((best, s) => ((s - place) * sign < (best - place) * sign ? s : best));
      const [from, to] = [Math.min(place, next), Math.max(place, next)];
      if (!wall.alone && walls.some((other) => other !== wall && goesOn(other, wall, from, to))) continue;
      const seen = judge(wall, from, to, hangs ? 1 : 0, true);
      // Too narrow to walk through: a short piece of wall that wasn't seen.
      if (!seen && hangs && !wall.alone && to - from < NARROWEST) {
        wall.spans.push({ from, to, made: wall.spans[end === "to" ? wall.spans.length - 1 : 0].made });
        wall.spans.sort((one, two) => one.from - two.from);
        wall[end] = next;
      }
      if (!seen || (!hangs && !seen.swings)) continue;
      use([seen]);
      wall.gaps.push({ ...seen, aside: end });
      wall[end] = next;
    }
  }
}
