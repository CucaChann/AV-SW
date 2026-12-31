/** Finds the walls, doors, windows and rooms in a drawing. */
import { along, boundsOf, depthInside, distance, distanceToSegment, dot2, inward, minus, signedArea, toward } from "../geometry";
import { toSheet } from "../lay";
import { OPENINGS } from "../openings";
import { outlineOf, type Area } from "../outline";
import { placeRooms, pointsOf, SMALLEST_ROOM, type PlacedRoom } from "../rooms";
import { tidyDraft } from "../tidy";
import type { Sheet } from "../read/types";
import type { OpeningKind, PlanDraft, PlanOpening, PlanWall, Point } from "../types";
import { barsOfFills, barsOfLines, barsOfPens, type Bar } from "./bars";
import { apartBy, groupsOf, joinEnds, type Group, type Joined } from "./build";
import { measuredLines } from "./dimensions";
import { gatherEvidence, swingAt, type Evidence, type Sighting } from "./evidence";
import { Grid } from "./grid";
import type { LayerSort } from "./layers";
import { withMarks } from "./marks";
import { isName, namesOf, withoutSizes } from "./names";
import { acrossOf, alongOf, makeReady, placeOn, type Ready, type Word } from "./ready";
import { lanesOf, markPatterns, runsOf, THICK_PEN, type Run } from "./runs";
import type { FindOptions, Found } from "./types";
import { Pieces, reachAcross, wallsOf, wholeBar, withoutDoubles, type Wall } from "./walls";
import { windowsIn } from "./windows";

/** Thickness of walls drawn as one line, outside and inside, metres. */
const ONE_LINE = { outside: 0.15, inside: 0.11 };
/** One way to read the drawing: what in it stands for walls. */
type Reading = { name: string; bars: Bar[]; /** Lines alone prove little: two lines or a filled area for each wall are believed first. */ trust: number; /** Only when the others leave everything in one room. */ spare?: boolean };

type Result = { walls: Joined[]; openings: Array<Sighting & { wall: Joined }>; others: Group[]; worth: number; draft: PlanDraft; rooms: PlacedRoom[]; /** Closed spaces too small for a room. */ nooks: Area[]; /** Openings in which nothing is drawn, by id. */ guessed: ReadonlySet<string>; /** Names too many for the rooms they are in. */ crowd: number };

/** `tell` hears what each reading of the drawing came to, for those who work on this. */
export function findPlan(sheet: Sheet, options: FindOptions, tell?: (line: string) => void): Found {
  const ready = makeReady(sheet, options, measuredLines(sheet, options.meters));
  const words = new Grid<Word>(1);
  for (const word of ready.words) words.addAt(word, word.at);

  const drawn = (sort: LayerSort) => sort !== "other";
  const all = runsOf(ready, drawn);
  markPatterns(all);
  // Also marks the leaves of doors, for the runs that follow.
  const evidence = gatherEvidence(ready, all);
  let best: Result | null = null;
  for (const reading of readingsOf(ready, all, words)) {
    if (reading.bars.length === 0 || (reading.spare && best && best.crowd === 0 && best.rooms.length > 1)) continue;
    const result = follow(reading, evidence);
    tell?.(`${reading.name} ${result.worth.toFixed(1)} walls ${result.walls.length} rooms ${result.rooms.length}`);
    if (!best || result.worth > best.worth * 1.02) best = result;
  }
  return finish(ready, best);
}

/** The heavy pens that draw a good part of the lines, the heaviest first; none when all lines are the same. */
function heavyPens(runs: readonly Run[]): number[] {
  const lengths = new Map<number, number>();
  let total = 0;
  for (const { parts } of runs) {
    for (const { pen, from, to } of parts) {
      const key = Math.round(pen * 1000);
      lengths.set(key, (lengths.get(key) ?? 0) + to - from);
      total += to - from;
    }
  }
  const pens = [...lengths].sort((one, two) => two[0] - one[0]);
  const lightest = pens[pens.length - 1]?.[0];
  const heavy: number[] = [];
  let sum = 0;
  for (const [pen, length] of pens) {
    if (pen === lightest || heavy.length === 3 || sum > total * 0.6) break;
    sum += length;
    if (sum > total * 0.12 && !heavy.some((other) => pen > other * 850)) heavy.push(pen / 1000);
  }
  return heavy;
}

