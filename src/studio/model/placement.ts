/** Where things land when they are placed or dragged. */
import { barOf, depthOf, extentOf, halfHeightOf, lieOf, reachOf, shortestDrop, TRACK } from "../catalog/bodies";
import { FORMS } from "../catalog/forms";
import { tiltLimit, washTilt, type LightFamily, type LightOption } from "../catalog/types";
import { cross, dot, normalize } from "../light/lights";
import { boundsOf, depthInside, distance, dot2, minus } from "../plan/geometry";
import type { Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { paramValue, type ElementDefinition, type ElementSize } from "../scene/elements/builder";
import { ceilingHeightAt, elementFrame, faceOf, headingOf, headingToVector, nearestWall, wallBehind, wallHeight, wallLength, wallNormal } from "../scene/frames";
import { roomAround } from "../scene/roomOf";
import { getFurniture } from "../scene/furniture";
import { isIn, openSpace, spaceNear, topOf } from "../scene/shell";
import { isOpening } from "./fromPlan";
import type { NewFixture } from "./operations";
import type { Element, Fixture, FixtureMount, LinearRun, ProductChoice, Room, StudioDocument, Vec3, WallId } from "./types";
import { bar, footprint, holdBetween, holdInside, ring, wallAhead, wallsAround, type Edge, type Reach } from "./within";

export type Ray = { origin: Vec3; direction: Vec3 };
/** Dashed line showing what something lined up with. */
export type Guide = [Vec3, Vec3];

export const SNAP = 0.06;
/** Positions settle on whole inches. */
const GRID = 0.0254;
const EDGE = 0.08;

export const toGrid = (value: number) => Math.round(value / GRID) * GRID;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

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
export const mountFor = ({ form }: Pick<LightOption, "form">): FixtureMount => FORMS[form].mount;

/** What a light looks like, as far as its place depends on it. */
export type Look = { family: LightFamily; option: LightOption };

/** How far a light reaches from its middle. A long one lies along its heading or across it, and a track head has its piece of track across it. */
const bodyOf = (look: Look, heading = 0): Reach => {
  const lies = lieOf(look);
  // Headings turn the other way than pieces do.
  if (lies) return lies.across ? footprint(lies.length, lies.width, -heading) : footprint(lies.width, lies.length, -heading);
  const around = ring(reachOf(look));
  if (look.option.form === "track") {
    const [x, , z] = headingToVector(heading);
    const { width, length } = TRACK;
    const track = Math.abs(x) > Math.abs(z) ? footprint(width, length) : footprint(length, width);
    return (direction) => Math.max(around(direction), track(direction));
  }
  return around;
};

/** Room a light keeps to every side. */
const roomFor = (look: Look | undefined, heading?: number): Reach => {
  const body = look && bodyOf(look, heading);
  return (direction) => Math.max(EDGE, body ? body(direction) + 0.012 : 0);
};

/** Nothing of it is in the way: it fits wherever its small opening does. */
const isOnlyAnOpening = (look: Look) => FORMS[look.option.form].builtIn && !FORMS[look.option.form].wide && !lieOf(look);

/** Whether all of what hangs, or of a ring in the ceiling, is inside the room. A wide one has no place in a closet. */
function hasRoom(room: Room, [x, z]: Point, look: Look, heading = 0): boolean {
  if (isOnlyAnOpening(look)) return true;
  const spaces = openSpace(room, spaceNear(room, x, z));
  const reach = Math.max(0, reachOf(look) - 0.002);
  const lies = lieOf(look);
  const [dx, , dz] = headingToVector(lies?.across ? heading + 90 : heading);
  const rim: Point[] = lies
    ? [-1, -0.5, 0.5, 1].map((share) => [x + dx * reach * share, z + dz * reach * share])
    : Array.from({ length: 16 }, (_, i) => [x + reach * Math.cos((i * Math.PI) / 8), z + reach * Math.sin((i * Math.PI) / 8)]);
  return rim.every((point) => spaces.some((space) => isIn(space, point)));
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

/** Recessed lights and track heads start out aimed at the nearest wall. What hangs in the open starts straight down. */
const AIMED_AT_FIRST: ReadonlyArray<LightOption["form"]> = ["adjustable", "track"];

/** Heading from a place to the nearest wall. */
function towardWall(room: Room, x: number, z: number) {
  const [nx, , nz] = wallNormal(room, nearestWall(room, x, z).wall);
  return headingOf([-nx, 0, -nz]);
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
  const look = { family, option };
  if (mount === "ceiling" || mount === "pendant") {
    const onCeiling = Math.abs(hit.point[1] - ceilingHeightAt(room, hit.point[0], hit.point[2])) < 0.02;
    const facing = FORMS[option.form].turns ? alongTheTable(document, hit.point) : towardWall(room, hit.point[0], hit.point[2]);
    const [x, z] = holdInside(room, [hit.point[0], hit.point[2]], roomFor(look, facing));
    const [gridX, gridZ] = onGrid(room, x, z);
    const snapped = onCeiling ? offTheStep(room, look, snapCeiling(document, x, z), facing) : { x: gridX, z: gridZ, guides: [] };
    if (!hasRoom(room, [snapped.x, snapped.z], look, facing)) return null;
    const y = onCeiling ? ceilingHeightAt(room, snapped.x, snapped.z) : hit.point[1];
    const start = AIMED_AT_FIRST.includes(option.form) ? Math.min(30, tiltLimit(look).degrees) : 0;
    const position: Vec3 = [snapped.x, y, snapped.z];
    // A long one stays the way it was given its place.
    const heading = lieOf(look) ? facing : towardWall(room, snapped.x, snapped.z);
    return {
      product,
      mount,
      position,
      normal: [0, -1, 0],
      heading,
      tilt: option.distribution === "wall-wash" ? washTilt(look) : start,
      ...(mount === "pendant" ? { drop: firstDrop(document, position, look, heading) } : {}),
      guides: snapped.guides,
    };
  }
  if (mount === "floor") {
    const inFloor = option.form === "in-ground";
    // Not in a table, and not in a rug.
    if (inFloor && hit.point[1] > 0.004) return null;
    const [x, z] = holdInside(room, onGrid(room, hit.point[0], hit.point[2]), roomFor(look));
    const place = { product, mount, position: [x, hit.point[1], z] as Vec3, normal: [0, 1, 0] as Vec3, guides: [] };
    return inFloor ? { ...place, inFloor, heading: towardWall(room, x, z) } : place;
  }
  const point: Vec3 = option.form === "step" ? [hit.point[0], stepHeight(document, hit), hit.point[2]] : hit.point;
  return { product, mount, position: onWall(room, point, hit.normal, look), normal: flat(hit.normal), guides: [] };
}

/** Lights on a stair or a path sit about this high, metres. */
const LOW = 0.3;

/** A step light goes low on its wall, wherever on it someone clicks. On a stair, or on the wall beside one, it goes where the click is. */
function stepHeight(document: StudioDocument, { point, normal }: { point: Vec3; normal: Vec3 }) {
  const { room, elements } = document;
  const wall = wallBehind(room, point, normal);
  const onTheWall = wall !== null && Math.abs(nearestWall(room, point[0], point[2]).distance) < 0.02;
  if (!onTheWall || point[1] < LOW * 1.6) return point[1];
  const inTheWay = elements.some((piece) => !piece.ceiling && piece.kind !== "rug" && covers(room, piece, [point[0], point[2]], 0.05) && spanOf(room, piece)[1] > LOW);
  return inTheWay ? point[1] : LOW;
}

/** What hangs down beside a step in the ceiling would be in its edge. */
function offTheStep<T extends { x: number; z: number }>(room: Room, look: Look | undefined, at: T, heading?: number): T {
  if (!look || isOnlyAnOpening(look)) return at;
  const [x, z] = offStep(room, [at.x, at.z], roomFor(look, heading));
  return x === at.x && z === at.z ? at : { ...at, x, z, guides: [] };
}

// ---------------------------------------------------------------- pendants

/** From the floor to the lower edge of a pendant where people walk under it, and from a table or an island up to it, metres. */
const OVERHEAD = 2.1;
const OVER_TABLE = 0.9;
/** Tops this high; coffee tables are lower. */
const TABLE: [number, number] = [0.65, 1.15];
/** Air between a pendant and what is under it. */
export const AIR = 0.03;

/** Whether a piece takes up a place on the floor, or comes closer to it than `reach`. */
function covers(room: Room, piece: Element, [x, z]: Point, reach: number) {
  const { width, depth } = elementSize(piece, room);
  const { origin, x: right, z: front } = elementFrame(room, piece);
  const from: Point = [x - origin[0], z - origin[2]];
  const across = dot2(from, [right[0], right[2]]);
  const out = dot2(from, [front[0], front[2]]) - (piece.wall ? depth / 2 : 0);
  return Math.abs(across) < width / 2 + reach && Math.abs(out) < depth / 2 + reach;
}

/** Lowest and highest point of a piece. */
function spanOf(room: Room, piece: Element): [number, number] {
  const { height } = elementSize(piece, room);
  return piece.wall || !piece.ceiling ? [piece.elevation, piece.elevation + height] : [0, 0];
}

const solid = ({ ceiling, kind }: Element) => !ceiling && kind !== "rug";

/** Places along something straight, closer together than any piece is wide. */
export function placesAlong(from: Point, to: Point): Point[] {
  const steps = Math.max(1, Math.ceil(distance(from, to) / 0.15));
  return Array.from({ length: steps + 1 }, (_, i) => [from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]);
}

/** Places that a pendant is over, and how far it reaches around each. */
function placesUnder([x, , z]: Vec3, look: Look, heading: number): { places: Point[]; reach: number } {
  if (!FORMS[look.option.form].turns) return { places: [[x, z]], reach: extentOf(look).radius };
  const { length, thick } = barOf(look);
  const [dx, , dz] = headingToVector(heading);
  const half = length / 2;
  return { places: placesAlong([x - dx * half, z - dz * half], [x + dx * half, z + dz * half]), reach: thick };
}

/** Top of the highest thing under any of these places that ends below a height, metres from the floor. */
export function topUnder({ room, elements }: StudioDocument, places: Point[], reach: number, below: number): number {
  const under = elements.filter((piece) => solid(piece) && places.some((place) => covers(room, piece, place, reach)));
  return Math.max(0, ...under.map((piece) => spanOf(room, piece)[1]).filter((top) => top < below));
}

/** The least and the most that a pendant can hang down in its place: clear of the ceiling, and of what is under it. */
export function dropRange(document: StudioDocument, position: Vec3, look: Look, heading = 0): [number, number] {
  const { below } = extentOf(look);
  const least = shortestDrop(look);
  const { places, reach } = placesUnder(position, look, heading);
  return [least, Math.max(least, position[1] - topUnder(document, places, reach, position[1] - least) - below - AIR)];
}

/** Tables, desks and islands, but no chair of the same height. */
const isTable = ({ kind, modelId }: Element) => kind === "table" || kind === "island" || (modelId !== undefined && getFurniture(modelId)?.group === "Tables");

/** Plates on a table and a bowl on an island are part of these pieces, but not what the height is measured from. */
const bare = (piece: Element): Element => ({ ...piece, params: { ...piece.params, set: 0, styled: 0 } });

/** How high above the floor the lower edge of something that hangs is at first: over a table or an island as over a table, else so that people can walk under it. */
export function firstEdge({ room, elements }: StudioDocument, places: Point[]): number {
  const below = elements.filter((piece) => isTable(piece) && places.some((place) => covers(room, piece, place, 0)));
  const table = Math.max(0, ...below.map((piece) => spanOf(room, bare(piece))[1]).filter((top) => top >= TABLE[0] && top <= TABLE[1]));
  return toGrid(table > 0 ? table + OVER_TABLE : OVERHEAD);
}

/** How far down a new pendant hangs. */
export function firstDrop(document: StudioDocument, position: Vec3, look: Look, heading = 0): number {
  const [x, y, z] = position;
  const edge = firstEdge(document, [[x, z]]);
  const { above, below: under } = extentOf(look);
  const [least, most] = dropRange(document, position, look, heading);
  const wanted = clamp(y - edge - under, least, most);
  // A stem that isn't cut to length starts out as the listed one that comes closest.
  const listed = (look.option.stems?.lengths ?? []).map((length) => length + above).filter((drop) => drop >= least && drop <= most);
  return listed.reduce((best, drop) => (Math.abs(drop - wanted) < Math.abs(best - wanted) ? drop : best), listed[0] ?? wanted);
}

/** The table or the island under a place: its middle, the way its long side runs, and half of its length and of its width. */
export function tableUnder({ room, elements }: StudioDocument, place: Point): { middle: Point; along: Point; half: [number, number] } | null {
  const table = elements.find((piece) => isTable(piece) && covers(room, piece, place, 0));
  if (!table) return null;
  const { width, depth } = elementSize(table, room);
  const { origin, x, z } = elementFrame(room, table);
  const [[dx, , dz], ...half] = width >= depth ? [x, width / 2, depth / 2] as const : [z, depth / 2, width / 2] as const;
  return { middle: [origin[0], origin[2]], along: [dx, dz], half };
}

/** A long light starts out along the table or the island below it, else along its room. */
function alongTheTable(document: StudioDocument, [x, , z]: Vec3): number {
  const table = tableUnder(document, [x, z]);
  if (table) return Math.round(headingOf([table.along[0], 0, table.along[1]])) % 360;
  const { left, right, top, bottom } = boundsOf(spaceNear(document.room, x, z).outline);
  return right - left >= bottom - top ? 90 : 0;
}

/** The drop with which a pendant stays as high above the floor in a new place, or as high as it can. */
function dropAt(document: StudioDocument, { position, drop, heading }: Pick<Fixture, "position" | "drop" | "heading">, to: Vec3, look: Look): number {
  return clamp(drop + to[1] - position[1], ...dropRange(document, to, look, heading));
}

const flat = (normal: Vec3): Vec3 => {
  const [x, , z] = normalize([normal[0], 0, normal[2]]);
  return [Math.abs(x) < 1e-6 ? 0 : x, 0, Math.abs(z) < 1e-6 ? 0 : z];
};

/** Along something upright, to the right as seen from in front of it. */
const alongWall = (normal: Vec3): Point => [normal[2], -normal[0]];

/** From the middle of a wall light to the next wall, at least. */
const sideOf = (look?: Look) => Math.max(EDGE, look ? reachOf(look) + 0.012 : 0);

/** What a light loses at a sharp corner: the next wall leans toward it and meets its front first. */
function leanOf(room: Room, at: Point, normal: Vec3, direction: Point, look?: Look): number {
  const next = look && wallAhead(room, at, direction);
  if (!next) return 0;
  const other = faceOf(room, next.wall).normal;
  return (depthOf(look) * Math.max(0, -dot2(other, [normal[0], normal[2]]))) / Math.max(0.3, -dot2(direction, other));
}

/** Where someone drags a wall light to, but no farther than its wall goes. The pointer often leaves the room. */
function alongItsWall(room: Room, { position, normal }: Pick<Fixture, "position" | "normal">, to: Vec3, side: number, look?: Look): Vec3 {
  const from: Point = [position[0], position[2]];
  const right = alongWall(flat(normal));
  const wall = wallBehind(room, position, normal);
  const face = wall ? faceOf(room, wall) : null;
  const onTheWall = face && Math.abs(dot2(minus(from, face.a), face.normal)) < 0.02;
  const ahead = (sign: 1 | -1) => {
    const way: Point = [right[0] * sign, right[1] * sign];
    const end = onTheWall ? Math.max(...[face.a, face.b].map((end) => dot2(minus(end, from), way))) : (wallAhead(room, from, way)?.distance ?? Infinity);
    return end - leanOf(room, from, normal, way, look);
  };
  const [back, on] = [ahead(-1) - side, ahead(1) - side];
  // Where the wall is too short for it, in the middle.
  const step = back + on < 0 ? (on - back) / 2 : clamp(dot2(minus([to[0], to[2]], from), right), -back, on);
  return [from[0] + right[0] * step, to[1], from[1] + right[1] * step];
}

/** A place on a wall, or on the front or side of something that stands against one. Only the way along it is rounded, so a light stays on the surface. */
function onWall(room: Room, [x, height, z]: Vec3, normal: Vec3, look?: Look): Vec3 {
  const right = alongWall(flat(normal));
  const top = wallHeight(room, wallBehind(room, [x, height, z], normal));
  const [low, high] = wallRange(top, look);
  const side = sideOf(look);
  const { left, right: far, top: near, bottom } = boundsOf(spaceNear(room, x, z).outline);
  const from = dot2(minus([x, z], [(left + far) / 2, (near + bottom) / 2]), right);
  const ahead = (sign: 1 | -1) => {
    const way: Point = [right[0] * sign, right[1] * sign];
    return (wallAhead(room, [x, z], way)?.distance ?? Infinity) - side - leanOf(room, [x, z], normal, way, look);
  };
  const step = clamp(toGrid(from) - from, -ahead(-1), ahead(1));
  return [x + right[0] * step, clamp(toGrid(height), low, high), z + right[1] * step];
}

/** How low and how high the middle of a light on a wall can be. */
export function wallRange(top: number, look?: Look): [number, number] {
  const low = Math.max(0.05, look ? halfHeightOf(look) + 0.01 : 0);
  return [low, Math.max(low, top - low)];
}

/** Another spot for a light. One on the ceiling follows the ceiling, one under a cabinet or a shelf keeps its height. */
export function slideTo(room: Room, { position, normal }: Pick<Fixture, "position" | "normal">, x: number, z: number): Vec3 {
  const attached = normal[1] < -0.7 && onCeiling(room, position);
  return [x, attached ? ceilingHeightAt(room, x, z) : position[1], z];
}

type Turned = Pick<Fixture, "position" | "normal"> & { heading?: number };

/** The closest place with that much room around a light, clear of the edge of a tray. */
function clearOf(room: Room, { normal, heading }: Turned, at: Point, reach: Reach, look?: Look): Point {
  const [x, z] = holdInside(room, at, reach);
  const free = normal[1] < 0 ? offTheStep(room, look, { x, z, guides: [] }, heading) : { x, z };
  return [free.x, free.z];
}

/** A spot that was typed, or that a copy or a larger light needs: as asked, unless a body would be in a wall or in the edge of a tray there. */
export function fitAt(room: Room, fixture: Turned, x: number, z: number, look?: Look): Vec3 {
  if (look && Math.abs(fixture.normal[1]) < 0.7) return alongItsWall(room, fixture, [x, fixture.position[1], z], reachOf(look), look);
  if (!look || isOnlyAnOpening(look)) return slideTo(room, fixture, x, z);
  return slideTo(room, fixture, ...clearOf(room, fixture, [x, z], bodyOf(look, fixture.heading), look));
}

/** Where a light has to go for the room that it keeps to every side, when walls or ceilings came closer. */
export function holdLight(room: Room, fixture: Turned, look?: Look): Point {
  const { position, normal, heading } = fixture;
  const at: Point = [position[0], position[2]];
  if (Math.abs(normal[1]) >= 0.7) return clearOf(room, fixture, at, roomFor(look, heading), look);
  // First onto its wall, where nothing is pulled off a corner, and then along it.
  const [x, z] = holdInside(room, at, ring(EDGE), at);
  const [hx, , hz] = alongItsWall(room, { position: [x, position[1], z], normal }, [x, position[1], z], sideOf(look), look);
  return [hx, hz];
}

/** A new place for a light. A pendant stays as high above the floor as it was, whatever the ceiling does. */
export function movedTo(document: StudioDocument, fixture: Fixture, position: Vec3, look: Look | undefined): Partial<Fixture> {
  return fixture.mount === "pendant" && look ? { position, drop: dropAt(document, fixture, position, look) } : { position };
}

/** Moves a fixture along the surface it is mounted on. `look` tells how much room it needs. */
export function dragFixture(document: StudioDocument, fixture: Fixture, point: Vec3, look?: Look): { patch: Partial<Fixture>; guides: Guide[] } {
  const { room } = document;
  if (fixture.normal[1] < -0.7) {
    const [x, z] = holdInside(room, [point[0], point[2]], roomFor(look, fixture.heading));
    const snapped = offTheStep(room, look, snapCeiling(document, x, z, fixture.id), fixture.heading);
    if (look && !hasRoom(room, [snapped.x, snapped.z], look, fixture.heading)) return { patch: {}, guides: [] };
    return { patch: movedTo(document, fixture, slideTo(room, fixture, snapped.x, snapped.z), look), guides: snapped.guides };
  }
  if (fixture.normal[1] > 0.7) {
    const [x, z] = holdInside(room, onGrid(room, point[0], point[2]), roomFor(look));
    return { patch: { position: [x, fixture.position[1], z] }, guides: [] };
  }
  return { patch: { position: onWall(room, alongItsWall(room, fixture, point, sideOf(look), look), fixture.normal, look) }, guides: [] };
}

/** Moves a light by exactly `delta` along its surface, without snapping, for the arrow keys. It stops where a drag does. */
export function nudgeFixture(room: Room, { position, normal, heading }: Turned, delta: Vec3, look?: Look): Vec3 {
  const off = dot(delta, normal);
  const [x, y, z] = position;
  // One that was typed closer to a wall than that stays there.
  const after = (steps: number) => holdInside(room, [x + (delta[0] - normal[0] * off) * steps, z + (delta[2] - normal[2] * off) * steps], roomFor(look, heading), [x, z]);
  const [nx, nz] = after(1);
  if (Math.abs(normal[1]) >= 0.7) {
    const clear = ([cx, cz]: Point) => {
      const free = offTheStep(room, look, { x: cx, z: cz, guides: [] }, heading);
      return normal[1] > 0 || (free.x === cx && free.z === cz);
    };
    // It takes the edge of a tray in one go, and stays where it is when there is no room behind it.
    const to = Array.from({ length: 40 }, (_, i) => after(i + 1)).find(clear) ?? [x, z];
    return slideTo(room, { position, normal }, ...to);
  }
  const [low, high] = wallRange(wallHeight(room, wallBehind(room, position, normal)), look);
  const moved = Math.hypot(nx - x, nz - z);
  const way: Point = [(nx - x) / (moved || 1), (nz - z) / (moved || 1)];
  const lean = moved ? leanOf(room, [nx, nz], normal, way, look) : 0;
  const stays = lean > 0 && (wallAhead(room, [nx, nz], way)?.distance ?? Infinity) < lean + sideOf(look);
  return [stays ? x : nx, clamp(y + delta[1] - normal[1] * off, Math.min(low, y), Math.max(high, y)), stays ? z : nz];
}

/** Metres from the middle of a channel to the surface it is on. */
export const CHANNEL_LIFT = 0.012;

/** Moves linear light by `delta` along its surface. It stops when an end, or a side that is `half` its width away, meets a wall, and follows the ceiling it is on. */
export function slideRun(room: Room, { start, end, normal }: Pick<LinearRun, "start" | "end" | "normal">, delta: Vec3, half = CHANNEL_LIFT): { start: Vec3; end: Vec3 } {
  const off = dot(delta, normal);
  // Judged by its middle, so it stays level where the ceiling has a step.
  const [x, y, z] = start.map((value, i) => (value + end[i]) / 2) as Vec3;
  const reach = bar([(end[0] - start[0]) / 2, (end[2] - start[2]) / 2], half);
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

/** How far linear light can go from a place in a direction along its surface, before it meets a wall, the floor or the ceiling. */
export function roomAhead(room: Room, from: Vec3, normal: Vec3, direction: Vec3): number {
  const [x, y, z] = from;
  const wall = Math.abs(normal[1]) < 0.7 ? wallBehind(room, from, normal) : null;
  if (Math.abs(direction[1]) > 0.7) {
    return Math.max(0, (direction[1] > 0 ? wallHeight(room, wall) - y : y) - CHANNEL_LIFT);
  }
  const way: Point = [direction[0], direction[2]];
  const face = wall ? faceOf(room, wall) : null;
  const onTheWall = face && Math.abs(dot2(minus([x, z], face.a), face.normal)) < TOUCHING;
  const end = onTheWall ? Math.max(...[face.a, face.b].map((end) => dot2(minus(end, [x, z]), way))) : (wallAhead(room, [x, z], way)?.distance ?? Infinity);
  return Math.max(0, end - CHANNEL_LIFT);
}

/** Settings that were never touched keep their defaults. */
const settingsOf = (definition: ElementDefinition, element: Element) => Object.fromEntries(definition.params.map(({ key }) => [key, paramValue(definition, element, key)]));

/** Footprint and height of an element, from its kind or its furniture model. */
export function elementSize(element: Element, room: Room, modelSize?: Vec3) {
  const definition = getElementDefinition(element.kind);
  if (definition) return definition.size(settingsOf(definition, element), roomAround(room, element));
  const scale = element.params.scale > 0 ? element.params.scale : 1;
  const [width, height, depth] = modelSize ?? getFurniture(element.modelId)?.size ?? [0.8, 0.8, 0.8];
  return { width: width * scale, height: height * scale, depth: depth * scale };
}

/** From a place on the ceiling to the edge of a speaker, a detector or an air slot up there; less than zero on it. */
export function gapToDevice(room: Room, device: Element, at: Point): number {
  const { width, depth } = elementSize(device, room);
  const { origin, x: right, z: front } = elementFrame(room, device);
  const from = minus(at, [origin[0], origin[2]]);
  const [across, out] = [right, front].map(([x, , z]) => Math.abs(dot2(from, [x, z])));
  const definition = getElementDefinition(device.kind);
  if (definition?.round?.(settingsOf(definition, device))) return Math.hypot(across, out) - width / 2;
  const [side, end] = [across - width / 2, out - depth / 2];
  return side > 0 && end > 0 ? Math.hypot(side, end) : Math.max(side, end);
}

/** Built-ins that take up their whole place, from wall to front and from the floor to their top. */
const SOLID: readonly string[] = ["closet", "bookcase"];

/** How high the built-ins over a place on the floor are; 0 where there are none. */
export const builtInAt = ({ room, elements }: StudioDocument, at: Point) =>
  Math.max(0, ...elements.filter((piece) => SOLID.includes(piece.kind) && covers(room, piece, at, 0)).map((piece) => spanOf(room, piece)[1]));

export type Move = { along?: number; elevation?: number; x?: number; z?: number; params?: Record<string, number> };

/** Whether a piece can be raised and lowered. */
function hangs({ kind, modelId, elevation }: Element) {
  const definition = getElementDefinition(kind);
  return definition ? definition.hangs === true : elevation > 0.05 || getFurniture(modelId)?.mount === "wall";
}

/** What of a piece has to fit on its wall. Of a door that is only the opening: where one is right at a corner, its casing ends at the next wall. */
export function widthOnWall(piece: Element, { width }: Pick<ElementSize, "width">): number {
  const definition = getElementDefinition(piece.kind);
  return definition && isOpening(piece) ? paramValue(definition, piece, "width") : width;
}

/** How far from the middle of a wall something this wide can be. */
const alongLimit = (room: Room, wall: WallId, width: number) => Math.max(0, (wallLength(room, wall) - width) / 2);

/**
 * How far a piece can go with all of it still inside: its middle along its wall,
 * from the middle of that wall, or straight along the floor, and its bottom from
 * the floor. Where it is as big as the wall or the room, or bigger, there is only the middle.
 * A door that was drawn in a corner can stay there.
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
    along: piece.wall ? Math.max(alongLimit(room, piece.wall, size.width), Math.min(Math.abs(piece.along), alongLimit(room, piece.wall, widthOnWall(piece, size)))) : 0,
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
  const limit = alongLimit(room, piece.wall, size.width);
  const along = clamp(piece.along, -limit, limit);
  return { ...piece, along, elevation: hangs(piece) ? clamp(piece.elevation, 0, pieceRange(room, piece, size).elevation) : piece.elevation };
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
  const range = pieceRange(room, element, size);
  const along = clamp(element.along + delta[0] * right[0] + delta[2] * right[2], -range.along, range.along);
  return hangs(element) ? { along, elevation: clamp(element.elevation + delta[1], 0, range.elevation) } : { along };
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
