/** Lengths a linear product can be ordered in, from the makers' rules in the product library. */
import { isVerified } from "../../library/query";
import { evaluateLinearOrdering } from "../../library/rules/linearOrdering";
import type { Family, Library, LinearOrderingRule } from "../../library/schema";
import type { Citation, LightFamily, LightOption } from "../catalog/types";
import { inchesOf, roundTo, unique, wholePieces } from "./format";
import { citationOf, citedNumber, cutOnSite, libraryFamily, ruleVariants, rulesFor, uniqueCitations, type CitedNumber } from "./library";

/**
 * Two ways makers build a length. Exact: cut to the length asked for, with a
 * possible dim end. Optimal: rounded down to where the LEDs end, lit end to end.
 */
export type LengthMode = "exact" | "optimal";

export type OrderableLength = {
  /** null when the maker publishes length steps without naming a type. */
  mode: LengthMode | null;
  /** Longest orderable length that fits the space; null when the library can't tell. */
  lengthIn: number | null;
  /** Fixture pieces from the start of the run; empty when not known. */
  piecesIn: number[];
  /** Fewest pieces the longest fixture allows. */
  minimumPieces: number | null;
  /** Length to buy when installers cut it to size; null when it arrives as `lengthIn`. */
  cutFromIn: number | null;
};

export type LengthOrder = {
  /** One entry per published length type; empty when no rule covers the product. */
  lengths: OrderableLength[];
  /** Shortest and longest piece of this version; equal when it is sold in one length. No shortest for light that is cut on site. */
  shortest: CitedNumber | null;
  longest: CitedNumber | null;
  citations: Citation[];
  /** Uses library records nobody has checked against the source yet. */
  unverified: boolean;
};

const NOTHING_KNOWN: LengthOrder = { lengths: [], shortest: null, longest: null, citations: [], unverified: false };

/** Sold in one length, so a run is a number of whole ones. */
export const isFixedLength = ({ shortest, longest }: LengthOrder) => shortest !== null && shortest.value === longest?.value;

/** Smallest gap worth buying another step for, inches. Light that is sold by the inch leaves gaps up to this size too. */
const WORTH_CUTTING_IN = 1;

type Candidate = { rule: LinearOrderingRule; variant: LinearOrderingRule["params"]["variants"][number] };

/**
 * Length to order for a space: the fewest pieces that come within one length
 * step of it. Where the shortest piece isn't a whole number of steps, more
 * pieces can add up to a little more, but nobody wants seven short lights and
 * six joints to gain an inch. null when no number of pieces comes that close.
 */
function lengthForSpace({ minLengthIn, maxLengthIn, lengthIncrementIn: step }: Candidate["variant"], requestedIn: number) {
  if (step === undefined) return null;
  const longestIn = minLengthIn + wholePieces(maxLengthIn - minLengthIn, step) * step;
  for (let pieces = 1; pieces * minLengthIn <= requestedIn; pieces += 1) {
    const steps = wholePieces(requestedIn - pieces * minLengthIn, step);
    const total = Math.min(pieces * minLengthIn + steps * step, pieces * longestIn);
    if (requestedIn - total < step) return total;
  }
  return null;
}

function evaluate({ rule, variant }: Candidate, requestedIn: number, mode: LengthMode | null, cuttable: boolean): OrderableLength {
  const ask = (total: number) =>
    evaluateLinearOrdering({ rule, variant: variant.variant, requestedTotalIn: total, ...(mode ? { orderingMode: mode } : {}) });
  const wanted = ask(requestedIn);
  // A run has to fit where it goes, so a length between two steps drops to the lower one, unless the next one up can be cut to size.
  const lower = wanted.orderable === null ? null : lengthForSpace(variant, requestedIn) ?? wanted.nearestLowerTotalIn;
  const cutFromIn = cuttable && requestedIn - (lower ?? 0) >= WORTH_CUTTING_IN ? wanted.nearestUpperTotalIn : null;
  const bought = cutFromIn ?? lower;
  const result = bought === null ? wanted : ask(bought);
  const pieces = result.orderable ? result.segmentsIn ?? [] : [];
  const last = pieces.length - 1;
  return {
    mode,
    lengthIn: result.orderable ? Math.min(result.requestedTotalIn, requestedIn) : null,
    piecesIn: cutFromIn === null ? pieces : pieces.map((piece, index) => (index === last ? roundTo(piece - cutFromIn + requestedIn, 3) : piece)),
    minimumPieces: result.minimumPieces,
    cutFromIn,
  };
}

