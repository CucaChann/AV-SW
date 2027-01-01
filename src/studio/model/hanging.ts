/**
 * Lines of light that hang on cables, over an island or a table. Their two ends
 * say where the light is, not where they are fastened: the cables go straight up
 * from there to whatever ceiling is above.
 */
import { CANOPY, lineOf } from "../catalog/bodies";
import type { LightFamily, LightOption } from "../catalog/types";
import { along, distance, dot2, minus } from "../plan/geometry";
import type { Point } from "../plan/types";
import { ceilingHeightAt } from "../scene/frames";
import { AIR, clamp, firstEdge, placesAlong, roomAhead, slideRun, SNAP, tableUnder, toGrid, topUnder, type Guide } from "./placement";
import type { LinearRun, Room, StudioDocument, Vec3 } from "./types";

export type Line = Pick<LinearRun, "start" | "end">;
type Look = { family: LightFamily; option: LightOption };

const DOWN: Vec3 = [0, -1, 0];
/** Two clicks on a table are seldom on the line through its middle; this close to it is meant to be on it, metres. */
const NEAR_MIDDLE = 0.12;

/** From the ends of a line to its outer cables, and the farthest that two of them are apart, metres. Sheets ask for one more about every 6 ft. */
const FROM_END = 0.15;
const CABLES_EVERY = 1.83;
/** Shorter than this a line hangs on one. */
const ONE_CABLE = 0.25;

const placeOf = ([x, , z]: Vec3): Point => [x, z];
const placesOf = ({ start, end }: Line) => placesAlong(placeOf(start), placeOf(end));
const across = ([x, z]: Point): Point => [-z, x];

/** The same line at another height. */
export const atHeight = ({ start, end }: Line, y: number): Line => ({ start: [start[0], y, start[2]], end: [end[0], y, end[2]] });

/** Height of the grip on the back of a line that holds a cable, metres. */
const GRIP = 0.0102;
/** Shortest way from the ceiling to the light: a canopy, a little of the cable, and the body. */
export const shortestHang = (look: Look) => CANOPY.height + 0.004 + GRIP + lineOf(look).behind;

/** As high as the light of a line can be under the ceiling above it. */
const highest = (room: Room, line: Line, look: Look) => Math.min(...placesOf(line).map(([x, z]) => ceilingHeightAt(room, x, z))) - shortestHang(look);

/** The height of a line, or the closest to it that isn't in the ceiling. */
export const lowEnough = (room: Room, line: Line, look: Look) => Math.min(line.start[1], highest(room, line, look));

/** The lowest and the highest that the light of a line can be: clear of what is under it, and of the ceiling. */
export function hangRange(document: StudioDocument, line: Line, look: Look): [number, number] {
  const { width, before } = lineOf(look);
  const most = highest(document.room, line, look);
  return [Math.min(most, topUnder(document, placesOf(line), width / 2, most) + AIR + before), most];
}

/** A line at its own height, or as close to it as there is room for. */
export const settleLine = (document: StudioDocument, line: Line, look: Look): Line => atHeight(line, clamp(line.start[1], ...hangRange(document, line, look)));

/** A line that is new in its place: over a table as over a table, else so that people can walk under it. */
export const hangLine = (document: StudioDocument, line: Line, look: Look): Line =>
  settleLine(document, atHeight(line, firstEdge(document, placesOf(line)) + lineOf(look).before), look);

/** Where a line starts that someone draws from this place: on the line through the middle of the table below it when that is close. */
export function lineFrom(document: StudioDocument, place: Point): Point {
  const table = tableUnder(document, place);
  if (!table) return place;
  const off = dot2(minus(place, table.middle), across(table.along));
  return Math.abs(off) < NEAR_MIDDLE ? along(place, across(table.along), -off) : place;
}

/**
 * The other end of a line that someone draws from one place toward another. It runs
 * straight along the table it starts over, or across it, else along the room, and is
 * whole inches long. Over a table it ends as far from the middle as it began when
 * that is close.
 */
