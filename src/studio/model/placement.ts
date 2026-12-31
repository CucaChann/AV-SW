/** Where things land when they are placed or dragged. */
import { tiltLimit, washTilt, type LightFamily, type LightOption } from "../catalog/types";
import { ceilingHeightAt, elementFrame, headingOf, nearestWall, roomTop, wallHeight, wallLength, wallNormal } from "../scene/frames";
import { getElementDefinition } from "../scene/elements";
import { paramValue, type ElementSize } from "../scene/elements/builder";
import { getFurniture } from "../scene/furniture";
import { cross, dot, normalize } from "../light/lights";
import type { NewFixture } from "./operations";
import type { Element, Fixture, FixtureMount, LinearRun, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";

export type Ray = { origin: Vec3; direction: Vec3 };
/** Dashed line showing what something lined up with. */
export type Guide = [Vec3, Vec3];

const SNAP = 0.06;
/** Positions settle on whole inches. */
const GRID = 0.0254;
const EDGE = 0.08;

export const toGrid = (value: number) => Math.round(value / GRID) * GRID;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Where a ray meets a plane in front of it. */
export function planeHit(ray: Ray, point: Vec3, normal: Vec3): Vec3 | null {
  const facing = ray.direction[0] * normal[0] + ray.direction[1] * normal[1] + ray.direction[2] * normal[2];
  if (Math.abs(facing) < 1e-4) return null;
  const t =
    ((point[0] - ray.origin[0]) * normal[0] + (point[1] - ray.origin[1]) * normal[1] + (point[2] - ray.origin[2]) * normal[2]) / facing;
  if (t <= 0 || t > 200) return null;
  return [ray.origin[0] + ray.direction[0] * t, ray.origin[1] + ray.direction[1] * t, ray.origin[2] + ray.direction[2] * t];
}

/** Closer to a wall or the ceiling than this counts as mounted on it. */
export const TOUCHING = 0.05;

/** Whether a light is up on the ceiling itself, and not under a cabinet or a shelf. */
export function onCeiling(room: Room, [x, y, z]: Vec3) {
  return Math.abs(ceilingHeightAt(room, x, z) - y) < TOUCHING;
}

/** What a version is mounted on, by what it looks like. */
export function mountFor(option: LightOption): FixtureMount {
  switch (option.form) {
    case "pendant-cone":
    case "pendant-globe":
      return "pendant";
    case "sconce":
    case "picture":
    case "step":
      return "wall";
    case "table-lamp":
    case "floor-lamp":
      return "floor";
    default:
      return "ceiling";
  }
}

/** Surfaces a mount can sit on, judged by which way they face. */
export function mountAccepts(mount: FixtureMount, normal: Vec3) {
  if (mount === "ceiling" || mount === "pendant") return normal[1] < -0.7;
  if (mount === "floor") return normal[1] > 0.7;
  return Math.abs(normal[1]) < 0.4;
}

/** Lines a ceiling position up with what else is up there and the room's centre lines. */
export function snapCeiling(document: StudioDocument, x: number, z: number, exclude?: string): { x: number; z: number; guides: Guide[] } {
  const { room } = document;
  const others: Array<{ position: Vec3 }> = [
    ...document.fixtures.filter((item) => item.id !== exclude && item.normal[1] < -0.7),
    ...document.elements.filter((item) => item.id !== exclude && item.ceiling).map((item) => ({ position: elementFrame(room, item).origin })),
  ];
  const best = (value: number, candidates: Array<{ at: number; from: Vec3 }>) => {
    let found: { at: number; from: Vec3 } | null = null;
    for (const item of candidates) {
      if (Math.abs(item.at - value) < SNAP && (!found || Math.abs(item.at - value) < Math.abs(found.at - value))) found = item;
    }
    return found;
  };
  const y = ceilingHeightAt(room, x, z);
  const alongX = best(x, [...others.map((item) => ({ at: item.position[0], from: item.position })), { at: 0, from: [0, y, -room.depth / 2] as Vec3 }]);
  const alongZ = best(z, [...others.map((item) => ({ at: item.position[2], from: item.position })), { at: 0, from: [-room.width / 2, y, 0] as Vec3 }]);
  const sx = alongX ? alongX.at : toGrid(x);
  const sz = alongZ ? alongZ.at : toGrid(z);
  const to: Vec3 = [sx, y, sz];
  const guides: Guide[] = [];
  if (alongX) guides.push([alongX.from, to]);
  if (alongZ) guides.push([alongZ.from, to]);
  return { x: sx, z: sz, guides };
}

function insideRoom(room: Room, x: number, z: number, margin = EDGE): [number, number] {
  return [clamp(x, margin - room.width / 2, room.width / 2 - margin), clamp(z, margin - room.depth / 2, room.depth / 2 - margin)];
}

/** New fixture for a point someone clicked, or null when it can't mount there. */
export function placeFixtureAt(
  document: StudioDocument,
  family: LightFamily,
  option: LightOption,
  product: ProductChoice,
  hit: { point: Vec3; normal: Vec3 },
): (NewFixture & { guides: Guide[] }) | null {
  const mount = mountFor(option);
  if (!mountAccepts(mount, hit.normal)) return null;
  const { room } = document;
  if (mount === "ceiling" || mount === "pendant") {
    const onCeiling = Math.abs(hit.point[1] - ceilingHeightAt(room, hit.point[0], hit.point[2])) < 0.02;
    const [x, z] = insideRoom(room, hit.point[0], hit.point[2]);
    const snapped = onCeiling ? snapCeiling(document, x, z) : { x: toGrid(x), z: toGrid(z), guides: [] };
    const y = onCeiling ? ceilingHeightAt(room, snapped.x, snapped.z) : hit.point[1];
    const wall = nearestWall(room, snapped.x, snapped.z);
    const toWall = wallNormal(room, wall.wall);
    const start = option.form === "surface" ? 0 : Math.min(30, tiltLimit({ family, option }).degrees);
    return {
      product,
      mount,
      position: [snapped.x, y, snapped.z],
      normal: [0, -1, 0],
      heading: headingOf([-toWall[0], 0, -toWall[2]]),
      tilt: option.distribution === "wall-wash" ? washTilt({ family, option }) : start,
      guides: snapped.guides,
    };
  }
  if (mount === "floor") {
    return { product, mount, position: [toGrid(hit.point[0]), hit.point[1], toGrid(hit.point[2])], normal: [0, 1, 0], guides: [] };
  }
  return { product, mount, position: onWall(room, hit.point, hit.normal), normal: flat(hit.normal), guides: [] };
}

const flat = (normal: Vec3): Vec3 => {
  const [x, , z] = normalize([normal[0], 0, normal[2]]);
  return [Math.abs(x) < 1e-6 ? 0 : x, 0, Math.abs(z) < 1e-6 ? 0 : z];
};

function onWall(room: Room, point: Vec3, normal: Vec3): Vec3 {
  const y = clamp(toGrid(point[1]), 0.05, wallHeight(room) - 0.05);
  // Only the coordinate along the wall is rounded, so the fixture stays on the surface.
  return Math.abs(normal[0]) > Math.abs(normal[2])
    ? [point[0], y, clamp(toGrid(point[2]), EDGE - room.depth / 2, room.depth / 2 - EDGE)]
    : [clamp(toGrid(point[0]), EDGE - room.width / 2, room.width / 2 - EDGE), y, point[2]];
}

/** Another spot for a light. One on the ceiling follows the ceiling, one under a cabinet or a shelf keeps its height. */
export function slideTo(room: Room, { position, normal }: Pick<Fixture, "position" | "normal">, x: number, z: number): Vec3 {
  const attached = normal[1] < -0.7 && onCeiling(room, position);
  return [x, attached ? ceilingHeightAt(room, x, z) : position[1], z];
}

/** Moves a fixture along the surface it is mounted on. */
export function dragFixture(document: StudioDocument, fixture: Fixture, point: Vec3): { patch: Partial<Fixture>; guides: Guide[] } {
  const { room } = document;
  if (fixture.normal[1] < -0.7) {
    const [x, z] = insideRoom(room, point[0], point[2]);
    const snapped = snapCeiling(document, x, z, fixture.id);
    return { patch: { position: slideTo(room, fixture, snapped.x, snapped.z) }, guides: snapped.guides };
  }
  if (fixture.normal[1] > 0.7) {
    const [x, z] = insideRoom(room, toGrid(point[0]), toGrid(point[2]));
    return { patch: { position: [x, fixture.position[1], z] }, guides: [] };
  }
  return { patch: { position: onWall(room, point, fixture.normal) }, guides: [] };
}

/** Moves a light by exactly `delta` along its surface, without snapping, for the arrow keys. It stops where a drag does. */
export function nudgeFixture(room: Room, { position, normal }: Pick<Fixture, "position" | "normal">, delta: Vec3): Vec3 {
  const off = dot(delta, normal);
  // One that was typed closer to a wall than that stays there.
  const hold = (axis: 0 | 1 | 2, low: number, high: number) =>
    clamp(position[axis] + delta[axis] - normal[axis] * off, Math.min(low, position[axis]), Math.max(high, position[axis]));
  const x = hold(0, EDGE - room.width / 2, room.width / 2 - EDGE);
  const z = hold(2, EDGE - room.depth / 2, room.depth / 2 - EDGE);
  return Math.abs(normal[1]) < 0.7 ? [x, hold(1, 0.05, wallHeight(room) - 0.05), z] : slideTo(room, { position, normal }, x, z);
}

/** Metres from the middle of a channel to the surface it is on. */
export const CHANNEL_LIFT = 0.012;

/** Moves linear light by `delta` along its surface. It stops when an end meets a wall, and follows the ceiling it is on. */
export function slideRun(room: Room, { start, end, normal }: Pick<LinearRun, "start" | "end" | "normal">, delta: Vec3): { start: Vec3; end: Vec3 } {
  const off = dot(delta, normal);
  const step = (axis: 0 | 1 | 2, low: number, high: number) =>
    clamp(
      delta[axis] - normal[axis] * off,
      Math.min(0, low + CHANNEL_LIFT - Math.min(start[axis], end[axis])),
      Math.max(0, high - CHANNEL_LIFT - Math.max(start[axis], end[axis])),
    );
  const dx = step(0, -room.width / 2, room.width / 2);
  const dz = step(2, -room.depth / 2, room.depth / 2);
  // Judged by its middle, so it stays level where the ceiling has a step.
  const middle = start.map((value, i) => (value + end[i]) / 2) as Vec3;
  const dy =
    normal[1] < -0.7 && onCeiling(room, middle)
      ? ceilingHeightAt(room, middle[0] + dx, middle[2] + dz) - ceilingHeightAt(room, middle[0], middle[2])
      : step(1, 0, wallHeight(room));
  const moved = (p: Vec3): Vec3 => [p[0] + dx, p[1] + dy, p[2] + dz];
  return { start: moved(start), end: moved(end) };
}

/** Footprint and height of an element, from its kind or its furniture model. */
export function elementSize(element: Element, room: Room, modelSize?: Vec3) {
  const definition = getElementDefinition(element.kind);
  if (definition) {
    // Settings that were never touched keep their defaults.
    const params = Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)]));
    return definition.size(params, room);
  }
  const scale = element.params.scale > 0 ? element.params.scale : 1;
  const [width, height, depth] = modelSize ?? getFurniture(element.modelId)?.size ?? [0.8, 0.8, 0.8];
  return { width: width * scale, height: height * scale, depth: depth * scale };
}

