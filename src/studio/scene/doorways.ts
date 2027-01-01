/** The floor that doors and passages need: where their leaves swing, and a clear way through. */
import type { Element, StudioDocument } from "../model/types";
import { along, minus, dot2 } from "../plan/geometry";
import { useOf } from "../plan/roomKind";
import type { Point } from "../plan/types";
import { getElementDefinition } from "./elements";
import { paramValue } from "./elements/builder";
import { faceOf } from "./frames";
import { beyond, shellOf, type Face, type Space } from "./shell";

/** One side of a door, a passage or a glass door. */
export type Doorway = {
  /** The element it belongs to. */
  id: string;
  spaceId: string;
  wall: string;
  /** Left and right end of the opening, metres from the middle of that wall. */
  u0: number;
  u1: number;
  /** Corners of the floor that has to stay free. None in a closet that people only reach into. */
  floor: Point[];
  /** Corners of the part that leaves swing over: a rug there would stop them. None where nothing swings. */
  swing: Point[];
  /** Stretches of that wall that a leaf covers when it stands wide open. */
  behind: Array<[number, number]>;
  /** The room it leads to; null outdoors. */
  to: string | null;
};

/** Depth of the clear way on either side, metres. */
export const CLEAR_WAY = 0.9;
/** Casings, and handles of leaves that stand open, reach this far past the opening. */
const BESIDE = 0.08;
/** A little air in front of a leaf at its widest. */
const PAST_LEAF = 0.04;
/** A closet no deeper than this is reached into. */
const REACHED_INTO = 1.1;
/** Narrower stretches of an opening are slivers beside the end of a wall. */
const SLIVER = 0.35;
/** Glass that starts this low and is at least this wide and tall is a door as well. */
const GLASS_DOOR = { sill: 0.05, width: 0.6, height: 1.8 };

const value = (element: Element, key: string) => paramValue(getElementDefinition(element.kind)!, element, key);

/** Whether people go through it. */
export function isWayThrough(element: Element) {
  if (!element.wall) return false;
  if (element.kind === "door" || element.kind === "passage" || element.kind === "garage-door") return true;
  return element.kind === "window" && element.elevation < GLASS_DOOR.sill && value(element, "width") >= GLASS_DOOR.width && value(element, "height") >= GLASS_DOOR.height;
}

/** The leaves of a door that open into the room it hangs in: how wide they are, and on which sides they have hinges. Only one that leads outdoors can open outward. */
function leavesOf(element: Element, outdoors: boolean) {
  if (element.kind !== "door" || (outdoors && value(element, "outward") === 1)) return { wide: 0, left: false, right: false };
  const width = value(element, "width");
  const two = (value(element, "leaves") || (width > 1.2 ? 2 : 1)) === 2;
  return { wide: two ? width / 2 : width, left: two || value(element, "hinges") === 0, right: two || value(element, "hinges") === 1 };
}

/** Straight ahead from a place on a wall, to where the room ends. */
function depthAt({ outline, holes }: Space, { a, right, normal, length }: Face, u: number) {
  const from = along(a, right, length / 2 + u);
  let least = Infinity;
  for (const loop of [outline, ...holes]) {
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length];
      const [s, t] = [p, q].map((end) => dot2(minus(end, from), right));
      if (Math.min(s, t) > 0 || Math.max(s, t) <= 0) return;
      const [near, far] = [p, q].map((end) => dot2(minus(end, from), normal));
      const depth = near + ((far - near) * s) / (s - t);
      if (depth > 0.01) least = Math.min(least, depth);
    });
  }
  return least;
}

/** Every side of every door and passage, with the floor that has to stay free there. */
export function doorwaysOf({ room, elements }: Pick<StudioDocument, "room" | "elements">): Doorway[] {
  const { spaces } = shellOf(room);
  const spaceOf = (face: Face) => spaces.find(({ id }) => id === face.spaceId)!;
  return elements.filter(isWayThrough).flatMap((element): Doorway[] => {
    const face = faceOf(room, element.wall!);
    const half = value(element, "width") / 2;
    const [u0, u1] = [element.along - half, element.along + half];
    const next = beyond(room, face, u0, u1)?.walls ?? [];
    const leaves = leavesOf(element, next.length === 0);
    const behind: Doorway["behind"] = [...(leaves.left ? [[u0 - leaves.wide, u0] as [number, number]] : []), ...(leaves.right ? [[u1, u1 + leaves.wide] as [number, number]] : [])];
    const side = (own: Face, left: number, right: number, leaf: number, to: string | null): Doorway => {
      const space = spaceOf(own);
      const reached = useOf(space) === "closet" && depthAt(space, own, (left + right) / 2) < REACHED_INTO;
      const at = (u: number, v: number) => along(along(own.a, own.right, own.length / 2 + u), own.normal, v);
      const deep = Math.max(CLEAR_WAY, leaf);
      const part = (beside: number, depth: number) => [at(left - beside, 0), at(right + beside, 0), at(right + beside, depth), at(left - beside, depth)];
      return { id: element.id, spaceId: own.spaceId, wall: own.id, u0: left, u1: right, floor: reached ? [] : part(BESIDE, deep), swing: leaf > 0 ? part(0.02, leaf) : [], behind: leaf > 0 ? behind : [], to };
    };
    return [
      side(face, u0, u1, leaves.wide > 0 ? leaves.wide + PAST_LEAF : 0, next[0]?.face.spaceId ?? null),
      ...next.filter((wall) => wall.u1 - wall.u0 > Math.min(SLIVER, half)).map((wall) => side(wall.face, wall.u0, wall.u1, 0, face.spaceId)),
    ];
  });
}
