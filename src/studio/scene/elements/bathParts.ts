/** Parts that bathrooms share: rosettes, spouts, drains, hoses and terry towels. */
import type { Vec3 } from "../../model/types";
import { roundCorners, turned, type MeshBuilder } from "../meshBuilder";

/** For fittings, which are too thin for calculated shadows. */
export const SLIM = { cellSize: 0.3, occludes: false };

/** Radius and height, from the bottom along the outside to the top, then down the inside. */
type Profile = Array<[number, number]>;

/** Close enough to the axis to look closed, even from a hand's width away. */
export const AXIS = 0.0001;

/** The same builder at a point on the wall, with "up" pointing into the room. */
export const offWall = (builder: MeshBuilder, at: Vec3) => builder.placed(turned(at, "x", 90));

/** Metres along a line of points, at each of them. */
function measured(points: number[][]): number[] {
  let sum = 0;
  return points.map((point, i) => (sum += i === 0 ? 0 : Math.hypot(...point.map((value, k) => value - points[i - 1][k]))));
}

/** Like `lathe`, but smooth all over and with half as many corners: bowls, bottles and jars. */
export function revolve(builder: MeshBuilder, [x, y, z]: Vec3, profile: Profile, segments = 28) {
  const last = profile.length - 1;
  const along = measured(profile);
  const around = Math.max(...profile.map(([r]) => r)) * Math.PI * 2;
  builder.surface(
    segments,
    last,
    (u, v) => {
      const angle = u * Math.PI * 2;
      const [r, h] = profile[Math.round(v * last)];
      return [x + Math.cos(angle) * Math.max(AXIS, r), y + h, z - Math.sin(angle) * Math.max(AXIS, r)];
    },
    (u, v) => [u * around, along[Math.round(v * last)]],
  );
}

/** Round plate that covers the hole a pipe of radius `pipe` comes out of. */
export function rosette(metal: MeshBuilder, at: Vec3, radius: number, thick: number, pipe: number) {
  metal.lathe(at, [[radius, 0], [radius, thick - 0.0016], [radius - 0.0016, thick], [pipe, thick]], 24);
}

/** Round bar standing on `at`, with an eased end. */
export function post(metal: MeshBuilder, at: Vec3, radius: number, long: number, segments = 16) {
  const ease = Math.min(0.0016, radius / 3);
  metal.lathe(at, [[radius, 0], [radius, long - ease], [radius - ease, long], [AXIS, long]], segments);
}

/** Pipe with soft bends that ends in an aerator pointing down. */
export function spout(metal: MeshBuilder, path: Vec3[], radius: number, bend: number) {
  metal.tube(roundCorners(path, bend, 5), radius, { segments: 14 });
  const [x, y, z] = path[path.length - 1];
  // From the middle of the outlet out around its lip, and up to the pipe.
  metal.lathe([x, y - 0.005, z], [[AXIS, 0.004], [radius - 0.003, 0.004], [radius - 0.003, 0], [radius + 0.0015, 0], [radius + 0.0015, 0.011], [radius, 0.0125]], 16);
}

/** Drain with a pop-up cover: a flange, a narrow gap and a raised lid. */
export function popUp(metal: MeshBuilder, at: Vec3, r: number) {
  metal.lathe(at, [[r, -0.003], [r - 0.0015, 0.0022], [r - 0.005, 0.0022], [r - 0.0055, 0.0012], [r - 0.0075, 0.0012], [r - 0.0075, 0.0046], [r - 0.009, 0.006]], 20);
  // A flat lid: brushed metal would run together to a star on a lathed one.
  metal.disc([at[0], at[1] + 0.006, at[2]], r - 0.009, [0, 1, 0], 20);
}

/** Metal hose from one end down to `lowest`, around a bend as wide as it takes, and up to the other end. */
export function hose(metal: MeshBuilder, from: Vec3, to: Vec3, lowest: number) {
  const bend = 0.048;
  const steps = 7;
  const middle = (from[0] + to[0]) / 2;
  const side = from[0] < to[0] ? -1 : 1;
  const turn = lowest + bend;
  /** Hangs straight down from its end and swings out to the bend. */
  const strand = (end: Vec3, to_: number) =>
    Array.from({ length: steps }, (_, i): Vec3 => {
      const t = i / steps;
      return [end[0] + (to_ - end[0]) * t * t * (3 - 2 * t), end[1] + (turn - end[1]) * t, end[2]];
    });
  const around = Array.from({ length: 9 }, (_, i): Vec3 => {
    const angle = (i / 8) * Math.PI;
    return [middle + side * Math.cos(angle) * bend, turn - Math.sin(angle) * bend, from[2] + ((to[2] - from[2]) * i) / 8];
  });
  metal.tube([...strand(from, middle + side * bend), ...around, ...strand(to, middle - side * bend).reverse()], 0.0065, { segments: 9 });
}

