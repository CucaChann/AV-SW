/** What hangs, lies and stands in a closet. */
import type { Vec3 } from "../../model/types";
import { roundCorners, turned, type MeshBuilder } from "../meshBuilder";
import type { ElementBuilder } from "./builder";
import { lidded } from "./ornaments";

const CLOTHES = { cellSize: 0.12 };
const THIN = { cellSize: 0.3, occludes: false };

/** Radius of the round rail, and of the wire of the hooks on it. */
const RAIL = 0.0125;
const WIRE = 0.0016;

/** Rail between two sides, in a small cup at each end. */
export function rail(b: ElementBuilder, x0: number, x1: number, y: number, z: number) {
  const m = b.part("rails", "metal", THIN);
  m.tube([[x0 + 0.001, y, z], [x1 - 0.001, y, z]], RAIL, { segments: 12, caps: false });
  for (const [x, inward] of [[x0, 1], [x1, -1]] as const) m.tube([[x + inward * 0.0004, y, z], [x + inward * 0.009, y, z]], RAIL + 0.0065, { segments: 14 });
}

/**
 * How a garment is cut, metres. `slope` is how far the shoulders fall, `flare` how
 * much the hem is wider, and `rise` how much higher it is at the seams than between them.
 */
type Cut = { long: number; half: number; thick: number; sleeve: number; collar: number; slope: number; flare: number; folds: number; rise: number; cuff?: boolean };

const CUTS = {
  shirt: { long: 0.77, half: 0.215, thick: 0.032, sleeve: 0.6, collar: 0.036, slope: 0.05, flare: 0.96, folds: 0.006, rise: 0.055, cuff: true },
  blouse: { long: 0.66, half: 0.19, thick: 0.028, sleeve: 0.5, collar: 0.012, slope: 0.048, flare: 1.04, folds: 0.0085, rise: 0.02, cuff: true },
  jacket: { long: 0.75, half: 0.225, thick: 0.054, sleeve: 0.61, collar: 0.026, slope: 0.04, flare: 0.97, folds: 0.0032, rise: 0.012 },
  coat: { long: 1.1, half: 0.23, thick: 0.066, sleeve: 0.63, collar: 0.034, slope: 0.045, flare: 1.02, folds: 0.0048, rise: 0.008 },
  dress: { long: 1.18, half: 0.178, thick: 0.042, sleeve: 0, collar: 0.006, slope: 0.036, flare: 1.16, folds: 0.014, rise: 0.015 },
} satisfies Record<string, Cut>;
export type Garment = keyof typeof CUTS | "trousers";

/** What hangs together: tidy people sort by kind, then from light to dark. */
type Outfit = Array<{ kind: Garment; finish: string; count: number }>;

export const LONG: readonly Outfit[] = [
  [{ kind: "dress", finish: "garment-light", count: 3 }, { kind: "dress", finish: "garment-blue", count: 1 }, { kind: "coat", finish: "garment-camel", count: 2 }, { kind: "coat", finish: "garment-dark", count: 2 }],
  [{ kind: "coat", finish: "garment-mid", count: 2 }, { kind: "coat", finish: "garment-camel", count: 1 }, { kind: "dress", finish: "garment-dark", count: 2 }, { kind: "dress", finish: "garment-light", count: 2 }],
];
export const SHORT: readonly Outfit[] = [
  [{ kind: "shirt", finish: "garment-light", count: 5 }, { kind: "shirt", finish: "garment-blue", count: 3 }, { kind: "jacket", finish: "garment-mid", count: 2 }, { kind: "jacket", finish: "garment-dark", count: 1 }],
  [{ kind: "blouse", finish: "garment-light", count: 4 }, { kind: "blouse", finish: "garment-camel", count: 2 }, { kind: "jacket", finish: "garment-camel", count: 1 }, { kind: "jacket", finish: "garment-dark", count: 3 }],
];
export const LOWER: readonly Outfit[] = [
  [{ kind: "trousers", finish: "garment-dark", count: 3 }, { kind: "trousers", finish: "garment-mid", count: 3 }, { kind: "trousers", finish: "garment-camel", count: 2 }, { kind: "trousers", finish: "garment-light", count: 3 }],
  [{ kind: "trousers", finish: "garment-light", count: 3 }, { kind: "trousers", finish: "garment-blue", count: 3 }, { kind: "trousers", finish: "garment-dark", count: 4 }],
];

