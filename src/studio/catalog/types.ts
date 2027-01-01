/** Lighting products as the studio offers them. */
import type { ControlType } from "../model/types";
import type { MeasuredBeam } from "../photometry/distribution";
import { FORMS } from "./forms";

/** How light leaves the product. */
export type Distribution = "spot" | "wall-wash" | "linear-diffuse" | "linear-optic" | "omni" | "shade";

/** What the product looks like and where it can go. `FORMS` says more about each. */
export type FixtureForm =
  | "downlight"
  | "adjustable"
  | "wall-washer"
  | "ceiling-ring"
  | "surface"
  | "track"
  | "pendant-cone"
  | "pendant-globe"
  | "pendant-cylinder"
  | "pendant-shade"
  | "pendant-ring"
  | "pendant-bar"
  | "pendant-hoop"
  | "pendant-loop"
  | "pendant-tube"
  | "sconce"
  | "wall-cylinder"
  | "wall-up-down"
  | "wall-globe"
  | "wall-panel"
  | "picture"
  | "step"
  | "in-ground"
  | "table-lamp"
  | "floor-lamp"
  | "linear";

/** Outside size of a light as its sheet prints it, metres. */
export type PrintedSize = {
  width?: number;
  height?: number;
  /** Width of the housing above a shade. */
  housing?: number;
  /** Height of a lower part that glows, as wide as the rest. */
  diffuser?: number;
  /** Length of the stem that a cable ends in. */
  cordStem?: number;
};

/** Several light cells, lamps or heads next to each other in one light, sizes in metres. Its length is the width of the light, or the span of a version. */
export type PrintedRow = {
  /** Fixed cells in one body, lamps that each turn in an opening they share, or heads of their own below one plate. */
  kind: "cells" | "lamps" | "heads";
  /** How wide the body is across the row. */
  short?: number;
  count?: number;
  /** From cell to cell. */
  pitch?: number;
  /** Cups instead of square cells. */
  round?: boolean;
  /** How wide each head is. */
  head?: number;
  /** Plastered in, without a flange around it. */
  bare?: boolean;
};

/** Where a catalog number comes from, shown next to it in the interface. */
export type Citation = {
  title: string;
  url: string;
  locator: string;
  excerpt?: string;
};

/** A fact in plain words, and where it was read. */
export type CitedText = { text: string; citation: Citation };

/** One orderable optical configuration. Values a sheet doesn't print stay undefined. */
export type LightOption = {
  id: string;
  label: string;
  distribution: Distribution;
  form: FixtureForm;
  beamDeg?: number;
  fieldDeg?: number;
  lumens?: number;
  lumensPerFt?: number;
  watts?: number;
  wattsPerFt?: number;
  /** CCT the lumens were measured at. */
  measuredCctK?: number;
  /** The maker's table for other color temperatures, as shares of the output above. `resolveProduct` applies it. */
  outputByCct?: { values: Array<{ cctK: number; factor: number; cri?: number }>; citation: Citation };
  /** Color temperatures of the family that this version isn't made in. */
  unavailableCctK?: number[];
  centerBeamCd?: number;
  cri?: number;
  lens?: string;
  /** Code or pattern that orders this version, complete as printed. */
  orderCode?: string;
  /** The part of the code that names this output, when the sheet prints no complete one: "7WDC". */
  packageCode?: string;
  /** Dimming this version takes instead of its family's. `resolveProduct` and `chosenFamily` give the family with it. */
  controls?: ControlType[];
  /** What to know before ordering; a warning belongs among the checks, not only in a footnote. */
  orderingNotes?: Array<CitedText & { warning?: boolean }>;
  /** Power supply to order with a light that doesn't run from the line. */
  supply?: CitedText & { voltageV?: number; perLight?: boolean };
  /** Where the maker puts this wall washer: metres from the wall and apart, degrees toward it. */
  wallWash?: { setback?: number; spacing?: number; tiltDeg?: number; citation: Citation };
  /** Trim opening in metres, where it differs within the family. */
  aperture?: number;
  square?: boolean;
  /** Width of a glowing ring from outside to outside, length of a glowing tube that hangs upright, or of a bar for a track, metres. */
  span?: number;
  /** How many light cells it has in a row, where that depends on its length. */
  cells?: number;
  /** The metal shade around the end of a pendant. */
  shade?: { width: number; height: number };
  /** Shines the same way up as down; the lumens are for both together. */
  bothWays?: boolean;
  /** A step light behind an opal cover, which glows instead of shining down. */
  opal?: boolean;
  /** What a pendant or a hanging line of light hangs on, as far as its name says it. Nothing else has this. */
  hangsOn?: "cable" | "stem";
  /** The longest cable or stem it can be ordered with, metres. */
  longestDrop?: CitedText & { length: number };
  /** Every stem it comes with, where the maker doesn't cut them to length, metres. */
  stems?: CitedText & { lengths: number[] };
  /** A lamp without a beam of its own shines the way the light around it does; this names that light. */
  shapeOf?: string;
  /** Whether a surface, track, pendant or wall version can be aimed; for the others the form says it. */
  aims?: boolean;
  /** Sold in one length, metres. */
  pieceLength?: number;
  citation?: Citation;
  /** Beam shape read from the maker's own IES file. */
  measured?: MeasuredBeam;
  measuredCitation?: Citation;
  /** Where these numbers come from when the sheet doesn't print them outright, in words for the schedule. */
  assumptions?: string[];
  /** What the library notes about this version. */
  notes?: string;
};

