/**
 * What a person changes in a plan. Every function gives a new draft, or the same
 * one when nothing is different. Openings keep their place in the building while
 * the ends of their wall move. A wall stays one piece however many others end on
 * its side; those have no corner in common with it and follow when it moves.
 */
import { newId } from "../model/operations";
import { along, boundsOf, cross2, distance, distanceToSegment, dot2, inward, meetingPoint, minus, toward } from "./geometry";
import { OPENINGS } from "./openings";
import { placeRooms } from "./rooms";
import { JAMB, NARROWEST, tidyDraft, turnedOpening, wallEnds } from "./tidy";
import type { FloorPlan, OpeningKind, PlanCorner, PlanDraft, PlanOpening, PlanRoom, PlanWall, Point } from "./types";

export const emptyDraft = (): PlanDraft => ({ plan: { corners: [], walls: [], rooms: [] }, openings: [] });

/** Metres. New walls get the size of wood studs with drywall on both sides, 4 1/2 inches. */
export const THICKNESS = { least: 0.02, most: 1, usual: 0.1143 };
/** Shorter walls can't be built or picked. */
export const SHORTEST_WALL = 0.05;
/** Walls that differ by less than 8 degrees run the same way: the sine of that. */
const ALONGSIDE = 0.14;
/** How far off its middle a wall still runs straight on, metres. */
const STRAIGHT = 0.002;

// Hundredths of a millimetre: enough for sixteenths of an inch, and no long tails in files.
const round = (value: number) => Math.round(value * 1e5) / 1e5 || 0;
const between = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

type Line = { wall: PlanWall; a: Point; b: Point; /** From `a` to `b`. */ d: Point };

function linesOf({ corners, walls }: FloorPlan): Line[] {
  const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  return walls.flatMap((wall) => {
    const [a, b] = [places.get(wall.from), places.get(wall.to)];
    return a && b ? [{ wall, a, b, d: toward(a, b) }] : [];
  });
}

const endsAt = ({ wall }: Line, corner: string) => wall.from === corner || wall.to === corner;
/** Whether a place is on a wall, so that what ends there ends on it. */
const carries = ({ wall, a, b }: Line, p: Point) => distanceToSegment(a, b, p) <= (wall.open ? 0 : wall.thickness / 2) + 0.01;

/** The same for a corner with these walls. One that a short wall joins to the end of the other doesn't rest on it, however near it is. */
const restsOn = (line: Line, { id, x, z }: PlanCorner, here: Line[]) => carries(line, [x, z]) && !here.some(({ wall }) => endsAt(line, wall.from === id ? wall.to : wall.from));

/** Compares plain data. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const [left, right] = [a, b] as Array<Record<string, unknown>>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => same(left[key], right[key]));
}

type Placed = ReturnType<typeof placeRooms>;
const placed = new WeakMap<FloorPlan, Placed>();

/** The rooms of a plan with the spaces they fill. Finding them takes a while, so they are kept with the plan. */
export function roomsOf(plan: FloorPlan): Placed {
  const known = placed.get(plan) ?? placeRooms(plan);
  placed.set(plan, known);
  placed.set(known.plan, known);
  return known;
}

/** Puts a changed draft in order and finds its rooms again. */
export function settle(before: PlanDraft, after: PlanDraft): PlanDraft {
  if (after === before) return before;
  const tidied = tidyDraft(after);
  // Doors and windows don't change the rooms.
  const plan = after.plan === before.plan && placed.has(after.plan) ? after.plan : roomsOf(tidied.plan).plan;
  const next = { plan, openings: spread(plan, tidied.openings) };
  return same(before, next) ? before : next;
}

