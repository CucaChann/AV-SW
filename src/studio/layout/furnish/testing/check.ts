/** What is wrong with a furnished home, from its real shapes. For tests. */
import type { Element, StudioDocument } from "../../../model/types";
import { boundsOf, distanceToSegment } from "../../../plan/geometry";
import type { Point } from "../../../plan/types";
import { findClips, type Solid } from "../../../scene/clipping";
import { doorwaysOf } from "../../../scene/doorways";
import { paramValue } from "../../../scene/elements/builder";
import { getElementDefinition } from "../../../scene/elements";
import { faceOf } from "../../../scene/frames";
import { roomOf } from "../../../scene/roomOf";
import { isIn, openSpace, shellOf, type Face, type Space } from "../../../scene/shell";
import { solidsOf } from "./solids";

/** Built up to the wall with the baseboard behind them, in every room that comes with the program too. */
const BUILT_IN = new Set(["fireplace", "bookcase", "kitchen", "feature-panel", "closet"]);
const OPENING = new Set(["door", "window", "passage"]);
const MAIN = new Set(["bed", "kitchen", "vanity", "closet"]);
/** What a shower is made of. */
const SHOWER = new Set(["shower", "glass-screen", "niche"]);

const isShell = (id: string) => id.startsWith("room/");
const isBaseboard = (id: string) => id.endsWith("-baseboard");

/** Pairs that go together, not through each other. */
function meantTo(elements: ReadonlyMap<string, Element>, wallsToo: boolean) {
  return (a: string, b: string) => {
    if (isShell(a) && isShell(b)) return true;
    const [thing, shell] = isShell(a) ? [b, a] : [a, b];
    if (!isShell(shell)) return false;
    if (!wallsToo && !isBaseboard(shell)) return true;
    const kind = elements.get(thing)?.kind ?? "";
    return OPENING.has(kind) || (kind === "niche" && !isBaseboard(shell)) || (BUILT_IN.has(kind) && isBaseboard(shell));
  };
}

type Triangle = { shape: [Point, Point, Point]; low: number; high: number };

function* trianglesOf({ positions: p, indices }: Solid): Generator<Triangle> {
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    yield { shape: [[p[a], p[a + 2]], [p[b], p[b + 2]], [p[c], p[c + 2]]], low: Math.min(p[a + 1], p[b + 1], p[c + 1]), high: Math.max(p[a + 1], p[b + 1], p[c + 1]) };
  }
}

/** How deep a triangle reaches into a convex shape, seen from above. */
function overlap(triangle: readonly Point[], shape: readonly Point[]) {
  let least = Infinity;
  for (const own of [triangle, shape]) {
    for (let i = 0; i < own.length; i += 1) {
      const [p, q] = [own[i], own[(i + 1) % own.length]];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 1e-7) continue;
      const [nx, nz] = [-(q[1] - p[1]) / length, (q[0] - p[0]) / length];
      const [one, two] = [triangle, shape].map((points) => points.map(([x, z]) => x * nx + z * nz));
      least = Math.min(least, Math.max(...one) - Math.min(...two), Math.max(...two) - Math.min(...one));
      if (least <= 0) return 0;
    }
  }
  return least;
}

const boxes = new WeakMap<Solid, ReturnType<typeof boundsOf>>();
/** Bounds of a solid seen from above. */
function boxOf(solid: Solid) {
  const known = boxes.get(solid);
  if (known) return known;
  const { positions } = solid;
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (let i = 0; i < positions.length; i += 3) {
    box.left = Math.min(box.left, positions[i]);
    box.right = Math.max(box.right, positions[i]);
    box.top = Math.min(box.top, positions[i + 2]);
    box.bottom = Math.max(box.bottom, positions[i + 2]);
  }
  const made = { ...boundsOf([[box.left, box.top], [box.right, box.bottom]]) };
  boxes.set(solid, made);
  return made;
}
type Box = ReturnType<typeof boundsOf>;
const apart = (a: Box, b: Box) => a.left > b.right || a.right < b.left || a.top > b.bottom || a.bottom < b.top;

