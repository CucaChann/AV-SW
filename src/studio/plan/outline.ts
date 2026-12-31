/**
 * Finds the rooms that walls enclose. Each wall is a solid bar, and the rooms
 * are what the bars leave free. Working with the bars and not with their centre
 * lines, walls may cross, overlap or end on each other in any way, and rooms
 * get their real size between the wall faces.
 */
import { along, boundsOf, cross2, distance, dot2, inward, isInside, meetingPoint, minus, signedArea, toward, type Bounds } from "./geometry";
import type { FloorPlan, PlanWall, Point } from "./types";

/** Points closer than this are the same point, metres. */
const SAME = 2e-4;
/** How far beside a line to look for what is there. */
const PEEK = 5e-4;
/** Steps smaller than this come from rounding, not from a builder. */
const TINY = 0.004;
/** How far a side may bend and still be straight. */
const STRAIGHT = 0.001;
/** A sharp corner sticks out this many half thicknesses at most. */
const MITRE = 4;
/** Thinnest wall there can be. */
const THINNEST = 0.005;

/** A wall, or the piece that fills the outer corner where walls meet. Convex, with its area counted positive. */
export type Bar = { wallId: string; corners: Point[] };

/** One straight side of a room. The room is toward `inward` when going from `a` to `b`. */
export type Side = {
  a: Point;
  b: Point;
  /** The walls behind it, in order; empty where the room is open to the next one. */
  walls: string[];
};

/** A space enclosed by walls and dividing lines. */
export type Area = {
  sides: Side[];
  /** Around what stands free inside: a chimney, a run of closets. */
  holes: Side[][];
  /** Square metres. */
  size: number;
};

export type PlanOutline = {
  areas: Area[];
  /** Around the building, and around courtyards nothing divides from the outside. */
  outside: Side[][];
  bars: Bar[];
};

type End = { wall: PlanWall; direction: Point; half: number };

/** The walls as solid bars, with the outer corners filled where they meet. */
export function wallBars({ corners, walls }: Pick<FloorPlan, "corners" | "walls">): Bar[] {
  const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const bars: Bar[] = [];
  const pool = new Pool();
  const meeting = new Map<number, End[]>();
  for (const wall of walls) {
    const a = places.get(wall.from);
    const b = places.get(wall.to);
    if (!a || !b || wall.open || distance(a, b) < SAME) continue;
    const half = Math.max(THINNEST, wall.thickness) / 2;
    const d = toward(a, b);
    const side = inward(d);
    bars.push({ wallId: wall.id, corners: [along(a, side, -half), along(b, side, -half), along(b, side, half), along(a, side, half)] });
    for (const [place, direction] of [[a, d], [b, [-d[0], -d[1]]]] as Array<[Point, Point]>) {
      const key = pool.at(place);
      meeting.set(key, [...(meeting.get(key) ?? []), { wall, direction, half }]);
    }
  }
  for (const [key, ends] of meeting) if (ends.length > 1) bars.push(...cornerPieces(pool.points[key], ends));
  return bars;
}

/** Fills the wedge on the outside of each turn, out to where the wall faces meet. */
function cornerPieces(corner: Point, ends: End[]): Bar[] {
  const angle = ({ direction }: End) => Math.atan2(direction[1], direction[0]);
  const around = [...ends].sort((a, b) => angle(a) - angle(b));
  return around.flatMap((end, i) => {
    const next = around[(i + 1) % around.length];
    const gap = (angle(next) - angle(end) + Math.PI * 2) % (Math.PI * 2);
    if (gap < Math.PI + 1e-3) return [];
    const a = along(corner, inward(end.direction), end.half);
    const b = along(corner, inward(next.direction), -next.half);
    const tip = meetingPoint(a, end.direction, b, next.direction);
    const behind = tip && dot2(minus(tip, a), end.direction) <= SAME && dot2(minus(tip, b), next.direction) <= SAME;
    const pointed = behind && distance(tip, corner) <= MITRE * Math.max(end.half, next.half);
    const corners = pointed ? [corner, a, tip, b] : [corner, a, b];
    return signedArea(corners) > 1e-7 ? [{ wallId: end.wall.id, corners }] : [];
  });
}