/** The answer when every rule that may apply gives the same one; otherwise the length stays unknown. */
function agreed(results: OrderableLength[]): OrderableLength {
  const [first] = results;
  if (results.every((item) => JSON.stringify(item) === JSON.stringify(first))) return first;
  const pieces = results.flatMap((item) => item.minimumPieces ?? []);
  return { mode: first.mode, lengthIn: null, piecesIn: [], minimumPieces: pieces.length > 0 ? Math.min(...pieces) : null, cutFromIn: null };
}

/** Products sold in one length: as many whole ones as fit. */
function fixedPieces(family: LightFamily, { citation }: LightOption, pieceIn: number, requestedIn: number): LengthOrder {
  const count = wholePieces(requestedIn, pieceIn);
  const verified = family.review === "verified";
  const piece = citation ? { value: pieceIn, citation, verified } : null;
  return {
    lengths: [
      {
        mode: null,
        lengthIn: count > 0 ? roundTo(count * pieceIn, 3) : null,
        piecesIn: Array.from({ length: count }, () => pieceIn),
        minimumPieces: Math.max(1, count),
        cutFromIn: null,
      },
    ],
    shortest: piece,
    longest: piece,
    citations: citation ? [citation] : [],
    unverified: !verified,
  };
}

/** The limit in the length rule where it differs, because that one is about this version; otherwise the one for the whole family. */
function lengthLimit(library: Library, record: Family, candidates: Candidate[], side: "minLengthIn" | "maxLengthIn"): CitedNumber | null {
  const printed = citedNumber(library, record, `linear.${side}`);
  const values = unique(candidates.map(({ variant }) => variant[side]));
  if (values.length !== 1 || values[0] === printed?.value) return printed;
  const { rule } = candidates[0];
  return { value: values[0], citation: citationOf(library, rule.source), verified: isVerified(rule) };
}

export function lengthOrder(library: Library, family: LightFamily, option: LightOption, requestedIn: number): LengthOrder {
  if (requestedIn <= 0) return NOTHING_KNOWN;
  if (option.pieceLength) return fixedPieces(family, option, inchesOf(option.pieceLength), requestedIn);
  const record = libraryFamily(library, family);
  if (!record) return NOTHING_KNOWN;

  const names = ruleVariants(family, option);
  const candidates: Candidate[] = rulesFor(library, "linear-ordering", record).flatMap((rule) =>
    rule.params.variants.filter((variant) => names.includes(variant.variant)).map((variant) => ({ rule, variant })),
  );
  const modes: Array<LengthMode | null> = candidates.length > 0 ? candidates[0].variant.lengthModes ?? [null] : [];
  const cuttable = candidates.length > 0 ? cutOnSite(library, record) : null;
  const shortest = cuttable ? null : lengthLimit(library, record, candidates, "minLengthIn");
  const longest = lengthLimit(library, record, candidates, "maxLengthIn");
  const printed = [shortest, longest, cuttable].flatMap((fact) => fact ?? []);

  return {
    lengths: modes.map((mode) => agreed(candidates.map((candidate) => evaluate(candidate, requestedIn, mode, cuttable !== null)))),
    shortest,
    longest,
    citations: uniqueCitations([
      ...candidates.map(({ rule }) => citationOf(library, rule.source)),
      ...printed.map(({ citation }) => citation),
    ]),
    unverified: candidates.some(({ rule }) => !isVerified(rule)) || printed.some(({ verified }) => !verified),
  };
}