function readingsOf(ready: Ready, all: readonly Run[], words: Grid<Word>): Reading[] {
  const isWallLayer = ready.strokes.some(({ sort }) => sort === "wall") || ready.shapes.some(({ sort }) => sort === "wall");
  const only = (sorts: LayerSort[], least = 0) => {
    const runs = runsOf(ready, (sort) => sorts.includes(sort), false, (pen) => pen >= least);
    markPatterns(runs);
    return runs;
  };
  const loose = only(["wall", "unknown"]);
  const fills = [...barsOfFills(ready, ({ sort }) => sort !== "other"), ...barsOfPens(loose, THICK_PEN)];
  const readings: Reading[] = [];
  if (isWallLayer) {
    const strict = only(["wall"]);
    const pairs = barsOfLines(strict, ready, words, heavyPens(strict)[0] ?? 0);
    readings.push({ name: "pairs on wall layers", bars: pairs, trust: 1.2 });
    if (!isPaired(pairs, strict)) readings.push({ name: "lines on wall layers", bars: singleBars(strict), trust: 0.8 });
  }
  readings.push({ name: "fills", bars: fills, trust: 1.05 });
  // What is cut through is drawn with the heaviest pen: walls, but no furniture, tiles or plaster.
  // The border of the sheet can be heavier still, but that is no two lines a wall's thickness apart.
  const pens = heavyPens(all);
  const cut = pens.map((pen) => ({ pen, bars: barsOfLines(only(["wall", "unknown"], pen * 0.75), ready, words, pen) }));
  const { pen: heavy, bars: cutBars } = cut.find(({ bars }) => total(bars) > LEAST_BUILDING) ?? cut[0] ?? { pen: 0, bars: [] };
  const pairs = barsOfLines(loose, ready, words, heavy);
  readings.push({ name: "pairs", bars: pairs, trust: 1 });
  if (fills.length > 0) readings.push({ name: "both", bars: [...fills, ...pairs], trust: 1 });
  if (heavy > 0) readings.push({ name: "heavy pairs", bars: cutBars, trust: 1.1 });
  if (!isWallLayer) {
    const spare = isPaired(pairs, loose);
    readings.push({ name: "lines", bars: singleBars(loose), trust: 0.5, spare });
    if (heavy > 0) readings.push({ name: "heavy lines", bars: singleBars(only(["wall", "unknown"], heavy * 0.75)), trust: 0.6, spare });
  }
  return readings;
}

const total = (list: ReadonlyArray<{ from: number; to: number }>) => list.reduce((sum, { from, to }) => sum + to - from, 0);
/** Whether most lines are one of two faces, so that no line stands for a wall alone. */
const isPaired = (pairs: readonly Bar[], runs: readonly Run[]) => total(pairs) * 2 > total(runs) * 0.6;

/** Every line a wall: for drawings that have only one line for each. */
function singleBars(runs: readonly Run[]): Bar[] {
  const long = runs.filter(({ pattern, edge, from, to }) => !pattern && !edge && to - from > 0.3);
  const beside = new Set<Run>();
  for (const { lane } of lanesOf(long, 4)) {
    lane.forEach((one, i) => {
      for (let j = i + 1; j < lane.length && lane[j].at - one.at < 0.42; j += 1) {
        const two = lane[j];
        if (two.at - one.at < 0.02) continue;
        const shared = Math.min(one.to, two.to) - Math.max(one.from, two.from);
        const [long1, long2] = [one.to - one.from, two.to - two.from];
        // Panes, frames and furniture run alongside something; walls drawn as one line stand alone.
        if (shared > long1 * 0.8 && long1 < long2 * 1.15) beside.add(one);
        if (shared > long2 * 0.8 && long2 < long1 * 1.15) beside.add(two);
      }
    });
  }
  return long.filter((run) => !beside.has(run)).map(({ way, at, from, to }) => ({ way, at, from, to, thick: 0.12, made: "line", proof: 0.6 }));
}

/** More pieces of wall than this no building has; the surest ones are used. */
const MOST_BARS = 2500;
const MOST_WALLS = 700;

function follow({ bars, trust }: Reading, evidence: Evidence): Result {
  const { ways, blur } = evidence.ready;
  if (bars.length === 0) return judge([], [], [], evidence);
  for (const swing of evidence.swings) swing.used = false;
  const strongest = bars.length > MOST_BARS ? [...bars].sort((one, two) => (two.to - two.from) * two.proof - (one.to - one.from) * one.proof).slice(0, MOST_BARS) : [...bars];
  evidence.isFace = facesOf(strongest);
  let walls = withoutLeaves(wallsOf(strongest, evidence));
  reachAcross(walls, evidence);
  walls = withoutLeaves(walls);
  walls = withoutDoubles(walls).filter(({ from, to, thick }) => to - from > Math.max(0.12, thick * 0.6));
  if (walls.length > MOST_WALLS) walls = walls.sort((one, two) => two.proof - one.proof).slice(0, MOST_WALLS);
  const groups = groupsOf(joinEnds(walls, ways, blur));
  if (groups.length === 0) return judge([], [], [], evidence);
  // Among single lines the frame of the sheet can be longer than the walls: the group that makes the most rooms is the building.
  const alone = bars.every(({ made }) => made === "line");
  const starts = alone ? groups.filter((group) => !groups.some((other) => other.length > group.length * 0.8 && isAround(group, other))).slice(0, 5) : [groups[0]];
  // So can the border of the sheet: what stands inside of it on its own is looked at too.
  for (let last: Group | undefined = groups[0]; last && !alone && starts.length < 4; ) {
    const around: Group = last;
    last = groups.find((group) => group.length > LEAST_BUILDING && isAround(around, group));
    if (last) starts.push(last);
  }
  const results = starts.map((main) => {
    const { kept, others } = belonging(main, groups.filter((group) => group !== main && !isAround(group, main)), alone);
    return settle(withoutLoose(kept, ways, blur, alone), others, evidence, alone);
  });
  const result = results.reduce((one, two) => (two.worth > one.worth ? two : one));
  return { ...result, worth: result.worth * trust };
}

