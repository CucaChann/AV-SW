/** Picks a product for a job: the fixture a layout asks for, by what it has to do. */
import type { ProductChoice } from "../model/types";
import { defaultChoice } from "../model/operations";
import type { Catalog, FixtureForm, LightFamily, LightOption } from "./types";

export type LayoutRole = "general" | "accent" | "wash" | "cove" | "shelf" | "counter" | "path" | "grazer";

/** Brands to prefer, "" or missing for no preference. */
export type BrandChoice = { recessed?: string; linear?: string };

type RoleSpec = {
  linear: boolean;
  forms: FixtureForm[];
  distributions: LightOption["distribution"][];
  beamDeg?: number;
  /** Lumens, or lumens per foot for linear. */
  output: number;
  /** The fixture has to aim. */
  aims?: boolean;
  fallback: { familyId: string; beamDeg?: number; output: number; watts: number };
};

const ROLES: Record<LayoutRole, RoleSpec> = {
  general: { linear: false, forms: ["downlight", "adjustable"], distributions: ["spot"], beamDeg: 40, output: 800, fallback: { familyId: "generic-downlight", beamDeg: 40, output: 800, watts: 10 } },
  accent: { linear: false, forms: ["adjustable"], distributions: ["spot"], beamDeg: 25, output: 750, aims: true, fallback: { familyId: "generic-adjustable", beamDeg: 24, output: 750, watts: 10 } },
  wash: { linear: false, forms: ["wall-washer"], distributions: ["wall-wash"], output: 750, fallback: { familyId: "generic-wall-washer", output: 750, watts: 10 } },
  cove: { linear: true, forms: ["linear"], distributions: ["linear-diffuse"], output: 230, fallback: { familyId: "generic-linear", output: 230, watts: 2.9 } },
  shelf: { linear: true, forms: ["linear"], distributions: ["linear-diffuse"], output: 130, fallback: { familyId: "generic-linear", output: 130, watts: 1.6 } },
  counter: { linear: true, forms: ["linear"], distributions: ["linear-diffuse"], output: 260, fallback: { familyId: "generic-linear", output: 260, watts: 3.2 } },
  path: { linear: true, forms: ["linear"], distributions: ["linear-diffuse"], output: 80, fallback: { familyId: "generic-linear", output: 70, watts: 1 } },
  grazer: { linear: true, forms: ["linear"], distributions: ["linear-optic"], beamDeg: 30, output: 350, fallback: { familyId: "generic-grazer", beamDeg: 30, output: 350, watts: 5 } },
};

/** Distance between two quantities on a scale where doubling always counts the same. */
const steps = (a: number, b: number) => Math.abs(Math.log2(a / b));

function score(role: RoleSpec, family: LightFamily, option: LightOption): number | null {
  if (!role.forms.includes(option.form) || !role.distributions.includes(option.distribution)) return null;
  if (role.aims && !(family.maxTilt && family.maxTilt >= 20)) return null;
  const output = role.linear ? option.lumensPerFt : option.lumens;
  if (!output) return null;
  let value = steps(output, role.output);
  if (role.beamDeg) {
    if (!option.beamDeg) return null;
    value += steps(option.beamDeg, role.beamDeg) * 2;
  }
  // Aimable fixtures cost more; keep them for the jobs that need to aim.
  if (!role.aims && option.form === "adjustable") value += 0.15;
  return value;
}

export function brandsFor(catalog: Catalog, kind: "recessed" | "linear") {
  const roles: LayoutRole[] = kind === "linear" ? ["cove", "shelf"] : ["general", "accent"];
  const brands = catalog.families
    .filter((family) => family.review !== "generic" && family.options.some((option) => roles.some((role) => score(ROLES[role], family, option) !== null)))
    .map((family) => family.brand);
  return [...new Set(brands)].sort();
}

/** Best match in the preferred brand, or a generic light with the numbers the job needs. */
export function productFor(role: LayoutRole, catalog: Catalog, brands: BrandChoice = {}): ProductChoice {
  const spec = ROLES[role];
  const brand = spec.linear ? brands.linear : brands.recessed;
  if (brand) {
    let best: { family: LightFamily; option: LightOption; value: number } | null = null;
    for (const family of catalog.families) {
      if (family.brand !== brand || family.review === "generic") continue;
      for (const option of family.options) {
        const value = score(spec, family, option);
        if (value !== null && (!best || value < best.value)) best = { family, option, value };
      }
    }
    if (best) return defaultChoice(best.family, best.option);
  }
  const { familyId, beamDeg, output, watts } = spec.fallback;
  const family = catalog.get(familyId);
  if (!family) throw new Error(`The catalog has no ${familyId}`);
  const choice = defaultChoice(family);
  return { ...choice, generic: { beamDeg: beamDeg ?? choice.generic?.beamDeg ?? 120, lumens: output, watts } };
}
