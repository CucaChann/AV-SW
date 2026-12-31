/** One product choice in the words and numbers that go on paper. */
import { loadedIes, type ResolvedProduct } from "../catalog/resolve";
import type { Catalog, Citation, LightFamily, LightOption } from "../catalog/types";
import type { LoadedIes, ProductChoice } from "../model/types";
import { METERS_PER_FOOT } from "../model/units";
import { decimal, roundTo } from "./format";
import { uniqueCitations } from "./library";

/** Where a product's light output comes from. */
export type NumbersFrom =
  /** An IES file the user loaded. */
  | "ies"
  /** A manufacturer document the catalog cites. */
  | "sheet"
  /** Typed in by the user for a placeholder product. */
  | "placeholder"
  /** The catalog, without a document to check it against. */
  | "uncited"
  /** Nowhere: this version's catalog doesn't have the product. */
  | "missing";

export type ProductFacts = {
  /** Equal for lights that are ordered the same way. */
  key: string;
  family: LightFamily;
  option: LightOption;
  /** The product isn't in this version's catalog; `family` is a stand-in. */
  missing: boolean;
  /** The chosen option is gone; `option` is the first one left. */
  optionMissing: boolean;
  placeholder: boolean;
  /** Who to ask: the brand, or "the manufacturer" while no real product is chosen. */
  maker: string;
  brand: string;
  name: string;
  optionText: string;
  orderCode: string;
  cct: string;
  cri: number | null;
  finish: string;
  /** Name of the loaded IES file; empty without one. */
  iesFile: string;
  /** An IES file was chosen, but it is gone or damaged. */
  iesUnreadable: boolean;
  numbersFrom: NumbersFrom;
  /** Each for fixtures, per foot for linear light. null when nobody printed a value. */
  lumens: number | null;
  watts: number | null;
  /** To settle before ordering. */
  notes: string[];
  /** What the light model had to assume. */
  assumptions: string[];
  citations: Citation[];
  /** Catalog numbers a person hasn't compared with the source yet. */
  unverified: boolean;
};

/** "3000 K", or the range a color-changing product covers. */
function cctText(family: LightFamily, cctK: number) {
  const { cctRange: range } = family;
  switch (family.colorMode) {
    case "static":
      return `${cctK} K`;
    case "warm-dim": {
      // Some families start warm dimming from several color temperatures; then the chosen one is part of the order.
      const top = range && family.cctOptions.length < 2 ? range[1] : cctK;
      return range ? `${top} K, warm dim to ${range[0]} K` : `${top} K, warm dim`;
    }
    case "tunable":
      return range ? `${range[0]} to ${range[1]} K, tunable` : "Tunable white";
    case "full-color":
      return range ? `${range[0]} to ${range[1]} K, full color` : "Full color";
  }
}

function optionText(facts: Pick<ProductFacts, "option" | "missing" | "placeholder">, product: ResolvedProduct) {
  const { option } = facts;
  if (facts.missing) return "";
  if (facts.placeholder) return product.beamDeg === null ? "" : `${decimal(product.beamDeg, 0)}° beam`;
  return option.lens && !option.label.toLowerCase().includes(option.lens.toLowerCase()) ? `${option.label}, ${option.lens}` : option.label;
}