/** Makes the plan, and again without what turned out to be furniture. */
function settle(walls: Wall[], others: Group[], evidence: Evidence, alone: boolean): Result {
  const { ways, blur } = evidence.ready;
  for (let round = 0; ; round += 1) {
    const all = joinEnds(walls, ways, blur);
    // Bits between two corners that lie together go first, or the others would end on them.
    const long = all.filter(({ a, b }) => distance(a, b) > 0.08);
    const joined = long.length < all.length ? joinEnds(long, ways, blur) : all;
    const pieces = new Pieces(ways, joined.map(wholeBar), blur);
    for (const swing of evidence.swings) swing.used = false;
    for (const wall of joined) for (const { swings } of wall.gaps) for (const swing of swings ?? []) swing.used = true;
    const openings = joined.flatMap((wall) => [...wall.gaps, ...windowsIn(wall, pieces, evidence), ...doorsIn(wall, pieces, evidence)].map((sighting) => ({ ...sighting, wall })));
    const result = judge(joined.filter(({ a, b }) => distance(a, b) > 0.08), openings, others, evidence);
    if (round === 3) return result;
    const better = withoutDoubtful(result, evidence, alone);
    if (!better) return result;
    walls = better;
  }
}

/** Spaces smaller than this that nobody can enter are furniture or a shaft, square metres. */
const NO_ROOM = 1.5;
/** Pillows on a bed, and the strip between a headboard or a counter and the wall behind it. */
const FURNITURE = { size: 0.6, deep: 0.65 };
/** Proof for a metre of wall: filled areas and lines on the layer of the walls have more than this, other lines less. */
const SURE = 1.25;

/**
 * The walls without those that only make spaces nobody can enter, and without
 * passages that part nothing. Null when all can stay.
 */
function withoutDoubtful({ walls, draft, rooms, nooks }: Result, { ready }: Evidence, alone: boolean): Wall[] | null {
  const names = ready.words.filter(({ text }) => isName(withoutSizes(text)));
  const places = new Map(draft.plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const byId = new Map(draft.plan.walls.map((wall) => [wall.id, wall]));
  const isIn = ({ area }: Pick<PlacedRoom, "area">, p: Point) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), p) > 0;
  const beside = (wallId: string, at: number): Point[] => {
    const wall = byId.get(wallId);
    const [a, b] = [places.get(wall?.from ?? ""), places.get(wall?.to ?? "")];
    if (!wall || !a || !b) return [];
    const d = toward(a, b);
    return [-1, 1].map((side) => along(along(a, d, at), inward(d), side * (wall.thickness / 2 + 0.12)));
  };
  const named = new Set(rooms.filter((room) => names.some(({ at }) => isIn(room, at))));
  const entered = new Set<PlacedRoom>();
  const spaces: Array<Pick<PlacedRoom, "area">> = [...rooms, ...nooks.map((area) => ({ area }))];
  // A window above a counter is no way in.
  for (const { wallId, at, kind } of draft.openings) if (kind !== "window") for (const p of beside(wallId, at)) for (const room of rooms) if (isIn(room, p)) entered.add(room);

  const drop = new Set<Joined>();
  const known = new Set<Area>([...named, ...entered].map(({ area }) => area));
  for (const { area } of spaces) {
    if (known.has(area)) continue;
    const { sides, size, holes } = area;
    const around = sides.reduce((sum, { a, b }) => sum + distance(a, b), 0);
    // The strip behind a counter is long, but as narrow as the counter is deep.
    const deep = around / 4 - Math.sqrt(Math.max(0, (around * around) / 16 - size));
    const slight = size < FURNITURE.size || deep < FURNITURE.deep;
    const tight = size < NO_ROOM || slight || (alone && size / (around / 2) < 0.8);
    if (!tight || holes.length > 0) continue;
    for (const side of sides) {
      for (const id of side.walls) {
        const wall = walls[Number(id.slice(5)) - 1];
        if (!wall || wall.gaps.length > 0 || distance(wall.a, wall.b) > distance(side.a, side.b) + 0.5) continue;
        // Filled areas and lines on the layer of the walls are walls, however little is behind them.
        if (!alone && wall.proof / Math.max(0.1, wall.to - wall.from) > (slight ? SURE : 0.7)) continue;
        // Not in the middle alone: another piece can end on it there.
        const inside = [0.5, 0.25, 0.75].some((part) => beside(id, distance(wall.a, wall.b) * part).every((p) => spaces.some((other) => isIn(other, p))));
        if (inside) drop.add(wall);
      }
    }
  }
  if (!alone) dropFurniture(walls, drop);
  let changed = drop.size > 0;
  const kept = walls.filter((wall) => !drop.has(wall)).map((wall): Wall => {
    const gaps = wall.gaps.filter((gap) => {
      if (!gap.aside || !gap.bare) return true;
      const at = Math.abs((gap.from + gap.to) / 2 - alongOf(ready.ways[wall.way], wall.a));
      const parted = beside(`wall-${walls.indexOf(wall) + 1}`, at).map((p) => rooms.find((room) => isIn(room, p)));
      const stays = parted[0] !== parted[1] && parted.every((room) => room && (named.has(room) || (names.length === 0 && gap.to - gap.from < DOOR_GAP.inside)));
      return stays;
    });
    if (gaps.length === wall.gaps.length) return wall;
    changed = true;
    const gone = wall.gaps.filter((gap) => !gaps.includes(gap));
    const from = gone.some(({ aside }) => aside === "from") ? Math.min(...wall.spans.map((span) => span.from)) : wall.from;
    const to = gone.some(({ aside }) => aside === "to") ? Math.max(...wall.spans.map((span) => span.to)) : wall.to;
    return { ...wall, gaps, from, to };
  });
  return changed ? kept : null;
}

