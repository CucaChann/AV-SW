/**
 * A second look at a furnished home, by someone who didn't furnish it: all of
 * it from the built shapes and the doors themselves, with nothing taken from
 * the code that places things. For tests.
 */
import { readFileSync } from "node:fs";
import type { Element, StudioDocument } from "../../../model/types";
import type { Point } from "../../../plan/types";
import { buildScene } from "../../../scene/build";
import { findClips, type Solid } from "../../../scene/clipping";
import { shellOf, type Space } from "../../../scene/shell";

type Node = { mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] };
type File = {
  nodes: Node[];
  scenes: Array<{ nodes: number[] }>;
  meshes: Array<{ primitives: Array<{ attributes: { POSITION: number }; indices: number }> }>;
  accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }>;
  bufferViews: Array<{ byteOffset?: number; byteStride?: number }>;
};
type Shape = { positions: number[]; indices: number[] };
const READ: Record<number, [number, (view: DataView, at: number) => number, number]> = {
  5120: [1, (view, at) => view.getInt8(at), 127], 5121: [1, (view, at) => view.getUint8(at), 255], 5122: [2, (view, at) => view.getInt16(at, true), 32767],
  5123: [2, (view, at) => view.getUint16(at, true), 65535], 5125: [4, (view, at) => view.getUint32(at, true), 1], 5126: [4, (view, at) => view.getFloat32(at, true), 1],
};
const files = new Map<string, Shape>();

/** A furniture model as it is drawn, with the turns and sizes its own nodes have. */
function fileShape(id: string): Shape {
  const known = files.get(id);
  if (known) return known;
  const bytes = readFileSync(`${__dirname}/../../../../../public/studio/models/${id}.glb`);
  const long = bytes.readUInt32LE(12);
  const file = JSON.parse(bytes.toString("utf8", 20, 20 + long)) as File;
  const view = new DataView(bytes.buffer, bytes.byteOffset + 28 + long);
  const numbers = (index: number) => {
    const { bufferView, byteOffset = 0, componentType, count, type, normalized } = file.accessors[index];
    const [size, read, most] = READ[componentType];
    const each = type === "VEC3" ? 3 : 1;
    const { byteOffset: start = 0, byteStride = size * each } = file.bufferViews[bufferView];
    return Array.from({ length: count * each }, (_, i) => read(view, start + byteOffset + Math.floor(i / each) * byteStride + (i % each) * size) / (normalized ? most : 1));
  };
  const shape: Shape = { positions: [], indices: [] };
  const visit = (index: number, place: (p: number[]) => number[]) => {
    const { mesh, children = [], translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1], matrix: m } = file.nodes[index];
    const own = ([a, b, c]: number[]) => {
      if (m) return [0, 1, 2].map((i) => m[i] * a + m[i + 4] * b + m[i + 8] * c + m[i + 12]);
      const [u, v, q] = [a * s[0], b * s[1], c * s[2]];
      const [i, j, k] = [2 * (y * q - z * v), 2 * (z * u - x * q), 2 * (x * v - y * u)];
      return [u + w * i + y * k - z * j + t[0], v + w * j + z * i - x * k + t[1], q + w * k + x * j - y * i + t[2]];
    };
    const all = (p: number[]) => place(own(p));
    for (const { attributes, indices } of mesh === undefined ? [] : file.meshes[mesh].primitives) {
      const base = shape.positions.length / 3;
      const points = numbers(attributes.POSITION);
      for (let i = 0; i < points.length; i += 3) shape.positions.push(...all(points.slice(i, i + 3)));
      for (const corner of numbers(indices)) shape.indices.push(corner + base);
    }
    children.forEach((child) => visit(child, all));
  };
  file.scenes[0].nodes.forEach((node) => visit(node, (p) => p));
  files.set(id, shape);
  return shape;
}

