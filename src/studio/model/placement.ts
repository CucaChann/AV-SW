/** Where things land when they are placed or dragged. */
import { tiltLimit, type LightFamily, type LightOption } from "../catalog/types";
import { ceilingHeightAt, headingOf, nearestWall, wallHeight, wallLength, wallNormal } from "../scene/frames";
import { getElementDefinition } from "../scene/elements";
import { paramValue } from "../scene/elements/builder";
import { getFurniture } from "../scene/furniture";
import { cross, normalize } from "../light/lights";
import { mountFor, type NewFixture } from "./operations";
import type { Element, Fixture, FixtureMount, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";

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

/** Surfaces a mount can sit on, judged by which way they face. */
export function mountAccepts(mount: FixtureMount, normal: Vec3) {
  if (mount === "ceiling" || mount === "pendant") return normal[1] < -0.7;
  if (mount === "floor") return normal[1] > 0.7;
  return Math.abs(normal[1]) < 0.4;
}

/** Lines a ceiling position up with other fixtures and the room's centre lines. */
export function snapCeiling(document: StudioDocument, x: number, z: number, exclude?: string): { x: number; z: number; guides: Guide[] } {
  const { room } = document;
  const others = document.fixtures.filter((item) => item.id !== exclude && item.normal[1] < -0.7);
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
    const toWall = wallNormal(wall.wall);
    return {
      product,
      mount,
      position: [snapped.x, y, snapped.z],
      normal: [0, -1, 0],
      heading: headingOf([-toWall[0], 0, -toWall[2]]),
      // A wash lens already throws to the side, so the head stays straight.
      tilt: option.distribution === "wall-wash" || option.form === "surface" ? 0 : Math.min(30, tiltLimit({ family, option }).degrees),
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

/** Moves a fixture along the surface it is mounted on. */
export function dragFixture(document: StudioDocument, fixture: Fixture, point: Vec3): { patch: Partial<Fixture>; guides: Guide[] } {
  const { room } = document;
  if (fixture.normal[1] < -0.7) {
    const height = ceilingHeightAt(room, fixture.position[0], fixture.position[2]);
    const attached = Math.abs(fixture.position[1] - height) < 0.02;
    const [x, z] = insideRoom(room, point[0], point[2]);
    const snapped = snapCeiling(document, x, z, fixture.id);
    return {
      patch: { position: [snapped.x, attached ? ceilingHeightAt(room, snapped.x, snapped.z) : fixture.position[1], snapped.z] },
      guides: snapped.guides,
    };
  }
  if (fixture.normal[1] > 0.7) {
    const [x, z] = insideRoom(room, toGrid(point[0]), toGrid(point[2]));
    return { patch: { position: [x, fixture.position[1], z] }, guides: [] };
  }
  return { patch: { position: onWall(room, point, fixture.normal) }, guides: [] };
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

export type Move = { along?: number; elevation?: number; x?: number; z?: number };

/** Slides an element along its wall, or across the floor. `delta` is measured from where the drag started. */
export function dragElement(room: Room, start: Element, delta: Vec3, size: { width: number; height: number; depth: number }): Move {
  if (start.wall) {
    const inward = wallNormal(start.wall);
    // Right-hand direction of the wall as seen from the room.
    const right = cross([0, 1, 0], inward);
    const slide = delta[0] * right[0] + delta[2] * right[2];
    const half = Math.max(0, wallLength(room, start.wall) / 2 - size.width / 2);
    let along = clamp(start.along + slide, -half, half);
    if (Math.abs(along) < SNAP) along = 0;
    else if (Math.abs(Math.abs(along) - half) < SNAP) along = Math.sign(along) * half;
    else along = toGrid(along);
    const definition = getElementDefinition(start.kind);
    const hangs = definition ? definition.hangs === true : start.elevation > 0.05;
    if (!hangs) return { along };
    const top = Math.max(0, wallHeight(room) - size.height);
    return { along, elevation: clamp(toGrid(start.elevation + delta[1]), 0, top) };
  }
  // Footprint after turning, so furniture stops at the walls.
  const angle = (start.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const hx = (size.width * c + size.depth * s) / 2;
  const hz = (size.width * s + size.depth * c) / 2;
  const settle = (value: number, limit: number) => {
    const edge = Math.max(0, limit);
    const held = clamp(value, -edge, edge);
    if (Math.abs(held) < SNAP) return 0;
    return Math.abs(Math.abs(held) - edge) < SNAP ? Math.sign(held) * edge : toGrid(held);
  };
  return { x: settle(start.x + delta[0], room.width / 2 - hx), z: settle(start.z + delta[2], room.depth / 2 - hz) };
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
  const [nx, , nz] = wallNormal(wall);
  const rotation = (Math.round((Math.atan2(nx, nz) * 180) / Math.PI) + 360) % 360;
  if (distance > depth / 2 + 0.3) return { x, z, rotation };
  const shift = depth / 2 + 0.02 - distance;
  return { x: x + nx * shift, z: z + nz * shift, rotation };
}