/** What towels and mats are made of. Thick towels have longer loops than the cloth in the texture, so it is laid larger. */
export const TERRY = "towel-white";
export const PILE = 0.75;

/** How thick a towel is near its edges, as a share, and how far from the edge in metres. */
const EDGE: Array<[number, number]> = [[0, 0.03], [0.0006, 0.35], [0.0035, 0.75], [0.011, 1]];

/** Places across a towel of width `w` from one edge to the other, with the share of its thickness there. */
function across(w: number, inside: number): Array<[number, number]> {
  const middle = Array.from({ length: inside }, (_, i): [number, number] => [(-0.5 + (i + 1) / (inside + 1)) * (w - 0.022), 1]);
  return [...EDGE.map(([off, share]): [number, number] => [off - w / 2, share]), ...middle, ...[...EDGE].reverse().map(([off, share]): [number, number] => [w / 2 - off, share])];
}

/**
 * Towel folded into a pad with its round fold toward +z, for shelves, counters
 * and stools. `at` is the middle of its underside.
 */
export function foldedTowel(cloth: MeshBuilder, [x, y, z]: Vec3, w: number, d: number, h: number, random: () => number) {
  const b = h / 2;
  const nose = b * 1.15;
  // Outline from the back over the top, around the fold and back underneath: [z, y] from the middle.
  const outline: Profile = [[-d / 2 + b * 0.5, b * 0.97], [-d * 0.18, b * 1.03], [d * 0.12, b * 1.03]];
  for (let i = 0; i <= 6; i += 1) {
    const turn = Math.PI / 2 - (i / 6) * Math.PI;
    outline.push([d / 2 - nose + Math.cos(turn) * nose, Math.sin(turn) * b]);
  }
  outline.push([-d / 2 + b * 0.5, -b], [-d / 2 + b * 0.1, -b * 0.6], [-d / 2, 0], [-d / 2 + b * 0.1, b * 0.6]);
  outline.push(outline[0]);
  // The outermost lines close both ends to a seam that stands out a little.
  const lines: Array<[number, number]> = [[-w / 2 - 0.0004, 0.002], ...across(w, 4), [w / 2 + 0.0004, 0.002]];
  const around = measured(outline);
  const [phase, sway] = [random() * 6, 0.0015 + random() * 0.0015];
  cloth.surface(
    outline.length - 1,
    lines.length - 1,
    (u, v) => {
      const [oz, oy] = outline[Math.round(u * (outline.length - 1))];
      const [ox, share] = lines[Math.round(v * (lines.length - 1))];
      // Lies flat underneath; the fold, the top and the seam at both ends are a little uneven.
      const soft = oy > -b * 0.9 || share < 0.1 ? sway * Math.sin(ox * 23 + phase) : 0;
      const round = share < 0.1 ? share : 0.55 + 0.45 * share;
      return [x + ox, y + b + oy * round + soft, z + oz * (share > 0.01 ? 0.985 + 0.015 * share : 0.97) + soft * 1.4];
    },
    (u, v) => [around[Math.round(u * (outline.length - 1))] * PILE, lines[Math.round(v * (lines.length - 1))][0] * PILE],
  );
  layers(cloth, [x, y + b, z], w, d, h);
}

/** The folds as they show at both ends of a pad: three rolls on top of each other. */
function layers(cloth: MeshBuilder, [x, y, z]: Vec3, w: number, d: number, h: number) {
  const rows = 12;
  for (const side of [1, -1]) {
    cloth.surface(
      6,
      rows,
      (u, v) => {
        const t = v * 2 - 1;
        const oz = (side > 0 ? 0.5 - u : u - 0.5) * 0.95 * d;
        // Closer together where the fold turns and at the back, and gone into the pad at both.
        const high = Math.min(1, Math.sqrt(Math.min(d / 2 - oz, d + oz * 2) / (h * 0.45))) * h * 0.34;
        const out = Math.min(1, Math.min(u, 1 - u) * 6) * (0.0062 + 0.0042 * Math.abs(Math.cos(t * Math.PI * 1.5)));
        return [x + side * (w / 2 - 0.0082 + out), y + t * high, z + oz];
      },
      [d * PILE, h * PILE],
    );
  }
}

/** Towel over a bar at height `y` and `z` off the wall, reaching `front` and `back` below it. It hangs in waves `sway` deep. */
export type Drape = { x: number; y: number; z: number; w: number; radius: number; front: number; back: number; thick: number; sway: number };

