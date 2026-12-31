/** Puts a plan in order after reading a drawing or changing walls. */
import { distance } from "./geometry";
import type { PlanCorner, PlanDraft, PlanOpening, PlanWall, Point } from "./types";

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

/** The same opening in a wall that runs the other way: its hinges and its sides change places. */
export function turnedOpening(opening: PlanOpening): PlanOpening {
  const { hinge, opens } = opening;
  return { ...opening, ...(hinge ? { hinge: hinge === "from" ? "to" : "from" } : {}), ...(opens ? { opens: opens === "left" ? "right" : "left" } : {}) };
}

/** A wall is level or upright when its ends differ by less than this, metres. */
const LEVEL = 1e-4;

/**
 * Two corners that become one lie a hair apart, and a wall that was level is a
 * hair off then. Its other end gives way where the walls there allow it.
 */
function straightened({ corners: before, walls: were }: PlanDraft["plan"], walls: readonly PlanWall[], became: ReadonlyMap<string, string>, corners: PlanCorner[]): PlanCorner[] {
  if ([...became].every(([id, now]) => id === now)) return corners;
  const old = new Map(before.map((corner) => [corner.id, corner]));
  const now = new Map(corners.map((corner) => [corner.id, corner]));
  for (const wall of were) {
    const [a, b] = [wall.from, wall.to].map((id) => ({ id, joined: became.get(id) !== id, was: old.get(id), is: now.get(became.get(id) ?? "") }));
    if (a.joined === b.joined || !a.was || !b.was || !a.is || !b.is || a.is === b.is) continue;
    const [fixed, free] = a.joined ? [a.is, b.is] : [b.is, a.is];
    for (const axis of ["x", "z"] as const) {
      const across = axis === "x" ? "z" : "x";
      if (Math.abs(a.was[axis] - b.was[axis]) > LEVEL || Math.abs(a.was[across] - b.was[across]) < LEVEL || fixed[axis] === free[axis]) continue;
      const others = walls.filter(({ from, to }) => (from === free.id || to === free.id) && from !== fixed.id && to !== fixed.id);
      const slides = others.every(({ from, to }) => Math.abs((now.get(from)?.[across] ?? 0) - (now.get(to)?.[across] ?? Infinity)) <= LEVEL);
      if (slides) now.set(free.id, { ...free, [axis]: fixed[axis] });
    }
  }
  return corners.map(({ id }) => now.get(id)!);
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
  // Of two walls between the same corners the first one stays, but a real wall before a dividing line.
  const stays = new Map<string, PlanWall>();
  /** Walls that are gone, and the one in their place. */
  const instead = new Map<string, { wall: PlanWall; turned: boolean }>();
  const put = plan.walls.flatMap((wall): Array<{ pair: string; wall: PlanWall }> => {
    const [from, to] = [became.get(wall.from), became.get(wall.to)];
    if (from === undefined || to === undefined || from === to) return [];
    return [{ pair: [from, to].sort().join(" "), wall: from === wall.from && to === wall.to ? wall : { ...wall, from, to } }];
  });
  for (const { pair, wall } of put) if (!stays.has(pair) || (stays.get(pair)!.open && !wall.open)) stays.set(pair, wall);
  for (const { pair, wall } of put) if (stays.get(pair) !== wall) instead.set(wall.id, { wall: stays.get(pair)!, turned: stays.get(pair)!.from !== wall.from });
  const walls = put.flatMap(({ pair, wall }) => (stays.get(pair) === wall ? [wall] : []));
  const used = new Set(walls.flatMap(({ from, to }) => [from, to]));
  const corners = straightened(plan, walls, became, known.filter(({ id }) => used.has(id)));
  const tidied = { ...plan, corners, walls };
  const openings = draft.openings.flatMap((given) => {
    // A wall that was laid over another one brings its doors and windows along.
    const other = instead.get(given.wallId);
    const span = other && wallEnds({ plan: tidied }, other.wall);
    const opening = !other || !span ? given : other.turned ? { ...turnedOpening(given), wallId: other.wall.id, at: distance(...span) - given.at } : { ...given, wallId: other.wall.id };
    const wall = walls.find(({ id }) => id === opening.wallId);
    const ends = wall && !wall.open && wallEnds({ plan: tidied }, wall);
    return (ends && holdOpening(opening, distance(...ends))) || [];
  });
  return { plan: tidied, openings };
}
