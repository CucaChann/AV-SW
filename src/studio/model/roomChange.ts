/** What becomes of everything in a home when its walls or ceilings change. */
import { shortestDrop } from "../catalog/bodies";
import { chosenVersion } from "../catalog/resolve";
import type { Catalog } from "../catalog/types";
import { along as walk, distance, distanceToSegment, dot2, minus, toward } from "../plan/geometry";
import { freeName, KIND_NAMES, roomKind, useOf, type RoomKind } from "../plan/roomKind";
import { placeRooms } from "../plan/rooms";
import type { PlanDraft, PlanRoom, Point } from "../plan/types";
import { ceilingHeightAt, elementFrame, faceOf, nearestWall, roomTop, wallBehind, wallHeight } from "../scene/frames";
import { ceilingSlots } from "../scene/planRoom";
import { roomOf } from "../scene/roomOf";
import { hasPlan, isIn, shellOf, type Face } from "../scene/shell";
import { getElementDefinition } from "../scene/elements";
import type { LightSlot } from "../scene/types";
import { wordList } from "../report/format";
import { isFurniture } from "./emptyRooms";
import { elementsFor, floorsFor, isOpening, sizeOf } from "./fromPlan";
import { removeZone, updateZone } from "./operations";
import { elementSize, holdLight, holdPiece, onCeiling, TOUCHING, wallRange, type Look } from "./placement";
import { follow, holderFinder } from "./standing";
import type { Element, Fixture, LinearRun, Room, StudioDocument, Vec3, WallId } from "./types";
import { bar, holdInside, wallAhead } from "./within";

/** A wall farther than this from where another one was didn't take its place, metres. */
const FAR = 1.5;
/** What was at the end of a wall may be this far past it now, metres. */
const PAST = 0.3;

/** What hangs in the open stays at least this far below a ceiling that came down, metres. */
const BELOW_CEILING = 0.1;

/** A piece that a wall pushed along stops this far from it, clear of the baseboard. */
const OFF_WALL = 0.02;

/** A piece on a wall of a floor plan that is longer than the wall is now, such as a kitchen from corner to corner, cut to its length. */
function cutToWall(room: Room, piece: Element, length: number): Element {
  const over = elementSize(piece, room).width - length;
  const spec = getElementDefinition(piece.kind)?.params.find(({ key }) => key === "width");
  if (over <= 0 || !spec) return piece;
  return { ...piece, params: { ...piece.params, width: Math.max(spec.min, (piece.params.width ?? spec.default) - over) } };
}

/**
 * A piece at its new place, where all of it is inside. One that a wall pushes along
 * leaves room for the baseboard. Where the walls around it are as they were, it stays
 * exactly where it is, also when it stood closer to one than its size says.
 */
function holdClear(before: Room, piece: Element, room: Room, next: Element): Element {
  const held = holdPiece(room, next);
  const was = holdPiece(before, piece);
  const moved = (["along", "elevation", "x", "z"] as const).some((key) => Math.abs(held[key] - next[key] - (was[key] - piece[key])) > 0.001);
  if (!moved) return next;
  if (piece.wall || piece.ceiling) return held;
  const { width, height, depth } = elementSize(piece, room);
  return holdPiece(room, next, { width: width + OFF_WALL * 2, height, depth: depth + OFF_WALL * 2 });
}

/** The same for a light: `next` is where it is now, in its room or along its wall. */
function settle(before: Room, fixture: Fixture, room: Room, next: Fixture, look?: Look): Point {
  const at = ({ position }: Fixture): Point => [position[0], position[2]];
  const held = holdLight(room, next, look);
  const was = holdLight(before, fixture, look);
  return distance(minus(held, at(next)), minus(was, at(fixture))) < 0.001 ? at(next) : held;
}

/** Changes the size, the ceiling or the looks of the room. With the catalog, lights keep their own size clear of the walls. */
export function updateRoom(document: StudioDocument, patch: Partial<Room>, catalog?: Catalog): StudioDocument {
  const room = { ...document.room, ...patch };
  const shape = ({ width, depth, height, ceiling, plan }: Room) =>
    JSON.stringify([width, depth, height, ceiling, plan && [plan.corners, plan.walls, plan.rooms.map(({ name: _, use: _use, ...rest }) => rest)]]);
  // Paint, baseboards, names and uses are no reason to touch anything.
  return shape(room) === shape(document.room) ? { ...document, room } : refit(document, room, catalog);
}

