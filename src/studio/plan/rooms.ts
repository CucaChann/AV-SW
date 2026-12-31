/** Keeps the list of rooms in step with the spaces between the walls. */
import { newId } from "../model/operations";
import { depthInside, roomiestPoint } from "./geometry";
import { outlineOf, type Area, type PlanOutline, type Side } from "./outline";
import type { FloorPlan, PlanRoom, Point } from "./types";

/** Anything smaller is a gap between walls and not a room, square metres. */
export const SMALLEST_ROOM = 0.4;
/** A room whose walls moved past its middle is looked for this far around, metres. */
const NEARBY = 2;

export type PlacedRoom = { room: PlanRoom; area: Area };

export const pointsOf = (sides: Side[]): Point[] => sides.map(({ a }) => a);

/** How far a point is inside an area; negative outside. */
const depthIn = (area: Area, p: Point) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), p);

function nextName(rooms: PlanRoom[]) {
  const numbers = rooms.map(({ name }) => Number(/^Room (\d+)$/.exec(name)?.[1] ?? 0));
  return `Room ${Math.max(0, ...numbers) + 1}`;
}

/**
 * Gives every space between walls its room. Rooms keep their names and heights
 * while their walls move, spaces without one get a new one, and a room goes when
 * its walls do. The same plan comes back when nothing changed.
 */
export function placeRooms(plan: FloorPlan, outline: PlanOutline = outlineOf(plan)): { plan: FloorPlan; rooms: PlacedRoom[]; outline: PlanOutline } {
  const areas = outline.areas.filter(({ size }) => size >= SMALLEST_ROOM);
  const owners = new Map<Area, PlanRoom>();
  for (const area of areas) {
    // Of two rooms in one space, the one farther from the walls belongs there: the other came through a wall that moved, or is the smaller one of two that were joined.
    const [deepest] = plan.rooms.map((room) => ({ room, depth: depthIn(area, [room.x, room.z]) })).filter(({ depth }) => depth > 0).sort((one, two) => two.depth - one.depth);
    if (deepest) owners.set(area, deepest.room);
  }
  const housed = new Set(owners.values());
  const homeless = plan.rooms.filter((room) => !housed.has(room));
  // A wall was moved across the middle of a room: it is still the same room, on the other side of that wall.
  const moves = homeless
    .flatMap((room) => areas.filter((area) => !owners.has(area)).map((area) => ({ room, area, gap: -depthIn(area, [room.x, room.z]) })))
    .filter(({ gap }) => gap < NEARBY)
    .sort((one, two) => one.gap - two.gap);
  const settled = new Set<PlanRoom>();
  for (const { room, area } of moves) {
    if (owners.has(area) || settled.has(room)) continue;
    owners.set(area, room);
    settled.add(room);
  }

  const kept = plan.rooms.filter((room) => [...owners.values()].includes(room));
  const names = [...kept];
  const placed = new Map<PlanRoom | Area, PlacedRoom>();
  // New rooms are numbered from the top left, the way a plan is read.
  const reading = [...areas].sort((one, two) => {
    const [a, b] = [one, two].map((area) => roomiestPoint(pointsOf(area.sides), area.holes.map(pointsOf)).point);
    return Math.abs(a[1] - b[1]) > 1 ? a[1] - b[1] : a[0] - b[0];
  });
  for (const area of reading) {
    const { point } = roomiestPoint(pointsOf(area.sides), area.holes.map(pointsOf));
    const [x, z] = point.map((value) => Math.round(value * 1000) / 1000);
    const owner = owners.get(area);
    if (owner) {
      placed.set(owner, { room: owner.x === x && owner.z === z ? owner : { ...owner, x, z }, area });
      continue;
    }
    const room: PlanRoom = { id: newId("room"), name: nextName(names), x, z };
    names.push(room);
    placed.set(area, { room, area });
  }
  const rooms = [...kept.map((room) => placed.get(room)!), ...reading.flatMap((area) => placed.get(area) ?? [])];
  const same = rooms.length === plan.rooms.length && rooms.every(({ room }, i) => room === plan.rooms[i]);
  return { plan: same ? plan : { ...plan, rooms: rooms.map(({ room }) => room) }, rooms, outline };
}
