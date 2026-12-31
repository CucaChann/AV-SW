/** Helps a pointer to exact places: corners, walls, square directions and the lines of the drawing. */
import { along, cross2, distance, distanceToSegment, dot2, inward, meetingPoint, minus, toward } from "../../plan/geometry";
import type { Point } from "../../plan/types";

export type Segment = readonly [Point, Point];

/** Finds the lines near a place without looking at all of them. */
export class LineIndex {
  private cells = new Map<string, number[]>();

  constructor(
    readonly lines: readonly Segment[],
    private readonly cell = 0.5,
  ) {
    lines.forEach(([a, b], i) => {
      const steps = Math.min(400, Math.ceil(distance(a, b) / cell) + 1);
      const seen = new Set<string>();
      for (let s = 0; s <= steps; s += 1) {
        const key = this.key(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps);
        if (seen.has(key)) continue;
        seen.add(key);
        const list = this.cells.get(key);
        if (list) list.push(i);
        else this.cells.set(key, [i]);
      }
    });
  }

  private key(x: number, z: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  }

  near(p: Point, reach: number): Segment[] {
    const found = new Set<number>();
    // A line can clip the corner of a cell between two of its steps: one cell more on each side.
    const wide = Math.ceil(reach / this.cell);
    for (let i = -wide; i <= wide; i += 1) for (let j = -wide; j <= wide; j += 1) for (const id of this.cells.get(this.key(p[0] + i * this.cell, p[1] + j * this.cell)) ?? []) found.add(id);
    return [...found].map((id) => this.lines[id]).filter(([a, b]) => distanceToSegment(a, b, p) <= reach);
  }
}

export type SnapTo = {
  corners: readonly Point[];
  /** Middle lines of walls. */
  walls: readonly Segment[];
  /** The drawing's own lines. */
  lines?: LineIndex | null;
  /** Places to be level or square with: the start of a wall, the far ends of the walls at a corner. */
  from?: readonly Point[];
  /** How far a thing may be away, metres. */
  reach: number;
  /** Lengths from `from` go up in steps of this. */
  step?: number;
};

export type Snapped = {
  at: Point;
  on: "corner" | "wall" | "line" | "square" | "free";
  /** Lines that show why. */
  guides: Segment[];
};

type Track = { p: Point; d: Point; rank: number; on: Snapped["on"]; guide?: Point; /** How far off it a place may be, metres. */ wide: number };

const DIRECTIONS: Point[] = [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]];
/** Walls are hardly ever built a few degrees off: a line this close to a direction gets it, however long it is. Sine of the angle. */
const SQUARE = Math.sin((4 * Math.PI) / 180);
/** Whoever types a length looks at the number and not at the line. */
const SQUARE_WHEN_TYPED = Math.cos((15 * Math.PI) / 180);
/** Walls are between these, metres. */
const WALL = [0.05, 0.6];

/** The middle between two lines of the drawing that run on both sides of a place, as the two faces of a wall do. */
export function betweenLines(p: Point, lines: LineIndex): { p: Point; d: Point; thickness: number } | null {
  const near = lines.near(p, WALL[1]).filter(([a, b]) => distance(a, b) > 0.15).sort((one, two) => distanceToSegment(...one, p) - distanceToSegment(...two, p)).slice(0, 12);
  let best: { p: Point; d: Point; thickness: number } | null = null;
  near.forEach(([a, b], i) => {
    const d = toward(a, b);
    const side = cross2(d, minus(p, a));
    for (const [c, e] of near.slice(i + 1)) {
      if (Math.abs(cross2(d, toward(c, e))) > 0.02) continue;
      const other = cross2(d, minus(p, c));
      const thickness = Math.abs(side - other);
      if (side * other > 0 || thickness < WALL[0] || thickness > WALL[1] || (best && best.thickness <= thickness)) continue;
      best = { p: along(p, inward(d), -(side + other) / 2), d, thickness };
    }
  });
  return best;
}

