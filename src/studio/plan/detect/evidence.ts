/** What doors and windows look like in a drawing: swings, leaves, panes of glass. */
import { cross2, distance, dot2, minus, toward } from "../geometry";
import type { OpeningKind, Point } from "../types";
import { Grid } from "./grid";
import { acrossOf, alongOf, placeOn, type Ready, type Stroke, type Way } from "./ready";
import type { Run } from "./runs";

/** A quarter circle that a door draws on the floor, with its leaf when there is one. */
export type Swing = { hinge: Point; ends: [Point, Point]; /** Which end the open leaf points to; -1 when it isn't drawn. */ leaf: -1 | 0 | 1; radius: number; used: boolean };

/** A place along a wall where something may be. */
export type Spot = { way: Way; at: number; thick: number; from: number; to: number; /** How much farther from the wall to look: more where its thickness isn't known. */ more?: number };

export type Sighting = {
  kind: OpeningKind;
  from: number;
  to: number;
  /** At which end the hinges are, and to which side across the leaf opens. */
  hinge?: "from" | "to";
  side?: 1 | -1;
  /** The thickness of the wall when only the window shows it. */
  thick?: number;
  swings?: Swing[];
  /** The lines that are open leaves. */
  leaves?: Run[];
  /** Nothing is drawn there. */
  bare?: boolean;
  /** Between the end of a wall and the next one across. */
  aside?: "from" | "to";
};

export type Evidence = {
  swings: Swing[];
  swingGrid: Grid<Swing>;
  runGrid: Grid<Run>;
  ready: Ready;
  /** Lines on a layer for doors that no swing goes with. */
  leaves: Array<{ a: Point; b: Point }>;
  /** Dashed lines: beams, soffits and garage doors overhead. */
  overhead: Grid<Stroke>;
  /** Whether a line is the face of a wall, as far as walls are known: then it can't be the leaf of a door. */
  isFace: (run: Run, from: number, to: number) => boolean;
};

export function gatherEvidence(ready: Ready, runs: readonly Run[]): Evidence {
  const { ways, rounds, blur, strokes } = ready;
  const runGrid = new Grid<Run>(0.5);
  for (const run of runs) if (!run.pattern) runGrid.addLine(run, placeOn(ways[run.way], run.from, run.at), placeOn(ways[run.way], run.to, run.at));
  const ends = new Grid<(typeof strokes)[number]>(0.25);
  const doors = rounds.filter(({ radius, from, to }) => radius > 0.4 && radius < 1.45 && to - from > 24 && to - from < 135);
  if (doors.length > 0) for (const stroke of strokes) {
    const length = distance(stroke.a, stroke.b);
    if (length < 0.35 || length > 1.6) continue;
    ends.addAt(stroke, stroke.a);
    ends.addAt(stroke, stroke.b);
  }
  const swings = doors.map(({ center, radius, from, to }): Swing => {
    const point = (degrees: number): Point => [center[0] + radius * Math.cos((degrees * Math.PI) / 180), center[1] + radius * Math.sin((degrees * Math.PI) / 180)];
    const tips: [Point, Point] = [point(from), point(to)];
    let leaf: Swing["leaf"] = -1;
    let least = 0.14 * radius + blur * 2;
    let drawn: (typeof strokes)[number] | null = null;
    for (const stroke of ends.near(center, 0.1)) {
      for (const [p, q] of [[stroke.a, stroke.b], [stroke.b, stroke.a]]) {
        if (distance(p, center) > 0.07 + blur * 2) continue;
        tips.forEach((tip, i) => {
          const off = distance(tip, q);
          if (off < least) [leaf, least, drawn] = [i as 0 | 1, off, stroke];
        });
      }
    }
    // An open door is no face of a wall, even when something stands behind it.
    if (drawn) (drawn as (typeof strokes)[number]).leaf = true;
    return { hinge: center, ends: tips, leaf, radius, used: false };
  });
  const swingGrid = new Grid<Swing>(1);
  for (const swing of swings) swingGrid.addAt(swing, swing.hinge);
  const overhead = new Grid<Stroke>(1);
  for (const stroke of strokes) if (stroke.dashed && stroke.way >= 0) overhead.addLine(stroke, stroke.a, stroke.b);
  const leaves = strokes.filter(({ a, b, sort, leaf, dashed }) => sort === "door" && !leaf && !dashed && distance(a, b) > 0.5 && distance(a, b) < 1.35).slice(0, 2000);
  return { swings, swingGrid, runGrid, ready, leaves, overhead, isFace: () => false };
}

