/**
 * What encloses a home: its rooms with their walls, floors and ceilings. A
 * document holds one box-shaped room or a whole floor plan; everything that
 * needs to know where walls are asks here and doesn't have to tell the two apart.
 */
import { WALLS, type CeilingSpec, type Element, type Room, type SurfaceId } from "../model/types";
import { along, boundsOf, cross2, depthInside, distance, dot2, insetOutline, inward, isInside, minus, toward, type Bounds } from "../plan/geometry";
import type { Bar, Side } from "../plan/outline";
import type { RoomKind } from "../plan/roomKind";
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
  /** How far the next wall turns at the left and the right end, degrees: 90 in the corner of a square room, below zero around an outer corner. Null where the room is open. */
  turns: [number | null, number | null];
};

/** A side where a room is open to the next one. */
export type OpenSide = { a: Point; b: Point };

export type Space = {
  /** Room of the floor plan; empty for a box room, which is all there is. */
  id: string;
  name: string;
  use?: RoomKind;
  outline: Point[];
  holes: Point[][];
  faces: Face[];
  open: OpenSide[];
  /** Rooms that it is open to. */
  openTo: string[];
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
  /** The walls as seen from outdoors, or from a shaft or courtyard: these normals point away from the rooms. None in a box room. */
  outer: Face[];
  /** The walls as solid bodies, for a view from above. None in a box room. */
  bars: Bar[];
  /** Around the building, outside its walls. */
  around: Point[][];
  bounds: Bounds;
};

/** Up to the slab where a ceiling panel floats. */
export const topOf = ({ height, ceiling }: Pick<Room, "height" | "ceiling">) => (ceiling.type === "floating" ? height + ceiling.drop : height);

const known = new WeakMap<Room, Shell>();

/** The same room object always gives the same shell. */
export function shellOf(room: Room): Shell {
  let shell = known.get(room);
  if (!shell) {
    shell = room.plan ? planShell(room, room.plan) : boxShell(room);
    // A plan without a single room can't be furnished or lit. A plain room can.
    if (shell.spaces.length === 0) shell = boxShell(room);
    known.set(room, shell);
  }
  return shell;
}

/** Whether this is a whole floor and not one box-shaped room. A plan in which no room is closed yet isn't. */
export const hasPlan = (room: Room) => shellOf(room).bars.length > 0;

const plain = ([x, z]: Point): Point => [x + 0, z + 0];

/** The walls along one closed line around a room or around something in it. Sides without a name are open. */
function facesOf(sides: Array<{ a: Point; b: Point; id: string | null; walls: string[] }>, spaceId: string, height: number): Face[] {
  const turn = (i: number, j: number) => {
    const [one, two] = [i, j].map((k) => sides[(k + sides.length) % sides.length]);
    if (one.id === null || two.id === null) return null;
    const [d, e] = [toward(one.a, one.b), toward(two.a, two.b)];
    return (Math.atan2(cross2(d, e), dot2(d, e)) * 180) / Math.PI;
  };
  return sides.flatMap(({ a, b, id, walls }, i): Face[] => {
    if (id === null) return [];
    // Plus zero: "minus zero" would show up in saved files.
    const right = plain(toward(a, b));
    return [{ id, spaceId, a, b, length: distance(a, b), right, normal: plain(inward(right)), height, walls, turns: [turn(i - 1, i), turn(i, i + 1)] }];
  });
}

const shellFrom = (spaces: Space[], bars: Bar[], around: Point[][], outer: Face[] = []): Shell => ({
  spaces,
  around,
  outer,
  faces: new Map(spaces.flatMap(({ faces }) => faces.map((face) => [face.id, face]))),
  bars,
  bounds: boundsOf(spaces.flatMap(({ outline }) => outline)),
});

