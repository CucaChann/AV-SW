/** Floors, walls and ceilings of a whole floor plan: rooms of any shape, each with its own height and ceiling. */
import type { CeilingSpec, Room, SurfaceId, Vec3 } from "../model/types";
import { distance, insetOutline, toward } from "../plan/geometry";
import type { Point } from "../plan/types";
import { FLOOR_UNDER_WINDOW } from "./elements/openings";
import { rowsOf } from "./finishes";
import { faceFrame } from "./frames";
import { MeshBuilder, type Rect } from "./meshBuilder";
import { capProfile, runProfile, type Lie, type Profile, type ProfilePoint } from "./moulding";
import { collect, type Parts } from "./parts";
import { finishOf, shellOf, topOf, type Face, type Space } from "./shell";
import type { LightSlot, Opening, SceneMesh } from "./types";

/** Light is resolved at this grid size in rooms of a usual home, metres. Large homes get a coarser one. */
const STEPS = { floor: 0.045, wall: 0.055, ceiling: 0.09, cove: 0.05 };
/** Corners that all floors, walls and ceilings together may have. */
const BUDGET = 260_000;

/** Thickness of the front lip that hides cove light. */
const LIP_THICKNESS = 0.02;
const TROUGH_FLOOR = 0.015;
/** Height of a strip's lens above the surface it sits on. */
const LENS_LIFT = 0.012;

export type Trim = { baseboard: Profile; baseboardHeight: number };

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** How much coarser the grid has to be so that light is still quick to calculate. */
function coarseness(spaces: Space[]) {
  const floors = sum(spaces.map(({ size }) => size));
  const walls = sum(spaces.flatMap(({ faces }) => faces.map(({ length, height }) => length * height)));
  const corners = floors / STEPS.floor ** 2 + walls / STEPS.wall ** 2 + floors / STEPS.ceiling ** 2;
  return Math.min(2.2, Math.max(1, Math.sqrt(corners / BUDGET)));
}

/** Points around a room, along the two directions of a floor or ceiling that is laid over everything. */
type Sheet = { origin: Vec3; u: Vec3; v: Vec3; at: (p: Point) => [number, number] };