/** How thick the wall is that the drawing shows between two places; null when it shows none there. */
export function thicknessAlong(lines: LineIndex, a: Point, b: Point): number | null {
  const d = toward(a, b);
  const found = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((share) => {
    const pair = betweenLines(along(a, d, distance(a, b) * share), lines);
    return pair && Math.abs(cross2(pair.d, d)) < 0.03 && Math.abs(cross2(d, minus(pair.p, a))) < 0.04 ? [pair.thickness] : [];
  }).sort((one, two) => one - two);
  // Doors and windows interrupt a wall, but what is there has to agree.
  return found.length >= 2 && found[found.length - 1] - found[0] < 0.02 ? found[Math.floor(found.length / 2)] : null;
}

export function snap(p: Point, { corners, walls, lines, from = [], reach, step }: SnapTo): Snapped {
  const nearest = corners.reduce<Point | null>((best, corner) => (distance(corner, p) < (best ? distance(best, p) : reach) ? corner : best), null);
  if (nearest) return { at: nearest, on: "corner", guides: [] };

  const tracks: Track[] = [];
  const off = (track: Pick<Track, "p" | "d">) => Math.abs(cross2(track.d, minus(p, track.p)));
  const add = (track: Omit<Track, "wide">, wide = reach) => {
    if (off(track) <= wide) tracks.push({ ...track, wide });
  };
  for (const start of from) DIRECTIONS.forEach((d, i) => add({ p: start, d, rank: i < 2 ? 0 : 1.2, on: "square", guide: start }, i < 2 ? Math.max(reach, distance(start, p) * SQUARE) : reach));
  const here = walls.filter(([a, b]) => distanceToSegment(a, b, p) <= reach).map(([a, b]) => ({ p: a, d: toward(a, b) }));
  for (const wall of here) add({ ...wall, rank: 0.2, on: "wall" });
  if (lines) {
    const middle = betweenLines(p, lines);
    // What is drawn beside a wall that is there, its faces or the bed next to it, would leave a gap between the two.
    const rankOf = (d: Point, rank: number) => (here.some((wall) => Math.abs(cross2(wall.d, d)) < 0.05) ? 1.6 : rank);
    if (middle && Math.abs(cross2(middle.d, minus(p, middle.p))) <= Math.max(reach, middle.thickness / 2)) tracks.push({ p: middle.p, d: middle.d, rank: rankOf(middle.d, 0.4), on: "line", wide: reach });
    for (const [a, b] of lines.near(p, reach)) if (distance(a, b) > 0.1) add({ p: a, d: toward(a, b), rank: rankOf(toward(a, b), middle ? 1.6 : 0.8), on: "line" });
  }
  for (const corner of corners) for (const d of DIRECTIONS.slice(0, 2)) add({ p: corner, d, rank: 1, on: "square", guide: corner });

  // What is farther away than usual comes after all that is near.
  const away = (track: Track) => (off(track) <= reach ? off(track) / reach : 1 + off(track) / track.wide);
  const best = tracks.sort((one, two) => one.rank + away(one) - (two.rank + away(two))).slice(0, 10);
  const guidesOf = (at: Point, used: Track[]) => used.flatMap(({ guide }): Segment[] => (guide && distance(guide, at) > 1e-6 && !from.includes(guide) ? [[guide, at]] : []));
  const [first] = best;
  if (!first) return { at: p, on: "free", guides: [] };
  let crossing: { at: Point; used: [Track, Track]; score: number } | null = null;
  best.forEach((one, i) => {
    for (const two of best.slice(i + 1)) {
      if (Math.abs(cross2(one.d, two.d)) < 0.2) continue;
      const at = meetingPoint(one.p, one.d, two.p, two.d);
      if (!at || distance(at, p) > Math.max(one.wide, two.wide) * 1.5) continue;
      const score = one.rank + two.rank + distance(at, p) / reach;
      if (!crossing || score < crossing.score) crossing = { at, used: [one, two], score };
    }
  });
  if (crossing) {
    const { at, used } = crossing as { at: Point; used: [Track, Track] };
    const on = used.find((track) => track.on === "wall") ?? used.find((track) => track.on === "line") ?? used[0];
    return { at, on: on.on, guides: guidesOf(at, used) };
  }
  let at = along(first.p, first.d, dot2(minus(p, first.p), first.d));
  // Whole inches or centimetres where nothing else tells the length.
  const start = from.find((item) => item === first.guide);
  if (start && step) at = along(start, first.d, Math.round(dot2(minus(at, start), first.d) / step) * step);
  return { at, on: first.on, guides: guidesOf(at, [first]) };
}

