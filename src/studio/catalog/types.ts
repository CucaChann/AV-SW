/** Lighting products as the studio offers them. */
import type { ControlType } from "../model/types";
import type { MeasuredBeam } from "../photometry/distribution";

/** How light leaves the product. */
export type Distribution = "spot" | "wall-wash" | "linear-diffuse" | "linear-optic" | "omni" | "shade";

/** What the product looks like and where it can go. */
export type FixtureForm =
  | "downlight"
  | "adjustable"
  | "wall-washer"
  | "surface"
  | "track"
  | "pendant-cone"
  | "pendant-globe"
  | "sconce"
  | "picture"
  | "step"
  | "table-lamp"
  | "floor-lamp"
  | "linear";

/** Where a catalog number comes from, shown next to it in the interface. */
export type Citation = {
  title: string;
  url: string;
  locator: string;
  excerpt?: string;
};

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
  centerBeamCd?: number;
  cri?: number;
  lens?: string;
  orderCode?: string;
  citation?: Citation;
  /** Beam shape read from the maker's own IES file. */
  measured?: MeasuredBeam;
  measuredCitation?: Citation;
};

export type ColorMode = "static" | "warm-dim" | "tunable" | "full-color";

export type LightFamily = {
  id: string;
  /** Name customers know: "Ketra", "QTL", "Delta Light". */
  brand: string;
  manufacturer: string;
  name: string;
  description: string;
  group: "Recessed" | "Track and surface" | "Linear" | "Wall and step" | "Decorative";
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
  controls: ControlType[];
  finishes: string[];
  options: LightOption[];
  /** "generic" products are placeholders with numbers the user types in. */
  review: "generic" | "proposed" | "verified";
  productUrl?: string;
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
