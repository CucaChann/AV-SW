/** Things in a plan that are probably not meant, for the list beside it. */
import { along, distance, distanceToSegment, toward } from "../../plan/geometry";
import type { PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { PlanDraft, Point } from "../../plan/types";
import type { Picked } from "./pick";

export type Check = { text: string; at: Point; picked?: Picked };

/** A thick, short piece that stands free is a chimney or a column. */
const standsFree = (thickness: number, length: number) => thickness >= 0.25 && length < thickness * 8;

/** Ends of walls that touch nothing. */
export function looseEnds({ plan }: PlanDraft): Array<{ corner: string; at: Point }> {
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const count = new Map<string, number>();
  for (const { from, to } of plan.walls) for (const id of [from, to]) count.set(id, (count.get(id) ?? 0) + 1);
  return plan.walls.flatMap((wall) => {
    const ends = [wall.from, wall.to].flatMap((corner) => {
      const at = places.get(corner);
      if (!at || (count.get(corner) ?? 0) > 1) return [];
      const held = plan.walls.some((other) => {
        const [a, b] = [places.get(other.from), places.get(other.to)];
        return other !== wall && a && b && distanceToSegment(a, b, at) <= other.thickness / 2 + 0.03;
      });
      return held ? [] : [{ corner, at }];
    });
    return ends.length === 2 && standsFree(wall.thickness, distance(ends[0].at, ends[1].at)) ? [] : ends;
  });
}

/** Notes about the drawing that the checks below give too, with the place and only as long as they are true. */
export const isChecked = (note: string) => /\bends? in the open\b|^No closed rooms/.test(note);

const plural = (count: number, one: string, many: string) => (count === 1 ? one : `${count} ${many}`);

export function checksOf(draft: PlanDraft, rooms: readonly PlacedRoom[]): Check[] {
  const checks: Check[] = [];
  const { walls } = draft.plan;
  if (walls.length === 0) return [];
  const away = ({ area }: PlacedRoom, p: Point) => Math.min(...[area.sides, ...area.holes].flat().map(({ a, b }) => distanceToSegment(a, b, p)));
  const nearest = (p: Point) => rooms.map((item) => ({ item, away: away(item, p) })).sort((one, two) => one.away - two.away)[0]?.item;
  // One line for the ends near the same room.
  const loose = new Map<string, Array<{ corner: string; at: Point }>>();
  for (const end of looseEnds(draft)) {
    const near = nearest(end.at)?.room.name ?? "";
    loose.set(near, [...(loose.get(near) ?? []), end]);
  }
  for (const [name, ends] of loose) checks.push({ text: `${plural(ends.length, "A wall ends", "walls end")} in the open${name ? ` near ${name}` : ""}`, at: ends[0].at, picked: { kind: "corner", id: ends[0].corner } });
  if (rooms.length === 0) checks.push({ text: "The walls don't close around a room yet", at: [draft.plan.corners[0].x, draft.plan.corners[0].z] });
  const ways = draft.openings.flatMap(({ kind, wallId, at }) => {
    const wall = walls.find(({ id }) => id === wallId);
    const ends = kind !== "window" && wall && wallEnds(draft, wall);
    return ends ? [{ wallId, at: along(ends[0], toward(...ends), at), near: wall.thickness / 2 + 0.05 }] : [];
  });
  for (const { room, area } of rooms.length > 1 ? rooms : []) {
    const sides = [area.sides, ...area.holes].flat();
    const reached = sides.some(({ a, b, walls: behind }) => behind.length === 0 || ways.some(({ wallId, at, near }) => behind.includes(wallId) && distanceToSegment(a, b, at) <= near));
    if (!room.shaft && !reached) checks.push({ text: `${room.name} has no door`, at: [room.x, room.z], picked: { kind: "room", id: room.id } });
  }
  return checks;
}
