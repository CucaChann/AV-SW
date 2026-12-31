/** Outlines of dark areas, with straight sides that lie on their edges to a part of a pixel. */
import { cross2, distance, distanceToSegment, dot2, meetingPoint, minus, shareAlong, signedArea, toward } from "../../geometry";
import type { Point } from "../../types";
import { steadyFit, type Straight } from "./fit";
import { inkAt, type InkMap } from "./ink";
import type { Size } from "./mask";

/** How far the steps of the pixels may be from a straight side. */
const STEPS = 1.15;
/** Sides shorter than this are rounded corners and dirt when their neighbors meet close by. */
const SHORT = 4.5;
/** Width of the slit that opens a ring, so that its outline doesn't touch itself. */
const SLIT = 0.02;
/** No side needs more measurements than this. */
const SAMPLES = 160;

/** One side of an area, with the area to the right when going from `a` to `b`. */
export type Edge = Straight & { a: Point; b: Point; length: number };
/** The sides around an area, or around a hole in it. */
export type Loop = { edges: Edge[]; hole: boolean };

/** Walks around everything in a mask, with the inside to the right. Each walk is a list of corners between pixels. */
export function walksAround(mask: Uint8Array, { width, height }: Size): Array<{ corners: Point[]; first: number }> {
  const seen = new Uint8Array(mask.length);
  const walks: Array<{ corners: Point[]; first: number }> = [];
  const [stepX, stepY] = [[1, 0, -1, 0], [0, 1, 0, -1]];
  // The pixels ahead, to the left and to the right, for each direction from a corner between pixels.
  const left = [-width, 0, -1, -width - 1];
  const right = [0, -1, -width - 1, -width];
  for (let first = width; first < mask.length; first += 1) {
    if (!mask[first] || mask[first - width] || seen[first]) continue;
    const corners: Point[] = [];
    let [x, y, direction] = [first % width, Math.floor(first / width), 0];
    let turned = true;
    for (let guard = width * height * 4; guard > 0; guard -= 1) {
      const at = y * width + x;
      if (direction === 0) {
        if (seen[at]) break;
        seen[at] = 1;
      }
      if (turned) corners.push([x, y]);
      x += stepX[direction];
      y += stepY[direction];
      const next = y * width + x;
      const before = direction;
      if (!mask[next + right[direction]]) direction = (direction + 1) % 4;
      else if (mask[next + left[direction]]) direction = (direction + 3) % 4;
      turned = direction !== before;
    }
    walks.push({ corners, first });
  }
  return walks;
}

/** Leaves out corners that are closer than `most` to the straight line between the ones that stay. */
export function simplified(corners: readonly Point[], most: number): Point[] {
  const count = corners.length;
  if (count < 4) return [...corners];
  // Two corners far apart to begin with.
  const farthest = (from: Point) => corners.reduce((best, p, i) => (distance(p, from) > distance(corners[best], from) ? i : best), 0);
  const start = farthest(corners[0]);
  const end = farthest(corners[start]);
  const kept = new Uint8Array(count);
  kept[start] = kept[end] = 1;
  const open: Array<[number, number]> = [[start, end < start ? end + count : end], [end, start < end ? start + count : start]];
  while (open.length > 0) {
    const [from, to] = open.pop()!;
    const [a, b] = [corners[from % count], corners[to % count]];
    let [worst, off] = [-1, most];
    for (let i = from + 1; i < to; i += 1) {
      const gap = distanceToSegment(a, b, corners[i % count]);
      if (gap > off) [worst, off] = [i, gap];
    }
    if (worst < 0) continue;
    kept[worst % count] = 1;
    open.push([from, worst], [worst, to]);
  }
  return corners.filter((_, i) => kept[i]);
}

