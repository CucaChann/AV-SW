/** Guesses how large a drawing is from everything that tells it. */
import { depthInside, distance } from "../geometry";
import { toPlan } from "../lay";
import type { Sheet, SheetText } from "../read/types";
import { placeRooms, pointsOf } from "../rooms";
import { dimensionsOf } from "./dimensions";
import { scaleNoteOf, sidesOf } from "./measures";
import type { Found, ScaleGuess } from "./types";

/** Doors are this wide mostly, metres. */
const DOOR = 0.81;
/** Homes are between these sizes, metres. */
const HOME = { least: 4, most: 120, usual: 14 };
/** Guesses this close are the same one. */
const SAME = 0.03;

/** Dimensions are rounded when they are written. This close to a usual size, the drawing has that size. */
const ROUNDED = 0.004;
/** How many times smaller than the building drawings on paper usually are. */
const USUAL = [12, 16, 24, 32, 48, 64, 96, 128, 192, 240, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500];

/** The common units of drawings. */
const UNITS: Array<[name: string, meters: number]> = [["inches", 0.0254], ["feet", 0.3048], ["millimeters", 0.001], ["centimeters", 0.01], ["meters", 1]];

type Hint = ScaleGuess & { kind: "unit" | "note" | "dimension" | "rooms" | "doors" | "size" };

const isSame = (one: number, two: number, within = SAME) => Math.abs(Math.log(one / two)) < within;

/** What most of them agree on, with how many do. */
function agreement(values: Array<{ value: number; weight: number }>, within: number): { value: number; weight: number; count: number } | null {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  let best: { value: number; weight: number; count: number } | null = null;
  let start = 0;
  let weight = 0;
  for (let end = 0; end < sorted.length; end += 1) {
    weight += sorted[end].weight;
    while (sorted[end].value > sorted[start].value * (1 + within)) {
      weight -= sorted[start].weight;
      start += 1;
    }
    if (best && weight <= best.weight) continue;
    best = { value: sorted[(start + end) >> 1].value, weight, count: end - start + 1 };
  }
  return best;
}

/** Written dimensions against the length of their lines. */
function byDimensions(sheet: Sheet): Hint | null {
  const read = dimensionsOf(sheet);
  if (read.length === 0) return null;
  const votes = read.flatMap(({ says, length }) => says.map(({ meters }) => ({ value: meters / length, weight: 1 })));
  const best = agreement(votes, 0.012);
  if (!best) return null;
  const agreeing = read.filter(({ says, length }) => says.some(({ meters }) => isSame(meters / length, best.value, 0.012)));
  const share = agreeing.length / read.length;
  const trust = ([0, 0.55, 0.75, 0.88, 0.94][agreeing.length] ?? 0.97) * (share > 0.6 ? 1 : 0.6 + share * 0.6);
  // The longest one was measured best.
  if (agreeing.length === 0) return null;
  const longest = agreeing.reduce((one, two) => (two.length > one.length ? two : one));
  const measured = longest.says.find(({ meters }) => isSame(meters / longest.length, best.value, 0.012))!.meters / longest.length;
  const { paper } = sheet;
  const exact = (paper && USUAL.map((ratio) => ratio * paper).find((usual) => isSame(usual, measured, ROUNDED))) || measured;
  const others = agreeing.length > 1 ? ` and ${agreeing.length - 1} more` : "";
  return { kind: "dimension", meters: exact, because: `Dimension ${longest.text}${others}`, trust };
}