/** Changes the name, the height or the ceiling of one room of a floor plan. */
export function updatePlanRoom(document: StudioDocument, id: string, patch: Partial<Pick<PlanRoom, "name" | "height" | "ceiling">>, catalog?: Catalog): StudioDocument {
  const { plan } = document.room;
  if (!plan) return document;
  const change = ({ use, ...room }: PlanRoom): PlanRoom => ({ ...room, ...(use && (patch.name ?? room.name) === room.name ? { use } : {}), ...patch });
  return updateRoom(document, { plan: { ...plan, rooms: plan.rooms.map((room) => (room.id === id ? change(room) : room)) } }, catalog);
}

/** A name that the program gave. */
const ONLY_A_NUMBER = /^Room \d+$/;

/** Says what rooms of a floor plan are for. One that is only called "Room 3" gets a name from it, and wet rooms get a floor for that. */
export function assignRooms(document: StudioDocument, uses: Readonly<Record<string, RoomKind | undefined>>): StudioDocument {
  const { plan, finishes } = document.room;
  if (!plan) return document;
  const names = plan.rooms.map(({ name }) => name);
  const rooms = plan.rooms.map((room): PlanRoom => {
    const wanted = uses[room.id];
    if (!wanted || wanted === useOf(room)) return room;
    const { use: _, ...rest } = room;
    if (wanted === roomKind(room.name)) return rest;
    if (!ONLY_A_NUMBER.test(room.name)) return { ...rest, use: wanted };
    const name = freeName(KIND_NAMES[wanted], names);
    names.push(name);
    return { ...rest, name };
  });
  const next = { ...plan, rooms };
  // Floors that were chosen stay.
  return updateRoom(document, { plan: next, finishes: { ...floorsFor(next), ...finishes } });
}

/** One height or ceiling for every room of a home, whatever they had. */
export function updateEveryRoom(document: StudioDocument, patch: Partial<Pick<Room, "height" | "ceiling">>, catalog?: Catalog): StudioDocument {
  const { plan } = document.room;
  const own = new Set(Object.keys(patch));
  const rooms = plan?.rooms.map((room) => Object.fromEntries(Object.entries(room).filter(([key]) => !own.has(key))) as PlanRoom);
  return updateRoom(document, { ...patch, ...(plan && rooms ? { plan: { ...plan, rooms } } : {}) }, catalog);
}

/** Changes the walls, rooms, doors and windows of a floor plan. Doors and windows that stay keep their looks. */
export function updatePlan(document: StudioDocument, { plan: drawn, openings }: PlanDraft, catalog?: Catalog): StudioDocument {
  const { plan } = placeRooms(drawn);
  // Floors that were chosen stay; new rooms get what suits them.
  const room: Room = { ...document.room, ...sizeOf(plan), plan, finishes: { ...floorsFor(plan), ...document.room.finishes } };
  const before = document.elements.filter(isOpening);
  const rest = rehouseZones(refit(clearGone({ ...document, elements: document.elements.filter((element) => !isOpening(element)) }, room), room, catalog));
  return { ...rest, elements: [...elementsFor(room, openings, before), ...rest.elements] };
}

/** What is on a wall is in the room so far in front of it, metres. */
const IN_FRONT = 0.1;

/** Where something is on the plan, clear of the wall it is on. */
function spotOf(room: Room, item: Element | Fixture | LinearRun): Point {
  if ("kind" in item) {
    const { origin, z } = elementFrame(room, item);
    return walk([origin[0], origin[2]], [z[0], z[2]], item.wall ? IN_FRONT : 0);
  }
  const [from, to] = "mount" in item ? [item.position, item.position] : [item.start, item.end];
  return walk([(from[0] + to[0]) / 2, (from[2] + to[2]) / 2], [item.normal[0], item.normal[2]], IN_FRONT);
}

