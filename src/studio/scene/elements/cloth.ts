/** Cloth and what is filled with it: nets that keep the size of their weave, soft unevenness, pillows. */
import type { Vec3 } from "../../model/types";
import { seededNumbers, type MeshBuilder } from "../meshBuilder";

export const smooth = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/** Thickness of something stuffed, `edge` metres from its seam: round, and full from `wide` on. */
export const plump = (edge: number, wide: number) => Math.sqrt(1 - (1 - Math.min(1, Math.max(0, edge / wide))) ** 2);

/** Hills and hollows between -1 and 1, about one to a unit of x and y. */
export function hills(seed: string) {
  const random = seededNumbers(seed);
  const size = 16;
  const heights = Array.from({ length: size * size }, () => random() * 2 - 1);
  return (x: number, y = 0) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [a, b] = [smooth(x - i), smooth(y - j)];
    const at = (p: number, q: number) => heights[(((q % size) + size) % size) * size + (((p % size) + size) % size)];
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Even steps from one place to another, both included. */
export function steps(from: number, to: number, step: number) {
  const count = Math.max(1, Math.round(Math.abs(to - from) / step));
  return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
}

/**
 * Net through `at` for every pair of lines, which are metres on the flat cloth: so
 * a weave keeps its size however close together the lines are. It faces the way
 * of the first lines times the way of the second.
 */
export function net(
  builder: MeshBuilder,
  across: number[],
  along: number[],
  at: (s: number, t: number, i: number, j: number) => Vec3,
  /** Place in the weave, where that isn't simply on the lines. */
  weave?: (s: number, t: number, i: number, j: number) => [number, number],
) {
  const row = across.length;
  const points = along.flatMap((t, j) => across.map((s, i) => at(s, t, i, j)));
  const sums = points.map((): Vec3 => [0, 0, 0]);
  const triangles: Array<[number, number, number]> = [];
  const apart = (a: number, b: number) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1], points[a][2] - points[b][2]);
  for (let j = 0; j + 1 < along.length; j += 1) {
    for (let i = 0; i + 1 < row; i += 1) {
      const a = j * row + i;
      const [b, c, d] = [a + 1, a + row + 1, a + row];
      // Folded along the shorter way, as cloth does; where there is none, in turns, so light shows no direction.
      const lead = apart(b, d) - apart(a, c);
      const first = Math.abs(lead) > 0.03 * apart(a, c) ? lead > 0 : (i + j) % 2 === 0;
      if (first) triangles.push([a, b, c], [a, c, d]);
      else triangles.push([a, b, d], [b, c, d]);
    }
  }
  // Every face counts by its angle at the corner, so that narrow faces round a hem as much as wide ones.
  const faces = triangles.map((triangle) => {
    let face: Vec3 = [0, 0, 0];
    triangle.forEach((index, k) => {
      const p = points[index];
      const [q, r] = [1, 2].map((on) => points[triangle[(k + on) % 3]].map((value, axis) => value - p[axis]));
      const n = [q[1] * r[2] - q[2] * r[1], q[2] * r[0] - q[0] * r[2], q[0] * r[1] - q[1] * r[0]];
      const size = Math.hypot(...n) || 1;
      const share = Math.atan2(size, q[0] * r[0] + q[1] * r[1] + q[2] * r[2]);
      face = [n[0] / size, n[1] / size, n[2] / size];
      face.forEach((value, axis) => (sums[index][axis] += value * share));
    });
    return face;
  });
  // A net that closes on itself has no seam in its shading.
  for (let j = 0; j < along.length; j += 1) {
    const [a, b] = [j * row, j * row + row - 1];
    if (apart(a, b) > 1e-6) continue;
    sums[a] = [sums[a][0] + sums[b][0], sums[a][1] + sums[b][1], sums[a][2] + sums[b][2]];
    sums[b] = sums[a];
  }
  // In a sharp crease the average can point away from a small face; that one gets more say.
  for (let round = 0; round < 4; round += 1) {
    triangles.forEach((triangle, k) => {
      const face = faces[k];
      const shaded = triangle.reduce((sum, index) => sum + dot(sums[index], face) / (Math.hypot(...sums[index]) || 1), 0);
      if (shaded < 0.1) for (const index of triangle) face.forEach((value, axis) => (sums[index][axis] += value * Math.hypot(...sums[index]) * 0.6));
    });
  }
  const first = builder.vertexCount;
  points.forEach((p, index) => {
    const [x, y, z] = sums[index];
    const l = Math.hypot(x, y, z);
    const [i, j] = [index % row, Math.floor(index / row)];
    const [u, v] = weave?.(across[i], along[j], i, j) ?? [across[i], along[j]];
    builder.vertex(p, l > 1e-14 ? [x / l, y / l, z / l] : [0, 1, 0], u, v);
  });
  for (const [a, b, c] of triangles) builder.triangle(first + a, first + b, first + c);
}

export type Pillow = {
  /** Middle of its lower edge. */
  at: Vec3;
  width: number;
  height: number;
  thick: number;
  /** Radians it leans back, is turned around, and has slid to one side. */
  lean: number;
  turn?: number;
  slide?: number;
  /** Flat border around the filling. */
  flange?: number;
  /** Cord in the seam. */
  piping?: number;
  /** What it stands on, for a place on the bed. */
  ground: (x: number, z: number) => number;
};