/** The part of a solid between two heights that is over a shape on the floor. */
function reachesOver(solid: Solid, shape: readonly Point[], low: number, high: number) {
  const area = boundsOf([...shape]);
  if (apart(boxOf(solid), area)) return false;
  const { left, right, top, bottom } = area;
  for (const triangle of trianglesOf(solid)) {
    if (triangle.high <= low || triangle.low >= high) continue;
    const box = boundsOf(triangle.shape);
    if (box.left > right || box.right < left || box.top > bottom || box.bottom < top) continue;
    if (overlap(triangle.shape, shape) > 0.004) return true;
  }
  return false;
}

/** Farthest that a solid sticks out of its room. */
function outside({ outline, holes }: Space, { positions }: Solid) {
  let most = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const p: Point = [positions[i], positions[i + 2]];
    if (isIn({ outline, holes } as Space, p)) continue;
    const near = Math.min(...[outline, ...holes].flatMap((loop) => loop.map((a, j) => distanceToSegment(a, loop[(j + 1) % loop.length], p))));
    most = Math.max(most, near);
  }
  return most;
}

const lowest = ({ positions }: Solid) => {
  let least = Infinity;
  for (let i = 1; i < positions.length; i += 3) least = Math.min(least, positions[i]);
  return least;
};
const highest = ({ positions }: Solid) => {
  let most = -Infinity;
  for (let i = 1; i < positions.length; i += 3) most = Math.max(most, positions[i]);
  return most;
};

/** Height of what is right under the lowest corners of a solid: the floor, a rug or a table. */
function groundBelow(solid: Solid, others: readonly Solid[]) {
  const from = lowest(solid);
  const { positions } = solid;
  const feet: Point[] = [];
  for (let i = 0; i < positions.length && feet.length < 60; i += 3) if (positions[i + 1] < from + 0.003) feet.push([positions[i], positions[i + 2]]);
  let ground = 0;
  const under = boundsOf(feet);
  for (const other of others) {
    if (other === solid || apart(boxOf(other), under)) continue;
    for (const { shape, low, high } of trianglesOf(other)) {
      if (high <= ground || low > from + 0.004 || apart(boundsOf(shape), under)) continue;
      if (feet.some((p) => overlap([p, [p[0] + 0.002, p[1]], [p[0], p[1] + 0.002]], shape) > 0)) ground = Math.max(ground, Math.min(high, from));
    }
  }
  return ground;
}

const CELL = 0.05;
/** Half of 0.7 m, less than a cell for how round corners come out on a grid. */
const HALF_WAY = 0.35 - 0.01;
/** A corner this large, square metres, may be cut off by furniture, measured where the middle of a person can be. */
const CORNER = 0.8;