/** Adds pieces that run along a wall and end in the open, and those that only stood on what is dropped. */
function dropFurniture(walls: readonly Joined[], drop: Set<Joined>) {
  const slight = walls.filter((wall) => wall.gaps.length === 0 && wall.proof / Math.max(0.1, wall.to - wall.from) <= SURE);
  // A wall alongside doesn't hold the end of a piece.
  const isBeside = (one: Joined, two: Joined) => one.way === two.way && Math.abs(one.at - two.at) > 0.05;
  const near = (wall: Joined, p: Point) => walls.filter((other) => other !== wall && !isBeside(wall, other) && distanceToSegment(other.a, other.b, p) < (other.thick + wall.thick) / 2 + 0.05);
  const ends = new Map(slight.map((wall) => [wall, [near(wall, wall.a), near(wall, wall.b)]]));
  for (const wall of slight) {
    const met = ends.get(wall) ?? [];
    // Nightstands on both sides hold a headboard no better than nothing does.
    const deepest = met.some((list) => list.length === 0) ? FURNITURE.deep : met.every((list) => list.every(({ a, b }) => distance(a, b) < 0.7)) ? 0.2 : 0;
    const behind = walls.some((other) => {
      if (other === wall || other.way !== wall.way || other.proof < wall.proof) return false;
      const space = Math.abs(other.at - wall.at) - (other.thick + wall.thick) / 2;
      return space > 0 && space < deepest && Math.min(other.to, wall.to) - Math.max(other.from, wall.from) > (wall.to - wall.from) * 0.8;
    });
    if (behind) drop.add(wall);
  }
  // A piece as thick as it is long that stands at a wall: a nightstand, a chest.
  for (const wall of slight) if (wall.thick > 0.3 && distance(wall.a, wall.b) < wall.thick * 1.2 && ends.get(wall)?.some((list) => list.length === 0)) drop.add(wall);
  for (let before = -1; before < drop.size; ) {
    before = drop.size;
    for (const wall of slight) {
      if (drop.has(wall)) continue;
      const states = (ends.get(wall) ?? []).map((list) => (list.length === 0 ? "free" : list.every((other) => drop.has(other)) ? "gone" : "held"));
      const length = distance(wall.a, wall.b);
      if (states.includes("gone") && length < (states.includes("held") ? 1.2 : 2.4)) drop.add(wall);
    }
  }
}

/** Tells whether a stretch of a line is the face of a wall that is sure enough. */
function facesOf(bars: readonly Bar[]): Evidence["isFace"] {
  const byWay = new Map<number, Bar[]>();
  for (const bar of bars) {
    if (bar.made === "line" || bar.proof <= 0.5) continue;
    const list = byWay.get(bar.way);
    if (list) list.push(bar);
    else byWay.set(bar.way, [bar]);
  }
  return (run, start, stop) => {
    let shared = 0;
    for (const { at, thick, from, to } of byWay.get(run.way) ?? []) if (Math.abs(Math.abs(run.at - at) - thick / 2) < 0.012) shared = Math.max(shared, Math.min(stop, to) - Math.max(start, from));
    return shared > (stop - start) * 0.5;
  };
}

