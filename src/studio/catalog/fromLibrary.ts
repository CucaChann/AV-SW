/**
 * Offers the product library's lights in the studio.
 *
 * The library keeps one record per product line. The studio needs one entry per
 * light source, because static white, warm-dim and tunable versions of the same
 * product dim and color differently. They share a `libraryId`.
 */
import { cctFactors, isVerified, lightOutput, numberListSpec, numberSpec, textListSpec } from "../../library/query";
import type { Family, Library, MeasuredLight, Photometry, SourceRef } from "../../library/schema";
import type { DIMMING_METHODS, LED_COLOR_MODES } from "../../library/specs";
import type { ControlType } from "../model/types";
import { inches } from "../model/units";
import type { MeasuredBeam } from "../photometry/distribution";
import { FORMS } from "./forms";
import type { Citation, CitedText, ColorMode, FixtureForm, LightFamily, LightOption, PrintedRow, PrintedSize } from "./types";

type LedMode = (typeof LED_COLOR_MODES)[number];
type DimmingMethod = (typeof DIMMING_METHODS)[number];

const LIGHT_SOURCES: Record<LedMode, { mode: ColorMode; name: string }> = {
  "static-white": { mode: "static", name: "Static white" },
  "warm-dim": { mode: "warm-dim", name: "Warm dim" },
  "tunable-white": { mode: "tunable", name: "Tunable white" },
  "rgb-tunable-white": { mode: "full-color", name: "Color and tunable white" },
  "full-spectrum": { mode: "full-color", name: "Full spectrum" },
};

const CONTROLS: Record<DimmingMethod, ControlType> = {
  phase: "phase",
  "forward-phase": "phase",
  "reverse-phase": "phase",
  "0-10v": "0-10v",
  "1-10v": "0-10v",
  dali: "dali",
  "dali-2": "dali",
  dmx: "dmx",
  "lutron-ecosystem": "lutron-ecosystem",
  "lutron-clear-connect-x": "lutron-ketra",
  "non-dimming": "switched",
};

const controlTypes = (methods: readonly DimmingMethod[]) => [...new Set(methods.map((method) => CONTROLS[method]))];

/** A light source a line is sold with, and the outputs that describe it. */
type Version = {
  led: LedMode;
  /** "1800-3000" */
  range?: string;
  rows: Photometry[];
  /** Light source the rows belong to, when the library has none for this one. */
  borrowedFrom?: string;
};

const versionKey = (led: LedMode, range?: string) => (range ? `${led}-${range}` : led);

const bounds = (range: string | undefined): [number, number] | undefined => {
  if (!range) return undefined;
  const [low, high] = range.split("-").map(Number);
  return [low, high];
};

/** "Warm dim, 3000 to 1800 K": warm dim starts at its brightest white. */
function lightSourceName({ led, range }: Pick<Version, "led" | "range">) {
  const { name } = LIGHT_SOURCES[led];
  const ends = bounds(range);
  if (!ends) return name;
  const [from, to] = led === "warm-dim" ? [ends[1], ends[0]] : ends;
  return `${name}, ${from} to ${to} K`;
}

/** Parts of a version's name that only hold for its own light source: "90+ CRI", "warm dim 3000-1800K". */
const OWN_LIGHT = /\bCRI\b|\b\d{4}\s?K\b|\bwarm dim\b|\btunable\b/i;

const withoutLight = (label: string) => label.split(", ").filter((part) => !OWN_LIGHT.test(part)).join(", ") || label;

/** The rows another light source can borrow. Where only the light sets two apart the dimmer one is enough, so a preview doesn't promise too much. */
function rowsToLend(library: Library, rows: Photometry[], borrower: LedMode): Photometry[] {
  const brightness = (row: Photometry) => {
    const { lumens, lumensPerFt } = lightOutput(library, row);
    return lumens ?? lumensPerFt ?? Infinity;
  };
  const byName = new Map<string, Photometry>();
  for (const row of rows) {
    if (row.notOfferedIn?.colorModes?.includes(borrower)) continue;
    const name = withoutLight(row.label);
    const same = byName.get(name);
    if (!same || brightness(row) < brightness(same)) byName.set(name, row);
  }
  return [...byName.values()];
}

