/**
 * Controlled vocabulary for product/family specs.
 *
 * Every spec stored in the library must use a key from this registry, with the
 * registry's value type and unit. Rules read specs by these keys, so adding an
 * ad-hoc key (or a value in the wrong unit) would silently break them; the
 * validator rejects both. To add one, add it here in the same pull request.
 */

export const UNITS = [
  "W",
  "V",
  "A",
  "lm",
  "K",
  "in",
  "mm",
  "ft",
  "lb",
  "ohm",
  "dB",
  "Hz",
  "deg",
  "%",
] as const;

export type Unit = (typeof UNITS)[number];

export const DIMMING_METHODS = [
  // Source says phase dimming but does not identify leading/forward vs trailing/reverse edge.
  "phase",
  "forward-phase",
  "reverse-phase",
  "0-10v",
  // European spelling of the same analog method; kept apart because sheets do.
  "1-10v",
  // Source says DALI without naming the DALI-2 standard.
  "dali",
  "dali-2",
  "dmx",
  "lutron-ecosystem",
  // Lutron's wireless protocol for Ketra, Rania, Lumaris and Orluna fixtures.
  "lutron-clear-connect-x",
  "non-dimming",
] as const;

export const ENVIRONMENT_RATINGS = [
  "dry",
  "damp",
  "wet",
  "submersible",
  "indoor",
  "outdoor",
  "pool-spa",
] as const;

export const LINEAR_LIGHT_ENGINES = [
  "static-white",
  "static-white-he",
  "dynamic-white-tunable",
  "warm-dim",
  "rgb",
  "rgbw",
  "rgbw-he",
  "static-color",
] as const;

/** How a light's color can change. A family can offer several, one per fixture. */
export const LED_COLOR_MODES = [
  "static-white",
  "warm-dim",
  "tunable-white",
  "rgb-tunable-white",
  "full-spectrum",
] as const;

/** Color temperature range in kelvin, low to high: "1800-3000". */
export function isCctRange(range: string) {
  if (!/^\d{4,5}-\d{4,5}$/.test(range)) return false;
  const [low, high] = range.split("-").map(Number);
  return low < high;
}

/** "wide 10.21 x 6.45": the maker's word for a size, its width and its height. */
const isShadeSize = (entry: string) => /^[a-z]+ \d+(\.\d+)? x \d+(\.\d+)?$/.test(entry);

export type SpecDefinition =
  | { label: string; type: "number"; unit?: Unit }
  | { label: string; type: "number[]"; unit?: Unit }
  | { label: string; type: "string" }
  | { label: string; type: "boolean" }
  | { label: string; type: "string[]"; allowed?: readonly string[]; accepts?: (entry: string) => boolean };

