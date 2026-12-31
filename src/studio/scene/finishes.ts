/**
 * Surface finishes. Each one is generic ("Warm white paint", "Walnut veneer"),
 * not a manufacturer's product.
 *
 * `reflectance` is the average diffuse reflectance (linear RGB) the light solver
 * bounces with. For textured finishes it is measured from the texture itself.
 */
import { hexToLinear, type Rgb } from "../photometry/color";
import type { TextureRows } from "./meshBuilder";
import type { Clouds, Micro, MicroKind } from "./micro";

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
  /** Structure too small for the texture. */
  micro?: Micro;
  /** How uneven it is over a hand or an arm's length. */
  clouds?: Clouds;
};

type FinishInput = Omit<Finish, "reflectance" | "metalness" | "relief" | "color" | "roughness"> & {
  color?: string;
  reflectance?: Rgb;
  roughness?: number;
  metalness?: number;
  relief?: number;
};

/** Where the boards and stones of a texture meet, measured in the texture. */
const ROWS: Record<string, Omit<TextureRows, "tile">> = {
  "oak-wide-plank": {
    across: "u",
    joints: [0.0653, 0.1904, 0.3153, 0.4403, 0.5651, 0.6901, 0.8152, 0.9404],
    ends: [[0.0596], [0.9082], [0.7532], [0.5825], [0.9009], [0.7515], [0.602], [0.2056]],
  },
  "dark-oak-plank": {
    across: "u",
    joints: [0.0005, 0.111, 0.2223, 0.3337, 0.4438, 0.5556, 0.667, 0.7781, 0.8889],
    ends: [[0.0864], [0.2944], [0.6294], [0.0835], [0.3071], [0.6274], [0.8647], [0.0347], [0.605]],
  },
  limestone: {
    across: "v",
    joints: [0.0036, 0.3184, 0.5555, 0.7935],
    ends: [
      [0.065, 0.314, 0.5664, 0.8169],
      [0.3067, 0.5912, 0.9146],
      [0.0601, 0.4644, 0.6939],
      [0.0196, 0.3418, 0.6472],
    ],
  },
  "travertine-tile": {
    across: "u",
    joints: [0, 0.3333, 0.6667],
    ends: [[0.12, 0.62], [0.37, 0.87], [0, 0.5]],
  },
};

const micro = (kind: MicroKind, slope: number, rough: number, tone: number): Micro => ({ kind, slope, rough, tone });
const clouds = (tone: number, rough: number, wave = 0): Clouds => ({ tone, rough, wave });

/**
 * Structure and unevenness of materials that come in several colors. Chosen by
 * eye: enough to see up close and in reflections, too little to change how light
 * or how glossy something is.
 */
const PAINT = { micro: micro("stipple", 0.03, 0.05, 0), clouds: clouds(0.012, 0.06, 0.0015) };
const PLASTER = { micro: micro("grit", 0.035, 0.06, 0.012), clouds: clouds(0.02, 0.05, 0.004) };
const VENEER = { micro: micro("pores", 0.04, 0.1, 0.06), clouds: clouds(0.035, 0.09, 0.0012) };
const BOARDS = { micro: micro("pores", 0.05, 0.12, 0.05), clouds: clouds(0.03, 0.13, 0.002) };
/** Its boards run two ways, so pores that all run one way would cross them. */
const HERRINGBONE = { micro: micro("grit", 0.015, 0.1, 0.02), clouds: BOARDS.clouds };
const LACQUER = { micro: micro("polish", 0.004, 0.1, 0), clouds: clouds(0.006, 0.1, 0.0015) };
const POLISHED = { micro: micro("polish", 0.0015, 0.18, 0), clouds: clouds(0.01, 0.12, 0.0008) };
/** Polished as well, but one sees the crystals in it. */
const MARBLE = { micro: micro("grit", 0.0015, 0.16, 0.012), clouds: POLISHED.clouds };
const BRUSHED = { micro: micro("brushed", 0.05, 0.12, 0.03), clouds: clouds(0.015, 0.1, 0.002) };
const CLOTH = { micro: micro("weave", 0.12, 0.03, 0.04), clouds: clouds(0.03, 0.02) };
const GLAZE = { micro: micro("polish", 0.012, 0.15, 0), clouds: clouds(0.03, 0.1, 0.004) };
const WOOL = { clouds: clouds(0.03, 0.03) };
/** Flat cloth and rugs. Large changes of tone look like stains on them. */
const WOVEN = { clouds: clouds(0.015, 0.03) };
/** Creases of linen and cotton; the threads are in the texture already. Stretched over a board there are fewer than on a bed. */
const LINEN = { micro: micro("crease", 0.044, 0.03, 0.01), ...WOVEN };
const COVER = { micro: micro("crease", 0.019, 0.03, 0.006), ...WOVEN };
/** A fainter weave than upholstery has: from across a room a strong one shows as wavy lines. */
const GARMENT = { micro: micro("weave", 0.045, 0.03, 0.015), clouds: clouds(0.035, 0.02) };

