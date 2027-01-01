/** Pendants for tests that are one glowing tube, a metre across or long. */
import type { FixtureForm, LightFamily } from "../types";

const tube = (form: FixtureForm, span = 1): LightFamily => ({
  id: form,
  brand: "Acme",
  manufacturer: "Acme",
  name: form,
  description: "",
  group: "Pendants",
  colorMode: "static",
  cctOptions: [3000],
  controls: ["phase"],
  finishes: [],
  review: "proposed",
  size: { width: 0.03 },
  options: [{ id: "o", label: "Version", distribution: "omni", form, lumens: 2000, watts: 30, span }],
});

/** A ring that hangs level. */
export const HOOP = tube("pendant-hoop");
/** A ring that hangs upright. */
export const LOOP = tube("pendant-loop");
/** A straight tube that hangs upright. */
export const UPRIGHT = tube("pendant-tube");
