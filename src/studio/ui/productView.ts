/** How the catalog is listed, searched and described in the product panels. */
import { inColor } from "../catalog/colors";
import type { Catalog, LightFamily, LightOption } from "../catalog/types";
import { defaultChoice } from "../model/operations";
import type { ProductChoice } from "../model/types";

/** One product line; its families are the light sources it comes in. */
export type ProductLine = {
  id: string;
  brand: string;
  name: string;
  group: LightFamily["group"];
  families: LightFamily[];
};

export type LineFilter = { text?: string; brand?: string; groups?: ReadonlyArray<LightFamily["group"]> };

export function productLines(catalog: Catalog): ProductLine[] {
  const lines = new Map<string, ProductLine>();
  for (const family of catalog.families) {
    const id = family.libraryId ?? family.id;
    const line = lines.get(id);
    if (line) line.families.push(family);
    else lines.set(id, { id, brand: family.brand, name: family.name, group: family.group, families: [family] });
  }
  return [...lines.values()];
}

/** Types of lights in the order they are listed in. */
const GROUPS: Record<LightFamily["group"], number> = {
  Recessed: 0,
  "Track and surface": 1,
  Pendants: 2,
  "Wall and step": 3,
  "In-ground": 4,
  "Screw-in lamps": 5,
  Decorative: 6,
  Linear: 7,
};

/** The types there are among these products. */
export const groupsOf = (lines: ProductLine[]) => [...new Set(lines.map(({ group }) => group))].sort((a, b) => GROUPS[a] - GROUPS[b]);

/** Makers first, alphabetically; generic lights last. */
export function brandsOf(lines: ProductLine[]): Array<{ brand: string; count: number }> {
  const counts = new Map<string, number>();
  for (const { brand } of lines) counts.set(brand, (counts.get(brand) ?? 0) + 1);
  const generic = new Set(lines.filter((line) => line.families[0].review === "generic").map((line) => line.brand));
  return [...counts]
    .map(([brand, count]) => ({ brand, count }))
    .sort((a, b) => Number(generic.has(a.brand)) - Number(generic.has(b.brand)) || a.brand.localeCompare(b.brand));
}

/** The makers someone works with lead the list; everything else keeps its order. */
export function startingWith(lines: ProductLine[], brands: readonly string[]): ProductLine[] {
  return [...lines.filter((line) => brands.includes(line.brand)), ...lines.filter((line) => !brands.includes(line.brand))];
}

const searched = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

/** Everything a product can be found by, put together once: the list is searched with every letter that is typed. */
const haystacks = new WeakMap<ProductLine, string>();
function haystackOf(line: ProductLine) {
  const known = haystacks.get(line);
  if (known !== undefined) return known;
  const text = [
    line.brand,
    line.name,
    ...line.families.flatMap((family) => [
      family.manufacturer,
      family.description,
      family.lightSource ?? "",
      ...family.options.flatMap((option) => [option.label, option.lens ?? "", option.orderCode ?? "", option.packageCode ?? ""]),
    ]),
  ]
    .join(" ")
    .toLowerCase();
  haystacks.set(line, text);
  return text;
}

/** Every word has to appear somewhere: brand, name, light source, beam, lens, order code or package. */
export function filterLines(lines: ProductLine[], { text = "", brand = "", groups }: LineFilter): ProductLine[] {
  const words = searched(text);
  return lines.filter((line) => (!brand || line.brand === brand) && (!groups || groups.includes(line.group)) && words.every((word) => haystackOf(line).includes(word)));
}

const wordsIn = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether each of the words starts a word of the name, and not the same one: "opti optics" isn't ALTA-OPTICS. */
function isCalled({ brand, name }: ProductLine, words: string[]) {
  const names = wordsIn(`${brand} ${name}`);
  return words.every((word) => {
    const at = names.findIndex((part) => part.startsWith(word));
    if (at >= 0) names.splice(at, 1);
    return at >= 0;
  });
}

/**
 * What a search finds. What is called so comes before what only mentions it, and a product
 * of the other list is found too: not everybody knows which of them it is in.
 */
export function searchLines(here: ProductLine[], elsewhere: ProductLine[], filter: LineFilter): ProductLine[] {
  const found = filterLines(here, filter);
  // The longest first, so that a short one doesn't take the word that only the long one fits.
  const words = wordsIn(filter.text ?? "").sort((a, b) => b.length - a.length);
  if (words.length === 0) return found;
  const all = [found, filterLines(elsewhere, filter)];
  const called = new Set(all.flat().filter((line) => isCalled(line, words)));
  return [...all.flatMap((lines) => lines.filter((line) => called.has(line))), ...all.flatMap((lines) => lines.filter((line) => !called.has(line)))];
}

