/** Rooms that plans really have and nobody expects: slanted, round, tiny, huge, all doors, all glass. For tests. */
import { startFromPlan } from "../../../model/fromPlan";
import type { CeilingSpec, Element, StudioDocument } from "../../../model/types";
import { distance, distanceToSegment, shareAlong } from "../../../plan/geometry";
import { placeRooms } from "../../../plan/rooms";
import { planOf, type Drawn } from "../../../plan/testing/planOf";
import type { OpeningKind, PlanOpening, Point } from "../../../plan/types";
import { seededNumbers } from "../../../scene/meshBuilder";

/** As they are written on plans, with slips of the pen. */
const NAMES = [
  "Great room", "Livingroom", "LIVING RM.", "Media", "Den / Media", "Lounge", "Sala", "Salón comedor", "Living, dining & kitchen", "Kitchen/Living", "Open kitchen + dining", "KITCHEN", "Cocina", "Kitchenette", "Comedor", "Dinning room", "Breakfast",
  "Primary suite", "MASTER BR", "Bed 2", "Guest suite", "Kids", "Bedrooom", "Dormitorio 1", "Nursery", "Powder", "Bathroom", "Primary bath", "Baño", "W.C.", "Ensuite", "W.I.C.", "Closet", "Dressing", "Study", "Library", "Home office", "Entry", "Corridor", "Foyer", "Laundry", "Mudroom", "Pantry", "Room 7", "Garage", "Terrace",
];
const TOGETHER = ["Kitchen", "Dining", "Great room", "Family room", "Comedor", "Cocina", "Entry", "Lounge"];

type Random = { between: (low: number, high: number) => number; chance: (share: number) => boolean; pick: <T>(from: readonly T[]) => T };

/** Outlines of rooms, w wide and d deep. */
const SHAPES: Record<string, (w: number, d: number) => Point[]> = {
  box: (w, d) => [[0, 0], [w, 0], [w, d], [0, d]],
  ell: (w, d) => [[0, 0], [w, 0], [w, d * 0.55], [w * 0.5, d * 0.55], [w * 0.5, d], [0, d]],
  you: (w, d) => [[0, 0], [w, 0], [w, d], [w * 0.66, d], [w * 0.66, d * 0.5], [w * 0.34, d * 0.5], [w * 0.34, d], [0, d]],
  tee: (w, d) => [[0, 0], [w, 0], [w, d * 0.45], [w * 0.7, d * 0.45], [w * 0.7, d], [w * 0.3, d], [w * 0.3, d * 0.45], [0, d * 0.45]],
  zed: (w, d) => [[0, 0], [w * 0.62, 0], [w * 0.62, d * 0.5], [w, d * 0.5], [w, d], [w * 0.38, d], [w * 0.38, d * 0.5], [0, d * 0.5]],
  wedge: (w, d) => [[0, 0], [w, 0], [w * 0.65, d], [0, d]],
  kite: (w, d) => [[w * 0.15, 0], [w, d * 0.1], [w * 0.85, d], [0, d * 0.8]],
  triangle: (w, d) => [[0, 0], [w, 0], [0, d]],
  hexagon: (w, d) => [[w * 0.25, 0], [w * 0.75, 0], [w, d * 0.5], [w * 0.75, d], [w * 0.25, d], [0, d * 0.5]],
  round: (w, d) => Array.from({ length: 14 }, (_, i): Point => [w / 2 + (Math.sin((i * Math.PI) / 7) * w) / 2, d / 2 - (Math.cos((i * Math.PI) / 7) * d) / 2]),
  bay: (w, d) => [[0, 0], [w * 0.25, 0], [w * 0.38, -0.9], [w * 0.62, -0.9], [w * 0.75, 0], [w, 0], [w, d], [0, d]],
};

const round = (n: number) => Math.round(n * 1000) / 1000;
const near = ([x, z]: Point): Point => [round(x), round(z)];

type Placed = { kind: OpeningKind; middle: Point; width: number; sill: number; head: number; hinge: "from" | "to"; opens: "left" | "right" };