/** Folded towel over a bar: round where it is folded on the left, three layers showing on the right, and a flat woven band above the hem. */
export function drapedTowel(cloth: MeshBuilder, { x, y, z, w, radius, front, back, thick, sway }: Drape, random: () => number) {
  const middle = radius + thick / 2 + 0.0006;
  const half = thick / 2;
  const [phase, tilt] = [random() * 6, (random() - 0.5) * 0.03];
  /** A leg of the towel or the angle over the bar, how far down it (or which angle), and how far from the middle of its thickness. */
  type Station = { leg: 1 | -1 | 0; at: number; off: number };
  const down = (leg: 1 | -1, list: Array<[number, number]>): Station[] => list.map(([at, off]) => ({ leg, at, off }));
  const over = (angles: number[], off: number): Station[] => angles.map((at) => ({ leg: 0, at, off }));
  /** Where a station is `ox` from the middle of the towel, if only `share` of the thickness is there. */
  const place = ({ leg, at, off }: Station, ox: number, share: number): Vec3 => {
    const reach = middle + off * share;
    const turn = (at * Math.PI) / 180;
    if (leg === 0) return [x + ox, y + Math.sin(turn) * reach, z + Math.cos(turn) * reach];
    const end = (leg > 0 ? front : back) - 0.013;
    // The hem runs around its corners.
    const long = at > end ? end + (at - end) * share : at;
    // Hangs in shallow waves, a little askew and uneven at the hem.
    const free = (at / Math.max(front, back)) ** 1.5;
    const wave = sway * free * Math.sin(ox * 17 + phase + leg);
    const hem = free * (0.0025 * Math.sin(ox * 21 + phase) + tilt * leg * ox);
    return [x + ox * (1 - 0.012 * free) + 0.0022 * free * Math.sin(at * 13 + phase), y - long + hem, z + leg * reach + wave];
  };
  const stations: Station[] = [
    ...down(-1, [[back, half * 0.7], [back - 0.012, half], [back * 0.5, half], [0, half]]),
    ...over([150, 115, 90, 65, 30], half),
    ...down(1, [
      [0, half],
      [front * 0.22, half],
      [front * 0.44, half],
      // Close together, for the shadow of a shorter towel on top of this one.
      [front * 0.565, half],
      [front * 0.62, half],
      [front * 0.7, half],
      [front - 0.098, half],
      [front - 0.095, half - 0.0022],
      [front - 0.05, half - 0.0022],
      [front - 0.047, half],
      [front - 0.012, half * 1.05],
      [front, half * 0.7],
      [front + half * 0.35, 0],
      // The same places as on the outside, so that both meet along the left edge.
      [front, -half * 0.7],
      [front * 0.7, -half],
      [front * 0.44, -half],
      [0, -half],
    ]),
    ...over([30, 65, 90, 115, 150], -half),
    ...down(-1, [[0, -half], [back * 0.5, -half], [back, -half * 0.7], [back + half * 0.35, 0]]),
  ];
  stations.push(stations[0]);
  const lines = across(w, 7);
  // In the woven band the texture runs much faster, which makes fine ribs of the loops.
  const band = stations.findIndex(({ leg, at }) => leg > 0 && at === front - 0.095);
  const around = measured(stations.map((station) => place(station, 0, 1))).map((at, i) => at + (i > band ? 0.3 : 0));
  cloth.surface(
    stations.length - 1,
    lines.length - 1,
    (u, v) => {
      const [ox, share] = lines[Math.round(v * (lines.length - 1))];
      return place(stations[Math.round(u * (stations.length - 1))], ox, ox > 0 ? 0.5 + share / 2 : share);
    },
    (u, v) => [around[Math.round(u * (stations.length - 1))] * PILE, lines[Math.round(v * (lines.length - 1))][0] * PILE],
  );
  // Rolls of the layers along the right edge, from the hem at the back over the bar to the one in front.
  const spine: Station[] = [
    ...down(-1, [[back - 0.002, 0], [back * 0.6, 0], [back * 0.25, 0], [0, 0]]),
    ...over([135, 90, 45], 0),
    ...down(1, [[0, 0], [front * 0.2, 0], [front * 0.45, 0], [front * 0.7, 0], [front * 0.88, 0], [front - 0.002, 0]]),
  ];
  const rows = 12;
  const along = measured(spine.map((station) => place(station, 0, 1)));
  cloth.surface(
    spine.length - 1,
    rows,
    (u, v) => {
      const t = 1 - v * 2;
      const [px, py, pz] = place({ ...spine[Math.round(u * (spine.length - 1))], off: t * half * 0.62 }, w / 2 - 0.002, 1);
      return [px + 0.0046 * Math.abs(Math.cos(t * Math.PI * 1.5)), py, pz];
    },
    (u, v) => [along[Math.round(u * (spine.length - 1))] * PILE, v * thick * 1.5 * PILE],
  );
}

