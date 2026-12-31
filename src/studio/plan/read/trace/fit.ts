/** Straight lines and circles through many points. */

/** A line through a point along a unit direction. */
export type Straight = { x: number; y: number; dx: number; dy: number };
export type Circle = { x: number; y: number; radius: number };
/** How far the points are off, on average (squared mean) and at most. */
export type Miss = { mean: number; most: number };

export type Track = { x: ArrayLike<number>; y: ArrayLike<number> };

/** The line that is closest to the points from `from` up to `to`. */
export function straightThrough({ x, y }: Track, from: number, to: number): Straight & Miss {
  const count = Math.max(1, to - from);
  let [mx, my] = [0, 0];
  for (let i = from; i < to; i += 1) {
    mx += x[i];
    my += y[i];
  }
  mx /= count;
  my /= count;
  let [xx, xy, yy] = [0, 0, 0];
  for (let i = from; i < to; i += 1) {
    const [u, v] = [x[i] - mx, y[i] - my];
    xx += u * u;
    xy += u * v;
    yy += v * v;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  let [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  if ((x[to - 1] - x[from]) * dx + (y[to - 1] - y[from]) * dy < 0) [dx, dy] = [-dx, -dy];
  let [sum, most] = [0, 0];
  for (let i = from; i < to; i += 1) {
    const off = Math.abs((x[i] - mx) * dy - (y[i] - my) * dx);
    sum += off * off;
    if (off > most) most = off;
  }
  return { x: mx, y: my, dx, dy, mean: Math.sqrt(sum / count), most };
}

/** The circle that is closest to the points from `from` up to `to`; null when they are on a line. */
export function circleThrough({ x, y }: Track, from: number, to: number): (Circle & Miss) | null {
  const count = to - from;
  if (count < 5) return null;
  let [mx, my] = [0, 0];
  for (let i = from; i < to; i += 1) {
    mx += x[i];
    my += y[i];
  }
  mx /= count;
  my /= count;
  let [xx, xy, yy, xz, yz, zz] = [0, 0, 0, 0, 0, 0];
  for (let i = from; i < to; i += 1) {
    const [u, v] = [x[i] - mx, y[i] - my];
    const w = u * u + v * v;
    xx += u * u;
    xy += u * v;
    yy += v * v;
    xz += u * w;
    yz += v * w;
    zz += w;
  }
  const flat = xx * yy - xy * xy;
  if (flat < 1e-9 * zz * zz || flat <= 0) return null;
  let cx = (xz * yy - yz * xy) / (2 * flat);
  let cy = (yz * xx - xz * xy) / (2 * flat);
  let radius = Math.sqrt(cx * cx + cy * cy + zz / count);
  if (!(radius < 1e5)) return null;
  // The first answer is a little small for short arcs; these steps measure along the radius.
  for (let round = 0; round < 3; round += 1) {
    const fit = adjusted(from, to, (i) => {
      const [u, v] = [x[i] - mx - cx, y[i] - my - cy];
      const r = Math.hypot(u, v) || 1;
      return [u / r, v / r, r - radius];
    });
    if (!fit) break;
    cx += fit[0];
    cy += fit[1];
    radius += fit[2];
  }
  if (!(radius > 0) || !(radius < 1e5)) return null;
  let [sum, most] = [0, 0];
  for (let i = from; i < to; i += 1) {
    const off = Math.abs(Math.hypot(x[i] - mx - cx, y[i] - my - cy) - radius);
    sum += off * off;
    if (off > most) most = off;
  }
  return { x: mx + cx, y: my + cy, radius, mean: Math.sqrt(sum / count), most };
}

/** Moves a circle so that it is off by as little as possible: each point gives its direction from the middle and how far outside it is. */
export function adjusted(from: number, to: number, at: (i: number) => readonly [number, number, number] | null): [number, number, number] | null {
  const m = [0, 0, 0, 0, 0, 0];
  const r = [0, 0, 0];
  let count = 0;
  for (let i = from; i < to; i += 1) {
    const point = at(i);
    if (!point) continue;
    const [c, s, off] = point;
    count += 1;
    m[0] += c * c;
    m[1] += c * s;
    m[2] += c;
    m[3] += s * s;
    m[4] += s;
    r[0] += c * off;
    r[1] += s * off;
    r[2] += off;
  }
  m[5] = count;
  // The matrix is symmetric: solved with its cofactors.
  const [a, b, c, d, e, f] = m;
  const [A, B, C] = [d * f - e * e, c * e - b * f, b * e - c * d];
  const whole = a * A + b * B + c * C;
  if (count < 5 || Math.abs(whole) < 1e-9 * count * count * count) return null;
  const [D, E, F] = [a * f - c * c, b * c - a * e, a * d - b * b];
  return [(A * r[0] + B * r[1] + C * r[2]) / whole, (B * r[0] + D * r[1] + E * r[2]) / whole, (C * r[0] + E * r[1] + F * r[2]) / whole];
}

/** Fits offsets to places along a line, leaving out the ones that are far off: where another line is attached. */
export function steadyFit(places: readonly number[], offsets: readonly number[]): { offset: number; slope: number; share: number } | null {
  const count = places.length;
  if (count < 3) return null;
  const middle = [...offsets].sort((a, b) => a - b)[count >> 1];
  let [offset, slope, limit] = [middle, 0, 1.6];
  let kept = 0;
  for (let round = 0; round < 4; round += 1) {
    let [n, s, o, ss, so] = [0, 0, 0, 0, 0];
    for (let i = 0; i < count; i += 1) {
      if (Math.abs(offsets[i] - offset - slope * places[i]) > limit) continue;
      n += 1;
      s += places[i];
      o += offsets[i];
      ss += places[i] * places[i];
      so += places[i] * offsets[i];
    }
    if (n < 3) return null;
    const across = n * ss - s * s;
    slope = across > 1e-9 ? (n * so - s * o) / across : 0;
    offset = (o - slope * s) / n;
    kept = n;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      const off = offsets[i] - offset - slope * places[i];
      if (Math.abs(off) <= limit) sum += off * off;
    }
    limit = Math.max(0.25, 2.5 * Math.sqrt(sum / n));
  }
  return { offset, slope, share: kept / count };
}