/** `perFoot` for linear light, whose lumens and watts are counted by the foot. */
export function productFacts(input: {
  catalog: Catalog;
  files: LoadedIes[];
  choice: ProductChoice;
  product: ResolvedProduct;
  perFoot: boolean;
}): ProductFacts {
  const { catalog, files, choice, product, perFoot } = input;
  const { family, option } = product;
  const missing = catalog.get(choice.familyId) === undefined;
  const optionMissing = !missing && !family.options.some((item) => item.id === choice.optionId);
  const placeholder = !missing && family.review === "generic";
  const typed = placeholder ? choice.generic : undefined;

  // Watts and lumens arrive as 0 when nobody printed them; paperwork has to tell that from a real zero.
  const known = (value: number, printed: number | undefined) => (value > 0 || (!missing && printed !== undefined) ? roundTo(value, 6) : null);
  const printedLumens = typed?.lumens ?? (perFoot ? option.lumensPerFt : option.lumens);
  const printedWatts = typed?.watts ?? (perFoot ? option.wattsPerFt : option.watts);
  const lumens = known(perFoot ? product.lumensPerMeter * METERS_PER_FOOT : product.lumens, printedLumens);
  const watts = known(perFoot ? product.wattsPerMeter * METERS_PER_FOOT : product.watts, printedWatts);

  const file = loadedIes(files, choice.iesId);
  // A linear file that doesn't say how long its sample was only lends its beam; the lumens stay the catalog's.
  const measured = file !== null && (!perFoot || Math.abs((lumens ?? 0) - (printedLumens ?? 0)) > 1e-5);
  const numbersFrom: NumbersFrom = measured ? "ies" : missing ? "missing" : placeholder ? "placeholder" : option.citation ? "sheet" : "uncited";
  const cct = cctText(family, choice.cctK);

  // The beam can come from another document than the lumens; a loaded file replaces that beam.
  const documents = [option.citation, option.measured && !file ? option.measuredCitation : undefined];

  const notes: string[] = [];
  if (missing) notes.push(`Saved as "${choice.familyId}", which this version's catalog doesn't have`);
  if (optionMissing) notes.push(`The chosen option isn't in the catalog any more; ${option.label} is used instead`);
  if (option.measuredCctK && option.measuredCctK !== choice.cctK && family.colorMode === "static") {
    // Codes and many option names are for one color temperature, and the choice made here can be another.
    const named = option.orderCode ? "order code" : option.label.includes(String(option.measuredCctK)) ? "option" : "";
    if (named) notes.push(`The ${named} is listed with ${option.measuredCctK} K data; confirm it for ${choice.cctK} K`);
  }
  if (measured && !(file.inputWatts > 0) && watts !== null) {
    notes.push(`The IES file gives no watts, so the ${placeholder ? "typed-in" : "catalog's"} watts are used`);
  }

  return {
    key: JSON.stringify([choice.familyId, choice.optionId, cct, choice.finish.trim(), choice.iesId ?? "", typed ?? null]),
    family,
    option,
    missing,
    optionMissing,
    placeholder,
    maker: missing || placeholder ? "the manufacturer" : family.brand,
    brand: missing ? "" : family.brand,
    name: family.name,
    optionText: optionText({ option, missing, placeholder }, product),
    orderCode: option.orderCode ?? "",
    cct,
    cri: option.cri ?? null,
    finish: choice.finish.trim(),
    iesFile: file ? files.find((item) => item.id === choice.iesId)?.name ?? "" : "",
    iesUnreadable: Boolean(choice.iesId) && file === null,
    numbersFrom,
    lumens,
    watts,
    notes,
    assumptions: product.assumptions,
    citations: missing ? [] : uniqueCitations(documents.flatMap((citation) => citation ?? [])),
    unverified: !missing && family.review === "proposed",
  };
}

/** "QTL Q-CAP KURV"; many names already start with the brand, like "Ketra D2". */
export function fullName({ brand, name }: Pick<ProductFacts, "brand" | "name">) {
  const branded = `${name} `.toLowerCase().startsWith(`${brand} `.toLowerCase());
  return brand && !branded ? `${brand} ${name}` : name;
}

/** The product inside a sentence about lights. Real ones keep their brand: "D2" alone could be a light's mark. */
export const productName = (facts: Pick<ProductFacts, "brand" | "name" | "placeholder">) => (facts.placeholder ? facts.name : fullName(facts));

/** Full description for a bill of materials: "QTL Q-CAP KURV, 5.0 W/ft, 3000 K, Black". */
export function describeProduct(facts: ProductFacts, perFoot: boolean) {
  const output =
    perFoot && facts.placeholder ? `${decimal(facts.lumens ?? 0, 0)} lm/ft, ${decimal(facts.watts ?? 0, 2)} W/ft` : "";
  // Many option names already hold the color temperature, written "2700K".
  const named = facts.optionText.replace(/(\d)K\b/g, "$1 K").includes(facts.cct);
  return [fullName(facts), facts.optionText, output, named ? "" : facts.cct, facts.finish].filter(Boolean).join(", ");
}
