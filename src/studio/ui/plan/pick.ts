/** Tells what is under the pointer. */
import { boundsOf, distance, distanceToSegment, isInside, shareAlong } from "../../plan/geometry";
import type { PlacedRoom } from "../../plan/rooms";
import { pointsOf } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { PlanDraft, PlanWall, Point } from "../../plan/types";

export type Picked = { kind: "corner" | "wall" | "opening" | "room"; id: string };

export const samePick = (a: Picked | null, b: Picked | null) => a?.kind === b?.kind && a?.id === b?.id;

export type WallPlace = { wall: PlanWall; ends: [Point, Point]; /** Metres from its first corner. */ at: number; /** Distance from its middle line. */ away: number };

/** The wall nearest to a place, by its face and not its middle line, so that thick walls are no easier to miss. */
export function nearestWall(draft: PlanDraft, p: Point, reach: number, dividers = true): WallPlace | null {
  let best: WallPlace | null = null;
  let least = reach;
  for (const wall of draft.plan.walls) {
    const ends = (dividers || !wall.open) && wallEnds(draft, wall);
    if (!ends) continue;
    const away = distanceToSegment(...ends, p);
    const gap = Math.max(0, away - (wall.open ? 0 : wall.thickness / 2));
    if (gap > least || (best && gap === least && away >= best.away)) continue;
    least = gap;
    best = { wall, ends, at: shareAlong(...ends, p) * distance(...ends), away };
  }
  return best;
}

/** Zoomed out, a finger covers whole rooms. Nothing is picked from farther away than this part of its own size. */
const PART = 0.18;

/** Corners come first, then openings, walls and rooms: the smaller a thing, the harder it is to hit. */
export function pickAt(draft: PlanDraft, rooms: readonly PlacedRoom[], p: Point, reach: number, only?: Picked["kind"]): Picked | null {
  const want = (kind: Picked["kind"]) => !only || only === kind;
  const room = rooms.find(({ area }) => isInside(pointsOf(area.sides), p) && !area.holes.some((hole) => isInside(pointsOf(hole), p)));
  const { left, right, top, bottom } = room ? boundsOf(pointsOf(room.area.sides)) : { left: 0, right: Infinity, top: 0, bottom: Infinity };
  const near = Math.min(reach, Math.min(right - left, bottom - top) * PART);

  let corner: { id: string; share: number } | null = null;
  if (want("corner")) {
    for (const { id, x, z } of draft.plan.corners) {
      const away = distance([x, z], p);
      if (away >= reach) continue;
      const lengths = draft.plan.walls.flatMap((wall) => {
        const ends = (wall.from === id || wall.to === id) && wallEnds(draft, wall);
        return ends ? [distance(...ends)] : [];
      });
      const share = away / Math.min(reach * 0.8, near * 1.5, Math.max(near * 0.5, Math.min(...lengths) * PART));
      if (share < 1 && share < (corner?.share ?? 1)) corner = { id, share };
    }
  }
  const host = want("opening") || want("wall") ? nearestWall(draft, p, near) : null;
  const opening = want("opening") && host ? draft.openings.find(({ wallId, at, width }) => wallId === host.wall.id && Math.abs(host.at - at) <= width / 2) : undefined;
  // On a door, only what is right at the corner means the corner.
  if (corner && (!opening || corner.share < 0.5)) return { kind: "corner", id: corner.id };
  if (opening) return { kind: "opening", id: opening.id };
  if (want("wall") && host) return { kind: "wall", id: host.wall.id };
  return want("room") && room ? { kind: "room", id: room.room.id } : null;
}