export function buildPlan(room: Room, openings: Opening[], { baseboard, baseboardHeight }: Trim, last: Parts) {
  const { spaces, bars, bounds: rooms } = shellOf(room);
  // The floor goes on under glass doors, a little past the rooms.
  const past = FLOOR_UNDER_WINDOW + 0.01;
  const bounds = { left: rooms.left - past, right: rooms.right + past, top: rooms.top - past, bottom: rooms.bottom + past };
  const { meshes, slots, part } = collect(last);
  const by = coarseness(spaces);
  const [w, d] = [bounds.right - bounds.left, bounds.bottom - bounds.top];

  const add = (id: string, surface: SurfaceId, builder: MeshBuilder, options: Partial<SceneMesh> = {}) => {
    if (builder.empty) return;
    meshes.push({ ...builder.build(), id: `room/${id}`, owner: { kind: "surface", id: surface }, finish: finishOf(room, surface), occludes: true, receives: true, cellSize: 0.17, ...options });
  };

  // One sheet for all rooms, so that boards run on through every doorway.
  const floor: Sheet = { origin: [bounds.left, 0, bounds.bottom], u: [w, 0, 0], v: [0, 0, -d], at: ([x, z]) => [x - bounds.left, bounds.bottom - z] };
  const over = (y: number): Sheet => ({ origin: [bounds.left, y, bounds.top], u: [w, 0, 0], v: [0, 0, d], at: ([x, z]) => [x - bounds.left, z - bounds.top] });
  const down = (y: number, step: number, outlines: Point[][]) => {
    const { origin, u, v, at } = over(y);
    return new MeshBuilder().quad(origin, u, v, { step: step * by, inside: outlines.map((outline) => outline.map(at)) });
  };

  for (const space of spaces) {
    const { id, outline, holes, faces, height, ceiling, inner } = space;
    const own = openings.filter(({ wall }) => faces.some((face) => face.id === wall));
    const surface = `floor/${id}`;
    const doorways = own.flatMap((opening) => doorway(faces.find((face) => face.id === opening.wall)!, opening));
    part(surface, doorways, () => {
      add(surface, surface, new MeshBuilder(undefined, { seed: "floor", rows: rowsOf(finishOf(room, surface)) }).quad(floor.origin, floor.u, floor.v, { step: STEPS.floor * by, turnGrain: w > d, inside: [outline, ...holes, ...doorways].map((loop) => loop.map(floor.at)) }));
    });

    for (const face of faces) {
      const { length } = face;
      const cut: Rect[] = own.filter(({ wall }) => wall === face.id).map((o) => ({ u0: o.u0 + length / 2, u1: o.u1 + length / 2, v0: o.v0, v1: o.v1 }));
      const frame = faceFrame(face);
      part(face.id, cut, () => {
        const builder = new MeshBuilder(frame, { seed: face.id, rows: rowsOf(finishOf(room, face.id)) });
        builder.quad([-length / 2, 0, 0], [length, 0, 0], [0, face.height, 0], { step: STEPS.wall * by, holes: cut });
        add(face.id, face.id, builder, { hideBehind: face.id });
      });
      if (!room.baseboard) continue;
      const stretches = gapsBetween(length, cut.filter((hole) => hole.v0 < baseboardHeight));
      part(`${face.id}-baseboard`, stretches, () => {
        const board = new MeshBuilder(frame);
        for (const [from, to] of stretches) skirt(board, baseboard, face, from, to);
        add(`${face.id}-baseboard`, face.id, board, { finish: "lacquer-white", hideBehind: face.id });
      });
    }

    const top = `ceiling/${id}`;
    const above = (name: string, builder: MeshBuilder, options: Partial<SceneMesh> = {}) => add(name ? `${top}-${name}` : top, top, builder, { hideBehind: "ceiling", ...options });
    part(top, null, () => {
      if (ceiling.type === "flat" || !inner) above("", down(height, STEPS.ceiling, [outline, ...holes]));
      else if (ceiling.type === "tray") slots.push(...tray(space, ceiling, inner, above, down));
      else slots.push(...floating(space, ceiling, inner, above, down));
      const header = new MeshBuilder();
      for (const { a, b } of space.open) {
        // Where the next room is lower, its ceiling ends in a small wall.
        const next = spaces.find((other) => other !== space && other.open.some((side) => distance(side.a, b) < 0.05 && distance(side.b, a) < 0.05));
        const [low, high] = [next ? topOf(next) : 0, topOf(space)];
        if (next && high - low > 0.001) header.quad([a[0], low, a[1]], [b[0] - a[0], 0, b[1] - a[1]], [0, high - low, 0], { step: STEPS.wall * by });
      }
      add(`${top}-header`, faces[0]?.id ?? top, header, { hideBehind: "ceiling" });
    });
  }

  // What a saw would leave of the walls, for the view from above.
  part("wall-tops", null, () => {
    const tops = new MeshBuilder();
    const heights = new Map<string, number>();
    for (const { walls, height } of spaces.flatMap(({ faces }) => faces)) for (const wall of walls) heights.set(wall, Math.max(heights.get(wall) ?? 0, height));
    for (const { wallId, corners } of bars) {
      const y = heights.get(wallId) ?? room.height;
      const points = corners.map(([x, z]) => tops.vertex([x, y, z], [0, 1, 0], x, z));
      for (let i = 1; i + 1 < points.length; i += 1) tops.triangle(points[0], points[i + 1], points[i]);
    }
    add("wall-tops", spaces[0]?.faces[0]?.id ?? "ceiling", tops, { finish: "wall-cut", occludes: false, receives: false, plain: true });
  });
  return { meshes, slots };
}

