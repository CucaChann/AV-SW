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
import type { Citation, CitedText, ColorMode, FixtureForm, LightFamily, LightOption } from "./types";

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

/** Mountings that can't be placed yet; the library may still list such lights. */
const NOT_PLACED: ReadonlyArray<Family["mounting"]> = ["pendant", "wall", "step", "in-ground", "lamp"];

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

function formOf(family: Family, row: Photometry): FixtureForm {
  if (family.category === "lighting.linear") return "linear";
  if (family.mounting === "track") return "track";
  if (family.mounting === "surface-ceiling") return "surface";
  if (row.distribution === "wall-wash") return "wall-washer";
  return row.aiming === "adjustable" ? "adjustable" : "downlight";
}

/** Whether a version aims, where its form leaves that open. */
function aimsOf(form: FixtureForm, { aiming }: Photometry) {
  if (form === "surface") return aiming === "adjustable";
  return form === "track" ? aiming !== "fixed" : undefined;
}

function groupOf(family: Family): LightFamily["group"] {
  if (family.category === "lighting.linear") return "Linear";
  return family.mounting === "recessed-ceiling" ? "Recessed" : "Track and surface";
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

function optionOf(library: Library, family: Family, version: Version, row: Photometry, cite: (ref: SourceRef) => Citation): LightOption {
  const form = formOf(family, row);
  const output = lightOutput(library, row);
  const { lumens, inputPowerW: watts } = output;
  let { lumensPerFt, wattsPerFt } = output;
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

  const citedText = ({ text, source }: { text: string; source: SourceRef }): CitedText => ({ text, citation: cite(source) });
  // Borrowed rows lend their beam and numbers. Code, CRI and ordering notes belong to the other light source.
  const ownRow = borrowedFrom ? undefined : row;
  // Another range of the same kind of light takes the same drivers.
  const methods = (row.colorMode ?? "static-white") === version.led ? row.dimmingMethods?.value : undefined;
  const byCct = ownRow && cctFactors(family, row);
  const orderingNotes = [...(family.orderingNotes ?? []), ...(ownRow?.orderingNotes ?? [])].map((note) => ({ ...citedText(note), warning: note.warning }));
  const supply = row.supply ?? family.supply;
  const layout = row.distribution === "wall-wash" ? row.wallWash ?? family.wallWash : undefined;

  return {
    id: row.id,
    label: borrowedFrom ? withoutLight(row.label) : row.label,
    distribution: row.distribution,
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
    square: /\bsquare\b/i.test(row.label) || undefined,
    aims: aimsOf(form, row),
    pieceLength: pieceLength && inches(pieceLength),
    citation: cite(row.source),
    ...(row.measured ? { measured: beamOf(row.measured), measuredCitation: cite(row.measured.source) } : {}),
    assumptions: assumptions.length > 0 ? assumptions : undefined,
    notes: [row.notes, row.measured?.notes].filter(Boolean).join(" ") || undefined,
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
    if (!rows || !family.mounting || NOT_PLACED.includes(family.mounting)) return [];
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
      maxTilt: number("optics.maxTiltDeg"),
      // Tape is so thin that sheets often leave its height out.
      profile: groupOf(family) === "Linear" && width ? { width: inches(width), height: height ? inches(height) : 0.003 } : undefined,
      controls: controlTypes((version.led === "tunable-white" ? methods("dimming.tunableMethods") : undefined) ?? methods("dimming.methods") ?? []),
      finishes: textListSpec(family, "finish.options")?.value ?? [],
      ratings: textListSpec(family, "environment.ratings")?.value,
      options: version.rows.map((row) => optionOf(library, family, version, row, cite)),
      review: isVerified(family) && version.rows.every(isVerified) ? "verified" : "proposed",
      productUrl: family.productPage,
      iesUrls: family.photometricFiles,
    }));
  });
}