/** Drops the open doors that were taken for walls. */
function withoutLeaves(walls: Wall[]) {
  const leaves = walls.flatMap(({ gaps }) => gaps.flatMap(({ leaves: own }) => own ?? []));
  return walls.filter((wall) => !leaves.some((leaf) => leaf.way === wall.way && Math.abs(leaf.at - wall.at) < 0.03 && wall.from > leaf.from - 0.05 && wall.to < leaf.to + 0.05));
}

/** Doors drawn on walls that run on behind them. */
function doorsIn(wall: Wall, pieces: Pieces, evidence: Evidence): Sighting[] {
  const { ways, blur } = evidence.ready;
  const way = ways[wall.way];
  const taken = new Set(wall.gaps.flatMap(({ swings }) => swings ?? []));
  const found: Sighting[] = [];
  for (const swing of evidence.swings) {
    if (swing.used || taken.has(swing)) continue;
    const s = alongOf(way, swing.hinge);
    if (s < wall.from - 0.1 || s > wall.to + 0.1) continue;
    const seen = swingAt(evidence, { way, at: wall.at, thick: wall.thick, from: s - swing.radius, to: s + swing.radius }, true);
    if (!seen || !seen.swings?.includes(swing) || seen.from < wall.from - 0.05 || seen.to > wall.to + 0.05) continue;
    if ([...wall.gaps, ...found].some(({ from, to }) => from < seen.to - 0.1 && to > seen.from + 0.1)) continue;
    for (const own of seen.swings ?? []) own.used = true;
    found.push(seen);
  }
  // An open leaf that stands on the wall, without a swing: the door is on the side with more room.
  const standing = evidence.leaves.flatMap(({ a, b }) => {
    if (Math.abs(dot2(toward(a, b), way.along)) > 0.2) return [];
    const [foot, tip] = Math.abs(acrossOf(way, a) - wall.at) < Math.abs(acrossOf(way, b) - wall.at) ? [a, b] : [b, a];
    const [s, off] = [alongOf(way, foot), acrossOf(way, foot) - wall.at];
    if (Math.abs(off) > wall.thick / 2 + 0.05 + blur || s < wall.from || s > wall.to) return [];
    return [{ s, length: distance(a, b), side: acrossOf(way, tip) > wall.at ? (1 as const) : (-1 as const) }];
  });
  if (standing.length === 0) return found;
  const stops = [wall.from, wall.to, ...pieces.crossings(wall).map((crossing) => crossing.s)];
  for (const { s, length, side } of standing) {
    const room = (sign: number) => Math.min(...stops.map((stop) => (stop - s) * sign).filter((step) => step > 0.02), Infinity);
    const sign = room(1) >= room(-1) ? 1 : -1;
    const [from, to] = sign > 0 ? [s, s + length] : [s - length, s];
    if (from < wall.from - 0.01 || to > wall.to + 0.01 || [...wall.gaps, ...found].some((other) => other.from < to + 0.1 && other.to > from - 0.1)) continue;
    found.push({ kind: "door", from, to, hinge: sign > 0 ? "from" : "to", side });
  }
  return found;
}

/** Strokes of large letters are as broad as thin walls, but not as long, metres. */
const LONGEST_STROKE = 1.2;
/** Less wall than this is no building, metres. */
const LEAST_BUILDING = 8;

/** Whether some walls run all around others without touching them, as the border of a sheet does. */
const isAround = ({ box: outer }: Group, { box: inner }: Group) => outer.left < inner.left - 0.4 && outer.right > inner.right + 0.4 && outer.top < inner.top - 0.4 && outer.bottom > inner.bottom + 0.4;

/** The walls of the largest building, and other groups that could be more buildings. */
function belonging(main: Group, rest: Group[], alone: boolean): { kept: Joined[]; others: Group[] } {
  const kept = [...main.walls];
  const others: Group[] = [];
  for (const group of rest) {
    const gap = apartBy(main.box, group.box);
    const proof = group.walls.reduce((sum, wall) => sum + wall.proof, 0) / Math.max(0.01, group.length);
    if (gap > 1.2) {
      if (group.length > LEAST_BUILDING) others.push(group);
    } else if (alone) {
      // Furniture is small, or closed all around; pieces of wall between openings end on both sides.
      const { left, right, top, bottom } = group.box;
      const inside = left > main.box.left - 0.3 && right < main.box.right + 0.3 && top > main.box.top - 0.3 && bottom < main.box.bottom + 0.3;
      if (inside && group.walls.length > 1 && Math.hypot(right - left, bottom - top) > 3.2 && group.walls.some(({ meets }) => meets.some((list) => list.length === 0))) kept.push(...group.walls);
    } else if (group.walls.some((wall) => wall.spans.some(({ made }) => made === "fill") && distance(wall.a, wall.b) > (wall.thick < 0.1 ? LONGEST_STROKE : 0.6))) kept.push(...group.walls);
    else if (group.length > 2.5 && proof > 0.6 && group.walls.length > 1 && group.walls.some(({ a, b }) => distance(a, b) > LONGEST_STROKE)) kept.push(...group.walls);
  }
  return { kept, others };
}