export type ColorMode = "static" | "warm-dim" | "tunable" | "full-color";

export type LightFamily = {
  id: string;
  /** Library record; every light source of one product line shares it. */
  libraryId?: string;
  /** Light source in words, "Warm dim, 3000 to 1800 K". */
  lightSource?: string;
  /** Name customers know: "Ketra", "QTL", "Delta Light". */
  brand: string;
  manufacturer: string;
  name: string;
  description: string;
  group: "Recessed" | "Track and surface" | "Pendants" | "Linear" | "Wall and step" | "In-ground" | "Screw-in lamps" | "Decorative";
  colorMode: ColorMode;
  /** Fixed color temperatures to choose from. */
  cctOptions: number[];
  /** Range for tunable and warm-dim products. */
  cctRange?: [number, number];
  /** Trim opening, metres. */
  aperture?: number;
  square?: boolean;
  /** Largest tilt for adjustable versions, degrees. */
  maxTilt?: number;
  /** Body of a light that isn't hidden in the ceiling. */
  size?: PrintedSize;
  /** For lights with several cells, lamps or heads in a row. */
  row?: PrintedRow;
  /** A lamp that screws into the light of another maker. */
  lamp?: boolean;
  /** Size of a linear profile, metres. `lens` is how wide its lens is, where the sheet says so. */
  profile?: { width: number; height: number; lens?: number };
  /** A line of light that is set into drywall or wood, with its lens level with the surface. */
  flush?: boolean;
  /** Dimming the maker lists; empty when the sheet doesn't say. */
  controls: ControlType[];
  finishes: string[];
  /** Location listings: dry, damp, wet, outdoor... */
  ratings?: string[];
  options: LightOption[];
  /** "generic" products are placeholders with numbers the user types in. */
  review: "generic" | "proposed" | "verified";
  productUrl?: string;
  /** Where the maker offers IES files. */
  iesUrls?: string[];
};

export type Catalog = {
  families: LightFamily[];
  get(id: string): LightFamily | undefined;
};

export function createCatalog(families: LightFamily[]): Catalog {
  const byId = new Map(families.map((family) => [family.id, family]));
  return { families, get: (id) => byId.get(id) };
}

export const isLinear = (option: Pick<LightOption, "form">) => option.form === "linear";

type Version = { family: Pick<LightFamily, "maxTilt" | "aperture" | "square">; option: Pick<LightOption, "form" | "aims" | "aperture" | "square" | "wallWash"> };

/** How far a version tilts, degrees. Fixed trims and wall washers don't; `printed` is false when the sheet doesn't say. */
export function tiltLimit({ family, option }: Version): { degrees: number; printed: boolean } {
  const { tilts } = FORMS[option.form];
  if (tilts === undefined || !(option.aims ?? tilts.always)) return { degrees: 0, printed: true };
  return family.maxTilt === undefined ? { degrees: tilts.unprinted, printed: false } : { degrees: family.maxTilt, printed: true };
}

/** How far to tilt a light with a wall-wash lens: what its sheet says, else straight down, because the lens throws to the side by itself. */
export const washTilt = (version: Version) => Math.min(version.option.wallWash?.tiltDeg ?? 0, tiltLimit(version).degrees);

/** Trim opening in metres; two inches when unknown. */
export const openingOf = ({ family, option }: Version) => option.aperture ?? family.aperture ?? 0.05;

export const isSquare = ({ family, option }: Version) => option.square ?? family.square ?? false;
