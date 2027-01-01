/** From "this product with these options" to numbers the light solver can use. */
import {
  beamTable,
  hungTubeTable,
  lambertTable,
  linearOpticTable,
  measuredTable,
  omniTable,
  shadeTable,
  tubeTable,
  upAndDown,
  wallWashTable,
  type DistributionTable,
} from "../photometry/distribution";
import { parseIes, type IesFile } from "../photometry/ies";
import type { LoadedIes, ProductChoice } from "../model/types";
import { METERS_PER_FOOT } from "../model/units";
import { FORMS } from "./forms";
import { asPlaced } from "./lamps";
import type { Catalog, LightFamily, LightOption } from "./types";

export type ResolvedProduct = {
  /** With the dimming and color temperatures of the chosen version. */
  family: LightFamily;
  /** With its output in the chosen color temperature. */
  option: LightOption;
  table: DistributionTable;
  /** Point fixtures. */
  lumens: number;
  watts: number;
  /** Linear light. */
  lumensPerMeter: number;
  wattsPerMeter: number;
  cctK: number;
  /** Beam shape comes from an IES file the user loaded, not from catalog numbers. */
  measured: boolean;
  /** What had to be assumed, in words for the schedule. */
  assumptions: string[];
  /** Half the published beam, for aiming cones; null for diffuse light. */
  beamDeg: number | null;
};

const MISSING = "Product not in this version's catalog";

/** Placeholder for a product id that no longer exists, so old files still open. */
const UNKNOWN: LightFamily = {
  id: "unknown",
  brand: "Unknown",
  manufacturer: "Unknown",
  name: MISSING,
  description: MISSING,
  group: "Recessed",
  colorMode: "static",
  cctOptions: [3000],
  controls: ["phase"],
  finishes: [],
  review: "generic",
  options: [{ id: "unknown", label: MISSING, distribution: "spot", form: "downlight", beamDeg: 40, lumens: 0, watts: 0 }],
};

const parsedFiles = new WeakMap<LoadedIes, IesFile | null>();

/** Parses each loaded file once; a damaged file resolves to null. */
export function loadedIes(files: LoadedIes[], id: string | undefined): IesFile | null {
  const file = id ? files.find((item) => item.id === id) : undefined;
  if (!file) return null;
  let parsed = parsedFiles.get(file);
  if (parsed === undefined) {
    try {
      parsed = parseIes(file.text);
    } catch {
      parsed = null;
    }
    parsedFiles.set(file, parsed);
  }
  return parsed;
}

const tableCache = new Map<string, DistributionTable>();

function cached(key: string, make: () => DistributionTable) {
  let table = tableCache.get(key);
  if (!table) {
    table = make();
    tableCache.set(key, table);
  }
  return table;
}

function catalogTable(option: LightOption, beamDeg: number | undefined, lumens: number): DistributionTable {
  const table = oneWay(option, beamDeg, lumens);
  return option.bothWays ? upAndDown(table) : table;
}

/** A step light is there for the floor in front of it, unless an opal cover spreads its light. */
const shinesDown = ({ form, opal }: LightOption) => form === "step" && !opal;

function oneWay(option: LightOption, beamDeg: number | undefined, lumens: number): DistributionTable {
  const { measured } = option;
  if (measured) {
    const linear = option.form === "linear" || option.form === "pendant-bar";
    const hangs = FORMS[option.form].mount === "pendant";
    return cached(`measured:${linear}:${hangs}:${JSON.stringify(measured)}`, () => measuredTable(measured, linear, hangs));
  }
  switch (option.distribution) {
    case "wall-wash":
      // The typical wash is a fixture's; a line of light without a tested throw stays even.
      return option.form === "linear" ? cached("lambert", () => lambertTable()) : cached("wash", () => wallWashTable());
    case "linear-diffuse":
      return cached("lambert", () => lambertTable());
    case "linear-optic":
      return cached(`optic:${beamDeg ?? 40}`, () => linearOpticTable(beamDeg ?? 40));
    case "omni":
      if (option.form === "linear") return cached("tube", () => tubeTable());
      if (option.form === "pendant-hoop") return cached("hoop", () => hungTubeTable("hoop"));
      if (option.form === "pendant-loop") return cached("loop", () => hungTubeTable("loop"));
      if (option.form === "pendant-tube") return cached("upright tube", () => hungTubeTable("tube"));
      return cached("omni", () => omniTable());
    case "shade":
      return cached("shade", () => shadeTable());
    case "spot": {
      if (!beamDeg) return shinesDown(option) ? cached("wash", () => wallWashTable()) : cached("lambert", () => lambertTable());
      const input = { beamDeg, fieldDeg: option.fieldDeg, centerBeamCd: option.centerBeamCd, lumens };
      return cached(`spot:${JSON.stringify(input)}`, () => beamTable(input));
    }
  }
}

