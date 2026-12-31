/**
 * Surface finishes. Each one is generic ("Warm white paint", "Walnut veneer"),
 * not a manufacturer's product.
 *
 * `reflectance` is the average diffuse reflectance (linear RGB) the light solver
 * bounces with. For textured finishes it is measured from the texture itself.
 */
import { hexToLinear, type Rgb } from "../photometry/color";

export type FinishUse =
  | "floor"
  | "wall"
  | "ceiling"
  | "cabinet"
  | "counter"
  | "metal"
  | "fabric"
  | "rug"
  | "art";

export type Finish = {
  id: string;
  label: string;
  uses: FinishUse[];
  /** Folder in public/studio/textures. */
  texture?: string;
  /** Recolors the texture to this average color; without it the texture keeps its own. */
  tint?: string;
  /** Average color for solid finishes and swatches. */
  color: string;
  reflectance: Rgb;
  /** 0 mirror to 1 matte; multiplies the texture's own roughness where there is one. */
  roughness: number;
  metalness: number;
  /** Strength of the texture's surface relief, 1 for as scanned. */
  relief: number;
  /** Clear lacquer on top. */
  clearcoat?: number;
  /** Soft fabric sheen. */
  sheen?: number;
};

type FinishInput = Omit<Finish, "reflectance" | "metalness" | "relief" | "color" | "roughness"> & {
  color?: string;
  reflectance?: Rgb;
  roughness?: number;
  metalness?: number;
  relief?: number;
};

/** Measured from the shipped textures (public/studio/textures/manifest.json). */
export const TEXTURE_DATA: Record<string, { tileMeters: number; mean: Rgb; roughness: number }> = {
  "oak-wide-plank": { tileMeters: 1.7, mean: [0.479, 0.3382, 0.2121], roughness: 0.38 },
  "walnut-herringbone": { tileMeters: 3.4, mean: [0.1555, 0.0827, 0.0451], roughness: 0.36 },
  "dark-oak-plank": { tileMeters: 1.7, mean: [0.0721, 0.0426, 0.0262], roughness: 0.47 },
  "marble-white": { tileMeters: 2.0021, mean: [0.7378, 0.7325, 0.7076], roughness: 0.19 },
  limestone: { tileMeters: 1.5, mean: [0.5955, 0.5227, 0.4013], roughness: 0.51 },
  "concrete-polished": { tileMeters: 3.2, mean: [0.3049, 0.2924, 0.2685], roughness: 0.32 },
  "carpet-wool": { tileMeters: 0.6, mean: [0.5521, 0.4982, 0.4129], roughness: 0.81 },
  "plaster-smooth": { tileMeters: 2, mean: [0.7844, 0.7634, 0.7095], roughness: 0.92 },
  "plaster-limewash": { tileMeters: 4, mean: [0.6172, 0.5224, 0.4017], roughness: 0.91 },
  "paint-eggshell": { tileMeters: 1.9981, mean: [0.843, 0.8322, 0.7801], roughness: 0.6 },
  "brick-white": { tileMeters: 1.8, mean: [0.7528, 0.7343, 0.6764], roughness: 0.93 },
  "stone-split": { tileMeters: 1.5, mean: [0.3422, 0.2966, 0.2347], roughness: 0.71 },
  "wood-slat-or-panel": { tileMeters: 2, mean: [0.2233, 0.1251, 0.0667], roughness: 0.72 },
  "wallcovering-linen": { tileMeters: 1.8, mean: [0.5508, 0.4751, 0.3511], roughness: 0.75 },
  "tile-zellige": { tileMeters: 1.27, mean: [0.7281, 0.7119, 0.6584], roughness: 0.24 },
  "walnut-veneer": { tileMeters: 1.8, mean: [0.1682, 0.089, 0.0497], roughness: 0.58 },
  "oak-veneer": { tileMeters: 1, mean: [0.5339, 0.3978, 0.2571], roughness: 0.54 },
  "black-stained-wood": { tileMeters: 1, mean: [0.0205, 0.0185, 0.0173], roughness: 0.66 },
  "boucle-ivory": { tileMeters: 0.3358, mean: [0.7926, 0.7391, 0.6438], roughness: 0.9 },
  "linen-natural": { tileMeters: 0.2707, mean: [0.5304, 0.4585, 0.3377], roughness: 0.72 },
  "leather-cognac": { tileMeters: 0.6, mean: [0.3132, 0.0936, 0.0299], roughness: 0.51 },
  "velvet-deep": { tileMeters: 0.2842, mean: [0.0103, 0.0425, 0.0356], roughness: 0.73 },
};