/** From edge to edge of a pillow, close together where it curves; past 1 comes the border. */
const lines = (count: number, border: boolean) => {
  const inside = Array.from({ length: count + 1 }, (_, i) => Math.sin((i / count - 0.5) * Math.PI));
  return border ? [-2, -1.12, ...inside, 1.12, 2] : inside;
};

/**
 * Pillow leaning back against something. Its corners are thin and stick out, the
 * filling has sunk, and where it touches the bed it is flat.
 */
export function pillow(builder: MeshBuilder, seed: string, { at, width, height, thick, lean, turn = 0, slide = 0, flange = 0, piping = 0, ground }: Pillow) {
  const lumps = hills(`${seed} lumps`);
  const waves = hills(`${seed} waves`);
  const random = seededNumbers(seed);
  const [slant, phase, dent] = [random() * 6, random() * 6, (random() - 0.5) * width * 0.4];
  // A dome, not a box: that is what light shows of a pillow.
  const full = (a: number) => (1 - a * a) ** 0.68;
  const round = piping > 0 ? 0.026 : 0.017;
  const [cosLean, sinLean, cosTurn, sinTurn, cosSlide, sinSlide] = [lean, turn, slide].flatMap((angle) => [Math.cos(angle), Math.sin(angle)]);

  const place = (a: number, b: number, side: number): Vec3 => {
    const [ia, ib] = [Math.min(1, Math.max(-1, a)), Math.min(1, Math.max(-1, b))];
    const [qa, qb] = [a - ia, b - ib];
    const [dx, dy] = [(1 - Math.abs(ia)) * (width / 2), (1 - Math.abs(ib)) * (height / 2)];
    // Its corners are round: the square there becomes a quarter of a disc.
    const [p, q] = [Math.max(0, 1 - dx / round), Math.max(0, 1 - dy / round)];
    const [ex, ey] = [dx + round * p * (1 - Math.sqrt(1 - (q * q) / 2)), dy + round * q * (1 - Math.sqrt(1 - (p * p) / 2))];
    // Filling pulls the edges in between the corners, and the upper one sags.
    const x = Math.sign(ia) * (width / 2 - ex) * (1 - 0.05 * (1 - ib * ib) * ia * ia) + qa * flange;
    const y = Math.sign(ib) * (height / 2 - ey) * (1 - 0.07 * (1 - ia * ia) * ib * ib) + qb * flange - 0.022 * (1 - ia * ia) * ((ib + 1) / 2) ** 2;
    const filled = full(ia) * full(ib);
    let z = side * (thick / 2) * filled * (1 - 0.2 * ib);
    // Pulled into small waves beside the seam, and creased out from the corners.
    const gathers = Math.exp(-dx / 0.055) * Math.sin(y * 52 + slant + 2 * waves(y * 7)) + Math.exp(-dy / 0.055) * Math.sin(x * 47 + phase + 2 * waves(x * 7, 4));
    const corner = Math.hypot(dx, dy);
    const creases = Math.cos(Math.atan2(dy, dx) * 7 + slant) * Math.exp(-(((corner - 0.11) / 0.075) ** 2));
    const soft = Math.min(1, dx / 0.03) * Math.min(1, dy / 0.03);
    z += side * soft * (0.005 * gathers + 0.0095 * creases) + side * filled * 0.01 * lumps(x * 3.8 + side * 3, y * 3.8);
    // Where a hand put it down.
    if (side > 0) z -= 0.022 * filled * Math.exp(-(((x - dent) / 0.12) ** 2) - ((y - height * 0.2) / 0.1) ** 2);
    const edge = Math.max(Math.abs(qa), Math.abs(qb));
    if (flange > 0) z += 0.006 * waves(x * 9, y * 9) * edge + side * (edge >= 1 ? 0 : 0.0018);
    // From the pillow's own plane to the bed's axes.
    const [across, up] = [x * cosSlide - (y + height / 2) * sinSlide, x * sinSlide + (y + height / 2) * cosSlide];
    const out = z * cosLean - up * sinLean;
    const [px, py, pz] = [at[0] + across * cosTurn + out * sinTurn, at[1] + up * cosLean + z * sinLean, at[2] - across * sinTurn + out * cosTurn];
    const above = py - ground(px, pz);
    return [px, py - above + (above + Math.hypot(above, 0.012)) / 2 + 0.001, pz];
  };

  // Front and back share their lines, so that they meet all the way around.
  const [columns, rows] = [lines(22, flange > 0), lines(16, flange > 0)];
  const flat = (list: number[], size: number) => list.map((a) => (Math.min(1, Math.max(-1, a)) * size) / 2 + (Math.abs(a) > 1 ? Math.sign(a) * (Math.abs(a) - 1) * flange : 0));
  const [us, vs] = [flat(columns, width * 1.06), flat(rows, height * 1.08)];
  for (const side of [1, -1]) net(builder, us, vs, (_s, _t, i, j) => place(side * columns[i], rows[j], side));
  if (piping > 0) {
    const between = rows.slice(1, -1);
    const seam = [...columns.map((a) => [a, -1]), ...between.map((b) => [1, b]), ...columns.slice().reverse().map((a) => [a, 1]), ...between.slice().reverse().map((b) => [-1, b])];
    builder.tube(seam.map(([a, b]) => place(a, b, 0)), piping, { closed: true, segments: 6 });
  }
}