/** Beam angle for aiming cones: as published, else as measured; null for light without a beam. */
function printedBeam({ distribution, form, measured }: LightOption, beamDeg: number | undefined) {
  if (distribution !== "spot" && distribution !== "linear-optic") return null;
  return beamDeg ?? (measured && form !== "linear" ? Math.round(measured.half[0] + measured.half[1]) : null);
}

const versionOf = (family: LightFamily, optionId: string) => family.options.find((item) => item.id === optionId) ?? family.options[0];

const narrowed = new WeakMap<LightFamily, Map<string, LightFamily>>();

/** The family as one version has it. Always the same object for the same answer, because lists of products compare them. */
function familyFor(family: LightFamily, { controls = family.controls, unavailableCctK = [] }: LightOption): LightFamily {
  const cctOptions = family.cctOptions.filter((cctK) => !unavailableCctK.includes(cctK));
  if (controls === family.controls && cctOptions.length === family.cctOptions.length) return family;
  const known = narrowed.get(family) ?? new Map<string, LightFamily>();
  narrowed.set(family, known);
  const key = JSON.stringify([controls, cctOptions]);
  const made = known.get(key) ?? { ...family, controls, cctOptions };
  known.set(key, made);
  return made;
}

/** The chosen version of a product as it is placed, a lamp in the light around it; undefined when the catalog doesn't have it. */
export function chosenVersion(catalog: Catalog, choice: ProductChoice): { family: LightFamily; option: LightOption } | undefined {
  const family = catalog.get(choice.familyId);
  if (!family) return undefined;
  const placed = asPlaced(catalog, { family, option: versionOf(family, choice.optionId) }, choice);
  return { family: familyFor(placed.family, placed.option), option: placed.option };
}

/** The family of a chosen product, with what the chosen version takes; undefined when the catalog doesn't have it. */
export const chosenFamily = (catalog: Catalog, choice: ProductChoice): LightFamily | undefined => chosenVersion(catalog, choice)?.family;

const notOffered = ({ unavailableCctK }: LightOption, cctK: number) =>
  unavailableCctK?.includes(cctK) ? [`The sheet doesn't offer this version in ${cctK} K; choose another color temperature or version`] : [];

/** A static white version in the chosen color temperature: numbers from the maker's table where it has them, and a word about the rest. */
function inChosenColor(option: LightOption, cctK: number): LightOption {
  const { measuredCctK, outputByCct } = option;
  const notes = notOffered(option, cctK);
  const entry = outputByCct?.values.find((value) => value.cctK === cctK);
  if (measuredCctK && measuredCctK !== cctK) {
    if (entry) notes.push(`Lumens at ${cctK} K are worked out from the ones at ${measuredCctK} K with the maker's table`);
    else if (outputByCct) notes.push(`The maker's table has no lumens for ${cctK} K, so these are the ones at ${measuredCctK} K`);
    else notes.push(`Lumens were measured at ${measuredCctK} K`);
  }
  if (notes.length === 0) return option;
  const at = (value: number | undefined) => value && value * (entry?.factor ?? 1);
  return {
    ...option,
    lumens: at(option.lumens),
    lumensPerFt: at(option.lumensPerFt),
    centerBeamCd: at(option.centerBeamCd),
    cri: entry?.cri ?? option.cri,
    assumptions: [...(option.assumptions ?? []), ...notes],
  };
}