/** Drops short weak pieces that end in the open: they belong to furniture. */
function withoutLoose(joined: Joined[], ways: Ready["ways"], blur: number, alone: boolean): Wall[] {
  let walls: Wall[] = joined;
  for (let round = 0; round < 3; round += 1) {
    const now = joinEnds(walls, ways, blur);
    const next = now.filter(({ meets, a, b, proof, gaps }) => {
      const length = distance(a, b);
      const free = meets.filter((list) => list.length === 0).length;
      const sure = proof / Math.max(0.1, length);
      return free === 0 || gaps.length > 0 || length * sure > (alone || free === 2 ? 0.8 : 0.35);
    });
    if (next.length === now.length) break;
    walls = next;
  }
  return walls;
}

/** Widths of doors in gaps where nothing is drawn, metres. */
const DOOR_GAP = { least: 0.55, inside: 1.05, outside: 1.3 };

/** Wider gaps in outer walls are garage doors, metres. */
const WIDEST_GLASS = 4.5;

/**
 * Says what the gaps are in which nothing is drawn. Where no door at all is
 * drawn, narrow gaps are doors; gaps to the outside are windows when no window is.
 */
function nameGaps({ plan, openings }: PlanDraft, rooms: PlacedRoom[], bare: ReadonlySet<string>, blur: number): PlanOpening[] {
  const drawn = openings.filter(({ id }) => !bare.has(id));
  const doors = drawn.some(({ kind }) => kind === "door" || kind === "double-door");
  const glass = drawn.some(({ kind }) => kind === "window" || kind === "sliding-door");
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  return openings.map((opening) => {
    if (!bare.has(opening.id)) return opening;
    const wall = plan.walls.find(({ id }) => id === opening.wallId);
    const [a, b] = [places.get(wall?.from ?? ""), places.get(wall?.to ?? "")];
    if (!wall || !a || !b) return opening;
    const d = toward(a, b);
    const beside = [-1, 1].map((side) => along(along(a, d, opening.at), inward(d), side * (wall.thickness / 2 + 0.12)));
    const outside = beside.some((p) => !rooms.some(({ area }) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), p) > 0));
    const fits = opening.width >= DOOR_GAP.least && opening.width <= (outside ? DOOR_GAP.outside : DOOR_GAP.inside);
    // Thin lines get lost in pictures, those of the glass too.
    const isGlass = outside && (!glass || blur > 0.006) && opening.width < WIDEST_GLASS;
    const kind: OpeningKind = isGlass ? "window" : !doors && fits ? "door" : "passage";
    return kind === "passage" ? opening : { ...opening, kind, ...kindDefaults(kind), ...(kind === "door" ? { hinge: "from" as const, opens: "right" as const } : {}) };
  });
}

const kindDefaults = (kind: OpeningKind) => ({ sill: OPENINGS[kind].sill, head: OPENINGS[kind].head });

/** Makes the plan of a reading and tells how much sense it makes. */
/** More names than this in one room: walls between them were missed. */
const MOST_NAMES = 3;

/** The border of a sheet looks like a room around the whole building, but one without windows and doors to the outside. */
function isFrame({ area }: PlacedRoom, rooms: readonly PlacedRoom[], openings: readonly PlanOpening[], names: number) {
  if (names > 1 && rooms.length === 1 && openings.length === 0) return true;
  const inner = area.holes.map((hole) => pointsOf(hole).reverse());
  const inside = rooms.filter(({ room, area: other }) => other !== area && inner.some((hole) => depthInside(hole, [], [room.x, room.z]) > 0)).length;
  if (inside === 0) return false;
  const covered = inner.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0);
  const isLarge = covered > (area.size + covered) * 0.25;
  const outer = new Set(area.sides.flatMap(({ walls }) => walls));
  return openings.filter(({ wallId }) => outer.has(wallId)).length < 2 || (inside > 1 && isLarge);
}

