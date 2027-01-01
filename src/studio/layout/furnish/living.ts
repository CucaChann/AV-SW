/** Living rooms: a seating group on a rug that looks at a fireplace, a screen or a picture. */
import type { Face } from "../../scene/shell";
import { clamp, dress, hangArt, hangDrapery, hangFree, plant } from "./dressing";
import type { Tools } from "./palette";
import { HEARTH_DEPTH, model, onFace, onFloor, onWall, sizeOf, type Item } from "./pieces";
import { from, rectangle, type Spot } from "./shapes";
import type { Site } from "./site";
import { storage } from "./storage";

export type Focus = "fireplace" | "screen" | "art";

/** Sofa to coffee table: close enough to reach a glass, far enough for knees. */
const REACH = 0.42;
/** Behind a sofa that stands free, for people to pass. */
const BEHIND = 0.95;
/** From the front of a sofa to the wall it looks at. */
const VIEW = 2.9;

/** How the seats stand: a sofa that faces the wall, two that face each other, or a sofa across from two chairs. */
type Way = "facing" | "pair" | "opposite";

type Group = {
  way: Way;
  sofa: string;
  table: string;
  chair: string;
  chairs: 0 | 1 | 2;
  /** How much better this is than the smallest one. */
  worth: number;
};

const [WIDE, LEATHER, SMALL] = ["sofa-boucle-modular", "sofa-oak-leather", "sofa-tufted-leather"];
const [ROUND, LONG] = ["coffee-table-marble-round", "coffee-table-stone-oak"];
const [OAK, BARREL] = ["armchair-oak-leather", "armchair-boucle-barrel"];

const GROUPS: readonly Group[] = [
  { way: "pair", sofa: WIDE, table: ROUND, chair: OAK, chairs: 2, worth: 12.4 },
  { way: "facing", sofa: WIDE, table: ROUND, chair: OAK, chairs: 2, worth: 11 },
  { way: "pair", sofa: WIDE, table: ROUND, chair: OAK, chairs: 0, worth: 10.6 },
  { way: "facing", sofa: LEATHER, table: LONG, chair: BARREL, chairs: 2, worth: 10 },
  { way: "opposite", sofa: WIDE, table: ROUND, chair: OAK, chairs: 2, worth: 9.8 },
  { way: "opposite", sofa: LEATHER, table: LONG, chair: BARREL, chairs: 2, worth: 9 },
  { way: "facing", sofa: WIDE, table: ROUND, chair: OAK, chairs: 1, worth: 8.6 },
  { way: "pair", sofa: LEATHER, table: LONG, chair: BARREL, chairs: 0, worth: 8.8 },
  { way: "pair", sofa: SMALL, table: LONG, chair: BARREL, chairs: 0, worth: 6.4 },
  { way: "facing", sofa: LEATHER, table: LONG, chair: BARREL, chairs: 1, worth: 8 },
  { way: "facing", sofa: WIDE, table: LONG, chair: BARREL, chairs: 0, worth: 7 },
  { way: "facing", sofa: LEATHER, table: LONG, chair: BARREL, chairs: 0, worth: 6.2 },
  { way: "facing", sofa: SMALL, table: LONG, chair: BARREL, chairs: 0, worth: 4.6 },
  { way: "facing", sofa: SMALL, table: "side-table-marble-round", chair: BARREL, chairs: 0, worth: 3 },
];

/** From the front of a sofa back to its feet. */
const FRONT_FEET: Record<string, number> = { [WIDE]: 0.118, [LEATHER]: 0.007, [SMALL]: 0.03 };

type Seating = { sofas: Item[]; /** Everything else in the group. */ rest: () => Item[] };

type Cloth = { rug: string; edge: string };

const rugAt = (spot: Spot, x: number, near: number, far: number, { rug, edge }: Cloth) =>
  onFloor("rug", "Rug", from(spot, 0, (near + far) / 2), { params: { width: x * 2, depth: far - near }, finishes: { pile: rug, trim: edge } });