/** The end of a line whose length is typed: nearly level, upright or halfway between becomes exactly that. */
export function squared(from: Point, to: Point): Point {
  const d = toward(from, to);
  const [best] = DIRECTIONS.map((one): Point => (dot2(one, d) < 0 ? [-one[0], -one[1]] : one)).sort((one, two) => dot2(two, d) - dot2(one, d));
  return dot2(best, d) >= SQUARE_WHEN_TYPED ? along(from, best, distance(from, to)) : to;
}

/** How far a wall has to move so that it is in line with something near: distances across it, from where it was. */
export function snapAcross(across: number, wanted: readonly number[], reach: number): number {
  const best = wanted.reduce<number | null>((near, value) => (Math.abs(value - across) <= Math.abs((near ?? Infinity) - across) ? value : near), null);
  return best !== null && Math.abs(best - across) <= reach ? best : across;
}

/** A door swing in the drawing: where its hinges are, and the middle of its arc. */
export type Swing = { center: Point; middle: Point };

/** Where the hinges of the door between two places in a wall are drawn, and to which side it opens. */
export function swingAt(swings: readonly Swing[], [a, b]: Segment, at: number, width: number): { hinge: "from" | "to"; opens: "left" | "right" } | null {
  const d = toward(a, b);
  const jambs = [along(a, d, at - width / 2), along(a, d, at + width / 2)];
  const near = swings
    .filter(({ center, middle }) => Math.abs(distance(center, middle) / width - 1) < 0.2)
    .flatMap(({ center, middle }) => jambs.map((jamb, i) => ({ i, middle, away: distance(jamb, center) })))
    .filter(({ away }) => away < width * 0.3)
    .sort((one, two) => one.away - two.away)[0];
  return near ? { hinge: near.i === 0 ? "from" : "to", opens: dot2(minus(near.middle, a), inward(d)) > 0 ? "right" : "left" } : null;
}

/** Wider doors have two leaves or slide, metres. */
const ONE_LEAF = 1.3;

/** The kind of door that is drawn in a gap: with one swing, with two, or a wide one without any. */
export function doorAt(swings: readonly Swing[], wall: Segment, at: number, width: number): { kind: "door" | "double-door" | "sliding-door"; hinge?: "from" | "to"; opens?: "left" | "right" } {
  const one = swingAt(swings, wall, at, width);
  if (one) return { kind: "door", ...one };
  const [left, right] = [-1, 1].map((side) => swingAt(swings, wall, at + (side * width) / 4, width / 2));
  if (left && right) return { kind: "double-door", hinge: "from", opens: left.opens };
  return { kind: width > ONE_LEAF ? "sliding-door" : "door" };
}

/** The opening that is drawn at a place in a wall: from the nearest line across the wall on one side to the one on the other. */
export function jambsAt(lines: LineIndex, [a, b]: Segment, at: number, thickness: number): { at: number; width: number } | null {
  const d = toward(a, b);
  const n = inward(d);
  let [before, behind] = [-Infinity, Infinity];
  for (const [p, q] of lines.near(along(a, d, at), 2.2)) {
    if (Math.abs(dot2(toward(p, q), d)) > 0.05) continue;
    const [low, high] = [p, q].map((end) => dot2(minus(end, a), n)).sort((x, y) => x - y);
    // It has to go through the wall, but not much farther: that would be another wall or a dimension.
    if (Math.min(high, thickness / 2) - Math.max(low, -thickness / 2) < thickness * 0.6 || high - low > thickness * 2 + 0.1) continue;
    const s = dot2(minus(p, a), d);
    if (s <= at) before = Math.max(before, s);
    else behind = Math.min(behind, s);
  }
  const width = behind - before;
  return width > 0.4 && width < 4.4 ? { at: (before + behind) / 2, width } : null;
}