/** The edge of a ceiling that runs along the same wall as another one did. */
function edgeNow(edges: readonly LightSlot[], was: LightSlot): LightSlot | undefined {
  const ends = ({ start, end }: LightSlot): [Point, Point] => [[start[0], start[2]], [end[0], end[2]]];
  const [a, b] = ends(was);
  const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [near] = edges
    .map((edge) => {
      const [c, d] = ends(edge);
      return { edge, gap: dot2(toward(c, d), toward(a, b)) > 0.99 ? distanceToSegment(c, d, middle) : Infinity };
    })
    .sort((one, two) => one.gap - two.gap);
  return near && near.gap < FAR ? near.edge : undefined;
}

/**
 * The home without what was in rooms that are gone: nobody means to have it in
 * the next room. Where another room took the place of one, as when the wall
 * between two goes, everything stays, also the light along its ceiling.
 */
function clearGone(document: StudioDocument, room: Room): StudioDocument {
  const before = document.room;
  if (!hasPlan(before) || !hasPlan(room)) return document;
  const { spaces } = shellOf(room);
  const gone = shellOf(before).spaces.filter(({ id }) => !spaces.some((space) => space.id === id));
  if (gone.length === 0) return document;
  const holderOf = holderFinder(document);
  const stays = (item: Element | Fixture | LinearRun): boolean => {
    const holder = holderOf(item);
    return holder ? stays(holder) : !gone.includes(roomOf(before, item)) || spaces.some((space) => isIn(space, spotOf(before, item)));
  };
  const elements = document.elements.filter(stays);
  const leaving = new Set(document.elements.filter((element) => !elements.includes(element)).map(({ id }) => id));
  const [edgesGone, edges] = [gone, spaces].map((some) => some.flatMap(ceilingSlots));
  const taken = new Set(document.runs.map(({ slotId }) => slotId));
  const runs = document.runs.flatMap((run): LinearRun[] => {
    if (!run.slotId) return stays(run) ? [run] : [];
    const edge = edgesGone.find(({ id }) => id === run.slotId);
    if (!edge) return leaving.has(run.slotId.split("/")[0]) ? [] : [run];
    const next = edgeNow(edges, edge);
    if (!next || taken.has(next.id)) return [];
    taken.add(next.id);
    return [{ ...run, slotId: next.id }];
  });
  return { ...document, elements, fixtures: document.fixtures.filter(stays), runs };
}

/** Gives the zones of rooms that are gone to the room that most of their lights are in now. Without lights they go too. */
function rehouseZones(document: StudioDocument): StudioDocument {
  const { room, zones, fixtures, runs } = document;
  if (!hasPlan(room)) return document;
  const homeless = zones.filter(({ roomId }) => roomId && shellOf(room).spaces.every(({ id }) => id !== roomId));
  return homeless.reduce((next, { id, name }) => {
    const rooms = [...fixtures, ...runs].filter(({ zoneId }) => zoneId === id).map((light) => roomOf(room, light).id);
    if (rooms.length === 0) return next.zones.length > 1 ? removeZone(next, id) : updateZone(next, id, { name: "Zone 1", roomId: undefined });
    const count = (one: string) => rooms.filter((other) => other === one).length;
    const roomId = rooms.reduce((most, one) => (count(one) > count(most) ? one : most));
    return updateZone(next, id, { roomId, name: freeName(name, next.zones.filter((zone) => zone.roomId === roomId).map((zone) => zone.name)) });
  }, document);
}

/** Tells what went with rooms that are gone; empty when nothing did. */
export function wentWithRooms(before: StudioDocument, after: StudioDocument): string {
  const left = new Set([...after.fixtures, ...after.runs, ...after.elements].map(({ id }) => id));
  const now = shellOf(after.room).spaces;
  const gone = shellOf(before.room).spaces.filter(({ id }) => !now.some((space) => space.id === id));
  const lost = (items: ReadonlyArray<Element | Fixture | LinearRun>) => items.filter((item) => !left.has(item.id) && gone.includes(roomOf(before.room, item)));
  const kinds = [
    { items: lost(before.fixtures), one: "light", many: "lights" },
    { items: lost(before.runs), one: "linear run", many: "linear runs" },
    { items: lost(before.elements.filter(isFurniture)), one: "piece of furniture", many: "pieces of furniture" },
  ].filter(({ items }) => items.length > 0);
  const all = kinds.flatMap(({ items }) => items);
  if (all.length === 0) return "";
  const rooms = gone.filter((space) => all.some((item) => roomOf(before.room, item) === space)).map(({ name }) => name);
  return `${wordList(kinds.map(({ items, one, many }) => `${items.length} ${items.length === 1 ? one : many}`))} went with ${wordList(rooms)}. Undo brings ${all.length === 1 ? "it" : "them"} back.`;
}

