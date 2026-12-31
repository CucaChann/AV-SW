/** Some makers list every color temperature as a version of its own ("24° beam, 10 W, 2700K"). These keep version and color in step. */
import type { ProductChoice } from "../model/types";
import type { LightFamily, LightOption } from "./types";

const COLOR_IN_NAME = /\b(\d{4})\s?K\b/g;

/** The color temperature in a version's name; null when the version comes in every color. */
export function namedColor(family: LightFamily, option: LightOption): number | null {
  // Names of warm-dim and tunable versions carry the ends of a range instead.
  if (family.colorMode !== "static") return null;
  const found = [...option.label.matchAll(COLOR_IN_NAME)];
  const cctK = found.length === 1 ? Number(found[0][1]) : null;
  return cctK !== null && family.cctOptions.includes(cctK) ? cctK : null;
}

const withoutColor = (option: LightOption) => option.label.replace(COLOR_IN_NAME, "");

/** The same product in another color temperature. */
export function inColor(family: LightFamily, choice: ProductChoice, cctK: number): ProductChoice {
  const option = family.options.find((item) => item.id === choice.optionId);
  const named = option && namedColor(family, option);
  if (!option || !named || named === cctK) return { ...choice, cctK };
  const twin = family.options.find((item) => namedColor(family, item) === cctK && withoutColor(item) === withoutColor(option));
  return { ...choice, cctK, optionId: twin?.id ?? choice.optionId };
}

/** Another version of the same product, in the color its name gives. */
export function inVersion(family: LightFamily, choice: ProductChoice, optionId: string): ProductChoice {
  const option = family.options.find((item) => item.id === optionId);
  const named = option && namedColor(family, option);
  return { ...choice, optionId, ...(named ? { cctK: named } : {}) };
}
