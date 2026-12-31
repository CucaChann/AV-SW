/** What windows really are when the drawing tells more: the size written beside them, and the rooms on both sides. */
import { along, depthInside, distance, distanceToSegment, inward, toward } from "../geometry";
import { OPENINGS } from "../openings";
import { pointsOf, type PlacedRoom } from "../rooms";
import type { PlanDraft, PlanOpening, PlanWall, Point } from "../types";
import type { Word } from "./ready";

const INCH = 0.0254;
/** Openings at least this high go down to the floor, metres. */
const DOOR_HEIGHT = 78 * INCH;
/** How far from its opening a size is written, metres. */
const BESIDE = 1.1;

type Mark = { width: number; height: number; lifts: boolean };

/** Sizes the American way: 2668 is 2'-6" wide and 6'-8" high, 16070 is 16'-0" by 7'-0". */
export function markOf(text: string): Mark | null {
  const digits = /^\s*(\d{1,2})(\d)(\d)(\d)(?![\d.,/'’′"”″-])(.*)$/.exec(text);
  if (!digits) return null;
  const [feet, inches, high, rest] = digits.slice(1, 5).map(Number);
  const [width, height] = [(feet * 12 + inches) * INCH, (high * 12 + rest) * INCH];
  if (width < 0.4 || width > 6.2 || height < 0.3 || height > 3.1) return null;
  return { width, height, lifts: /\bo\.?\s?h\.?\b|overhead|garage|section/i.test(digits[5]) };
}

type Place = { wall: PlanWall; a: Point; b: Point };

/** Whether each side of a wall, at this distance from its beginning, is in a room. */
function sidesOf({ wall, a, b }: Place, at: number, rooms: readonly PlacedRoom[]): boolean[] {
  const d = toward(a, b);
  return [-1, 1].map((side) => {
    const p = along(along(a, d, at), inward(d), side * (wall.thickness / 2 + 0.12));
    return rooms.some(({ area }) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), p) > 0);
  });
}

/** Walls clearly thinner than those around the house are inside walls. */
function thinnerThan(places: readonly Place[], rooms: readonly PlacedRoom[]): number {
  const outer = places.filter((place) => sidesOf(place, distance(place.a, place.b) / 2, rooms).filter(Boolean).length === 1).map(({ wall }) => wall.thickness);
  return outer.length > 0 ? outer.sort((one, two) => one - two)[outer.length >> 1] * 0.8 : 0;
}

/**
 * Closet doors and doors that slide into the wall look like windows, but there
 * are hardly any windows between rooms: those become passages. A size written
 * beside an opening tells how high it is, and what goes down to the floor is no
 * window. Walls around a court are as thick as the others, their windows stay.
 */
export function withMarks({ plan, openings }: PlanDraft, rooms: readonly PlacedRoom[], words: readonly Word[]): PlanOpening[] {
  const corners = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const places = plan.walls.flatMap((wall): Place[] => {
    const [a, b] = [corners.get(wall.from), corners.get(wall.to)];
    return a && b ? [{ wall, a, b }] : [];
  });
  const byWall = new Map(places.map((place) => [place.wall.id, place]));
  const marks = words.flatMap(({ text, at }) => {
    const mark = markOf(text);
    return mark ? [{ ...mark, place: at }] : [];
  });
  let thin: number | null = null;
  return openings.map((opening) => {
    const place = byWall.get(opening.wallId);
    if (!place) return opening;
    const d = toward(place.a, place.b);
    const [from, to] = [-1, 1].map((side) => along(place.a, d, opening.at + (side * opening.width) / 2));
    const [near] = marks
      .map((mark) => ({ mark, gap: distanceToSegment(from, to, mark.place) }))
      .filter(({ mark, gap }) => gap < BESIDE && Math.abs(mark.width - opening.width) < mark.width * 0.1 + 0.03)
      .sort((one, two) => one.gap - two.gap);
    const isTall = near !== undefined && near.mark.height >= DOOR_HEIGHT;
    // Panels beside each other can be a sliding window too.
    const isGlass = opening.kind === "window" || opening.kind === "sliding-door";
    if (!isGlass) return isTall ? { ...opening, head: near.mark.height } : opening;
    const inside = sidesOf(place, opening.at, rooms).every(Boolean);
    if (isTall) return { ...opening, kind: inside || near.mark.lifts ? "passage" : "sliding-door", sill: 0, head: near.mark.height };
    if (near) return { ...opening, kind: "window", sill: Math.max(0, OPENINGS.window.head - near.mark.height), head: OPENINGS.window.head };
    if (opening.kind !== "window" || !inside) return opening;
    thin ??= thinnerThan(places, rooms);
    if (place.wall.thickness > thin) return opening;
    return { ...opening, kind: "passage", sill: OPENINGS.passage.sill, head: OPENINGS.passage.head };
  });
}