function boxShell({ width, depth, height, ceiling }: Room): Shell {
  const [x, z] = [width / 2, depth / 2];
  const outline: Point[] = [[-x, -z], [x, -z], [x, z], [-x, z]];
  const top = topOf({ height, ceiling });
  const faces = facesOf(["north", "east", "south", "west"].map((id, i) => ({ id, a: outline[i], b: outline[(i + 1) % 4], walls: [] })), "", top);
  const inner = middleOf(outline, ceiling);
  return shellFrom([{ id: "", name: "", outline, holes: [], faces, open: [], openTo: [], height, ceiling, inner, middle: [0, 0], size: width * depth }], [], [outline]);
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
    const { id, name, use } = own;
    const height = own.height ?? room.height;
    const wanted = own.ceiling ?? room.ceiling;
    const { sides, holes } = area;
    const outer = pointsOf(sides);
    const inner = holes.length > 0 ? null : middleOf(outer, wanted);
    const ceiling: CeilingSpec = inner ? wanted : { type: "flat" };
    const top = topOf({ height, ceiling });
    const count = new Map<string, number>();
    const named = ({ a, b, walls }: Side) => {
      if (walls.length === 0) return { a, b, walls, id: null };
      // One wall can have several stretches in a room, when others end on it.
      const nth = (count.get(walls[0]) ?? 0) + 1;
      count.set(walls[0], nth);
      return { a, b, walls, id: `${id}/${walls[0]}${nth > 1 ? `/${nth}` : ""}` };
    };
    const faces = [sides, ...holes].flatMap((loop) => facesOf(loop.map(named), id, top));
    const open = sides.filter(({ walls }) => walls.length === 0).map(({ a, b }) => ({ a, b }));
    return { id, name, ...(use ? { use } : {}), outline: outer, holes: holes.map(pointsOf), faces, open, openTo: [], height, ceiling, inner, middle: [own.x, own.z], size: area.size };
  });
  nameApart(spaces);
  for (const space of spaces) {
    // A long open side can lead into more than one room.
    const beyond = space.open.flatMap(({ a, b }) => {
      const out = inward(toward(b, a));
      return [0.05, 0.25, 0.5, 0.75, 0.95].map((share) => along(along(a, minus(b, a), share), out, 0.02));
    });
    space.openTo = spaces.filter((other) => other !== space && beyond.some((at) => isIn(other, at))).map((other) => other.id);
  }
  const heights = wallHeights(spaces);
  const shafts = rooms.filter(({ room: { shaft } }) => shaft).flatMap(({ area }) => [area.sides, ...area.holes]);
  const outer = [...outline.outside, ...shafts]
    .flatMap((loop, i) => facesOf(loop.map(({ a, b, walls }, k) => ({ a, b, walls, id: walls.length > 0 ? `outside/${i}/${k}` : null })), "", 0))
    .map((face) => ({ ...face, height: Math.max(0, ...face.walls.map((wall) => heights.get(wall) ?? 0)) || topOf(room) }));
  return shellFrom(spaces, outline.bars, outline.outside.map((loop) => pointsOf(loop).reverse()), outer);
}

/** How high each wall of a floor plan is in the tallest room it stands in. */
export function wallHeights(spaces: readonly Space[]) {
  const heights = new Map<string, number>();
  for (const { walls, height } of spaces.flatMap(({ faces }) => faces)) for (const wall of walls) heights.set(wall, Math.max(heights.get(wall) ?? 0, height));
  return heights;
}

/** Of two closets one is "Closet" and the other "Closet 2": lists and schedules name rooms by nothing else. */
function nameApart(spaces: Space[]) {
  const taken = new Set(spaces.map(({ name }) => name.toLowerCase()));
  const seen = new Set<string>();
  for (const space of spaces) {
    const base = space.name.trim() || "Room";
    let name = base;
    for (let n = 2; seen.has(name.toLowerCase()) || (n > 2 && taken.has(name.toLowerCase())); n += 1) name = `${base} ${n}`;
    seen.add(name.toLowerCase());
    space.name = name;
  }
}

export const isIn = ({ outline, holes }: Pick<Space, "outline" | "holes">, at: Point) => isInside(outline, at) && !holes.some((hole) => isInside(hole, at));

/** The room a place on the floor is in. */
export function spaceAt(room: Room, x: number, z: number): Space | null {
  return shellOf(room).spaces.find((space) => isIn(space, [x, z])) ?? null;
}