export type TextureData = {
  tileMeters: number;
  mean: Rgb;
  roughness: number;
  /**
   * The picture that sharpens this texture up close: pixels along each side (the
   * others have half as many), the largest change of color in it as a share, and
   * the largest height in its own pixels.
   */
  fine: { size: number; tone: number; height: number };
};

/** Measured from the shipped textures (public/studio/textures/manifest.json). */
export const TEXTURE_DATA: Record<string, TextureData> = {
  "oak-wide-plank": { tileMeters: 1.7, mean: [0.479, 0.3382, 0.2121], roughness: 0.38, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "walnut-herringbone": { tileMeters: 3.4, mean: [0.1555, 0.0827, 0.0451], roughness: 0.36, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "dark-oak-plank": { tileMeters: 1.7, mean: [0.0721, 0.0426, 0.0262], roughness: 0.47, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "marble-white": { tileMeters: 2.0021, mean: [0.735, 0.7331, 0.715], roughness: 0.19, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  limestone: { tileMeters: 1.5, mean: [0.5955, 0.5227, 0.4013], roughness: 0.51, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "concrete-polished": { tileMeters: 3.2, mean: [0.3049, 0.2924, 0.2685], roughness: 0.32, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "carpet-wool": { tileMeters: 0.6, mean: [0.5521, 0.4982, 0.4129], roughness: 0.81, fine: { size: 1024, tone: 0.8968, height: 0.1612 } },
  "plaster-smooth": { tileMeters: 2, mean: [0.7844, 0.7634, 0.7095], roughness: 0.92, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "plaster-limewash": { tileMeters: 4, mean: [0.6172, 0.5224, 0.4017], roughness: 0.91, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "paint-eggshell": { tileMeters: 1.9981, mean: [0.8443, 0.8337, 0.7811], roughness: 0.6, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "brick-white": { tileMeters: 1.8, mean: [0.7528, 0.7343, 0.6764], roughness: 0.93, fine: { size: 2048, tone: 0.6, height: 0.3209 } },
  "stone-split": { tileMeters: 1.5, mean: [0.3422, 0.2966, 0.2347], roughness: 0.71, fine: { size: 2048, tone: 0.6, height: 0.6526 } },
  "wood-slat-or-panel": { tileMeters: 2, mean: [0.2233, 0.1251, 0.0667], roughness: 0.72, fine: { size: 2048, tone: 0.644, height: 0.12 } },
  "wallcovering-linen": { tileMeters: 1.8, mean: [0.5508, 0.4751, 0.3511], roughness: 0.75, fine: { size: 2048, tone: 0.6, height: 0.1611 } },
  "tile-zellige": { tileMeters: 1.27, mean: [0.7281, 0.7119, 0.6584], roughness: 0.24, fine: { size: 2048, tone: 0.6, height: 0.1516 } },
  "walnut-veneer": { tileMeters: 1.8, mean: [0.1682, 0.089, 0.0497], roughness: 0.58, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "oak-veneer": { tileMeters: 1, mean: [0.5339, 0.3978, 0.2571], roughness: 0.54, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "black-stained-wood": { tileMeters: 1, mean: [0.0205, 0.0185, 0.0173], roughness: 0.66, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "boucle-ivory": { tileMeters: 0.3358, mean: [0.765, 0.7156, 0.6077], roughness: 0.91, fine: { size: 1024, tone: 0.6, height: 0.2753 } },
  "linen-natural": { tileMeters: 0.2707, mean: [0.5269, 0.4553, 0.3355], roughness: 0.78, fine: { size: 1024, tone: 0.7552, height: 0.2922 } },
  "leather-cognac": { tileMeters: 0.6, mean: [0.3132, 0.0936, 0.0299], roughness: 0.51, fine: { size: 2048, tone: 0.8624, height: 0.1613 } },
  "velvet-deep": { tileMeters: 0.2842, mean: [0.0103, 0.0425, 0.0356], roughness: 0.73, fine: { size: 1024, tone: 0.6767, height: 0.12 } },
  travertine: { tileMeters: 2.0021, mean: [0.6971, 0.6134, 0.4861], roughness: 0.4, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "travertine-tile": { tileMeters: 2.0021, mean: [0.7058, 0.6225, 0.4953], roughness: 0.4, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "marble-black": { tileMeters: 2.4212, mean: [0.026, 0.0233, 0.0192], roughness: 0.15, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  terrazzo: { tileMeters: 1.8, mean: [0.6096, 0.5723, 0.5103], roughness: 0.21, fine: { size: 2048, tone: 0.6101, height: 0.12 } },
  "slate-tile": { tileMeters: 2.3, mean: [0.0844, 0.0843, 0.0842], roughness: 0.59, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "stone-herringbone": { tileMeters: 1.7, mean: [0.1809, 0.1752, 0.165], roughness: 0.24, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "oak-herringbone": { tileMeters: 1.6971, mean: [0.4972, 0.3524, 0.2156], roughness: 0.42, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "plaster-venetian": { tileMeters: 2.1, mean: [0.1612, 0.1402, 0.1114], roughness: 0.44, fine: { size: 2048, tone: 0.6, height: 0.12 } },
  "terry-white": { tileMeters: 0.3671, mean: [0.8368, 0.81, 0.7354], roughness: 0.95, fine: { size: 1024, tone: 0.6087, height: 0.3241 } },
  "cotton-percale": { tileMeters: 0.291, mean: [0.8611, 0.8492, 0.8091], roughness: 0.8, fine: { size: 1024, tone: 0.6, height: 0.2522 } },
  "wool-weave": { tileMeters: 0.2739, mean: [0.4789, 0.4197, 0.326], roughness: 0.86, fine: { size: 1024, tone: 0.6, height: 0.3171 } },
  "wool-herringbone": { tileMeters: 0.2701, mean: [0.2614, 0.2469, 0.2243], roughness: 0.86, fine: { size: 1024, tone: 0.8581, height: 0.3762 } },
  "leather-brown": { tileMeters: 0.4, mean: [0.0648, 0.032, 0.0184], roughness: 0.5, fine: { size: 1024, tone: 0.6152, height: 0.2691 } },
  "jute-woven": { tileMeters: 0.2688, mean: [0.4121, 0.3103, 0.1917], roughness: 0.86, fine: { size: 1024, tone: 0.6, height: 0.2288 } },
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
  finish({ id, label, tint, texture: "paint-eggshell", uses, ...PAINT });

/** Plaster rubbed to a soft shine. */
const burnished = (id: string, label: string, tint?: string) =>
  finish({ id, label, tint, texture: "plaster-venetian", uses: ["wall"], micro: POLISHED.micro, clouds: clouds(0.015, 0.02, 0.0005) });

const lacquer = (id: string, label: string, color: string) =>
  finish({ id, label, color, uses: ["cabinet"], roughness: 0.38, ...LACQUER });

/** Metals reflect their color specularly; almost nothing scatters. */
const metal = (id: string, label: string, color: string, roughness: number, structure: Pick<Finish, "micro" | "clouds"> = BRUSHED) =>
  finish({ id, label, color, uses: ["metal"], roughness, metalness: 1, reflectance: hexToLinear(color).map((c) => c * 0.35) as Rgb, ...structure });

/** On canvas. */
const art = (id: string, label: string, color: string) => finish({ id, label, color, uses: ["art"], roughness: 0.75, micro: micro("weave", 0.09, 0.05, 0.015) });

const ALL: Finish[] = [
  // Floors
  finish({ id: "oak-wide-plank", label: "Natural oak, wide plank", texture: "oak-wide-plank", uses: ["floor"], ...BOARDS }),
  finish({ id: "walnut-herringbone", label: "Walnut herringbone", texture: "walnut-herringbone", uses: ["floor"], ...HERRINGBONE }),
  finish({ id: "dark-oak-plank", label: "Dark oak plank", texture: "dark-oak-plank", uses: ["floor"], ...BOARDS }),
  finish({ id: "oak-herringbone", label: "Light oak herringbone", texture: "oak-herringbone", uses: ["floor"], ...HERRINGBONE }),
  finish({ id: "marble-white", label: "White veined marble", texture: "marble-white", uses: ["floor", "wall", "counter"], ...MARBLE }),
  finish({ id: "limestone", label: "Honed limestone", texture: "limestone", uses: ["floor", "wall", "counter"], micro: micro("grit", 0.035, 0.09, 0.03), clouds: clouds(0.025, 0.1, 0.0015) }),
  finish({ id: "travertine", label: "Honed travertine", texture: "travertine", uses: ["wall", "counter"], micro: micro("grit", 0.02, 0.09, 0.025), clouds: clouds(0.02, 0.1, 0.001) }),
  finish({ id: "travertine-tile", label: "Travertine tile", texture: "travertine-tile", uses: ["floor", "wall"], micro: micro("grit", 0.02, 0.09, 0.025), clouds: clouds(0.02, 0.1, 0.001) }),
  finish({ id: "marble-black", label: "Black marble, gold veins", texture: "marble-black", uses: ["floor", "wall", "counter"], ...MARBLE }),
  finish({ id: "stone-herringbone", label: "Gray marble herringbone", texture: "stone-herringbone", uses: ["floor", "wall"], ...MARBLE }),
  finish({ id: "slate-tile", label: "Slate tile", texture: "slate-tile", uses: ["floor", "wall"], micro: micro("grit", 0.08, 0.09, 0.06), clouds: clouds(0.03, 0.08) }),
  finish({ id: "terrazzo", label: "Terrazzo", texture: "terrazzo", uses: ["floor", "counter"], ...POLISHED }),
  finish({ id: "concrete-polished", label: "Polished concrete", texture: "concrete-polished", uses: ["floor", "wall", "counter"], micro: micro("grit", 0.02, 0.12, 0.02), clouds: clouds(0.03, 0.15, 0.002) }),
  finish({ id: "carpet-wool", label: "Wool carpet", texture: "carpet-wool", uses: ["floor", "rug"], ...WOOL }),
  finish({ id: "jute-woven", label: "Woven jute", texture: "jute-woven", uses: ["floor", "rug"], ...WOVEN }),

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
  finish({ id: "plaster-smooth", label: "Smooth plaster", texture: "plaster-smooth", uses: ["wall", "ceiling"], ...PLASTER }),
  finish({ id: "plaster-limewash", label: "Limewash, sand", texture: "plaster-limewash", uses: ["wall", "ceiling"], ...PLASTER }),
  finish({ id: "plaster-limewash-gray", label: "Limewash, warm gray", texture: "plaster-limewash", tint: "#9b958d", uses: ["wall"], ...PLASTER }),
  burnished("plaster-venetian", "Polished plaster, smoke"),
  burnished("plaster-venetian-ink", "Polished plaster, ink blue", "#434e5a"),
  burnished("plaster-venetian-clay", "Polished plaster, clay", "#9b6f59"),
  finish({ id: "brick-white", label: "Painted brick", texture: "brick-white", uses: ["wall"], ...PLASTER }),
  finish({ id: "stone-split", label: "Split-face stone", texture: "stone-split", uses: ["wall"], micro: micro("grit", 0.09, 0.08, 0.05), clouds: clouds(0.03, 0.05) }),
  finish({ id: "wood-slat", label: "Wood panelling", texture: "wood-slat-or-panel", uses: ["wall", "cabinet"], ...VENEER }),
  finish({ id: "grasscloth", label: "Grasscloth", texture: "wallcovering-linen", uses: ["wall"], ...WOVEN }),
  finish({ id: "grasscloth-charcoal", label: "Grasscloth, charcoal", texture: "wallcovering-linen", tint: "#4a4744", uses: ["wall"], ...WOVEN }),
  finish({ id: "tile-zellige", label: "Stacked glazed tile", texture: "tile-zellige", uses: ["wall"], ...GLAZE }),
  finish({ id: "tile-zellige-green", label: "Stacked glazed tile, deep green", texture: "tile-zellige", tint: "#4c6a5b", uses: ["wall"], ...GLAZE }),

  // Millwork. Veneer is sanded flat: the relief as scanned looks hammered beside a strip light.
  finish({ id: "walnut-veneer", label: "Walnut", texture: "walnut-veneer", uses: ["cabinet", "wall"], relief: 0.2, ...VENEER }),
  finish({ id: "oak-veneer", label: "White oak", texture: "oak-veneer", uses: ["cabinet", "wall"], relief: 0.2, ...VENEER }),
  finish({ id: "oak-smoked", label: "Smoked oak", texture: "oak-veneer", tint: "#6a5843", uses: ["cabinet", "wall"], relief: 0.2, ...VENEER }),
  finish({ id: "black-stained-wood", label: "Black-stained oak", texture: "black-stained-wood", uses: ["cabinet", "wall"], relief: 0.35, ...VENEER }),
  lacquer("lacquer-white", "White lacquer", "#eeece6"),
  lacquer("lacquer-greige", "Greige lacquer", "#c3b8a8"),
  lacquer("lacquer-charcoal", "Charcoal lacquer", "#3c3d40"),
  lacquer("lacquer-navy", "Navy lacquer", "#27324a"),
  lacquer("lacquer-forest", "Forest lacquer", "#36463c"),

  // Counters
  finish({ id: "quartz-white", label: "White quartz", color: "#ebe9e3", uses: ["counter"], roughness: 0.22, micro: micro("grit", 0.004, 0.12, 0.035), clouds: clouds(0.012, 0.12, 0.0008) }),
  finish({ id: "stone-black", label: "Black stone", color: "#1c1c1d", uses: ["counter"], roughness: 0.18, micro: micro("grit", 0.004, 0.15, 0.14), clouds: clouds(0.05, 0.15, 0.0008) }),

  // Metals
  metal("metal-black", "Matte black", "#1d1d1e", 0.55, { micro: micro("grit", 0.03, 0.05, 0.02), clouds: clouds(0.01, 0.07, 0.001) }),
  metal("metal-bronze", "Dark bronze", "#4a3a2c", 0.4, { micro: BRUSHED.micro, clouds: clouds(0.08, 0.14, 0.002) }),
  metal("metal-brass", "Brushed brass", "#c9a467", 0.32),
  metal("metal-nickel", "Satin nickel", "#c8c5be", 0.28),
  finish({ id: "metal-white", label: "White", color: "#f1f0ec", uses: ["metal"], roughness: 0.5, ...LACQUER }),

  // Fabric
  finish({ id: "boucle-ivory", label: "Ivory boucle", texture: "boucle-ivory", uses: ["fabric", "rug"], sheen: 0.3, ...WOOL }),
  finish({ id: "linen-natural", label: "Natural linen", texture: "linen-natural", uses: ["fabric", "rug"], ...COVER }),
  finish({ id: "linen-white", label: "White linen", texture: "linen-natural", tint: "#ece8df", uses: ["fabric", "rug"], ...LINEN }),
  finish({ id: "linen-charcoal", label: "Charcoal linen", texture: "linen-natural", tint: "#4b4a4a", uses: ["fabric", "rug"], ...LINEN }),
  finish({ id: "cotton-white", label: "White cotton", texture: "cotton-percale", uses: ["fabric"], ...WOVEN }),
  finish({ id: "wool-weave", label: "Woven wool, oatmeal", texture: "wool-weave", uses: ["fabric", "rug"], ...WOVEN }),
  finish({ id: "wool-weave-charcoal", label: "Woven wool, charcoal", texture: "wool-weave", tint: "#4d4a47", uses: ["fabric", "rug"], ...WOVEN }),
  finish({ id: "wool-herringbone", label: "Wool herringbone, gray", texture: "wool-herringbone", uses: ["fabric"], ...WOVEN }),
  finish({ id: "leather-cognac", label: "Cognac leather", texture: "leather-cognac", uses: ["fabric"], micro: micro("pebble", 0.07, 0.08, 0.05), clouds: clouds(0.05, 0.1, 0.002) }),
  finish({ id: "leather-brown", label: "Dark brown leather", texture: "leather-brown", uses: ["fabric"], roughness: 1.15, micro: micro("pebble", 0.05, 0.08, 0.04), clouds: clouds(0.05, 0.1, 0.002) }),
  finish({ id: "leather-black", label: "Black leather", texture: "leather-brown", tint: "#211f1d", uses: ["fabric"], roughness: 1.15, micro: micro("pebble", 0.05, 0.08, 0.04), clouds: clouds(0.05, 0.1, 0.002) }),
  finish({ id: "velvet-deep", label: "Deep green velvet", texture: "velvet-deep", uses: ["fabric"], sheen: 1, micro: micro("crease", 0.035, 0.05, 0.03), clouds: clouds(0.1, 0.05) }),

  // Art, painted by the app itself (engine/artwork.ts)
  art("art-horizon", "Horizon", "#a98f73"),
  art("art-arcs", "Arcs", "#c2a78a"),
  art("art-field", "Color field", "#8c4a36"),
  art("art-ink", "Ink", "#cfcac0"),
  art("art-blocks", "Blocks", "#7b8791"),
];

/** Boards or stones to lay a finish with, if it has any. */
export function rowsOf(id: string): TextureRows | undefined {
  const { texture } = getFinish(id);
  return texture && ROWS[texture] ? { ...ROWS[texture], tile: TEXTURE_DATA[texture].tileMeters } : undefined;
}

/** How matte a finish is overall, texture included. */
export const averageRoughness = ({ texture, roughness }: Finish) => roughness * (texture ? TEXTURE_DATA[texture].roughness : 1);

/** How much darker a speaker grille is than its metal: what the holes let in comes back in part. */
const OPEN = 0.28;

/** A metal as the grille of a speaker. From afar it is one even tone, darker than the metal, as it is behind the holes. */
function perforated({ id, label, color, reflectance, roughness, metalness, clouds: uneven }: Finish) {
  const less = (rgb: Rgb) => rgb.map((c) => c * (1 - OPEN)) as Rgb;
  return finish({
    id: `${id}-perforated`,
    label: `${label}, perforated`,
    uses: [],
    color: linearToHex(less(hexToLinear(color))),
    reflectance: less(reflectance),
    roughness: Math.min(1, roughness + 0.2),
    metalness,
    micro: micro("holes", 0.05, 0.12, 0.66),
    clouds: uneven,
  });
}

/** Brushed metal as a plate on a wall. Strokes as strong as on a faucet look like the grain of wood on something that small and flat. */
function finelyBrushed({ id, label, micro: strokes, ...metal }: Finish) {
  return finish({ ...metal, id: `${id}-fine`, label: `${label}, finely brushed`, uses: [], micro: strokes && micro(strokes.kind, strokes.slope * 0.3, strokes.rough * 0.5, strokes.tone * 0.3) });
}

/** Finishes the scene builder uses itself and never offers in menus. */
const INTERNAL: Finish[] = [
  finish({ id: "firebox", label: "Firebox", color: "#151312", uses: [], roughness: 0.95, micro: micro("grit", 0.12, 0.03, 0.12), clouds: clouds(0.15, 0.03) }),
  finish({ id: "screen-off", label: "Screen", color: "#060607", uses: [], roughness: 0.12, clouds: clouds(0, 0.2, 0.0004) }),
  finish({ id: "mirror", label: "Mirror", color: "#e9ecec", uses: [], roughness: 0.03, metalness: 1, reflectance: [0.02, 0.02, 0.02] }),
  finish({ id: "rubber-black", label: "Rubber", color: "#161616", uses: [], roughness: 0.8 }),

  // Books and what stands on shelves
  finish({ id: "book-cream", label: "Book", color: "#cfc4ae", uses: [], roughness: 0.85, ...CLOTH }),
  finish({ id: "book-rust", label: "Book", color: "#96694f", uses: [], roughness: 0.8, ...CLOTH }),
  finish({ id: "book-ink", label: "Book", color: "#343c46", uses: [], roughness: 0.8, ...CLOTH }),
  finish({ id: "book-moss", label: "Book", color: "#6b6853", uses: [], roughness: 0.8, ...CLOTH }),
  // Painted by the app (engine/bindings.ts): all bindings in one picture. The color is their average.
  finish({ id: "books", label: "Books", color: "#9b8f80", uses: [], roughness: 0.82, ...CLOTH }),
  finish({ id: "paper", label: "Paper", color: "#e8e1d0", uses: [], roughness: 0.95 }),
  finish({ id: "ceramic-sand", label: "Ceramic", color: "#cbb99e", uses: [], roughness: 0.55, micro: micro("grit", 0.03, 0.08, 0.05), clouds: clouds(0.04, 0.1, 0.003) }),
  finish({ id: "ceramic-dark", label: "Ceramic", color: "#38332f", uses: [], roughness: 0.4, micro: micro("grit", 0.03, 0.08, 0.05), clouds: clouds(0.04, 0.1, 0.003) }),
  finish({ id: "ceramic-white", label: "Ceramic", color: "#ddd5c6", uses: [], roughness: 0.55, micro: micro("grit", 0.014, 0.06, 0.03), clouds: clouds(0.03, 0.08, 0.002) }),
  finish({ id: "stone-pale", label: "Stone", color: "#c3b7a4", uses: [], roughness: 0.6, micro: micro("grit", 0.02, 0.1, 0.07), clouds: clouds(0.07, 0.1, 0.001) }),
  finish({ id: "wax", label: "Candle", color: "#e9e0cd", uses: [], roughness: 0.5, ...LACQUER }),
  finish({ id: "soap", label: "Soap", color: "#e4dcc8", uses: [], roughness: 0.42, ...LACQUER }),
  finish({ id: "leaf", label: "Leaves", color: "#5c7046", uses: [], roughness: 0.55, micro: micro("polish", 0.01, 0.1, 0.03), clouds: clouds(0.1, 0.08) }),

  // Clothes
  finish({ id: "garment-light", label: "Garment", color: "#dcd6c9", uses: [], roughness: 1, ...GARMENT }),
  finish({ id: "garment-mid", label: "Garment", color: "#8b7f72", uses: [], roughness: 1, ...GARMENT }),
  finish({ id: "garment-dark", label: "Garment", color: "#2e2f36", uses: [], roughness: 1, ...GARMENT }),
  finish({ id: "garment-camel", label: "Garment", color: "#a98560", uses: [], roughness: 1, ...GARMENT }),
  finish({ id: "garment-blue", label: "Garment", color: "#8d9aa6", uses: [], roughness: 1, ...GARMENT }),
  finish({ id: "shoe-dark", label: "Leather", color: "#2b2320", uses: [], roughness: 0.38, micro: micro("pebble", 0.02, 0.08, 0.03), clouds: clouds(0.05, 0.12, 0.001) }),
  finish({ id: "shoe-tan", label: "Leather", color: "#7b5236", uses: [], roughness: 0.38, micro: micro("pebble", 0.02, 0.08, 0.03), clouds: clouds(0.05, 0.12, 0.001) }),

  // Beds
  finish({ id: "bed-sheet", label: "Cotton sheet", color: "#eeebe4", uses: [], roughness: 0.95, micro: micro("crease", 0.07, 0.03, 0.012), clouds: clouds(0.02, 0.02) }),

  // Kitchens
  finish({ id: "cooktop-glass", label: "Cooktop", color: "#0b0b0c", uses: [], roughness: 0.06, clouds: clouds(0, 0.15, 0.0003) }),
  // Printed on the glass. Light enough to find, too dark to stand out.
  finish({ id: "cooktop-print", label: "Cooktop marks", color: "#4b4c4f", uses: [], roughness: 0.3 }),
  // Glossy and dark: cast iron pots, oil bottles, bowls.
  finish({ id: "enamel-dark", label: "Enamel", color: "#2c2a29", uses: [], roughness: 0.24, clouds: clouds(0.02, 0.12, 0.002) }),
  finish({ id: "lemon", label: "Lemon", color: "#dcae2c", uses: [], roughness: 0.48, micro: micro("pebble", 0.05, 0.08, 0.03), clouds: clouds(0.06, 0.05) }),
  finish({ id: "glass-smoke", label: "Smoked glass", color: "#372e27", uses: [], roughness: 0.05, clouds: clouds(0, 0.1, 0.001) }),

  // Bathrooms
  finish({ id: "glass-edge", label: "Glass edge", color: "#9dbcae", uses: [], roughness: 0.12, clearcoat: 0.5 }),
  finish({ id: "leaf-olive", label: "Leaf", color: "#6d7759", uses: [], roughness: 0.6, clouds: clouds(0.12, 0.08) }),
  finish({ id: "tissue", label: "Soft paper", color: "#efece5", uses: [], roughness: 1 }),
  finish({ id: "porcelain", label: "Porcelain", color: "#f2f1ed", uses: [], roughness: 0.12, clearcoat: 0.6, micro: micro("polish", 0.004, 0.12, 0), clouds: clouds(0.008, 0.12, 0.002) }),
  finish({ id: "towel-white", label: "Towel", texture: "terry-white", uses: [], relief: 1.5, sheen: 0.3, ...WOVEN }),

  // Windows, doors and fireplaces
  finish({ id: "wall-cut", label: "Cut through a wall", color: "#3b3936", uses: [], roughness: 0.9 }),
  finish({ id: "glazing-spacer", label: "Edge of double glass", color: "#47484a", uses: [], roughness: 0.65 }),
  finish({ id: "firebox-steel", label: "Firebox panel", color: "#141517", uses: [], roughness: 0.62, micro: micro("grit", 0.02, 0.08, 0.03), clouds: clouds(0.05, 0.16, 0.0015) }),
  finish({ id: "fire-glass", label: "Crushed glass", color: "#3d4448", uses: [], roughness: 0.14, clearcoat: 0.8 }),
  finish({ id: "fire-stone", label: "Fire stone", color: "#8d867b", uses: [], roughness: 0.72, micro: micro("grit", 0.08, 0.06, 0.12), clouds: clouds(0.1, 0.05) }),
  finish({ id: "ceramic-log", label: "Ceramic log", color: "#5a4b3f", uses: [], roughness: 0.94, micro: micro("pores", 0.2, 0.04, 0.32), clouds: clouds(0.24, 0.05) }),

  // Devices on walls and ceilings
  finish({ id: "device-gap", label: "Shadow gap", color: "#262523", uses: [], roughness: 0.9 }),
  finish({ id: "device-joint", label: "Joint in white", color: "#8f8a81", uses: [], roughness: 0.9 }),
  finish({ id: "device-recess", label: "Recess", color: "#1b1a19", uses: [], roughness: 0.95 }),
  finish({ id: "device-hole", label: "Opening in black", color: "#0b0b0a", uses: [], roughness: 0.95 }),
  finish({ id: "device-mark-dark", label: "Engraving, dark", color: "#6f6a62", uses: [], roughness: 0.7 }),
  finish({ id: "device-mark-light", label: "Engraving, light", color: "#a8a197", uses: [], roughness: 0.7 }),
  finish({ id: "device-light", label: "Indicator", color: "#ffdfae", uses: [], roughness: 0.4 }),
  finish({ id: "device-display", label: "Display", color: "#cfd6da", uses: [], roughness: 0.5 }),
  ...ALL.filter(({ uses }) => uses.includes("metal")).map(perforated),
  ...ALL.filter(({ uses, micro: structure }) => uses.includes("metal") && structure?.kind === "brushed").map(finelyBrushed),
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