const mainly = (item: Item): Item => ({ ...item, main: true });

/** One sofa that looks at the wall, `d` from it, with chairs on both sides of the table. */
function facing(focus: Spot, { sofa, table, chair, chairs }: Group, d: number, whole: boolean, side: 1 | -1, cloth: Cloth): Seating {
  const [s, t, c] = [sizeOf(sofa), sizeOf(table), sizeOf(chair)];
  const z = d - s.depth / 2 - REACH - t.depth / 2;
  const x = t.width / 2 + 0.4 + c.width / 2;
  const sides = chairs === 2 ? [-1, 1] : chairs === 1 ? [side] : [];
  const near = Math.min(z - t.depth / 2 - 0.4, chairs ? z - 0.22 - c.depth / 2 - 0.12 : Infinity);
  // Everything stands on a large rug; a small one lies in front of the sofa, its edge just under it.
  const far = whole ? d + s.depth / 2 + 0.04 : d - s.depth / 2 + FRONT_FEET[sofa] - 0.05;
  const half = Math.max(whole ? s.width / 2 + 0.2 : s.width / 2 - 0.05, chairs ? x + c.depth / 2 + 0.12 : 0);
  return {
    sofas: [mainly(model(sofa, "Sofa", from(focus, 0, d, 180)))],
    rest: () => [
      rugAt(focus, half, near, far, cloth),
      model(table, "Coffee table", from(focus, 0, z, 180)),
      ...sides.map((to) => model(chair, "Armchair", from(focus, to * x, z - 0.22, to < 0 ? 68 : -68))),
    ],
  };
}

/** Two sofas that look at each other, or a sofa and two chairs, with the wall at one end of the table. */
function acrossFrom(focus: Spot, { way, sofa, table, chair, chairs }: Group, near: number, side: 1 | -1, cloth: Cloth): Seating {
  const [s, t, c] = [sizeOf(sofa), sizeOf(table), sizeOf(chair)];
  const pair = way === "pair";
  const long = t.width > t.depth + 0.1;
  // A long table lies along the sofas.
  const [tx, tz] = long ? [t.depth, t.width] : [t.width, t.depth];
  const z = near + s.width / 2;
  const x = tx / 2 + REACH + s.depth / 2;
  const sofas = (pair ? [-1, 1] : [side]).map((to) => mainly(model(sofa, pair ? (to < 0 ? "Sofa, left" : "Sofa, right") : "Sofa", from(focus, to * x, z, to < 0 ? 90 : -90))));
  const ends = pair && chairs > 0 ? z + Math.max(tz / 2 + 0.5, s.width / 2 - 0.1) + c.depth / 2 : 0;
  const cx = tx / 2 + 0.5 + c.depth / 2;
  const seats = () => {
    if (!pair) return [-1, 1].map((to) => model(chair, "Armchair", from(focus, -side * cx, z + to * (c.width / 2 + 0.16), side < 0 ? -90 + to * 7 : 90 - to * 7)));
    return ends ? [-1, 1].map((to) => model(chair, "Armchair", from(focus, to * (c.width / 2 + 0.12), ends, to < 0 ? 172 : -172))) : [];
  };
  const [front, back] = [near - 0.12, ends ? ends + c.depth / 2 + 0.12 : z + s.width / 2 + 0.12];
  return { sofas, rest: () => [rugAt(focus, x + s.depth / 2 + 0.1, front, back, cloth), model(table, "Coffee table", from(focus, 0, z, long ? 90 : 0)), ...seats()] };
}

/** A place on a wall to look at, with what goes there. */
type Look = { face: Face; u: number; kind: Focus | "view"; items: Item[]; /** How far that reaches into the room. */ deep: number; worth: number };

const SCREENS = [83, 77, 65, 55];
const INCH = 0.0254;
/** Height of a hearth: low enough to sit on. */
const HEARTH = 0.32;

