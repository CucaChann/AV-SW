import { z } from "zod";
import { DIMMING_METHODS, LED_COLOR_MODES, UNITS, isCctRange } from "./specs";

/**
 * AV-SW product library schema, version 1.
 *
 * Design principles (see docs/PRODUCT-LIBRARY.md):
 * - Facts, relationships and rules are separate records.
 * - Every value points at a declared source (URL/document + revision).
 * - Every record carries a review state; only a person can mark it verified.
 * - Structural checks live here; cross-record checks live in validate.ts.
 */

export const LIBRARY_SCHEMA_VERSION = 1;

/** Agent names that may propose records but never verify them. */
export const AI_AGENTS = ["claude", "anthropic", "chatgpt", "gpt", "codex", "openai", "copilot", "gemini"] as const;

const id = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "ids must be lowercase kebab-case");
const isoDate = z.iso.date();
const text = z.string().trim().min(1);

export const SOURCE_KINDS = [
  "manufacturer-web",
  "spec-sheet",
  "install-guide",
  "compatibility-guide",
  "submittal",
  // Light measurements (IES files). The files stay with the maker; see measuredLightSchema.
  "photometric-file",
  "price-list",
  "vendor-quote",
  "internal-standard",
] as const;

/** A document or page that facts are taken from. Declared once, referenced by id. */
export const sourceSchema = z.strictObject({
  id,
  kind: z.enum(SOURCE_KINDS),
  title: text,
  /** Manufacturer id, or "internal" for AV-SW design standards. */
  publisher: text,
  url: z.url().optional(),
  /** Document revision/date as printed on the source, e.g. "Rev C 2025-03". */
  documentRevision: text.optional(),
  /** When a person last read this source. Required before anything citing it is verified. */
  accessedOn: isoDate.optional(),
  notes: text.optional(),
});

/** Points a value at a source. `excerpt` must be copied verbatim, never paraphrased. */
export const sourceRefSchema = z.strictObject({
  sourceId: id,
  /** Where in the source: page, table, section, or on-page heading. */
  locator: text.optional(),
  excerpt: text.optional(),
});

const reviewBase = {
  proposedBy: text,
  proposedOn: isoDate,
  notes: text.optional(),
};

export const reviewSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("proposed"), ...reviewBase }),
  z.strictObject({
    status: z.literal("verified"),
    ...reviewBase,
    verifiedBy: text,
    verifiedOn: isoDate,
  }),
]);

export const factSchema = z.strictObject({
  value: z.union([z.number(), z.string(), z.boolean(), z.array(z.string()), z.array(z.number())]),
  unit: z.enum(UNITS).optional(),
  source: sourceRefSchema,
  notes: text.optional(),
});

/** Matches library items; every field given must match. */
export const selectorSchema = z
  .strictObject({
    manufacturerId: id.optional(),
    ecosystemId: id.optional(),
    familyId: id.optional(),
    productId: id.optional(),
  })
  .refine(
    (s) => Boolean(s.manufacturerId || s.ecosystemId || s.familyId || s.productId),
    "selector must name a manufacturerId, ecosystemId, familyId or productId",
  );

export const CATEGORIES = [
  "control.processor",
  "control.keypad",
  "control.dimmer",
  "control.power-module",
  "shading.shade",
  "lighting.downlight",
  "lighting.linear",
  "lighting.fixture",
  "lighting.power-supply",
  "audio.speaker",
  "audio.amplifier",
  "network.gateway",
  "network.switch",
  "network.access-point",
  "video.display",
  "video.mount",
] as const;

export const LIGHT_MOUNTINGS = [
  "recessed-ceiling",
  "surface-ceiling",
  /** Hangs from the ceiling: cylinders, domes, linear profiles on cables. */
  "pendant",
  "track",
  "linear-recessed",
  "linear-surface",
  "cove",
  /** On the wall: cylinders that shine up and down, sconces. */
  "wall",
  /** Recessed into a wall close to the floor or a stair. */
  "step",
  "in-ground",
  /** A lamp that screws into a decorative fixture. */
  "lamp",
] as const;

export const LIGHT_DISTRIBUTIONS = [
  "spot",
  "wall-wash",
  "linear-diffuse",
  "linear-optic",
  "omni",
] as const;

const specsSchema = z.record(z.string(), factSchema);

const positive = z.number().gt(0);
const degrees = z.number().min(0).max(180);

/**
 * Output in other color temperatures as the maker prints it: factors, lumens or
 * lumens per foot. Holds every entry of the printed table, also the one a row
 * was measured at, because the others are worked out from it.
 */
