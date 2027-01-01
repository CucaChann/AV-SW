/**
 * Makes a photo that was taken at an angle square. In such a picture the walls
 * of a plan run together toward two far points, one for each of their
 * directions. Those tell how the paper lay, and it is put straight again.
 */
import { boundsOf, cross2, distance, dot2, toward } from "../../geometry";
import type { Point } from "../../types";
import type { Pixels } from "./ink";
import { trace, type Traced } from "./trace";

/** What is in a picture. One that was taken at an angle comes back made square: what was found belongs to that one. */
export type Found = { traced: Traced; square: Pixels | null };

/** A line, or a point with its distance as the last number: zero for one that is endlessly far away. */
type Vec = readonly [number, number, number];
/** A long side of something, counted from the middle of the picture in halves of its long side. */
type Side = { line: Vec; middle: Point; length: number };

/** Shorter sides don't tell a direction. */
const SHORT = 0.05;
/** Sides looked at for each direction, the longest. */
const MOST = 120;
/** Walls within this of a main direction are meant to have it, degrees. */
const AROUND = 12;
/** A side runs toward a point when it misses it by no more than this angle, or by so many pixels at its ends. */
const EXACT = 0.0025;
const ENDS = 1.5;
/** So much of all sides runs toward the point, and so much more than alongside each other. In drawings by hand nothing reaches that. */
const SURE = 0.75;
const BETTER = 1.25;
/** How much nearer the paper is at the edge of the picture than in the middle: less does no harm, more is no picture of a plan. */
const LEAN = { least: 0.004, most: 0.4 };
/** From the lens of a phone to its picture, in halves of the long side. */
const LENS = 1.5;
/** The new picture has at most this much more to look through. */
const LARGER = 1.4;
/** Paper is found this far beside a wall, in long sides of the picture. */
const PAST_LINES = 0.03;
const DEGREE = Math.PI / 180;

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function sidesOf({ lines, fills }: Traced, { width, height }: Pixels): Side[] {
  const half = Math.max(width, height) / 2;
  const put = ([x, y]: Point): Point => [(x - width / 2) / half, (y - height / 2) / half];
  const outlines = fills.flatMap(({ outline }) => outline.map((a, i): [Point, Point] => [a, outline[(i + 1) % outline.length]]));
  return [...lines.map(({ a, b }): [Point, Point] => [a, b]), ...outlines]
    .map(([a, b]) => [put(a), put(b)] as const)
    .filter(([a, b]) => distance(a, b) > SHORT)
    .map(([a, b]) => {
      const [dx, dy] = toward(a, b);
      return { line: [-dy, dx, dy * a[0] - dx * a[1]], middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], length: distance(a, b) };
    });
}

/** The point that these sides run toward; endlessly far away when they run alongside each other. */
function farPoint(all: readonly Side[], pixel: number): Vec | null {
  const sides = [...all].sort((one, two) => two.length - one.length).slice(0, MOST);
  const agrees = (to: Vec, { line, middle, length }: Side) => {
    const [x, y] = [to[0] - middle[0] * to[2], to[1] - middle[1] * to[2]];
    return Math.abs(x * line[0] + y * line[1]) <= Math.hypot(x, y) * Math.max(EXACT, (ENDS * pixel) / length);
  };
  const best = (points: Iterable<Vec>) => {
    let [found, most] = [null as Vec | null, 0];
    for (const point of points) {
      const weight = sides.reduce((sum, side) => sum + (agrees(point, side) ? side.length : 0), 0);
      if (weight > most) [found, most] = [point, weight];
    }
    return { found, most };
  };
  const alongside = best(sides.map(({ line }): Vec => [line[1], -line[0], 0]));
  const meeting = best((function* () {
    for (let i = 0; i < sides.length; i += 1) for (let j = i + 1; j < sides.length; j += 1) {
      const point = cross(sides[i].line, sides[j].line);
      if (Math.hypot(...point) > 1e-9) yield point;
    }
  })());
  const total = sides.reduce((sum, { length }) => sum + length, 0);
  const to = meeting.most >= Math.max(alongside.most * BETTER, total * SURE) ? meeting.found : null;
  return to ? closest(sides.filter((side) => agrees(to, side)), to) : alongside.found;
}

/** The point closest to all of some lines, from one that is close already. */
function closest(sides: readonly Side[], start: Vec): Vec {
  const sum = (i: number, j: number) => sides.reduce((all, { line, length }) => all + length ** 2 * line[i] * line[j], i === j ? 1e-12 : 0);
  const [a, b, c] = [0, 1, 2].map((i): Vec => [sum(i, 0), sum(i, 1), sum(i, 2)]);
  // Each step through the inverse brings out the direction that the sum is smallest in.
  const inverse = [cross(b, c), cross(c, a), cross(a, b)];
  let point = start;
  for (let step = 0; step < 30; step += 1) {
    const [x, y, z] = inverse.map((row) => dot(row, point));
    const length = Math.hypot(x, y, z);
    if (!(length > 0)) return point;
    point = [x / length, y / length, z / length];
  }
  return point;
}