/** Clothes on a rail with room to look through them. `free` is the height under the rail. */
export function hang(b: ElementBuilder, random: () => number, outfit: Outfit, x0: number, x1: number, y: number, z: number, free: number, deep: number) {
  const planned = outfit.flatMap(({ kind, finish, count }) => Array.from({ length: count }, () => ({ kind, finish })));
  const thickness = ({ kind }: { kind: Garment }) => (kind === "trousers" ? 0.036 : CUTS[kind].thick);
  const wide = x1 - x0 - 0.1;
  // Narrow bays take fewer, wide ones more of the same.
  const need = planned.reduce((sum, each) => sum + thickness(each) + 0.02, 0);
  const share = (wide * 0.86) / need;
  const row = planned.flatMap((each, i) => Array.from({ length: Math.round((i + 1) * share) - Math.round(i * share) }, () => each));
  const slack = wide - row.reduce((sum, each) => sum + thickness(each) + 0.012, 0);
  // They bunch up in groups; the room that is left shows between them.
  let x = x0 + 0.05 + Math.max(0, slack) * 0.12;
  row.forEach((each, i) => {
    const thick = thickness(each);
    x += thick / 2;
    if (x + thick / 2 > x1 - 0.03) return;
    const yaw = (random() - 0.5) * 7;
    const m = b.part(`clothes-${each.finish}`, each.finish, CLOTHES).placed(turned([x, y, z], "y", yaw));
    hanger(b, [x, y, z], yaw, each.kind === "trousers", deep);
    if (each.kind === "trousers") trousers(m, random, Math.min(0.62, free - 0.09), Math.min(0.17, deep / 2 - CLEAR - 0.025));
    else garment(m, random, CUTS[each.kind], free, deep);
    const next = row[i + 1];
    x += thick / 2 + 0.008 + random() * 0.012 + (next && next !== each ? 0.012 + random() * 0.018 : 0) + (Math.max(0, slack) * 0.5) / row.length;
  });
}

/** Shoulders hang this far under the middle of the rail. */
const NECK = -0.066;

/** Clothes hang at least this far from the back and the front of a closet; the folds in them need some of it. */
const CLEAR = 0.035;

/** Hook over the rail and the wood it is screwed into; under trousers all of the hanger shows. */
function hanger(b: ElementBuilder, at: Vec3, yaw: number, whole: boolean, deep: number) {
  const frame = turned(at, "y", yaw);
  const r = RAIL + WIRE;
  const hook: Vec3[] = [[0, NECK + 0.012, 0], [0, -r - 0.009, 0]];
  for (const degrees of [228, 188, 148, 108, 68, 28, -12]) {
    const a = (degrees * Math.PI) / 180;
    hook.push([0, Math.sin(a) * r, Math.cos(a) * r]);
  }
  b.part("rails", "metal", THIN).placed(frame).tube(hook, WIRE, { segments: 4, caps: true });
  const wood = b.part("hangers", "walnut-veneer", THIN).placed(frame);
  if (!whole) {
    wood.tube([[0, NECK + 0.016, 0], [0, NECK - 0.012, 0]], 0.0075, { segments: 7, taper: (t) => 0.75 + t * 0.25 });
    return;
  }
  // Shallow closets take small ones.
  const small = Math.min(1, (deep / 2 - CLEAR) / 0.19);
  const arms: Vec3[] = [[-0.19, -0.052], [-0.12, -0.026], [-0.04, -0.004], [0.04, -0.004], [0.12, -0.026], [0.19, -0.052]].map(([dz, dy]) => [0, NECK + dy + 0.004, dz * small]);
  wood.tube(arms, 0.0076, { segments: 7, taper: (t) => 1 - 0.35 * Math.abs(t * 2 - 1) ** 3 });
  wood.tube([[0, NECK + 0.016, 0], [0, NECK - 0.004, 0]], 0.0075, { segments: 7 });
  wood.tube([[0, NECK - 0.05, -0.178 * small], [0, NECK - 0.05, 0.178 * small]], 0.0045, { segments: 6 });
}

/** Angle around an upright shape, from its back over the left side. No corner sits right on the narrow ends, so these are never knife-edged. */
const around = (u: number, columns: number) => Math.PI / 2 + (u + 0.5 / columns) * Math.PI * 2;

const smooth = (t: number) => {
  const held = Math.min(1, Math.max(0, t));
  return held * held * (3 - 2 * held);
};
/** Keeps the sign, so a power can flatten a circle into a cushion. */
const bent = (value: number, power: number) => Math.sign(value) * Math.abs(value) ** power;