/** Openings of one wall next to each other instead of over each other. What finds no room goes, the narrowest first. */
function spread(plan: FloorPlan, openings: PlanOpening[]): PlanOpening[] {
  const byWall = new Map<string, PlanOpening[]>();
  for (const opening of openings) byWall.set(opening.wallId, [...(byWall.get(opening.wallId) ?? []), opening]);
  const places = new Map<PlanOpening, number>();
  for (const [wallId, list] of byWall) {
    const ends = wallEnds({ plan }, plan.walls.find(({ id }) => id === wallId)!)!;
    const row = [...list].sort((one, two) => one.at - two.at);
    const [first, last] = [JAMB, distance(...ends) - JAMB];
    while (row.reduce((sum, { width }) => sum + width, 0) > last - first + 1e-9) row.splice(row.reduce((least, { width }, i) => (width < row[least].width ? i : least), 0), 1);
    let from = first;
    for (const opening of row) {
      places.set(opening, Math.max(opening.at, from + opening.width / 2));
      from = places.get(opening)! + opening.width / 2;
    }
    let to = last;
    for (const opening of row.reverse()) {
      places.set(opening, Math.min(places.get(opening)!, to - opening.width / 2));
      to = places.get(opening)! - opening.width / 2;
    }
  }
  return openings.flatMap((opening) => {
    const at = places.get(opening);
    return at === undefined ? [] : [Math.abs(at - opening.at) < 1e-9 ? opening : { ...opening, at }];
  });
}

/**
 * The draft with other walls, and corners in new places. Openings are put where
 * they were in the building, on the wall that has their id then.
 */
function rebuilt(draft: PlanDraft, plan: FloorPlan, places: ReadonlyMap<string, Point> = new Map()): PlanDraft {
  const corners = plan.corners.map((corner) => {
    const [x, z] = (places.get(corner.id) ?? [corner.x, corner.z]).map(round);
    return x === corner.x && z === corner.z ? corner : { ...corner, x, z };
  });
  const next = { ...plan, corners };
  const before = new Map(linesOf(draft.plan).map((line) => [line.wall.id, line]));
  const after = new Map(linesOf(next).map((line) => [line.wall.id, line]));
  const openings = draft.openings.map((opening) => {
    const [was, is] = [before.get(opening.wallId), after.get(opening.wallId)];
    if (!was || !is || (distance(was.a, is.a) === 0 && distance(was.b, is.b) === 0)) return opening;
    const moved = { ...opening, at: round(dot2(minus(along(was.a, was.d, opening.at), is.a), is.d)) };
    // One end went past the other: the door still opens to the same side of the building.
    return dot2(was.d, is.d) < 0 ? turnedOpening(moved) : moved;
  });
  return { plan: next, openings };
}

/* ------------------------------------------------------------- walls */

export type WallOptions = { thickness?: number; open?: boolean; /** Id for the new wall. */ id?: string };

/** The parts of a line that no wall runs along yet. A dividing line needs none where a wall is; a wall takes the place of a dividing line. */
function bare(plan: FloorPlan, a: Point, b: Point, open: boolean): Array<[Point, Point]> {
  const d = toward(a, b);
  const long = distance(a, b);
  const taken = linesOf(plan).flatMap((line): Array<[number, number]> => {
    if ((line.wall.open && !open) || Math.abs(dot2(line.d, inward(d))) > 0.01) return [];
    const near = [line.a, line.b].every((p) => Math.abs(dot2(minus(p, a), inward(d))) < 0.02);
    const [from, to] = [line.a, line.b].map((p) => dot2(minus(p, a), d)).sort((x, y) => x - y);
    return near && to > 0.02 && from < long - 0.02 ? [[from, to]] : [];
  }).sort((one, two) => one[0] - two[0]);
  const free: Array<[number, number]> = [];
  let at = 0;
  for (const [from, to] of taken) {
    if (from - at >= SHORTEST_WALL) free.push([at, from]);
    at = Math.max(at, to);
  }
  if (long - at >= SHORTEST_WALL) free.push([at, long]);
  return free.map(([from, to]) => [from === 0 ? a : along(a, d, from), to === long ? b : along(a, d, to)]);
}

/** Adds a wall or a dividing line. It may cross others and end on them; where a wall runs already, no second one is put. */
export function addWall(draft: PlanDraft, a: Point, b: Point, options: WallOptions = {}): PlanDraft {
  if (!(distance(a, b) >= SHORTEST_WALL)) return draft;
  return bare(draft.plan, a, b, options.open === true).reduce((next, [from, to], i) => withNewWall(next, from, to, i === 0 ? options : { ...options, id: undefined }), draft);
}