/** Gives points that are practically the same one number. */
class Pool {
  readonly points: Point[] = [];
  private cells = new Map<string, number[]>();

  at(p: Point): number {
    const [cx, cz] = [Math.round(p[0] * 100), Math.round(p[1] * 100)];
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (const id of this.cells.get(`${cx + i},${cz + j}`) ?? []) if (distance(this.points[id], p) <= SAME) return id;
      }
    }
    const id = this.points.push([p[0], p[1]]) - 1;
    const key = `${cx},${cz}`;
    this.cells.set(key, [...(this.cells.get(key) ?? []), id]);
    return id;
  }
}

/** Tells whether a place is inside a wall. */
class Solids {
  private cells = new Map<string, Bar[]>();

  constructor(bars: Bar[]) {
    for (const bar of bars) {
      const { left, right, top, bottom } = boundsOf(bar.corners);
      for (let i = Math.floor(left); i <= Math.floor(right); i += 1) {
        for (let j = Math.floor(top); j <= Math.floor(bottom); j += 1) {
          const key = `${i},${j}`;
          const cell = this.cells.get(key);
          if (cell) cell.push(bar);
          else this.cells.set(key, [bar]);
        }
      }
    }
  }

  has(p: Point) {
    const cell = this.cells.get(`${Math.floor(p[0])},${Math.floor(p[1])}`);
    // Hairline gaps between two walls side by side count as wall.
    return cell?.some(({ corners }) => corners.every((a, i) => cross2(toward(a, corners[(i + 1) % corners.length]), minus(p, a)) >= -SAME / 2)) ?? false;
  }
}

type Line = { a: number; b: number; wallId: string | null; box: Bounds };
/** A stretch between two crossings, walked with free space toward `inward`. */
type Step = { a: number; b: number; walls: string[]; used: boolean };

const apart = (one: Bounds, two: Bounds) =>
  one.right + SAME < two.left || two.right + SAME < one.left || one.bottom + SAME < two.top || two.bottom + SAME < one.top;