/** The last rows of a hanging towel: how far in, and how far below the hem. */
const HEM: Array<[number, number]> = [[1, 0], [0.94, 0.005], [0.8, 0.007], [0.1, 0.002]];

/** Towel hung on a hook: gathered at the top, falling into deep folds. */
export function hookedTowel(cloth: MeshBuilder, [x, y, z]: Vec3, drop: number, random: () => number) {
  const [first, second] = [random() * 6, random() * 6];
  // One corner hangs lower than the other.
  const lean = (first > 3 ? 1 : -1) * (0.018 + second * 0.003);
  const rows = 17;
  cloth.surface(
    52,
    rows,
    (u, v) => {
      const angle = u * Math.PI * 2;
      const step = Math.round(v * rows);
      // Closed at the hook, and turned in under the hem, so nobody looks into it.
      const s = Math.min(1, Math.max(0, step - 1) / (rows - 4));
      const [inward, under] = step === 0 ? [0.06, -0.004] : HEM[Math.max(0, step - rows + 3)];
      // Falls open like a tent from the hook, then hangs nearly straight.
      const open = 0.15 + 0.6 * Math.tanh(s / 0.4) + 0.25 * s;
      const deep = 0.12 + 0.2 * Math.min(1, s * 2.5) * (0.7 + 0.3 * Math.sin(angle * 0.5));
      const fold = 1 + deep * (0.68 * Math.cos(angle * 5 + first) + 0.32 * Math.cos(angle * 8 + second + s));
      const hem = s ** 4 * (lean * Math.cos(angle) + 0.005 * Math.cos(angle * 4 + second));
      return [
        x + Math.cos(angle) * 0.115 * open * fold * inward,
        y - drop * s + hem - under,
        z + Math.sin(angle) * 0.034 * Math.min(1, 0.45 + s) * fold * inward,
      ];
    },
    [0.7 * PILE, drop * PILE],
  );
}

/** Leaf from `at` along `to`, `side` across it: two thin faces, folded a little along the middle and hanging over at the tip. */
function leaf(green: MeshBuilder, at: Vec3, to: Vec3, side: Vec3, long: number, wide: number) {
  const up: Vec3 = [side[1] * to[2] - side[2] * to[1], side[2] * to[0] - side[0] * to[2], side[0] * to[1] - side[1] * to[0]];
  for (const face of [1, -1]) {
    green.surface(2, 5, (u, v) => {
      const s = (u - 0.5) * face;
      const w = wide * Math.max(0.05, Math.sin(Math.PI * v ** 0.75) ** 0.8);
      const rise = (s === 0 ? face * 0.0004 : 0.2 * w) - 0.16 * long * v * v;
      return [0, 1, 2].map((k) => at[k] + to[k] * long * v + side[k] * s * w + up[k] * rise) as Vec3;
    });
  }
}

/** Sprig of narrow leaves in pairs along a thin stem that rises from `at`. */
export function sprig(green: MeshBuilder, [x, y, z]: Vec3, tall: number, random: () => number) {
  const lean = 0.2 + random() * 0.15;
  const at = (t: number): Vec3 => [x + lean * tall * t * t, y + tall * t * (1 - 0.12 * t), z + 0.012 * Math.sin(t * 3)];
  green.tube([0, 0.25, 0.5, 0.75, 1].map(at), 0.0012, { segments: 5 });
  const pairs = 6;
  for (let i = 0; i < pairs; i += 1) {
    const t = 0.42 + (0.58 * i) / (pairs - 1);
    for (const way of [1, -1]) {
      const angle = i * 1.35 + (way > 0 ? 0 : Math.PI) + (random() - 0.5) * 0.7;
      const rise = 0.55 + random() * 0.35 + (i === pairs - 1 ? 0.5 : 0);
      const flat = Math.cos(rise);
      const to: Vec3 = [Math.cos(angle) * flat, Math.sin(rise), Math.sin(angle) * flat];
      leaf(green, at(t - (way > 0 ? 0 : 0.03)), to, [-Math.sin(angle), 0, Math.cos(angle)], (0.05 - 0.018 * (i / pairs)) * (0.85 + random() * 0.3), 0.0125 - i * 0.0009);
    }
  }
}