/** Shirt, jacket, coat or dress on a hanger, seen from its side: y down from the rail, z across the shoulders. */
function garment(m: MeshBuilder, random: () => number, cut: Cut, free: number, deep: number) {
  // Sleeves reach past the front edge, and the hem can be wider than the shoulders.
  const room = Math.min((deep / 2 - CLEAR) / Math.max(1, cut.flare), deep / 2 - (cut.sleeve > 0 ? 0.06 : 0.03));
  const half = Math.min(cut.half + (random() - 0.5) * 0.016, room);
  const long = Math.min(cut.long * (0.94 + random() * 0.12), free - 0.09);
  const thick = cut.thick * (0.9 + random() * 0.24);
  const [phase, wave, sway] = [random() * 6.3, 26 + random() * 14, (random() - 0.5) * 0.012];
  const tip = NECK - 0.012 - cut.slope;
  const hem = NECK - long;
  const neck = 0.058;

  // From the hem up: height, half the width, half the thickness.
  const rows: Array<[number, number, number]> = [];
  const wideAt = (y: number) => half * (1 + (cut.flare - 1) * smooth((tip - y) / (tip - hem)));
  rows.push([hem, wideAt(hem) * 0.985, 0.0006]);
  const steps = Math.max(4, Math.round((tip - hem) / 0.125));
  for (let i = 0; i < steps; i += 1) {
    const y = hem + ((tip - 0.045 - hem) * i) / (steps - 1);
    rows.push([y, wideAt(y), (thick / 2) * (0.82 + 0.18 * smooth((y - hem) / 0.3))]);
  }
  rows.push([tip - 0.008, half * 0.99, thick * 0.47]);
  rows.push([tip + 0.007, half * 0.93, thick * 0.4]);
  rows.push([tip + cut.slope * 0.55, half * 0.55 + neck * 0.3, thick * 0.37]);
  rows.push([NECK - 0.012, neck * 1.08, thick * 0.38]);
  rows.push([NECK - 0.012 + cut.collar, neck * 0.94, thick * 0.4]);
  rows.push([NECK - 0.0125 + cut.collar, neck * 0.6, 0.0006]);

  m.surface(16, rows.length - 1, (u, v) => {
    const row = Math.round(v * (rows.length - 1));
    const [y, wide, out] = rows[row];
    const a = around(u, 16);
    const z = -wide * Math.sin(a);
    // Folds start under the shoulders and are deepest at the hem.
    const loose = smooth((tip - 0.04 - y) / (long * 0.7)) * cut.folds;
    const fold = Math.sin(z * wave + phase + y * 2) * loose + Math.sin(z * wave * 0.43 - phase + y * 5) * loose * 0.6;
    const hang = sway * smooth((tip - y) / long);
    const edge = Math.sin(y * 17 + phase) * loose * 0.8;
    const lower = row < 2 ? Math.sin(z * 19 + phase) * 0.004 + cut.rise * Math.abs(z / wide) ** 3 : 0;
    return [out * bent(Math.cos(a), 0.5) + fold + hang, y + lower, z + edge];
  }, [half * 4, long]);

  if (cut.sleeve > 0) sleeve(m, random, { half, thick, tip, slope: cut.slope, long: Math.min(cut.sleeve, long - 0.05), folds: cut.folds, cuff: cut.cuff === true });
}

/** Where the corners of a sleeve are along it, from the cuff to the shoulder. */
const CUFFED = [0, 0.1, 0.112, 0.17, 0.25, 0.34, 0.42, 0.49, 0.56, 0.65, 0.78, 0.92];
const PLAIN = [0, 0.05, 0.16, 0.28, 0.38, 0.46, 0.54, 0.62, 0.76, 0.92];