/** Every line, cut wherever it meets another one. */
function cutLines(pool: Pool, lines: Line[]): Map<string, { a: number; b: number; walls: Set<string>; open: boolean }> {
  const { points } = pool;
  const byLeft = [...lines].sort((one, two) => one.box.left - two.box.left);
  byLeft.forEach((one, i) => {
    for (let j = i + 1; j < byLeft.length && byLeft[j].box.left <= one.box.right + SAME; j += 1) {
      const two = byLeft[j];
      if (apart(one.box, two.box)) continue;
      const [p, q] = [points[one.a], points[two.a]];
      const [d, e] = [minus(points[one.b], p), minus(points[two.b], q)];
      const across = cross2(d, e);
      // Lines that run alongside meet at their ends, which are points already.
      if (Math.abs(across) < 1e-7 * Math.hypot(...d) * Math.hypot(...e)) continue;
      const s = cross2(minus(q, p), e) / across;
      const t = cross2(minus(q, p), d) / across;
      if (s > 0 && s < 1 && t > 0 && t < 1) pool.at(along(p, d, s));
    }
  });

  const order = points.map((_, id) => id).sort((one, two) => points[one][0] - points[two][0]);
  const lefts = order.map((id) => points[id][0]);
  const firstFrom = (x: number) => {
    let [low, high] = [0, lefts.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (lefts[middle] < x) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const pieces = new Map<string, { a: number; b: number; walls: Set<string>; open: boolean }>();
  for (const line of lines) {
    const [a, b] = [points[line.a], points[line.b]];
    const d = toward(a, b);
    const length = distance(a, b);
    const stops: Array<{ id: number; at: number }> = [];
    for (let i = firstFrom(line.box.left - SAME); i < order.length && lefts[i] <= line.box.right + SAME; i += 1) {
      const from = minus(points[order[i]], a);
      const at = dot2(from, d);
      if (Math.abs(cross2(d, from)) <= SAME && at >= -SAME && at <= length + SAME) stops.push({ id: order[i], at });
    }
    stops.sort((one, two) => one.at - two.at);
    for (let i = 1; i < stops.length; i += 1) {
      const [u, v] = [stops[i - 1].id, stops[i].id];
      if (u === v) continue;
      const key = u < v ? `${u},${v}` : `${v},${u}`;
      const piece = pieces.get(key) ?? { a: Math.min(u, v), b: Math.max(u, v), walls: new Set<string>(), open: true };
      if (line.wallId !== null) {
        piece.walls.add(line.wallId);
        piece.open = false;
      }
      pieces.set(key, piece);
    }
  }
  return pieces;
}

/** Walks around every free space, once along each of its edges. */
function walkAround(points: readonly Point[], steps: Step[]): Step[][] {
  const leaving = new Map<number, Step[]>();
  for (const step of steps) leaving.set(step.a, [...(leaving.get(step.a) ?? []), step]);
  const heading = (from: number, to: number) => Math.atan2(points[to][1] - points[from][1], points[to][0] - points[from][0]);
  const after = ({ a, b }: Step) => {
    const back = heading(b, a);
    let next: Step | null = null;
    let least = Infinity;
    for (const step of leaving.get(b) ?? []) {
      // Sweeping through the free space from where we came; turning right back is the last choice.
      const turn = (back - heading(b, step.b) + Math.PI * 4) % (Math.PI * 2) || Math.PI * 2;
      if (turn < least) [next, least] = [step, turn];
    }
    return next;
  };
  const loops: Step[][] = [];
  for (const first of steps) {
    const loop: Step[] = [];
    let step: Step | null = first;
    while (step && !step.used) {
      step.used = true;
      loop.push(step);
      step = after(step);
    }
    if (loop.length > 2 && step === first) loops.push(loop);
  }
  return loops;
}

/** Joins the steps of a loop into straight sides. */
function sidesOf(points: readonly Point[], loop: Step[]): Side[] {
  type Stretch = { points: Point[]; walls: string[]; open: boolean };
  let stretches: Stretch[] = loop.map(({ a, b, walls }) => ({ points: [points[a], points[b]], walls, open: walls.length === 0 }));
  const lengthOf = ({ points: p }: Stretch) => distance(p[0], p[p.length - 1]);
  // Rounding leaves steps of a millimetre where walls of nearly the same thickness follow each other.
  for (let i = 0; i < stretches.length && stretches.length > 3; ) {
    if (lengthOf(stretches[i]) >= TINY) {
      i += 1;
      continue;
    }
    const [tiny] = stretches.splice(i, 1);
    const middle: Point = [(tiny.points[0][0] + tiny.points[1][0]) / 2, (tiny.points[0][1] + tiny.points[1][1]) / 2];
    const before = stretches[(i + stretches.length - 1) % stretches.length];
    const behind = stretches[i % stretches.length];
    before.points[1] = middle;
    behind.points[0] = middle;
  }
  const joined = (one: Stretch, two: Stretch): Stretch | null => {
    if (one.open !== two.open) return null;
    const all = [...one.points, ...two.points.slice(1)];
    const [from, to] = [all[0], all[all.length - 1]];
    const d = toward(from, to);
    if (dot2(toward(from, one.points[one.points.length - 1]), toward(two.points[0], to)) <= 0) return null;
    if (all.some((p) => Math.abs(cross2(d, minus(p, from))) > STRAIGHT)) return null;
    return { points: all, walls: [...one.walls, ...two.walls.filter((id) => !one.walls.includes(id))], open: one.open };
  };
  // Begin at a real corner, so that no side is cut where the walk happened to start.
  const corner = stretches.findIndex((stretch, i) => !joined(stretches[(i + stretches.length - 1) % stretches.length], stretch));
  stretches = [...stretches.slice(Math.max(0, corner)), ...stretches.slice(0, Math.max(0, corner))];
  const sides: Stretch[] = [];
  for (const stretch of stretches) {
    const last = sides[sides.length - 1];
    const both = last && joined(last, stretch);
    if (both) sides[sides.length - 1] = both;
    else sides.push(stretch);
  }
  return sides.map(({ points: p, walls }) => ({ a: p[0], b: p[p.length - 1], walls }));
}

/** Drops dividing lines that lead nowhere: a room can't be divided by a line that stops halfway. */
function withoutLooseEnds<T extends { a: number; b: number; open: boolean }>(pieces: T[]): T[] {
  const kept = new Set(pieces);
  const at = new Map<number, Set<T>>();
  for (const piece of pieces) for (const end of [piece.a, piece.b]) at.set(end, (at.get(end) ?? new Set()).add(piece));
  const queue = pieces.filter(({ open }) => open);
  while (queue.length > 0) {
    const piece = queue.pop()!;
    if (!kept.has(piece) || [piece.a, piece.b].every((end) => at.get(end)!.size > 1)) continue;
    kept.delete(piece);
    for (const end of [piece.a, piece.b]) {
      const others = at.get(end)!;
      others.delete(piece);
      queue.push(...[...others].filter(({ open }) => open));
    }
  }
  return pieces.filter((piece) => kept.has(piece));
}

const corners = (sides: Side[]) => sides.map(({ a }) => a);

/** Everything the walls of a plan enclose. */
export function outlineOf(plan: Pick<FloorPlan, "corners" | "walls">): PlanOutline {
  const bars = wallBars(plan);
  const pool = new Pool();
  const lines: Line[] = [];
  const addLine = (p: Point, q: Point, wallId: string | null) => {
    const [a, b] = [pool.at(p), pool.at(q)];
    if (a !== b) lines.push({ a, b, wallId, box: boundsOf([pool.points[a], pool.points[b]]) });
  };
  for (const { wallId, corners: around } of bars) around.forEach((p, i) => addLine(p, around[(i + 1) % around.length], wallId));
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  for (const { open, from, to } of plan.walls) {
    const [a, b] = [places.get(from), places.get(to)];
    if (open && a && b) addLine(a, b, null);
  }

  const solids = new Solids(bars);
  const { points } = pool;
  const pieces: Array<{ a: number; b: number; walls: string[]; open: boolean; ahead: boolean; behind: boolean }> = [];
  for (const { a, b, walls, open } of cutLines(pool, lines).values()) {
    const [p, q] = [points[a], points[b]];
    const middle: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const side = inward(toward(p, q));
    const ahead = !solids.has(along(middle, side, PEEK));
    const behind = !solids.has(along(middle, side, -PEEK));
    // The face of a wall has free space on one side, a dividing line on both.
    if (open ? ahead && behind : ahead !== behind) pieces.push({ a, b, walls: [...walls], open, ahead, behind });
  }
  const steps = withoutLooseEnds(pieces).flatMap(({ a, b, walls, ahead, behind }): Step[] => [
    ...(ahead ? [{ a, b, walls, used: false }] : []),
    ...(behind ? [{ a: b, b: a, walls, used: false }] : []),
  ]);

  const areas: Area[] = [];
  const around: Side[][] = [];
  for (const loop of walkAround(points, steps)) {
    const sides = sidesOf(points, loop);
    const size = signedArea(corners(sides));
    if (size > 1e-4) areas.push({ sides, holes: [], size });
    else if (size < -1e-4) around.push(sides);
  }
  areas.sort((one, two) => one.size - two.size);
  const outside: Side[][] = [];
  for (const sides of around) {
    const { a, b } = sides[0];
    const beside = along([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], inward(toward(a, b)), PEEK);
    // The smallest space around it, since they come in order of size.
    const holder = areas.find((area) => isInside(corners(area.sides), beside));
    if (holder) holder.holes.push(sides);
    else outside.push(sides);
  }
  for (const area of areas) area.size += area.holes.reduce((sum, hole) => sum + signedArea(corners(hole)), 0);
  return { areas, outside, bars };
}