/** Pieces of text on one line, read together. */
function joined(texts: readonly SheetText[]): Array<{ text: string; near: SheetText }> {
  const level = texts.filter(({ turn }) => Math.abs(((turn % 180) + 180) % 180) < 2 || Math.abs((((turn % 180) + 180) % 180) - 180) < 2);
  const rows = [...level].sort((one, two) => one.at[1] - two.at[1] || one.at[0] - two.at[0]);
  const found: Array<{ text: string; near: SheetText }> = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (!/[\d"'=:]/.test(rows[i].text)) continue;
    const row = [rows[i]];
    for (let j = i + 1; j < rows.length && rows[j].at[1] - rows[i].at[1] < rows[i].height * 0.5; j += 1) row.push(rows[j]);
    for (let j = i - 1; j >= 0 && rows[i].at[1] - rows[j].at[1] < rows[i].height * 0.5; j -= 1) row.push(rows[j]);
    if (row.length < 2 || row.length > 200) continue;
    row.sort((one, two) => one.at[0] - two.at[0]);
    const middle = row.indexOf(rows[i]);
    let [first, last] = [middle, middle];
    const gap = (j: number) => row[j].at[0] - row[j].width / 2 - (row[j - 1].at[0] + row[j - 1].width / 2);
    while (first > 0 && gap(first) < rows[i].height * 2) first -= 1;
    while (last < row.length - 1 && gap(last + 1) < rows[i].height * 2) last += 1;
    if (last > first) found.push({ text: row.slice(first, last + 1).map(({ text }) => text).join(" ").replace(/\s*(\/)\s*/g, "$1"), near: rows[i] });
  }
  return found;
}

/** Scale notes such as 1/4" = 1'-0", for pages with a size on paper. */
function byNotes({ texts, paper }: Sheet): Hint[] {
  if (!paper) return [];
  const notes = new Map<string, { ratio: number; note: string; weight: number }>();
  const add = (text: string, near: SheetText) => {
    const found = scaleNoteOf(text);
    if (!found) return;
    // The note under the plan counts more than those of details beside it.
    const titled = texts.some((other) => /floor|plan|level/i.test(other.text) && !/ceiling|electric|lighting|plumb|site|roof|detail/i.test(other.text) && distance(other.at, near.at) < near.height * 12 + near.width);
    const key = found.ratio.toFixed(2);
    const known = notes.get(key);
    if (known) known.weight += titled ? 2 : 1;
    else notes.set(key, { ...found, weight: titled ? 3 : 1 });
  };
  for (const text of texts) add(text.text, text);
  if (notes.size === 0) for (const { text, near } of joined(texts)) add(text, near);
  const total = [...notes.values()].reduce((sum, { weight }) => sum + weight, 0);
  return [...notes.values()].map(({ ratio, note, weight }) => ({ kind: "note", meters: ratio * paper, because: `Scale note ${note}`, trust: notes.size === 1 ? 0.8 : 0.35 + 0.4 * (weight / total) }));
}

/** The usual radius of the door swings on a sheet, in its own units, and how many there are. */
function doorsOf({ arcs }: Sheet): { radius: number; count: number } | null {
  const quarter = arcs.filter(({ from, to, radius }) => radius > 0 && to - from > 60 && to - from < 100);
  if (quarter.length < 2) return null;
  // Closets and bathrooms have narrower doors, bedrooms and entries wider ones; small arcs belong to corners and basins.
  const best = agreement(quarter.map(({ radius }) => ({ value: radius, weight: radius ** 0.3 })), 0.32);
  return best && best.count > 1 ? { radius: best.value, count: best.count } : null;
}

/** Whether a home of this size has doors a person fits through and isn't a village. */
function plausible(sheet: Sheet, meters: number): number {
  const doors = doorsOf(sheet);
  if (doors) {
    const width = doors.radius * meters;
    return width > 0.55 && width < 1.15 ? 1 : width > 0.4 && width < 1.4 ? 0.5 : 0.1;
  }
  const { left, right, top, bottom } = sheet.bounds;
  const size = Math.max(right - left, bottom - top) * meters;
  return size > HOME.least && size < HOME.most ? 0.7 : size > 2 && size < 400 ? 0.4 : 0.05;
}

function byUnit(sheet: Sheet): Hint[] {
  if (sheet.source !== "dxf") return sheet.unit ? [{ kind: "unit", ...sheet.unit, trust: 0.6 * plausible(sheet, sheet.unit.meters) }] : [];
  const fits = UNITS.map(([name, meters]) => ({ name, meters, fit: plausible(sheet, meters) })).sort((one, two) => two.fit - one.fit);
  const own = sheet.unit;
  if (own) {
    const fit = plausible(sheet, own.meters);
    const hint: Hint = { kind: "unit", ...own, trust: fit >= 1 ? 0.85 : 0.75 * fit };
    if (fit >= 0.5) return [hint];
    // Files often have a unit that nobody ever looked at.
    return [hint, ...fits.filter((other) => other.fit > fit).slice(0, 2).map(({ name, meters, fit: better }, i): Hint => ({ kind: "unit", meters, because: `The file says otherwise, but its sizes fit ${name}`, trust: better * (i === 0 ? 0.5 : 0.25) }))];
  }
  return fits.filter(({ fit }) => fit >= 0.5).slice(0, 2).map(({ name, meters, fit }, i) => ({ kind: "unit", meters, because: `The sizes fit ${name}`, trust: fit * (i === 0 ? 0.55 : 0.3) }));
}

function byDoors(sheet: Sheet): Hint | null {
  const doors = doorsOf(sheet);
  return doors ? { kind: "doors", meters: DOOR / doors.radius, because: "Width of the doors", trust: Math.min(0.45, 0.25 + doors.count * 0.03) } : null;
}

/** Sizes written in the rooms against the rooms that were found at a first guess. */
function byRooms(sheet: Sheet, meters: number, find: (sheet: Sheet, meters: number) => Found): Hint | null {
  const labels = sheet.texts.flatMap((text) => sidesOf(text.text).map((sides) => ({ text, sides })));
  if (labels.length === 0) return null;
  const { draft, laid } = find(sheet, meters);
  const put = toPlan(laid);
  const { rooms } = placeRooms(draft.plan);
  const votes: Array<{ value: number; weight: number; text: string }> = [];
  for (const { text, sides } of labels) {
    const at = put(text.at);
    const room = rooms.find(({ area }) => depthInside(pointsOf(area.sides), area.holes.map(pointsOf), at) > 0);
    if (!room) continue;
    const points = pointsOf(room.area.sides);
    const [w, d] = [0, 1].map((i) => Math.max(...points.map((p) => p[i])) - Math.min(...points.map((p) => p[i])));
    for (const [a, b] of [sides, [sides[1], sides[0]]]) {
      const [one, two] = [a / w, b / d];
      if (Math.abs(Math.log(one / two)) < 0.07) votes.push({ value: meters * Math.sqrt(one * two), weight: 1, text: text.text.trim() });
    }
  }
  const best = agreement(votes, 0.05);
  if (!best) return null;
  const say = votes.find(({ value }) => isSame(value, best.value, 0.05))!.text;
  return { kind: "rooms", meters: best.value, because: `Room size ${say}${best.count > 1 ? ` and ${best.count - 1} more` : ""}`, trust: [0, 0.35, 0.6, 0.75][best.count] ?? 0.85 };
}

/** Puts hints that agree together. The surest one gives the exact size and the first reason. */
function weigh(hints: Hint[]): ScaleGuess[] {
  const order: Hint["kind"][] = ["dimension", "note", "unit", "rooms", "doors", "size"];
  const left = [...hints].sort((one, two) => two.trust - one.trust || order.indexOf(one.kind) - order.indexOf(two.kind));
  const guesses: Array<ScaleGuess & { kinds: Hint["kind"][] }> = [];
  while (left.length > 0) {
    const [first] = left;
    // Doors differ in width and rooms are measured to different places: they agree more easily.
    const agrees = (hint: Hint) => isSame(hint.meters, first.meters, hint.kind === "doors" || first.kind === "doors" ? 0.22 : hint.kind === "rooms" || first.kind === "rooms" ? 0.06 : SAME);
    const same = left.filter(agrees);
    for (const hint of same) left.splice(left.indexOf(hint), 1);
    const exact = same.reduce((one, two) => (order.indexOf(two.kind) < order.indexOf(one.kind) && two.trust > 0.3 ? two : one));
    const others = same.filter((hint) => hint !== exact && hint.kind !== "size");
    const whole = same.find((hint) => (hint.kind === "note" || hint.kind === "unit") && isSame(hint.meters, exact.meters, ROUNDED));
    guesses.push({
      meters: (whole ?? exact).meters,
      because: others.length > 0 ? `${exact.because}. ${others.map(({ because }) => because).join(". ")}` : exact.because,
      trust: 1 - same.reduce((rest, { trust }) => rest * (1 - trust), 1),
      kinds: same.map(({ kind }) => kind),
    });
  }
  guesses.sort((one, two) => two.trust - one.trust);
  const [best, ...rest] = guesses;
  const against = best && rest.find(({ kinds, trust }) => trust > 0.4 && kinds.some((kind) => kind === "dimension" || kind === "note" || kind === "rooms" || kind === "unit"));
  if (against) {
    best.trust *= 1 - 0.35 * against.trust;
    best.because = `${best.because}. ${against.because} doesn't agree`;
  }
  return guesses.map(({ meters, because, trust }) => ({ meters, because, trust: Math.round(Math.min(0.99, trust) * 100) / 100 }));
}

export function guessScaleWith(sheet: Sheet, find: (sheet: Sheet, meters: number) => Found): ScaleGuess[] {
  const hints: Hint[] = [...byUnit(sheet), ...byNotes(sheet), ...[byDimensions(sheet), byDoors(sheet)].filter((hint): hint is Hint => hint !== null)];
  const first = weigh(hints)[0];
  if (first && first.trust < 0.97) {
    const rooms = byRooms(sheet, first.meters, find);
    if (rooms) hints.push(rooms);
  }
  if (hints.length === 0) {
    const { left, right, top, bottom } = sheet.bounds;
    const size = Math.max(right - left, bottom - top);
    if (size > 0) hints.push({ kind: "size", meters: HOME.usual / size, because: "Size of an ordinary home", trust: 0.1 });
  }
  return weigh(hints);
}
