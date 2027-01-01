/** Bedrooms: the bed against the best wall, with a nightstand on each side and a rug under it. */
import { dot2, minus } from "../../plan/geometry";
import type { Face } from "../../scene/shell";
import { hangAbove, hangDrapery, hangFree, plant } from "./dressing";
import type { Tools } from "./palette";
import { model, onFace, onFloor, onWall, sizeOf, type Item } from "./pieces";
import { from, middleOf, type Spot } from "./shapes";
import type { Site } from "./site";
import { furnishLiving, seatTwo } from "./living";
import { addBookcase, addSideboard } from "./storage";

type Bed = {
  /** Mattress, metres. */
  size: number;
  /** A headboard with nightstands on it, or a bed between two nightstands: a model, one with a plain headboard, or without any. */
  way: "panel" | "model" | "plain" | "bare";
  /** Wall that all of it needs. */
  wide: number;
  worth: number;
};

const BEDS: readonly Bed[] = [
  { size: 1.93, way: "panel", wide: 3.9, worth: 9 },
  { size: 1.93, way: "panel", wide: 3.4, worth: 8.6 },
  { size: 1.93, way: "model", wide: 3.35, worth: 7.8 },
  { size: 1.52, way: "panel", wide: 2.96, worth: 7 },
  { size: 1.52, way: "plain", wide: 2.8, worth: 6.6 },
  { size: 1.52, way: "panel", wide: 2.46, worth: 5.8 },
  { size: 1.52, way: "plain", wide: 2.35, worth: 4.6 },
  { size: 0.97, way: "plain", wide: 2.2, worth: 4 },
  { size: 0.97, way: "plain", wide: 1.9, worth: 3.4 },
  { size: 0.97, way: "plain", wide: 1.32, worth: 2.6 },
  { size: 0.97, way: "bare", wide: 1.32, worth: 1.6 },
];

/** From the wall to the bed, behind it the headboard. */
const OFF = 0.13;
const LONG = 2.3;
const NIGHTSTAND = "nightstand-walnut";
/** Seats at the foot of a bed, and where they start. */
const BENCH = "ottoman-leather";
const FOOT = OFF + 2.26;
/** A small rug beside a bed, in front of the nightstand; the second width is for narrow rooms. */
const RUNNER = { widths: [0.7, 0.5], depth: 1.5, from: 0.72 };
/** From this size on, square metres, there is a bench, and from the second on two chairs to sit in. */
const ROOMY = 18;
const LARGE = 30;
/** This large, it has a sofa and chairs of its own: one of the smaller groups. */
const SUITE = 45;
const SUITE_GROUP = 8;

/** `off` is how far from the wall it stands, for one that is whole from behind. */
function bedOnly({ palette }: Tools, face: Face, u: number, { size, way }: Bed, off = 0): Item {
  if (way === "model") return { ...model("bed-upholstered", "Bed", from(onFace(face, u), 0, off + sizeOf("bed-upholstered").depth / 2 + 0.03)), main: true };
  return { ...onWall("bed", "Bed", face, u, { params: { size, offset: way === "bare" ? 0.03 : OFF }, finishes: { frame: palette.upholstery, bedding: "linen-white", accent: palette.accent } }), main: true };
}

/** One or two seats in a row at the foot of a bed that stands at a wall. */
function bench(wall: Spot, count: number): Item[] {
  const { width, depth } = sizeOf(BENCH);
  return Array.from({ length: count }, (_, i) => model(BENCH, "Bench", from(wall, (i - (count - 1) / 2) * (width + 0.03), FOOT + depth / 2)));
}

