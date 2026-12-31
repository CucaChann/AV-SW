/** Things in a plan that are probably not meant, for the list beside it. */
import { along, distance, distanceToSegment, toward } from "../../plan/geometry";
import type { PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { FloorPlan, PlanDraft, PlanWall, Point } from "../../plan/types";
import type { Picked } from "./pick";
import { LineIndex, type Segment } from "./snap";

export type Check = { text: string; at: Point; picked?: Picked };

/** A thick, short piece that stands free is a chimney or a column. */
const standsFree = (thickness: number, length: number) => thickness >= 0.25 && length < thickness * 8;

const NEAR = 0.03;

/** Walls that touch each other, in groups; the longest group comes first. */
function groupsOf({ corners, walls }: FloorPlan): PlanWall[][] {
  const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const lines = walls.flatMap(({ from, to }): Segment[] => [[places.get(from) ?? [0, 0], places.get(to) ?? [0, 0]]]);
  const number = new Map(lines.map((line, i) => [line, i]));
  const index = new LineIndex(lines);
  const reach = Math.max(0, ...walls.map(({ thickness }) => thickness)) / 2 + NEAR;
  const next = walls.map((_, i) => i);
  const last = (i: number) => {
    while (next[i] !== i) i = next[i];
    return i;
  };
  lines.forEach((line, i) => {
    for (const end of line)
      for (const other of index.near(end, reach)) {
        const k = number.get(other) ?? i;
        if (distanceToSegment(...other, end) <= walls[k].thickness / 2 + NEAR) next[last(i)] = last(k);
      }
  });
  const groups = new Map<number, { walls: PlanWall[]; long: number }>();
  walls.forEach((wall, i) => {
    const group = groups.get(last(i)) ?? { walls: [], long: 0 };
    group.walls.push(wall);
    group.long += distance(...lines[i]);
    groups.set(last(i), group);
  });
  return [...groups.values()].sort((a, b) => b.long - a.long).map((group) => group.walls);
}

/** The walls of the house, and pieces that stand alone: often letters or lines of the drawing that were taken for walls. */
export function sortWalls(plan: FloorPlan, rooms: readonly PlacedRoom[]): { house: PlanWall[]; alone: PlanWall[][] } {
  const around = new Set(rooms.flatMap(({ area }) => area.sides.flatMap(({ walls }) => walls)));
  const groups = groupsOf(plan);
  const belongs = (walls: PlanWall[]) => (around.size === 0 ? walls === groups[0] : walls.some(({ id }) => around.has(id)));
  return { house: groups.filter(belongs).flat(), alone: groups.filter((walls) => !belongs(walls)) };
}

/** Ends of walls that touch nothing. */
export function looseEnds({ plan }: PlanDraft): Array<{ corner: string; wall: string; at: Point }> {
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const count = new Map<string, number>();
  for (const { from, to } of plan.walls) for (const id of [from, to]) count.set(id, (count.get(id) ?? 0) + 1);
  return plan.walls.flatMap((wall) => {
    const ends = [wall.from, wall.to].flatMap((corner) => {
      const at = places.get(corner);
      if (!at || (count.get(corner) ?? 0) > 1) return [];
      const held = plan.walls.some((other) => {
        const [a, b] = [places.get(other.from), places.get(other.to)];
        return other !== wall && a && b && distanceToSegment(a, b, at) <= other.thickness / 2 + NEAR;
      });
      return held ? [] : [{ corner, wall: wall.id, at }];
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
  // One line for what is near the same room.
  const gather = <T extends { at: Point }>(items: readonly T[], say: (some: T[]) => string, pick: (one: T) => Picked) => {
    const places = new Map<string, T[]>();
    for (const item of items) {
      const name = nearest(item.at)?.room.name ?? "";
      places.set(name, [...(places.get(name) ?? []), item]);
    }
    for (const [name, some] of places) checks.push({ text: `${say(some)}${name ? ` near ${name}` : ""}`, at: some[0].at, picked: pick(some[0]) });
  };
  const alone = sortWalls(draft.plan, rooms).alone.flatMap((pieces) => {
    const ends = wallEnds(draft, pieces[0]);
    if (!ends || (pieces.length === 1 && standsFree(pieces[0].thickness, distance(...ends)))) return [];
    return [{ at: along(ends[0], toward(...ends), distance(...ends) / 2), ids: pieces.map(({ id }) => id) }];
  });
  const apart = new Set(alone.flatMap(({ ids }) => ids));
  gather(looseEnds(draft).filter(({ wall }) => !apart.has(wall)), (ends) => `${plural(new Set(ends.map(({ wall }) => wall)).size, "A wall ends", "walls end")} in the open`, ({ corner }) => ({ kind: "corner", id: corner }));
  // Picked at once, so that Delete takes it away.
  gather(alone, ({ length }) => (length === 1 ? "A piece of wall stands alone" : `${length} pieces of wall stand alone`), ({ ids }) => ({ kind: "wall", id: ids[0] }));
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
