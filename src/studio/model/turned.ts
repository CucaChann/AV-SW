/** A home whose whole floor plan was turned, or measured again and made larger or smaller: everything in it goes along. */
import { along, cross2, distance, dot2, minus } from "../plan/geometry";
import type { FloorPlan, Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { isOpening, sizeOf } from "./fromPlan";
import { pieceUnder, setsOf } from "./sets";
import { holderFinder } from "./standing";
import type { Element, Fixture, LinearRun, StudioDocument, Vec3 } from "./types";

/** A wall went the way of the whole plan when its end is this close to where that leads, metres. */
const CLOSE = 0.004;
/** Less than this share is no other size: single walls were moved. */
const LEAST = 0.002;
/** Hypotheses are made from so many of the longest walls. */
const LONGEST = 40;

/** Turned clockwise by so many quarters and larger by a factor. `place` tells where something is then. */
export type Way = { quarters: number; factor: number; place(p: Point): Point };

const turned = ([x, z]: Point, quarters: number): Point => [[x, z], [-z, x], [-x, -z], [z, -x]][quarters] as Point;
const median = (values: number[]) => [...values].sort((one, two) => one - two)[values.length >> 1];

/**
 * How a plan was turned and resized as a whole: the way most of its walls went.
 * Null when only single walls were moved. A wall gets thicker with the plan, and
 * not when the walls at its ends are moved apart.
 */
export function wayOf(before: FloorPlan, after: FloorPlan): Way | null {
  const linesOf = ({ corners, walls }: FloorPlan) => {
    const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
    return new Map(walls.map(({ id, from, to, thickness }) => [id, { a: places.get(from), b: places.get(to), thickness }]));
  };
  const was = linesOf(before);
  const pairs = [...linesOf(after)].flatMap(([id, now]) => {
    const old = was.get(id);
    if (!old?.a || !old.b || !now.a || !now.b) return [];
    return [{ from: old.a, to: now.a, old: minus(old.b, old.a), now: minus(now.b, now.a), thick: [old.thickness, now.thickness], long: distance(old.a, old.b) }];
  });
  const total = pairs.reduce((sum, { long }) => sum + long, 0);
  const went = ({ old, now }: (typeof pairs)[number], quarters: number, factor: number) => distance(now, turned(old, quarters).map((value) => value * factor) as Point) < CLOSE;
  let best = { quarters: 0, factor: 1, votes: -1, thicker: 0 };
  for (const { old, now } of [...pairs].sort((one, two) => two.long - one.long).slice(0, LONGEST)) {
    const quarters = (Math.round((Math.atan2(cross2(old, now), dot2(old, now)) * 2) / Math.PI) + 4) % 4;
    const factor = Math.hypot(...now) / Math.hypot(...old);
    const long = (of: typeof pairs) => of.reduce((sum, pair) => sum + pair.long, 0);
    const thicker = long(pairs.filter(({ thick: [from, to] }) => Math.abs(to - from * factor) < 1e-4));
    const votes = thicker + long(pairs.filter((pair) => went(pair, quarters, factor)));
    if (votes > best.votes) best = { quarters, factor, votes, thicker };
  }
  const { quarters, factor, thicker } = best;
  const resized = Math.abs(factor - 1) > LEAST && thicker * 2 > total;
  if (quarters === 0 && !resized) return null;
  const size = resized ? factor : 1;
  const shifts = pairs.filter((pair) => went(pair, quarters, size)).map(({ from, to }) => minus(to, turned(from, quarters).map((value) => value * size) as Point));
  if (shifts.length === 0) return null;
  const [x, z] = [0, 1].map((axis) => median(shifts.map((shift) => shift[axis])));
  return { quarters, factor: size, place: (p) => { const [u, v] = turned(p, quarters); return [u * size + x, v * size + z]; } };
}

/**
 * Furniture stays as large as it is when its room grows. So that a nightstand
 * isn't in the bed then, each set goes along as one, and with it what stands on
 * its pieces or hangs over them.
 */
function waysOfPieces({ room, elements }: StudioDocument, { quarters, place }: Way): (item: Element | Fixture | LinearRun) => Way["place"] {
  const holderOf = holderFinder({ room, elements });
  const own = elements.filter((element) => !isOpening(element) && !holderOf(element));
  const ways = new Map<Element, Way["place"]>();
  for (const { pieces, at } of setsOf(room, own)) {
    const to = place(at);
    const go = (p: Point) => along(to, turned(minus(p, at), quarters), 1);
    for (const piece of pieces) if (!piece.wall) ways.set(piece, go);
  }
  const loose = [...ways.keys()];
  const under = (item: Element | Fixture | LinearRun) => holderOf(item) ?? ("mount" in item && item.mount === "pendant" ? pieceUnder(room, loose, item.position) : null);
  return (item) => {
    let piece = "kind" in item ? item : under(item);
    for (let next = piece && holderOf(piece); next; next = holderOf(next)) piece = next;
    return (piece && ways.get(piece)) ?? place;
  };
}

/** What is built along a wall gets longer or shorter with it. Furniture is as large as it is sold. */
function stretched(element: Element, factor: number): Element {
  const width = element.wall ? getElementDefinition(element.kind)?.params.find(({ key }) => key === "width") : undefined;
  if (!width || factor === 1) return element;
  return { ...element, params: { ...element.params, width: Math.min(width.max, Math.max(width.min, (element.params.width ?? width.default) * factor)) } };
}

/** The home where everything went along with its plan, as `after` has it. The same home when that was neither turned nor resized. */
export function turnedWith(document: StudioDocument, after: FloorPlan): StudioDocument {
  const { room, site } = document;
  const way = room.plan && wayOf(room.plan, after);
  if (!room.plan || !way) return document;
  const { quarters, factor, place } = way;
  const turn = quarters * 90;
  const angle = (degrees: number) => ((degrees % 360) + 360) % 360;
  const put = <T extends { x: number; z: number }>(item: T, to = place): T => {
    const [x, z] = to([item.x, item.z]);
    return { ...item, x, z };
  };
  const facing = ([x, y, z]: Vec3): Vec3 => {
    const [u, v] = turned([x, z], quarters);
    return [u, y, v];
  };
  const at = ([x, y, z]: Vec3, to = place): Vec3 => {
    const [u, v] = to([x, z]);
    return [u, y, v];
  };
  const wayFor = factor === 1 ? () => place : waysOfPieces(document, way);
  const plan: FloorPlan = { ...room.plan, corners: room.plan.corners.map((corner) => put(corner)), rooms: room.plan.rooms.map((own) => put(own)), walls: room.plan.walls.map((wall) => ({ ...wall, thickness: wall.thickness * factor })) };
  return {
    ...document,
    room: { ...room, ...sizeOf(plan), plan },
    // Up is north as long as nobody said otherwise. A direction that was set belongs to the walls.
    site: site.turn === 0 ? site : { ...site, turn: angle(site.turn - turn) },
    elements: document.elements.map((element) => (element.wall ? { ...stretched(element, factor), along: element.along * factor } : { ...put(element, wayFor(element)), rotation: angle(element.rotation - turn) })),
    fixtures: document.fixtures.map((fixture) => {
      const { position, normal, heading } = fixture;
      // On a wall it is measured from straight down.
      return { ...fixture, position: at(position, wayFor(fixture)), normal: facing(normal), heading: Math.abs(normal[1]) < 0.7 ? heading : angle(heading + turn) };
    }),
    runs: document.runs.map((run) => ({ ...run, start: at(run.start, wayFor(run)), end: at(run.end, wayFor(run)), normal: facing(run.normal) })),
    ...(document.views ? { views: document.views.map((view) => ({ ...view, position: at(view.position), target: at(view.target) })) } : {}),
  };
}
