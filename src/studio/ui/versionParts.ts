/**
 * Many lights come in dozens of versions: every wattage with every lens in
 * every size. Chosen part by part that is three short rows instead of 54 lines.
 * The parts come from the names of the versions: "24 in, Woven tube, 5 W/ft".
 */
import type { LightFamily, LightOption } from "../catalog/types";

/** One thing that versions differ in. */
export type VersionPart = {
  name: string;
  values: string[];
  /** Value of each version, by its id. */
  of: ReadonlyMap<string, string>;
};

/** For a version that says nothing where others do: no "square", no "double row". */
const PLAIN = "Standard";
/** Shorter lists are easier to read as a list. */
const LONG = 7;

/** Words that say by themselves what they are about. */
const KINDS: ReadonlyArray<[name: string, pattern: RegExp]> = [
  ["Size", /^[\d.]+ (?:in|ft|mm)\b/],
  ["Output", /^[\d,]+ lm\b|^(?:low|medium|high|max) output$/i],
  ["Power", /^(?:[A-Z]{2} )?[\d.]+(?:HE)? ?W\b/],
  ["Aiming", /^(?:fixed|adjustable)$/i],
  ["Shape", /^(?:round|square)\b/i],
  ["Color", /^\d{4}K$|^(?:warm dim|tunable)\b/i],
  ["CRI", /^\d+\+? CRI$/],
];
/** Words about what stands in front of the light. */
const OPTIC = /°|beam|spot|flood|wash|graz|diffus|clear|frost|polar|lens|louver|optic|batwing|glare|asymmetric|prismatic|encapsulated|tube/i;
/** Order in which somebody decides. */
const ORDER = ["Size", "Output", "Power", "Optic", "Type", "Aiming", "Shape", "CRI", "Color"];

/** "750 lm Spot (25°), wide shade" says three things. What is in brackets stays together. */
const wordsOf = (label: string) => label.split(/, (?![^(]*\))/).flatMap((word) => /^([\d,]+ lm) (.+)$/.exec(word)?.slice(1) ?? [word]);

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Plain first, then from little to much, with the high-efficiency versions after the others. */
function sorted(values: string[]) {
  const rank = (value: string) => {
    if (value === PLAIN) return -1;
    const level = ["low", "medium", "high", "max"].indexOf(/^(\w+) output$/i.exec(value)?.[1].toLowerCase() ?? "");
    if (level >= 0) return level;
    const number = /\d[\d.]*/.exec(value.replace(/,(?=\d{3})/g, ""));
    return number ? Number.parseFloat(number[0]) + (/\dHE\b/.test(value) ? 1e6 : 0) : 1e7;
  };
  return values.map((value, i) => ({ value, i })).sort((a, b) => rank(a.value) - rank(b.value) || a.i - b.i).map(({ value }) => value);
}

/** What the versions of a light differ in, or null when a list says it better. */
export function versionParts({ options }: Pick<LightFamily, "options">): VersionPart[] | null {
  if (options.length < LONG) return null;
  const labels = options.map(({ label }) => wordsOf(label));
  const kindOf = (word: string) => KINDS.find(([, pattern]) => pattern.test(word))?.[0];

  // The other words share a column when no version has both of them.
  const columns: string[][] = [];
  const together = (a: string, b: string) => labels.some((words) => words.includes(a) && words.includes(b));
  for (const words of labels) {
    for (const word of words) {
      if (kindOf(word) || columns.some((column) => column.includes(word))) continue;
      const free = columns.find((column) => !column.some((other) => together(word, other)));
      if (free) free.push(word);
      else columns.push([word]);
    }
  }

  const said = labels.map((words) => new Map(words.map((word) => [kindOf(word) ?? columns.findIndex((column) => column.includes(word)), capital(word)] as const)));
  // Two words about one thing can't be told apart.
  if (said.some((map, i) => map.size !== labels[i].length)) return null;
  const column = (key: string | number) => {
    const values = said.map((map) => map.get(key) ?? PLAIN);
    return { key, values: sorted([...new Set(values)]), of: new Map(options.map(({ id }, i) => [id, values[i]])) };
  };
  let parts = [...new Set(said.flatMap((map) => [...map.keys()]))].map(column).filter(({ values }) => values.length > 1);

  const unique = (some: typeof parts) => new Set(options.map(({ id }) => some.map(({ of }) => of.get(id)).join("|"))).size === options.length;
  if (!unique(parts)) return null;
  // What follows from the rest is no choice: the exact angle of each optic at each output.
  for (const part of [...parts].reverse().sort((a, b) => b.values.length - a.values.length)) {
    const rest = parts.filter((other) => other !== part);
    if (unique(rest)) parts = rest;
  }
  if (parts.length < 2) return null;

  const words = parts.filter(({ key }) => typeof key === "number");
  const optical = words.map(({ values }) => values.filter((value) => OPTIC.test(value)).length + values.filter((value) => value.includes("°")).length);
  const most = Math.max(...optical);
  const optic = most > 0 ? words[optical.indexOf(most)] : undefined;
  const others = words.filter((part) => part !== optic);
  const nameOf = (part: (typeof parts)[number]) => (typeof part.key === "string" ? part.key : part === optic ? "Optic" : others[0] === part ? "Type" : `Type ${others.indexOf(part) + 1}`);
  const place = (name: string) => ORDER.indexOf(name.replace(/ \d+$/, ""));
  return parts.map((part) => ({ name: nameOf(part), values: part.values, of: part.of })).sort((a, b) => place(a.name) - place(b.name));
}

/** The version with this value that is otherwise most like the one there is now: not every size is made with every lens. */
export function withPart({ options }: Pick<LightFamily, "options">, parts: VersionPart[], now: LightOption, part: VersionPart, value: string): LightOption {
  const shared = ({ id }: LightOption) => parts.reduce((count, other) => count + Number(other !== part && other.of.get(id) === other.of.get(now.id)), 0);
  const apart = ({ lumens, lumensPerFt }: LightOption) => Math.abs((lumens ?? lumensPerFt ?? 0) - (now.lumens ?? now.lumensPerFt ?? 0));
  return options
    .filter(({ id }) => part.of.get(id) === value)
    .reduce((best, option) => (shared(option) - shared(best) || apart(best) - apart(option)) > 0 ? option : best);
}

/** What else becomes different on the way from one version to another, besides the part that is being chosen. */
export const alsoChanged = (parts: VersionPart[], part: VersionPart, from: LightOption, to: LightOption) =>
  parts.filter((other) => other !== part && other.of.get(from.id) !== other.of.get(to.id)).map(({ of }) => of.get(to.id)!);