/** Copies what is at a place in a picture, between four of its pixels. Where the camera saw nothing any more, the paper goes on as it is at the edge, without the lines that leave the picture there. */
function copier({ width, height, data }: Pixels) {
  const beside = Math.round(Math.max(width, height) * PAST_LINES);
  const within = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
  return (x: number, y: number, to: Uint8ClampedArray, i: number) => {
    const [px, py] = [within(x, width), within(y, height)];
    if (Math.abs(px - x) > 1 || Math.abs(py - y) > 1) {
      const places = [-beside, 0, beside].map((by) => (Math.round(px === x ? py : within(py + by, height)) * width + Math.round(py === y ? px : within(px + by, width))) * 4);
      const lightest = places.reduce((best, at) => (data[at + 1] > data[best + 1] ? at : best));
      for (let k = 0; k < 4; k += 1) to[i + k] = data[lightest + k];
      return;
    }
    const [x0, y0] = [Math.min(width - 2, Math.floor(px)), Math.min(height - 2, Math.floor(py))];
    const [fx, fy] = [px - x0, py - y0];
    const at = (y0 * width + x0) * 4;
    const below = at + width * 4;
    for (let k = 0; k < 4; k += 1) to[i + k] = (data[at + k] * (1 - fx) + data[at + 4 + k] * fx) * (1 - fy) + (data[below + k] * (1 - fx) + data[below + 4 + k] * fx) * fy;
  };
}

/** The picture as if the camera had been held square to the paper; null when it was, or when that can't be told. */
function madeSquare(pixels: Pixels, traced: Traced): Pixels | null {
  const { width, height } = pixels;
  const half = Math.max(width, height) / 2;
  const main = traced.tilt * DEGREE;
  const axes: Point[] = [[Math.cos(main), Math.sin(main)], [-Math.sin(main), Math.cos(main)]];
  const sides = sidesOf(traced, pixels);
  const far = axes.map((axis) => farPoint(sides.filter(({ line }) => Math.abs(line[0] * axis[0] + line[1] * axis[1]) < Math.sin(AROUND * DEGREE)), 1 / half));
  if (!far[0] || !far[1]) return null;
  // All far points of a paper lie on one line, its horizon.
  const horizon = cross(far[0], far[1]);
  const [a, b] = [horizon[0] / horizon[2], horizon[1] / horizon[2]];
  const lean = Math.hypot(a, b);
  if (!(lean > LEAN.least && lean < LEAN.most)) return null;

  // Both directions in the middle of the picture, and how much longer the paper is along them than it looks.
  const [d, e] = [far[0], far[1]].map(([x, y], i): Point => {
    const way = toward([0, 0], [x, y]);
    return dot2(way, axes[i]) < 0 ? [-way[0], -way[1]] : way;
  });
  const shorter = Math.cos(Math.atan(LENS * lean));
  const [ld, le] = [d, e].map((way) => Math.hypot(dot2(way, [-b / lean, a / lean]), dot2(way, [a / lean, b / lean]) / shorter));
  // On the paper they are square to each other. The drawing stays turned as it is.
  const turn = (Math.atan2(d[1], d[0]) + Math.atan2(-e[0], e[1])) / 2;
  const [u, v]: Point[] = [[Math.cos(turn), Math.sin(turn)], [-Math.sin(turn), Math.cos(turn)]];
  const onPaper = ([x, y]: Point): Point => {
    const near = (a * x + b * y + 1) * cross2(d, e);
    const [s, t] = [(cross2([x, y], e) / near) * ld, (cross2(d, [x, y]) / near) * le];
    return [u[0] * s + v[0] * t, u[1] * s + v[1] * t];
  };
  const [wide, high] = [width / 2 / half, height / 2 / half];
  const edges: Point[] = [[-wide, -high], [wide, -high], [wide, high], [-wide, high]];
  const { left, right, top, bottom } = boundsOf(edges.map(onPaper));
  const scale = Math.min(half, Math.sqrt((LARGER * width * height) / ((right - left) * (bottom - top))));
  const [across, down] = [Math.round((right - left) * scale), Math.round((bottom - top) * scale)];

  // And back, from every pixel of the new picture to its place in the old one.
  const [[xx, xy], [yx, yy]] = [0, 1].map((i) => [0, 1].map((j) => (d[i] * u[j]) / ld + (e[i] * v[j]) / le));
  const copy = copier(pixels);
  const data = new Uint8ClampedArray(across * down * 4);
  for (let y = 0, i = 0; y < down; y += 1) {
    const q = top + (y + 0.5) / scale;
    for (let x = 0; x < across; x += 1, i += 4) {
      const p = left + (x + 0.5) / scale;
      const [r, s] = [xx * p + xy * q, yx * p + yy * q];
      const near = half / (1 - a * r - b * s);
      copy(r * near + width / 2 - 0.5, s * near + height / 2 - 0.5, data, i);
    }
  }
  return { width: across, height: down, data };
}

/** How much of a drawing runs exactly along its two directions. */
function inLine(traced: Traced, pixels: Pixels) {
  const axis: Point = [Math.cos(traced.tilt * DEGREE), Math.sin(traced.tilt * DEGREE)];
  return sidesOf(traced, pixels).reduce((sum, { line: [x, y], length }) => sum + (Math.min(Math.abs(dot2([x, y], axis)), Math.abs(cross2([x, y], axis))) < EXACT ? length : 0), 0);
}

export function traceSquare(pixels: Pixels): Found {
  const traced = trace(pixels);
  const square = madeSquare(pixels, traced);
  if (!square) return { traced, square };
  const again = trace(square);
  return inLine(again, square) > inLine(traced, pixels) ? { traced: again, square } : { traced, square: null };
}
