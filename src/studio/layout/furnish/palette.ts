/** One calm set of materials for a whole home, with small differences from room to room. */
import type { Item } from "./pieces";
import type { Site } from "./site";

/** Finishes by what they are for. All of them go with oak floors and warm white walls. */
export type Palette = {
  /** Bookcases, vanities and tables. */
  wood: string;
  /** Kitchens and closets. */
  cabinets: string;
  stone: string;
  metal: string;
  frame: string;
  drapery: string;
  rug: string;
  upholstery: string;
  accent: string;
};

const HOME: Palette = {
  wood: "walnut-veneer",
  cabinets: "oak-veneer",
  stone: "marble-white",
  metal: "metal-brass",
  frame: "metal-bronze",
  drapery: "linen-white",
  rug: "carpet-wool",
  upholstery: "linen-natural",
  accent: "linen-charcoal",
};

/** What bedrooms, studies and other smaller rooms change about it, one after the other. */
const TURNS: ReadonlyArray<Partial<Palette>> = [
  {},
  { rug: "wool-weave", frame: "oak-veneer", upholstery: "wool-weave", accent: "leather-cognac", wood: "oak-veneer" },
  { rug: "boucle-ivory", drapery: "linen-natural", upholstery: "boucle-ivory", accent: "wool-weave" },
  { rug: "wool-weave", frame: "metal-black", upholstery: "linen-white", accent: "wool-herringbone" },
];

const ARTS = ["art-horizon", "art-arcs", "art-ink", "art-field", "art-blocks"] as const;

/** There are few pictures, so the same one hangs as far away as it can. */
export function artFor({ spot: { at } }: Item, hung: readonly Item[]): string {
  const far = ARTS.map((art) => Math.min(Infinity, ...hung.filter(({ element }) => element.finishes.art === art).map(({ spot }) => Math.hypot(spot.at[0] - at[0], spot.at[1] - at[1]))));
  return ARTS[far.indexOf(Math.max(...far))];
}

/** `nth` counts the rooms of one kind. */
export const paletteFor = (nth: number): Palette => ({ ...HOME, ...TURNS[nth % TURNS.length] });

/** Tools that every room is furnished with. */
export type Tools = {
  site: Site;
  palette: Palette;
  /** What to show in a frame that hangs already. */
  artFor: (frame: Item) => string;
  /** Rooms that people see first get finer pieces; others lighter ones. */
  rank: "main" | "second";
};
