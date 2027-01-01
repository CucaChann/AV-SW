/**
 * What stands or hangs on a piece: lamps on a nightstand, a vase on a sideboard,
 * downlights under wall cabinets. When the piece moves, they go along. And what
 * the piece itself stands on: the floor or a rug.
 */
import { dot } from "../light/lights";
import { getElementDefinition } from "../scene/elements";
import { ElementBuilder } from "../scene/elements/builder";
import { FEET } from "../scene/feet";
import { elementFrame, floorFrame } from "../scene/frames";
import { getFurniture, type FurnitureGroup } from "../scene/furniture";
import { directionToWorld, toWorld, type Frame } from "../scene/meshBuilder";
import type { SceneMesh } from "../scene/types";
import { elementSize, onCeiling } from "./placement";
import type { Element, Fixture, LinearRun, Room, StudioDocument, Vec3 } from "./types";

/** Metres between a light or object and the face it is on. */
const REACH = 0.03;
/** Up to this height things stand on the floor or a rug, which don't carry them. */
export const OFF_FLOOR = 0.05;
/** A rug gives a little under what stands on it. */
const PRESSED = 0.001;
/** From the middle of a floor lamp to the edge of its base. */
const LAMP_BASE = 0.12;
/** Some millwork reaches farther than its own depth: a hearth into the room, a niche into the wall. */
const PAST_DEPTH = 0.6;
/** Models with seats, shelves and arms below their highest point, where things can stand too. */
const HOLDS_THINGS: ReadonlyArray<FurnitureGroup> = ["Seating", "Tables", "Bedroom and storage"];

/** The spot where something touches what holds it, and the way that surface faces. */
type Contact = { point: Vec3; normal: Vec3 };

/** Null for what is on the floor or the ceiling, and for what follows a wall or an edge by itself. */
function contactOf(room: Room, item: Fixture | LinearRun | Element): Contact | null {
  if ("mount" in item) {
    const { mount, position, normal } = item;
    const elsewhere = mount === "floor" ? position[1] <= OFF_FLOOR : mount !== "wall" && onCeiling(room, position);
    return elsewhere ? null : { point: position, normal };
  }
  if ("slotId" in item) {
    const { slotId, start, end, normal } = item;
    const middle = start.map((value, i) => (value + end[i]) / 2) as Vec3;
    return slotId !== null || (normal[1] < -0.7 && onCeiling(room, middle)) ? null : { point: middle, normal };
  }
  return item.wall || item.ceiling || item.elevation <= OFF_FLOOR ? null : { point: [item.x, item.elevation, item.z], normal: [0, 1, 0] };
}

const toLocal = ({ origin, x, y, z }: Frame, p: Vec3): Vec3 => {
  const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  return [dot(d, x), dot(d, y), dot(d, z)];
};

/** Ways along `normal` from a point to the faces that look the same way, within `reach` of it. */
function gapsToFaces(meshes: SceneMesh[], [x, y, z]: Vec3, [nx, ny, nz]: Vec3, reach: number): number[] {
  const gaps: number[] = [];
  for (const { positions: p, indices } of meshes) {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const [gx, gy, gz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const area = Math.hypot(gx, gy, gz);
      const facing = gx * nx + gy * ny + gz * nz;
      if (facing <= 0.7 * area) continue;
      const gap = (gx * (p[a] - x) + gy * (p[a + 1] - y) + gz * (p[a + 2] - z)) / facing;
      if (Math.abs(gap) > reach) continue;
      // The point on the face, measured along two sides of the triangle.
      const [wx, wy, wz] = [x + nx * gap - p[a], y + ny * gap - p[a + 1], z + nz * gap - p[a + 2]];
      const s = ((wy * vz - wz * vy) * gx + (wz * vx - wx * vz) * gy + (wx * vy - wy * vx) * gz) / (area * area);
      const t = ((uy * wz - uz * wy) * gx + (uz * wx - ux * wz) * gy + (ux * wy - uy * wx) * gz) / (area * area);
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) gaps.push(gap);
    }
  }
  return gaps;
}

/** The shape of a piece of millwork. */
function shapeOf(room: Room, piece: Element): SceneMesh[] {
  const builder = new ElementBuilder(room, piece, getElementDefinition(piece.kind)!);
  builder.definition.build(builder);
  return builder.build();
}

/**
 * Finds the piece that something stands or hangs on. Millwork is judged by its
 * real faces. For furniture models only the box around them is known here.
 */