/** The way a swing closes, given the direction of the wall: which end is on the wall, and which one stands open. */
function closing({ hinge, ends, leaf }: Swing, { along }: Way): { closed: Point; open: Point } | null {
  const slant = ends.map((tip) => Math.abs(cross2(toward(hinge, tip), along)));
  const flat = leaf === -1 ? (slant[0] < slant[1] ? 0 : 1) : 1 - leaf;
  if (slant[flat] > 0.27) {
    // The leaf drawn closed, and a line for the opening: the other way round fits.
    return leaf !== -1 && slant[leaf] < 0.1 ? { closed: ends[leaf], open: ends[1 - leaf] } : null;
  }
  return { closed: ends[flat], open: ends[1 - flat] };
}

const NEAR_HINGE = 0.17;

/** Doors by their swings, in or beside a stretch of wall. */
export function swingAt({ swingGrid, ready }: Evidence, { way, at, thick, from, to, more = 0 }: Spot, loose = false): Sighting | null {
  const width = to - from;
  const found: Array<{ swing: Swing; start: number; stop: number; side: 1 | -1 }> = [];
  for (const swing of swingGrid.near(placeOn(way, (from + to) / 2, at), width / 2 + 0.6)) {
    if (swing.used || Math.abs(acrossOf(way, swing.hinge) - at) > thick / 2 + 0.16 + ready.blur + more) continue;
    const ends = closing(swing, way);
    if (!ends) continue;
    const [start, stop] = [alongOf(way, swing.hinge), alongOf(way, ends.closed)];
    const side = dot2(minus(ends.open, swing.hinge), way.across) > 0 ? 1 : -1;
    if (Math.min(start, stop) < from - NEAR_HINGE || Math.max(start, stop) > to + NEAR_HINGE) continue;
    found.push({ swing, start, stop, side });
  }
  if (found.length === 0) return null;
  const near = Math.max(0.12, width * 0.14);
  const [left, right] = [found.filter(({ start, stop }) => stop > start), found.filter(({ start, stop }) => stop < start)];
  for (const one of left) {
    const two = right.find(({ stop }) => Math.abs(stop - one.stop) < 0.14);
    if (two && (loose || Math.abs(one.start - from) + Math.abs(two.start - to) < near * 2)) return { kind: "double-door", from: loose ? one.start : from, to: loose ? two.start : to, side: one.side, swings: [one.swing, two.swing] };
  }
  const best = found.map((item) => ({ ...item, off: Math.abs(Math.min(item.start, item.stop) - from) + Math.abs(Math.max(item.start, item.stop) - to) })).sort((a, b) => a.off - b.off)[0];
  const hinge = best.stop > best.start ? "from" : "to";
  if (loose || best.off < near * 2) return { kind: "door", from: loose ? Math.min(best.start, best.stop) : from, to: loose ? Math.max(best.start, best.stop) : to, hinge, side: best.side, swings: [best.swing] };
  // A door beside a fixed pane: only the door's own part.
  if (best.swing.radius > 0.55 && best.swing.radius > width * 0.3) return { kind: "door", from: Math.max(from, Math.min(best.start, best.stop)), to: Math.min(to, Math.max(best.start, best.stop)), hinge, side: best.side, swings: [best.swing] };
  return null;
}

