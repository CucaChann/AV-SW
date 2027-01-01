/** The makers that an automatic layout starts with: those chosen last on this computer. */
import type { BrandChoice } from "../catalog/roles";

type Kind = "recessed" | "linear" | "grazer";
export type BrandOffers = Readonly<Record<Kind, readonly string[]>>;

const KEY = "avsw-studio-brands";
/** The lighting makers this project designs with first (docs/VISION.md). */
const FIRST: BrandChoice = { recessed: "DMF", linear: "QTL" };

/** Leaves out makers that the catalog no longer offers for the job. */
export function savedBrands(offers: BrandOffers): BrandChoice {
  let saved: unknown = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    // Private windows can refuse to say, and anyone can write there.
  }
  const from: Record<string, unknown> = saved && typeof saved === "object" ? { ...saved } : FIRST;
  const choice: BrandChoice = {};
  for (const kind of ["recessed", "linear", "grazer"] as const) {
    const brand = from[kind];
    if (typeof brand === "string" && offers[kind].includes(brand)) choice[kind] = brand;
  }
  return choice;
}

/** The same makers, for a list of everything that `brands` make. */
export const favoriteBrands = (brands: readonly string[]): string[] => Object.values(savedBrands({ recessed: brands, linear: brands, grazer: brands }));

/** An empty choice, all placeholders, is remembered too. The color of the light belongs to the job, not to the person. */
export function saveBrands({ recessed, linear, grazer }: BrandChoice) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ recessed, linear, grazer }));
  } catch {
    // Full or refused: the next layout starts with the first makers again.
  }
}
