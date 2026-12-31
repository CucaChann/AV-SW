/** Finds windows in walls whose faces run on: by the glass between the faces, or by the lines across at both sides. */
import { cross2 } from "../geometry";
import { runsAround, slideAlong, type Evidence, type Sighting } from "./evidence";
import { acrossOf, alongOf, placeOn } from "./ready";
import type { Run } from "./runs";
import type { Pieces, Wall } from "./walls";

/** Lines across closer to each other than this belong to one frame, metres. */
const FRAME = 0.13;
const SMALLEST = 0.28;
const WIDEST = 7;

type Cut = { from: number; to: number };

const penAt = (runs: readonly Run[], s: number) => {
  const pens = runs.flatMap(({ parts }) => parts.filter(({ from, to }) => from <= s && to >= s).map(({ pen }) => pen));
  return pens.length > 0 ? Math.max(...pens) : 0;
};

/** Panes with only a bar between them are one window. */
function withoutBars(windows: Sighting[]): Sighting[] {
  const joined: Sighting[] = [];
  for (const one of [...windows].sort((a, b) => a.from - b.from)) {
    const last = joined[joined.length - 1];
    if (last && one.from - last.to < FRAME) last.to = Math.max(last.to, one.to);
    else joined.push({ ...one });
  }
  return joined;
}

/** A panel that is drawn half open leaves a gap: what begins at a jamb goes on to the next one. */
function toJambs(from: number, to: number, jambs: readonly number[]): Cut {
  const reach = (to - from) * 0.6;
  const isAt = (s: number) => jambs.some((jamb) => Math.abs(jamb - s) < 0.04);
  if (isAt(from) && !isAt(to)) return { from, to: Math.min(...jambs.filter((jamb) => jamb > to && jamb < to + reach), Infinity) };
  if (isAt(to) && !isAt(from)) return { from: Math.max(...jambs.filter((jamb) => jamb < from && jamb > from - reach), -Infinity), to };
  return { from, to };
}

/** Panes that begin where others end are one opening; behind each other they are the panels of a sliding door. */
function besideEachOther(panes: readonly Run[]) {
  const joined: Array<{ from: number; to: number; at: number; slides: boolean }> = [];
  for (const { from, to, at } of [...panes].sort((one, two) => one.from - two.from)) {
    const last = joined[joined.length - 1];
    if (!last || from > last.to + 0.03) {
      joined.push({ from, to, at, slides: false });
      continue;
    }
    if (to > last.to + 0.3 && Math.abs(at - last.at) > 0.008) [last.slides, last.at] = [true, at];
    last.to = Math.max(last.to, to);
  }
  return joined;
}

export const windowsIn = (wall: Wall, pieces: Pieces, evidence: Evidence): Sighting[] => withoutBars(panesIn(wall, pieces, evidence));