/** Takes away short sides that are only rounded corners, dirt, or steps of a pixel. */
function cleaned(points: Point[], short: number): Point[] {
  const out = [...points];
  for (let i = 0, calm = 0; calm < out.length && out.length > 3; ) {
    const count = out.length;
    const at = (k: number) => ((k % count) + count) % count;
    const [before, a, b, after] = [out[at(i - 1)], out[at(i)], out[at(i + 1)], out[at(i + 2)]];
    let changed = false;
    if (distance(before, b) < short && Math.max(distance(before, a), distance(a, b)) < short * 2) {
      // A thorn: where a line begins that ends at the wall.
      out.splice(at(i), 1);
      changed = true;
    } else if (distance(a, b) < short) {
      const [p, n] = [toward(before, a), toward(b, after)];
      if (dot2(p, n) > 0.9 && Math.max(distanceToSegment(before, after, a), distanceToSegment(before, after, b)) < 1.7) {
        for (const k of [at(i), at(i + 1)].sort((one, two) => two - one)) out.splice(k, 1);
        changed = true;
      } else if (Math.abs(cross2(p, n)) > 0.35) {
        const tip = meetingPoint(a, p, b, n);
        // Ahead of the side before and behind the side after: the corner was only cut.
        if (tip && dot2(minus(tip, a), p) > -1 && dot2(minus(tip, b), n) < 1 && distance(tip, a) < short * 1.5 && distance(tip, b) < short * 1.5) {
          out[at(i)] = tip;
          out.splice(at(i + 1), 1);
          changed = true;
        }
      }
    }
    if (changed) {
      calm = 0;
      i = Math.max(0, i - 2) % out.length;
    } else {
      calm += 1;
      i = (i + 1) % out.length;
    }
  }
  return out;
}

/** Lays a side on the edge in the picture: where the ink is half as dark as inside. */
function fitted(map: InkMap, a: Point, b: Point): Edge {
  const length = distance(a, b);
  const [dx, dy] = toward(a, b);
  const plain: Edge = { a, b, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, dx, dy, length };
  const margin = Math.min(2.5, length / 4);
  const count = Math.min(SAMPLES, Math.max(4, Math.round(length - margin * 2)));
  const places: number[] = [];
  const offsets: number[] = [];
  const profile = new Float32Array(15);
  for (let k = 0; k < count; k += 1) {
    const s = margin + ((k + 0.5) / count) * (length - margin * 2);
    const [px, py] = [a[0] + dx * s, a[1] + dy * s];
    // From 3.5 pixels inside to 3.5 outside.
    let [peak, top] = [0, 0];
    for (let j = 0; j < 15; j += 1) {
      const out = (j - 7) / 2;
      profile[j] = inkAt(map, px + dy * out, py - dx * out);
      if (j <= 6 && profile[j] >= peak) [peak, top] = [profile[j], j];
    }
    let j = top;
    while (j < 14 && profile[j + 1] > peak / 2) j += 1;
    if (j === 14 || peak < map.full * 0.2) continue;
    places.push(s - length / 2);
    offsets.push((j - 7 + (profile[j] - peak / 2) / Math.max(1e-6, profile[j] - profile[j + 1])) / 2);
  }
  const fit = steadyFit(places, offsets);
  if (!fit || fit.share < 0.3 || Math.abs(fit.offset) > 2.5 || Math.abs(fit.slope) * length > 5) return plain;
  const scale = Math.hypot(1, fit.slope);
  return { ...plain, x: plain.x + dy * fit.offset, y: plain.y - dx * fit.offset, dx: (dx + dy * fit.slope) / scale, dy: (dy - dx * fit.slope) / scale };
}

/** The straight sides around everything in a mask, by the number of the piece they belong to. */
export function loopsOf(map: InkMap, mask: Uint8Array, labels: Int32Array): Map<number, Loop[]> {
  const loops = new Map<number, Loop[]>();
  for (const { corners, first } of walksAround(mask, map)) {
    const points = cleaned(simplified(corners, STEPS), SHORT);
    if (points.length < 3) continue;
    const label = labels[first];
    const loop: Loop = { hole: signedArea(corners) < 0, edges: points.map((p, i) => fitted(map, p, points[(i + 1) % points.length])) };
    const known = loops.get(label);
    if (known) known.push(loop);
    else loops.set(label, [loop]);
  }
  return loops;
}