/** All that is drawn: one solid for each element, and one for each part of the rooms. */
function built(document: StudioDocument): Map<string, Solid> {
  const { meshes, models } = buildScene(document);
  const all = new Map<string, Shape>();
  const add = (id: string, positions: ArrayLike<number>, indices: ArrayLike<number>) => {
    const shape = all.get(id) ?? { positions: [], indices: [] };
    all.set(id, shape);
    const base = shape.positions.length / 3;
    for (let i = 0; i < positions.length; i += 1) shape.positions.push(positions[i]);
    for (let i = 0; i < indices.length; i += 1) shape.indices.push(indices[i] + base);
  };
  for (const { id, owner, positions, indices } of meshes) add(owner.kind === "element" ? owner.id : `shell ${id}`, positions, indices);
  for (const { modelId, elementId, position, rotation, scale } of models) {
    const { positions, indices } = fileShape(modelId);
    const [c, s] = [Math.cos((rotation * Math.PI) / 180), Math.sin((rotation * Math.PI) / 180)];
    const placed = positions.map((_, i) => {
      const [x, y, z] = [0, 1, 2].map((axis) => positions[i - (i % 3) + axis] * scale);
      return i % 3 === 0 ? position[0] + x * c + z * s : i % 3 === 1 ? position[1] + y : position[2] - x * s + z * c;
    });
    add(elementId, placed, indices);
  }
  return new Map([...all].map(([id, { positions, indices }]) => [id, { id, positions: new Float32Array(positions), indices: new Uint32Array(indices) }]));
}

const CELL = 0.04;
const keyOf = (x: number, z: number) => (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;
const middleOf = (key: number): Point => [(Math.floor(key / 8192) - 4096 + 0.5) * CELL, ((key % 8192) - 4096 + 0.5) * CELL];

/** Squares of the floor that lie under what a solid has between two heights. */
function cover({ positions: p, indices }: Solid, low: number, high: number): Set<number> {
  const cells = new Set<number>();
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    if (Math.max(p[a + 1], p[b + 1], p[c + 1]) <= low || Math.min(p[a + 1], p[b + 1], p[c + 1]) >= high) continue;
    const longest = Math.max(Math.hypot(p[b] - p[a], p[b + 2] - p[a + 2], p[b + 1] - p[a + 1]), Math.hypot(p[c] - p[a], p[c + 2] - p[a + 2], p[c + 1] - p[a + 1]), Math.hypot(p[c] - p[b], p[c + 2] - p[b + 2]));
    const steps = Math.max(1, Math.ceil(longest / (CELL * 0.6)));
    for (let j = 0; j <= steps; j += 1) {
      for (let k = 0; k <= steps - j; k += 1) {
        const [s, t] = [j / steps, k / steps];
        const y = p[a + 1] + (p[b + 1] - p[a + 1]) * s + (p[c + 1] - p[a + 1]) * t;
        if (y > low && y < high) cells.add(keyOf(p[a] + (p[b] - p[a]) * s + (p[c] - p[a]) * t, p[a + 2] + (p[b + 2] - p[a + 2]) * s + (p[c + 2] - p[a + 2]) * t));
      }
    }
  }
  return cells;
}