export function lineTo(document: StudioDocument, from: Point, toward: Point): Point {
  const table = tableUnder(document, from);
  const ways: Point[] = table ? [table.along, across(table.along)] : [[1, 0], [0, 1]];
  const step = minus(toward, from);
  const way = ways.reduce((best, next) => (Math.abs(dot2(step, next)) > Math.abs(dot2(step, best)) ? next : best));
  const sign = dot2(step, way) < 0 ? -1 : 1;
  const direction: Point = [way[0] * sign, way[1] * sign];
  const long = dot2(step, direction);
  const mirrored = table ? 2 * dot2(minus(table.middle, from), direction) : 0;
  const wanted = mirrored > 0 && Math.abs(mirrored - long) < NEAR_MIDDLE ? mirrored : toGrid(long);
  const room = roomAhead(document.room, [from[0], 0, from[1]], DOWN, [direction[0], 0, direction[1]]);
  return along(from, direction, Math.min(wanted, room));
}

/** How far off the middle of the table below it a line is, along its two sides, where that is close enough to mean the middle. */
function toTheMiddle(document: StudioDocument, { start, end }: Line): { shift: Point; guides: Guide[] } {
  const [from, to] = [placeOf(start), placeOf(end)];
  const middle: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  const table = tableUnder(document, middle);
  const long = distance(from, to);
  if (!table || long < 0.01) return { shift: [0, 0], guides: [] };
  const slant = Math.abs(dot2(minus(to, from), table.along)) / long;
  // At an angle to the table only its middle is something to go by.
  if (slant > 0.001 && slant < 0.999) return { shift: [0, 0], guides: [] };
  let shift: Point = [0, 0];
  const guides: Guide[] = [];
  [table.along, across(table.along)].forEach((way, side) => {
    const off = dot2(minus(table.middle, middle), way);
    if (Math.abs(off) >= SNAP) return;
    shift = along(shift, way, off);
    const other = across(way);
    const [a, b] = [-1, 1].map((sign) => along(table.middle, other, sign * table.half[1 - side]));
    guides.push([[a[0], start[1], a[1]], [b[0], start[1], b[1]]]);
  });
  return { shift, guides };
}

/** Moves a line sideways. It stays as high above the floor as it is, or as close to that as it can, and with `snap` lines up with the table below it. */
export function moveLine(document: StudioDocument, line: Line, delta: Vec3, look: Look, snap = false): { line: Line; guides: Guide[] } {
  const slide = (by: Point) => slideRun(document.room, { ...line, normal: DOWN }, [by[0], 0, by[1]], lineOf(look).width / 2);
  const moved = slide([delta[0], delta[2]]);
  const { shift, guides } = snap ? toTheMiddle(document, moved) : { shift: [0, 0] as Point, guides: [] };
  return { line: settleLine(document, atHeight(slide([delta[0] + shift[0], delta[2] + shift[1]]), line.start[1]), look), guides };
}

/** A cable from the back of a line up to the ceiling. The first of a line brings its current. */
export type Cable = { foot: Vec3; top: Vec3 };

/** Whether the ceiling is level all around a place, so that a canopy lies flat on it. */
function isLevel(room: Room, [x, z]: Point) {
  const y = ceilingHeightAt(room, x, z);
  return [0, 1, 2, 3, 4, 5, 6, 7].every((i) => {
    const angle = (i * Math.PI) / 4;
    return Math.abs(ceilingHeightAt(room, x + CANOPY.radius * Math.cos(angle), z + CANOPY.radius * Math.sin(angle)) - y) < 0.001;
  });
}

export function cablesOf(room: Room, { start, end }: Line, look: Look): Cable[] {
  const [from, to] = [placeOf(start), placeOf(end)];
  const long = distance(from, to);
  if (long < 0.001) return [];
  const way: Point = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
  const edge = Math.min(FROM_END, long * 0.2);
  const count = long < ONE_CABLE ? 1 : Math.ceil((long - edge * 2) / CABLES_EVERY) + 1;
  const back = start[1] + lineOf(look).behind;
  return Array.from({ length: count }, (_, i): Cable => {
    const usual = count === 1 ? long / 2 : edge + ((long - edge * 2) * i) / (count - 1);
    // Not in the edge of a tray.
    const at = [0, 1, -1, 2, -2].map((step) => usual + step * CANOPY.radius * 1.1).find((t) => t > 0 && t < long && isLevel(room, along(from, way, t))) ?? usual;
    const [x, z] = along(from, way, at);
    return { foot: [x, back, z], top: [x, ceilingHeightAt(room, x, z), z] };
  });
}

/** Length of the longest cable, from the ceiling to the back of the line. */
export const cableLength = (cables: Cable[]) => Math.max(0, ...cables.map(({ foot, top }) => top[1] - foot[1]));