function withNewWall(draft: PlanDraft, a: Point, b: Point, { thickness = THICKNESS.usual, open, id = newId("wall") }: WallOptions): PlanDraft {
  const { plan } = draft;
  const corner = ([x, z]: Point): PlanCorner => plan.corners.find((item) => distance([item.x, item.z], [x, z]) < 0.005) ?? { id: newId("corner"), x: round(x), z: round(z) };
  const [from, to] = [corner(a), corner(b)];
  const wall: PlanWall = { id, from: from.id, to: to.id, thickness: open ? 0 : between(thickness, THICKNESS.least, THICKNESS.most), ...(open ? { open } : {}) };
  const corners = [...plan.corners, ...[from, to].filter((item) => !plan.corners.includes(item))];
  return settle(draft, { ...draft, plan: { ...plan, corners, walls: [...plan.walls, wall] } });
}

/** Removes a wall with the openings in it. */
export const removeWall = (draft: PlanDraft, id: string): PlanDraft => removeAll(draft, new Set([id]));

/** Removes walls, with the openings in them, and other openings. */
export function removeAll(draft: PlanDraft, ids: ReadonlySet<string>): PlanDraft {
  const [walls, openings] = [draft.plan.walls.filter(({ id }) => !ids.has(id)), draft.openings.filter(({ id }) => !ids.has(id))];
  if (walls.length === draft.plan.walls.length) return openings.length === draft.openings.length ? draft : { ...draft, openings };
  return settle(draft, { plan: { ...draft.plan, walls }, openings });
}

/** Changes the thickness, or makes a wall a dividing line and back. */
export function setWall(draft: PlanDraft, id: string, { thickness, open }: { thickness?: number; open?: boolean }): PlanDraft {
  const walls = draft.plan.walls.map((wall) => {
    if (wall.id !== id) return wall;
    const { open: was, ...rest } = wall;
    const isOpen = open ?? was ?? false;
    const wide = thickness ?? wall.thickness;
    return { ...rest, thickness: isOpen ? wide : between(wide || THICKNESS.usual, THICKNESS.least, THICKNESS.most), ...(isOpen ? { open: true } : {}) };
  });
  return settle(draft, { ...draft, plan: { ...draft.plan, walls } });
}

/**
 * Changes for while something is being dragged. They are quick, because the
 * rooms and the order of things stay as they were: `settle` puts that right.
 */
export const loose = { moveCorner: withCorner, moveWall: withWall };

/** Moves a corner with the walls on it. Walls that end on one of those stay on it. */
export const moveCorner = (draft: PlanDraft, id: string, to: Point): PlanDraft => settle(draft, withCorner(draft, id, to));

function withCorner(draft: PlanDraft, id: string, to: Point): PlanDraft {
  const { plan } = draft;
  const lines = linesOf(plan);
  const here = lines.filter((line) => endsAt(line, id));
  if (here.length === 0) return draft;
  const places = new Map<string, Point>([[id, to]]);
  for (const line of here) {
    const [a, b] = line.wall.from === id ? [to, line.b] : [line.a, to];
    for (const corner of plan.corners) {
      const p: Point = [corner.x, corner.z];
      const others = lines.filter((other) => endsAt(other, corner.id));
      if (others.includes(line) || !restsOn(line, corner, others)) continue;
      // What runs beside the wall stays as it is: it would become crooked.
      const n = inward(line.d);
      const guide = others.every(({ d }) => Math.abs(dot2(d, n)) > ALONGSIDE) ? steepest(others, n) : undefined;
      const next = guide && meetingPoint(a, minus(b, a), p, guide.d);
      if (next && distanceToSegment(a, b, next) < 1e-6) places.set(corner.id, next);
    }
  }
  return rebuilt(draft, plan, places);
}

/** Of several walls, the one that comes closest to running in the direction `n`; none when all run across it. */
function steepest(lines: Line[], n: Point): Line | undefined {
  const steep = ({ d }: Line) => Math.abs(dot2(d, n));
  return lines.filter((line) => steep(line) > ALONGSIDE).sort((one, two) => steep(two) - steep(one))[0];
}

/**
 * Moves a wall sideways, metres toward `inward` of its direction. The walls it
 * meets get longer or shorter and stay straight. Where another wall goes on in
 * the same line, a step comes in between.
 */
export const moveWall = (draft: PlanDraft, id: string, across: number): PlanDraft => settle(draft, withWall(draft, id, across));

function withWall(draft: PlanDraft, id: string, across: number): PlanDraft {
  const line = linesOf(draft.plan).find(({ wall }) => wall.id === id);
  return line && across ? shifted(draft, new Set([id]), along([0, 0], inward(line.d), across)) : draft;
}