/** The floor in a doorway, up to the middle of the wall, where the next room's floor begins. Under a glass door it ends at the frame. */
function doorway(face: Face, { u0, u1, v0, depth, window }: Opening): Point[][] {
  const deep = depth ? depth / 2 : window ? FLOOR_UNDER_WINDOW : 0;
  if (v0 > 0.03 || deep === 0) return [];
  const { origin, x, z } = faceFrame(face);
  const at = (u: number, out: number): Point => [origin[0] + x[0] * u - z[0] * out, origin[2] + x[2] * u - z[2] * out];
  return [[at(u0, 0), at(u0, deep), at(u1, deep), at(u1, 0)]];
}

const tangent = (turn: number) => Math.tan((turn * Math.PI) / 360);

/** One board along a wall, mitred where two walls meet and cut square elsewhere. */
function skirt(builder: MeshBuilder, profile: Profile, { length: wall, turns }: Face, from: number, to: number) {
  // Into an opening by a hair, so that the end is never level with what lines it.
  const past = () => -0.0004;
  const end = (atCorner: boolean, turn: number | null) => (atCorner && turn !== null && Math.abs(turn) < 170 ? ([, front]: ProfilePoint) => front * tangent(turn) : null);
  const [first, last] = [end(from < 0.001, turns[0]), end(to > wall - 0.001, turns[1])];
  const lie: Lie = { start: [from - wall / 2, 0, 0], along: [1, 0, 0], inward: [0, 1, 0], front: [0, 0, 1], length: to - from };
  runProfile(builder, profile, lie, { step: 0.12, soft: 0.0015, cut: [first ?? past, last ?? past] });
  const ends: Lie = { ...lie, start: [lie.start[0] - 0.0004, 0, 0], length: lie.length + 0.0008 };
  if (!first) capProfile(builder, profile, ends, "start");
  if (!last) capProfile(builder, profile, ends, "end");
}

type Above = (part: string, builder: MeshBuilder, options?: Partial<SceneMesh>) => void;
type Down = (y: number, step: number, outlines: Point[][]) => MeshBuilder;

/** Upright strips along an outline, facing its inside, or its outside. */
function strips(builder: MeshBuilder, outline: Point[], low: number, high: number, step: number, facing: "in" | "out" = "in") {
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    const [a, b] = facing === "in" ? [p, q] : [q, p];
    builder.quad([a[0], low, a[1]], [b[0] - a[0], 0, b[1] - a[1]], [0, high - low, 0], { step });
  });
  return builder;
}

/** A flat ring between two outlines, facing up. */
function ring(builder: MeshBuilder, outer: Point[], inside: Point[], y: number, step: number) {
  const [left, right] = [Math.min(...outer.map(([x]) => x)), Math.max(...outer.map(([x]) => x))];
  const [near, far] = [Math.max(...outer.map(([, z]) => z)), Math.min(...outer.map(([, z]) => z))];
  const at = ([x, z]: Point): [number, number] => [x - left, near - z];
  return builder.quad([left, y, near], [right - left, 0, 0], [0, 0, far - near], { step, inside: [outer.map(at), inside.map(at)] });
}

/** The trough stays inside the walls of the room. */
const troughOf = ({ trough, border }: Extract<CeilingSpec, { type: "tray" }>) => Math.min(trough, border - 0.05);

/** The places for light in the ceiling of a room. */
export function ceilingSlots(space: Space): LightSlot[] {
  const { ceiling, inner, height } = space;
  if (!inner || ceiling.type === "flat") return [];
  if (ceiling.type === "tray") {
    const lens = insetOutline(inner, -troughOf(ceiling) * 0.55);
    return lens ? around(space, lens, "cove", "Cove", height + TROUGH_FLOOR + LENS_LIFT, [0, 1, 0]) : [];
  }
  const middle = insetOutline(inner, -ceiling.gap / 2);
  return middle ? around(space, middle, "perimeter", "Perimeter slot", height + ceiling.drop - LENS_LIFT, [0, -1, 0]) : [];
}