export const outputByCctSchema = z
  .strictObject({
    unit: z.enum(["factor", "lm", "lm/ft"]),
    values: z.array(
      z.strictObject({
        cctK: positive,
        value: positive,
        /** CRI in this color temperature. A table with a column for each CRI is read in the row's own. */
        cri: positive.optional(),
      }),
    ),
    source: sourceRefSchema,
    notes: text.optional(),
  })
  .refine(
    ({ values }) => new Set(values.map(({ cctK, cri }) => `${cctK} ${cri}`)).size === values.length,
    "give each color temperature once, or once for each CRI",
  );

/** Where the maker puts a wall washer: distance from the wall, distance apart, tilt toward the wall. */
export const wallWashSchema = z
  .strictObject({
    setbackIn: positive.optional(),
    spacingIn: positive.optional(),
    tiltDeg: degrees.optional(),
    source: sourceRefSchema,
    notes: text.optional(),
  })
  .refine((layout) => Boolean(layout.setbackIn || layout.spacingIn || layout.tiltDeg), "give a setback, a spacing or a tilt");

/** The power supply to order with a light that doesn't run from the line. */
export const supplySchema = z.strictObject({
  text,
  /** The maker asks for one supply for every light, so their number is known. */
  perLight: z.boolean().optional(),
  voltageV: positive.optional(),
  source: sourceRefSchema,
});

/**
 * What a sheet says about ordering and using a light. On a family it counts for
 * every row. A row's own replaces it, except its ordering notes: those come on top.
 */
const usage = {
  outputByCct: outputByCctSchema.optional(),
  wallWash: wallWashSchema.optional(),
  supply: supplySchema.optional(),
  /**
   * What a person has to know before ordering, in plain words. A `warning` makes
   * the order useless when nobody reads it. Remarks about the data go in `notes`.
   */
  orderingNotes: z.array(z.strictObject({ text, warning: z.boolean().optional(), source: sourceRefSchema })).optional(),
};

export const manufacturerSchema = z.strictObject({
  id,
  name: text,
  brands: z.array(text).default([]),
  website: z.url().optional(),
});

export const ecosystemSchema = z.strictObject({
  id,
  manufacturerId: id,
  name: text,
  description: text.optional(),
  source: sourceRefSchema,
  review: reviewSchema,
});

export const familySchema = z.strictObject({
  id,
  manufacturerId: id,
  ecosystemIds: z.array(id).default([]),
  name: text,
  /** Name it is sold under, when that isn't the manufacturer's: "Ketra", "Element". */
  brand: text.optional(),
  category: z.enum(CATEGORIES),
  description: text.optional(),
  /** Lighting: how it goes in. */
  mounting: z.enum(LIGHT_MOUNTINGS).optional(),
  /** The maker's page for the product. */
  productPage: z.url().optional(),
  /** Where the maker offers IES files for download. */
  photometricFiles: z.array(z.url()).optional(),
  /** Specs shared by every product in the family. */
  specs: specsSchema.default({}),
  ...usage,
  source: sourceRefSchema,
  review: reviewSchema,
});

/**
 * Beam shape read from a maker's IES file: where the light is brightest, and how
 * far from there it falls to half and to a tenth. Enough to rebuild the beam for
 * a preview; final numbers still come from the file itself.
 */
export const measuredLightSchema = z.strictObject({
  /** Lumens in the file; per foot for linear light. */
  lumens: positive.optional(),
  lumensPerFt: positive.optional(),
  /** Brightest direction, away from the aim axis toward the side the light leans to. */
  peakDeg: degrees,
  peakCdPerLumen: positive,
  /** Angle from the peak to half of it: back across the axis, then onward. */
  half: z.tuple([degrees, degrees]),
  /** The same to a tenth of the peak. */
  tenth: z.tuple([degrees, degrees]),
  /** At right angles to the lean; along the run for linear light. */
  sideHalf: degrees,
  sideTenth: degrees,
  /** The locator names the file. */
  source: sourceRefSchema,
  notes: text.optional(),
});

/**
 * One light output a maker publishes for a family: a beam, wattage and color
 * with the lumens that go with them. Numbers stay as printed; what the sheet
 * doesn't print is left out.
 */
