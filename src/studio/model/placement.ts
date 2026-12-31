/** Where things land when they are placed or dragged. */
import { tiltLimit, washTilt, type LightFamily, type LightOption } from "../catalog/types";
import { cross, dot, normalize } from "../light/lights";
import { boundsOf, depthInside, dot2, minus } from "../plan/geometry";
import type { Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { paramValue, type ElementSize } from "../scene/elements/builder";
import { ceilingHeightAt, elementFrame, headingOf, nearestWall, roomTop, wallBehind, wallHeight, wallLength, wallNormal } from "../scene/frames";
import { roomAround } from "../scene/roomOf";
import { getFurniture } from "../scene/furniture";
import { isIn, openSpace, spaceNear, topOf } from "../scene/shell";
import type { NewFixture } from "./operations";
import type { Element, Fixture, FixtureMount, LinearRun, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";
import { bar, footprint, holdBetween, holdInside, ring, wallAhead, wallsAround, type Edge, type Reach } from "./within";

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

/** Lines a ceiling position up with what else is up there in the same room, and with the middle between its walls. */
export function snapCeiling(document: StudioDocument, x: number, z: number, exclude?: string): { x: number; z: number; guides: Guide[] } {
  const { room } = document;
  const spaces = openSpace(room, spaceNear(room, x, z));
  const others: Array<{ position: Vec3 }> = [
    ...document.fixtures.filter((item) => item.id !== exclude && item.normal[1] < -0.7),
    ...document.elements.filter((item) => item.id !== exclude && item.ceiling).map((item) => ({ position: elementFrame(room, item).origin })),
  ].filter(({ position }) => spaces.some((space) => isIn(space, [position[0], position[2]])));
  const best = (value: number, candidates: Array<{ at: number; from: Vec3 }>) => {
    let found: { at: number; from: Vec3 } | null = null;
    for (const item of candidates) {
      if (Math.abs(item.at - value) < SNAP && (!found || Math.abs(item.at - value) < Math.abs(found.at - value))) found = item;
    }
    return found;
  };
  const y = ceilingHeightAt(room, x, z);
  const { west, east, north, south } = wallsAround(room, [x, z]);
  const middleX = x + (east.distance - west.distance) / 2;
  const middleZ = z + (south.distance - north.distance) / 2;
  const alongX = best(x, [...others.map((item) => ({ at: item.position[0], from: item.position })), { at: middleX, from: [middleX, y, z - north.distance] as Vec3 }]);
  const alongZ = best(z, [...others.map((item) => ({ at: item.position[2], from: item.position })), { at: middleZ, from: [x - west.distance, y, middleZ] as Vec3 }]);
  const [gridX, gridZ] = onGrid(room, x, z);
  const sx = alongX ? alongX.at : gridX;
  const sz = alongZ ? alongZ.at : gridZ;
  const to: Vec3 = [sx, y, sz];
  const guides: Guide[] = [];
  if (alongX) guides.push([alongX.from, to]);
  if (alongZ) guides.push([alongZ.from, to]);
  return { x: sx, z: sz, guides };
}

/** Whole inches from the middle of the room. */
function onGrid(room: Room, x: number, z: number): Point {
  const { left, right, top, bottom } = boundsOf(spaceNear(room, x, z).outline);
  const [mx, mz] = [(left + right) / 2, (top + bottom) / 2];
  return [mx + toGrid(x - mx), mz + toGrid(z - mz)];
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
    const [x, z] = holdInside(room, [hit.point[0], hit.point[2]], ring(EDGE));
    const [gridX, gridZ] = onGrid(room, x, z);
    const snapped = onCeiling ? snapCeiling(document, x, z) : { x: gridX, z: gridZ, guides: [] };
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
    const [x, z] = onGrid(room, hit.point[0], hit.point[2]);
    return { product, mount, position: [x, hit.point[1], z], normal: [0, 1, 0], guides: [] };
  }
  return { product, mount, position: onWall(room, hit.point, hit.normal), normal: flat(hit.normal), guides: [] };
}

const flat = (normal: Vec3): Vec3 => {
  const [x, , z] = normalize([normal[0], 0, normal[2]]);
  return [Math.abs(x) < 1e-6 ? 0 : x, 0, Math.abs(z) < 1e-6 ? 0 : z];
};

/** Along something upright, to the right as seen from in front of it. */
const alongWall = (normal: Vec3): Point => [normal[2], -normal[0]];

/** A place on a wall, or on the front or side of something that stands against one. Only the way along it is rounded, so a light stays on the surface. */
function onWall(room: Room, [x, height, z]: Vec3, normal: Vec3): Vec3 {
  const right = alongWall(flat(normal));
  const top = wallHeight(room, wallBehind(room, [x, height, z], normal));
  const { left, right: far, top: near, bottom } = boundsOf(spaceNear(room, x, z).outline);
  const from = dot2(minus([x, z], [(left + far) / 2, (near + bottom) / 2]), right);
  const ahead = (sign: 1 | -1) => (wallAhead(room, [x, z], [right[0] * sign, right[1] * sign])?.distance ?? Infinity) - EDGE;
  const step = clamp(toGrid(from) - from, -ahead(-1), ahead(1));
  return [x + right[0] * step, clamp(toGrid(height), 0.05, top - 0.05), z + right[1] * step];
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
    const [x, z] = holdInside(room, [point[0], point[2]], ring(EDGE));
    const snapped = snapCeiling(document, x, z, fixture.id);
    return { patch: { position: slideTo(room, fixture, snapped.x, snapped.z) }, guides: snapped.guides };
  }
  if (fixture.normal[1] > 0.7) {
    const [x, z] = holdInside(room, onGrid(room, point[0], point[2]), ring(EDGE));
    return { patch: { position: [x, fixture.position[1], z] }, guides: [] };
  }
  return { patch: { position: onWall(room, point, fixture.normal) }, guides: [] };
}