/** Dropped border around a raised middle, with a trough for light behind a lip. */
function tray(space: Space, spec: Extract<CeilingSpec, { type: "tray" }>, inner: Point[], above: Above, down: Down): LightSlot[] {
  const { outline, height: h } = space;
  const outward = (by: number) => insetOutline(inner, -by);
  const [back, wide] = [outward(LIP_THICKNESS), outward(troughOf(spec))];
  const slots = ceilingSlots(space);
  if (!back || !wide || slots.length === 0) {
    above("", down(h, STEPS.ceiling, [outline]));
    return [];
  }
  const [base, top] = [h + TROUGH_FLOOR, h + spec.rise];
  above("soffit", down(h, STEPS.ceiling, [outline, inner]));
  above("raised", down(top, STEPS.cove, [wide]), { cellSize: 0.14 });
  const lip = strips(new MeshBuilder(), inner, h, h + spec.lip, 0.05);
  strips(lip, back, h, h + spec.lip, 0.1, "out");
  above("cove-lip", ring(lip, back, inner, h + spec.lip, 0.1), { cellSize: 0.1 });
  above("cove-trough", ring(new MeshBuilder(), wide, inner, base, 0.06), { cellSize: 0.1 });
  above("cove-riser", strips(new MeshBuilder(), wide, base, top, STEPS.cove), { cellSize: 0.1 });
  return slots;
}

/** A dropped panel held off the walls, with light in the gap. */
function floating(space: Space, spec: Extract<CeilingSpec, { type: "floating" }>, inner: Point[], above: Above, down: Down): LightSlot[] {
  const { outline, height: h } = space;
  const slab = h + spec.drop;
  const thickness = Math.min(0.1, spec.drop * 0.5);
  above("panel", down(h, STEPS.ceiling, [inner]));
  const edges = strips(new MeshBuilder(), inner, h, h + thickness, 0.05, "out");
  above("panel-edge", ring(edges, inner, [], h + thickness, 0.25), { cellSize: 0.12 });
  above("slab", down(slab, 0.07, [outline]), { cellSize: 0.12 });
  return ceilingSlots(space);
}

const DIRECTIONS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

/** A place for light along every side of a ceiling's middle, each running left to right as seen from there. */
function around({ id, name, faces }: Space, outline: Point[], kind: "cove" | "perimeter", label: string, y: number, normal: Vec3): LightSlot[] {
  const used = new Set<string>();
  return outline.map((a, i): LightSlot => {
    const b = outline[(i + 1) % outline.length];
    const d = toward(a, b);
    const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Named after the wall it runs along, so that its light stays in when the room changes.
    const [wall] = faces
      .filter(({ right }) => right[0] * d[0] + right[1] * d[1] > 0.99)
      .map((face) => ({ face, gap: Math.abs((middle[0] - face.a[0]) * face.normal[0] + (middle[1] - face.a[1]) * face.normal[1]) + distance(middle, [(face.a[0] + face.b[0]) / 2, (face.a[1] + face.b[1]) / 2]) * 0.01 }))
      .sort((one, two) => one.gap - two.gap);
    const key = `room/ceiling-${wall?.face.id ?? `${id}/${i}`}`;
    // A wall with several stretches has names like that as well.
    let own = key;
    for (let n = 2; used.has(own); n += 1) own = `${key}/${n}`;
    used.add(own);
    // Its side of the room: the way out of the room from there.
    const side = DIRECTIONS[((Math.round(Math.atan2(d[1], d[0]) / (Math.PI / 4)) % 8) + 8) % 8];
    return { id: own, ownerId: "room", kind, label: `${label}, ${name}, ${side} side`, start: [a[0], y, a[1]], end: [b[0], y, b[1]], normal };
  });
}

/** Stretches of a wall not covered by holes, for baseboards. */
export function gapsBetween(length: number, holes: Rect[]): Array<[number, number]> {
  const sorted = [...holes].sort((a, b) => a.u0 - b.u0);
  const gaps: Array<[number, number]> = [];
  let from = 0;
  for (const hole of sorted) {
    if (hole.u0 > from + 0.01) gaps.push([from, Math.min(length, hole.u0)]);
    from = Math.max(from, hole.u1);
  }
  if (from < length - 0.01) gaps.push([from, length]);
  return gaps;
}
