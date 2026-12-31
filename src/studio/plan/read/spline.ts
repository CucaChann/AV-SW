/** Free curves of DXF files as chains of points. */
import type { Point } from "../types";
import type { Entity } from "./dxfGroups";

/** Points per piece of a curve, and at most for a whole one. */
const FINE = 8;
const MOST = 2000;

function pairs(entity: Entity, code: number): Point[] {
  const [xs, ys] = [entity.all(code), entity.all(code + 10)];
  return xs.map((x, i): Point => [x, ys[i] ?? 0]);
}

export function splinePoints(entity: Entity): Point[] {
  const corners = pairs(entity, 10);
  const passes = pairs(entity, 11);
  const degree = Math.round(entity.number(71, 3));
  const knots = entity.all(40);
  if (corners.length < 2 || degree < 1 || corners.length <= degree || knots.length < corners.length + degree + 1) return passes.length > 1 ? through(passes) : corners;
  const weights = entity.all(41);
  const [first, last] = [knots[degree], knots[corners.length]];
  if (!(last > first)) return corners;
  const count = Math.min(MOST, FINE * (corners.length - degree) * (degree > 1 ? 1 : 0) + corners.length);
  const steps = new Set(knots.filter((knot) => knot >= first && knot <= last));
  for (let i = 0; i <= count; i += 1) steps.add(first + ((last - first) * i) / count);
  return [...steps].sort((a, b) => a - b).map((t) => pointAt(t, degree, corners, knots, weights));
}

/** De Boor's way to a point of a curve, with weights as a third coordinate. */
function pointAt(t: number, degree: number, corners: Point[], knots: number[], weights: number[]): Point {
  let span = degree;
  while (span < corners.length - 1 && t >= knots[span + 1]) span += 1;
  const row = Array.from({ length: degree + 1 }, (_, i) => {
    const index = span - degree + i;
    const weight = weights[index] > 0 ? weights[index] : 1;
    return [corners[index][0] * weight, corners[index][1] * weight, weight];
  });
  for (let level = 1; level <= degree; level += 1) {
    for (let i = degree; i >= level; i -= 1) {
      const [low, high] = [knots[span - degree + i], knots[span + 1 + i - level]];
      const share = high > low ? (t - low) / (high - low) : 0;
      row[i] = row[i].map((value, k) => row[i - 1][k] * (1 - share) + value * share);
    }
  }
  const [x, y, weight] = row[degree];
  return [x / weight, y / weight];
}

/** A soft curve through points, for files that give only these. */
function through(points: Point[]): Point[] {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))];
  return points.flatMap((p, i) => {
    if (i === points.length - 1) return [p];
    const [before, next, after] = [at(i - 1), at(i + 1), at(i + 2)];
    return Array.from({ length: FINE }, (_, k): Point => {
      const t = k / FINE;
      const one = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      return [one(before[0], p[0], next[0], after[0]), one(before[1], p[1], next[1], after[1])];
    });
  });
}