export type Move = { along?: number; elevation?: number; x?: number; z?: number; params?: Record<string, number> };

/** Whether a piece can be raised and lowered. */
function hangs({ kind, modelId, elevation }: Element) {
  const definition = getElementDefinition(kind);
  return definition ? definition.hangs === true : elevation > 0.05 || getFurniture(modelId)?.mount === "wall";
}

/**
 * How far a piece can go with all of it still inside: its middle from the
 * middle of its wall (`along`) or of the room (`x`, `z`), and its bottom from
 * the floor. 0 when it is as big as the wall or the room, or bigger.
 */
export function pieceRange(room: Room, piece: Element, size = elementSize(piece, room)) {
  // Footprint after turning, so furniture stops at the walls.
  const angle = (piece.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const spare = (space: number, taken: number) => Math.max(0, (space - taken) / 2);
  const reach = { x: (size.width * c + size.depth * s) / 2, z: (size.width * s + size.depth * c) / 2 };
  return {
    /** From its middle to its sides. */
    reach,
    along: piece.wall ? spare(wallLength(room, piece.wall), size.width) : 0,
    x: spare(room.width, reach.x * 2),
    z: spare(room.depth, reach.z * 2),
    elevation: Math.max(0, (piece.wall ? wallHeight(room) : roomTop(room)) - size.height),
  };
}

/** The same piece, moved just far enough that all of it is inside. One that is too long ends up in the middle. */
export function holdPiece(room: Room, piece: Element, size = elementSize(piece, room)): Element {
  const range = pieceRange(room, piece, size);
  if (!piece.wall) {
    const [x, z] = [clamp(piece.x, -range.x, range.x), clamp(piece.z, -range.z, range.z)];
    return { ...piece, ...(piece.ceiling ? offStep(room, x, z, range.reach) : { x, z }) };
  }
  const along = clamp(piece.along, -range.along, range.along);
  return { ...piece, along, elevation: hangs(piece) ? clamp(piece.elevation, 0, range.elevation) : piece.elevation };
}

/**
 * Another spot on the ceiling when half of a piece would hang over the edge of a
 * tray or a floating ceiling: beside it where there is room, else on the middle part.
 */
function offStep({ width, depth, ceiling }: Room, x: number, z: number, reach: { x: number; z: number }): { x: number; z: number } {
  if (ceiling.type === "flat") return { x, z };
  const border = ceiling.type === "tray" ? ceiling.border : ceiling.gap;
  const inner = { x: width / 2 - border, z: depth / 2 - border };
  if (Math.abs(x) > inner.x || Math.abs(z) > inner.z) {
    const out = { x: inner.x + reach.x, z: inner.z + reach.z };
    const missing = { x: out.x - Math.abs(x), z: out.z - Math.abs(z) };
    if (missing.x <= 1e-6 || missing.z <= 1e-6) return { x, z };
    const fits = { x: border >= reach.x * 2, z: border >= reach.z * 2 };
    if (fits.x && !(fits.z && missing.z < missing.x)) return { x: Math.sign(x) * out.x, z };
    if (fits.z) return { x, z: Math.sign(z) * out.z };
  }
  const within = (value: number, limit: number) => clamp(value, -Math.max(0, limit), Math.max(0, limit));
  return { x: within(x, inner.x - reach.x), z: within(z, inner.z - reach.z) };
}

/** Slides something along the ceiling, lined up the way lights are. */
export function dragOnCeiling(document: StudioDocument, start: Element, delta: Vec3, size: ElementSize): { move: Move; guides: Guide[] } {
  const { room } = document;
  const wanted = holdPiece(room, { ...start, x: start.x + delta[0], z: start.z + delta[2] }, size);
  const snapped = snapCeiling(document, wanted.x, wanted.z, start.id);
  const { x, z } = holdPiece(room, { ...start, x: snapped.x, z: snapped.z }, size);
  const lined = Math.abs(x - snapped.x) < 1e-6 && Math.abs(z - snapped.z) < 1e-6;
  return { move: { x, z }, guides: lined ? snapped.guides : [] };
}

/** Slides an element along its wall, or across the floor. `delta` is measured from where the drag started. */
export function dragElement(room: Room, start: Element, delta: Vec3, size: ElementSize): Move {
  const range = pieceRange(room, start, size);
  const settle = (value: number, limit: number) => {
    const held = clamp(value, -limit, limit);
    if (Math.abs(held) < SNAP) return 0;
    return Math.abs(Math.abs(held) - limit) < SNAP ? Math.sign(held) * limit : toGrid(held);
  };
  if (start.wall) {
    const inward = wallNormal(room, start.wall);
    // Right-hand direction of the wall as seen from the room.
    const right = cross([0, 1, 0], inward);
    const along = settle(start.along + delta[0] * right[0] + delta[2] * right[2], range.along);
    if (!hangs(start)) return { along };
    // The height that people measure comes out in whole inches.
    const lift = getElementDefinition(start.kind)?.heightToMiddle ? size.height / 2 : 0;
    return { along, elevation: clamp(toGrid(start.elevation + lift + delta[1]) - lift, 0, range.elevation) };
  }
  return { x: settle(start.x + delta[0], range.x), z: settle(start.z + delta[2], range.z) };
}

/** Moves an element by exactly `delta`, without snapping, for the arrow keys. It stops where a drag does. */
export function nudgeElement(room: Room, element: Element, delta: Vec3, size: ElementSize): Move {
  if (!element.wall) {
    const { x, z } = holdPiece(room, { ...element, x: element.x + delta[0], z: element.z + delta[2] }, size);
    return { x, z };
  }
  const right = elementFrame(room, element).x;
  const moved = { ...element, along: element.along + delta[0] * right[0] + delta[2] * right[2] };
  if (!hangs(element)) return { along: holdPiece(room, moved, size).along };
  const { along, elevation } = holdPiece(room, { ...moved, elevation: element.elevation + delta[1] }, size);
  return { along, elevation };
}

/** Distances from a ceiling point to the nearest wall in each direction, for dimension lines. */
export function wallDistances(room: Room, point: Vec3): Array<{ wall: WallId; distance: number; from: Vec3; to: Vec3 }> {
  const [x, y, z] = point;
  const eastWest = x >= 0
    ? { wall: "east" as const, distance: room.width / 2 - x, to: [room.width / 2, y, z] as Vec3 }
    : { wall: "west" as const, distance: x + room.width / 2, to: [-room.width / 2, y, z] as Vec3 };
  const northSouth = z >= 0
    ? { wall: "south" as const, distance: room.depth / 2 - z, to: [x, y, room.depth / 2] as Vec3 }
    : { wall: "north" as const, distance: z + room.depth / 2, to: [x, y, -room.depth / 2] as Vec3 };
  return [eastWest, northSouth].map((item) => ({ ...item, from: point }));
}

/** Turns new furniture away from the closest wall, and stands it against that wall when it is dropped right by it. */
export function settleFurniture(room: Room, x: number, z: number, depth: number): { x: number; z: number; rotation: number } {
  const { wall, distance } = nearestWall(room, x, z);
  const [nx, , nz] = wallNormal(room, wall);
  const rotation = (Math.round((Math.atan2(nx, nz) * 180) / Math.PI) + 360) % 360;
  if (distance > depth / 2 + 0.3) return { x, z, rotation };
  const shift = depth / 2 + 0.02 - distance;
  return { x: x + nx * shift, z: z + nz * shift, rotation };
}