export const photometrySchema = z
  .strictObject({
    id,
    familyId: id,
    label: text,
    distribution: z.enum(LIGHT_DISTRIBUTIONS),
    /** Set where a family has fixed and aimable versions. */
    aiming: z.enum(["fixed", "adjustable"]).optional(),
    colorMode: z.enum(LED_COLOR_MODES).optional(),
    beamAngleDeg: degrees.optional(),
    fieldAngleDeg: degrees.optional(),
    lumens: positive.optional(),
    lumensPerFt: positive.optional(),
    inputPowerW: positive.optional(),
    wattsPerFt: positive.optional(),
    /** Color temperature the lumens belong to. */
    cctK: positive.optional(),
    /** Warm-dim or tunable rows: the range the light moves through, "1800-3000". */
    cctRangeK: z.string().refine(isCctRange, 'write ranges low to high: "1800-3000"').optional(),
    centerBeamCd: positive.optional(),
    cri: positive.optional(),
    lens: text.optional(),
    /** A lens or extrusion whose sheet only prints the share of light it takes from another row. */
    lightLoss: z.strictObject({ pct: z.number().gt(0).lt(100), fromId: id }).optional(),
    /** Code or pattern that orders this version, complete and exactly as printed. */
    orderCode: text.optional(),
    /** The part of the code that names this output, when the sheet prints no complete one: "7WDC", "9010D". */
    packageCode: text.optional(),
    /** Dimming this version takes, instead of the family's list. */
    dimmingMethods: z.strictObject({ value: z.array(z.enum(DIMMING_METHODS)).min(1), source: sourceRefSchema, notes: text.optional() }).optional(),
    /** Light sources and color temperatures the family comes in, but not with this optic or output. */
    notOfferedIn: z
      .strictObject({
        colorModes: z.array(z.enum(LED_COLOR_MODES)).optional(),
        cctK: z.array(positive).optional(),
        source: sourceRefSchema,
        notes: text.optional(),
      })
      .refine((not) => Boolean(not.colorModes?.length || not.cctK?.length), "name the color modes or color temperatures it isn't offered in")
      .optional(),
    ...usage,
    /** For products sold in sizes: aperture, or length of a fixed-length piece. */
    apertureIn: positive.optional(),
    lengthIn: positive.optional(),
    /** How many light cells or small lamps a bar of that length has in a row. One number for all lengths goes in the family's optics.cellCount. */
    cellCount: z.number().int().gt(1).optional(),
    /** The longest it is made with this output, where the family also comes longer. */
    maxLengthIn: z.strictObject({ value: positive, source: sourceRefSchema }).optional(),
    notes: text.optional(),
    source: sourceRefSchema,
    measured: measuredLightSchema.optional(),
    review: reviewSchema,
  })
  .refine((row) => !(row.lumens && row.lumensPerFt), "give lumens or lumensPerFt, not both")
  .refine((row) => !(row.lightLoss && (row.lumens || row.lumensPerFt)), "leave lightLoss out when the row prints its own lumens")
  .refine((row) => !(row.cellCount && !row.lengthIn), "cellCount goes with lengthIn; one number for the whole family is optics.cellCount");

export const productSchema = z.strictObject({
  id,
  manufacturerId: id,
  familyId: id,
  /** Orderable model / part number exactly as the manufacturer prints it. */
  model: text,
  name: text,
  category: z.enum(CATEGORIES),
  lifecycle: z.enum(["current", "discontinued", "unknown"]).default("unknown"),
  specs: specsSchema.default({}),
  documents: z.array(sourceRefSchema).default([]),
  source: sourceRefSchema,
  review: reviewSchema,
});

export const requirementSchema = z.strictObject({
  id,
  subject: selectorSchema,
  kind: z.enum(["control", "power", "mounting", "accessory", "network", "wiring", "other"]),
  description: text,
  /** Any one of these satisfies the requirement. */
  satisfiedBy: z.array(selectorSchema).default([]),
  source: sourceRefSchema,
  review: reviewSchema,
});

export const compatibilitySchema = z.strictObject({
  id,
  a: selectorSchema,
  b: selectorSchema,
  relation: z.enum(["compatible", "conditional", "incompatible"]),
  conditions: z.array(text).default([]),
  /** Deterministic rules that must pass for the pairing to be valid. */
  ruleIds: z.array(id).default([]),
  source: sourceRefSchema,
  review: reviewSchema,
});

export const alternativeSchema = z.strictObject({
  id,
  original: selectorSchema,
  alternative: selectorSchema,
  kind: z.enum(["direct-replacement", "functional-equivalent", "upgrade", "value-engineering"]),
  tradeoffs: z.array(text).default([]),
  source: sourceRefSchema,
  review: reviewSchema,
});

const ruleBase = {
  id,
  title: text,
  description: text,
  severity: z.enum(["error", "warning"]),
  source: sourceRefSchema,
  review: reviewSchema,
};

/**
 * Dimmer capacity for LED loads: use the dimmer's published LED rating; if it
 * has none, derate its incandescent rating by `deratingWithoutLedRating`.
 */
export const dimmerLedCapacityRuleSchema = z.strictObject({
  ...ruleBase,
  kind: z.literal("dimmer-led-capacity"),
  /** Loads the rule applies to. */
  load: selectorSchema,
  /** Dimmers the rule applies to; omit for any dimmer. */
  control: selectorSchema.optional(),
  params: z.strictObject({
    deratingWithoutLedRating: z.number().gt(0).lte(1),
  }),
});

