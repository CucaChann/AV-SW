/** From "this product with these options" to numbers the light solver can use. */
import {
  beamTable,
  lambertTable,
  linearOpticTable,
  measuredTable,
  omniTable,
  shadeTable,
  wallWashTable,
  type DistributionTable,
} from "../photometry/distribution";
import { parseIes, type IesFile } from "../photometry/ies";
import type { LoadedIes, ProductChoice } from "../model/types";
import { METERS_PER_FOOT } from "../model/units";
import type { Catalog, LightFamily, LightOption } from "./types";

export type ResolvedProduct = {
  family: LightFamily;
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
  const { measured } = option;
  if (measured) {
    const linear = option.form === "linear";
    return cached(`measured:${linear}:${JSON.stringify(measured)}`, () => measuredTable(measured, linear));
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
      return cached("omni", () => omniTable());
    case "shade":
      return cached("shade", () => shadeTable());
    case "spot": {
      if (!beamDeg) return cached("lambert", () => lambertTable());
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

export function resolveProduct(catalog: Catalog, choice: ProductChoice, files: LoadedIes[] = []): ResolvedProduct {
  const family = catalog.get(choice.familyId) ?? UNKNOWN;
  const option = family.options.find((item) => item.id === choice.optionId) ?? family.options[0];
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
    } else if (option.distribution === "spot") {
      if (!option.beamDeg) assumptions.push("No beam angle is published, so a wide, even beam is shown; load the IES file for final numbers");
      else if (option.fieldDeg || (option.centerBeamCd && option.lumens)) assumptions.push("Beam rebuilt from published beam data");
      else assumptions.push("Beam rebuilt from the beam angle alone; load the IES file for final numbers");
    } else if (option.distribution === "linear-optic") {
      assumptions.push("Lens shape rebuilt from the beam angle; load the IES file for final numbers");
    }
    if (linear ? !option.lumensPerFt : !option.lumens) assumptions.push("The sheet doesn't print lumens for this option");
    if (linear ? !option.wattsPerFt : !option.watts) assumptions.push("The sheet doesn't print watts for this option");
    assumptions.push(...(option.assumptions ?? []));
    if (option.measuredCctK && option.measuredCctK !== choice.cctK && family.colorMode === "static") {
      assumptions.push(`Lumens were measured at ${option.measuredCctK} K`);
    }
  }

  return {
    family,
    option,
    table: file ? (linear ? file.tableAlong : file.table) : catalogTable(option, beamDeg, lumens),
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