function versionsOf(library: Library, family: Family, rows: Photometry[]): Version[] {
  const versions = new Map<string, Version>();
  for (const row of rows) {
    const led = row.colorMode ?? "static-white";
    const key = versionKey(led, row.cctRangeK);
    const version = versions.get(key) ?? { led, range: row.cctRangeK, rows: [] };
    version.rows.push(row);
    versions.set(key, version);
  }

  // Light sources a sheet offers that have no output in the library. They are worth
  // offering, on the closest numbers there are, as long as the schedule says so.
  const published = [...versions.values()];
  const listed: Array<[LedMode, string]> = [
    ...(textListSpec(family, "led.warmDimRangesK")?.value ?? []).map((range): [LedMode, string] => ["warm-dim", range]),
    ...(textListSpec(family, "led.tunableRangesK")?.value ?? []).map((range): [LedMode, string] => ["tunable-white", range]),
  ];
  for (const [led, range] of listed) {
    if (published.some((version) => version.range === range)) continue;
    const closest = published.find((version) => version.led === led) ?? published.find((version) => version.led === "static-white");
    const lent = closest ? rowsToLend(library, closest.rows, led) : [];
    if (closest && lent.length > 0) versions.set(versionKey(led, range), { led, range, rows: lent, borrowedFrom: lightSourceName(closest) });
  }
  return [...versions.values()];
}

type Mounting = NonNullable<Family["mounting"]>;

const recessed = (row: Photometry): FixtureForm => (row.distribution === "wall-wash" ? "wall-washer" : row.aiming === "adjustable" ? "adjustable" : "downlight");

/** What hangs or sits on a wall and isn't a plain cylinder says so in the name of its version. */
const NAMED: Array<{ mounting: Mounting; name: RegExp; form: FixtureForm }> = [
  { mounting: "pendant", name: /\bshade\b/i, form: "pendant-shade" },
  { mounting: "pendant", name: /\bring\b/i, form: "pendant-ring" },
  { mounting: "pendant", name: /\bglass (ball|globe)\b/i, form: "pendant-globe" },
  { mounting: "wall", name: /\bup and down\b/i, form: "wall-up-down" },
  { mounting: "wall", name: /\bglass (ball|globe)\b/i, form: "wall-globe" },
  { mounting: "wall", name: /\bopal glass\b/i, form: "wall-panel" },
];

const named = (at: Mounting, { label, lengthIn }: Photometry): FixtureForm | undefined =>
  // Only what hangs level has a length besides its height.
  NAMED.find(({ mounting, name }) => mounting === at && name.test(label))?.form ?? (at === "pendant" && lengthIn ? "pendant-bar" : undefined);

/** What a light looks like and where the panel lists it, by how it mounts. Linear light is a run whatever it is mounted on. */
const MOUNTED: Record<Mounting, { form: (row: Photometry) => FixtureForm; group: LightFamily["group"] }> = {
  "recessed-ceiling": { form: recessed, group: "Recessed" },
  "surface-ceiling": { form: () => "surface", group: "Track and surface" },
  track: { form: () => "track", group: "Track and surface" },
  pendant: { form: (row) => named("pendant", row) ?? "pendant-cylinder", group: "Pendants" },
  // One that lights the wall all around it is closer to an up-and-down light than to a spot.
  wall: { form: (row) => named("wall", row) ?? (row.distribution === "omni" ? "wall-up-down" : "wall-cylinder"), group: "Wall and step" },
  step: { form: () => "step", group: "Wall and step" },
  "in-ground": { form: () => "in-ground", group: "In-ground" },
  // Until someone says what it goes into, the usual: a shaded lamp, or a can in the ceiling for one with a beam.
  lamp: { form: ({ beamAngleDeg }) => (beamAngleDeg ? "downlight" : "table-lamp"), group: "Screw-in lamps" },
  "linear-recessed": { form: recessed, group: "Recessed" },
  "linear-surface": { form: () => "surface", group: "Track and surface" },
  cove: { form: () => "surface", group: "Track and surface" },
};

/** Shade of a version that is named after one of the sizes its sheet lists. */
function shadeSize(family: Family, { label }: Photometry) {
  for (const entry of textListSpec(family, "physical.shadeSizesIn")?.value ?? []) {
    const [name, width, , height] = entry.split(" ");
    if (new RegExp(`\\b${name} shade\\b`, "i").test(label)) return { width: inches(Number(width)), height: inches(Number(height)) };
  }
  return undefined;
}

