/**
 * Pieces that a door hits when it opens. With the door drawn closed, or from
 * above, that is easy to miss, and a wall that moved can push a bed there.
 */
import { gapBetween, type Shape } from "../layout/furnish/shapes";
import { isOpening } from "../model/fromPlan";
import { bodiesOf, itemOf } from "../model/sets";
import { OFF_FLOOR } from "../model/standing";
import type { Room } from "../model/types";
import { along } from "../plan/geometry";
import { doorwaysOf, type Doorway } from "../scene/doorways";
import { faceOf } from "../scene/frames";
import { roomOf } from "../scene/roomOf";
import { openSpace } from "../scene/shell";
import type { Finding } from "./findings";
import { oneLine } from "./format";
import type { ReportInput } from "./input";

/** An inch is found on site. */
const SLACK = 0.025;
/** A door goes over what is this low, such as a rug, and under what is this high, metres. */
const UNDER_LEAF = 0.03;
const DOOR_HEAD = 2;

/** The floor that each leaf of a door sweeps over, from closed to wide open. */
function sweepsOf(room: Room, { wall, u0, u1, behind }: Doorway): Shape[] {
  const { a, right, normal, length } = faceOf(room, wall);
  return behind.map(([from, to]) => {
    const wide = to - from;
    const [hinge, way] = to === u0 ? [u0, 1] : [u1, -1];
    const at = (out: number, into: number) => along(along(a, right, length / 2 + hinge + out * way), normal, into);
    const arc = [0, 15, 30, 45, 60, 75, 90].map((angle) => (angle * Math.PI) / 180);
    return [at(0, 0), ...arc.map((angle) => at(Math.cos(angle) * wide, Math.sin(angle) * wide))];
  });
}

export function blockedDoors({ document }: ReportInput): Finding[] {
  const { room, elements } = document;
  const doors = doorwaysOf(document).flatMap((doorway) => sweepsOf(room, doorway).map((sweep) => ({ id: doorway.id, spaceId: doorway.spaceId, sweep })));
  const nameOf = (id: string) => oneLine(elements.find((element) => element.id === id)!.name);
  return elements.flatMap((piece): Finding[] => {
    // What stands on a piece goes where that goes.
    if (isOpening(piece) || (!piece.wall && piece.elevation > OFF_FLOOR)) return [];
    const item = itemOf(room, piece);
    const bodies = item ? bodiesOf(item).filter(({ low, high }) => low < DOOR_HEAD && high > UNDER_LEAF) : [];
    const around = openSpace(room, roomOf(room, piece)).map(({ id }) => id);
    const hit = doors.find(({ spaceId, sweep }) => around.includes(spaceId) && bodies.some(({ shape }) => gapBetween(shape, sweep) < -SLACK));
    if (!hit) return [];
    return [
      {
        id: `in-a-door:${piece.id}`,
        severity: "problem",
        title: "In the way of a door",
        detail: `${nameOf(piece.id)}: ${nameOf(hit.id)} hits it when it opens. Move it, or make it smaller.`,
        target: { kind: "element", id: piece.id },
        tags: [],
        citations: [],
        unverified: false,
      },
    ];
  });
}
