/** Reads the sizes that are written in drawings: dimensions, room sizes, scale notes. */
import { METERS_PER_FOOT, METERS_PER_INCH } from "../../model/units";

/** What a number could mean, in metres. Several meanings when no unit is written. */
export type Measure = { meters: number; unit: "imperial" | "mm" | "cm" | "m" };

const FRACTION = String.raw`\d+\s*\/\s*\d+`;
/** 6, 6 1/2, 6-1/2, 6.5, 1/2 */
const INCHES = String.raw`(?:\d+(?:\.\d+)?(?:[\s-]+${FRACTION})?|${FRACTION})`;

/** One kind of quote each for feet and inches, plain fractions and spaces. */
export const plain = (text: string) =>
  text
    .replace(/[\u2019\u2018\u2032\u00b4`]/g, "'")
    .replace(/[\u201d\u201c\u2033]|''/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u00bd/g, " 1/2").replace(/\u00bc/g, " 1/4").replace(/\u00be/g, " 3/4")
    .replace(/\u00d7/g, "x")
    .replace(/\bft\.?|\bfeet\b|\bfoot\b/gi, "'")
    .replace(/\bin\.|\binch(es)?\b/gi, '"')
    .replace(/\s+/g, " ")
    .trim();

function inchesOf(text: string) {
  const parts = text.trim().split(/[\s-]+(?=\d+\s*\/)/);
  return parts.reduce((sum, part) => {
    const [top, bottom] = part.split("/").map(Number);
    return sum + (bottom ? top / bottom : top);
  }, 0);
}

const FEET = new RegExp(String.raw`^(\d+(?:\.\d+)?)\s*'\s*-?\s*(?:(${INCHES})\s*"?)?$`);
const ONLY_INCHES = new RegExp(String.raw`^(${INCHES})\s*"$`);

/** Everything a written size could be; empty when it is none. */
export function measuresOf(text: string): Measure[] {
  const input = plain(text).replace(/^(\+\/-|±|r|ø|w|h|=|~)\s*(?=\d)/i, "").replace(/\s*(typ\.?|clr\.?|clear|\+\/-|±|min\.?|max\.?|o\.?c\.?|r\.?o\.?|v\.?i\.?f\.?)$/i, "");
  const feet = FEET.exec(input);
  if (feet) return [{ meters: Number(feet[1]) * METERS_PER_FOOT + (feet[2] ? inchesOf(feet[2]) * METERS_PER_INCH : 0), unit: "imperial" }];
  const inches = ONLY_INCHES.exec(input);
  if (inches) return [{ meters: inchesOf(inches[1]) * METERS_PER_INCH, unit: "imperial" }];
  const metric = /^(\d+(?:[.,]\d+)?)\s*(mm|cm|m)$/i.exec(input);
  if (metric) {
    const unit = metric[2].toLowerCase() as "mm" | "cm" | "m";
    return [{ meters: Number(metric[1].replace(",", ".")) * { mm: 0.001, cm: 0.01, m: 1 }[unit], unit }];
  }
  // 3,810 and 3.810: with three digits behind it, a point or comma can also part thousands.
  const number = /^(\d{1,5})(?:([.,])(\d{1,3}))?$/.exec(input.replace(/^(\d{1,2}) (\d{3})$/, "$1$2"));
  if (!number) return [];
  const [, whole, point, rest] = number;
  const found: Measure[] = [];
  if (!point) {
    const value = Number(whole);
    if (value >= 100 && value <= 60000) found.push({ meters: value / 1000, unit: "mm" });
    if (value >= 20 && value <= 6000) found.push({ meters: value / 100, unit: "cm" });
    return found;
  }
  if (rest.length > 1) found.push({ meters: Number(`${whole}.${rest}`), unit: "m" });
  if (rest.length === 3 && point === ",") found.push({ meters: Number(whole + rest) / 1000, unit: "mm" });
  if (rest.length === 1) found.push({ meters: Number(`${whole}.${rest}`), unit: "m" }, { meters: Number(`${whole}.${rest}`) / 100, unit: "cm" });
  return found;
}

/** The two sides of a room written as 12'-0" x 14'-6"; every meaning they can have. */
export function sidesOf(text: string): Array<[number, number]> {
  const parts = plain(text).replace(/[()]/g, "").split(/\s*x\s*/i);
  if (parts.length !== 2) return [];
  const [one, two] = [parts[0].replace(/^.*?(?=[\d.]+\s*['"\d])/, ""), parts[1]].map((part) => part.replace(/\s*(clg|ch|h).*$/i, ""));
  const [a, b] = [measuresOf(one), measuresOf(two)];
  // "3.6 x 4.2 m": the unit behind the second one is meant for both.
  const both = b.length === 1 && a.length !== 1 ? measuresOf(`${one} ${/[a-z]+$/i.exec(plain(two))?.[0] ?? ""}`) : a;
  return both.flatMap((left) => b.filter(({ unit }) => unit === left.unit).map((right): [number, number] => [left.meters, right.meters]));
}

const SCALE_FEET = new RegExp(String.raw`(${INCHES})\s*"\s*=\s*(\d+)\s*'(?:\s*-?\s*(${INCHES})\s*"?)?`);

/** How many times larger the building is than its drawing: 48 for 1/4" = 1'-0". Null when the text says no scale. */
export function scaleNoteOf(text: string): { ratio: number; note: string } | null {
  const input = plain(text);
  const imperial = SCALE_FEET.exec(input);
  if (imperial) {
    const drawn = inchesOf(imperial[1]);
    const real = Number(imperial[2]) * 12 + (imperial[3] ? inchesOf(imperial[3]) : 0);
    return drawn > 0 && real / drawn >= 1 ? { ratio: real / drawn, note: imperial[0].trim() } : null;
  }
  const metric = /(?:^|[^\d:])1\s*:\s*(\d{1,4})(?![\d:])/.exec(input);
  if (metric && Number(metric[1]) >= 5) return { ratio: Number(metric[1]), note: `1:${metric[1]}` };
  return null;
}