function panesIn(wall: Wall, pieces: Pieces, evidence: Evidence): Sighting[] {
  const { ways, blur } = evidence.ready;
  const way = ways[wall.way];
  const half = wall.thick / 2;
  const near = 0.025 + blur;
  const joints = pieces.crossings(wall);
  const isJoint = (s: number) => joints.some(({ from, to }) => s > from - 0.03 - blur && s < to + 0.03 + blur);
  const found: Sighting[] = [];
  for (const span of wall.spans) {
    if (span.made === "line") found.push(...panesBeside(wall, span, evidence));
    if (span.made !== "pair" || span.to - span.from < SMALLEST) continue;
    const runs = [...runsAround(evidence, { way, at: wall.at, thick: wall.thick, from: span.from, to: span.to }, half + 0.02)];
    const inner: Run[] = [];
    const faces: Run[] = [];
    const across: number[] = [];
    const jambs: number[] = [];
    for (const run of runs) {
      const other = ways[run.way];
      if (run.way === wall.way) {
        const off = Math.abs(run.at - wall.at);
        if (off < half - 0.012 - blur * 0.4 && run.to - run.from > 0.2) inner.push(run);
        else if (Math.abs(off - half) < near) faces.push(run);
        continue;
      }
      if (Math.abs(cross2(way.along, other.along)) < 0.95) continue;
      const [p, q] = [placeOn(other, run.from, run.at), placeOn(other, run.to, run.at)];
      const [low, high] = [acrossOf(way, p) - wall.at, acrossOf(way, q) - wall.at].sort((a, b) => a - b);
      const s = (alongOf(way, p) + alongOf(way, q)) / 2;
      if (Math.min(high, half) - Math.max(low, -half) > half && high - low < wall.thick + 0.1) jambs.push(s);
      if (Math.abs(low + half) < near && Math.abs(high - half) < near && s > span.from + 0.05 && s < span.to - 0.05 && !isJoint(s)) across.push(s);
    }
    const cuts: Cut[] = [];
    for (const s of across.sort((a, b) => a - b)) {
      const last = cuts[cuts.length - 1];
      if (last && s - last.from < FRAME) last.to = s;
      else cuts.push({ from: s, to: s });
    }
    const covered = (from: number, to: number) => inner.reduce((most, run) => Math.max(most, Math.min(run.to, to) - Math.max(run.from, from)), 0) / (to - from);
    const between = cuts.slice(1).map((cut, i) => ({ from: cuts[i].from, to: cut.to })).filter(({ from, to }) => to - from > SMALLEST && to - from < WIDEST);
    const slides = ({ from, to }: Cut) => slideAlong(inner.filter((run) => run.from > from - 0.05 && run.to < to + 0.05), to - from);
    const glazed = between.filter((cut) => covered(cut.from, cut.to) > 0.68 || slides(cut));
    if (glazed.length > 0) {
      // Between two windows the wall has its layers, the same as at its ends: they are no glass.
      const layers = inner.filter((run) => run.to < cuts[0].from + 0.05 || run.from > cuts[cuts.length - 1].to - 0.05);
      const panes = glazed.filter(({ from, to }) => slides({ from, to }) || inner.some((run) => Math.min(run.to, to) - Math.max(run.from, from) > (to - from) * 0.68 && !layers.some(({ at }) => Math.abs(at - run.at) < 0.008 + blur)));
      found.push(...(panes.length > 0 ? panes : glazed).map((cut): Sighting => ({ kind: slides(cut) ? "sliding-door" : "window", ...cut })));
      continue;
    }
    if (cuts.length > 1) {
      // Glass is drawn with a finer pen than the wall.
      const pens = [penAt(faces, (span.from + cuts[0].from) / 2), penAt(faces, (span.to + cuts[cuts.length - 1].to) / 2)];
      const heavy = Math.max(...pens);
      const fine = heavy > 0 ? between.filter(({ from, to }) => penAt(faces, (from + to) / 2) < heavy * 0.75) : [];
      const steps = between.map(({ from, to }) => to - from);
      const even = cuts.length > 3 && steps.length === cuts.length - 1 && Math.max(...steps) < Math.min(...steps) * 1.12;
      // Without that, wall and window take turns, beginning with wall at the corners. Lines at even distances are the bars of one long window.
      const turns = even ? [{ from: cuts[0].from, to: cuts[cuts.length - 1].to }] : cuts.length % 2 === 0 ? cuts.filter((_, i) => i % 2 === 0).map((cut, i) => ({ from: cut.from, to: cuts[i * 2 + 1].to })) : [];
      found.push(...(fine.length > 0 ? fine : turns).filter(({ from, to }) => to - from > SMALLEST && to - from < WIDEST).map((cut): Sighting => ({ kind: "window", ...cut })));
      continue;
    }
    // Only panes, without lines across. Lines that run the whole wall are its inside: insulation, studs.
    const panes = inner.filter(({ from, to }) => to - from >= SMALLEST && to - from <= WIDEST && from >= span.from + 0.1 && to <= span.to - 0.1 && !isJoint(from) && !isJoint(to));
    for (const { slides, ...pane } of besideEachOther(panes)) {
      const wide = toJambs(pane.from, pane.to, jambs);
      const [from, to] = [wide.from, wide.to].every(Number.isFinite) ? [wide.from, wide.to] : [pane.from, pane.to];
      if (to - from <= WIDEST && !found.some((other) => other.from < to && other.to > from)) found.push({ kind: slides ? "sliding-door" : "window", from, to });
    }
  }
  return found;
}

/** Panes drawn on both sides of a wall that is only one line, or on it when their layer says so. They also tell how thick the wall is. */
function panesBeside(wall: Wall, span: { from: number; to: number }, evidence: Evidence): Sighting[] {
  const { ways, blur } = evidence.ready;
  const found: Sighting[] = [];
  const panes = [...runsAround(evidence, { way: ways[wall.way], at: wall.at, thick: 0.2, from: span.from, to: span.to }, 0.12)].flatMap(({ way, at, from, to, parts }) => {
    const off = Math.abs(at - wall.at);
    if (way !== wall.way || off > 0.21) return [];
    const glass = parts.filter(({ sort }) => sort === "window");
    const pieces = glass.length > 0 ? glass.map((part) => ({ at, from: part.from, to: part.to, glazed: true })) : off > 0.02 ? [{ at, from, to, glazed: false }] : [];
    return pieces.filter((pane) => pane.to - pane.from > SMALLEST && pane.to - pane.from < WIDEST && pane.from > span.from - 0.05 - blur && pane.to < span.to + 0.05 + blur);
  });
  for (const one of panes) {
    const two = panes.find((other) => (other.at - wall.at) * (one.at - wall.at) < 0 && Math.abs(other.from - one.from) < 0.06 + blur && Math.abs(other.to - one.to) < 0.06 + blur);
    if ((!two && !one.glazed) || found.some(({ from, to }) => from < one.to && to > one.from)) continue;
    found.push({ kind: "window", from: one.from, to: one.to, thick: two ? Math.abs(two.at - one.at) : undefined });
  }
  return found;
}