/** Moves a light by exactly `delta` along its surface, without snapping, for the arrow keys. It stops where a drag does. */
export function nudgeFixture(room: Room, { position, normal }: Pick<Fixture, "position" | "normal">, delta: Vec3): Vec3 {
  const off = dot(delta, normal);
  const [x, y, z] = position;
  // One that was typed closer to a wall than that stays there.
  const [nx, nz] = holdInside(room, [x + delta[0] - normal[0] * off, z + delta[2] - normal[2] * off], ring(EDGE), [x, z]);
  if (Math.abs(normal[1]) >= 0.7) return slideTo(room, { position, normal }, nx, nz);
  const top = wallHeight(room, wallBehind(room, position, normal)) - 0.05;
  return [nx, clamp(y + delta[1] - normal[1] * off, Math.min(0.05, y), Math.max(top, y)), nz];
}

/** Metres from the middle of a channel to the surface it is on. */
export const CHANNEL_LIFT = 0.012;

/** Moves linear light by `delta` along its surface. It stops when an end meets a wall, and follows the ceiling it is on. */
export function slideRun(room: Room, { start, end, normal }: Pick<LinearRun, "start" | "end" | "normal">, delta: Vec3): { start: Vec3; end: Vec3 } {
  const off = dot(delta, normal);
  // Judged by its middle, so it stays level where the ceiling has a step.
  const [x, y, z] = start.map((value, i) => (value + end[i]) / 2) as Vec3;
  const reach = bar([(end[0] - start[0]) / 2, (end[2] - start[2]) / 2], CHANNEL_LIFT);
  const [nx, nz] = holdInside(room, [x + delta[0] - normal[0] * off, z + delta[2] - normal[2] * off], reach, [x, z]);
  const top = wallHeight(room, wallBehind(room, [x, y, z], normal));
  const dy =
    normal[1] < -0.7 && onCeiling(room, [x, y, z])
      ? ceilingHeightAt(room, nx, nz) - ceilingHeightAt(room, x, z)
      : clamp(
          delta[1] - normal[1] * off,
          Math.min(0, CHANNEL_LIFT - Math.min(start[1], end[1])),
          Math.max(0, top - CHANNEL_LIFT - Math.max(start[1], end[1])),
        );
  const moved = (p: Vec3): Vec3 => [p[0] + nx - x, p[1] + dy, p[2] + nz - z];
  return { start: moved(start), end: moved(end) };
}

/** Footprint and height of an element, from its kind or its furniture model. */
export function elementSize(element: Element, room: Room, modelSize?: Vec3) {
  const definition = getElementDefinition(element.kind);
  if (definition) {
    // Settings that were never touched keep their defaults.
    const params = Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)]));
    return definition.size(params, roomAround(room, element));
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
 * How far a piece can go with all of it still inside: its middle along its wall,
 * from the middle of that wall, or straight along the floor, and its bottom from
 * the floor. Where it is as big as the wall or the room, or bigger, there is only the middle.
 */
export function pieceRange(room: Room, piece: Element, size = elementSize(piece, room)) {
  const reach = footprint(size.width, size.depth, piece.rotation);
  const around = wallsAround(room, [piece.x, piece.z]);
  const between = (at: number, before: number, after: number, half: number): [number, number] => {
    const [low, high] = [at - before + half, at + after - half];
    return low <= high ? [low, high] : [(low + high) / 2, (low + high) / 2];
  };
  const top = piece.wall ? wallHeight(room, piece.wall) : topOf(spaceNear(room, piece.x, piece.z));
  return {
    /** From its middle to its sides. */
    reach: { x: reach([1, 0]), z: reach([0, 1]) },
    /** The walls next to it. */
    around,
    along: piece.wall ? Math.max(0, (wallLength(room, piece.wall) - size.width) / 2) : 0,
    x: between(piece.x, around.west.distance, around.east.distance, reach([1, 0])),
    z: between(piece.z, around.north.distance, around.south.distance, reach([0, 1])),
    elevation: Math.max(0, top - size.height),
  };
}