export function resolveProduct(catalog: Catalog, choice: ProductChoice, files: LoadedIes[] = []): ResolvedProduct {
  const { family, option: version } = chosenVersion(catalog, choice) ?? { family: UNKNOWN, option: UNKNOWN.options[0] };
  const option = family.colorMode === "static" ? inChosenColor(version, choice.cctK) : version;
  const assumptions: string[] = [];
  const generic = family.review === "generic" ? choice.generic : undefined;
  const linear = option.form === "linear";

  const beamDeg = generic?.beamDeg ?? option.beamDeg;
  let lumens = generic?.lumens ?? option.lumens ?? 0;
  let watts = generic?.watts ?? option.watts ?? 0;
  let perFoot = generic?.lumens ?? option.lumensPerFt ?? 0;
  let wattsPerFoot = generic?.watts ?? option.wattsPerFt ?? 0;

  const file = loadedIes(files, choice.iesId);
  if (choice.iesId && !file) assumptions.push("The loaded IES file can't be read, so the catalog beam is used");
  if (file) {
    assumptions.push(...notOffered(version, choice.cctK));
    if (linear) {
      // A linear sample is measured at some length; the file's opening says which.
      const sample = Math.max(file.opening.length, file.opening.width);
      if (sample > 0.05) {
        perFoot = (file.lumens / sample) * METERS_PER_FOOT;
        if (file.inputWatts > 0) wattsPerFoot = (file.inputWatts / sample) * METERS_PER_FOOT;
      } else {
        assumptions.push("The IES file doesn't say how long the tested sample was, so catalog lumens per foot are used");
      }
    } else {
      lumens = file.lumens;
      if (file.inputWatts > 0) watts = file.inputWatts;
    }
  } else if (family.review !== "generic") {
    if (option.measured) assumptions.push("Beam rebuilt from angles measured in the maker's IES file");
    else if (option.distribution === "wall-wash") {
      assumptions.push(
        linear
          ? "The throw isn't published, so an even spread is shown; load the IES file for final numbers"
          : "Typical wall-wash shape; load the IES file for final numbers",
      );
    } else if (option.shapeOf) {
      assumptions.push(`The shape of the light is that of a typical ${option.shapeOf}`);
    } else if (option.distribution === "spot") {
      if (!option.beamDeg) assumptions.push(`No beam angle is published, so ${shinesDown(option) ? "the light is shown falling to the floor" : "a wide, even beam is shown"}; load the IES file for final numbers`);
      else if (option.fieldDeg || (option.centerBeamCd && option.lumens)) assumptions.push("Beam rebuilt from published beam data");
      else assumptions.push("Beam rebuilt from the beam angle alone; load the IES file for final numbers");
    } else if (option.distribution === "linear-optic") {
      assumptions.push("Lens shape rebuilt from the beam angle; load the IES file for final numbers");
    }
    if (linear ? !option.lumensPerFt : !option.lumens) assumptions.push("The sheet doesn't print lumens for this option");
    if (linear ? !option.wattsPerFt : !option.watts) assumptions.push("The sheet doesn't print watts for this option");
    assumptions.push(...(option.assumptions ?? []));
  }

  return {
    family,
    option,
    // More or less light has the same shape, so every color temperature shares one table.
    table: file ? (linear ? file.tableAlong : file.table) : catalogTable(version, beamDeg, generic?.lumens ?? version.lumens ?? 0),
    lumens,
    watts,
    lumensPerMeter: perFoot / METERS_PER_FOOT,
    wattsPerMeter: wattsPerFoot / METERS_PER_FOOT,
    cctK: choice.cctK,
    measured: file !== null,
    assumptions,
    beamDeg: file?.beamDeg ?? printedBeam(option, beamDeg),
  };
}