/** Moves walls that run the same way by a distance across them. */
function shifted(draft: PlanDraft, ids: ReadonlySet<string>, by: Point): PlanDraft {
  const { plan } = draft;
  const far = Math.hypot(...by);
  if (far === 0) return draft;
  const n: Point = [by[0] / far, by[1] / far];
  const lines = linesOf(plan);
  const moving = lines.filter(({ wall }) => ids.has(wall.id));
  const staying = lines.filter(({ wall }) => !ids.has(wall.id));
  /** Along a wall that stays straight, as far as the others move. */
  const slide = (p: Point, { d }: Line) => along(p, d, far / dot2(d, n));
  const places = new Map<string, Point>();
  const corners: PlanCorner[] = [];
  const steps: PlanWall[] = [];
  const ends = new Map<string, { from?: string; to?: string }>();
  const hang = ({ wall }: Line, was: string, is: string) => ends.set(wall.id, { ...ends.get(wall.id), [wall.from === was ? "from" : "to"]: is });

  /**
   * Walls that run in several directions, as at a bay, can't all follow one of
   * them: each keeps its own. The thickest one stays at the end of the wall that
   * moves, and the others end on one of the two.
   */
  const meetApart = (id: string, p: Point, mover: Line, crossing: Line[]): boolean => {
    const alike = (one: Line, two: Line) => Math.abs(cross2(one.d, two.d)) < 0.02;
    if (crossing.every((line) => alike(line, crossing[0]))) return false;
    const m = mover.wall.from === id ? mover.d : minus([0, 0], mover.d);
    for (const lead of [...crossing].sort((one, two) => two.wall.thickness - one.wall.thickness)) {
      const end = slide(p, lead);
      const rest = crossing.filter((line) => !alike(line, lead));
      const covered = crossing.some(({ wall, a, b, d }) => alike({ wall, a, b, d }, lead) && dot2(minus(end, p), wall.to === id ? d : minus([0, 0], d)) > 0);
      if (!covered && rest.some((line) => dot2(minus(slide(p, line), end), m) < 0)) continue;
      const cornerAt = ([x, z]: Point) => {
        const made = { id: newId("corner"), x: round(x), z: round(z) };
        corners.push(made);
        return made.id;
      };
      const reached = cornerAt(end);
      for (const line of [...moving.filter((item) => endsAt(item, id)), ...crossing.filter((item) => alike(item, lead))]) hang(line, id, reached);
      if (!covered) for (const line of rest) hang(line, id, cornerAt(slide(p, line)));
      return true;
    }
    return false;
  };

  /**
   * Where a wall gets thinner, it goes on from a corner of its own, a little beside
   * the other one. A step closes what opens between the two.
   */
  const closeUp = (id: string, p: Point, to: Point, mover: Line, crossing: Line[]) => {
    const m = mover.wall.to === id ? mover.d : minus([0, 0], mover.d);
    for (const { wall, a, b, d } of staying) {
      const reach = (wall.thickness + mover.wall.thickness) / 2;
      for (const [q, end, away] of [[a, wall.from, d], [b, wall.to, minus([0, 0], d)]] as Array<[Point, string, Point]>) {
        const goesOn = end !== id && Math.abs(dot2(d, n)) <= ALONGSIDE && dot2(away, m) > 0 && distance(p, q) < reach;
        if (!goesOn || Math.abs(dot2(minus(to, q), n)) < reach) continue;
        // A wall across may have grown along with the one that moved.
        if (crossing.some((line) => distanceToSegment(to, line.wall.from === id ? line.b : line.a, q) < line.wall.thickness / 2)) continue;
        const { thickness, open } = mover.wall;
        steps.push({ id: newId("wall"), from: end, to: id, thickness, ...(open ? { open } : {}) });
      }
    }
  };

  for (const corner of plan.corners) {
    const p: Point = [corner.x, corner.z];
    const others = staying.filter((line) => endsAt(line, corner.id));
    const mine = moving.filter((line) => endsAt(line, corner.id));
    const crossing = others.filter(({ d }) => Math.abs(dot2(d, n)) > ALONGSIDE);
    if (mine.length === 0) {
      const guide = moving.some((line) => restsOn(line, corner, others)) ? steepest(crossing, n) : undefined;
      if (!guide) continue;
      const to = slide(p, guide);
      if (crossing.length === others.length) {
        places.set(corner.id, to);
        continue;
      }
      // What runs beside the moving wall stays. The others only have to reach it.
      const longer = crossing.filter(({ wall, d }) => dot2(minus(to, p), d) > 0 === (wall.to === corner.id));
      if (longer.length === 0) continue;
      const reached = { id: newId("corner"), x: round(to[0]), z: round(to[1]) };
      corners.push(reached);
      for (const line of longer) hang(line, corner.id, reached.id);
      continue;
    }
    const below = steepest(staying.filter((line) => !others.includes(line) && restsOn(line, corner, others)), n);
    const guide = steepest(crossing, n) ?? below;
    const to = guide ? slide(p, guide) : along(p, n, far);
    /** The wall it ends on is made longer when it goes past the end of that. */
    const extend = (end: string) => {
      if (!below || guide !== below || carries(below, to)) return;
      const { from, to: last, thickness, open } = below.wall;
      steps.push({ id: newId("wall"), from: distance(to, below.a) < distance(to, below.b) ? from : last, to: end, thickness, ...(open ? { open } : {}) });
    };
    if (crossing.length === others.length) {
      if (meetApart(corner.id, p, mine[0], crossing)) continue;
      places.set(corner.id, to);
      extend(corner.id);
      closeUp(corner.id, p, to, mine[0], crossing);
      continue;
    }
    const step = { id: newId("corner"), x: round(to[0]), z: round(to[1]) };
    corners.push(step);
    extend(step.id);
    for (const line of mine) hang(line, corner.id, step.id);
    if (guide === below && below) continue;
    if (crossing.some(({ a, b }) => distanceToSegment(a, b, to) < 0.005)) continue;
    // The wall between the two is made longer, or a new one closes the step.
    const between = crossing.find(({ wall, a, b }) => dot2(minus(to, p), wall.to === corner.id ? minus(b, a) : minus(a, b)) > 0);
    if (between) hang(between, corner.id, step.id);
    else {
      const { thickness, open } = mine[0].wall;
      steps.push({ id: newId("wall"), from: corner.id, to: step.id, thickness, ...(open ? { open } : {}) });
    }
  }
  const walls = [...plan.walls.map((wall) => (ends.has(wall.id) ? { ...wall, ...ends.get(wall.id) } : wall)), ...steps];
  return rebuilt(draft, { ...plan, corners: [...plan.corners, ...corners], walls }, places);
}