/** A room with all it is open to, directly or through others: to a person in it, that is one room. */
export function openSpace(room: Room, space: Space): Space[] {
  const { spaces } = shellOf(room);
  const found = [space];
  for (const { openTo } of found) found.push(...spaces.filter((other) => openTo.includes(other.id) && !found.includes(other)));
  return found;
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

/** What a hole in a wall comes out at. */
export type Beyond = {
  /** Thickness of the wall there. */
  depth: number;
  /** The walls on the other side, with the stretch of each that the hole takes up: metres from its middle to the right. */
  walls: Array<{ face: Face; u0: number; u1: number }>;
};

/** Two walls back to back may have this much between them and still be crossed by one door. */
const CAVITY = 0.12;

/** The stretch of another wall behind a stretch of this one, if they stand back to back: metres from its middle to the right. */
export function behindWall({ walls }: FloorPlan, face: Face, u0: number, u1: number, other: Face): { depth: number; face: Face; u0: number; u1: number } | null {
  if (dot2(other.normal, face.normal) > -0.999) return null;
  const thickness = (ids: readonly string[]) => Math.max(0, ...walls.filter(({ id }) => ids.includes(id)).map((wall) => wall.thickness));
  const depth = dot2(minus(face.a, other.a), face.normal);
  if (depth < 0.01 || depth > thickness(face.walls) + thickness(other.walls) + CAVITY) return null;
  const at = (u: number) => along(face.a, face.right, face.length / 2 + u);
  // Seen from the other side, left and right change places.
  const [from, to] = [at(u1), at(u0)].map((p) => dot2(minus(p, other.a), other.right) - other.length / 2);
  const [left, right] = [Math.max(from, -other.length / 2), Math.min(to, other.length / 2)];
  return right - left > 0.01 ? { depth, face: other, u0: left, u1: right } : null;
}

/** The room on the other side of a stretch of wall, or null where that is outdoors or a shaft. */
export function beyond(room: Room, face: Face, u0: number, u1: number): Beyond | null {
  const { plan } = room;
  if (!plan) return null;
  const found = [...shellOf(room).faces.values()].flatMap((other) => behindWall(plan, face, u0, u1, other) ?? []);
  const depth = Math.min(...found.map((item) => item.depth));
  const walls = found.filter((item) => item.depth < depth + 0.01).map(({ depth: _, ...wall }) => wall);
  return walls.length > 0 ? { depth, walls } : null;
}

/** The room an opening leads into; null outdoors, and for all else. */
export function leadsTo(room: Room, { wall, along: at, params }: Pick<Element, "wall" | "along" | "params">): Space | null {
  const face = wall ? shellOf(room).faces.get(wall) : undefined;
  if (!face) return null;
  const half = (params.width || 0.9) / 2;
  const next = beyond(room, face, at - half, at + half)?.walls[0].face.spaceId;
  return shellOf(room).spaces.find(({ id }) => id === next) ?? null;
}

export type SurfaceKind = "floor" | "ceiling" | "wall";

/** What a surface is, by its name. */
export const kindOfSurface = (id: SurfaceId) => (/^(floor|ceiling)(?=\/|$)/.exec(id)?.[0] ?? "wall") as SurfaceKind;

/**
 * Finish of a floor, a wall or a ceiling. In a floor plan each can have its own;
 * else it is that of its room ("floor/<room>", "walls/<room>"), else that of the
 * whole floor.
 */
export function finishOf({ finishes, plan }: Pick<Room, "finishes" | "plan">, surface: SurfaceId): string {
  const all = finishes as Record<string, string | undefined>;
  const own = all[surface];
  if (own !== undefined || !plan) return own ?? finishes.north;
  const [part, spaceId] = surface.split("/");
  if (part === "floor" || part === "ceiling") return finishes[part];
  return all[`walls/${spaceId === undefined ? "" : part}`] ?? all.walls ?? finishes.north;
}

/** Every floor, wall or ceiling of a home. */
export function surfacesOf(room: Room, kind: SurfaceKind): SurfaceId[] {
  const { spaces } = shellOf(room);
  if (kind === "wall") return spaces.flatMap(({ faces }) => faces.map(({ id }) => id));
  return spaces.map(({ id }) => (id ? `${kind}/${id}` : kind));
}

/**
 * The finishes of a home after painting some of its surfaces. With all walls of a
 * room, or all of a kind, painted, what is built there later gets the same finish.
 */
export function painted(room: Room, surfaces: readonly SurfaceId[], finish: string): Room["finishes"] {
  const next: Room["finishes"] = { ...room.finishes, ...Object.fromEntries(surfaces.map((surface) => [surface, finish])) };
  if (!room.plan) return next;
  for (const { id: own, faces } of shellOf(room).spaces) {
    if (faces.length === 0 || !faces.every(({ id }) => surfaces.includes(id))) continue;
    for (const id of Object.keys(next)) if (id.startsWith(`${own}/`)) delete next[id];
    next[`walls/${own}`] = finish;
  }
  for (const kind of ["floor", "ceiling", "wall"] as const) {
    const all = surfacesOf(room, kind);
    if (all.length === 0 || !all.every((id) => surfaces.includes(id))) continue;
    // One value for the whole floor says the same as one for each surface.
    for (const id of Object.keys(next)) if ((id.includes("/") || id === "walls") && kindOfSurface(id) === kind) delete next[id];
    if (kind === "wall") for (const wall of WALLS) next[wall] = finish;
    else next[kind] = finish;
  }
  return next;
}