/** Everything that belongs to a bed, first with a wide rug under it, then with a smaller one or a runner on each side. */
function bedAt(tools: Tools, face: Face, u: number, it: Bed, off = 0): Item[][] {
  const { site, palette, rank } = tools;
  const { size, way, wide } = it;
  const wall = from(onFace(face, u), 0, off);
  const bed = bedOnly(tools, face, u, it, off);
  const night = sizeOf(NIGHTSTAND);
  const half = way === "model" ? sizeOf("bed-upholstered").width / 2 : size / 2 + 0.14;
  const spare = wide - half * 2;
  const sides = way === "panel" ? [] : spare > night.width * 2 + 0.2 ? [-1, 1] : spare > night.width + 0.05 ? [1] : [];
  const stands = sides.map((side) => model(NIGHTSTAND, "Nightstand", from(wall, side * (half + 0.09 + night.width / 2), night.depth / 2 + 0.045)));
  const board =
    way === "model" || way === "bare"
      ? []
      : [
          onWall("headboard", "Headboard", face, u, {
            params: { width: way === "panel" ? wide : size + 0.2, height: rank === "main" ? 1.32 : 1.15, bed: size, nightstands: way === "panel" ? 1 : 0, offset: 0.0145 },
            finishes: { fabric: palette.upholstery, wood: palette.wood },
          }),
        ];
  const finishes = { pile: palette.rug, trim: palette.upholstery };
  const rug = (width: number, depth: number) => onFloor("rug", "Rug", from(wall, 0, 0.025 + depth / 2), { params: { width, depth }, finishes });
  const runner = (side: number, width: number) => onFloor("rug", "Bedside rug", from(wall, side * (half + width / 2 - 0.02), RUNNER.from + RUNNER.depth / 2), { params: { width, depth: RUNNER.depth }, finishes });
  // Nightstands are on it with all their feet, or don't touch the floor.
  const broad = way === "panel" ? Math.min(wide - 0.1, half * 2 + 1.1) : half * 2 + 1.36;
  const under = size < 1 || sides.length === 1 ? [] : [[rug(broad, 2.85)], [rug(broad, 2.4)], ...(way === "panel" ? [[rug(half * 2 + 0.7, 2.85)], [rug(half * 2 + 0.7, 2.4)]] : [])];
  const beside = [[-1, 1], [-1], [1]].flatMap((ends) => RUNNER.widths.map((width) => ends.map((side) => runner(side, width))));
  const rugs = [...under, ...beside];
  const set = [bed, ...board, ...stands];
  // A rug that is deep enough for a bench at the foot as well.
  const deep = FOOT + sizeOf(BENCH).depth + 0.15;
  const roomy = size > 1 && site.space.size > ROOMY ? [2, 1].map((count) => [...set, rug(broad, deep), ...bench(wall, count)]) : [];
  return [...roomy, ...rugs.map((some) => [...set, ...some]), set];
}

/** Where a bed likes to be: opposite the door or in view of it, with no window over it, in the middle of its wall. */
function comfort(site: Site, face: Face, u: number, { wide }: Bed) {
  const wall = onFace(face, u);
  const middle = from(wall, 0, 1.2).at;
  const doors = site.doorways.filter(({ floor }) => floor.length > 0);
  const [left, right] = [-90, 90].map((turn) => site.ahead(from(wall, 0, 1.2, turn)));
  const behind = site.holesOn(face.id).some((hole) => hole.u0 < u + wide / 2 && hole.u1 > u - wide / 2);
  const seen = doors.map(({ floor, wall: own }) => {
    const door = site.face(own);
    const to = minus(middle, middleOf(floor));
    // Far from the door, but not beside it on the same wall.
    return (own === face.id ? -1.6 : dot2(to, door.normal) > 0.8 ? 0.6 : 0) + Math.min(1.4, Math.hypot(...to) * 0.35);
  });
  return (seen.length ? Math.min(...seen) : 0) - (behind ? 2 : 0) - Math.min(1.5, Math.abs(left - right) * 0.3) + Math.min(0.8, (site.ahead(from(wall, 0, 0.02)) - LONG) * 0.4);
}

/** Places along a stretch of wall for something this wide: the middle of the stretch and of the wall, and every hand's breadth. */
function along(u0: number, u1: number, wide: number): number[] {
  const reach = (u1 - u0 - wide) / 2;
  if (reach < 0) return [];
  const middle = (u0 + u1) / 2;
  const steps = Math.min(8, Math.floor(reach / 0.1));
  return [middle, ...(Math.abs(middle) < reach ? [0] : []), ...Array.from({ length: steps }, (_, i) => ((i + 1) * reach) / steps).flatMap((by) => [middle - by, middle + by])];
}

/** Looking for ways through a room is slow. Every size of bed gets its own tries, so that a small one is found where no large one can be. */
const MOST_CHECKS = 4;

type Placed = { face: Face; u: number; bed: Bed; /** From the wall to its head. */ off: number; items: Item[] };

function placeBed(tools: Tools, largest: number): Placed | null {
  const { site } = tools;
  const places = BEDS.filter(({ size }) => size <= largest).flatMap((bed) =>
    site.space.faces.flatMap((face) => site.stretches(face, 0.02, 1.35, 0.4).flatMap(([u0, u1]) => along(u0, u1, bed.wide).map((u) => ({ face, u, bed, score: bed.worth + (tools.rank === "second" && bed.way === "model" ? 1.5 : 0) + comfort(site, face, u, bed) })))),
  );
  const checks = new Map<Bed, number>();
  for (const { face, u, bed } of places.sort((one, two) => two.score - one.score)) {
    const tried = checks.get(bed) ?? 0;
    if (tried >= MOST_CHECKS || !site.fits(bedOnly(tools, face, u, bed))) continue;
    const items = bedAt(tools, face, u, bed).find((set) => set.every((item) => site.fits(item, set)));
    if (!items) continue;
    if (site.add(...items)) return { face, u, bed, off: 0, items };
    checks.set(bed, tried + 1);
  }
  return null;
}

