/** One room while it is being furnished: what is in it, and whether another piece can still go somewhere. */
import type { Element, Room } from "../../model/types";
import { dot2, minus } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { paramValue } from "../../scene/elements/builder";
import { getElementDefinition } from "../../scene/elements";
import type { Doorway } from "../../scene/doorways";
import { faceOf } from "../../scene/frames";
import { seededNumbers } from "../../scene/meshBuilder";
import { beyond, type Face, type Space } from "../../scene/shell";
import { onFace, type Item } from "./pieces";
import { aheadOf, gapBetween, isWithin, middleOf, rectangle, sidesOf, type Shape, type Side, type Spot } from "./shapes";
import { Walk } from "./walk";

/** Loose pieces keep this far from walls, so that they clear a baseboard. */
const OFF_WALL = 0.02;
/** Two pieces side by side. */
const BETWEEN = 0.02;
/** In front of a window, this deep, nothing is taller than its sill. */
const BEFORE_WINDOW = 0.6;
/** Drapery beside a window: how far it reaches to the side, and into the room. */
const HEM = 0.8;
const HEM_DEPTH = 0.17;
/** Casing of a door, or drapery and the lining of a window. */
const CASING = 0.1;
/** Edge of a rug to the feet that stand on it, and to those beside it. */
const ON_RUG = 0.02;
const BESIDE_RUG = 0.03;
/** Under a door nothing is higher. */
const DOOR_HEAD = 2.05;

/** A door, window or passage as it is seen from one room. */
export type Hole = { id: string; wall: string; u0: number; u1: number; low: number; high: number; window: boolean };

/** Every opening, on each of the walls it goes through. */
export function holesOf(room: Room, openings: readonly Element[]): Hole[] {
  return openings.flatMap((element) => {
    if (!element.wall) return [];
    const definition = getElementDefinition(element.kind)!;
    const [half, height] = [paramValue(definition, element, "width") / 2, paramValue(definition, element, "height")];
    const [u0, u1] = [element.along - half, element.along + half];
    const own = { id: element.id, low: element.elevation, high: element.elevation + height, window: element.kind === "window" };
    const face = faceOf(room, element.wall);
    return [{ ...own, wall: face.id, u0, u1 }, ...(beyond(room, face, u0, u1)?.walls ?? []).map((wall) => ({ ...own, wall: wall.face.id, u0: wall.u0, u1: wall.u1 }))];
  });
}

/** Built-in cabinets and glass go right up to the next wall. */
const UP_TO_WALLS = new Set(["kitchen", "closet", "glass-screen"]);
/** Flat things on a wall that nobody walks around. */
const FLAT = new Set(["art", "display", "niche", "feature-panel"]);

export type Home = { room: Room; holes: readonly Hole[]; doorways: readonly Doorway[] };

export class Site {
  readonly items: Item[] = [];
  readonly sides: Side[];
  readonly doorways: Doorway[];
  /** Those of the rooms it is open to: one of them can be right beside the end of a wall here. */
  private readonly nextDoor: Doorway[];
  readonly holes: Hole[];
  private readonly strips: Array<{ hole: Hole; shape: Shape }>;
  /** Casings and sills of the windows, which stand out from the wall. */
  private readonly casings: Array<{ hole: Hole; shape: Shape }>;
  /** Where drapery beside a window reaches the floor. */
  private readonly hems: Shape[];
  private readonly walk: Walk;
  /** Floor in front of the doors that people get to and from. */
  private readonly ways: Shape[];
  /** Floor that has to stay as it is: in front of cabinets, and inside a shower. */
  private readonly kept: Shape[] = [];
  private readonly random: () => number;

  /** `around` are the rooms it is open to, and `beside` what stands in those already. */
  constructor(
    readonly home: Home,
    readonly space: Space,
    readonly around: readonly Space[],
    readonly beside: readonly Item[],
  ) {
    this.sides = sidesOf(space);
    this.doorways = home.doorways.filter(({ spaceId }) => spaceId === space.id);
    this.nextDoor = home.doorways.filter(({ spaceId }) => spaceId !== space.id && around.some(({ id }) => id === spaceId));
    this.holes = home.holes.filter(({ wall }) => space.faces.some(({ id }) => id === wall));
    // Glass doors of a closet are reached through: what hangs there may be close behind them.
    const reached = new Set(this.doorways.filter(({ floor }) => floor.length === 0).map(({ id }) => id));
    this.strips = this.holes.filter(({ id, window }) => window && !reached.has(id)).map((hole) => ({ hole, shape: rectangle(onFace(this.face(hole.wall)), hole.u0, hole.u1, 0, BEFORE_WINDOW) }));
    this.casings = this.strips.map(({ hole }) => ({ hole, shape: rectangle(onFace(this.face(hole.wall)), hole.u0 - CASING, hole.u1 + CASING, 0, 0.06) }));
    this.hems = this.holes.filter(({ window }) => window).flatMap(({ wall, u0, u1 }) => [[u0 - HEM, u0 + 0.08], [u1 - 0.08, u1 + HEM]].map(([left, right]) => rectangle(onFace(this.face(wall)), left, right, 0, HEM_DEPTH)));
    this.walk = new Walk(around);
    this.walk.block(beside.flatMap(inTheWay));
    this.ways = this.walk.connected(home.doorways.filter(({ spaceId, floor }) => floor.length > 0 && around.some(({ id }) => id === spaceId)).map(({ floor }) => floor));
    this.random = seededNumbers(`furnish ${space.id} ${space.name}`);
  }