const cross = (a: Point, b: Point, p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const isInLoop = (loop: readonly Point[], [x, z]: Point) => loop.reduce((odd, [x0, z0], i) => {
  const [x1, z1] = loop[(i + 1) % loop.length];
  return z0 > z !== z1 > z && x < x0 + ((x1 - x0) * (z - z0)) / (z1 - z0) ? !odd : odd;
}, false);
const isInRoom = ({ outline, holes }: Space, p: Point) => isInLoop(outline, p) && !holes.some((hole) => isInLoop(hole, p));
const toLine = (a: Point, b: Point, [x, z]: Point) => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
const toWalls = ({ outline, holes }: Space, p: Point) => Math.min(...[outline, ...holes].flatMap((loop) => loop.map((a, i) => toLine(a, loop[(i + 1) % loop.length], p))));

type View = { at: (u: number, v: number) => Point; space: Space };

/** A stretch of wall as somebody in the room sees it: u to the right from its middle, v into the room. */
function viewOf(spaces: readonly Space[], wall: string): View & { length: number } {
  const space = spaces.find(({ faces }) => faces.some(({ id }) => id === wall))!;
  const { a, b, length } = space.faces.find(({ id }) => id === wall)!;
  const [rx, rz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const [mx, mz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  // Whoever looks at a wall with x to the right has the room behind: that way is into it.
  const into: Point = [-rz, rx];
  return { space, length, at: (u, v) => [mx + rx * u + into[0] * v, mz + rz * u + into[1] * v] };
}

/** The room on the other side of an opening, seen from there. */
function behind(spaces: readonly Space[], { space, at }: View, u: number): Space | null {
  for (let out = 0.06; out < 0.9; out += 0.04) {
    const next = spaces.find((other) => isInRoom(other, at(u, -out)));
    if (next) return next === space ? null : next;
  }
  return null;
}

const SHOWN = new Set(["door", "window", "passage"]);
const FLAT = new Set(["rug", "bath-mat"]);
const MAIN = /^(Sofa|Bed\b|Dining table|Desk\b(?! chair)|Vanity|Kitchen cabinets|Kitchen island|Closet|Center table|Bathtub|Toilet)/;
const SMALL_STEP = 0.7;

/** What is wrong with everything that was added, in words. */
export function complaints(before: StudioDocument, after: StudioDocument): string[] {
  const said: string[] = [];
  const { spaces } = shellOf(after.room);
  const old = new Set(before.elements.map(({ id }) => id));
  const byId = new Map(after.elements.map((element) => [element.id, element]));
  const solids = built(after);
  const own = after.elements.filter(({ id }) => !old.has(id)).flatMap((element) => (solids.has(element.id) ? [{ element, solid: solids.get(element.id)! }] : []));
  const say = (element: Element, text: string) => said.push(`${element.name} ${text}`);

  // Through each other, walls and baseboards included.
  const isShell = (id: string) => id.startsWith("shell ");
  const clips = findClips([...solids.values()], (a, b) => {
    if (isShell(a) && isShell(b)) return true;
    if (!isShell(a) && !isShell(b)) return old.has(a) && old.has(b);
    const [thing, part] = isShell(a) ? [b, a] : [a, b];
    const kind = byId.get(thing)!.kind;
    // Openings and niches are cut into walls, and built-in pieces are made around the baseboard.
    return SHOWN.has(kind) || (kind === "niche" && !part.includes("baseboard")) || (["kitchen", "closet", "bookcase", "fireplace"].includes(kind) && part.includes("baseboard"));
  });
  for (const { a, b, depth, at } of clips) said.push(`${byId.get(a)?.name ?? a} goes ${Math.round(depth * 1000)} mm into ${byId.get(b)?.name ?? b} at ${at.map((n) => n.toFixed(2)).join(" ")}`);

  const homeOf = new Map<Element, Space>();
  for (const { element, solid: { positions: p } } of own) {
    const middle: Point = element.wall ? viewOf(spaces, element.wall).at(element.along, 0.05) : [element.x, element.z];
    const space = spaces.find((one) => isInRoom(one, middle));
    if (!space) {
      say(element, "is in no room");
      continue;
    }
    homeOf.set(element, space);
    let [out, low, high] = [0, Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) {
      [low, high] = [Math.min(low, p[i + 1]), Math.max(high, p[i + 1])];
      if (element.kind !== "niche" && !isInRoom(space, [p[i], p[i + 2]])) out = Math.max(out, toWalls(space, [p[i], p[i + 2]]));
    }
    if (out > 0.003) say(element, `is ${Math.round(out * 1000)} mm outside ${space.name}`);
    if (low < -0.002) say(element, "is in the floor");
    if (high > space.height + 0.002) say(element, "is in the ceiling");
    if (!element.wall && element.kind !== "rug") {
      const gap = unsupported(p, low, [...solids.values()].filter((other) => other.id !== element.id && !isShell(other.id)));
      if (gap > 0.006) say(element, `has a foot ${Math.round(gap * 1000)} mm in the air`);
    }
  }

  const standing = own.filter(({ element }) => !FLAT.has(element.kind) && homeOf.has(element));
  const upTo2 = new Map(standing.map(({ element, solid }) => [element, cover(solid, 0.03, 2)]));
  const doors: Array<{ element: Element; space: Space; front: Point[] }> = [];
  for (const door of after.elements.filter(({ kind, wall }) => wall && SHOWN.has(kind))) {
    const { width = 0.9, height = 2.1, hinges = 0, leaves = 0, outward = 0 } = door.params;
    const isDoor = door.kind !== "window";
    // Glass down to the floor is walked through too.
    if (!isDoor && (door.elevation > 0.04 || width < 0.6 || height < 1.8)) continue;
    const view = viewOf(spaces, door.wall!);
    const next = behind(spaces, view, door.along);
    const [left, right] = [door.along - width / 2, door.along + width / 2];
    const thick = next ? Array.from({ length: 24 }, (_, i) => 0.04 + i * 0.04).find((out) => isInRoom(next, view.at(door.along, -out))) ?? 0.1 : 0;
    const sides = [{ space: view.space, sign: 1, from: 0 }, ...(next ? [{ space: next, sign: -1, from: -thick }] : [])];
    for (const { space, sign, from } of sides) {
      const deep = Array.from({ length: 40 }, (_, i) => (i + 1) * 0.04).find((v) => !isInRoom(space, view.at(door.along, from + sign * v))) ?? 9;
      // Shelves and rods in a shallow closet are for reaching into.
      if (deep < 1.14 && /clos|w\.?i\.?c|robe|dress|vestidor|armario/i.test(space.name)) continue;
      const box = [view.at(left + 0.03, from), view.at(right - 0.03, from), view.at(right - 0.03, from + sign * 0.87), view.at(left + 0.03, from + sign * 0.87)];
      doors.push({ element: door, space, front: box });
      const ring = sign > 0 ? box : [...box].reverse();
      for (const { element } of standing) {
        if (homeOf.get(element) !== space || (!isDoor && element.kind === "drapery")) continue;
        if (count(upTo2.get(element)!, (p) => ring.every((a, i) => cross(a, ring[(i + 1) % 4], p) > 0.01)) > 1) say(element, `stands in the way of ${door.name}`);
      }
    }
    // The leaves turn about their hinges, by a quarter.
    if (door.kind !== "door" || (outward === 1 && !next)) continue;
    const two = leaves === 2 || (leaves === 0 && width > 1.2);
    const reach = two ? width / 2 : width;
    const pins = two ? [[left, 1], [right, -1]] : hinges === 0 ? [[left, 1]] : [[right, -1]];
    for (const [pin, way] of pins) {
      const [o, along, ahead] = [view.at(pin, 0), view.at(pin + way, 0), view.at(pin, 1)];
      const inSwing = (p: Point) => {
        const [dx, dz] = [p[0] - o[0], p[1] - o[1]];
        const [s, t] = [dx * (along[0] - o[0]) + dz * (along[1] - o[1]), dx * (ahead[0] - o[0]) + dz * (ahead[1] - o[1])];
        return s > 0.02 && t > 0.03 && Math.hypot(s, t) < reach - 0.02;
      };
      for (const { element, solid } of own) {
        if (homeOf.get(element) !== view.space) continue;
        const under = FLAT.has(element.kind) ? cover(solid, 0.004, 2) : upTo2.get(element)!;
        if (count(under, inSwing) > 1) say(element, `is where ${door.name} opens`);
      }
    }
  }

  // Windows: nothing in front of the glass but drapery.
  for (const window of after.elements.filter(({ kind, wall }) => wall && kind === "window")) {
    const view = viewOf(spaces, window.wall!);
    const { width, height } = window.params;
    const deep = Array.from({ length: 40 }, (_, i) => (i + 1) * 0.04).find((v) => !isInRoom(view.space, view.at(window.along, v))) ?? 9;
    if (deep < 1.14 && /clos|w\.?i\.?c|robe|dress|vestidor|armario/i.test(view.space.name)) continue;
    const ring = [view.at(window.along - width / 2 + 0.04, 0), view.at(window.along + width / 2 - 0.04, 0), view.at(window.along + width / 2 - 0.04, 0.5), view.at(window.along - width / 2 + 0.04, 0.5)];
    for (const { element, solid } of standing) {
      if (element.kind === "drapery" || homeOf.get(element) !== view.space) continue;
      if (count(cover(solid, window.elevation + 0.01, window.elevation + height), (p) => ring.every((a, i) => cross(a, ring[(i + 1) % 4], p) > 0.01)) > 1) say(element, `hides ${window.name}`);
    }
  }

  // People: from door to door, and up to what a room is for.
  const groups: Space[][] = [];
  for (const space of spaces) {
    if (groups.some((group) => group.includes(space))) continue;
    const group = [space];
    for (const { openTo } of group) group.push(...spaces.filter((other) => openTo.includes(other.id) && !group.includes(other)));
    groups.push(group);
  }
  for (const group of groups) {
    const here = standing.filter(({ element }) => group.includes(homeOf.get(element)!) && !["art", "display", "niche"].includes(element.kind));
    const ways = doors.filter(({ space }) => group.includes(space));
    if (here.length === 0 || ways.length === 0) continue;
    const empty = walkable(group, new Set());
    const full = walkable(group, new Set(here.flatMap(({ element }) => [...upTo2.get(element)!])));
    const at = (map: Map<number, number>, front: Point[]) => partsIn(map, front);
    const start = ways.map(({ front }) => at(empty, front)).find((parts) => parts.size > 0);
    if (!start) continue;
    const joined = ways.filter(({ front }) => [...at(empty, front)].some((part) => start.has(part)));
    const goals = [
      ...joined.map(({ element, front }) => ({ name: element.name, parts: at(full, front) })),
      ...here.filter(({ element }) => MAIN.test(element.name) && [...upTo2.get(element)!].some((cell) => [...empty.keys()].length > 0 && isNear(empty, cell, start))).map(({ element }) => ({ name: element.name, parts: partsNear(full, upTo2.get(element)!) })),
    ];
    const common = [...(goals[0]?.parts ?? [])].filter((part) => goals.every(({ parts }) => parts.has(part)));
    if (goals.length > 0 && common.length === 0) said.push(`${group.map(({ name }) => name).join(" + ")}: no way between ${goals.map(({ name, parts }) => `${name} (${[...parts].join(",") || "none"})`).join(", ")}`);
  }
  return [...new Set(said)];
}

const count = (cells: ReadonlySet<number>, isIn: (p: Point) => boolean) => {
  let found = 0;
  for (const cell of cells) if (isIn(middleOf(cell))) found += 1;
  return found;
};

/** How far the lowest corner that nothing holds is above what is under it. */
function unsupported(p: Float32Array, low: number, others: readonly Solid[]) {
  const feet: Point[] = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < low + 0.003) feet.push([p[i], p[i + 2]]);
  const some = feet.filter((_, i) => i % Math.ceil(feet.length / 40) === 0);
  const under = some.map(() => 0);
  for (const { positions: q, indices } of others) {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const top = Math.max(q[a + 1], q[b + 1], q[c + 1]);
      if (Math.min(q[a + 1], q[b + 1], q[c + 1]) > low + 0.004 || top < 0.003) continue;
      const [A, B, C]: Point[] = [[q[a], q[a + 2]], [q[b], q[b + 2]], [q[c], q[c + 2]]];
      const area = cross(A, B, C);
      if (Math.abs(area) < 1e-9) continue;
      some.forEach((foot, j) => {
        if (foot[0] < Math.min(A[0], B[0], C[0]) - 0.002 || foot[0] > Math.max(A[0], B[0], C[0]) + 0.002 || foot[1] < Math.min(A[1], B[1], C[1]) - 0.002 || foot[1] > Math.max(A[1], B[1], C[1]) + 0.002) return;
        const [u, v] = [cross(B, C, foot) / area, cross(C, A, foot) / area];
        if (u < -0.02 || v < -0.02 || 1 - u - v < -0.02) return;
        const y = u * q[a + 1] + v * q[b + 1] + (1 - u - v) * q[c + 1];
        if (y <= low + 0.004) under[j] = Math.max(under[j], y);
      });
    }
  }
  return low - Math.min(...under);
}

/** Squares where the middle of a person can be, with a number for each part of the floor that hangs together. */
function walkable(group: readonly Space[], taken: ReadonlySet<number>): Map<number, number> {
  const reach = SMALL_STEP / 2 - 0.02;
  const near: Array<[number, number]> = [];
  const far = Math.ceil(reach / CELL);
  for (let i = -far; i <= far; i += 1) for (let j = -far; j <= far; j += 1) if (Math.hypot(i, j) * CELL < reach) near.push([i, j]);
  const blocked = new Set<number>();
  for (const cell of taken) for (const [i, j] of near) blocked.add(cell + i * 8192 + j);
  const part = new Map<number, number>();
  const open = (key: number) => {
    const p = middleOf(key);
    const space = group.find((one) => isInRoom(one, p));
    if (!space) return false;
    return group.every((one) => one.faces.every(({ a, b }) => toLine(a, b, p) >= reach));
  };
  for (const { outline } of group) {
    const [xs, zs] = [outline.map(([x]) => x), outline.map(([, z]) => z)];
    for (let x = Math.min(...xs); x < Math.max(...xs); x += CELL) for (let z = Math.min(...zs); z < Math.max(...zs); z += CELL) {
      const key = keyOf(x, z);
      if (!part.has(key) && !blocked.has(key) && open(key)) part.set(key, 0);
    }
  }
  let parts = 0;
  for (const start of part.keys()) {
    if (part.get(start) !== 0) continue;
    parts += 1;
    const queue = [start];
    part.set(start, parts);
    while (queue.length > 0) {
      const cell = queue.pop()!;
      for (const next of [cell - 1, cell + 1, cell - 8192, cell + 8192]) {
        if (part.get(next) !== 0) continue;
        part.set(next, parts);
        queue.push(next);
      }
    }
  }
  return part;
}

const partsIn = (map: ReadonlyMap<number, number>, ring: Point[]) => {
  const [xs, zs] = [ring.map(([x]) => x), ring.map(([, z]) => z)];
  const found = new Set<number>();
  for (const [key, part] of map) {
    const [x, z] = middleOf(key);
    if (x > Math.min(...xs) && x < Math.max(...xs) && z > Math.min(...zs) && z < Math.max(...zs) && isInLoop(ring, [x, z])) found.add(part);
  }
  return found;
};

/** Parts of the floor from which people can touch something: half a person and an arm away. */
const HAND = Math.round((SMALL_STEP / 2 + 0.4) / CELL);
const partsNear = (map: ReadonlyMap<number, number>, cells: ReadonlySet<number>) => {
  const found = new Set<number>();
  for (const cell of cells) for (let i = -HAND; i <= HAND; i += 2) for (let j = -HAND; j <= HAND; j += 2) {
    const part = map.get(cell + i * 8192 + j);
    if (part) found.add(part);
  }
  return found;
};
const isNear = (map: ReadonlyMap<number, number>, cell: number, wanted: ReadonlySet<number>) => {
  for (let i = -HAND; i <= HAND; i += 3) for (let j = -HAND; j <= HAND; j += 3) if (wanted.has(map.get(cell + i * 8192 + j) ?? -1)) return true;
  return false;
};
