/**
 * What goes along when a light gets another version, color or finish. Some
 * makers list every color temperature as a version of its own ("24° beam,
 * 10 W, 2700K"), so version and color have to stay in step.
 */
import type { ProductChoice } from "../model/types";
import type { Catalog, LightFamily, LightOption } from "./types";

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

/** An IES file is measured for one version, so another version starts without one. */
function withVersion({ iesId, ...choice }: ProductChoice, optionId: string): ProductChoice {
  return { ...choice, optionId, ...(iesId && optionId === choice.optionId ? { iesId } : {}) };
}

/** The same product in another color temperature. */
export function inColor(family: LightFamily, choice: ProductChoice, cctK: number): ProductChoice {
  const option = family.options.find((item) => item.id === choice.optionId);
  const named = option && namedColor(family, option);
  if (!option || !named || named === cctK) return { ...choice, cctK };
  const twin = family.options.find((item) => namedColor(family, item) === cctK && withoutColor(item) === withoutColor(option));
  return { ...withVersion(choice, twin?.id ?? choice.optionId), cctK };
}

/** Another version of the same product, in the color its name gives. */
export function inVersion(family: LightFamily, choice: ProductChoice, optionId: string): ProductChoice {
  const option = family.options.find((item) => item.id === optionId);
  const named = option && namedColor(family, option);
  return { ...withVersion(choice, optionId), ...(named ? { cctK: named } : {}) };
}

/** Whether two lights are the same version of the same product, in whatever color and finish. The same lamp in a sconce and in a table lamp makes two different lights. */
export const sameVersion = (a: ProductChoice, b: ProductChoice) =>
  a.familyId === b.familyId && a.optionId === b.optionId && a.holder?.familyId === b.holder?.familyId;

/** The color temperature of a product that comes closest to the wanted one. */
const nearestColor = ({ cctOptions }: LightFamily, wanted: number) =>
  cctOptions.reduce((best, cctK) => (Math.abs(cctK - wanted) < Math.abs(best - wanted) ? cctK : best), cctOptions[0] ?? wanted);

/** `own`, with everything that is different between the two others. */
function withChanges<T extends object>(own: T, before: T, after: T): T {
  const keys = Object.keys({ ...before, ...after }) as Array<keyof T>;
  return { ...own, ...Object.fromEntries(keys.filter((key) => after[key] !== before[key]).map((key) => [key, after[key]])) };
}

/**
 * Does to one light what was done to another of the same version, and nothing
 * else. A new finish leaves its color temperature, its IES file and its own
 * numbers alone, and in another product it stays as close to its own color and
 * finish as that product allows.
 */
export function sameChange(catalog: Catalog, own: ProductChoice, before: ProductChoice, after: ProductChoice): ProductChoice {
  const family = catalog.get(after.familyId);
  if (!family || sameVersion(before, after)) {
    const next = withChanges(own, before, after);
    return own.generic && before.generic && after.generic ? { ...next, generic: withChanges(own.generic, before.generic, after.generic) } : next;
  }
  if (after.familyId === before.familyId) {
    const next = inVersion(family, own, after.optionId);
    return after.holder?.familyId === own.holder?.familyId ? next : { ...next, holder: after.holder };
  }
  const { iesId: _file, ...next } = after;
  const finish = family.finishes.includes(own.finish) ? own.finish : after.finish;
  return inColor(family, { ...next, finish }, nearestColor(family, own.cctK));
}
