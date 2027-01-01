/**
 * Which pieces belong together: a bed with its nightstands, bench and rug, a table
 * with its chairs, a shower with its glass. They keep their places to each other when
 * walls move, and what stands against a wall goes with that wall.
 */
import { model, onFloor, onWall, type Item, type Solid } from "../layout/furnish/pieces";
import { gapBetween, type Shape } from "../layout/furnish/shapes";
import { along, dot2, minus, signedArea } from "../plan/geometry";
import type { Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { elementFrame, faceOf } from "../scene/frames";
import { getFurniture } from "../scene/furniture";
import { roomOf } from "../scene/roomOf";
import { openSpace, type Face } from "../scene/shell";
import { onCeiling } from "./placement";
import { OFF_FLOOR } from "./standing";
import type { Element, Fixture, LinearRun, Room, Vec3 } from "./types";

/** Pieces closer than this belong together: nobody walks between them, metres. */
const TOGETHER = 0.2;
/** A piece this close to a wall stands against it. */
const AGAINST = 0.12;
/** A sheet of glass this close to the fittings of a shower closes it off. */
const BEFORE_SHOWER = 0.4;
/** Pieces on a wall that others are put around. */
const LEADS = new Set(["bed", "headboard", "vanity", "shower"]);

export type PieceSet = {
  pieces: Element[];
  /** The piece on a wall that the others are put around. */
  leader: Element | null;
  /** Without such a piece, the walls that it stands against. */
  walls: Face[];
  /** The place it is held at: at those walls, or in its middle. */
  at: Point;
};

/** The space a piece takes up. Null for what is in the ceiling or unknown to this version. */
export function itemOf(room: Room, element: Element): Item | null {
  const { kind, name, modelId, params, wall, elevation } = element;
  const isModel = kind === "model";
  if (element.ceiling || (isModel ? wall || !getFurniture(modelId) : !getElementDefinition(kind))) return null;
  if (wall) return onWall(kind, name, faceOf(room, wall), element.along, { params }, elevation);
  const spot = { at: [element.x, element.z] as Point, turn: element.rotation };
  const item = isModel ? model(modelId!, name, spot, params.scale > 0 ? params.scale : 1) : onFloor(kind, name, spot, { params }, roomOf(room, element).height);
  return { ...item, solids: item.solids.map(({ shape, low, high }) => ({ shape, low: low + elevation, high: high + elevation })) };
}

/** A rug is so thin that it has no body of its own. */
export const bodiesOf = ({ solids, base }: Item): Solid[] => (solids.length > 0 || !base ? solids : [{ shape: base, low: 0, high: 0.015 }]);

const isRug = ({ kind }: Element) => kind === "rug";
const areaOf = (item: Item) => Math.max(0, ...bodiesOf(item).map(({ shape }) => Math.abs(signedArea(shape))));
const isNear = (item: Item, shape: Shape, within: number) => bodiesOf(item).some((body) => gapBetween(body.shape, shape) < within);

/** The loose piece that a pendant or a line of light on cables hangs over, such as a table. The light goes where that goes. */
export function hangsOver(room: Room, elements: readonly Element[], light: Fixture | LinearRun): Element | undefined {
  const [from, to] = "mount" in light ? [light.position, light.position] : [light.start, light.end];
  const [x, y, z] = from.map((value, axis) => (value + to[axis]) / 2) as Vec3;
  const hangs = "mount" in light ? light.mount === "pendant" : !light.slotId && light.normal[1] < -0.7 && !onCeiling(room, [x, y, z]);
  if (!hangs) return undefined;
  return elements.find((element) => {
    const item = element.wall || isRug(element) ? null : itemOf(room, element);
    return item && isNear(item, [[x, z], [x + 0.001, z]], 0);
  });
}

/** The pieces of a home in sets, most of them of a single piece. `elements` are those that don't stand on another one. */
export function setsOf(room: Room, elements: readonly Element[]): PieceSet[] {
  const items = new Map(elements.flatMap((element) => {
    const item = element.wall && !LEADS.has(element.kind) ? null : element.elevation > OFF_FLOOR && !element.wall ? null : itemOf(room, element);
    return item ? [[element, item] as const] : [];
  }));
  const belong = (one: Element, other: Element) => {
    if (!openSpace(room, roomOf(room, one)).includes(roomOf(room, other))) return false;
    const has = (kind: string) => one.kind === kind || other.kind === kind;
    // A shower has its glass and nothing else, and other glass stays where it was put up.
    if ((has("shower") || has("glass-screen")) && !(has("shower") && has("glass-screen"))) return false;
    // What stands beside a rug has nothing to do with it.
    const within = has("shower") ? BEFORE_SHOWER : has("rug") ? 0 : TOGETHER;
    return bodiesOf(items.get(other)!).some(({ shape }) => isNear(items.get(one)!, shape, within));
  };
  const sets = new Map([...items.keys()].map((element) => [element, [element]]));
  const all = [...items.keys()];
  all.forEach((one, i) => all.slice(0, i).forEach((other) => {
    if (sets.get(one) === sets.get(other) || !belong(one, other)) return;
    const both = [...sets.get(one)!, ...sets.get(other)!];
    for (const piece of both) sets.set(piece, both);
  }));
  return [...new Set(sets.values())].map((pieces): PieceSet => {
    const area = (of: readonly Element[]) => of.reduce((sum, piece) => sum + (isRug(piece) ? 0 : areaOf(items.get(piece)!)), 0);
    const [leader = null] = pieces.filter(({ wall }) => wall).sort((one, two) => areaOf(items.get(two)!) - areaOf(items.get(one)!));
    if (leader) {
      const { origin } = elementFrame(room, { ...leader, params: { ...leader.params, offset: 0 } });
      return { pieces, leader, walls: [], at: [origin[0], origin[2]] };
    }
    const walls = [...new Set(pieces.flatMap((piece) => roomOf(room, piece).faces))].filter(({ a, b }) => {
      const against = pieces.filter((piece) => !isRug(piece) && isNear(items.get(piece)!, [a, b], AGAINST));
      // One side table at a wall doesn't tie a whole sitting area to it.
      return against.length > 0 && area(against) * 3 >= area(pieces);
    });
    const weights = pieces.map((piece) => ({ middle: [piece.x, piece.z] as Point, weight: isRug(piece) && area(pieces) > 0 ? 0 : areaOf(items.get(piece)!) || 1e-3 }));
    const all = weights.reduce((sum, { weight }) => sum + weight, 0);
    const middle = weights.reduce<Point>(([x, z], { middle, weight }) => [x + (middle[0] * weight) / all, z + (middle[1] * weight) / all], [0, 0]);
    return { pieces, leader, walls, at: walls.reduce((p, { a, normal }) => along(p, normal, -dot2(minus(p, a), normal)), middle) };
  });
}
