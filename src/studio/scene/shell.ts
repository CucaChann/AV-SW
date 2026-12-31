/**
 * What encloses a home: its rooms with their walls, floors and ceilings. A
 * document holds one box-shaped room or a whole floor plan; everything that
 * needs to know where walls are asks here and doesn't have to tell the two apart.
 */
import type { CeilingSpec, Room } from "../model/types";
import { boundsOf, depthInside, distance, insetOutline, inward, isInside, toward, type Bounds } from "../plan/geometry";
import type { Bar, Side } from "../plan/outline";
import { placeRooms, pointsOf } from "../plan/rooms";
import type { FloorPlan, Point } from "../plan/types";

/** One flat stretch of wall, seen from inside a room. */
export type Face = {
  /** A wall of a box room, such as "north", or "<room>/<wall>" in a floor plan. */
  id: string;
  spaceId: string;
  /** Left and right end, as seen from the room. */
  a: Point;
  b: Point;
  length: number;
  /** From left to right. */
  right: Point;
  /** Into the room. */
  normal: Point;
  /** From the floor to its top. */
  height: number;
  /** Walls of the floor plan behind it. */
  walls: string[];
};

/** A side where a room is open to the next one. */
export type OpenSide = { a: Point; b: Point };

export type Space = {
  /** Room of the floor plan; empty for a box room, which is all there is. */
  id: string;
  name: string;
  outline: Point[];
  holes: Point[][];
  faces: Face[];
  open: OpenSide[];
  /** Floor to the lowest main ceiling plane. */
  height: number;
  /** The ceiling that fits here: flat where a room is too small or crooked for the one it should have. */
  ceiling: CeilingSpec;
  /** Outline of the raised or lowered middle of the ceiling. */
  inner: Point[] | null;
  /** Where a person would stand to see most of it. */
  middle: Point;
  size: number;
};

export type Shell = {
  spaces: Space[];
  faces: ReadonlyMap<string, Face>;
  /** The walls as solid bodies, for a view from above. None in a box room. */
  bars: Bar[];
  bounds: Bounds;
};

/** Up to the slab where a ceiling panel floats. */
export const topOf = ({ height, ceiling }: Pick<Space, "height" | "ceiling">) => (ceiling.type === "floating" ? height + ceiling.drop : height);

const known = new WeakMap<Room, Shell>();

/** The same room object always gives the same shell. */
export function shellOf(room: Room): Shell {
  let shell = known.get(room);
  if (!shell) known.set(room, (shell = room.plan ? planShell(room, room.plan) : boxShell(room)));
  return shell;
}

function faceOf(id: string, spaceId: string, a: Point, b: Point, height: number, walls: string[] = []): Face {
  const right = toward(a, b);
  return { id, spaceId, a, b, length: distance(a, b), right, normal: inward(right), height, walls };
}

const shellFrom = (spaces: Space[], bars: Bar[]): Shell => ({
  spaces,
  faces: new Map(spaces.flatMap(({ faces }) => faces.map((face) => [face.id, face]))),
  bars,
  bounds: boundsOf(spaces.flatMap(({ outline }) => outline)),
});

function boxShell({ width, depth, height, ceiling }: Room): Shell {
  const [x, z] = [width / 2, depth / 2];
  const outline: Point[] = [[-x, -z], [x, -z], [x, z], [-x, z]];
  const top = topOf({ height, ceiling });
  const faces = ["north", "east", "south", "west"].map((id, i) => faceOf(id, "", outline[i], outline[(i + 1) % 4], top));
  const inner = middleOf(outline, ceiling);
  return shellFrom([{ id: "", name: "", outline, holes: [], faces, open: [], height, ceiling, inner, middle: [0, 0], size: width * depth }], []);
}

/** What keeps a ceiling's middle part off the walls. The rest of the room must still show some of it. */
function middleOf(outline: Point[], ceiling: CeilingSpec): Point[] | null {
  if (ceiling.type === "flat") return null;
  const { left, top, right, bottom } = boundsOf(outline);
  const most = Math.min(right - left, bottom - top) / 2 - 0.4;
  return most > 0 ? insetOutline(outline, Math.min(ceiling.type === "tray" ? ceiling.border : ceiling.gap, most)) : null;
}

function planShell(room: Room, plan: FloorPlan): Shell {
  const { rooms, outline } = placeRooms(plan);
  const spaces = rooms.filter(({ room: { shaft } }) => !shaft).map(({ room: own, area }): Space => {
    const { id, name } = own;
    const height = own.height ?? room.height;
    const wanted = own.ceiling ?? room.ceiling;
    const [sides, holes] = [area.sides, area.holes].map((part) => part as Side[] | Side[][]) as [Side[], Side[][]];
    const outer = pointsOf(sides);
    const inner = holes.length > 0 ? null : middleOf(outer, wanted);
    const ceiling: CeilingSpec = inner ? wanted : { type: "flat" };
    const top = topOf({ height, ceiling });
    const count = new Map<string, number>();
    const all = [sides, ...holes].flat();
    const faces = all.filter(({ walls }) => walls.length > 0).map(({ a, b, walls }) => {
      // One wall can have several stretches in a room, when others end on it.
      const nth = (count.get(walls[0]) ?? 0) + 1;
      count.set(walls[0], nth);
      return faceOf(`${id}/${walls[0]}${nth > 1 ? `/${nth}` : ""}`, id, a, b, top, walls);
    });
    return { id, name, outline: outer, holes: holes.map(pointsOf), faces, open: all.filter(({ walls }) => walls.length === 0).map(({ a, b }) => ({ a, b })), height, ceiling, inner, middle: [own.x, own.z], size: area.size };
  });
  return shellFrom(spaces, outline.bars);
}

/** The room a place on the floor is in. */
export function spaceAt(room: Room, x: number, z: number): Space | null {
  return shellOf(room).spaces.find(({ outline, holes }) => isInside(outline, [x, z]) && !holes.some((hole) => isInside(hole, [x, z]))) ?? null;
}

/** The room a place is in, or the nearest one: for things in a doorway or a little inside a wall. */
export function spaceNear(room: Room, x: number, z: number): Space {
  const { spaces } = shellOf(room);
  return spaces.length === 1 ? spaces[0] : spaceAt(room, x, z) ?? spaces.reduce((best, space) => (depth(space, x, z) > depth(best, x, z) ? space : best));
}

const depth = ({ outline, holes }: Space, x: number, z: number) => depthInside(outline, holes, [x, z]);

/** Height of the ceiling over a place in a room. */
export function ceilingOver({ height, ceiling, inner }: Space, x: number, z: number) {
  const inMiddle = inner !== null && isInside(inner, [x, z]);
  if (ceiling.type === "tray") return inMiddle ? height + ceiling.rise : height;
  if (ceiling.type === "floating") return inMiddle ? height : height + ceiling.drop;
  return height;
}
