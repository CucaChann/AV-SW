/** The walls, doors and windows of a room as a list: to reach them without a pointer, and to find small ones quickly. */
import { along, boundsOf, distance, distanceToSegment, inward, isInside, minus, toward } from "../../plan/geometry";
import { OPENINGS } from "../../plan/openings";
import { pointsOf, type PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { PlanDraft, PlanWall, Point } from "../../plan/types";
import type { Picked } from "./pick";

/** The room at a place; undefined outside. */
export const roomAt = (rooms: readonly PlacedRoom[], p: Point) => rooms.find(({ area }) => isInside(pointsOf(area.sides), p) && !area.holes.some((hole) => isInside(pointsOf(hole), p)));

/** The rooms on both sides of a place in a wall: to the left of its direction, and to the right. */
export function besides(draft: PlanDraft, rooms: readonly PlacedRoom[], wall: PlanWall, at: number): [string, string] {
  const ends = wallEnds(draft, wall);
  if (!ends) return ["", ""];
  const place = along(ends[0], toward(...ends), at);
  const side = inward(toward(...ends));
  const away = (wall.open ? 0 : wall.thickness / 2) + 0.08;
  const name = (depth: number) => {
    const found = roomAt(rooms, along(place, side, depth));
    return draft.plan.rooms.find(({ id }) => id === found?.room.id)?.name ?? "Outside";
  };
  return [name(-away), name(away)];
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