export function holderFinder({ room, elements }: Pick<StudioDocument, "room" | "elements">) {
  const shapes = new Map<Element, SceneMesh[]>();
  const knownShape = (piece: Element) => {
    const meshes = shapes.get(piece) ?? shapeOf(room, piece);
    shapes.set(piece, meshes);
    return meshes;
  };
  /** A point as seen from the middle of a piece, or null when it is nowhere near. */
  const seenFrom = (piece: Element, point: Vec3) => {
    const size = elementSize(piece, room);
    const [side, y, front] = toLocal(elementFrame(room, piece), point);
    const [x, z] = [Math.abs(side), Math.abs(front)];
    const near = x <= size.width / 2 + REACH && z <= size.depth + PAST_DEPTH && y >= -REACH && y <= size.height + REACH;
    return near ? { y, z, ...size } : null;
  };
  /** Distance to the piece; 1 for something in the middle of a furniture model, Infinity when it isn't on this piece. */
  const gapTo = (piece: Element, { point, normal }: Contact) => {
    const seen = seenFrom(piece, point);
    if (!seen) return Infinity;
    if (getElementDefinition(piece.kind)) return Math.min(...gapsToFaces(knownShape(piece), point, normal, REACH).map(Math.abs));
    const { y, z, height, depth } = seen;
    const model = getFurniture(piece.modelId);
    if (!model || Math.abs(normal[1]) < 0.7 || z > depth / 2 + REACH) return Infinity;
    if (normal[1] > 0 && Math.abs(y - height) <= REACH) return Math.abs(y - height);
    return HOLDS_THINGS.includes(model.group) && y > OFF_FLOOR && y < height ? 1 : Infinity;
  };
  /** With `among`, only answers for things near one of those pieces, which saves looking at the rest of the room. */
  return (item: Fixture | LinearRun | Element, among?: ReadonlySet<Element>): Element | null => {
    const contact = contactOf(room, item);
    if (!contact || (among && ![...among].some((piece) => seenFrom(piece, contact.point)))) return null;
    let holder: Element | null = null;
    let least = Infinity;
    for (const piece of elements) {
      // Only loose pieces can stand on another one, and then on a lower one, so nothing ends up holding itself.
      if ("kind" in item && !piece.wall && piece.elevation >= item.elevation) continue;
      // Nothing hangs on a speaker or a smoke detector.
      if (piece.ceiling) continue;
      const gap = gapTo(piece, contact);
      if (gap < least) [holder, least] = [piece, gap];
    }
    return holder;
  };
}

/** Whether something stands on the floor or a rug, and so goes up and down with the rug. */
export const standsOnFloor = (item: Element | Fixture) =>
  "mount" in item ? item.mount === "floor" && !item.inFloor && item.position[1] <= OFF_FLOOR : !item.wall && !item.ceiling && item.elevation <= OFF_FLOOR;

/** Where something touches the floor, as seen from its middle: the feet of a model, else the corners of what it covers. */
function feetOf(room: Room, item: Element | Fixture): ReadonlyArray<readonly [number, number]> {
  if ("mount" in item) return [[LAMP_BASE, 0], [-LAMP_BASE, 0], [0, LAMP_BASE], [0, -LAMP_BASE]];
  const feet = item.kind === "model" && item.modelId !== undefined ? FEET[item.modelId] : undefined;
  const scale = item.params.scale > 0 ? item.params.scale : 1;
  if (feet) return feet.map(([x, z]) => [x * scale, z * scale]);
  const { width, depth } = elementSize(item, room);
  return [[width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2], [width / 2, -depth / 2]];
}

/**
 * Height of what is under something on the floor: the top of a rug when all of
 * its feet are on it. With some of them beside the rug it stands on the floor,
 * and the pile gives way to the others.
 */
export function groundUnder(room: Room, rugs: readonly Element[], item: Element | Fixture): number {
  const [x, z, rotation] = "mount" in item ? [item.position[0], item.position[2], 0] : [item.x, item.z, item.rotation];
  const frame = floorFrame(x, 0, z, rotation);
  const feet = feetOf(room, item).map(([side, front]) => toWorld(frame, [side, 0, front]));
  return rugs.reduce((ground, rug) => {
    const { width, height, depth } = elementSize(rug, room);
    const from = floorFrame(rug.x, 0, rug.z, rug.rotation);
    const on = feet.every((foot) => {
      const [side, , front] = toLocal(from, foot);
      return Math.abs(side) <= width / 2 && Math.abs(front) <= depth / 2;
    });
    return on ? Math.max(ground, rug.elevation + height - PRESSED) : ground;
  }, 0);
}

/** A piece and what goes along with it, all as they were when it was picked up. */
export type Load = { piece: Element; fixtures: Fixture[]; elements: Element[]; runs: LinearRun[] };

/** Light in the edges of these pieces. An edge gives it its place, but the one it keeps tells which room it is in. */
function inEdgesOf(pieces: ReadonlySet<Element>) {
  const ids = new Set([...pieces].map(({ id }) => id));
  return ({ slotId }: LinearRun) => slotId !== null && ids.has(slotId.split("/")[0]);
}

/** What stands or hangs directly on a piece. */
export function ridersOf(document: StudioDocument, piece: Element): Load {
  const holderOf = holderFinder(document);
  const among = new Set([piece]);
  const onIt = (item: Fixture | LinearRun | Element) => holderOf(item, among) === piece;
  const inEdge = inEdgesOf(among);
  return { piece, fixtures: document.fixtures.filter(onIt), elements: document.elements.filter(onIt), runs: document.runs.filter((run) => inEdge(run) || onIt(run)) };
}

