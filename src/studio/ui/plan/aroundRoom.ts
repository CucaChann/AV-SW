/** The walls, doors and windows of a room as a list: to reach them without a pointer, and to find small ones quickly. */
import { along, boundsOf, distance, distanceToSegment, inward, isInside, minus, toward } from "../../plan/geometry";
import { OPENINGS } from "../../plan/openings";
import { pointsOf, type PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { PlanDraft, PlanWall, Point } from "../../plan/types";
import type { Picked } from "./pick";

/** The room at a place; undefined outside. */
export const roomAt = (rooms: readonly PlacedRoom[], p: Point) => rooms.find(({ area }) => isInside(pointsOf(area.sides), p) && !area.holes.some((hole) => isInside(pointsOf(hole), p)));

type Sides<T> = [left: T, right: T];

/** What is on both sides of a place in a wall: to the left of its direction, and to the right. Undefined outside. */
export function beside(draft: PlanDraft, rooms: readonly PlacedRoom[], wall: PlanWall, at: number): Sides<PlacedRoom | undefined> {
  const ends = wallEnds(draft, wall);
  if (!ends) return [undefined, undefined];
  const place = along(ends[0], toward(...ends), at);
  const side = inward(toward(...ends));
  const away = (wall.open ? 0 : wall.thickness / 2) + 0.08;
  return [roomAt(rooms, along(place, side, -away)), roomAt(rooms, along(place, side, away))];
}

/** The names of these rooms. */
export function besides(draft: PlanDraft, rooms: readonly PlacedRoom[], wall: PlanWall, at: number): Sides<string> {
  if (!wallEnds(draft, wall)) return ["", ""];
  const name = (found?: PlacedRoom) => draft.plan.rooms.find(({ id }) => id === found?.room.id)?.name ?? "Outside";
  const [left, right] = beside(draft, rooms, wall, at);
  return [name(left), name(right)];
}

/** The ceiling over a door or a window: the lower one of its two rooms. */
export function ceilingOver(draft: PlanDraft, rooms: readonly PlacedRoom[], wall: PlanWall, at: number, floor: number): number {
  const heights = beside(draft, rooms, wall, at).flatMap((found) => (found ? [draft.plan.rooms.find(({ id }) => id === found.room.id)?.height ?? floor] : []));
  return heights.length > 0 ? Math.min(...heights) : floor;
}

export type RoomPiece = { picked: Picked; text: string; /** Clear length of a wall, width of an opening. */ length: number };

/** What is around a room, each wall with its doors and windows after it, clockwise as they are on the screen. */
export function aroundRoom(draft: PlanDraft, rooms: readonly PlacedRoom[], { room, area }: PlacedRoom): RoomPiece[] {
  const { left, right, top, bottom } = boundsOf(pointsOf(area.sides));
  const middle: Point = [(left + right) / 2, (top + bottom) / 2];
  const dividers = draft.plan.walls.flatMap((wall) => {
    const ends = wall.open && wallEnds(draft, wall);
    return ends ? [{ id: wall.id, ends }] : [];
  });
  // A side with no wall behind it lies on a dividing line.
  const sides = [area.sides, ...area.holes].flat().map(({ a, b, walls }) => ({ a, b, walls: walls.length > 0 ? walls : dividers.filter(({ ends }) => distanceToSegment(...ends, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) < 0.02).map(({ id }) => id) }));
  const outer = area.sides.length;
  const seen = new Set<string>();
  const beyond = (wall: PlanWall, at: number) => {
    const [one, two] = besides(draft, rooms, wall, at);
    const other = one === room.name ? two : one;
    return other === room.name ? "" : ` to ${other === "Outside" ? "outside" : other}`;
  };
  return sides.flatMap(({ walls }) =>
    walls.flatMap((id): RoomPiece[] => {
      const wall = draft.plan.walls.find((item) => item.id === id);
      const ends = wall && wallEnds(draft, wall);
      if (!wall || !ends || seen.has(id)) return [];
      seen.add(id);
      const own = sides.filter((side) => side.walls.includes(id));
      const long = own.reduce((best, side) => (distance(side.a, side.b) > distance(best.a, best.b) ? side : best));
      const [x, z] = minus([(long.a[0] + long.b[0]) / 2, (long.a[1] + long.b[1]) / 2], middle);
      const where = sides.indexOf(long) < outer ? (Math.abs(x) / (right - left) > Math.abs(z) / (bottom - top) ? (x < 0 ? "Left" : "Right") : z < 0 ? "Top" : "Bottom") : "Inside";
      const d = toward(...ends);
      const openings = draft.openings
        .filter(({ wallId, at }) => wallId === id && own.some(({ a, b }) => distanceToSegment(a, b, along(ends[0], d, at)) < wall.thickness / 2 + 0.05))
        .map(({ id: opening, kind, at, width }) => ({ picked: { kind: "opening" as const, id: opening }, text: `${OPENINGS[kind].label}${kind === "window" ? "" : beyond(wall, at)}`, length: width }));
      return [{ picked: { kind: "wall", id }, text: `${where} ${wall.open ? "dividing line" : "wall"}`, length: distance(long.a, long.b) }, ...openings];
    }),
  );
}

/** How wide and how high a room is where its name stands: a corner far away has no place for letters. */
export function placeAround(outlines: ReadonlyArray<readonly Point[]>, [x, z]: Point): { width: number; height: number } {
  /** The nearest sides before and behind the place, along one axis. */
  const across = (axis: 0 | 1, middle: number, level: number) => {
    let near = Infinity;
    for (const points of outlines)
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length];
        const other = axis === 0 ? 1 : 0;
        if (a[other] > level !== b[other] > level) near = Math.min(near, Math.abs(a[axis] + ((level - a[other]) / (b[other] - a[other])) * (b[axis] - a[axis]) - middle));
      });
    return near === Infinity ? 0 : near * 2;
  };
  return { width: across(0, x, z), height: across(1, z, x) };
}