function judge(walls: Joined[], openings: Array<Sighting & { wall: Joined }>, others: Group[], evidence: Evidence): Result {
  const { ways, words, blur } = evidence.ready;
  const ids = new Map(walls.map((wall, i) => [wall, `wall-${i + 1}`]));
  const corners: PlanDraft["plan"]["corners"] = [];
  const planWalls: PlanWall[] = walls.map((wall, i) => {
    corners.push({ id: `corner-${i * 2 + 1}`, x: wall.a[0], z: wall.a[1] }, { id: `corner-${i * 2 + 2}`, x: wall.b[0], z: wall.b[1] });
    return { id: ids.get(wall)!, from: `corner-${i * 2 + 1}`, to: `corner-${i * 2 + 2}`, thickness: wall.thick };
  });
  const seen = openings.filter(({ wall }) => ids.has(wall));
  const found = seen.map(({ wall, kind, from, to, hinge, side }, i): PlanOpening => {
    const d = toward(wall.a, wall.b);
    const at = dot2(minus(placeOn(ways[wall.way], (from + to) / 2, wall.at), wall.a), d);
    const turns = kind === "door" || kind === "double-door";
    return { id: `opening-${i + 1}`, wallId: ids.get(wall)!, kind, at, width: to - from, ...kindDefaults(kind), ...(turns && hinge ? { hinge } : {}), ...(turns && side ? { opens: side > 0 ? ("right" as const) : ("left" as const) } : {}) };
  });
  const tidied = tidyDraft({ plan: { corners, walls: planWalls, rooms: [] }, openings: found });
  const placed = placeRooms(tidied.plan, outlineOf(tidied.plan));
  const bare = new Set(seen.flatMap((sighting, i) => (sighting.bare ? [`opening-${i + 1}`] : [])));
  const named = { ...tidied, openings: nameGaps(tidied, placed.rooms, bare, blur) };
  const draft = { ...named, openings: withMarks(named, placed.rooms, words) };
  const loose = walls.reduce((sum, { meets }) => sum + meets.filter((list) => list.length === 0).length, 0);
  const names = words.filter(({ text }) => isName(withoutSizes(text)));
  const labels = placed.rooms.map((room) => namesOf(names.filter(({ at }) => isInRoom(room, at))).length);
  const crowd = labels.reduce((sum, many) => sum + Math.max(0, many - MOST_NAMES), 0);
  const frames = placed.rooms.filter((room, i) => isFrame(room, placed.rooms, draft.openings, labels[i])).length;
  const rated = -frames * 60 + placed.rooms.reduce((sum, { area }) => sum + (area.size < 1 ? -0.3 : Math.min(area.size, 30) ** 0.5), 0) + labels.filter((many) => many > 0).length * 1.5 - crowd * 1.5 - loose * 0.5;
  // Sure walls that enclose nothing yet are worth more than a bed that looks like a room.
  const proven = walls.reduce((sum, wall) => sum + (wall.alone ? 0 : distance(wall.a, wall.b)), 0);
  const box = boundsOf(walls.flatMap(({ a, b }) => [a, b]));
  const isSmall = Math.max(box.right - box.left, box.bottom - box.top) < LIKELY_SIZE.least;
  const worth = placed.rooms.length === 0 ? Math.min(2, proven * 0.04) : rated * (isSmall ? 0.1 : 1);
  return { walls, openings, others, worth: Math.max(0.001, worth), draft: { ...draft, plan: placed.plan }, rooms: placed.rooms, nooks: placed.outline.areas.filter(({ size }) => size < SMALLEST_ROOM), guessed: bare, crowd };
}

/** Below this a building is a detail or its scale is wrong, above it a campus. Longest side, metres. */
const LIKELY_SIZE = { least: 4, most: 120 };
const NOTHING = "No walls were found. Draw them over the picture, or try another page, part or size.";

const isInRoom = ({ area }: PlacedRoom, p: Point) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), p) > 0;
const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;

/** Walls drawn as one line get the thickness that walls usually have: more to the outside. */
function withThickness(plan: PlanDraft["plan"], rooms: PlacedRoom[]): PlanDraft["plan"] {
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  return {
    ...plan,
    walls: plan.walls.map((wall) => {
      const [a, b] = [places.get(wall.from), places.get(wall.to)];
      if (!a || !b) return wall;
      const [d, length] = [toward(a, b), distance(a, b)];
      const isOpen = (side: number) => [0.2, 0.5, 0.8].every((part) => !rooms.some((room) => isInRoom(room, along(along(a, d, length * part), inward(d), side * 0.2))));
      return { ...wall, thickness: rooms.length > 0 && (isOpen(-1) || isOpen(1)) ? ONE_LINE.outside : ONE_LINE.inside };
    }),
  };
}

/** Says where walls end in the open: "2 walls end in the open near Kitchen." */
function looseNotes({ corners, walls }: PlanDraft["plan"], rooms: PlacedRoom[]): string[] {
  const ends = new Map<string, number>();
  for (const { from, to } of walls) for (const id of [from, to]) ends.set(id, (ends.get(id) ?? 0) + 1);
  const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const near = new Map<string, number>();
  for (const [id, uses] of ends) {
    const p = places.get(id);
    if (uses > 1 || !p) continue;
    const touches = walls.some((wall) => {
      const [a, b] = [places.get(wall.from), places.get(wall.to)];
      return wall.from !== id && wall.to !== id && a && b && distanceToSegment(a, b, p) < wall.thickness / 2 + 0.02;
    });
    if (touches) continue;
    const depths = rooms.map((room) => ({ name: room.room.name, depth: depthInside(pointsOf(room.area.sides), room.area.holes.map(pointsOf), p) })).sort((one, two) => two.depth - one.depth);
    const name = depths[0] && depths[0].depth > -1.5 ? depths[0].name : "";
    near.set(name, (near.get(name) ?? 0) + 1);
  }
  const all = [...near.values()].reduce((sum, many) => sum + many, 0);
  if (near.size > 3) return [`${count(all, "wall ends", "walls end")} in the open. Check that no wall is missing there.`];
  return [...near].map(([name, many]) => `${count(many, "wall ends", "walls end")} in the open${name ? ` near ${name}` : ""}.`);
}

