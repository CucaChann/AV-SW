import type { Fact, Family, Library, OutputByCct, Photometry, Product, Review, Selector, SourceRef } from "./schema";

/** Anything the rules engine can read specs from. */
export type SpecCarrier = {
  id: string;
  specs: Record<string, Fact>;
  review: Review;
};

export function isVerified(item: { review: Review }) {
  return item.review.status === "verified";
}

export function matchesSelector(
  selector: Selector,
  product: Pick<Product, "id" | "manufacturerId" | "familyId">,
  family?: Pick<Family, "ecosystemIds">,
) {
  if (selector.productId && selector.productId !== product.id) return false;
  if (selector.familyId && selector.familyId !== product.familyId) return false;
  if (selector.manufacturerId && selector.manufacturerId !== product.manufacturerId) return false;
  if (selector.ecosystemId && !family?.ecosystemIds.includes(selector.ecosystemId)) return false;
  return true;
}

/**
 * A product's specs with its family's specs as defaults. The result is only
 * verified when both the product and its family are.
 */
export function resolveProduct(library: Library, productId: string): SpecCarrier | null {
  const product = library.products.find((p) => p.id === productId);
  if (!product) return null;
  const family = library.families.find((f) => f.id === product.familyId);
  const bothVerified = isVerified(product) && (!family || isVerified(family));
  return {
    id: product.id,
    specs: { ...(family?.specs ?? {}), ...product.specs },
    review: bothVerified ? product.review : { ...product.review, status: "proposed" },
  };
}

export function numberSpec(item: SpecCarrier, key: string) {
  const fact = item.specs[key];
  return fact && typeof fact.value === "number" ? { value: fact.value, fact } : null;
}

/** A spec stored as a list of words, such as dimming methods. */
export function textListSpec(item: SpecCarrier, key: string) {
  const fact = item.specs[key];
  if (!fact || !Array.isArray(fact.value)) return null;
  const value = [...fact.value].filter((entry): entry is string => typeof entry === "string");
  return value.length === fact.value.length ? { value, fact } : null;
}

/** A spec stored as a list of numbers, such as color temperatures. */
export function numberListSpec(item: SpecCarrier, key: string) {
  const fact = item.specs[key];
  if (!fact || !Array.isArray(fact.value)) return null;
  const value = [...fact.value].filter((entry): entry is number => typeof entry === "number");
  return value.length === fact.value.length ? { value, fact } : null;
}

/** What a light output row gives, and how that is known. */
export type LightOutput = {
  lumens?: number;
  lumensPerFt?: number;
  inputPowerW?: number;
  wattsPerFt?: number;
  /** Printed on the sheet, tested in the maker's IES file, or another row less a printed light loss. */
  basis: "printed" | "file" | "light-loss" | "unknown";
};

/** Nobody measured more digits than this. */
const tenths = (value: number) => Math.round(value * 10) / 10;

export function lightOutput(library: Pick<Library, "photometry">, row: Photometry): LightOutput {
  const { lumens, lumensPerFt, inputPowerW, wattsPerFt, lightLoss, measured } = row;
  const power = { inputPowerW, wattsPerFt };
  if (lumens || lumensPerFt) return { lumens, lumensPerFt, ...power, basis: "printed" };
  if (lightLoss) {
    const base = library.photometry.find((item) => item.id === lightLoss.fromId);
    if (!base) return { ...power, basis: "unknown" };
    const passes = 1 - lightLoss.pct / 100;
    return {
      lumens: base.lumens && tenths(base.lumens * passes),
      lumensPerFt: base.lumensPerFt && tenths(base.lumensPerFt * passes),
      // A cover takes light, not power.
      inputPowerW: inputPowerW ?? base.inputPowerW,
      wattsPerFt: wattsPerFt ?? base.wattsPerFt,
      basis: "light-loss",
    };
  }
  if (measured?.lumens || measured?.lumensPerFt) {
    return { lumens: measured.lumens, lumensPerFt: measured.lumensPerFt, ...power, basis: "file" };
  }
  return { ...power, basis: "unknown" };
}

/** A table's entry for a color temperature, in the column of the row's own CRI when it has one for each. */
function entryFor({ values }: OutputByCct, row: Photometry, cctK: number | undefined) {
  const found = values.filter((entry) => entry.cctK === cctK);
  return found.length > 1 ? found.find((entry) => entry.cri === row.cri) : found[0];
}

/** How a row's lumens and candela change with color temperature: 1 in the one it was measured at. */
export type CctFactors = { values: Array<{ cctK: number; factor: number; cri?: number }>; source: SourceRef };

/** From the maker's table for the row, else for its family; null when neither has the row's own color temperature. */
export function cctFactors(family: Pick<Family, "outputByCct">, row: Photometry): CctFactors | null {
  const table = row.outputByCct ?? family.outputByCct;
  if (!table || (row.colorMode ?? "static-white") !== "static-white") return null;
  const own = entryFor(table, row, row.cctK);
  if (!own) return null;
  const values = [...new Set(table.values.map((entry) => entry.cctK))].flatMap((cctK) => {
    const entry = entryFor(table, row, cctK);
    return entry ? [{ cctK, factor: entry.value / own.value, ...(entry.cri ? { cri: entry.cri } : {}) }] : [];
  });
  return { values, source: table.source };
}