/** Beds that can stand in the middle of a room, with nightstands and without. */
const FREE: readonly Bed[] = [{ size: 1.93, way: "model", wide: 3.35, worth: 7.8 }, { size: 1.93, way: "model", wide: 2.2, worth: 5 }];
/** Behind the head of such a bed, for people to pass and to open a glass door. */
const PAST_HEAD = [0.95, 1.4];

/** Where doors and glass take up all walls: a bed that stands free, and looks as far as it can. */
function placeFree(tools: Tools): Placed | null {
  const { site } = tools;
  const places = site.space.faces
    .filter(({ length }) => length > 2.4)
    .flatMap((face) => PAST_HEAD.flatMap((off) => along(-face.length / 2, face.length / 2, 2.4).map((u) => ({ face, u, off, score: Math.min(6, site.ahead(from(onFace(face, u), 0, 0.02))) - Math.abs(u) * 0.2 - off }))))
    .sort((one, two) => two.score - one.score);
  for (const bed of FREE) {
    let checks = 0;
    for (const { face, u, off } of places) {
      if (!site.fits(bedOnly(tools, face, u, bed, off))) continue;
      const items = bedAt(tools, face, u, bed, off).find((set) => set.every((item) => site.fits(item, set)));
      if (!items) continue;
      if (site.add(...items)) return { face, u, bed, off, items };
      if (++checks > MOST_CHECKS) break;
    }
  }
  return null;
}

/** The largest bed for the size of a room. */
const largestFor = (size: number) => (size > 15 ? 2 : size > 9.5 ? 1.6 : 1);

export function furnishBedroom(tools: Tools): boolean {
  const { site, rank } = tools;
  const largest = largestFor(site.space.size);
  const placed = placeBed(tools, largest) ?? (largest === 2 ? placeFree(tools) : null);
  if (!placed) return false;
  const { face, u, bed, off, items } = placed;
  const wall = from(onFace(face, u), 0, off);
  hangDrapery(tools);
  if (off === 0) hangAbove(tools, face, u, bed.size * 1.05, items.find(({ element: { kind } }) => kind === "headboard")?.element.params.height ?? 1.14);
  const sits = site.space.size > SUITE && furnishLiving(tools, "art", SUITE_GROUP) > 0;
  if (site.space.size > 11 && !addSideboard(tools, "Dresser") && site.space.size > LARGE) addBookcase(tools, 1.8);
  if ((rank === "main" || site.space.size > ROOMY) && !items.some(({ element }) => element.name === "Bench")) site.first([2, 1].map((count) => bench(wall, count)));
  if (!sits && rank === "main" && site.space.size > 20 && !(site.space.size > LARGE && seatTwo(tools))) readingCorner(tools);
  if (rank === "main") plant(tools);
  hangFree(tools, 1);
  return true;
}

/** A chair by the window with a place for a lamp beside it. */
function readingCorner(tools: Tools) {
  const { site } = tools;
  const chair = sizeOf("armchair-oak-leather");
  const table = sizeOf("side-table-marble-round");
  const glass = site.holes.filter(({ window }) => window).map((hole) => onFace(site.face(hole.wall), (hole.u0 + hole.u1) / 2));
  const corners = site.space.faces.flatMap((face) => (face.turns[0] !== null && Math.abs(face.turns[0]! - 90) < 30 ? [onFace(face, -face.length / 2)] : []));
  const near = (p: readonly [number, number]) => Math.min(9, ...glass.map(({ at }) => Math.hypot(at[0] - p[0], at[1] - p[1])));
  for (const corner of corners.sort((one, two) => near(one.at) - near(two.at))) {
    for (const [x, z] of [[0.95, 0.8], [0.8, 0.95], [0.85, 0.85], [1.1, 1.1]]) {
      const seat = model("armchair-oak-leather", "Armchair", from(corner, x, z, 45));
      const beside = [1, -1].map((side) => model("side-table-marble-round", "Side table", from(seat.spot, side * (chair.width / 2 + table.width / 2 + 0.08), -0.05)));
      if (site.first(beside.map((one) => [seat, one])) || site.add(seat)) return true;
    }
  }
  return seatTwo(tools);
}