function finish(ready: Ready, best: Result | null): Found {
  if (!best || best.walls.length === 0) return { draft: { plan: { corners: [], walls: [], rooms: [] }, openings: [] }, laid: ready.laid, notes: [NOTHING] };
  const alone = best.walls.every(({ spans }) => spans.every(({ made }) => made === "line"));
  let [{ plan }, placed] = [best.draft, best.rooms];
  if (alone) {
    const again = placeRooms(withThickness(plan, placed));
    [plan, placed] = [again.plan, again.rooms];
  }
  const { openings } = best.draft;
  const notes: string[] = [];
  const box = boundsOf(plan.corners.map(({ x, z }) => [x, z] as Point));
  const middle: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  const round = (value: number) => Math.round(value * 10000) / 10000;

  const entered = new Set<PlacedRoom>();
  for (const opening of openings) for (const p of besideOpening(plan, opening)) for (const room of placed) if (isInRoom(room, p)) entered.add(room);
  let [shafts, numbered] = [0, 0];
  const named = placed.map((one, i): PlacedRoom => {
    const { room, area } = one;
    const names = namesOf(ready.words.filter(({ at }) => isInRoom(one, at)));
    const shaft = names.length === 0 && !entered.has(one) && area.size < NO_ROOM;
    if (names.length > 1) notes.push(`${listOf(names)} are one open space. Draw a dividing line to tell them apart.`);
    const plain = shaft ? `Shaft${(shafts += 1) > 1 ? ` ${shafts}` : ""}` : `Room ${(numbered += 1)}`;
    const name = names.length > 0 ? names.map((text, j) => (j === 0 ? text : lowered(text))).join(", ") : plain;
    return { area, room: { ...room, id: `room-${i + 1}`, name, ...(shaft ? { shaft: true } : {}) } };
  });

  const size = Math.max(box.right - box.left, box.bottom - box.top);
  if (size < LIKELY_SIZE.least || size > LIKELY_SIZE.most) notes.unshift(`The building would be ${size < 10 ? size.toFixed(1) : Math.round(size)} m long. Check the scale of the drawing.`);
  if (best.others.some(({ length }) => length > best.walls.reduce((sum, { a, b }) => sum + distance(a, b), 0) * 0.35)) notes.unshift("There is more than one plan in this drawing. The largest one was used. To use another one, go back and put a frame around it.");
  if (alone) notes.push("The walls are drawn as single lines, so their thickness is a guess.");
  const guessed = openings.filter(({ id }) => best.guessed.has(id));
  const guesses = (kind: OpeningKind) => guessed.filter((opening) => opening.kind === kind).length;
  if (guesses("door") > 0) notes.push(`${count(guesses("door"), "gap in the walls was", "gaps in the walls were")} taken for ${guesses("door") === 1 ? "a door" : "doors"}: no door is drawn there.`);
  if (guesses("window") > 0) notes.push(`${count(guesses("window"), "gap in the outer walls was", "gaps in the outer walls were")} taken for ${guesses("window") === 1 ? "a window" : "windows"}: no glass is drawn there.`);
  if (placed.length === 0) notes.push("No closed rooms were found. Check that the walls meet.");
  notes.push(...looseNotes(plan, named));

  return {
    draft: {
      plan: {
        ...plan,
        corners: plan.corners.map(({ id, x, z }) => ({ id, x: round(x - middle[0]), z: round(z - middle[1]) })),
        rooms: named.map(({ room }) => ({ ...room, x: round(room.x - middle[0]), z: round(room.z - middle[1]) })),
      },
      openings,
    },
    laid: { ...ready.laid, origin: toSheet(ready.laid)(middle) },
    notes,
  };
}

const lowered = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
const listOf = (names: readonly string[]) => names.map((text, i) => (i === 0 ? text : lowered(text))).reduce((all, text, i) => (i === names.length - 1 ? `${all} and ${text}` : `${all}, ${text}`));

/** The places just beside an opening, one on each side of its wall. */
function besideOpening({ corners, walls }: PlanDraft["plan"], { wallId, at }: Pick<PlanOpening, "wallId" | "at">): Point[] {
  const wall = walls.find(({ id }) => id === wallId);
  const [from, to] = [wall?.from, wall?.to].map((id) => corners.find((corner) => corner.id === id));
  if (!wall || !from || !to) return [];
  const a: Point = [from.x, from.z];
  const d = toward(a, [to.x, to.z]);
  return [-1, 1].map((side) => along(along(a, d, at), inward(d), side * (wall.thickness / 2 + 0.12)));
}