/** Light by the foot that comes as one piece: bent into a ring, or as a tube that hangs upright. Nobody draws it from end to end. */
function wholeForm(family: Family): "ceiling-ring" | "pendant-hoop" | "pendant-loop" | "pendant-tube" | null {
  if (family.category !== "lighting.linear") return null;
  const ring = numberListSpec(family, "physical.ringDiametersIn") !== null;
  if (family.mounting === "linear-recessed") return ring ? "ceiling-ring" : null;
  if (family.mounting !== "pendant") return null;
  const upright = /\bhangs upright\b/i.test(family.description ?? "");
  if (ring) return upright ? "pendant-loop" : "pendant-hoop";
  return upright ? "pendant-tube" : null;
}

const isRun = (family: Family) => family.category === "lighting.linear" && wholeForm(family) === null;

const formOf = (family: Family, row: Photometry): FixtureForm =>
  wholeForm(family) ?? (isRun(family) || !family.mounting ? "linear" : MOUNTED[family.mounting].form(row));

/** A size that a tube or a ring comes in, inches, and how many feet of light that is. `strip` is how many the sheet counts for its load. */
type Size = { inches: number; feet: number; strip?: number };

/** Every diameter a ring is made in, or the lengths of an upright tube in whole feet. */
function sizesOf(family: Family, row: Photometry): Size[] {
  const rings = numberListSpec(family, "physical.ringDiametersIn");
  // The printed width is from outside to outside, the tube is measured along its middle.
  const strips = numberListSpec(family, "linear.ringStripLengthsFt");
  if (rings) return rings.value.map((inches, i) => ({ inches, feet: (Math.PI * (inches - (numberSpec(family, "physical.widthIn")?.value ?? 0))) / 12, strip: strips?.value[i] }));
  const [least = 12, most = 12, step = 1] = ["linear.minLengthIn", "linear.maxLengthIn", "linear.lengthIncrementIn"].map((key) => numberSpec(family, key)?.value);
  const longest = Math.min(most, row.maxLengthIn?.value ?? most);
  return Array.from({ length: Math.floor(longest / 12) }, (_, i) => ({ inches: (i + 1) * 12, feet: i + 1 })).filter(({ inches }) => inches >= least && (inches - least) % step === 0);
}

/** Half of its light goes up and half goes down. */
const shinesBothWays = (form: FixtureForm, { label }: Photometry) => (form === "wall-up-down" || form === "pendant-ring") && /\bup and\b.*\bdown\b/i.test(label);

/** Light that is only said to go everywhere leaves a flat glass, or an opening at each end, as an even spread. */
const spreadOf = (form: FixtureForm, row: Photometry): LightOption["distribution"] =>
  row.distribution === "omni" && (form === "wall-panel" || shinesBothWays(form, row)) ? "spot" : row.distribution;

/** Labels name the shape where a line comes in both. Up-and-down lights are boxes unless they are said to be round. */
const isSquareRow = ({ description = "" }: Family, form: FixtureForm, { label }: Photometry) =>
  /\bsquare\b/i.test(label) || (form === "wall-up-down" && !/\b(round|cylinder)\b/i.test(description));

/** Whether a version aims, where its form leaves that open. */
function aimsOf(form: FixtureForm, { aiming }: Photometry) {
  const { tilts } = FORMS[form];
  if (!tilts || form === "adjustable") return undefined;
  return tilts.always ? aiming !== "fixed" : aiming === "adjustable";
}

const groupOf = (family: Family): LightFamily["group"] => (isRun(family) || !family.mounting ? "Linear" : MOUNTED[family.mounting].group);

/** What a pendant hangs on, where the name of the version or the line says it. Most hang on a cable. */
function hangsOn({ description = "" }: Family, { label }: Photometry): "cable" | "stem" {
  const said = [label, description].find((text) => /\b(cable|cord|rod|stem)\b/i.test(text)) ?? "";
  return /\b(cable|cord)\b/i.test(said) ? "cable" : /\b(rod|stem)\b/i.test(said) ? "stem" : "cable";
}

const beamOf = ({ peakDeg, peakCdPerLumen, half, tenth, sideHalf, sideTenth }: MeasuredLight): MeasuredBeam => ({
  peakDeg,
  peakCdPerLumen,
  half,
  tenth,
  sideHalf,
  sideTenth,
});

