/** What the ceilings and walls of a floor plan keep when its walls change: the light along their edges, and their paint. */
import { cross2, distance, dot2, minus, toward } from "../plan/geometry";
import type { Point } from "../plan/types";
import { ceilingSlots } from "../scene/planRoom";
import { isIn, shellOf, type Space } from "../scene/shell";
import type { LightSlot } from "../scene/types";
import { addRun } from "./operations";
import type { LinearRun, Room, StudioDocument } from "./types";

/** A side of a room that is farther than this from where another one was didn't take its place, metres. */
const FAR = 1.5;

/** A straight part of what goes around a room. */
type Stretch = { id: string; a: Point; b: Point };
type Edge = Stretch & { slot: LightSlot };

const edgesOf = (space: Space): Edge[] => ceilingSlots(space).map((slot) => ({ id: slot.id, slot, a: [slot.start[0], slot.start[2]], b: [slot.end[0], slot.end[2]] }));

/** How far two stretches run beside each other, metres; zero when they don't run the same way. */
function beside(one: Stretch, two: Stretch) {
  const d = toward(one.a, one.b);
  if (dot2(d, toward(two.a, two.b)) < 0.99 || Math.abs(cross2(d, minus(two.a, one.a))) > FAR) return 0;
  const [from, to, end] = [two.a, two.b, one.b].map((p) => dot2(minus(p, one.a), d));
  return Math.max(0, Math.min(to, end) - Math.max(from, 0));
}

/** The stretch that was where this one is now: the one that most of it runs beside. One that moved far is known by its name. */
function wasThere<T extends Stretch>(before: readonly T[], now: Stretch): T | undefined {
  const along = before.map((was) => ({ was, long: beside(was, now) })).reduce((best, one) => (one.long > best.long ? one : best), { was: undefined as T | undefined, long: 0.001 });
  return along.was ?? before.find((was) => was.id === now.id && dot2(toward(was.a, was.b), toward(now.a, now.b)) > 0.99);
}

/** The rooms that were where one is now. */
const placeOf = (before: readonly Space[], space: Space) => before.filter((was) => was.id === space.id || isIn(space, was.middle) || isIn(was, space.middle));

const lengthOf = ({ a, b }: Stretch) => distance(a, b);

/** Light along an edge of a ceiling, and not of millwork. */
export const isOnCeiling = ({ slotId }: LinearRun) => slotId?.startsWith("room/") ?? false;

/**
 * The home in its new walls, with the light that was along its ceilings. An edge
 * that is in several parts now has it along each of them, and a ceiling that was
 * lit all around still is.
 */
export function keepCoves(document: StudioDocument, before: Room): StudioDocument {
  const old = new Map(document.runs.filter(isOnCeiling).map((run) => [run.slotId, run]));
  if (old.size === 0) return document;
  const was = shellOf(before).spaces;
  const kept = new Map<LinearRun, LightSlot>();
  const more: Array<{ run: LinearRun; slot: LightSlot }> = [];
  for (const space of shellOf(document.room).spaces) {
    const last = placeOf(was, space).flatMap(edgesOf);
    const around = last.every(({ id }) => old.has(id));
    const edges = edgesOf(space).map((edge) => {
      const from = wasThere(last, edge);
      return { ...edge, from, run: from && old.get(from.id) };
    });
    // The longest part of an edge keeps its light, and the others get the same.
    for (const { run, slot } of [...edges].sort((one, two) => lengthOf(two) - lengthOf(one))) {
      if (run && kept.has(run)) more.push({ run, slot });
      else if (run) kept.set(run, slot);
    }
    // A new side gets the light of the next one that has some, going around.
    if (around) edges.forEach(({ from, slot }, i) => {
      const run = from ? undefined : [...edges.slice(i), ...edges].find((edge) => edge.run)?.run;
      if (run) more.push({ run, slot });
    });
  }
  const runs = document.runs.flatMap((run): LinearRun[] => {
    const slot = kept.get(run);
    return slot ? [{ ...run, slotId: slot.id, start: slot.start, end: slot.end }] : isOnCeiling(run) ? [] : [run];
  });
  return more.reduce((next, { run: { product, zoneId }, slot }) => addRun(next, { product, zoneId, slot }).document, { ...document, runs });
}

/** The finishes of a home in its new walls: what a wall had of its own stays on it, whatever it is called now. */
export function keepPaint(before: Room, room: Room): Room["finishes"] {
  const own = before.finishes as Record<string, string | undefined>;
  const was = shellOf(before).spaces;
  const named = was.flatMap(({ faces }) => faces).filter(({ id }) => own[id]);
  if (named.length === 0) return room.finishes;
  const finishes: Record<string, string> = { ...room.finishes };
  for (const { id } of named) delete finishes[id];
  for (const space of shellOf(room).spaces) {
    const last = placeOf(was, space).flatMap(({ faces }) => faces);
    for (const face of space.faces) {
      const finish = own[wasThere(last, face)?.id ?? ""];
      if (finish) finishes[face.id] = finish;
    }
  }
  return finishes as Room["finishes"];
}
