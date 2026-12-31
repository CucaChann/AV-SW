/** Puts a plan in order after reading a drawing or changing walls. */
import { distance } from "./geometry";
import type { PlanDraft, PlanOpening, PlanWall, Point } from "./types";

/** Metres of wall that stay beside an opening. */
export const JAMB = 0.02;
/** Smaller openings are of no use to anyone. */
export const NARROWEST = 0.2;

export function wallEnds({ plan }: Pick<PlanDraft, "plan">, wall: PlanWall): [Point, Point] | null {
  const [from, to] = [wall.from, wall.to].map((id) => plan.corners.find((corner) => corner.id === id));
  return from && to ? [[from.x, from.z], [to.x, to.z]] : null;
}

/** An opening inside its wall: moved, or made narrower when the wall became too short; null when there is no room left for it. */
export function holdOpening(opening: PlanOpening, length: number): PlanOpening | null {
  const width = Math.min(opening.width, length - JAMB * 2);
  if (width < NARROWEST) return null;
  const at = Math.min(length - JAMB - width / 2, Math.max(JAMB + width / 2, opening.at));
  return width === opening.width && at === opening.at ? opening : { ...opening, width, at };
}

/**
 * Joins corners in the same place, drops walls without length and corners
 * without walls, and keeps every opening inside its wall. Rooms are left to
 * `placeRooms`.
 */
export function tidyDraft(draft: PlanDraft, within = 0.005): PlanDraft {
  const { plan } = draft;
  const known: typeof plan.corners = [];
  const became = new Map<string, string>();
  for (const corner of plan.corners) {
    const same = known.find((other) => distance([other.x, other.z], [corner.x, corner.z]) <= within);
    became.set(corner.id, (same ?? corner).id);
    if (!same) known.push(corner);
  }
  const seen = new Set<string>();
  const walls = plan.walls.flatMap((wall) => {
    const [from, to] = [became.get(wall.from), became.get(wall.to)];
    // Of two walls between the same corners the first one stays.
    const pair = [from, to].sort().join(" ");
    if (from === undefined || to === undefined || from === to || seen.has(pair)) return [];
    seen.add(pair);
    return from === wall.from && to === wall.to ? [wall] : [{ ...wall, from, to }];
  });
  const used = new Set(walls.flatMap(({ from, to }) => [from, to]));
  const corners = known.filter(({ id }) => used.has(id));
  const tidied = { ...plan, corners, walls };
  const openings = draft.openings.flatMap((opening) => {
    const wall = walls.find(({ id }) => id === opening.wallId);
    const ends = wall && !wall.open && wallEnds({ plan: tidied }, wall);
    return (ends && holdOpening(opening, distance(...ends))) || [];
  });
  return { plan: tidied, openings };
}
