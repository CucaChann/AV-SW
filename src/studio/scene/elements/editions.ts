/**
 * The books of the house: which bindings there are and where each one is in the
 * picture that all of them share. The app paints that picture itself
 * (engine/bindings.ts). It shows one square metre, so texture coordinates are
 * metres here too, and a whole bookcase of books is one thing to draw.
 */

/** Cloth of a binding and what is printed on it. */
export type Cloth = { id: string; color: string; print: string };

/** One column of the picture each. */
export const CLOTHS: readonly Cloth[] = [
  { id: "white", color: "#dcd5c6", print: "#8d8270" },
  { id: "linen", color: "#c6b99f", print: "#75684f" },
  { id: "sand", color: "#b09a79", print: "#5f4f38" },
  { id: "stone", color: "#8e887c", print: "#ddd6c6" },
  { id: "clay", color: "#99694f", print: "#e4d2b8" },
  { id: "tobacco", color: "#634834", print: "#c8a878" },
  { id: "olive", color: "#696650", print: "#d2c8a4" },
  { id: "ink", color: "#2d343d", print: "#bfae88" },
  { id: "charcoal", color: "#3a3836", print: "#b7ae9e" },
  { id: "jacket", color: "#e6e1d6", print: "#38352f" },
];

export type ClothId = "white" | "linen" | "sand" | "stone" | "clay" | "tobacco" | "olive" | "ink" | "charcoal" | "jacket";

/** Art books, ordinary hardcovers, novels. */
export type Format = "large" | "medium" | "small";

type FormatSpec = {
  /** Height of the books, and how far they reach back. */
  heights: number[];
  depth: [number, number];
  thickness: [number, number];
  /** Upper end of the row of spines in the picture. */
  top: number;
};

/** One spine for each height, side by side in the column of its cloth. */
export const FORMATS: Record<Format, FormatSpec> = {
  large: { heights: [0.316, 0.298], depth: [0.215, 0.24], thickness: [0.024, 0.044], top: 0.996 },
  medium: { heights: [0.268, 0.243], depth: [0.165, 0.185], thickness: [0.019, 0.036], top: 0.67 },
  small: { heights: [0.222, 0.21, 0.197], depth: [0.128, 0.142], thickness: [0.014, 0.027], top: 0.392 },
};

export const COLUMN = 1 / CLOTHS.length;
/** Plain cloth for covers, and below it the edges of pages: lower and upper end. */
export const PLAIN: [number, number] = [0.046, 0.155];
export const PAGES: [number, number] = [0.004, 0.034];

/** A binding: its cloth, its size and the middle of its spine in the picture. */
export type Edition = { cloth: number; format: Format; which: number; u: number; top: number; height: number };

export const EDITIONS: readonly Edition[] = CLOTHS.flatMap((_, cloth) =>
  (Object.keys(FORMATS) as Format[]).flatMap((format) => {
    const { heights, top } = FORMATS[format];
    // Books of one height differ by a millimetre or two.
    return heights.map((height, which) => ({ cloth, format, which, u: (cloth + (which + 0.5) / heights.length) * COLUMN, top, height: height + ((cloth * 7) % 5) * 0.0011 - 0.002 }));
  }),
);

export const clothIndex = (id: ClothId) => CLOTHS.findIndex((cloth) => cloth.id === id);