/**
 * Manufacturer ordering constraints for one linear-light family. A variant
 * without lengthIncrementIn can still enforce min/max, but AV-SW must not claim
 * an arbitrary requested length is orderable.
 */
export const linearOrderingRuleSchema = z.strictObject({
  ...ruleBase,
  kind: z.literal("linear-ordering"),
  load: selectorSchema,
  params: z.strictObject({
    variants: z.array(
      z.strictObject({
        variant: text,
        minLengthIn: z.number().gt(0),
        maxLengthIn: z.number().gt(0),
        lengthIncrementIn: z.number().gt(0).optional(),
        lengthModes: z.array(z.enum(["exact", "optimal"])).min(1).optional(),
        /** True when "optimal" requires a manufacturer chart not encoded as numeric data. */
        optimalRequiresChart: z.boolean().optional(),
      }),
    ).min(1),
  }),
});

/**
 * A power-supply family made of one or more independently limited Class 2
 * outputs. Total nameplate watts alone are not enough to decide whether loads
 * fit; every output limit must also pass.
 */
export const powerSupplyOutputGroupingRuleSchema = z.strictObject({
  ...ruleBase,
  kind: z.literal("power-supply-output-grouping"),
  load: selectorSchema,
  params: z.strictObject({
    voltageV: z.number().gt(0),
    configurations: z.array(
      z.strictObject({
        totalCapacityW: z.number().gt(0),
        outputCount: z.number().int().positive(),
        maxPerOutputW: z.number().gt(0),
      }),
    ).min(1),
  }),
});

/**
 * Manufacturer voltage-drop design targets. This rule deliberately does not
 * include conductor resistance; until sourced wire data is available, callers
 * may pass a calculated/observed drop and AV-SW only judges it against the
 * published target.
 */
export const voltageDropGuidanceRuleSchema = z.strictObject({
  ...ruleBase,
  kind: z.literal("voltage-drop-guidance"),
  load: selectorSchema,
  params: z.strictObject({
    nominalVoltageV: z.number().gt(0),
    allowedDropPercents: z.array(z.number().gt(0).lt(100)).min(1),
    defaultDropPercent: z.number().gt(0).lt(100),
    dimmerVoltageFactor: z.number().gt(0).lte(1),
  }),
});

export const ruleSchema = z.discriminatedUnion("kind", [
  dimmerLedCapacityRuleSchema,
  linearOrderingRuleSchema,
  powerSupplyOutputGroupingRuleSchema,
  voltageDropGuidanceRuleSchema,
]);

export const libraryFileSchema = z.strictObject({
  $schema: z.string().optional(),
  schemaVersion: z.literal(LIBRARY_SCHEMA_VERSION),
  manufacturers: z.array(manufacturerSchema).default([]),
  sources: z.array(sourceSchema).default([]),
  ecosystems: z.array(ecosystemSchema).default([]),
  families: z.array(familySchema).default([]),
  products: z.array(productSchema).default([]),
  photometry: z.array(photometrySchema).default([]),
  requirements: z.array(requirementSchema).default([]),
  compatibility: z.array(compatibilitySchema).default([]),
  alternatives: z.array(alternativeSchema).default([]),
  rules: z.array(ruleSchema).default([]),
});

export type Source = z.infer<typeof sourceSchema>;
export type SourceRef = z.infer<typeof sourceRefSchema>;
export type Review = z.infer<typeof reviewSchema>;
export type Fact = z.infer<typeof factSchema>;
export type Selector = z.infer<typeof selectorSchema>;
export type Manufacturer = z.infer<typeof manufacturerSchema>;
export type Ecosystem = z.infer<typeof ecosystemSchema>;
export type Family = z.infer<typeof familySchema>;
export type Product = z.infer<typeof productSchema>;
export type OutputByCct = z.infer<typeof outputByCctSchema>;
export type MeasuredLight = z.infer<typeof measuredLightSchema>;
export type Photometry = z.infer<typeof photometrySchema>;
export type Requirement = z.infer<typeof requirementSchema>;
export type Compatibility = z.infer<typeof compatibilitySchema>;
export type Alternative = z.infer<typeof alternativeSchema>;
export type DimmerLedCapacityRule = z.infer<typeof dimmerLedCapacityRuleSchema>;
export type LinearOrderingRule = z.infer<typeof linearOrderingRuleSchema>;
export type PowerSupplyOutputGroupingRule = z.infer<typeof powerSupplyOutputGroupingRuleSchema>;
export type VoltageDropGuidanceRule = z.infer<typeof voltageDropGuidanceRuleSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type LibraryFile = z.infer<typeof libraryFileSchema>;

/** All library files merged. */
export type Library = Omit<LibraryFile, "$schema" | "schemaVersion">;
