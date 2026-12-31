/**
 * Finds door swings from the door itself: a quarter circle that begins at the
 * free end of a line and turns around a point on it. Furniture and letters that
 * cross a swing don't matter this way, there only has to be ink all along.
 */
import { distance, toward } from "../../geometry";
import type { Point } from "../../types";
import { adjusted, type Circle } from "./fit";
import type { InkMap } from "./ink";
import { grown } from "./mask";
import { across, type Arc, type Line, type Rough } from "./strokes";

/** Smallest swing: pixels, and as a share of the picture's long side. Anything smaller is found in letters all the time. */
const SMALLEST = [20, 0.008];
/** Largest one, as a share of the long side: a door in a plan of a single room. */
const LARGEST = 0.2;
/** Share of a swing that has to be clear of anything that crosses it. */
const CLEAR = 0.4;
/** How much longer than the door its line may be, pixels: it runs on to what it touches. */
const EXTRA = [0, 2, 4, 6];
/** Lines looked at; the longest come first. */
const MOST = 6000;
const DEGREES = 180 / Math.PI;

/** How much of a quarter circle has ink, 0 when it is too little. The last bit at the wall doesn't count. */
function inkAlong(inky: Uint8Array, { width, height }: InkMap, [cx, cy]: Point, radius: number, begin: number, way: number) {
  // A few places first: most tries end there.
  for (const [count, most] of [[12, 2], [Math.max(12, Math.round(radius * 1.2)), radius * 0.12]]) {
    let misses = 0;
    for (let k = 0; k < count; k += 1) {
      const angle = begin + (way * (3 + (83 * (k + 0.5)) / count)) / DEGREES;
      const [x, y] = [Math.floor(cx + Math.cos(angle) * radius), Math.floor(cy + Math.sin(angle) * radius)];
      if (x >= 0 && y >= 0 && x < width && y < height && inky[y * width + x]) continue;
      misses += 1;
      if (misses > most) return 0;
    }
    if (count > 12) return 1 - misses / count;
  }
  return 1;
}

/** Lays a quarter circle exactly on its stroke; null when most of it is no stroke of its own, only bits of other things. */
function settled(map: InkMap, start: Circle, from: number, reach: number, first: number): Arc | null {
  const count = Math.max(24, Math.min(160, Math.round(start.radius * 1.2)));
  let circle = start;
  let amounts: number[] = [];
  for (const near of [1.6, 1.6, 1, 0.8]) {
    amounts = [];
    const fit = adjusted(0, count, (i) => {
      const angle = (from + (90 * (i + 0.5)) / count) / DEGREES;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const profile = across(map, circle.x + c * circle.radius, circle.y + s * circle.radius, c, s, reach);
      if (!profile || Math.abs(profile.off) > near) return null;
      amounts.push(profile.amount);
      return [c, s, profile.off];
    });
    if (!fit || amounts.length < count * CLEAR) return null;
    circle = { x: circle.x + fit[0], y: circle.y + fit[1], radius: circle.radius + fit[2] };
  }
  const moved = Math.max(Math.hypot(circle.x - start.x, circle.y - start.y), Math.abs(circle.radius - start.radius));
  if (moved > Math.max(2.5, start.radius * 0.06)) return null;
  return { ...circle, from, to: from + 90, pen: amounts.sort((one, two) => one - two)[amounts.length >> 1], first };
}

/** Whether the ink goes on before the door: then it is the edge of a round table. */
function goesOn(inky: Uint8Array, { width, height }: InkMap, { x, y, radius }: Circle, begin: number, way: number) {
  let hits = 0;
  for (let i = 0; i < 12; i += 1) {
    const angle = begin - (way * (8 + i * 2)) / DEGREES;
    const [u, v] = [Math.floor(x + Math.cos(angle) * radius), Math.floor(y + Math.sin(angle) * radius)];
    if (u >= 0 && v >= 0 && u < width && v < height && inky[v * width + u]) hits += 1;
  }
  return hits > 9;
}

/** `strokes` marks everything that is drawn with a thin pen. */
export function swingsAt(map: InkMap, strokes: Uint8Array, lines: readonly Line[], reach: number): Arc[] {
  const inky = grown(strokes, map, 1);
  const long = Math.max(map.width, map.height);
  const [smallest, largest] = [Math.max(SMALLEST[0], long * SMALLEST[1]), long * LARGEST];
  const found: Arc[] = [];
  const leaves = lines.map((line) => ({ ...line, length: distance(line.a, line.b) })).filter(({ length }) => length > smallest);
  for (const { a, b, length, first } of leaves.sort((one, two) => two.length - one.length).slice(0, MOST)) {
    for (const [free, other] of [[a, b], [b, a]]) {
      const [dx, dy] = toward(other, free);
      const begin = Math.atan2(dy, dx);
      for (const way of [1, -1]) {
        let best: { center: Point; radius: number; share: number } | null = null;
        for (const extra of EXTRA) for (let radius = Math.min(length - extra + 1, largest); radius >= smallest; radius -= 1) {
          const center: Point = [free[0] - dx * (radius + extra), free[1] - dy * (radius + extra)];
          const share = inkAlong(inky, map, center, radius, begin, way);
          if (share > (best?.share ?? 0)) best = { center, radius, share };
        }
        if (!best) continue;
        const circle = { x: best.center[0], y: best.center[1], radius: best.radius };
        const swing = goesOn(inky, map, circle, begin, way) ? null : settled(map, circle, begin * DEGREES + (way > 0 ? 0 : -90), reach, first);
        if (swing) found.push(swing);
      }
    }
  }
  return found;
}

/** The straight pieces beyond the ends of an arc that was cut: the end of a wall goes on in the direction of the swing. */
export function runsOn({ from, to }: Arc, cut: Arc): Rough[] {
  const { x, y, radius, first } = cut;
  return [{ at: cut.from, way: -1, over: cut.from - from }, { at: cut.to, way: 1, over: to - cut.to }].flatMap(({ at, way, over }) => {
    // The cut arc may count from another turn.
    const length = ((((over + 180) % 360) + 360) % 360 - 180) * (radius / DEGREES);
    if (length < 4) return [];
    const [c, s] = [Math.cos(at / DEGREES), Math.sin(at / DEGREES)];
    const a: Point = [x + c * radius, y + s * radius];
    return [{ a, b: [a[0] - s * way * length, a[1] + c * way * length] as Point, weight: length, first }];
  });
}

/** Ends an arc where a quarter circle does: at a wall it may run on a little, or stop early. */
export function quartered<T extends { from: number; to: number; radius: number }>(arc: T, tilt: number): T {
  const sweep = arc.to - arc.from;
  if (arc.radius < SMALLEST[0] || sweep < 80 || sweep > 122) return arc;
  const square = (angle: number) => Math.round((angle - tilt) / 90) * 90 + tilt;
  const [from, to] = [square(arc.from), square(arc.to)];
  const [early, late] = [from - arc.from, arc.to - to];
  if (Math.round(to - from) !== 90 || early < -6 || early > 16 || late < -6 || late > 16) return arc;
  const turns = Math.floor(from / 360) * 360;
  return { ...arc, from: from - turns, to: from - turns + 90 };
}