export const runsAround = ({ runGrid }: Evidence, { way, at, from, to }: Spot, reach: number) => {
  const found = new Set<Run>();
  for (let s = from; ; s = Math.min(to, s + 1)) {
    for (const run of runGrid.near(placeOn(way, s, at), reach)) found.add(run);
    if (s >= to) return found;
  }
};

/** A door by its open leaf alone: a line as long as the opening is wide that starts at one of its ends. */
export function leafAt(evidence: Evidence, spot: Spot): Sighting | null {
  const { way, at, thick, from, to, more = 0 } = spot;
  const width = to - from;
  if (width < 0.5 || width > 2.6) return null;
  const { ways, blur } = evidence.ready;
  let best: Sighting | null = null;
  let least = 0.13;
  const leaves: Array<{ hinge: "from" | "to"; side: 1 | -1; length: number; run: Run }> = [];
  for (const run of runsAround(evidence, spot, thick / 2 + 0.4)) {
    if (run.to - run.from < 0.38 || run.to - run.from > 1.9) continue;
    const other = ways[run.way];
    const slant = Math.abs(cross2(other.along, way.along));
    if (slant < 0.34 || evidence.isFace(run, run.from, run.to)) continue;
    const [p, q] = [placeOn(other, run.from, run.at), placeOn(other, run.to, run.at)];
    for (const [foot, tip] of [[p, q], [q, p]]) {
      const off = acrossOf(way, foot) - at;
      const side = acrossOf(way, tip) > acrossOf(way, foot) ? 1 : -1;
      // From the face of the wall: the end of the wall and the leaf can be one line.
      const length = (Math.abs(acrossOf(way, tip) - at) - thick / 2) / slant;
      if (Math.abs(off) > thick / 2 + 0.05 + blur + more || length < 0.35 || length > 1.4) continue;
      for (const [hinge, end] of [["from", from], ["to", to]] as const) {
        if (Math.abs(alongOf(way, foot) - end) > 0.08 + blur) continue;
        leaves.push({ hinge, side, length, run });
        const miss = Math.abs(length / width - 1);
        if (miss < least) [best, least] = [{ kind: "door", from, to, hinge, side, leaves: [run] }, miss];
      }
    }
  }
  const [one, two] = [leaves.find(({ hinge }) => hinge === "from"), leaves.find(({ hinge }) => hinge === "to")];
  if (!best && one && two && one.side === two.side && Math.abs(one.length - two.length) < width * 0.1 && Math.abs(one.length + two.length - width) < width * 0.15) return { kind: "double-door", from, to, side: one.side, leaves: [one.run, two.run] };
  return best;
}

type Pane = { from: number; to: number; at: number };

/**
 * Whether panes are the panels of a sliding door: behind each other, one
 * beginning about where another one ends. In a window with several frames the
 * glass goes on at the same depth.
 */
export function slideAlong(panes: readonly Pane[], width: number): boolean {
  if (width < 1.1) return false;
  const panels = panes.filter(({ from, to }) => to - from > Math.max(0.35, width * 0.12) && to - from < width * 0.8);
  return panels.some((one) => {
    const after = panels.filter(({ from }) => from > one.from + 0.3 && Math.abs(from - one.to) < 0.16);
    return after.length > 0 && after.every(({ at }) => Math.abs(at - one.at) > 0.008);
  });
}

/** Lines right through an opening, well inside of the wall. Nobody draws those in a door. */
function isGlazed(evidence: Evidence, spot: Spot): boolean {
  const { way, at, thick, from, to } = spot;
  const { ways, blur } = evidence.ready;
  const lines = [...runsAround(evidence, spot, thick / 2)].filter((run) => ways[run.way] === way && Math.abs(run.at - at) < thick / 2 - 0.03 - blur && Math.min(run.to, to) - Math.max(run.from, from) > (to - from) * 0.95);
  return lines.some((one) => lines.some((two) => Math.abs(two.at - one.at) > 0.008));
}