function finish(input: FinishInput): Finish {
  const texture = input.texture ? TEXTURE_DATA[input.texture] : undefined;
  const reflectance = input.reflectance ?? (input.tint ? hexToLinear(input.tint) : texture?.mean ?? hexToLinear(input.color ?? "#808080"));
  return {
    ...input,
    color: input.color ?? input.tint ?? linearToHex(reflectance),
    reflectance,
    roughness: input.roughness ?? 1,
    metalness: input.metalness ?? 0,
    relief: input.relief ?? 1,
  };
}

function linearToHex(rgb: Rgb) {
  const channel = (value: number) => {
    const s = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

const paint = (id: string, label: string, tint: string, uses: FinishUse[] = ["wall", "ceiling"]) =>
  finish({ id, label, tint, texture: "paint-eggshell", uses });

const lacquer = (id: string, label: string, color: string) =>
  finish({ id, label, color, uses: ["cabinet"], roughness: 0.38 });

/** Metals reflect their color specularly; almost nothing scatters. */
const metal = (id: string, label: string, color: string, roughness: number) =>
  finish({ id, label, color, uses: ["metal"], roughness, metalness: 1, reflectance: hexToLinear(color).map((c) => c * 0.35) as Rgb });

const art = (id: string, label: string, color: string) => finish({ id, label, color, uses: ["art"], roughness: 0.75 });

const ALL: Finish[] = [
  // Floors
  finish({ id: "oak-wide-plank", label: "Natural oak, wide plank", texture: "oak-wide-plank", uses: ["floor"] }),
  finish({ id: "walnut-herringbone", label: "Walnut herringbone", texture: "walnut-herringbone", uses: ["floor"] }),
  finish({ id: "dark-oak-plank", label: "Dark oak plank", texture: "dark-oak-plank", uses: ["floor"] }),
  finish({ id: "marble-white", label: "White veined marble", texture: "marble-white", uses: ["floor", "wall", "counter"] }),
  finish({ id: "limestone", label: "Honed limestone", texture: "limestone", uses: ["floor", "wall", "counter"] }),
  finish({ id: "concrete-polished", label: "Polished concrete", texture: "concrete-polished", uses: ["floor", "wall", "counter"] }),
  finish({ id: "carpet-wool", label: "Wool carpet", texture: "carpet-wool", uses: ["floor", "rug"] }),

  // Paint
  paint("paint-white", "White paint", "#f3f2ee"),
  paint("paint-warm-white", "Warm white paint", "#efe9dd"),
  paint("paint-ivory", "Ivory paint", "#e9dfca"),
  paint("paint-greige", "Greige paint", "#cdc4b6"),
  paint("paint-mushroom", "Mushroom paint", "#a99c8c"),
  paint("paint-clay", "Clay paint", "#b98a70"),
  paint("paint-sage", "Sage paint", "#9aa38f"),
  paint("paint-navy", "Deep navy paint", "#2b3647"),
  paint("paint-charcoal", "Charcoal paint", "#45464a"),
  paint("paint-black", "Soft black paint", "#242424"),

  // Wall materials
  finish({ id: "plaster-smooth", label: "Smooth plaster", texture: "plaster-smooth", uses: ["wall", "ceiling"] }),
  finish({ id: "plaster-limewash", label: "Limewash, sand", texture: "plaster-limewash", uses: ["wall", "ceiling"] }),
  finish({ id: "plaster-limewash-gray", label: "Limewash, warm gray", texture: "plaster-limewash", tint: "#9b958d", uses: ["wall"] }),
  finish({ id: "brick-white", label: "Painted brick", texture: "brick-white", uses: ["wall"] }),
  finish({ id: "stone-split", label: "Split-face stone", texture: "stone-split", uses: ["wall"] }),
  finish({ id: "wood-slat", label: "Wood panelling", texture: "wood-slat-or-panel", uses: ["wall", "cabinet"] }),
  finish({ id: "grasscloth", label: "Grasscloth", texture: "wallcovering-linen", uses: ["wall"] }),
  finish({ id: "grasscloth-charcoal", label: "Grasscloth, charcoal", texture: "wallcovering-linen", tint: "#4a4744", uses: ["wall"] }),
  finish({ id: "tile-zellige", label: "Stacked glazed tile", texture: "tile-zellige", uses: ["wall"] }),
  finish({ id: "tile-zellige-green", label: "Stacked glazed tile, deep green", texture: "tile-zellige", tint: "#4c6a5b", uses: ["wall"] }),

  // Millwork. Veneer is sanded flat: the relief as scanned looks hammered beside a strip light.
  finish({ id: "walnut-veneer", label: "Walnut", texture: "walnut-veneer", uses: ["cabinet", "wall"], relief: 0.2 }),
  finish({ id: "oak-veneer", label: "White oak", texture: "oak-veneer", uses: ["cabinet", "wall"], relief: 0.2 }),
  finish({ id: "black-stained-wood", label: "Black-stained oak", texture: "black-stained-wood", uses: ["cabinet", "wall"], relief: 0.35 }),
  lacquer("lacquer-white", "White lacquer", "#eeece6"),
  lacquer("lacquer-greige", "Greige lacquer", "#c3b8a8"),
  lacquer("lacquer-charcoal", "Charcoal lacquer", "#3c3d40"),
  lacquer("lacquer-navy", "Navy lacquer", "#27324a"),
  lacquer("lacquer-forest", "Forest lacquer", "#36463c"),

  // Counters
  finish({ id: "quartz-white", label: "White quartz", color: "#ebe9e3", uses: ["counter"], roughness: 0.22 }),
  finish({ id: "stone-black", label: "Black stone", color: "#1c1c1d", uses: ["counter"], roughness: 0.18 }),

  // Metals
  metal("metal-black", "Matte black", "#1d1d1e", 0.55),
  metal("metal-bronze", "Dark bronze", "#4a3a2c", 0.4),
  metal("metal-brass", "Brushed brass", "#c9a467", 0.32),
  metal("metal-nickel", "Satin nickel", "#c8c5be", 0.28),
  finish({ id: "metal-white", label: "White", color: "#f1f0ec", uses: ["metal"], roughness: 0.5 }),

  // Fabric
  finish({ id: "boucle-ivory", label: "Ivory boucle", texture: "boucle-ivory", uses: ["fabric", "rug"], sheen: 0.3 }),
  finish({ id: "linen-natural", label: "Natural linen", texture: "linen-natural", uses: ["fabric", "rug"] }),
  finish({ id: "linen-white", label: "White linen", texture: "linen-natural", tint: "#ece8df", uses: ["fabric", "rug"] }),
  finish({ id: "linen-charcoal", label: "Charcoal linen", texture: "linen-natural", tint: "#4b4a4a", uses: ["fabric", "rug"] }),
  finish({ id: "leather-cognac", label: "Cognac leather", texture: "leather-cognac", uses: ["fabric"] }),
  finish({ id: "velvet-deep", label: "Deep green velvet", texture: "velvet-deep", uses: ["fabric"], sheen: 1 }),

  // Art, painted by the app itself (engine/artwork.ts)
  art("art-horizon", "Horizon", "#a98f73"),
  art("art-arcs", "Arcs", "#c2a78a"),
  art("art-field", "Color field", "#8c4a36"),
  art("art-ink", "Ink", "#cfcac0"),
  art("art-blocks", "Blocks", "#7b8791"),
];

/** How matte a finish is overall, texture included. */
export const averageRoughness = ({ texture, roughness }: Finish) => roughness * (texture ? TEXTURE_DATA[texture].roughness : 1);

/** Finishes the scene builder uses itself and never offers in menus. */
const INTERNAL: Finish[] = [
  finish({ id: "firebox", label: "Firebox", color: "#151312", uses: [], roughness: 0.95 }),
  finish({ id: "screen-off", label: "Screen", color: "#060607", uses: [], roughness: 0.12 }),
  finish({ id: "mirror", label: "Mirror", color: "#e9ecec", uses: [], roughness: 0.03, metalness: 1, reflectance: [0.02, 0.02, 0.02] }),
  finish({ id: "porcelain", label: "Porcelain", color: "#f2f1ed", uses: [], roughness: 0.12, clearcoat: 0.6 }),
  finish({ id: "book-cream", label: "Book", color: "#d9cfbb", uses: [], roughness: 0.85 }),
  finish({ id: "book-rust", label: "Book", color: "#8a4a32", uses: [], roughness: 0.8 }),
  finish({ id: "book-ink", label: "Book", color: "#2c3440", uses: [], roughness: 0.8 }),
  finish({ id: "book-moss", label: "Book", color: "#59604a", uses: [], roughness: 0.8 }),
  finish({ id: "ceramic-sand", label: "Ceramic", color: "#cbb99e", uses: [], roughness: 0.55 }),
  finish({ id: "ceramic-dark", label: "Ceramic", color: "#38332f", uses: [], roughness: 0.4 }),
  finish({ id: "garment-light", label: "Garment", color: "#d8d2c6", uses: [], roughness: 1 }),
  finish({ id: "garment-mid", label: "Garment", color: "#8b7f72", uses: [], roughness: 1 }),
  finish({ id: "garment-dark", label: "Garment", color: "#2e2f36", uses: [], roughness: 1 }),
];

const BY_ID = new Map([...ALL, ...INTERNAL].map((item) => [item.id, item]));

export const FINISHES: readonly Finish[] = ALL;

/** Unknown ids (from a newer file) fall back to plain white paint. */
export function getFinish(id: string): Finish {
  return BY_ID.get(id) ?? BY_ID.get("paint-white")!;
}

export function finishesFor(use: FinishUse) {
  return ALL.filter((item) => item.uses.includes(use));
}
