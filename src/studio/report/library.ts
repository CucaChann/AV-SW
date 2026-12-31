/**
 * Reads the product library for the paperwork: which library record a catalog
 * product is, which rules cover it, and where a value was printed.
 */
import { isVerified, matchesSelector, numberSpec, textListSpec } from "../../library/query";
import type { Compatibility, Family, Library, Rule, Selector, SourceRef } from "../../library/schema";
import { ENVIRONMENT_RATINGS, type LINEAR_LIGHT_ENGINES, type SpecKey } from "../../library/specs";
import type { Citation, LightFamily, LightOption } from "../catalog/types";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Library record of a catalog product. The warm-dim and tunable versions of a
 * product have their own catalog ids and share one record. Without a matching
 * id, only an exact match of the printed brand and name counts.
 */
export function libraryFamily(library: Library, family: LightFamily): Family | null {
  if (family.review === "generic") return null;
  const id = family.libraryId ?? family.id;
  const byId = library.families.find((record) => record.id === id);
  if (byId) return byId;
  const makers = library.manufacturers
    .filter((maker) => [maker.name, ...maker.brands].some((name) => same(name, family.brand) || same(name, family.manufacturer)))
    .map((maker) => maker.id);
  return library.families.find((record) => makers.includes(record.manufacturerId) && same(record.name, family.name)) ?? null;
}

/** True when a selector covers the whole family, not just one product in it. */
function covers(selector: Selector, family: Family) {
  return !selector.productId && matchesSelector(selector, { id: "", manufacturerId: family.manufacturerId, familyId: family.id }, family);
}

export function rulesFor<K extends Rule["kind"]>(library: Library, kind: K, family: Family) {
  return library.rules.filter((rule): rule is Extract<Rule, { kind: K }> => rule.kind === kind && covers(rule.load, family));
}

/** Everything the library says about using two families together; one record can be about a brand and another about the family. */
export const pairingsOf = (library: Library, one: Family, two: Family): Compatibility[] =>
  library.compatibility.filter(
    (record) => (covers(record.a, one) && covers(record.b, two)) || (covers(record.a, two) && covers(record.b, one)),
  );

export function citationOf(library: Library, ref: SourceRef): Citation {
  const source = library.sources.find((item) => item.id === ref.sourceId);
  return {
    title: source?.title ?? ref.sourceId,
    url: source?.url ?? "",
    locator: ref.locator ?? "",
    ...(ref.excerpt ? { excerpt: ref.excerpt } : {}),
  };
}

export function uniqueCitations(citations: readonly Citation[]) {
  const seen = new Map<string, Citation>();
  for (const citation of citations) {
    const key = JSON.stringify([citation.title, citation.url, citation.locator]);
    if (!seen.has(key)) seen.set(key, citation);
  }
  return [...seen.values()];
}

/** One line for a footnote: document, place in it, address. */
export const citationText = ({ title, locator, url }: Citation) => [title, locator, url].filter(Boolean).join(", ");

/** A number printed by the maker, with its source. */
export type CitedNumber = { value: number; citation: Citation; verified: boolean };

export function citedNumber(library: Library, family: Family, key: SpecKey): CitedNumber | null {
  const spec = numberSpec(family, key);
  return spec && { value: spec.value, citation: citationOf(library, spec.fact.source), verified: isVerified(family) };
}

/** Location ratings the maker lists for the product line, and where; null when the library has none. */
export function locationRatings(library: Library, family: LightFamily) {
  const record = libraryFamily(library, family);
  const spec = record && textListSpec(record, "environment.ratings");
  return spec && { ratings: ENVIRONMENT_RATINGS.filter((rating) => spec.value.includes(rating)), citation: citationOf(library, spec.fact.source) };
}

/** Cut to size by installers, as makers print it next to the steps they sell in. */
const CUT_ON_SITE = /\bfield[- ]cuttable\b|\bcut in the field\b/i;

/**
 * The length step of a linear light that installers can cut in between; null
 * when the maker doesn't say so. The library has no field for it yet, so it is
 * read from the maker's own words, which are kept with the step.
 */
export function cutOnSite(library: Library, family: Family): CitedNumber | null {
  const step = citedNumber(library, family, "linear.lengthIncrementIn");
  return step && CUT_ON_SITE.test(step.citation.excerpt ?? "") ? step : null;
}

/** "HE" as makers print it in codes and outputs: SW-HE, 6.0HE, 6.0WHE. "HE+" is another light engine. */
const HIGH_EFFICACY = /(?:^|[^A-Za-z]|\dW)HE(\+?)(?![A-Za-z])/;

type LightEngine = (typeof LINEAR_LIGHT_ENGINES)[number];

/**
 * Names the library's length rules may use for this version of a product: its
 * light engine, its printed package or order code ("5WDC") or its output
 * ("3 W/ft").
 *
 * The catalog has no field for the light engine, so it is read from the printed
 * codes and output name. When those don't settle it, every possible name comes
 * back, and a length only counts if the rules for all of them agree.
 */
export function ruleVariants(family: LightFamily, option: LightOption): string[] {
  const { orderCode, packageCode, wattsPerFt } = option;
  const codes = [packageCode, orderCode].flatMap((code) => code ?? []);
  const engines = lightEngines(family, { ...option, orderCode: codes.join(" ") || undefined });
  return ["default", ...engines, ...codes, ...(wattsPerFt ? [`${wattsPerFt} W/ft`] : [])];
}

function lightEngines(family: LightFamily, option: LightOption): LightEngine[] {
  switch (family.colorMode) {
    case "tunable":
      return ["dynamic-white-tunable"];
    case "warm-dim":
      return ["warm-dim"];
    case "full-color":
      return ["rgb", "rgbw", "rgbw-he"];
    case "static": {
      const efficacy = HIGH_EFFICACY.exec(`${option.orderCode ?? ""} ${option.label}`);
      if (efficacy) return efficacy[1] ? [] : ["static-white-he"];
      return option.orderCode ? ["static-white"] : ["static-white", "static-white-he"];
    }
  }
}
