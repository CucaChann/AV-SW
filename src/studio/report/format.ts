/** Rounding, lengths, marks and labels the way the paperwork prints them. */
import type { ControlType, Zone } from "../model/types";
import { formatInches, toInches, type UnitSystem } from "../model/units";

/** Thousandths: finer than anyone can cut, coarse enough to drop floating-point noise. */
const PER_INCH = 1000;
const MM_PER_INCH = 25.4;

/**
 * Inches of a length stored in metres. A 24 in shelf can come back from metres
 * as 24.0000001 in; rounding once, here, keeps that noise out of every later step.
 * An odd sixteenth lies halfway between two thousandths, so it needs `roundTo`:
 * plain rounding gives equal runs in two places two different lengths.
 */
export const inchesOf = (meters: number) => roundTo(toInches(meters), 3);

/** Whole feet to buy for one cut: 24 in takes 2 ft, 24.1 in takes 3 ft. */
export const wholeFeet = (inches: number) => Math.ceil(Math.round(inches * PER_INCH) / (12 * PER_INCH));

/** How many pieces of one size fit in a length. Counted in thousandths, so three pieces of 25.04 in fit in 75.12 in. */
export const wholePieces = (inches: number, piece: number) => Math.floor(Math.round(inches * PER_INCH) / Math.round(piece * PER_INCH));

/** Fewest pieces that make up a length when none may be longer than `longest`. */
export const piecesFor = (inches: number, longest: number) =>
  Math.max(1, Math.ceil(Math.round(inches * PER_INCH) / Math.round(longest * PER_INCH)));

/** Half a sixteenth: nobody can see that two lengths this close differ. */
export const SAME_LENGTH_IN = 1 / 32;

/** Rounds halves up, also where the computer stores them a hair low: 2.675 becomes 2.68. */
export function roundTo(value: number, digits: number) {
  const scale = 10 ** digits;
  return Math.round(value * scale + 1e-6) / scale;
}

export const decimal = (value: number, digits: number) => String(roundTo(value, digits));

export const millimeters = (inches: number) => Math.round(inches * MM_PER_INCH);

/** A length inside a sentence: 27 3/16" or 691 mm. */
export const lengthText = (inches: number, units: UnitSystem) =>
  units === "imperial" ? formatInches(inches) : `${millimeters(inches)} mm`;

/** Finer than a sixteenth, for saying why two lengths that print the same are not the same. */
export const preciseLengthText = (inches: number, units: UnitSystem) =>
  units === "imperial" ? `${decimal(inches, 2)}"` : `${decimal(inches * MM_PER_INCH, 1)} mm`;

/** Schedules skip I and O, which read as 1 and 0 on a drawing. */
const MARK_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Type marks: A, B, C ... Z, AA, AB ... */
export function typeMark(index: number): string {
  const letter = MARK_LETTERS[index % MARK_LETTERS.length];
  const rest = Math.floor(index / MARK_LETTERS.length);
  return rest === 0 ? letter : typeMark(rest - 1) + letter;
}

const natural = new Intl.Collator("en", { numeric: true });

/** D2 before D10. */
export const sortTags = (tags: readonly string[]) => [...tags].sort(natural.compare);

export const unique = <T>(values: readonly T[]) => [...new Set(values)];

/** Groups in order of first appearance. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return [...groups.values()];
}

const TAG_NUMBER = /^(.*?)(\d+)$/;

function follows(tag: string, next: string) {
  const a = TAG_NUMBER.exec(tag);
  const b = TAG_NUMBER.exec(next);
  return a !== null && b !== null && a[1] === b[1] && Number(b[2]) === Number(a[2]) + 1;
}

/** Names in a list, three or more in a row shortened to "first to last". `next` tells if a name is followed by the one after it. */
export function rangeList(names: readonly string[], next: (index: number) => boolean) {
  const parts: string[] = [];
  let from = 0;
  names.forEach((name, index) => {
    if (index + 1 < names.length && next(index)) return;
    if (index - from >= 2) parts.push(`${names[from]} to ${name}`);
    else parts.push(...names.slice(from, index + 1));
    from = index + 1;
  });
  return parts.join(", ");
}

/** "D1 to D4, D7". Marks left blank are skipped. */
export function tagList(tags: readonly string[]) {
  const sorted = sortTags(unique(tags.map(oneLine)).filter(Boolean));
  return rangeList(sorted, (index) => follows(sorted[index], sorted[index + 1]));
}

/** The same for a sentence that has to name every light: those without a mark are counted. */
export function lightList(tags: readonly string[]) {
  const unmarked = tags.filter((tag) => oneLine(tag) === "").length;
  if (unmarked === 0) return tagList(tags);
  const counted = `${unmarked} unmarked light${unmarked === 1 ? "" : "s"}`;
  return unmarked === tags.length ? counted : `${tagList(tags)} and ${counted}`;
}

/** "a", "a and b", "a, b and c". */
export function wordList(words: readonly string[]) {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Control types as they read inside a sentence. */
const CONTROL_WORDS: Record<ControlType, string> = {
  phase: "phase dimming",
  "0-10v": "0-10V",
  dali: "DALI",
  "lutron-ecosystem": "Lutron EcoSystem",
  // What the data sheets call it. Ketra is only one of the brands that use it.
  "lutron-ketra": "Lutron Clear Connect Type X",
  dmx: "DMX",
  switched: "on/off switching",
};

export const controlText = (control: ControlType) => CONTROL_WORDS[control];

/** Names can be left blank, and a report still has to say which zone it means. */
export const zoneLabel = (zone: Zone | null) => (zone === null ? "No zone" : oneLine(zone.name) || "Unnamed zone");

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Notes typed by people can hold line breaks; a table cell shows them on one line. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Notes as running text, each closed with a full stop unless it already is. */
export const sentences = (notes: readonly string[]) => notes.map((note) => (/[.!?]$/.test(note) ? note : `${note}.`)).join(" ");