/** Doors and windows along a wall, also right in its corners. `glass` is a wall that is all window. */
function openingsOn(a: Point, b: Point, out: boolean, glass: boolean, height: number, { between, chance, pick }: Random): Placed[] {
  const length = distance(a, b);
  const found: Placed[] = [];
  let at = glass || chance(0.4) ? 0.04 : between(0.04, Math.max(0.05, length * 0.6));
  while (at < length - 0.7 && found.length < 4) {
    const kind = glass ? pick(["sliding-door", "window"] as const) : out ? pick(["window", "window", "door", "sliding-door"] as const) : pick(["door", "door", "double-door", "passage"] as const);
    const most = length - at - 0.04;
    const wanted = glass ? most : kind === "door" ? between(0.62, 0.95) : kind === "double-door" ? between(1.25, 1.8) : kind === "passage" ? between(0.75, 3) : between(0.6, 3.5);
    const width = Math.min(wanted, most);
    if (width < 0.6 || (kind === "double-door" && width < 1.25)) break;
    const share = (at + width / 2) / length;
    const sill = kind !== "window" ? 0 : glass ? pick([0, 0.1]) : pick([0, 0.1, 0.45, 0.76, 0.92, 1.2, 1.6]);
    found.push({ kind, middle: [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share], width, sill, head: Math.min(height - 0.06, sill + between(1.9, 2.4), kind === "window" ? 9 : between(2, 2.4)), hinge: pick(["from", "to"]), opens: pick(["left", "right"]) });
    at += width + between(0.12, 3.5);
    if (chance(0.35)) break;
  }
  return found;
}

/** Rooms and the walls between them. Walls without `out` have a room on both sides. */
type Sketch = { walls: Drawn[]; rooms: Array<{ name: string; at: Point; loop: Point[] }>; sides: Array<{ a: Point; b: Point; out: boolean }> };

function oneRoom(name: string, shape: keyof typeof SHAPES, w: number, d: number): Sketch {
  const loop = SHAPES[shape](w, d).map(near);
  const sides = loop.map((a, i) => ({ a, b: loop[(i + 1) % loop.length], out: true }));
  return { walls: sides.map(({ a, b }): Drawn => [...a, ...b, 0.2]), rooms: [{ name, at: inside(loop), loop }], sides };
}

/** A place well inside a loop. */
function inside(loop: readonly Point[]): Point {
  const [x, z] = [loop.reduce((sum, p) => sum + p[0], 0) / loop.length, loop.reduce((sum, p) => sum + p[1], 0) / loop.length];
  return [round(x), round(Math.min(z, Math.max(...loop.map((p) => p[1])) * 0.4))];
}