/** A fireplace wall that stands free in a room gets the fireplace on its whole width. */
const standsFree = ({ length, turns }: Face) => length >= 1.2 && length < 3.4 && turns.every((turn) => turn !== null && turn < 0);

const NEEDS: Record<Focus, { deep: number; wide: number }> = { fireplace: { deep: 0.4 + HEARTH_DEPTH, wide: 1.5 }, screen: { deep: 0.56, wide: 1.6 }, art: { deep: 0.06, wide: 1.1 } };

function lookAt({ site, palette }: Tools, face: Face, u: number, wide: number, kind: Focus): Look | null {
  if (kind === "fireplace") {
    const free = standsFree(face);
    const width = free ? face.length - 0.04 : clamp(wide - 0.3, NEEDS.fireplace.wide, 2.4);
    const depth = free ? 0.22 : 0.4;
    const item = onWall("fireplace", "Fireplace", face, u, {
      params: { width, height: 4.5, depth, openingWidth: clamp(width * 0.6, 0.7, 1.45), openingHeight: 0.46, hearth: HEARTH },
      finishes: { surround: "limestone", hearth: "stone-black" },
    });
    return { face, u, kind, items: [item], deep: depth + HEARTH_DEPTH, worth: 3 + Math.min(1.5, wide * 0.3) + (free ? 6.5 : 0) };
  }
  if (kind === "screen") {
    const diagonal = SCREENS.find((size) => size * INCH * 0.88 < wide - 0.3);
    if (!diagonal) return null;
    const low = sizeOf("sideboard-slatted-walnut");
    const stand = wide >= low.width + 0.05 ? [model("sideboard-slatted-walnut", "Media console", from(onFace(face, u), 0, low.depth / 2 + 0.03))] : [];
    const height = diagonal * INCH * 0.49;
    return { face, u, kind, items: [onWall("display", "TV", face, u, { params: { diagonal } }, clamp(1.22 - height / 2, 0.8, 1.1)), ...stand], deep: 0.55, worth: 3 + Math.min(1.2, wide * 0.25) + stand.length * 0.6 };
  }
  const width = clamp(wide * 0.5, 0.8, 1.9);
  const art = onWall("art", "Art", face, u, { params: { width, height: width * 0.72 }, finishes: { art: "art-horizon", frame: palette.frame } }, 1.52 - width * 0.36);
  return { face, u, kind, items: [art], deep: 0.1, worth: Math.min(1.5, wide * 0.4) };
}

/** Places in a stretch of a wall: its middle, the middle of the wall, and some to both sides. */
function placesIn(u0: number, u1: number, wide: number): number[] {
  const middle = (u0 + u1) / 2;
  const reach = (u1 - u0 - wide) / 2;
  if (reach < 0) return [];
  const own = Math.abs(middle) > 0.05 && Math.abs(middle) < reach ? [0] : [];
  const steps = Math.min(3, Math.floor(reach / 0.3));
  return [middle, ...own, ...Array.from({ length: steps }, (_, i) => ((i + 1) * reach) / steps).flatMap((by) => [middle - by, middle + by])];
}

/** Large windows, for a room with too little wall to look at. */
const views = ({ site }: Tools): Look[] =>
  site.holes.filter(({ window, u0, u1 }) => window && u1 - u0 > 1.5).map(({ wall, u0, u1 }) => ({ face: site.face(wall), u: (u0 + u1) / 2, kind: "view", items: [], deep: 0.3, worth: -1 }));

/** Everything the seats could look at. */
function looks(tools: Tools, focus: Focus): Look[] {
  const { site } = tools;
  const kinds = focus === "art" ? (["art"] as const) : ([focus, "art"] as const);
  const walls = site.space.faces.flatMap((face) =>
    kinds.flatMap((kind) => {
      const { deep, wide } = NEEDS[kind];
      return site.stretches(face, 0.02, 2.3, deep).flatMap(([u0, u1]) =>
        placesIn(u0, u1, wide).flatMap((u) => {
          const look = lookAt(tools, face, u, 2 * Math.min(u - u0, u1 - u), kind);
          return look ? [{ ...look, worth: look.worth + (Math.abs(u) < 0.05 ? 0.4 : 0) }] : [];
        }),
      );
    }),
  );
  return [...walls, ...views(tools)];
}

