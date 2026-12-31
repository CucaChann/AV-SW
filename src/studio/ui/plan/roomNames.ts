/** Names for the rooms that come to be while a plan is corrected. */
import { namesOf } from "../../plan/detect/names";
import type { SheetText } from "../../plan/read";
import { roomsOf } from "../../plan/edit";
import { depthInside } from "../../plan/geometry";
import { pointsOf } from "../../plan/rooms";
import type { PlanDraft, PlanRoom, Point } from "../../plan/types";

/** A word of the drawing: as it is read, in metres, and where it is in the plan now. */
export type Written = { word: Omit<SheetText, "layer">; at: Point };

/** So many steps back a room is still known. */
const KNOWN = 60;
const NUMBERED = /^Room \d+$/;

const lowered = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/**
 * A room that was open for a while, as when one of its walls is drawn anew, gets
 * its name and height back. Rooms that are new, or a part of what was one open
 * space, are called what the drawing calls them.
 */
export function withKnownNames(past: readonly PlanDraft[], was: PlanDraft, next: PlanDraft, words: readonly Written[] = []): PlanDraft {
  if (next.plan === was.plan) return next;
  const before = new Map(roomsOf(was.plan).rooms.map(({ room, area }) => [room.id, area.size]));
  const housed = new Set(next.plan.rooms.map(({ id }) => id));
  const states = [...past.slice(-KNOWN), was].reverse();
  const names = new Map<string, PlanRoom>();
  for (const { room, area } of roomsOf(next.plan).rooms) {
    const size = before.get(room.id);
    if (size !== undefined && Math.abs(size - area.size) < 0.01) continue;
    const [outline, holes] = [pointsOf(area.sides), area.holes.map(pointsOf)];
    const depth = (p: Point) => depthInside(outline, holes, p);
    const gone = size === undefined ? lastIn(states, housed, depth) : undefined;
    if (gone) {
      housed.add(gone.id);
      names.set(room.id, { ...gone, x: room.x, z: room.z });
      continue;
    }
    const drawn = namesOf(words.filter(({ at }) => depth(at) > 0).map(({ word }) => word));
    const parts = room.name.toLowerCase().split(", ");
    const divided = size !== undefined && drawn.length < parts.length && drawn.every((name) => parts.includes(name.toLowerCase()));
    if (drawn.length > 0 && (NUMBERED.test(room.name) || divided)) names.set(room.id, { ...room, name: drawn.map((name, i) => (i === 0 ? name : lowered(name))).join(", ") });
  }
  return names.size === 0 ? next : { ...next, plan: roomsOf({ ...next.plan, rooms: next.plan.rooms.map((room) => names.get(room.id) ?? room) }).plan };
}

/** The room that was in a space the last time it was closed. */
function lastIn(states: readonly PlanDraft[], housed: ReadonlySet<string>, depth: (p: Point) => number): PlanRoom | undefined {
  for (const { plan } of states) {
    const [deepest] = plan.rooms.filter(({ id }) => !housed.has(id)).map((room) => ({ room, deep: depth([room.x, room.z]) })).filter(({ deep }) => deep > 0).sort((one, two) => two.deep - one.deep);
    if (deepest) return deepest.room;
  }
  return undefined;
}

/** Tells that doors and windows went because their wall got too short: nobody should lose one without noticing. */
export function lostOpenings(was: PlanDraft, next: PlanDraft): string {
  if (next.openings.length >= was.openings.length) return "";
  const [kept, walls] = [new Set(next.openings.map(({ id }) => id)), new Set(next.plan.walls.map(({ id }) => id))];
  const lost = was.openings.filter(({ id, wallId }) => !kept.has(id) && walls.has(wallId));
  if (lost.length === 0) return "";
  if (lost.length > 1) return `${lost.length} doors or windows no longer fit and are gone. Undo brings them back.`;
  return `A ${lost[0].kind === "window" ? "window" : lost[0].kind === "passage" ? "passage" : "door"} no longer fits and is gone. Undo brings it back.`;
}
