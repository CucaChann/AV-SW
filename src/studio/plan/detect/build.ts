/** Makes a plan of the walls that were found: which of them belong to the building, where they meet, what is in them. */
import { boundsOf, cross2, distance, dot2, meetingPoint, minus, toward, type Bounds } from "../geometry";
import type { Bar } from "./bars";
import { Grid } from "./grid";
import { alongOf, placeOn, type Way } from "./ready";
import { Pieces, wholeBar, type Wall } from "./walls";
import type { Point } from "../types";

export type Joined = Wall & { a: Point; b: Point; /** What each end meets: nothing, or other walls by their place in the list. */ meets: [number[], number[]] };

const END = ["from", "to"] as const;

/** Ends that go on in the end of another wall at a small angle, as round walls do piece by piece. By twice the number of the wall, plus 1 for its second end. */
function bendsOf(walls: readonly Wall[], ways: readonly Way[], blur: number) {
  const ends = walls.flatMap((wall, i) => END.map((end, side) => ({ i, side, wall, point: placeOn(ways[wall.way], wall[end], wall.at) })));
  const grid = new Grid<(typeof ends)[number]>(0.5);
  for (const end of ends) grid.addAt(end, end.point);
  const bends = new Map<number, { point: Point; other: number }>();
  for (const one of ends) {
    if (bends.has(one.i * 2 + one.side)) continue;
    const [d, p] = [ways[one.wall.way].along, one.point];
    let best: (typeof ends)[number] | null = null;
    let least = Math.max(0.09, one.wall.thick * 0.6) + blur * 1.5;
    for (const two of grid.near(p, least)) {
      const off = distance(p, two.point);
      const sine = Math.abs(cross2(d, ways[two.wall.way].along));
      if (two.i === one.i || two.wall.way === one.wall.way || off > least || sine > 0.45 || bends.has(two.i * 2 + two.side)) continue;
      // Going on, not folding back.
      const away = (end: typeof one) => (end.side === 0 ? ways[end.wall.way].along : ([-ways[end.wall.way].along[0], -ways[end.wall.way].along[1]] as Point));
      if (dot2(away(one), away(two)) > 0) continue;
      [best, least] = [two, off];
    }
    if (!best) continue;
    const e = ways[best.wall.way].along;
    const meeting = meetingPoint(p, d, best.point, e);
    const middle: Point = [(p[0] + best.point[0]) / 2, (p[1] + best.point[1]) / 2];
    const point = meeting && distance(meeting, middle) < 0.15 ? meeting : middle;
    bends.set(one.i * 2 + one.side, { point, other: best.i });
    bends.set(best.i * 2 + best.side, { point, other: one.i });
  }
  return bends;
}

/** Moves the ends of walls to where their middle lines meet those of others. */
export function joinEnds(walls: readonly Wall[], ways: readonly Way[], blur: number): Joined[] {
  const bars: Bar[] = walls.map(wholeBar);
  const index = new Map(bars.map((bar, i) => [bar, i]));
  const pieces = new Pieces(ways, bars, blur);
  const bends = bendsOf(walls, ways, blur);
  const joined = walls.map((wall, i): Joined => {
    const way = ways[wall.way];
    const crossings = pieces.crossings(wall);
    const ends = END.map((end, side) => {
      const bend = bends.get(i * 2 + side);
      if (bend) return { point: bend.point, meets: [bend.other] };
      const sign = end === "to" ? 1 : -1;
      const near = crossings.filter(({ from, to }) => wall[end] > from - 0.09 - blur * 1.5 && wall[end] < to + 0.09 + blur * 1.5);
      if (near.length === 0) return { point: placeOn(way, wall[end], wall.at), meets: [] as number[] };
      // Of several the farthest one it still touches: a wall goes on through what stands in front of the next one.
      const touched = near.filter(({ from, to }) => (sign > 0 ? from - wall[end] : wall[end] - to) < 0.05 + blur);
      const best = (touched.length > 0 ? touched : near).reduce((one, two) => {
        const [near1, near2] = [Math.abs(one.s - wall[end]), Math.abs(two.s - wall[end])];
        return (touched.length > 0 ? (two.s - one.s) * sign > 1e-6 : near2 < near1 - 1e-6) ? two : one;
      });
      // Never so far back that the wall turns around.
      const s = sign > 0 ? Math.max(best.s, wall.from + 0.02) : Math.min(best.s, wall.to - 0.02);
      return { point: placeOn(way, s, wall.at), meets: near.map(({ piece }) => index.get(piece)!) };
    });
    return { ...wall, a: ends[0].point, b: ends[1].point, meets: [ends[0].meets, ends[1].meets] };
  });
  // Walls that go on in nearly the same direction, thinner or a little aside, and the pieces of round walls.
  joined.forEach((one, i) => {
    END.forEach((_, end) => {
      if (one.meets[end].length > 0) return;
      const place = end === 0 ? one.a : one.b;
      for (let j = 0; j < joined.length; j += 1) {
        const two = joined[j];
        if (i === j) continue;
        const reach = Math.max(one.thick, two.thick) / 2 + 0.06 + blur;
        const other = distance(place, two.a) < reach ? 0 : distance(place, two.b) < reach ? 1 : null;
        if (other === null) continue;
        const [d, e] = [toward(one.a, one.b), toward(two.a, two.b)];
        if (Math.abs(cross2(d, e)) > 0.5) continue;
        const there = other === 0 ? two.a : two.b;
        if (one.way === two.way) {
          // Side by side at a step: one centimetre into each other, so that no gap stays.
          const sign = end === 0 ? -1 : 1;
          const s = alongOf(ways[one.way], there) + sign * 0.01;
          const point = placeOn(ways[one.way], s, one.at);
          if (end === 0) one.a = point;
          else one.b = point;
        } else {
          const middle: Point = [(place[0] + there[0]) / 2, (place[1] + there[1]) / 2];
          if (end === 0) one.a = middle;
          else one.b = middle;
          if (other === 0) two.a = middle;
          else two.b = middle;
          two.meets[other].push(i);
        }
        one.meets[end].push(j);
        break;
      }
    });
  });
  closeCorners(joined);
  return joined;
}