/** Places where someone 0.7 m wide can be, as a number for each connected part of the floor. */
function walkable(spaces: readonly Space[], solids: readonly Solid[]) {
  const { left, top, right, bottom } = boundsOf(spaces.flatMap(({ outline }) => outline));
  const [across, down] = [Math.ceil((right - left) / CELL), Math.ceil((bottom - top) / CELL)];
  const at = (cell: number): Point => [left + ((cell % across) + 0.5) * CELL, top + (Math.floor(cell / across) + 0.5) * CELL];
  const free = new Uint8Array(across * down);
  const walls = spaces.flatMap(({ faces }) => faces);
  for (let i = 0; i < free.length; i += 1) {
    const p = at(i);
    free[i] = spaces.some((space) => isIn(space, p)) && walls.every(({ a, b }) => distanceToSegment(a, b, p) >= HALF_WAY) ? 1 : 0;
  }
  // What stands there, as cells of its own, and then everything within half a way of those.
  const full = new Uint8Array(free.length);
  for (const solid of solids) {
    for (const { shape: [a, b, c], low, high } of trianglesOf(solid)) {
      if (high < 0.06 || low > 1.9) continue;
      const steps = Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])) / (CELL * 0.7)) || 1;
      for (let i = 0; i <= steps; i += 1) {
        for (let j = 0; j <= steps - i; j += 1) {
          const [s, t] = [i / steps, j / steps];
          const x = Math.floor((a[0] + (b[0] - a[0]) * s + (c[0] - a[0]) * t - left) / CELL);
          const z = Math.floor((a[1] + (b[1] - a[1]) * s + (c[1] - a[1]) * t - top) / CELL);
          if (x >= 0 && z >= 0 && x < across && z < down) full[z * across + x] = 1;
        }
      }
    }
  }
  const reach = Math.ceil(HALF_WAY / CELL);
  for (let cell = 0; cell < full.length; cell += 1) {
    if (!full[cell]) continue;
    const [x, z] = [cell % across, Math.floor(cell / across)];
    for (let j = Math.max(0, z - reach); j <= Math.min(down - 1, z + reach); j += 1) {
      for (let i = Math.max(0, x - reach); i <= Math.min(across - 1, x + reach); i += 1) if (Math.hypot(i - x, j - z) * CELL < HALF_WAY - CELL / 2) free[j * across + i] = 0;
    }
  }
  const label = new Int32Array(free.length);
  let parts = 0;
  for (let start = 0; start < free.length; start += 1) {
    if (!free[start] || label[start]) continue;
    parts += 1;
    const queue = [start];
    label[start] = parts;
    while (queue.length) {
      const cell = queue.pop()!;
      for (const next of [cell % across ? cell - 1 : -1, (cell + 1) % across ? cell + 1 : -1, cell - across, cell + across]) {
        if (next < 0 || next >= free.length || !free[next] || label[next]) continue;
        label[next] = parts;
        queue.push(next);
      }
    }
  }
  const near = (shape: readonly Point[], reach: number) => {
    const found = new Set<number>();
    const box = boundsOf([...shape]);
    for (let cell = 0; cell < label.length; cell += 1) {
      if (!label[cell]) continue;
      const p = at(cell);
      if (p[0] < box.left - reach || p[0] > box.right + reach || p[1] < box.top - reach || p[1] > box.bottom + reach) continue;
      if (overlap([p, [p[0] + 0.002, p[1]], [p[0], p[1] + 0.002]], shape) > 0 || shape.some((a, k) => distanceToSegment(a, shape[(k + 1) % shape.length], p) <= reach)) found.add(label[cell]);
    }
    return found;
  };
  return { label, near };
}

/** The floor in front of a wall between two places on it, so deep. */
function inFront({ a, b, right, normal }: Face, u0: number, u1: number, depth: number): Point[] {
  const at = (u: number, v: number): Point => [(a[0] + b[0]) / 2 + right[0] * u + normal[0] * v, (a[1] + b[1]) / 2 + right[1] * u + normal[1] * v];
  return [at(u0, 0), at(u1, 0), at(u1, depth), at(u0, depth)];
}