/** The same piece, moved just far enough that all of it is inside. One that is too long ends up in the middle. */
export function holdPiece(room: Room, piece: Element, size = elementSize(piece, room)): Element {
  if (!piece.wall) {
    const reach = footprint(size.width, size.depth, piece.rotation);
    const held = holdInside(room, [piece.x, piece.z], reach);
    const [x, z] = piece.ceiling ? offStep(room, held, reach) : held;
    return { ...piece, x, z };
  }
  const range = pieceRange(room, piece, size);
  const along = clamp(piece.along, -range.along, range.along);
  return { ...piece, along, elevation: hangs(piece) ? clamp(piece.elevation, 0, range.elevation) : piece.elevation };
}

/**
 * Another spot on the ceiling when half of a piece would hang over the edge of a
 * tray or a floating ceiling: beside it where there is room, else on the middle part.
 */
function offStep(room: Room, at: Point, reach: Reach): Point {
  const { outline, holes, inner } = spaceNear(room, ...at);
  if (!inner) return at;
  const edges = inner.map((a, i): Edge => {
    const [dx, dz] = minus(inner[(i + 1) % inner.length], a);
    const length = Math.hypot(dx, dz);
    const right: Point = [dx / length, dz / length];
    return { a, right, normal: [-right[1], right[0]], length };
  });
  const over = edges.flatMap((edge) => {
    const t = dot2(minus(at, edge.a), edge.right);
    const half = reach(edge.right);
    const gap = dot2(minus(at, edge.a), edge.normal);
    if (Math.abs(gap) >= reach(edge.normal) - 1e-6 || t + half <= 1e-6 || t - half >= edge.length - 1e-6) return [];
    // As wide as the lower or higher part of the ceiling is along this edge.
    const middle: Point = [edge.a[0] + (edge.right[0] * edge.length) / 2, edge.a[1] + (edge.right[1] * edge.length) / 2];
    return [{ edge, gap, fits: depthInside(outline, holes, middle) >= reach(edge.normal) * 2 }];
  });
  if (over.length === 0) return at;
  if (!isIn({ outline: inner, holes: [] }, at)) {
    const out = over.filter(({ gap, fits }) => fits && gap <= 0).sort((one, two) => reach(one.edge.normal) + one.gap - reach(two.edge.normal) - two.gap)[0];
    if (out) {
      const by = reach(out.edge.normal) + out.gap;
      return [at[0] - out.edge.normal[0] * by, at[1] - out.edge.normal[1] * by];
    }
  }
  const onto = isIn({ outline: inner, holes: [] }, at) ? at : closest(edges, at);
  return holdBetween(edges, onto, reach);
}

/** The closest point on any of the edges. */
function closest(edges: Edge[], at: Point): Point {
  const points = edges.map(({ a, right, length }): Point => {
    const t = clamp(dot2(minus(at, a), right), 0, length);
    return [a[0] + right[0] * t, a[1] + right[1] * t];
  });
  return points.reduce((best, p) => (Math.hypot(p[0] - at[0], p[1] - at[1]) < Math.hypot(best[0] - at[0], best[1] - at[1]) ? p : best));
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
  const settle = (value: number, [low, high]: [number, number], middle: number) => {
    const held = clamp(value, low, high);
    if (Math.abs(held - (low + high) / 2) < SNAP) return (low + high) / 2;
    if (held - low < SNAP) return low;
    return high - held < SNAP ? high : middle + toGrid(held - middle);
  };
  if (start.wall) {
    const range = pieceRange(room, start, size);
    const inward = wallNormal(room, start.wall);
    // Right-hand direction of the wall as seen from the room.
    const right = cross([0, 1, 0], inward);
    const along = settle(start.along + delta[0] * right[0] + delta[2] * right[2], [-range.along, range.along], 0);
    if (!hangs(start)) return { along };
    // The height that people measure comes out in whole inches.
    const lift = getElementDefinition(start.kind)?.heightToMiddle ? size.height / 2 : 0;
    return { along, elevation: clamp(toGrid(start.elevation + lift + delta[1]) - lift, 0, range.elevation) };
  }
  const reach = footprint(size.width, size.depth, start.rotation);
  const [x, z] = holdInside(room, [start.x + delta[0], start.z + delta[2]], reach);
  const range = pieceRange(room, { ...start, x, z }, size);
  const { left, right, top, bottom } = boundsOf(spaceNear(room, x, z).outline);
  const settled: Point = [settle(x, range.x, (left + right) / 2), settle(z, range.z, (top + bottom) / 2)];
  const [sx, sz] = holdInside(room, settled, reach);
  return { x: sx, z: sz };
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
  const { west, east, north, south } = wallsAround(room, [x, z]);
  const eastWest = east.distance <= west.distance ? { ...east, to: [x + east.distance, y, z] as Vec3 } : { ...west, to: [x - west.distance, y, z] as Vec3 };
  const northSouth = south.distance <= north.distance ? { ...south, to: [x, y, z + south.distance] as Vec3 } : { ...north, to: [x, y, z - north.distance] as Vec3 };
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