/** Gives a wall an exact length, measured between its corners. The other end stays; the wall it ends at moves along and keeps its direction. */
export function setLength(draft: PlanDraft, id: string, length: number, stays: "from" | "to" = "from"): PlanDraft {
  const lines = linesOf(draft.plan);
  const line = lines.find(({ wall }) => wall.id === id);
  if (!line || !(length >= SHORTEST_WALL)) return draft;
  const more = length - distance(line.a, line.b);
  if (Math.abs(more) < 1e-6) return draft;
  const [end, here, out]: [string, Point, Point] = stays === "from" ? [line.wall.to, line.b, line.d] : [line.wall.from, line.a, [-line.d[0], -line.d[1]]];
  const stop = steepest(lines.filter((other) => other !== line && (endsAt(other, end) || carries(other, here))), inward(line.d));
  if (!stop) return moveCorner(draft, end, along(here, out, more));
  const n = inward(stop.d);
  // Both parts of a wall that this one ends at the middle of.
  const run = lines.filter((other) => other === stop || (endsAt(other, end) && other !== line && Math.abs(dot2(other.d, n)) < ALONGSIDE));
  return settle(draft, shifted(draft, new Set(run.map(({ wall }) => wall.id)), along([0, 0], n, more * dot2(out, n))));
}