/** The corners of a loop, where its sides meet. */
export function cornersOf({ edges }: Loop): Point[] {
  const points = edges.map((edge, i): Point => {
    const before = edges[(i + edges.length - 1) % edges.length];
    const corner = edge.a;
    const tip = Math.abs(before.dx * edge.dy - before.dy * edge.dx) > 0.2 ? meetingPoint([before.x, before.y], [before.dx, before.dy], [edge.x, edge.y], [edge.dx, edge.dy]) : null;
    if (tip && distance(tip, corner) < 6) return tip;
    // Sides that run on almost straight: the middle between the ends of both.
    const [p, q] = [before, edge].map(({ x, y, dx, dy }): Point => {
      const t = (corner[0] - x) * dx + (corner[1] - y) * dy;
      return [x + dx * t, y + dy * t];
    });
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  });
  // Corners that aren't any are left out.
  for (let i = 0; i < points.length && points.length > 3; ) {
    const [before, after] = [points[(i + points.length - 1) % points.length], points[(i + 1) % points.length]];
    if (distanceToSegment(before, after, points[i]) < 0.3) points.splice(i, 1);
    else i += 1;
  }
  return points;
}

/** The shortest way from one outline to another: a place on a side of each. */
function shortest(one: readonly Point[], two: readonly Point[]) {
  let best = { i: 0, j: 0, p: one[0], q: two[0], length: Infinity };
  const look = (from: readonly Point[], to: readonly Point[], turned: boolean) =>
    from.forEach((a, i) => {
      const b = from[(i + 1) % from.length];
      const p: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      to.forEach((c, j) => {
        const d = to[(j + 1) % to.length];
        const t = Math.min(0.98, Math.max(0.02, shareAlong(c, d, p)));
        const q: Point = [c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t];
        const length = distance(p, q);
        if (length < best.length) best = turned ? { i: j, j: i, p: q, q: p, length } : { i, j, p, q, length };
      });
    });
  look(one, two, false);
  look(two, one, true);
  return best;
}

/** More holes than this in one piece are a texture and no rooms; the largest are kept. */
const HOLES = 400;

type Cut = { from: number; i: number; p: Point; j: number; q: Point; length: number };

/** Cuts the rings of an area open, straight across at their thinnest place, until one simple outline is left. */
export function openRings(outer: readonly Point[], holes: ReadonlyArray<readonly Point[]>): Point[] {
  const loops = [outer, ...[...holes].sort((one, two) => signedArea(one) - signedArea(two)).slice(0, HOLES)];
  const cutTo = (from: number, to: number): Cut => ({ from, ...shortest(loops[from], loops[to]) });
  // Each hole is joined to the closest loop that is already part of the outline.
  const best = loops.map((_, k) => (k > 0 ? cutTo(0, k) : null));
  const cuts = loops.map((): Array<Cut & { to: number }> => []);
  for (let round = 1; round < loops.length; round += 1) {
    let next = 0;
    best.forEach((cut, k) => {
      if (cut && (next === 0 || cut.length < best[next]!.length)) next = k;
    });
    const cut = best[next]!;
    best[next] = null;
    cuts[cut.from].push({ ...cut, to: next });
    best.forEach((known, k) => {
      if (!known) return;
      const other = cutTo(next, k);
      if (other.length < known.length) best[k] = other;
    });
  }
  const outline: Point[] = [];
  const beside = (loop: readonly Point[], i: number, p: Point, way: number): Point => {
    const d = toward(loop[i], loop[(i + 1) % loop.length]);
    return [p[0] + d[0] * way, p[1] + d[1] * way];
  };
  /** Around a loop from just after a place on side `start`, with a detour around every hole that is joined to it. */
  const walk = (k: number, start: number, entry: Point | null) => {
    const loop = loops[k];
    const detour = ({ i, p, j, q, to }: Cut & { to: number }) => {
      outline.push(beside(loop, i, p, -SLIT / 2), beside(loops[to], j, q, SLIT / 2));
      walk(to, j, q);
      outline.push(beside(loops[to], j, q, -SLIT / 2), beside(loop, i, p, SLIT / 2));
    };
    const on = (i: number) => cuts[k].filter((cut) => cut.i === i).sort((one, two) => distance(loop[i], one.p) - distance(loop[i], two.p));
    const far = (cut: Cut) => distance(loop[start], cut.p);
    const reached = entry ? distance(loop[start], entry) : 0;
    if (entry) for (const cut of on(start)) if (far(cut) > reached) detour(cut);
    for (let step = entry ? 1 : 0; step < loop.length + (entry ? 1 : 0); step += 1) {
      const i = (start + step) % loop.length;
      outline.push(loop[i]);
      for (const cut of on(i)) if (!entry || i !== start || far(cut) <= reached) detour(cut);
    }
  };
  walk(0, 0, null);
  return outline;
}