  face(id: string): Face {
    return this.space.faces.find((face) => face.id === id)!;
  }

  /** The wall that meets this one at its left end (-1) or its right end (1). */
  wallBeside(face: Face, end: -1 | 1): Face | undefined {
    const [x, z] = onFace(face, (end * face.length) / 2).at;
    return this.space.faces.find((other) => {
      const { at } = onFace(other, (-end * other.length) / 2);
      return other !== face && Math.hypot(at[0] - x, at[1] - z) < 0.01;
    });
  }

  /** How much wall there is behind a part of a face, up to the next room. */
  thickness(face: Face, u0: number, u1: number) {
    return beyond(this.home.room, face, u0, u1)?.depth ?? 0.2;
  }

  /** One of several, always the same one for a room. */
  pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.random() * from.length) % from.length];
  }

  ahead(spot: Spot) {
    return aheadOf(this.sides, spot);
  }

  keepFree(...shapes: Shape[]) {
    this.kept.push(...shapes);
  }

  /** Whether people can use a part of the floor: it is in the room and nothing stands there. */
  isOpen(shape: Shape, besides: readonly Item[] = []) {
    return isWithin(this.space, this.sides, shape, 0) && [...this.items, ...this.beside].every((item) => besides.includes(item) || inTheWay(item).every((other) => gapBetween(shape, other) >= -0.001));
  }

  /** The same, where no door and nothing else needs that floor either. */
  isFree(shape: Shape) {
    return this.isOpen(shape) && [...this.doorways.flatMap(({ floor }) => (floor.length ? [floor] : [])), ...this.kept].every((other) => gapBetween(shape, other) >= 0);
  }

  /** Tries several ways to furnish from the same start, and keeps the one that is worth most, or the first that is worth enough. */
  best(plans: ReadonlyArray<() => number>, enough = Infinity): number {
    const start = this.now();
    let [most, after] = [0, start];
    for (const plan of plans) {
      const worth = plan();
      if (worth > most) [most, after] = [worth, this.now()];
      this.backTo(start);
      if (most >= enough) break;
    }
    this.backTo(after);
    return most;
  }

  private now() {
    return { items: [...this.items], kept: [...this.kept], blocked: this.walk.now() };
  }

  private backTo({ items, kept, blocked }: ReturnType<Site["now"]>) {
    this.items.splice(0, Infinity, ...items);
    this.kept.splice(0, Infinity, ...kept);
    this.walk.backTo(blocked);
  }

  /** Whether a piece can stand there. `together` are pieces that belong to it and may come closer. */
  fits(item: Item, together: readonly Item[] = []): boolean {
    const { element, solids, base } = item;
    const { height } = this.space;
    // What hangs on a wall counts too: a toilet has no place in a shower.
    const covers = [...(base ? [base] : []), ...(element.kind === "drapery" ? [] : inTheWay(item))];
    if (this.kept.some((shape) => covers.some((own) => gapBetween(shape, own) < 0))) return false;
    if (element.kind === "rug") return this.rugFits(item);
    const margin = UP_TO_WALLS.has(element.kind) ? 0 : element.wall ? 0.016 : OFF_WALL;
    const own = element.wall;
    const drapery = element.kind === "drapery";
    for (const { shape, low, high } of solids) {
      if (high > height + 0.001 || !isWithin(this.space, this.sides, shape, margin, own)) return false;
      // People walk over a mat, but the leaf of a door would catch on it.
      if (high <= 0.03 && base && this.doorways.some(({ swing }) => swing.length > 0 && gapBetween(base, swing) < 0)) return false;
      if (low < DOOR_HEAD && high > 0.03 && [...this.doorways, ...this.nextDoor].some(({ id, floor }) => floor.length > 0 && gapBetween(shape, floor) < (drapery && this.isGlass(id) ? -0.2 : 0))) return false;
      if (!drapery && this.strips.some(({ hole, shape: strip }) => high > hole.low + 0.001 && low < hole.high && gapBetween(shape, strip) < 0)) return false;
      if (!drapery && this.casings.some(({ hole, shape: casing }) => high > hole.low - CASING && low < hole.high + CASING && gapBetween(shape, casing) < 0)) return false;
      for (const other of [...this.items, ...this.beside]) {
        if (other === item.on || together.includes(other)) continue;
        for (const solid of other.solids) if (solid.low < high - 0.002 && solid.high > low + 0.002 && gapBetween(shape, solid.shape) < BETWEEN) return false;
      }
    }
    if (drapery && this.items.some((other) => other.element.kind === "rug" && gapBetween(solids[0].shape, other.base!) < 0)) return false;
    if (item.on && !this.onHolder(item, item.on)) return false;
    return !base || [...this.items, ...together].every((other) => other.element.kind !== "rug" || standsWell(base, other.base!));
  }

  private isGlass(id: string) {
    return this.holes.some((hole) => hole.id === id && hole.window);
  }

  private onHolder(item: Item, holder: Item) {
    const [{ shape }] = item.solids;
    return holder.solids.some((solid) => shape.every((p) => gapBetween([p, [p[0] + 1e-4, p[1]]], solid.shape) < 0));
  }

  private rugFits({ base }: Item) {
    const all = [...this.items, ...this.beside];
    if (this.doorways.some(({ swing }) => swing.length > 0 && gapBetween(base!, swing) < 0) || this.hems.some((hem) => gapBetween(base!, hem) < 0)) return false;
    return isWithin(this.space, this.sides, base!, 0.02) && all.every((other) => !other.base || (other.element.kind === "rug" ? gapBetween(base!, other.base) > 0.1 : standsWell(other.base, base!)));
  }

  /** Puts pieces in the room if all of them fit and people still get everywhere. They may stand as close to each other as they were given. */
  add(...items: Item[]): boolean {
    if (!items.every((item) => this.fits(item, items))) return false;
    const shapes = items.flatMap(inTheWay);
    const mains = [...this.items, ...items].filter(({ main }) => main).flatMap((item) => inTheWay(item).slice(0, 1));
    if ((shapes.length > 0 || mains.length > 0) && !this.walk.allows(shapes, this.ways, mains)) return false;
    this.walk.block(shapes);
    this.items.push(...items);
    return true;
  }

  /** The first of these that can be there. */
  first(choices: Iterable<Item | Item[]>): Item[] | null {
    for (const choice of choices) {
      const items = Array.isArray(choice) ? choice : [choice];
      if (this.add(...items)) return items;
    }
    return null;
  }

  /** Stretches of a wall that are free between two heights, so deep into the room, from left to right. What people should see doesn't hang where an open door covers it. */
  stretches(face: Face, low: number, high: number, depth = 0.05, seen = false): Array<[number, number]> {
    const spot = onFace(face);
    const half = face.length / 2;
    const taken: Array<[number, number]> = this.holes.filter((hole) => hole.wall === face.id && hole.low - 0.05 < high && hole.high + CASING > low).map(({ u0, u1 }) => [u0 - CASING, u1 + CASING]);
    const across = (shape: Shape): [number, number] | null => {
      const seen = shape.map((p) => minus(p, spot.at)).map((d): Point => [dot2(d, face.right), dot2(d, face.normal)]);
      const deep = seen.map(([, v]) => v);
      if (Math.min(...deep) >= depth || Math.max(...deep) < -0.01) return null;
      const wide = seen.map(([u]) => u);
      return [Math.min(...wide), Math.max(...wide)];
    };
    const push = (shape: Shape) => {
      const span = across(shape);
      if (span) taken.push([span[0] - BETWEEN, span[1] + BETWEEN]);
    };
    for (const { hole, shape } of [...this.strips, ...this.casings]) if (hole.low < high && hole.high > low) push(shape);
    if (low < DOOR_HEAD) for (const { floor } of [...this.doorways, ...this.nextDoor]) if (floor.length > 0) push(floor);
    if (seen) for (const { wall, behind } of this.doorways) if (wall === face.id) taken.push(...behind);
    for (const { solids } of [...this.items, ...this.beside]) for (const solid of solids) if (solid.low < high && solid.high > low) push(solid.shape);
    let at = -half + OFF_WALL;
    const free: Array<[number, number]> = [];
    for (const [u0, u1] of taken.sort((one, two) => one[0] - two[0])) {
      if (u0 > at + 0.05) free.push([at, Math.min(u0, half - OFF_WALL)]);
      at = Math.max(at, u1);
    }
    if (half - OFF_WALL > at + 0.05) free.push([at, half - OFF_WALL]);
    return free.filter(([u0, u1]) => u1 - u0 > 0.05);
  }

  /** Whether a stretch of wall has a door or a window over part of it at some height. */
  holesOn(wall: string) {
    return this.holes.filter((hole) => hole.wall === wall);
  }
}

/** All feet on the rug, or all beside it. */
export const standsWell = (base: Shape, rug: Shape) => {
  if (gapBetween(base, rug) >= BESIDE_RUG) return true;
  return base.every((p) => isWellInside(rug, p));
};

function isWellInside(rug: Shape, p: Point) {
  // Shapes run the same way around, with their inside on one side of every edge.
  const middle = middleOf(rug);
  return rug.every((a, i) => {
    const b = rug[(i + 1) % rug.length];
    const [dx, dz] = minus(b, a);
    const length = Math.hypot(dx, dz);
    const side = (q: Point) => (dx * (q[1] - a[1]) - dz * (q[0] - a[0])) / length;
    return side(p) * Math.sign(side(middle)) >= ON_RUG;
  });
}

/** What people have to walk around. */
const inTheWay = ({ element, solids, on }: Item): Shape[] =>
  on || FLAT.has(element.kind) ? [] : solids.filter(({ low, high }) => low < 1.9 && high > 0.05).map(({ shape }) => shape);