/** Everything that is wrong with what was added between two documents, in words. */
export function faultsOf(before: StudioDocument, after: StudioDocument, { walls = false } = {}): string[] {
  const faults: string[] = [];
  const { room, elements } = after;
  const known = new Set(before.elements.map(({ id }) => id));
  const added = elements.filter(({ id }) => !known.has(id));
  const byId = new Map(elements.map((element) => [element.id, element]));
  const all = solidsOf(after);
  const solidOf = new Map(all.map((solid) => [solid.id, solid]));
  const things = added.flatMap((element) => (solidOf.has(element.id) ? [{ element, solid: solidOf.get(element.id)!, space: roomOf(room, element) }] : []));
  const name = (id: string) => byId.get(id)?.name ?? id;

  // Every corner is compared with the outline of its room further down: that is all walls, exactly.
  for (const { a, b, depth } of findClips(walls ? all : all.filter(({ id }) => !isShell(id) || isBaseboard(id)), meantTo(byId, walls))) if (!known.has(a) || !known.has(b)) if (!(isShell(a) && known.has(b)) && !(isShell(b) && known.has(a))) faults.push(`clip ${(depth * 1000).toFixed(0)} mm: ${name(a)} and ${name(b)}`);

  for (const { element, solid, space } of things) {
    const out = element.kind === "niche" ? 0 : outside(space, solid);
    if (out > 0.003) faults.push(`${element.name} is ${(out * 1000).toFixed(0)} mm outside its room`);
    if (lowest(solid) < -0.0015) faults.push(`${element.name} goes through the floor`);
    if (highest(solid) > space.height + 0.0015) faults.push(`${element.name} goes through the ceiling`);
    if (!element.wall) {
      const gap = lowest(solid) - groundBelow(solid, all.filter(({ id }) => !isShell(id)));
      if (gap > 0.006) faults.push(`${element.name} floats ${(gap * 1000).toFixed(0)} mm`);
    }
  }

  const doorways = doorwaysOf(after);
  for (const { floor, spaceId, id } of doorways) {
    if (floor.length === 0) continue;
    const glass = byId.get(id)!.kind === "window";
    for (const { element, solid, space } of things) {
      if (space.id !== spaceId || element.kind === "rug" || (glass && element.kind === "drapery")) continue;
      if (reachesOver(solid, floor, 0.02, 2)) faults.push(`${element.name} stands in the way of ${byId.get(id)!.name}`);
    }
  }

  const reached = new Set(doorways.filter(({ floor }) => floor.length === 0).map(({ id }) => id));
  for (const window of elements.filter(({ kind, id }) => kind === "window" && !reached.has(id))) {
    const face = faceOf(room, window.wall!);
    const half = paramValue(getElementDefinition("window")!, window, "width") / 2;
    const head = window.elevation + paramValue(getElementDefinition("window")!, window, "height");
    const strip = inFront(face, window.along - half, window.along + half, 0.55);
    for (const { element, solid, space } of things) {
      if (space.id !== face.spaceId || element.kind === "drapery" || element.kind === "rug") continue;
      if (reachesOver(solid, strip, window.elevation + 0.002, head)) faults.push(`${element.name} stands in front of ${window.name}`);
    }
  }

  for (const { element: shower, space } of things.filter(({ element }) => element.kind === "shower")) {
    const floor = inFront(faceOf(room, shower.wall!), shower.along - 0.35, shower.along + 0.35, 0.85);
    for (const { element, solid, space: own } of things) if (own.id === space.id && !SHOWER.has(element.kind) && reachesOver(solid, floor, 0.02, 1.9)) faults.push(`${element.name} stands in the shower`);
  }

  // People get from each door to all others, as far as they did in the empty room, and to the main pieces.
  const done = new Set<string>();
  for (const space of shellOf(room).spaces) {
    // Rooms that are open to each other are one to people in them.
    const around = openSpace(room, space);
    const here = new Set(around.map(({ id }) => id));
    const own = things.filter((thing) => here.has(thing.space.id) && !["rug", "art", "display", "niche"].includes(thing.element.kind));
    const ways = doorways.filter(({ spaceId, floor }) => here.has(spaceId) && floor.length > 0);
    if (done.has(space.id) || own.length === 0 || ways.length === 0) continue;
    here.forEach((id) => done.add(id));
    const [empty, full] = [walkable(around, []), walkable(around, own.map(({ solid }) => solid))];
    const main = own.filter(({ element }) => MAIN.has(element.kind) || /^(Sofa|Dining table|Desk|Center table)/.test(element.name));
    const first = ways.map(({ floor }) => empty.near(floor, 0)).find((labels) => labels.size > 0);
    if (!first) continue;
    const joined = ways.filter(({ floor }) => [...empty.near(floor, 0)].some((label) => first.has(label)));
    const wanted = [
      ...joined.map(({ id, floor }) => ({ name: byId.get(id)!.name, labels: full.near(floor, 0) })),
      ...main.map(({ element, solid }) => {
        const points: Point[] = [];
        for (let i = 0; i < solid.positions.length; i += 3) points.push([solid.positions[i], solid.positions[i + 2]]);
        const { left, right, top, bottom } = boundsOf(points);
        return { name: element.name, labels: full.near([[left, top], [right, top], [right, bottom], [left, bottom]], 0.75) };
      }),
    ];
    const common = [...wanted[0].labels].filter((label) => wanted.every(({ labels }) => labels.has(label)));
    if (common.length === 0) faults.push(`${space.name}: no way from ${wanted[0].name} to ${wanted.filter(({ labels }) => ![...wanted[0].labels].some((label) => labels.has(label))).map((one) => one.name).join(", ") || "all"}`);
    const lost = full.label.filter((label, cell) => label > 0 && !common.includes(label) && first.has(empty.label[cell])).length * CELL * CELL;
    if (common.length > 0 && lost > CORNER) faults.push(`${space.name}: ${lost.toFixed(1)} m2 of floor that nobody can get to`);
  }
  return faults;
}