/** Makes two walls of one, so that each can be moved by itself. Openings stay whole: the cut goes beside them. */
export function splitWall(draft: PlanDraft, id: string, at: number, wallId = newId("wall")): PlanDraft {
  const { plan } = draft;
  const line = linesOf(plan).find(({ wall }) => wall.id === id);
  if (!line) return draft;
  const places = freeStretches(draft, id).flatMap(([from, to]) => (to - from >= SHORTEST_WALL * 2 ? [between(at, from + SHORTEST_WALL, to - SHORTEST_WALL)] : []));
  if (places.length === 0) return draft;
  const cut = places.reduce((best, place) => (Math.abs(place - at) < Math.abs(best - at) ? place : best));
  const [x, z] = along(line.a, line.d, cut).map(round);
  const corner = { id: newId("corner"), x, z };
  const walls = plan.walls.flatMap((wall) => (wall === line.wall ? [{ ...wall, to: corner.id }, { ...wall, id: wallId, from: corner.id }] : [wall]));
  const openings = draft.openings.map((opening) => (opening.wallId === id && opening.at > cut ? { ...opening, wallId, at: round(opening.at - cut) } : opening));
  return settle(draft, { plan: { ...plan, corners: [...plan.corners, corner], walls }, openings });
}

/** Makes one wall of two that meet at a corner. Openings of the second go to the first, turned when it ran the other way. */
function joined(draft: PlanDraft, corner: string, one: Line, two: Line): PlanDraft {
  const { plan } = draft;
  const far = two.wall.from === corner ? two.wall.to : two.wall.from;
  const wall: PlanWall = one.wall.to === corner ? { ...one.wall, to: far } : { ...one.wall, from: far };
  const next = { ...plan, walls: plan.walls.flatMap((item) => (item === one.wall ? [wall] : item === two.wall ? [] : [item])) };
  const line = linesOf(next).find((item) => item.wall === wall)!;
  const openings = draft.openings.map((opening): PlanOpening => {
    const was = [one, two].find(({ wall: { id } }) => id === opening.wallId);
    if (!was) return opening;
    const moved = { ...opening, wallId: wall.id, at: round(dot2(minus(along(was.a, was.d, opening.at), line.a), line.d)) };
    return dot2(was.d, line.d) > 0 ? moved : turnedOpening(moved);
  });
  return { plan: next, openings };
}

/** Whether a corner can go: exactly two walls of one kind meet there. */
export function canRemoveCorner({ walls }: FloorPlan, id: string) {
  const here = walls.filter(({ from, to }) => from === id || to === id);
  return here.length === 2 && !here[0].open === !here[1].open;
}

/** Takes a corner out: its two walls become one straight wall. */
export function removeCorner(draft: PlanDraft, id: string): PlanDraft {
  if (!canRemoveCorner(draft.plan, id)) return draft;
  const pairOf = ({ plan }: PlanDraft) => linesOf(plan).filter((line) => endsAt(line, id)).sort((x, y) => distance(y.a, y.b) - distance(x.a, x.b));
  const [one, two] = pairOf(draft);
  if (!one || !two) return draft;
  const [start, stop, corner] = [one.wall.from === id ? one.b : one.a, two.wall.from === id ? two.b : two.a, one.wall.from === id ? one.a : one.b];
  // First onto the line between the far ends, so that walls that end on the two come along.
  const d = toward(start, stop);
  const straight = withCorner(draft, id, along(start, d, between(dot2(minus(corner, start), d), 0, distance(start, stop))));
  const [first, second] = pairOf(straight);
  return settle(draft, joined(straight, id, first, second));
}

/**
 * Makes one wall of pieces that follow each other in a straight line. Drawings
 * are often read in pieces, from one crossing to the next, but a wall is easier
 * to move and to measure as a whole.
 */
export function joinPieces(draft: PlanDraft): PlanDraft {
  let next = draft;
  for (const { id, x, z } of draft.plan.corners) {
    const here = linesOf(next.plan).filter((line) => endsAt(line, id));
    const far = ({ wall, a, b }: Line) => (wall.from === id ? b : a);
    const pair = here.flatMap((one, i) => here.slice(i + 1).map((two) => [one, two] as const)).find(([one, two]) => {
      if (!one.wall.open !== !two.wall.open || Math.abs(one.wall.thickness - two.wall.thickness) > 0.003) return false;
      return dot2(minus(far(one), [x, z]), minus(far(two), [x, z])) < 0 && distanceToSegment(far(one), far(two), [x, z]) <= STRAIGHT;
    });
    if (pair) next = joined(next, id, ...pair);
  }
  return settle(draft, next);
}

/* ------------------------------------------------------------- doors and windows */