export const SPEC_REGISTRY = {
  "dimming.ratedLoadIncandescentW": {
    label: "Rated load, incandescent/halogen",
    type: "number",
    unit: "W",
  },
  "dimming.ratedLoadLedW": {
    label: "Rated load, LED (published)",
    type: "number",
    unit: "W",
  },
  "dimming.methods": {
    label: "Supported dimming methods",
    type: "string[]",
    allowed: DIMMING_METHODS,
  },
  "dimming.tunableMethods": {
    label: "Dimming methods of the tunable versions, when they take fewer",
    type: "string[]",
    allowed: DIMMING_METHODS,
  },
  "dimming.minLevelsPct": {
    label: "Lowest dimming levels (depends on the driver)",
    type: "number[]",
    unit: "%",
  },
  "led.inputPowerW": {
    label: "Input power per unit",
    type: "number",
    unit: "W",
  },
  "led.lumens": { label: "Delivered lumens", type: "number", unit: "lm" },
  "led.cctK": { label: "Correlated color temperature", type: "number", unit: "K" },
  "led.cri": { label: "Color rendering index (Ra)", type: "number" },
  "led.criOptions": { label: "Color rendering choices (Ra)", type: "number[]" },
  "led.r9": { label: "Red rendering (R9)", type: "number" },
  "led.cctOptionsK": { label: "White color temperatures", type: "number[]", unit: "K" },
  "led.colorModes": {
    label: "Color control offered",
    type: "string[]",
    allowed: LED_COLOR_MODES,
  },
  "led.warmDimRangesK": {
    label: "Warm-dim ranges, kelvin",
    type: "string[]",
    accepts: isCctRange,
  },
  "led.tunableRangesK": {
    label: "Tunable ranges, kelvin",
    type: "string[]",
    accepts: isCctRange,
  },
  "led.outputOptions": { label: "Output or wattage options, as printed", type: "string[]" },
  "optics.apertureIn": { label: "Aperture", type: "number", unit: "in" },
  "optics.beamOptions": { label: "Beams, as printed", type: "string[]" },
  "optics.lensOptions": { label: "Lenses, louvers and films", type: "string[]" },
  "optics.maxTiltDeg": { label: "Largest tilt", type: "number", unit: "deg" },
  "optics.rotationDeg": { label: "Rotation", type: "number", unit: "deg" },
  "optics.cellCount": { label: "Light cells or lamps in a row", type: "number" },
  "linear.minLengthIn": {
    label: "Minimum orderable fixture length",
    type: "number",
    unit: "in",
  },
  "linear.maxLengthIn": {
    label: "Maximum orderable fixture length",
    type: "number",
    unit: "in",
  },
  "linear.lengthIncrementIn": {
    label: "Length increment",
    type: "number",
    unit: "in",
  },
  // One for each of the family's ring diameters, in the same order.
  "linear.ringStripLengthsFt": { label: "Strip in a ring of each diameter", type: "number[]", unit: "ft" },
  "linear.bendRadiusIn": {
    label: "Minimum bend radius",
    type: "number",
    unit: "in",
  },
  "linear.lightEngines": {
    label: "Available linear-light engines",
    type: "string[]",
    allowed: LINEAR_LIGHT_ENGINES,
  },
  "environment.ratings": {
    label: "Environmental ratings",
    type: "string[]",
    allowed: ENVIRONMENT_RATINGS,
  },
  "environment.ipRatings": { label: "IP ratings", type: "string[]" },
  "certification.listings": { label: "Listings and certifications", type: "string[]" },
  "finish.options": { label: "Finishes", type: "string[]" },
  "electrical.inputVoltage": { label: "Input voltage, as printed", type: "string" },
  "electrical.outputVoltageV": {
    label: "Nominal output voltage",
    type: "number",
    unit: "V",
  },
  "electrical.adjustableOutputMinV": {
    label: "Minimum adjustable output voltage",
    type: "number",
    unit: "V",
  },
  "electrical.adjustableOutputMaxV": {
    label: "Maximum adjustable output voltage",
    type: "number",
    unit: "V",
  },
  "installation.minimumAdjacentSpacingIn": {
    label: "Minimum adjacent power-supply spacing",
    type: "number",
    unit: "in",
  },
  "physical.cutoutDiameterIn": {
    label: "Ceiling cutout diameter",
    type: "number",
    unit: "in",
  },
  "physical.widthIn": { label: "Visible width or trim diameter", type: "number", unit: "in" },
  "physical.heightIn": { label: "Fixture height", type: "number", unit: "in" },
  // For a light that is longer than it is wide; `physical.widthIn` is its long side then.
  "physical.shortSideIn": { label: "Short side", type: "number", unit: "in" },
  "physical.headDiameterIn": { label: "Width of each lamp, for several on one plate", type: "number", unit: "in" },
  "physical.housingWidthIn": { label: "Width of the housing above a shade", type: "number", unit: "in" },
  "physical.diffuserHeightIn": { label: "Height of the glowing lower part", type: "number", unit: "in" },
  // Which one a row is for stands in its label: "750 lm Flood (40°), wide shade".
  "physical.shadeSizesIn": { label: "Shade sizes, width x height in inches", type: "string[]", accepts: isShadeSize },
  "physical.suspensionLengthsIn": { label: "Cable and stem lengths", type: "number[]", unit: "in" },
  "physical.longestCableIn": { label: "Longest cable to order", type: "number", unit: "in" },
  "physical.longestStemIn": { label: "Longest stem to order", type: "number", unit: "in" },
  "physical.ringDiametersIn": { label: "Ring diameters", type: "number[]", unit: "in" },
  "physical.cordStemIn": { label: "Stem at the end of the cable", type: "number", unit: "in" },
  "physical.housingHeightIn": {
    label: "Height needed above the ceiling",
    type: "number",
    unit: "in",
  },
  "physical.weightLb": { label: "Weight", type: "number", unit: "lb" },
} as const satisfies Record<string, SpecDefinition>;

export type SpecKey = keyof typeof SPEC_REGISTRY;

export function isSpecKey(key: string): key is SpecKey {
  return Object.prototype.hasOwnProperty.call(SPEC_REGISTRY, key);
}