const whole = (value: number) => Math.round(value).toLocaleString("en-US");

function range(values: number[], unit: string) {
  if (values.length === 0) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high || whole(low) === whole(high) ? `${whole(low)}${unit}` : `${whole(low)} to ${whole(high)}${unit}`;
}

/** "620 to 1,160 lm", or null when the maker prints no output. */
export function outputRange(line: Pick<ProductLine, "families">) {
  const options = line.families.flatMap((family) => family.options);
  const perFoot = options.flatMap((option) => option.lumensPerFt ?? []);
  return perFoot.length > 0 ? range(perFoot, " lm/ft") : range(options.flatMap((option) => option.lumens ?? []), " lm");
}

export const beamRange = (line: Pick<ProductLine, "families">) =>
  range(line.families.flatMap((family) => family.options.flatMap((option) => (option.distribution === "spot" ? option.beamDeg ?? [] : []))), "°");

export const lightSourceLabel = (family: LightFamily) =>
  family.lightSource ?? { static: "Static white", "warm-dim": "Warm dim", tunable: "Tunable white", "full-color": "Full color" }[family.colorMode];

/** Closest version when switching to another light source or product: same kind of light, then beam, then output. */
export function closestOption(family: LightFamily, from: LightOption): LightOption {
  const distance = (option: LightOption) => {
    const apart = (a: number | undefined, b: number | undefined) => (a && b ? Math.abs(Math.log2(a / b)) : a === b ? 0 : 1);
    return (
      (option.form === from.form ? 0 : 20) +
      (option.distribution === from.distribution ? 0 : 10) +
      apart(option.beamDeg, from.beamDeg) * 2 +
      apart(option.lumens ?? option.lumensPerFt, from.lumens ?? from.lumensPerFt) +
      (option.lens === from.lens ? 0 : 0.2)
    );
  };
  return family.options.reduce((best, option) => (distance(option) < distance(best) ? option : best));
}

/** Name of a lamp in a list: "Ketra A20, omni-directional". */
export const lampLabel = ({ family, option }: { family: LightFamily; option: LightOption }) =>
  [family.name.startsWith(family.brand) ? family.name : `${family.brand} ${family.name}`, family.lightSource, option.label].filter(Boolean).join(", ");

/** A generic light, or the lamp that is in one now, with this lamp in it. */
export function withLamp(choice: ProductChoice, holder: LightFamily, { family, option }: { family: LightFamily; option: LightOption }): ProductChoice {
  const finish = choice.holder?.finish ?? choice.finish;
  const lamp = defaultChoice(family, option);
  // The room keeps its color where the lamp can make it.
  const cctK = family.cctOptions.length > 0 ? family.cctOptions.reduce((best, cct) => (Math.abs(cct - choice.cctK) < Math.abs(best - choice.cctK) ? cct : best)) : choice.cctK;
  return { ...inColor(family, lamp, cctK), holder: { familyId: holder.id, finish } };
}

/** The same light with typed-in numbers in place of its lamp. */
export function withoutLamp({ holder: around, cctK }: ProductChoice, holder: LightFamily): ProductChoice {
  const choice = defaultChoice(holder);
  return { ...choice, cctK: holder.cctOptions.includes(cctK) ? cctK : choice.cctK, finish: around?.finish ?? choice.finish };
}

/** Another light source of the same product, keeping beam, output, finish and color as near as possible. */
export function switchFamily(choice: ProductChoice, from: LightFamily, to: LightFamily): ProductChoice {
  const option = from.options.find((item) => item.id === choice.optionId) ?? from.options[0];
  const cctK =
    to.cctOptions.length > 0
      ? to.cctOptions.reduce((best, cct) => (Math.abs(cct - choice.cctK) < Math.abs(best - choice.cctK) ? cct : best))
      : choice.cctK;
  const finish = to.finishes.includes(choice.finish) ? choice.finish : (to.finishes[0] ?? "");
  // The closest version can be one that is named after another color temperature.
  const next: ProductChoice = { familyId: to.id, optionId: closestOption(to, option).id, cctK, finish, ...(choice.holder ? { holder: choice.holder } : {}) };
  return inColor(to, next, cctK);
}