type Try = { look: Look; group: Group; make: () => Seating; score: number };

function triesFor(tools: Tools, focus: Focus, most: number): Try[] {
  const { site, palette } = tools;
  const cloth = { rug: palette.rug, edge: palette.upholstery };
  return looks(tools, focus).flatMap((look) => {
    const spot = onFace(look.face, look.u);
    const depth = site.ahead(from(spot, 0, 0.02));
    // Even on both sides of the middle, a group looks at home.
    const [left, right] = [-90, 90].map((turn) => site.ahead(from(spot, 0, Math.min(depth * 0.5, 2.4), turn)));
    const even = Math.min(1.6, Math.abs(left - right) * 0.35);
    return GROUPS.filter(({ worth }) => worth <= most).flatMap((group): Try[] => {
      const s = sizeOf(group.sofa);
      const score = look.worth + group.worth - even;
      if (group.way !== "facing") {
        const sides = group.way === "pair" ? ([1] as const) : ([1, -1] as const);
        return [0.95, 0.65, 0.4, 1.3].flatMap((gap, i) => {
          const near = look.deep + gap;
          return near + s.width > depth - 0.1 ? [] : sides.map((side) => ({ look, group, make: () => acrossFrom(spot, group, near, side, cloth), score: score - i * 0.3 }));
        });
      }
      const against = depth - s.depth / 2 - 0.05;
      const distances = [against, ...[0, -0.4, 0.5, -0.8].map((more) => VIEW + more + s.depth / 2)];
      return distances.flatMap((d) => {
        const view = d - s.depth / 2;
        if ((d !== against && depth - d - s.depth / 2 < BEHIND) || view < look.deep + 1.25) return [];
        const fit = Math.abs(view - VIEW) * (view < VIEW ? 1.4 : 0.8);
        return [true, false].flatMap((whole) =>
          (group.chairs === 1 ? ([1, -1] as const) : ([1] as const)).map((side) => ({ look, group, make: () => facing(spot, group, d, whole, side, cloth), score: score - fit - (whole ? 0 : 0.7) + (d === against ? 0.6 : 0) })),
        );
      });
    });
  });
}

/** Looking for ways through a room is slow. Every group gets its own tries, so that a small one is found where no large one can be. */
const MOST_CHECKS = 3;

/** Tries the best ways to seat people first. Null when not even two of them fit. */
function seat(tools: Tools, focus: Focus, most: number): { look: Look; seats: Item[]; worth: number } | null {
  const { site } = tools;
  const checks = new Map<Group, number>();
  for (const { look, group, make } of triesFor(tools, focus, most).sort((one, two) => two.score - one.score)) {
    const tried = checks.get(group) ?? 0;
    if (tried >= MOST_CHECKS) continue;
    const { sofas, rest } = make();
    if (!sofas.every((sofa) => site.fits(sofa))) continue;
    const seats = [...sofas, ...rest()];
    const all = [...seats, ...look.items];
    if (!all.every((item) => site.fits(item, all))) continue;
    if (site.add(...look.items, ...seats)) return { look, seats, worth: group.worth };
    checks.set(group, tried + 1);
  }
  return null;
}

/** Tables at both ends of a sofa. They stay empty, for lamps. */
function endTables(site: Site, sofas: readonly Item[]) {
  const t = sizeOf("side-table-marble-round");
  for (const sofa of sofas) {
    const half = sizeOf(sofa.element.modelId!).width / 2;
    for (const side of [-1, 1]) site.add(model("side-table-marble-round", "Side table", from(sofa.spot, side * (half + 0.05 + t.width / 2), -0.08)));
  }
}