/** What a gap in a wall is, by all that is drawn in it. */
export const drawnAt = (evidence: Evidence, spot: Spot): Sighting | null => swingAt(evidence, spot) ?? (isGlazed(evidence, spot) ? glassAt(evidence, spot) : null) ?? leafAt(evidence, spot) ?? glassAt(evidence, spot);

/** Whether a dashed line runs through a gap in a wall: the door of a garage, or the wall above a wide passage. */
export function isBridged({ overhead, ready }: Evidence, { way, at, thick, from, to }: Spot): boolean {
  const reach = thick / 2 + 0.05 + ready.blur;
  const near = new Set<Stroke>();
  for (let s = from; ; s = Math.min(to, s + 1)) {
    for (const stroke of overhead.near(placeOn(way, s, at), reach)) near.add(stroke);
    if (s >= to) break;
  }
  const lines = [...near].filter(({ a, b }) => Math.abs(acrossOf(way, a) - at) < reach && Math.abs(acrossOf(way, b) - at) < reach);
  const parts = lines.map(({ a, b }) => [alongOf(way, a), alongOf(way, b)].sort((one, two) => one - two)).sort((one, two) => one[0] - two[0]);
  let [covered, reached] = [0, from];
  for (const [start, stop] of parts) {
    covered += Math.max(0, Math.min(to, stop) - Math.max(reached, start));
    reached = Math.max(reached, stop);
  }
  return covered > (to - from) * 0.85;
}

/** Panes of glass along a wall: lines between its faces, or on them where the wall itself stops. */
export function glassAt(evidence: Evidence, spot: Spot): Sighting | null {
  const { way, at, thick, from, to, more = 0 } = spot;
  const reach = 0.04 + more;
  const width = to - from;
  if (width < 0.25) return null;
  const { ways, blur } = evidence.ready;
  const panes: Pane[] = [];
  for (const run of runsAround(evidence, spot, thick / 2 + reach)) {
    if (ways[run.way] !== way || Math.abs(run.at - at) > thick / 2 + reach + blur) continue;
    const [start, stop] = [Math.max(run.from, from), Math.min(run.to, to)];
    if (stop - start > width * 0.2 && !evidence.isFace(run, start, stop)) panes.push({ from: start, to: stop, at: run.at });
  }
  // Beside a wall that is one line, panes come on both sides of it, or in its place.
  if (panes.length === 0 || (more > 0 && !panes.some((pane) => Math.abs(pane.at - at) < 0.04) && !(panes.some((pane) => pane.at < at) && panes.some((pane) => pane.at > at)))) return null;
  let covered = 0;
  let reached = from;
  for (const pane of panes.sort((one, two) => one.from - two.from)) {
    covered += Math.max(0, pane.to - Math.max(reached, pane.from));
    reached = Math.max(reached, pane.to);
  }
  if (covered < width * 0.7) return null;
  // One line in the face of the wall is none: dimensions are drawn out from there, often to the next building.
  if (width > 1.2 && thick > 0.1 && more === 0 && panes.every((pane) => Math.abs(pane.at - panes[0].at) < 0.01 + blur) && Math.abs(panes[0].at - at) > thick / 2 - 0.02 - blur) return null;
  const half = (pane: { from: number; to: number }) => (pane.to - pane.from > width * 0.68 ? "whole" : (pane.from + pane.to) / 2 < (from + to) / 2 ? "from" : "to");
  const halves = panes.filter((pane) => half(pane) !== "whole" && pane.to - pane.from > width * 0.3);
  const [first, last] = ["from", "to"].map((side) => halves.filter((pane) => half(pane) === side));
  const slides = slideAlong(panes, width) || (width > 1.1 && last.length > 0 && first.some((one) => last.every((two) => Math.abs(two.at - one.at) > 0.008)));
  const wide = Math.max(...panes.map((pane) => Math.abs(pane.at - at))) * 2;
  return { kind: slides ? "sliding-door" : "window", from, to, thick: wide > THIN_GLASS ? wide : undefined };
}

/** Panes closer to the middle than this say nothing about the thickness of the wall. */
const THIN_GLASS = 0.07;