/** The parts of a wall without openings, from its first corner. `but` is left out: it may stay where it is. */
export function freeStretches(draft: PlanDraft, wallId: string, but?: string): Array<[from: number, to: number]> {
  const wall = draft.plan.walls.find(({ id }) => id === wallId);
  const ends = wall && !wall.open && wallEnds(draft, wall);
  if (!ends) return [];
  const free: Array<[number, number]> = [];
  let from = JAMB;
  for (const { at, width } of draft.openings.filter((item) => item.wallId === wallId && item.id !== but).sort((one, two) => one.at - two.at)) {
    if (at - width / 2 > from) free.push([from, at - width / 2]);
    from = Math.max(from, at + width / 2);
  }
  const to = distance(...ends) - JAMB;
  if (to > from) free.push([from, to]);
  return free;
}

/** The stretch at a place, or the nearest one. */
const nearest = (stretches: Array<[number, number]>, at: number): [number, number] | undefined => {
  const away = ([from, to]: [number, number]) => Math.max(from - at, at - to, 0);
  return stretches.reduce<[number, number] | undefined>((best, stretch) => (best && away(best) <= away(stretch) ? best : stretch), undefined);
};

export type NewOpening = Partial<Omit<PlanOpening, "wallId" | "kind" | "at">>;

/** Puts an opening into a wall, as near to `at` as there is room. It gets narrower where it doesn't fit. */
export function addOpening(draft: PlanDraft, wallId: string, kind: OpeningKind, at: number, more: NewOpening = {}): PlanDraft {
  const stretch = nearest(freeStretches(draft, wallId), at);
  if (!stretch || stretch[1] - stretch[0] < NARROWEST) return draft;
  const { width: usual, sill, head } = OPENINGS[kind];
  const width = Math.min(more.width ?? usual, stretch[1] - stretch[0]);
  const sided = kind === "door" || kind === "double-door" ? { hinge: "from" as const, opens: "right" as const } : {};
  const opening = { id: newId("opening"), sill, head, ...sided, ...more, wallId, kind, width, at: round(between(at, stretch[0] + width / 2, stretch[1] - width / 2)) };
  return settle(draft, { ...draft, openings: [...draft.openings, opening] });
}

const changed = (draft: PlanDraft, id: string, change: (opening: PlanOpening) => PlanOpening) =>
  settle(draft, { ...draft, openings: draft.openings.map((opening) => (opening.id === id ? change(opening) : opening)) });

/** Moves an opening along its wall, or into another one. It keeps its width and goes to the nearest place that is wide enough. */
export function moveOpening(draft: PlanDraft, id: string, at: number, wallId?: string): PlanDraft {
  const opening = draft.openings.find((item) => item.id === id);
  if (!opening) return draft;
  const target = wallId ?? opening.wallId;
  const { width } = opening;
  const stretch = nearest(freeStretches(draft, target, id).flatMap(([from, to]) => (to - from >= width - 1e-9 ? [[from + width / 2, Math.max(from + width / 2, to - width / 2)] as [number, number]] : [])), at);
  return stretch ? changed(draft, id, (item) => ({ ...item, wallId: target, at: round(between(at, ...stretch)) })) : draft;
}

/** Moves one side of an opening; the other one stays. */
export function resizeOpening(draft: PlanDraft, id: string, side: "from" | "to", at: number): PlanDraft {
  const opening = draft.openings.find((item) => item.id === id);
  if (!opening) return draft;
  const [start, stop] = [opening.at - opening.width / 2, opening.at + opening.width / 2];
  const stretch = nearest(freeStretches(draft, opening.wallId, id), opening.at);
  if (!stretch) return draft;
  const [from, to] = side === "from" ? [between(at, stretch[0], stop - NARROWEST), stop] : [start, between(at, start + NARROWEST, stretch[1])];
  return changed(draft, id, (item) => ({ ...item, at: round((from + to) / 2), width: round(to - from) }));
}

export type OpeningChange = Partial<Pick<PlanOpening, "kind" | "width" | "sill" | "head" | "hinge" | "opens">>;