/** How far from the end of a wall its corner can be when the pieces at the corner weren't seen, metres. */
const LOST_CORNER = 0.6;
/** With more loose ends than this the drawing is no plan, and corners aren't looked for. */
const MOST_FREE = 400;

/** An end of a wall that meets nothing. */
type Free = { wall: Joined; i: number; end: 0 | 1; at: Point; /** Out of the wall. */ out: Point };

/** Where the middle lines of two such walls meet ahead of both, and how far that is in all. */
function cornerAhead(one: Free, two: Free): { point: Point; far: number } | null {
  if (one.i === two.i || distance(one.at, two.at) > LOST_CORNER * 1.8 || Math.abs(cross2(one.out, two.out)) < 0.3) return null;
  // Lines that stand for walls come among many that don't: they need more to go by.
  const { alone, meets } = one.wall;
  if (alone && meets[1 - one.end].length + two.wall.meets[1 - two.end].length < 2) return null;
  const point = meetingPoint(one.at, one.out, two.at, two.out);
  if (!point) return null;
  const ahead = [one, two].map(({ at, out }) => dot2(minus(point, at), out));
  const far = ahead[0] + ahead[1];
  return Math.min(...ahead) < -0.05 || Math.max(...ahead) > LOST_CORNER || far >= LOST_CORNER * (alone ? 0.6 : 2) ? null : { point, far };
}

/** Two walls that end in the open just before their middle lines meet have their corner there. */
function closeCorners(joined: readonly Joined[]) {
  const free = joined.flatMap((wall, i): Free[] => {
    if (wall.alone && distance(wall.a, wall.b) < 0.8) return [];
    const ends: Free[] = [{ wall, i, end: 0, at: wall.a, out: toward(wall.b, wall.a) }, { wall, i, end: 1, at: wall.b, out: toward(wall.a, wall.b) }];
    return ends.filter(({ end }) => wall.meets[end].length === 0);
  });
  if (free.length > MOST_FREE) return;
  const isFree = ({ wall, end }: Free) => wall.meets[end].length === 0;
  for (const one of free) {
    if (!isFree(one)) continue;
    let best: { two: Free; point: Point; far: number } | null = null;
    for (const two of free) {
      const corner = isFree(two) ? cornerAhead(one, two) : null;
      if (corner && (!best || corner.far < best.far)) best = { two, ...corner };
    }
    if (!best) continue;
    for (const [{ wall, end }, other] of [[one, best.two], [best.two, one]] as const) {
      wall[end === 0 ? "a" : "b"] = best.point;
      wall.meets[end].push(other.i);
    }
  }
}

export type Group = { walls: Joined[]; length: number; box: Bounds };

/** Walls that hang together, the largest group first. */
export function groupsOf(walls: readonly Joined[]): Group[] {
  const parent = walls.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  walls.forEach(({ meets }, i) => meets.flat().forEach((j) => (parent[root(i)] = root(j))));
  const groups = new Map<number, Joined[]>();
  walls.forEach((wall, i) => {
    const list = groups.get(root(i));
    if (list) list.push(wall);
    else groups.set(root(i), [wall]);
  });
  return [...groups.values()]
    .map((list) => ({ walls: list, length: list.reduce((sum, { a, b }) => sum + distance(a, b), 0), box: boundsOf(list.flatMap(({ a, b }) => [a, b])) }))
    .sort((one, two) => two.length - one.length);
}

export const apartBy = (one: Bounds, two: Bounds) => Math.max(one.left - two.right, two.left - one.right, one.top - two.bottom, two.top - one.bottom);