/**
 * The same home in other walls. What hangs on a wall or the ceiling moves with
 * it, what stands on a piece goes where the piece goes, and everything stays
 * inside. Doors and windows of a floor plan stay where they are in their walls.
 */
function refit(document: StudioDocument, room: Room, catalog?: Catalog): StudioDocument {
  const before = document.room;
  const holderOf = holderFinder(document);

  /** The wall that took the place of one, for something at this place on it. */
  const wallNow = (id: WallId, at: Point): Face => {
    const old = faceOf(before, id);
    const { faces } = shellOf(room);
    const same = faces.get(id);
    const alike = ({ normal }: Face) => dot2(normal, old.normal) > 0.7;
    if (same && alike(same)) {
      const t = dot2(minus(at, same.a), same.right);
      if (t > -PAST && t < same.length + PAST) return same;
    }
    const gap = ({ a, b }: Face) => distanceToSegment(a, b, at);
    const [near] = [...faces.values()].filter(alike).sort((one, two) => gap(one) - gap(two));
    return near && (gap(near) < FAR || same === near) ? near : same ?? faceOf(room, nearestWall(room, ...at).wall);
  };
  /** Where on a wall the closest point to a place is, from its middle to the right. */
  const acrossOf = (face: Face, at: Point) => dot2(minus(at, face.a), face.right) - face.length / 2;
  const pointOn = (face: Face, across: number, off: number): Point => walk(walk(face.a, face.right, face.length / 2 + across), face.normal, off);
  /** The same place on the wall that is there now, just as far off it. */
  const alongWith = (wall: WallId, at: Point): { place: Point; face: Face } => {
    const old = faceOf(before, wall);
    const face = wallNow(wall, at);
    return { place: pointOn(face, acrossOf(face, at), dot2(minus(at, old.a), old.normal)), face };
  };

  const places = new Map<Element, Element>();
  const place = (element: Element): Element => {
    const known = places.get(element);
    if (known) return known;
    const holder = holderOf(element);
    let next = holder ? { ...element, ...onto(holder).element(element) } : element;
    if (element.wall) {
      const old = faceOf(before, element.wall);
      const at = pointOn(old, element.along, 0);
      const face = wallNow(element.wall, at);
      next = { ...element, wall: face.id, along: acrossOf(face, at) };
      // In a room without a plan it keeps its length: there, people try widths one after the other.
      if (hasPlan(room) && face.length < old.length - 0.001) next = cutToWall(room, next, face.length);
    }
    next = isOpening(element) && hasPlan(room) ? next : holdClear(before, element, room, next);
    places.set(element, next);
    return next;
  };
  const carriers = new Map<Element, ReturnType<typeof follow>>();
  const onto = (holder: Element) => {
    const along = carriers.get(holder) ?? follow(before, holder, room, place(holder));
    carriers.set(holder, along);
    return along;
  };

  /** Slides a run along with the wall or ceiling it is on, then in from the walls; shortens it when it no longer fits. */
  const placeRun = (run: LinearRun): LinearRun => {
    if (run.slotId) return run;
    const holder = holderOf(run);
    const { start, end, normal } = holder ? { ...run, ...onto(holder).run(run) } : run;
    const half: Point = [(end[0] - start[0]) / 2, (end[2] - start[2]) / 2];
    let middle: Point = [(start[0] + end[0]) / 2, (start[2] + end[2]) / 2];
    const wall = holder ? null : wallBehind(before, start, normal);
    if (wall) {
      const { a, normal: out } = faceOf(before, wall);
      const touches = [start, end].every(([x, , z]) => dot2(minus([x, z], a), out) < TOUCHING);
      if (touches) middle = alongWith(wall, middle).place;
    }
    middle = holdInside(room, middle, bar(half, 0));
    const long = Math.hypot(...half);
    // Too long for the room: up to the walls on both sides.
    const reach = (sign: 1 | -1) => (long > 0 ? Math.min(long, wallAhead(room, middle, [(half[0] / long) * sign, (half[1] / long) * sign])?.distance ?? long) / long : 0);
    const of = holder ? room : before;
    const gaps = [start, end].map(([x, y, z]) => ceilingHeightAt(of, x, z) - y);
    // The channel hangs from the ceiling by its own height.
    const hangs = normal[1] < -0.7 && gaps.every((gap) => Math.abs(gap) < TOUCHING);
    const [first, last] = [walk(middle, half, -reach(-1)), walk(middle, half, reach(1))];
    const over = (at: Point) => ceilingHeightAt(room, ...at);
    // One on cables stays as high as it is, and under a low ceiling far enough from it that it still counts as hanging.
    const free = !holder && !hangs && normal[1] < -0.7;
    const top = free ? Math.min(over(first), over(last)) - Math.min(BELOW_CEILING, ...gaps.filter((gap) => gap > TOUCHING)) : roomTop(room);
    const settled = (at: Point, y: number, gap: number): Vec3 => [at[0], hangs ? over(at) - gap : Math.min(top, y), at[1]];
    return { ...run, normal, start: settled(first, start[1], gaps[0]), end: settled(last, end[1], gaps[1]) };
  };

  const slots = new Set(shellOf(room).spaces.flatMap((space) => (hasPlan(room) ? ceilingSlots(space).map(({ id }) => id) : [])));
  /** Edges of millwork go where the millwork goes. A flat ceiling has nowhere to hide light. */
  const stays = ({ slotId }: LinearRun) => !slotId?.startsWith("room/") || (hasPlan(room) ? slots.has(slotId) : room.ceiling.type !== "flat");

  return {
    ...document,
    room,
    fixtures: document.fixtures.map((fixture) => {
      const look = catalog && chosenVersion(catalog, fixture.product);
      const holder = holderOf(fixture);
      const moved = holder ? { ...fixture, ...onto(holder).fixture(fixture) } : fixture;
      const [x, y, z] = moved.position;
      if (fixture.mount === "ceiling" || fixture.mount === "pendant") {
        const [nx, nz] = settle(before, fixture, room, moved, look);
        const top = ceilingHeightAt(room, nx, nz);
        // One under a cabinet or a shelf stays at that height.
        const to = onCeiling(before, fixture.position) ? top : Math.min(y, top);
        // The cable of a pendant takes up the difference, so its light stays where it was.
        const least = look ? shortestDrop(look) : 0.1;
        const drop = fixture.mount === "pendant" ? Math.max(Math.min(fixture.drop, least), fixture.drop + to - y) : fixture.drop;
        return { ...moved, drop, position: [nx, to, nz] };
      }
      if (fixture.mount === "wall") {
        // Lights on a mirror or a chimney breast keep their distance from the wall behind it.
        const wall = holder ? null : wallBehind(before, moved.position, moved.normal);
        const { place: at, face } = wall ? alongWith(wall, [x, z]) : { place: [x, z] as Point, face: null };
        const top = face ? wallHeight(room, face.id) : wallHeight(room, wallBehind(room, moved.position, moved.normal));
        const normal: Vec3 = face ? [face.normal[0], 0, face.normal[1]] : moved.normal;
        const next: Fixture = { ...moved, normal, position: [at[0], Math.min(y, top - 0.1, wallRange(top, look)[1]), at[1]] };
        const [nx, nz] = settle(before, fixture, room, next, look);
        return { ...next, position: [nx, next.position[1], nz] };
      }
      const [nx, nz] = settle(before, fixture, room, moved, look);
      return { ...moved, position: [nx, y, nz] };
    }),
    elements: document.elements.map(place),
    runs: document.runs.filter(stays).map(placeRun),
  };
}