/** Two rooms and a hall along both of them. */
function threeRooms(names: readonly string[], w1: number, w2: number, d: number, hall: number, open: readonly boolean[]): Sketch {
  const [w, bottom] = [round(w1 + w2), round(d + hall)];
  const line = (a: Point, b: Point, out: boolean, gone = false) => ({ a, b, out, gone });
  const all = [
    line([0, 0], [w1, 0], true), line([w1, 0], [w, 0], true), line([w, 0], [w, d], true), line([w, d], [w, bottom], true), line([w, bottom], [0, bottom], true), line([0, bottom], [0, d], true), line([0, d], [0, 0], true),
    line([w1, 0], [w1, d], false, open[0]), line([0, d], [w1, d], false, open[1]), line([w1, d], [w, d], false, open[2]),
  ];
  const box = (x0: number, z0: number, x1: number, z1: number): Point[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const loops = [box(0, 0, w1, d), box(w1, 0, w, d), box(0, d, w, bottom)];
  return {
    walls: all.map(({ a, b, out, gone }): Drawn => [...a, ...b, gone ? "open" : out ? 0.25 : 0.12]),
    rooms: loops.map((loop, i) => ({ name: names[i], at: [round((loop[0][0] + loop[2][0]) / 2), round((loop[0][1] + loop[2][1]) / 2)] as Point, loop })),
    sides: all.filter(({ gone }) => !gone),
  };
}

const HEIGHTS = [2.3, 2.45, 2.7, 3, 3.6, 5];
const COVE: CeilingSpec = { type: "tray", border: 0.7, rise: 0.25, trough: 0.15, lip: 0.075 };
const PANEL: CeilingSpec = { type: "floating", gap: 0.2, drop: 0.15 };

/** The same home for a number every time. */
export function oddHome(seed: number): StudioDocument {
  const random = seededNumbers(`odd ${seed}`);
  const r: Random = { between: (low, high) => round(low + random() * (high - low)), chance: (share) => random() < share, pick: (from) => from[Math.floor(random() * from.length)] };
  const { between, chance, pick } = r;
  const height = HEIGHTS[seed % HEIGHTS.length];
  const name = NAMES[seed % NAMES.length];
  const size = () => pick([() => between(1.2, 2), () => between(2, 3.2), () => between(3, 5), () => between(4, 7), () => between(7, 10), () => between(10, 14)])();
  if (seed % 9 === 4) return boxRoom(name, Math.max(1.5, size()), Math.max(1.5, size()), height, pick([{ type: "flat" }, COVE, PANEL] as const), r);
  const three = seed % 3 === 0;
  const shape = Object.keys(SHAPES)[Math.floor(random() * Object.keys(SHAPES).length)];
  const least = shape === "box" ? 1.2 : shape === "triangle" || shape === "round" ? 2.4 : 3;
  const sketch = three
    ? threeRooms(chance(0.5) ? [pick(TOGETHER), pick(TOGETHER), pick(TOGETHER)] : [name, pick(NAMES), pick(["Hall", "Entry", "Great room"])], Math.max(1.4, size()), Math.max(1.4, size()), Math.max(1.6, size()), between(1.1, 5), [chance(0.3), chance(0.4), chance(0.4)])
    : oneRoom(name, shape, Math.max(least, size()), Math.max(least, size()));
  // Walls and columns that stand free.
  const walls = [...sketch.walls];
  for (const { loop } of sketch.rooms) {
    const [x, z] = [loop.reduce((sum, p) => sum + p[0], 0) / loop.length, loop.reduce((sum, p) => sum + p[1], 0) / loop.length];
    const least2 = Math.min(Math.max(...loop.map((p) => p[0])) - Math.min(...loop.map((p) => p[0])), Math.max(...loop.map((p) => p[1])) - Math.min(...loop.map((p) => p[1])));
    if (least2 < 5 || loop.length > 4 || !chance(0.35)) continue;
    const half = pick([0.2, 0.9, 1.4]);
    const at = near([x + between(-0.8, 0.8), z + between(-0.6, 0.6)]);
    walls.push(chance(0.5) ? [round(at[0] - half), at[1], round(at[0] + half), at[1], half < 0.3 ? 0.4 : 0.3] : [at[0], round(at[1] - half), at[0], round(at[1] + half), half < 0.3 ? 0.4 : 0.3]);
  }
  const plan = planOf(walls);
  const placed = placeRooms({ ...plan, rooms: sketch.rooms.map(({ name: own, at: [x, z] }, i) => ({ id: `r${i}`, name: own, x, z })) }).plan;
  const places = new Map(placed.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const glass = chance(0.2);
  const openings = sketch.sides.flatMap(({ a, b, out }, i) => (chance(glass ? 0 : 0.3) ? [] : openingsOn(a, b, out, glass && out && i % 4 !== 3, height, r))).flatMap(({ middle, ...more }, i): PlanOpening[] => {
    const wall = placed.walls.find((one) => !one.open && distanceToSegment(places.get(one.from)!, places.get(one.to)!, middle) < 0.005);
    if (!wall) return [];
    const [from, to] = [places.get(wall.from)!, places.get(wall.to)!];
    return [{ ...more, id: `o${i}`, wallId: wall.id, at: shareAlong(from, to, middle) * distance(from, to) }];
  });
  return startFromPlan({ plan: placed, openings }, { name: `Odd ${seed}`, height });
}

/** One room without a plan, as the program starts with. */
function boxRoom(name: string, width: number, depth: number, height: number, ceiling: CeilingSpec, r: Random): StudioDocument {
  const from = startFromPlan({ plan: planOf([[0, 0, 4, 0], [4, 0, 4, 4], [4, 4, 0, 4], [0, 4, 0, 0]]), openings: [] }, { name, height });
  const { plan: _, ...room } = from.room;
  const walls = [["north", width], ["east", depth], ["south", width], ["west", depth]] as const;
  const elements = walls.flatMap(([wall, length]) =>
    openingsOn([0, 0], [length, 0], true, false, height, r).map(({ kind, middle, width: wide, sill, head, hinge }, i): Element => {
      const params: Record<string, number> = { width: wide, height: head - sill };
      const door = kind === "door";
      if (door) Object.assign(params, { hinges: hinge === "from" ? 0 : 1, leaves: 1, outward: r.chance(0.3) ? 1 : 0 });
      return { id: `${wall}-${i}`, kind: door ? "door" : "window", name: `${kind} ${wall} ${i}`, wall, along: round(middle[0] - length / 2), x: 0, z: 0, rotation: 0, elevation: sill, params, finishes: {} };
    }),
  );
  return { ...from, room: { ...room, width, depth, ceiling, finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-warm-white", east: "paint-warm-white", south: "paint-warm-white", west: "paint-warm-white" } }, elements };
}