/** Everything on a piece, and on what stands on it. */
export function loadOf(document: StudioDocument, piece: Element): Load {
  const holderOf = holderFinder(document);
  const held = new Set([piece]);
  const onIt = (item: Fixture | LinearRun | Element) => {
    const holder = holderOf(item, held);
    return holder !== null && held.has(holder);
  };
  // From the bottom up, so that a stack of books is known before the lamp on it.
  for (const element of [...document.elements].sort((a, b) => a.elevation - b.elevation)) if (onIt(element)) held.add(element);
  const inEdge = inEdgesOf(held);
  return { piece, fixtures: document.fixtures.filter(onIt), elements: [...held].slice(1), runs: document.runs.filter((run) => inEdge(run) || onIt(run)) };
}

const degrees = (value: number) => (((Math.round(value * 1e6) / 1e6) % 360) + 360) % 360;
/** The way a piece faces, turned like `rotation`: 0 south, 90 east. */
const facing = ({ z }: Frame) => (Math.atan2(z[0], z[2]) * 180) / Math.PI;

/** New places for the points of something on a piece; `normal` is the way the surface under it faces. */
type Place = (points: readonly Vec3[], normal: Vec3) => Vec3[];

/** The same direction on a piece that turned. */
const turned = (from: Frame, to: Frame, d: Vec3): Vec3 => directionToWorld(to, [dot(d, from.x), dot(d, from.y), dot(d, from.z)]);

/** The same place on a piece of the same size. */
function samePlace(from: Frame, to: Frame): Place {
  const shift = to.origin.map((value, i) => value - from.origin[i]);
  // Without a turn everything just slides, and what doesn't move keeps its exact place.
  return (points) => points.map((p) => (facing(to) === facing(from) ? [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]] : toWorld(to, toLocal(from, p))));
}

/** The same place on a piece in another size or shape: its share of the way from the middle, and on the same one of the faces below each other there. */
function placeInSize(before: Room, was: Element, room: Room, now: Element): Place {
  const [from, to] = [elementFrame(before, was), elementFrame(room, now)];
  const [old, size] = [elementSize(was, before), elementSize(now, room)];
  const share = [size.width / old.width, size.height / old.height, size.depth / old.depth];
  // A model keeps its proportions, so there this is all.
  const shapes = getElementDefinition(was.kind) ? [shapeOf(before, was), shapeOf(room, now)] : null;
  return (points, normal) => {
    const scaled = points.map((p) => toWorld(to, toLocal(from, p).map((value, i) => value * share[i]) as Vec3));
    if (!shapes) return scaled;
    const out = turned(from, to, normal);
    const [faces, next] = [facesAt(shapes[0], points, normal), facesAt(shapes[1], scaled, out)];
    const closest = (gaps: number[], to: number) => gaps.reduce((best, gap, i) => (Math.abs(gap - to) < Math.abs(gaps[best] - to) ? i : best), 0);
    const own = closest(faces, 0);
    const gap = faces[own] ?? 0;
    const shift = (next[next.length === faces.length ? own : closest(next, gap)] ?? gap) - gap;
    return scaled.map((p) => p.map((value, i) => value + out[i] * shift) as Vec3);
  };
}

/** Ways to all faces in front of and behind the middle of some points, in order. */
function facesAt(meshes: SceneMesh[], points: readonly Vec3[], normal: Vec3): number[] {
  const middle = [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length) as Vec3;
  const gaps = gapsToFaces(meshes, middle, normal, Infinity).sort((a, b) => a - b);
  return gaps.filter((gap, i) => i === 0 || gap - gaps[i - 1] > 0.001);
}

/** What goes along with a piece that moves, turns or gets another size or shape. */
export function follow(before: Room, was: Element, room: Room, now: Element) {
  const [from, to] = [elementFrame(before, was), elementFrame(room, now)];
  const look = (of: Room, piece: Element) => JSON.stringify([piece.params, elementSize(piece, of)]);
  const place = look(before, was) === look(room, now) ? samePlace(from, to) : placeInSize(before, was, room, now);
  const turn = facing(to) - facing(from);
  const direction = (d: Vec3): Vec3 => (turn === 0 ? d : turned(from, to, d));
  return {
    fixture: ({ position, normal, heading }: Fixture) => ({
      position: place([position], normal)[0],
      normal: direction(normal),
      // A compass heading runs the other way round. On a wall it is measured from straight down, so it stays.
      heading: turn === 0 || Math.abs(normal[1]) < 0.7 ? heading : degrees(heading - turn),
    }),
    element: ({ x, z, elevation, rotation }: Element) => {
      const [at] = place([[x, elevation, z]], [0, 1, 0]);
      return { x: at[0], z: at[2], elevation: at[1], rotation: turn === 0 ? rotation : degrees(rotation + turn) };
    },
    run: ({ start, end, normal }: LinearRun) => {
      const [a, b] = place([start, end], normal);
      return { start: a, end: b, normal: direction(normal) };
    },
  };
}