/** Hangs over the front edge of the garment: the part of it that faces the room. */
function sleeve(m: MeshBuilder, random: () => number, cut: { half: number; thick: number; tip: number; slope: number; long: number; folds: number; cuff: boolean }) {
  const { half, thick, tip, slope, long, folds, cuff } = cut;
  const [phase, drift] = [random() * 6.3, (random() - 0.7) * 0.02];
  const foot = tip - long;
  // Shallow closets take small sizes.
  const small = Math.min(1, half / 0.21);
  const wide = (0.056 + thick * 0.25) * small;
  // From the cuff up: height, half the width, half the thickness, middle.
  const rows: Array<[number, number, number, number]> = [[foot, wide * 0.6, 0.0006, half - 0.045 * small + drift]];
  for (const share of cuff ? CUFFED : PLAIN) {
    const swell = 0.68 + 0.32 * smooth(share * 1.2);
    // A buttoned cuff is firm and narrow; above it the sleeve is gathered. The elbow stands out.
    const [band, puff] = cuff ? [share < 0.12 ? 0.9 : 1, 0.14 * smooth(1 - Math.abs(share - 0.18) / 0.1)] : [1, 0];
    const elbow = Math.sin(share * Math.PI) * 0.012;
    rows.push([foot + long * share, wide * swell * (band + puff * 0.6), (thick / 2) * (0.84 + share * 0.22) * (band + puff) + 0.0022, half - 0.045 * small + drift * (1 - share) + elbow]);
  }
  rows.push([tip + 0.004, wide * 0.66, thick * 0.43, half - 0.05]);
  rows.push([tip + slope * 0.26, wide * 0.3, 0.0008, half - 0.058]);
  m.surface(12, rows.length - 1, (u, v) => {
    const [y, w, out, middle] = rows[Math.round(v * (rows.length - 1))];
    const a = around(u, 12);
    // Long soft creases, and short ones where the arm bends.
    const free = smooth((y - foot) / (long * 0.16)) * smooth((tip - y) / 0.12);
    const crease = Math.sin(y * 34 + phase + Math.sin(a) * 1.4) * folds * 0.55 * free;
    const bend = Math.sin(y * 74 + phase * 2 + a * 1.5) * 0.0032 * smooth(1 - Math.abs(y - (tip - long * 0.52)) / 0.12);
    // Mostly toward the viewer: they show in the shading, and the outline stays calm.
    return [out * bent(Math.cos(a), 0.62) + crease * 0.2 + bend * 0.3, y, middle - w * Math.sin(a) + crease * 1.6 + bend * 2.2];
  }, [wide * 4, long]);
}

/** Folded over the bar of the hanger: one half in front of it, one behind, a little apart at their hems. */
function trousers(m: MeshBuilder, random: () => number, long: number, half: number) {
  const bar = NECK - 0.05;
  const [layer, near] = [0.0055, 0.0045 + 0.006];
  const [phase, wide, off] = [random() * 6.3, Math.min(half, 0.112 + random() * 0.02), (random() - 0.5) * 0.02];
  // The waist hangs higher than the legs.
  const [legs, waist] = [long, long * (0.8 + random() * 0.12)];
  const apart = [0.003 + random() * 0.006, 0.002 + random() * 0.005];
  // Along the cloth from one hem over the bar to the other: middle of it, where it faces, half its thickness.
  const rows: Array<{ x: number; y: number; nx: number; ny: number; out: number; loose: number }> = [];
  const down = (side: 1 | -1, drop: number, t: number, out = layer) =>
    rows.push({ x: side * (near + apart[side > 0 ? 0 : 1] * smooth(t * 1.3)), y: bar - drop * t, nx: side, ny: 0, out: out * (0.86 + 0.14 * t), loose: smooth(t * 1.6 - 0.2) });
  for (const t of [1, 0.985, 0.7, 0.4, 0.12]) down(1, legs, t, t === 1 ? 0.0004 : layer);
  for (const degrees of [10, 60, 120, 170]) {
    const angle = (degrees * Math.PI) / 180;
    rows.push({ x: Math.cos(angle) * near, y: bar + Math.sin(angle) * near, nx: Math.cos(angle), ny: Math.sin(angle), out: layer * 0.86, loose: 0 });
  }
  for (const t of [0.12, 0.4, 0.7, 0.985, 1]) down(-1, waist, t, t === 1 ? 0.0004 : layer);
  m.surface(10, rows.length - 1, (u, v) => {
    const { x, y, nx, ny, out, loose } = rows[Math.round(v * (rows.length - 1))];
    const a = around(u, 10);
    const thick = out * bent(Math.cos(a), 0.5);
    const z = -wide * bent(Math.sin(a), 0.85);
    const wave = Math.sin(z * 34 + phase + y * 4) * 0.0032 * loose;
    return [x + nx * thick + wave, y + ny * thick, z + off + Math.sin(y * 11 + phase) * 0.004 * loose];
  }, [wide * 4, legs + waist]);
}

