/**
 * Generic lights: no manufacturer, no claims. The numbers are starting points
 * the user can change, for sketching before products are chosen and for
 * decorative pieces that have no photometry.
 */
import type { ControlType } from "../model/types";
import type { FixtureForm, LightFamily, LightOption } from "./types";

const COMMON_CCT = [2200, 2700, 3000, 3500, 4000];
const CONTROLS: ControlType[] = ["phase", "0-10v", "dali", "lutron-ecosystem", "dmx", "switched"];

type GenericInput = Pick<LightFamily, "id" | "name" | "description" | "group"> &
  Partial<LightFamily> & {
    form: FixtureForm;
    distribution: LightOption["distribution"];
    beamDeg?: number;
    lumens?: number;
    watts?: number;
    lumensPerFt?: number;
    wattsPerFt?: number;
  };

function generic(input: GenericInput): LightFamily {
  const { form, distribution, beamDeg, lumens, watts, lumensPerFt, wattsPerFt, ...family } = input;
  return {
    brand: "Generic",
    manufacturer: "Generic",
    colorMode: "static",
    cctOptions: COMMON_CCT,
    controls: CONTROLS,
    finishes: ["White", "Black", "Bronze", "Brass"],
    review: "generic",
    ...family,
    options: [{ id: "generic", label: "Your numbers", distribution, form, beamDeg, lumens, watts, lumensPerFt, wattsPerFt }],
  };
}

export const GENERIC_FAMILIES: LightFamily[] = [
  generic({
    id: "generic-downlight",
    name: "Downlight",
    description: "Round recessed downlight with a beam you choose.",
    group: "Recessed",
    form: "downlight",
    distribution: "spot",
    beamDeg: 40,
    lumens: 800,
    watts: 10,
    aperture: 0.05,
  }),
  generic({
    id: "generic-adjustable",
    name: "Adjustable accent",
    description: "Recessed accent light that aims at art and objects.",
    group: "Recessed",
    form: "adjustable",
    distribution: "spot",
    beamDeg: 20,
    lumens: 700,
    watts: 9,
    aperture: 0.05,
    maxTilt: 40,
  }),
  generic({
    id: "generic-wall-washer",
    name: "Wall washer",
    description: "Recessed fixture that spreads light evenly down a wall.",
    group: "Recessed",
    form: "wall-washer",
    distribution: "wall-wash",
    lumens: 700,
    watts: 10,
    aperture: 0.05,
  }),
  generic({
    id: "generic-surface",
    name: "Surface cylinder",
    description: "Ceiling-mounted cylinder downlight.",
    group: "Track and surface",
    form: "surface",
    distribution: "spot",
    beamDeg: 36,
    lumens: 800,
    watts: 11,
    aperture: 0.07,
  }),
  generic({
    id: "generic-track",
    name: "Track head",
    description: "Aimable head on a low-profile track.",
    group: "Track and surface",
    form: "track",
    distribution: "spot",
    beamDeg: 24,
    lumens: 600,
    watts: 8,
    aperture: 0.045,
    maxTilt: 80,
  }),
  generic({
    id: "generic-linear",
    name: "Linear, diffused",
    description: "Even line of light behind a frosted lens: coves, shelves, toe-kicks.",
    group: "Linear",
    form: "linear",
    distribution: "linear-diffuse",
    lumensPerFt: 200,
    wattsPerFt: 2.5,
  }),
  generic({
    id: "generic-grazer",
    name: "Linear grazer",
    description: "Lensed line of light for stone, slats and drapery.",
    group: "Linear",
    form: "linear",
    distribution: "linear-optic",
    beamDeg: 30,
    lumensPerFt: 350,
    wattsPerFt: 5,
  }),
  generic({
    id: "generic-flame",
    name: "Fire glow",
    description: "Warm, low line of light that stands in for a linear gas burner.",
    group: "Linear",
    form: "linear",
    distribution: "linear-diffuse",
    lumensPerFt: 90,
    wattsPerFt: 0,
    cctOptions: [1800],
    controls: ["switched"],
    finishes: [],
  }),
  generic({
    id: "generic-step",
    name: "Step light",
    description: "Low wall light that washes stairs and paths.",
    group: "Wall and step",
    form: "step",
    distribution: "wall-wash",
    lumens: 60,
    watts: 2,
    aperture: 0.06,
  }),
  generic({
    id: "generic-sconce",
    name: "Wall sconce",
    description: "Shaded sconce, glowing up and down.",
    group: "Wall and step",
    form: "sconce",
    distribution: "shade",
    lumens: 450,
    watts: 6,
  }),
  generic({
    id: "generic-picture",
    name: "Picture light",
    description: "Slim light mounted above a frame.",
    group: "Wall and step",
    form: "picture",
    distribution: "spot",
    beamDeg: 95,
    lumens: 350,
    watts: 5,
  }),
  generic({
    id: "generic-pendant-cone",
    name: "Pendant, cone",
    description: "Metal shade that throws light down onto an island or table.",
    group: "Decorative",
    form: "pendant-cone",
    distribution: "spot",
    beamDeg: 95,
    lumens: 800,
    watts: 10,
  }),
  generic({
    id: "generic-pendant-globe",
    name: "Pendant, glass globe",
    description: "Opal glass globe that glows in every direction.",
    group: "Decorative",
    form: "pendant-globe",
    distribution: "omni",
    lumens: 700,
    watts: 9,
  }),
  generic({
    id: "generic-table-lamp",
    name: "Table lamp",
    description: "Ceramic base with a fabric shade.",
    group: "Decorative",
    form: "table-lamp",
    distribution: "shade",
    lumens: 450,
    watts: 6,
  }),
  generic({
    id: "generic-floor-lamp",
    name: "Floor lamp",
    description: "Slender stem with a fabric shade.",
    group: "Decorative",
    form: "floor-lamp",
    distribution: "shade",
    lumens: 700,
    watts: 9,
  }),
];