const tidy = (value: number) => Math.round(value * 100) / 100;

function optionOf(library: Library, family: Family, version: Version, row: Photometry, cite: (ref: SourceRef) => Citation, size?: Size): LightOption {
  const form = formOf(family, row);
  const output = lightOutput(library, row);
  let { lumens, inputPowerW: watts, lumensPerFt, wattsPerFt } = output;
  const { borrowedFrom } = version;
  const assumptions: string[] = [];
  if (borrowedFrom) {
    const lender = `${borrowedFrom[0].toLowerCase()}${borrowedFrom.slice(1)}`;
    assumptions.push(`The library has no output for this light source yet, so the numbers are the ones for ${lender}; the order code has to come from the maker`);
  }
  if (version.led === "warm-dim" && !version.range) assumptions.push("The sheet doesn't say how warm it dims, so the preview keeps one color");
  if (output.basis === "file") assumptions.push("Lumens come from the maker's IES file");
  if (output.basis === "light-loss" && row.lightLoss) {
    assumptions.push(`Lumens are the bare product's less the ${row.lightLoss.pct}% the sheet prints as light loss`);
  }
  const pieceLength = form === "linear" ? row.lengthIn : undefined;
  if (pieceLength) {
    lumensPerFt ??= lumens && tidy(lumens / (pieceLength / 12));
    wattsPerFt ??= watts && tidy(watts / (pieceLength / 12));
    assumptions.push(`Sold as one ${pieceLength} in piece; its output is spread over that length`);
  }
  if (size) {
    lumens = lumensPerFt && Math.round(lumensPerFt * size.feet);
    watts = wattsPerFt && Math.round(wattsPerFt * (size.strip ?? size.feet) * 10) / 10;
    assumptions.push(
      size.strip
        ? `Lumens are the sheet's for a foot of light, times ${tidy(size.feet)} ft around the ring. Watts are for the ${size.strip} ft of strip that the sheet counts for this size`
        : `Lumens and watts are the sheet's for a foot of tube, times ${tidy(size.feet)} ft of it`,
    );
  }

  const citedText = ({ text, source }: { text: string; source: SourceRef }): CitedText => ({ text, citation: cite(source) });
  // Borrowed rows lend their beam and numbers. Code, CRI and ordering notes belong to the other light source.
  const ownRow = borrowedFrom ? undefined : row;
  // Another range of the same kind of light takes the same drivers.
  const methods = (row.colorMode ?? "static-white") === version.led ? row.dimmingMethods?.value : undefined;
  const byCct = ownRow && cctFactors(family, row);
  const orderingNotes = [...(family.orderingNotes ?? []), ...(ownRow?.orderingNotes ?? [])].map((note) => ({ ...citedText(note), warning: note.warning }));
  const supply = row.supply ?? family.supply;
  const layout = row.distribution === "wall-wash" ? row.wallWash ?? family.wallWash : undefined;

  const label = borrowedFrom ? withoutLight(row.label) : row.label;

  return {
    id: size ? `${row.id}:${size.inches}` : row.id,
    // Ceilings are measured in feet.
    label: size ? `${form === "ceiling-ring" ? `${tidy(size.inches / 12)} ft` : `${size.inches} in`}, ${label}` : label,
    distribution: spreadOf(form, row),
    form,
    beamDeg: row.beamAngleDeg,
    fieldDeg: row.fieldAngleDeg,
    ...(form === "linear" ? { lumensPerFt, wattsPerFt } : { lumens, watts }),
    measuredCctK: row.cctK,
    outputByCct: byCct ? { values: byCct.values, citation: cite(byCct.source) } : undefined,
    unavailableCctK: ownRow?.notOfferedIn?.cctK,
    centerBeamCd: row.centerBeamCd,
    cri: ownRow?.cri,
    lens: row.lens,
    orderCode: ownRow?.orderCode,
    packageCode: ownRow?.packageCode,
    controls: methods && controlTypes(methods),
    orderingNotes: orderingNotes.length > 0 ? orderingNotes : undefined,
    supply: supply && { ...citedText(supply), voltageV: supply.voltageV, perLight: supply.perLight },
    wallWash: layout && {
      setback: layout.setbackIn && inches(layout.setbackIn),
      spacing: layout.spacingIn && inches(layout.spacingIn),
      tiltDeg: layout.tiltDeg,
      citation: cite(layout.source),
    },
    aperture: row.apertureIn && inches(row.apertureIn),
    square: isSquareRow(family, form, row) || undefined,
    aims: aimsOf(form, row),
    ...(family.mounting === "pendant" ? hangingOf(family, row, cite) : {}),
    span: size ? inches(size.inches) : form === "track" && row.lengthIn ? inches(row.lengthIn) : undefined,
    cells: row.cellCount,
    shade: form === "pendant-shade" ? shadeSize(family, row) : undefined,
    bothWays: shinesBothWays(form, row) || undefined,
    opal: (form === "step" && /\bopal\b/i.test(`${row.label} ${family.description}`)) || undefined,
    pieceLength: pieceLength && inches(pieceLength),
    citation: cite(row.source),
    ...(row.measured ? { measured: beamOf(row.measured), measuredCitation: cite(row.measured.source) } : {}),
    assumptions: assumptions.length > 0 ? assumptions : undefined,
    notes: [row.notes, row.measured?.notes].filter(Boolean).join(" ") || undefined,
  };
}