/** Bookcases left and right of a fireplace, the same on both sides. */
function flank({ site, palette }: Tools, { face, u, items }: Look) {
  const half = items[0].element.params.width / 2;
  const around = site.stretches(face, 0.02, 2.3, 0.45);
  const [left, right] = [-1, 1].map((side) => around.find(([u0, u1]) => (side < 0 ? Math.abs(u1 - (u - half)) < 0.12 : Math.abs(u0 - (u + half)) < 0.12)));
  if (!left || !right) return false;
  const wide = Math.min(left[1] - left[0], right[1] - right[0], 2.4) - 0.03;
  if (wide < 0.8) return false;
  const shelf = (side: 1 | -1) =>
    onWall("bookcase", side < 0 ? "Bookcase, left" : "Bookcase, right", face, u + side * (half + 0.03 + wide / 2), {
      params: { width: wide, height: Math.min(2.5, site.space.height - 0.25), depth: 0.34, bays: Math.max(1, Math.round(wide / 1.1)), shelves: 3, base: 0.56 },
      finishes: { body: palette.wood, back: palette.wood },
    });
  return site.add(shelf(-1), shelf(1));
}

/** Furnishes a room, or what is left of it, for sitting together, with a group worth up to `most`. Returns how well that went, 0 where nobody can sit. */
export function furnishLiving(tools: Tools, focus: Focus, most = Infinity): number {
  const { site } = tools;
  const found = seat(tools, focus, most);
  if (!found) return seatTwo(tools) ? 2 : 0;
  const { look, seats, worth } = found;
  endTables(site, seats.filter(({ main }) => main));
  if (look.kind === "fireplace") {
    const { width, depth } = look.items[0].element.params;
    hangArt(tools, look.face, look.u, width * 0.62, 1.12, depth + 0.001);
    flank(tools, look);
  } else if (look.kind === "art") look.items[0].element.finishes.art = tools.artFor(look.items[0]);
  const table = seats.find(({ element }) => element.name === "Coffee table")!;
  const { width, height, depth } = sizeOf(table.element.modelId!);
  dress(tools, table, height, width * 0.8, depth * 0.8, width < 0.6 ? "small" : "low");
  return worth;
}

/** Drapery, storage, plants and art, once everything has its place. */
export function finishLiving(tools: Tools) {
  const { site } = tools;
  hangDrapery(tools);
  const fire = site.items.some(({ element: { kind } }) => kind === "fireplace");
  storage(tools, fire ? ["sideboard", "bookcase"] : ["bookcase", "sideboard"]);
  plant(tools);
  hangFree(tools, 2);
}

/** From one pair of chairs to other seats: closer together they look like a waiting room. */
const APART = 3.2;

/** Two armchairs and a table between them, for a small room or a corner. */
export function seatTwo(tools: Tools): boolean {
  const { site } = tools;
  const c = sizeOf(BARREL);
  const seats = site.items.filter(({ element }) => /^(Armchair|Sofa)/.test(element.name)).map(({ spot }) => spot.at);
  for (const face of [...site.space.faces].sort((one, two) => two.length - one.length)) {
    // Close to the wall, or away from a window that they would stand in front of.
    for (const [off, [u0, u1]] of [0, 0.62].flatMap((away) => site.stretches(face, 0.02, away ? 0.05 : 0.6, 1.1).map((free) => [away, free] as const))) {
      if (u1 - u0 < 2.3) continue;
      const spot = from(onFace(face, (u0 + u1) / 2), 0, off);
      if (seats.some(([x, z]) => Math.hypot(x - spot.at[0], z - spot.at[1]) < APART) || !site.isOpen(rectangle(spot, -1.15, 1.15, 0.05, 1.9))) continue;
      const chairs = [-1, 1].map((side) => mainly(model(BARREL, "Armchair", from(spot, side * 0.76, c.depth / 2 + 0.2, side < 0 ? 18 : -18))));
      if (site.add(...chairs, model("side-table-marble-round", "Side table", from(spot, 0, 0.42)))) return true;
    }
  }
  return false;
}