/** Changes what an opening is and how large. A door made of a window reaches the floor; the width stays as it was drawn, and so does a height that isn't the usual one. */
export function setOpening(draft: PlanDraft, id: string, change: OpeningChange): PlanDraft {
  const opening = draft.openings.find((item) => item.id === id);
  if (!opening) return draft;
  const [was, is] = [OPENINGS[opening.kind], OPENINGS[change.kind ?? opening.kind]];
  const turned = was === is ? {} : { sill: is.sill, ...(Math.abs(opening.head - was.head) < 0.001 ? { head: is.head } : {}) };
  const next = { ...opening, ...turned, ...change };
  if (next.kind !== "door" && next.kind !== "double-door") {
    delete next.hinge;
    delete next.opens;
  } else Object.assign(next, { hinge: next.hinge ?? "from", opens: next.opens ?? "right" });
  const stretch = nearest(freeStretches(draft, opening.wallId, id), opening.at);
  if (!stretch) return draft;
  next.width = round(between(next.width, NARROWEST, stretch[1] - stretch[0]));
  next.at = round(between(next.at, stretch[0] + next.width / 2, stretch[1] - next.width / 2));
  next.sill = Math.max(0, next.sill);
  next.head = Math.max(next.sill + 0.1, next.head);
  return changed(draft, id, () => next);
}

export const removeOpening = (draft: PlanDraft, id: string): PlanDraft => removeAll(draft, new Set([id]));

/* ------------------------------------------------------------- rooms and the whole plan */

/** Changes a room. A height of null gives it the height of the floor again. */
export function setRoom(draft: PlanDraft, id: string, { name, height, shaft }: { name?: string; height?: number | null; shaft?: boolean }): PlanDraft {
  const rooms = draft.plan.rooms.map((room): PlanRoom => {
    if (room.id !== id) return room;
    const next = { ...room, name: name?.trim() || room.name };
    // A new name says what it is for now.
    if (next.name !== room.name) delete next.use;
    if (height === null) delete next.height;
    else if (height !== undefined) next.height = height;
    if (shaft === false) delete next.shaft;
    else if (shaft) next.shaft = true;
    return next;
  });
  return settle(draft, { ...draft, plan: { ...draft.plan, rooms } });
}

/** Middle of the building. */
function middleOf({ corners }: FloorPlan): Point {
  if (corners.length === 0) return [0, 0];
  const { left, right, top, bottom } = boundsOf(corners.map(({ x, z }) => [x, z] as Point));
  return [(left + right) / 2, (top + bottom) / 2];
}

/** Puts every place of a plan somewhere else, with the drawing under it. */
function placedBy({ plan }: PlanDraft, to: (p: Point) => Point): FloorPlan {
  const put = <T extends { x: number; z: number }>(item: T): T => {
    const [x, z] = to([item.x, item.z]).map(round);
    return { ...item, x, z };
  };
  return { ...plan, corners: plan.corners.map(put), rooms: plan.rooms.map(put), ...(plan.underlay ? { underlay: put(plan.underlay) } : {}) };
}

/** Turns the plan clockwise around its middle, with the drawing under it. */
export function turnPlan(draft: PlanDraft, degrees: number): PlanDraft {
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0) return draft;
  const [c, s] = turn % 90 === 0 ? ([[1, 0], [0, 1], [-1, 0], [0, -1]][turn / 90] as Point) : [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const [mx, mz] = middleOf(draft.plan);
  const plan = placedBy(draft, ([x, z]) => [mx + (x - mx) * c - (z - mz) * s, mz + (x - mx) * s + (z - mz) * c]);
  if (plan.underlay) plan.underlay = { ...plan.underlay, turn: ((((plan.underlay.turn + turn + 180) % 360) + 360) % 360) - 180 };
  return settle(draft, { ...draft, plan });
}

/** Changes the size of everything that was read from the drawing. Heights stay: a plan doesn't tell them. */
export function scalePlan(draft: PlanDraft, factor: number): PlanDraft {
  if (!(factor > 0) || !Number.isFinite(factor) || factor === 1) return draft;
  const [mx, mz] = middleOf(draft.plan);
  const plan = placedBy(draft, ([x, z]) => [mx + (x - mx) * factor, mz + (z - mz) * factor]);
  plan.walls = plan.walls.map((wall) => ({ ...wall, thickness: round(wall.thickness * factor) }));
  if (plan.underlay) plan.underlay = { ...plan.underlay, width: plan.underlay.width * factor, depth: plan.underlay.depth * factor };
  return settle(draft, { plan, openings: draft.openings.map((opening) => ({ ...opening, at: opening.at * factor, width: opening.width * factor })) });
}