function sizeOf(family: Family): PrintedSize {
  const metres = (key: string) => {
    const value = numberSpec(family, key)?.value;
    return value && inches(value);
  };
  return {
    width: metres("physical.widthIn"),
    height: metres("physical.heightIn"),
    housing: metres("physical.housingWidthIn"),
    diffuser: metres("physical.diffuserHeightIn"),
    cordStem: metres("physical.cordStemIn"),
  };
}

/** Two lengths with different numbers of cells tell how far apart these are. */
function pitchOf(rows: Photometry[]): number | undefined {
  const counted = rows.flatMap(({ lengthIn, cellCount }) => (lengthIn && cellCount ? [{ lengthIn, cellCount }] : [])).sort((a, b) => a.lengthIn - b.lengthIn);
  const [first, last] = [counted[0], counted[counted.length - 1]];
  return first && last.cellCount > first.cellCount ? inches((last.lengthIn - first.lengthIn) / (last.cellCount - first.cellCount)) : undefined;
}

/** The row of a light that has several cells, lamps or heads. A bar for a track is one even where nobody counted them. */
function rowOf(family: Family, rows: Photometry[]): PrintedRow | undefined {
  if (groupOf(family) === "Linear") return undefined;
  const value = (key: string) => numberSpec(family, key)?.value;
  const [count, short, head] = [value("optics.cellCount"), value("physical.shortSideIn"), value("physical.headDiameterIn")];
  const bar = family.mounting === "track" && rows.some(({ lengthIn }) => lengthIn);
  if (!count && !short && !bar) return undefined;
  const { name, description = "" } = family;
  return {
    // What turns on its own is a lamp, a cell stays as it is.
    kind: head ? "heads" : family.mounting === "recessed-ceiling" && value("optics.rotationDeg") ? "lamps" : "cells",
    short: short && inches(short),
    count,
    pitch: pitchOf(rows),
    round: /\bround (light )?(cells|cups)\b/i.test(description) || undefined,
    head: head && inches(head),
    bare: /\btrimless\b/i.test(name) || undefined,
  };
}

/** "12, 24 and 36 in" */
const inchList = (values: number[]) => `${values.join(", ").replace(/, (?=[^,]*$)/, " and ")} in`;

/** What a pendant hangs on and how long that can be. Many makers cut longer ones to order than they keep. */
function hangingOf(family: Family, row: Photometry, cite: (ref: SourceRef) => Citation): Pick<LightOption, "hangsOn" | "longestDrop" | "stems"> {
  const on = hangsOn(family, row);
  const toOrder = numberSpec(family, on === "stem" ? "physical.longestStemIn" : "physical.longestCableIn");
  const listed = numberListSpec(family, "physical.suspensionLengthsIn");
  const longest = toOrder?.value ?? (listed && Math.max(...listed.value));
  const source = (toOrder ?? listed)?.fact.source;
  if (!longest || !source) return { hangsOn: on };
  const citation = cite(source);
  return {
    hangsOn: on,
    longestDrop: { length: inches(longest), text: `Up to ${longest} in`, citation },
    // Cable can be shortened on site, a stem can't.
    ...(on === "stem" && listed && !toOrder ? { stems: { lengths: listed.value.map(inches), text: inchList(listed.value), citation } } : {}),
  };
}

