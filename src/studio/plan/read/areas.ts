/** Filled areas from loops of lines. */
import { isInside, signedArea } from "../geometry";
import type { Point } from "../types";

/** A point inside a loop, close to its first long side: corners alone can lie on the edge of another loop. */
function innerPoint(points: Point[]): Point {
  const left = signedArea(points) > 0 ? 1 : -1;
  let [best, length] = [0, 0];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long > length) [best, length] = [i, long];
  });
  const [a, b] = [points[best], points[(best + 1) % points.length]];
  return [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / length) * length * 1e-4 * left, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / length) * length * 1e-4 * left];
}

/**
 * Filled areas without holes from loops that lie in each other. An area with
 * holes becomes one outline that goes to each hole and back by the same way, as
 * a sheet has no other word for them.
 */
export function areasOf(loops: Point[][], sameWayFills = false): Point[][] {
  const clean = loops.map((loop) => loop.filter((p, i) => Math.hypot(p[0] - loop[(i + loop.length - 1) % loop.length][0], p[1] - loop[(i + loop.length - 1) % loop.length][1]) > 0)).filter((loop) => loop.length > 2 && signedArea(loop) !== 0);
  if (clean.length < 2 || clean.length > 400) return clean;
  const inner = clean.map(innerPoint);
  const around = clean.map((_, i) => clean.flatMap((loop, j) => (i !== j && Math.abs(signedArea(loop)) > Math.abs(signedArea(clean[i])) && isInside(loop, inner[i]) ? [j] : [])));
  const sizes = clean.map(signedArea);
  /** The loop directly around another one. */
  const parent = around.map((list) => list.reduce((least, j) => (least < 0 || Math.abs(sizes[j]) < Math.abs(sizes[least]) ? j : least), -1));
  // With `sameWayFills` a loop only makes a hole when it runs the other way than the one around it.
  const isHole = clean.map(() => false);
  const isFilled = clean.map(() => false);
  for (const i of clean.map((_, i) => i).sort((i, j) => around[i].length - around[j].length)) {
    while (parent[i] >= 0 && !isHole[parent[i]] && !isFilled[parent[i]]) parent[i] = parent[parent[i]];
    const p = parent[i];
    if (p < 0 || isHole[p]) isFilled[i] = true;
    else isHole[i] = !(sameWayFills && sizes[i] > 0 === sizes[p] > 0);
  }
  return clean.flatMap((loop, i) => (isFilled[i] ? [clean.filter((_, j) => isHole[j] && parent[j] === i).reduce(cutHole, loop)] : []));
}

/** Joins a hole to its outline where they are closest. */
function cutHole(outline: Point[], hole: Point[]): Point[] {
  let [from, to, least] = [0, 0, Infinity];
  outline.forEach((p, i) =>
    hole.forEach((q, j) => {
      const apart = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (apart < least) [from, to, least] = [i, j, apart];
    }),
  );
  const around = [...hole.slice(to), ...hole.slice(0, to), hole[to]];
  if (signedArea(outline) > 0 === signedArea(hole) > 0) around.reverse();
  return [...outline.slice(0, from + 1), ...around, ...outline.slice(from)];
}
