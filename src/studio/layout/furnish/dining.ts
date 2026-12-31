/** Tables with chairs, for any size of room: ten people, or two at breakfast. */
import { boundsOf, roomiestPoint } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { dress } from "./dressing";
import type { Tools } from "./palette";
import { model, onFloor, sizeOf, type Item } from "./pieces";
import { from, rectangle, turnOf, type Spot } from "./shapes";
import type { Site } from "./site";

type Table = {
  /** A model, or a table of any size where there is none. */
  id?: string;
  width: number;
  depth: number;
  round?: boolean;
  chair: string;
  /** On each long side, and at both ends. */
  sides: number;
  ends?: boolean;
  /** Around a round table. */
  around?: number;
};

const [BARREL, TUFTED] = ["dining-chair-barrel", "dining-chair-tufted"];
const TABLES: readonly Table[] = [
  { width: 3, depth: 1.1, chair: BARREL, sides: 4, ends: true },
  { width: 2.5, depth: 1.05, chair: BARREL, sides: 3, ends: true },
  { id: "dining-table-stone-oak", width: 2.235, depth: 1.032, chair: BARREL, sides: 3 },
  { width: 1.75, depth: 0.95, chair: BARREL, sides: 2, ends: true },
  { width: 2, depth: 0.95, chair: BARREL, sides: 3 },
  { id: "dining-table-marble-round", width: 1.4, depth: 1.4, round: true, chair: BARREL, sides: 0, around: 4 },
  { width: 1.4, depth: 0.85, chair: BARREL, sides: 2 },
  { width: 0.95, depth: 0.95, round: true, chair: TUFTED, sides: 0, around: 3 },
  { width: 0.8, depth: 0.8, round: true, chair: TUFTED, sides: 0, around: 2 },
];

/** From the edge of the table to the front of a chair that is pulled out a little. */
const PULLED_OUT = 0.02;

function chairsOf({ width, depth, chair, sides, ends, around }: Table, spot: Spot): Item[] {
  const c = sizeOf(chair);
  const out = PULLED_OUT + c.depth / 2;
  const at = (x: number, z: number, turn: number) => model(chair, "Dining chair", from(spot, x, z, turn));
  if (around) {
    return Array.from({ length: around }, (_, i) => {
      const angle = ((i + 0.5) * 2 * Math.PI) / around;
      const [x, z] = [Math.sin(angle), Math.cos(angle)];
      return at(x * (width / 2 + out), z * (width / 2 + out), turnOf([-x, -z]));
    });
  }
  const pitch = Math.min(0.72, (width - 0.24) / sides);
  const long = [-1, 1].flatMap((side) => Array.from({ length: sides }, (_, i) => at((i - (sides - 1) / 2) * pitch, side * (depth / 2 + out), side < 0 ? 0 : 180)));
  return ends ? [...long, at(-width / 2 - out, 0, 90), at(width / 2 + out, 0, -90)] : long;
}

function tableAt({ id, width, depth, round }: Table, { palette }: Tools, spot: Spot): Item {
  if (id) return { ...model(id, "Dining table", spot), main: true };
  return { ...onFloor("table", "Dining table", spot, { params: { shape: round ? 1 : 0, width, depth, height: 0.75 }, finishes: { top: palette.wood, base: palette.wood } }), main: true };
}

/** A grid of places over the whole room. */
function placesFor({ space }: Site): Point[] {
  const { left, top, right, bottom } = boundsOf(space.outline);
  const step = Math.max(0.25, Math.sqrt(((right - left) * (bottom - top)) / 260));
  const { point: middle } = roomiestPoint(space.outline, space.holes);
  // In step with the middle of the room, so that a table can stand exactly there.
  const line = (low: number, high: number, at: number) => Array.from({ length: Math.floor((high - low) / step) }, (_, i) => at + (i - Math.floor((at - low) / step)) * step).filter((n) => n > low && n < high);
  return line(left, right, middle[0]).flatMap((x) => line(top, bottom, middle[1]).map((z): Point => [x, z]));
}

/** Behind chairs: for people to sit down, or to walk past as well. */
const [BEHIND, PASS_BEHIND] = [0.5, 0.8];

/** How a table stands between walls: in the middle of two of them is best. */
function comfort(site: Site, spot: Spot) {
  const has = [0, 90, 180, 270].map((turn) => Math.min(4, site.ahead(from(spot, 0, 0, turn))));
  return Math.abs(has[0] - has[2]) + Math.abs(has[1] - has[3]);
}

type DiningOptions = { /** Seats at most. */ seats?: number; /** A smaller table isn't worth it. */ least?: number; rug?: boolean; /** Whether the room is for sitting as well. */ shared?: boolean };

/** The largest table that people can sit down at. */
export function furnishDining(tools: Tools, { seats = 10, least = 2, rug = true, shared = false }: DiningOptions = {}): Item | null {
  const { site, palette } = tools;
  const places = placesFor(site);
  const turns = [...new Set(site.space.faces.filter(({ length }) => length > 1).map(({ normal }) => Math.round(turnOf(normal) % 180)))].slice(0, 4);
  for (const table of TABLES) {
    const count = table.around ?? table.sides * 2 + (table.ends ? 2 : 0);
    if (count > seats || count < least) continue;
    const seat = PULLED_OUT + sizeOf(table.chair).depth + (shared ? PASS_BEHIND : BEHIND);
    const [x, z] = [table.width / 2 + (table.ends || table.around ? seat : shared ? PASS_BEHIND : 0.45), table.depth / 2 + seat];
    const spots = places
      .flatMap((at) => turns.map((turn): Spot => ({ at, turn })))
      .filter((spot) => site.isOpen(rectangle(spot, -x, x, -z, z)))
      .map((spot) => ({ spot, off: comfort(site, spot) }))
      .sort((one, two) => one.off - two.off);
    let checks = 0;
    for (const { spot } of spots) {
      const top = tableAt(table, tools, spot);
      if (!site.fits(top)) continue;
      const set = [top, ...chairsOf(table, spot)];
      if (!set.every((item) => site.fits(item, set))) continue;
      if (++checks > 6) break;
      const wide = (table.sides && !table.ends ? table.width + 0.6 : table.width + 1.5);
      const mat = onFloor("rug", "Rug", spot, { params: { width: wide, depth: table.depth + 1.5 }, finishes: { pile: palette.rug, trim: palette.upholstery } });
      if (!(rug && site.add(...set, mat)) && !site.add(...set)) continue;
      dress(tools, top, table.id ? sizeOf(table.id).height : 0.75, table.width, table.depth, table.width > 1.7 ? "center" : "round");
      return top;
    }
  }
  return null;
}