/** Fixed whites to choose from, or the white a warm-dim light starts at. Tunable light is set scene by scene. */
function whitesOf(family: Family, { led, range, rows }: Version): number[] {
  const { mode } = LIGHT_SOURCES[led];
  const printed = rows.flatMap((row) => row.cctK ?? []);
  if (mode === "warm-dim") return [bounds(range)?.[1] ?? printed[0] ?? 3000];
  if (mode !== "static") return [];
  return [...new Set([...(numberListSpec(family, "led.cctOptionsK")?.value ?? []), ...printed])].sort((a, b) => a - b);
}

export function libraryLights(library: Library): LightFamily[] {
  const makers = new Map(library.manufacturers.map((maker) => [maker.id, maker]));
  const sources = new Map(library.sources.map((source) => [source.id, source]));
  const cite = ({ sourceId, locator, excerpt }: SourceRef): Citation => {
    const source = sources.get(sourceId);
    return { title: source?.title ?? sourceId, url: source?.url ?? "", locator: locator ?? "", ...(excerpt ? { excerpt } : {}) };
  };
  const rowsOf = new Map<string, Photometry[]>();
  for (const row of library.photometry) rowsOf.set(row.familyId, [...(rowsOf.get(row.familyId) ?? []), row]);

  return library.families.flatMap((family) => {
    const rows = rowsOf.get(family.id);
    if (!rows || !family.mounting) return [];
    const maker = makers.get(family.manufacturerId);
    const manufacturer = maker?.name ?? family.manufacturerId;
    const brand = family.brand ?? maker?.brands[0] ?? manufacturer;
    const number = (key: string) => numberSpec(family, key)?.value;
    const aperture = number("optics.apertureIn");
    const [width, height] = [number("physical.widthIn"), number("physical.heightIn")];
    const methods = (key: string) => textListSpec(family, key)?.value as DimmingMethod[] | undefined;

    return versionsOf(library, family, rows).map((version): LightFamily => ({
      // Static white keeps the record's own id, so a design survives other versions being added.
      id: version.led === "static-white" ? family.id : `${family.id}:${versionKey(version.led, version.range)}`,
      libraryId: family.id,
      lightSource: lightSourceName(version),
      brand,
      manufacturer,
      name: family.name.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? family.name.slice(brand.length + 1) : family.name,
      description: family.description ?? "",
      group: groupOf(family),
      colorMode: LIGHT_SOURCES[version.led].mode,
      cctOptions: whitesOf(family, version),
      cctRange: bounds(version.range),
      aperture: aperture && inches(aperture),
      // Labels name the shape where one line comes in both; a pendant that is always square says so in its description.
      square: (family.mounting === "pendant" && /^square\b/i.test(family.description ?? "")) || undefined,
      maxTilt: number("optics.maxTiltDeg"),
      size: groupOf(family) !== "Linear" && (width || height) ? sizeOf(family) : undefined,
      row: rowOf(family, rows),
      lamp: family.mounting === "lamp" || undefined,
      // Tape is so thin that sheets often leave its height out.
      profile: groupOf(family) === "Linear" && width ? { width: inches(width), height: height ? inches(height) : 0.003, lens: aperture && inches(aperture) } : undefined,
      flush: (groupOf(family) === "Linear" && (family.mounting === "linear-recessed" || /\bplaster-in\b/i.test(family.description ?? ""))) || undefined,
      controls: controlTypes((version.led === "tunable-white" ? methods("dimming.tunableMethods") : undefined) ?? methods("dimming.methods") ?? []),
      finishes: textListSpec(family, "finish.options")?.value ?? [],
      ratings: textListSpec(family, "environment.ratings")?.value,
      options: wholeForm(family)
        ? version.rows.flatMap((row) => sizesOf(family, row).map((size) => optionOf(library, family, version, row, cite, size)))
        : version.rows.map((row) => optionOf(library, family, version, row, cite)),
      review: isVerified(family) && version.rows.every(isVerified) ? "verified" : "proposed",
      productUrl: family.productPage,
      iesUrls: family.photometricFiles,
    }));
  });
}
