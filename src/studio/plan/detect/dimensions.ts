/** Matches written dimensions with the lines they measure. */
import { along, cross2, distance, dot2, minus, toward } from "../geometry";
import type { Sheet, SheetLine, SheetText } from "../read/types";
import type { Point } from "../types";
import { Grid } from "./grid";
import { measuresOf, type Measure } from "./measures";

/** A dimension that was read: what it says, and how long it is on the sheet. */
export type Dimension = { text: string; says: Measure[]; length: number; line: SheetLine; /** The lines from the building out to it. */ helpers: SheetLine[] };

const MOST = 1500;

export function dimensionsOf(sheet: Sheet): Dimension[] {
  const written = sheet.texts.flatMap((text) => {
    const says = measuresOf(text.text);
    return says.length > 0 && text.height > 0 ? [{ text, says }] : [];
  });
  if (written.length === 0) return [];
  const heights = written.map(({ text }) => text.height).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1];
  const grid = new Grid<SheetLine>(usual * 6);
  for (const line of sheet.lines) grid.addLine(line, line.a, line.b);
  return written.slice(0, MOST).flatMap(({ text, says }) => measured(text, says, grid) ?? []);
}

function measured(text: SheetText, says: Measure[], grid: Grid<SheetLine>): Dimension | null {
  const angle = (text.turn * Math.PI) / 180;
  const d: Point = [Math.cos(angle), Math.sin(angle)];
  const beside = (line: SheetLine) => Math.abs(cross2(d, minus(line.a, text.at)));
  const reach = text.height * 2.6;
  const near = [...grid.near(text.at, reach + text.width / 2, 3000)];
  // The line runs alongside the text, under it, over it or on both sides of it.
  const alongside = near
    .filter((line) => Math.abs(cross2(d, toward(line.a, line.b))) < 0.05 && distance(line.a, line.b) > text.height * 1.5 && beside(line) < reach)
    .map((line) => {
      const [p, q] = [dot2(minus(line.a, text.at), d), dot2(minus(line.b, text.at), d)].sort((a, b) => a - b);
      return { line, from: p, to: q, off: beside(line) };
    })
    .filter(({ from, to }) => from < text.width * 0.75 && to > -text.width * 0.75)
    .sort((one, two) => one.off - two.off);
  for (const { line, from, to, off } of alongside.slice(0, 4)) {
    // Broken around the text, the other half goes on behind it.
    const half = alongside.find((other) => other.line !== line && Math.abs(other.off - off) < text.height * 0.2 && (other.from > to - 1e-9 || other.to < from + 1e-9));
    const [start, stop] = [Math.min(from, half?.from ?? from), Math.max(to, half?.to ?? to)];
    const side = cross2(d, minus(line.a, text.at));
    const base = along(text.at, [-d[1], d[0]], side);
    const stops = new Map<number, SheetLine | null>([[start, null], [stop, null]]);
    const steps = Math.min(200, Math.ceil((stop - start) / (text.height * 5)));
    for (let i = 0; i <= steps; i += 1) {
      for (const other of grid.near(along(base, d, start + ((stop - start) * i) / Math.max(1, steps)), text.height * 3, 2000)) {
        const e = toward(other.a, other.b);
        const sine = cross2(d, e);
        if (Math.abs(sine) < 0.3) continue;
        const [s1, s2] = [cross2(d, minus(other.a, base)), cross2(d, minus(other.b, base))];
        // Ticks and helper lines cross the line or end on it.
        if (Math.min(s1, s2) > text.height * 0.15 || Math.max(s1, s2) < -text.height * 0.15) continue;
        const at = dot2(minus(other.a, base), d) - (s1 / sine) * dot2(d, e);
        if (at < start - text.height * 0.3 || at > stop + text.height * 0.3) continue;
        // A helper line comes from the building and ends shortly behind the dimension; a wall goes on.
        const helps = Math.abs(s1 - s2) > text.height * 1.2 && Math.abs(sine) > 0.9 && Math.min(Math.abs(s1), Math.abs(s2)) < text.height * 2.2;
        stops.set(at, helps ? other : (stops.get(at) ?? null));
      }
    }
    const sorted = [...stops.keys()].sort((a, b) => a - b);
    const [left, right] = [sorted.filter((s) => s < -text.height * 0.2), sorted.filter((s) => s > text.height * 0.2)];
    let best: [number, number] | null = null;
    let least = Infinity;
    for (const a of left.slice(-6)) {
      for (const b of right.slice(0, 6)) {
        // Dimensions are written in the middle.
        const miss = Math.abs(a + b) / 2;
        if (b - a > text.height && miss < (b - a) * 0.06 + text.height * 0.25 && miss + (b - a) * 0.02 < least) [best, least] = [[a, b], miss + (b - a) * 0.02];
      }
    }
    if (!best) continue;
    const helpers = [...stops].flatMap(([s, helper]) => (helper && s >= start - text.height && s <= stop + text.height ? [helper] : []));
    return { text: text.text.trim(), says, length: best[1] - best[0], line, helpers };
  }
  return null;
}