/** Knitwear folded into a soft slab; `size` is wide, high, deep. */
export function folded(m: MeshBuilder, random: () => number, at: Vec3, [w, h, d]: Vec3, yaw: number) {
  const local = m.placed(turned(at, "y", yaw));
  const [phase, lump] = [random() * 6.3, 0.0025 + random() * 0.0025];
  // How far each ring stays inside the outline, and its height. The fold shows as a groove.
  const rings: Array<[number, number]> = [[0.012, 0], [0.001, h * 0.2], [0, h * 0.34], [0.0055, h * 0.5], [0, h * 0.66], [0.001, h * 0.82], [0.013, h * 0.99], [0.06, h + 0.002]];
  const last = rings.length;
  local.surface(20, last, (u, v) => {
    const j = Math.round(v * last);
    const [inset, y] = rings[Math.min(j, last - 1)];
    const a = Math.PI / 2 + u * Math.PI * 2;
    if (j === last) return [0.0004 * Math.cos(a), h + 0.003, -0.0004 * Math.sin(a)];
    const swell = Math.sin(a * 3 + phase + j * 0.4) * lump;
    return [(w / 2 - inset + swell) * bent(Math.cos(a), 0.36), y * (1 - 0.03 * Math.cos(a * 2 + phase)), -(d / 2 - inset + swell) * bent(Math.sin(a), 0.36)];
  }, [(w + d) * 2, h * 2 + d]);
}

/** A few of them on each other. Returns the height. */
export function pile(b: ElementBuilder, random: () => number, [x, y, z]: Vec3, finishes: string[], [w, d]: [number, number], room: number): number {
  let up = 0;
  for (const finish of finishes) {
    const h = 0.042 + random() * 0.018;
    if (up + h > room) break;
    const m = b.part(`clothes-${finish}`, finish, CLOTHES);
    folded(m, random, [x + (random() - 0.5) * 0.012, y + up + 0.0004, z + (random() - 0.5) * 0.008], [w * (0.95 + random() * 0.07), h, d * (0.96 + random() * 0.05)], (random() - 0.5) * 3);
    // The weight of the others presses it together a little.
    up += h - 0.002;
  }
  return up;
}

/** Outline of a shoe from heel to toe: place along it, half its width, height, and how wide and deep its opening is. */
const LAST: Array<[number, number, number, number, number]> = [
  [0, 0.00005, 0.02, 0, 0],
  [0.006, 0.02, 0.054, 0, 0],
  [0.022, 0.031, 0.066, 0.7, 0.066],
  [0.05, 0.034, 0.066, 0.72, 0.024],
  [0.2, 0.033, 0.05, 0.8, 0.02],
  [0.36, 0.035, 0.05, 0.78, 0.02],
  [0.45, 0.04, 0.056, 0.68, 0.03],
  [0.5, 0.042, 0.06, 0.6, 0.046],
  [0.545, 0.044, 0.062, 0, 0],
  [0.7, 0.047, 0.05, 0, 0],
  [0.84, 0.043, 0.038, 0, 0],
  [0.94, 0.033, 0.028, 0, 0],
  [0.985, 0.017, 0.021, 0, 0],
  [1, 0.00005, 0.011, 0, 0],
];

/** Slip-on shoe with its toe toward the viewer. */
function shoe(m: MeshBuilder, lining: MeshBuilder, soles: MeshBuilder, long: number, side: 1 | -1, lift: number) {
  const sole = 0.009;
  const last = LAST.length - 1;
  /** Across a shoe, from the ground over its rim to the insole; the way back is the same on the other side. */
  const point = (row: number, i: number, s: number): Vec3 => {
    const [t, w, h, open, floor] = LAST[row];
    // Feet curve inward to the big toe.
    const bow = side * 0.012 * Math.sin(t * Math.PI) - side * 0.006;
    const rim = open > 0 ? w * open : w * 0.62;
    const welt = w + Math.min(0.003, w * 0.1);
    const [x, y] = [
      [welt, 0],
      [welt, sole],
      [w * 1.02, sole + (h - sole) * 0.5],
      [rim, h * (open > 0 ? 1 : 0.93)],
      open > 0 ? [rim * 0.86, floor] : [w * 0.22, h * 1.02],
    ][i];
    return [bow + s * x, y + (i === 0 ? 0 : lift * smooth((0.42 - t) / 0.3)), (t - 0.5) * long];
  };
  // Outside, inside and sole are apart, so that the rim stays crisp; over the toes the leather runs through.
  const strip = (from: number, to: number, across: Array<[number, 1 | -1]>, stuff = m) =>
    stuff.surface(across.length - 1, to - from, (u, v) => point(from + Math.round(v * (to - from)), ...across[Math.round(u * (across.length - 1))]));
  const [heel, toes] = [2, LAST.findIndex(([t]) => t > 0.52)];
  strip(0, last, [[0, 1], [1, 1]], soles);
  strip(0, last, [[1, -1], [0, -1]], soles);
  strip(0, toes, [[1, 1], [2, 1], [3, 1]]);
  strip(0, toes, [[3, -1], [2, -1], [1, -1]]);
  strip(0, heel, [[3, 1], [4, 1], [4, -1], [3, -1]]);
  strip(heel, toes, [[3, 1], [4, 1], [4, -1], [3, -1]], lining);
  strip(toes, last, [[1, 1], [2, 1], [3, 1], [4, 1], [4, -1], [3, -1], [2, -1], [1, -1]]);
}

/** Pairs side by side, toes to the front. */
export function shoes(b: ElementBuilder, random: () => number, x0: number, x1: number, y: number, z: number, share: number) {
  const pairs = Math.floor(((x1 - x0 - 0.06) * share) / 0.245);
  for (let i = 0; i < pairs; i += 1) {
    const dark = b.part("leather-dark", "shoe-dark", CLOTHES);
    const m = i % 2 === 0 ? dark : b.part("leather-tan", "shoe-tan", CLOTHES);
    const inside = b.part("clothes-garment-mid", "garment-mid", CLOTHES);
    const x = x0 + 0.15 + i * 0.245;
    const long = 0.262 + ((i * 3) % 4) * 0.007;
    for (const side of [-1, 1] as const) {
      const place = turned([x + side * (0.053 + random() * 0.004), y + 0.0004, z + (random() - 0.5) * 0.008], "y", -side * (1 + random() * 3));
      shoe(m.placed(place), inside.placed(place), dark.placed(place), long, side, i % 2 === 0 ? 0.012 : 0.004);
    }
  }
}

/** Handbag with a flap and one handle that stands up. */
export function bag(b: ElementBuilder, [x, y, z]: Vec3, wide: number, tall: number, deep: number, yaw: number) {
  const m = b.part("leather-tan", "shoe-tan", CLOTHES).placed(turned([x, y + 0.0004, z], "y", yaw));
  const body = (grow: number, rows: Array<[number, number, number]>, columns = 20) =>
    m.surface(columns, rows.length - 1, (u, v) => {
      const [h, w, d] = rows[Math.round(v * (rows.length - 1))];
      const a = Math.PI / 2 + u * Math.PI * 2;
      return [(w * wide + grow) * 0.5 * bent(Math.cos(a), 0.3), h * tall, -(d * deep + grow) * 0.5 * bent(Math.sin(a), 0.42)];
    }, [(wide + deep) * 2, tall]);
  body(0, [[0, 0.93, 0.86], [0.02, 0.99, 0.97], [0.12, 1, 1], [0.45, 0.985, 0.94], [0.8, 0.95, 0.7], [0.96, 0.925, 0.52], [0.995, 0.9, 0.4], [1, 0.02, 0.01]]);
  // The flap lies over the upper half, three millimetres thick.
  body(0.007, [[0.42, 0.955, 0.9], [0.425, 0.97, 0.945], [0.6, 0.962, 0.86], [0.8, 0.945, 0.71], [0.965, 0.92, 0.55], [1.012, 0.88, 0.4], [1.018, 0.02, 0.01]]);
  const reach = wide * 0.24;
  m.tube(roundCorners([[-reach, tall * 0.99, 0], [-reach * 0.94, tall * 1.42, 0], [reach * 0.94, tall * 1.42, 0], [reach, tall * 0.99, 0]], 0.05, 4), 0.0062, { segments: 7 });
  b.part("rails", "metal", THIN)
    .placed(turned([x, y, z], "y", yaw))
    .box([-0.014, tall * 0.46, deep * 0.44], [0.014, tall * 0.46 + 0.016, deep * 0.44 + 0.012], { step: 0.2, bevel: 0.0015 });
}

/** Boxes in linen, side by side. */
export function storageBoxes(b: ElementBuilder, xs: number[], y: number, z: number, [w, h, d]: Vec3, finish: string) {
  xs.forEach((x, i) => lidded(b, [x, y, z], w, h, d, finish, "metal-brass", i % 2 === 0 ? 0.6 : -0.8));
}
