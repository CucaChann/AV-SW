/** What stands on counters and tables: boards, bottles, pots, plates and glasses. */
import type { Vec3 } from "../../model/types";
import { roundCorners, roundedRectangle, turned, type Frame, type MeshBuilder } from "../meshBuilder";
import type { ElementBuilder } from "./builder";

type Profile = Array<[number, number]>;
type Outline = Array<[number, number]>;

const TURN = Math.PI * 2;

/** For slabs that lie down: their front faces up, and the top of the outline points away from the viewer. */
export const lying = (x: number, y: number, z: number): Frame => turned([x, y, z], "x", -90);

/** Small things that need no calculated shadow of their own. */
const SMALL = { cellSize: 0.2, occludes: false };
const SOLID = { cellSize: 0.12 };

/** Ball, egg or bowl of a spoon: radii along x, y and z. With `point` both ends run out into a tip. */
export function egg(builder: MeshBuilder, [x, y, z]: Vec3, [rx, ry, rz]: Vec3, around = 8, rows = 6, point = 0) {
  const first = builder.vertexCount;
  for (let j = 0; j <= rows; j += 1) {
    const down = (j / rows) * Math.PI;
    const [ring, high] = [Math.sin(down), -Math.cos(down)];
    for (let i = 0; i <= around; i += 1) {
      const turn = (i / around) * TURN;
      const [dx, dz] = [Math.cos(turn) * ring, -Math.sin(turn) * ring];
      const n: Vec3 = [dx / rx, high / ry, dz / rz];
      const l = Math.hypot(...n);
      builder.vertex([x + dx * rx, y + high * ry * (1 + point * Math.abs(high) ** 12), z + dz * rz], [n[0] / l, n[1] / l, n[2] / l], turn * rx, down * ry);
    }
  }
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < around; i += 1) {
      const a = first + j * (around + 1) + i;
      const b = a + around + 1;
      if (j > 0) builder.triangle(a, a + 1, b + 1);
      if (j + 1 < rows) builder.triangle(a, b + 1, b);
    }
  }
}

/** Flat outline of a board with a handle on top, standing on y = 0. */
function paddle(width: number, height: number, handle: number, long: number): Outline {
  const [w, h] = [width / 2, handle / 2];
  const path: Vec3[] = [[0, 0, 0], [w, 0, 0], [w, height, 0], [h, height + 0.012, 0], [h, height + long, 0], [-h, height + long, 0], [-h, height + 0.012, 0], [-w, height, 0], [-w, 0, 0], [0, 0, 0]];
  return roundCorners(path, 0.0155, 4)
    .slice(0, -1)
    .map(([x, y]) => [x, y]);
}

/** A wooden board leaning on the wall, and a small one of stone leaning on it. */
export function cuttingBoards(b: ElementBuilder, x: number, y: number, wall: number, wood: string, stone: string) {
  const lean = 8;
  const [s, c] = [Math.sin((lean * Math.PI) / 180), Math.cos((lean * Math.PI) / 180)];
  const boards = b.part("wood", wood, SOLID);
  const [tall, thick] = [0.4, 0.022];
  const foot = wall + tall * s + 0.001;
  boards
    .placed(turned([x, y + 0.0005, foot], "x", -lean))
    .slab(roundedRectangle(0.27, tall, 0.03).map(([px, py]) => [px, py + tall / 2]), 0, thick, { bevel: 0.003, back: true });
  b.part("counter", stone, SOLID).placed(turned([x + 0.11, y + 0.0005, foot + (thick + 0.0008) / c], "x", -lean)).slab(paddle(0.19, 0.225, 0.034, 0.095), 0, 0.016, { bevel: 0.003, back: true });
}

/** Stoneware jar with wooden spoons. */
export function utensils(b: ElementBuilder, x: number, y: number, z: number, wood: string, random: () => number) {
  const r = 0.056;
  b.part("stoneware", "ceramic-sand", SOLID).lathe([x, y, z], [[r - 0.006, 0], [r, 0.005], [r * 1.02, 0.08], [r * 0.98, 0.148], [r * 0.93, 0.15], [r * 0.9, 0.144], [r * 0.9, 0.06], [0, 0.058]], 22);
  const sticks = b.part("wood", wood, SOLID);
  // Away from the wall behind them, and from each other.
  const spread = [195, 314, 253, 8];
  spread.forEach((degrees, i) => {
    const angle = ((degrees + random() * 14) * Math.PI) / 180;
    // Foot against one side of the jar, handle over the rim on the other.
    const [dx, dz] = [Math.cos(angle), -Math.sin(angle)];
    const from: Vec3 = [x - dx * r * 0.5, y + 0.062, z - dz * r * 0.5];
    const slope = (r * 0.8 + r * 0.5) / 0.085;
    const rise = 0.17 + random() * 0.05;
    const to: Vec3 = [from[0] + dx * slope * rise * 0.72, from[1] + rise, from[2] + dz * slope * rise * 0.72];
    sticks.tube([from, to], 0.0052, { segments: 7, caps: false });
    const unit = Math.hypot(to[0] - from[0], rise, to[2] - from[2]);
    const on = (k: number): Vec3 => [to[0] + ((to[0] - from[0]) / unit) * k, to[1] + (rise / unit) * k, to[2] + ((to[2] - from[2]) / unit) * k];
    if (i < 3) egg(sticks, on(0.026), [0.0185, 0.035, 0.0085 + random() * 0.003], 12, 8);
    else {
      const [px, py, pz] = on(0.026);
      sticks.placed(turned([px, py, pz], "z", -degrees * 0.08)).slab([[0.011, -0.034], [0.021, -0.02], [0.023, 0.036], [-0.023, 0.03], [-0.021, -0.02], [-0.011, -0.034]], -0.0022, 0.0022, { bevel: 0.001, back: true });
    }
  });
}

const BOTTLE: Profile = [[0.8, 0], [1, 0.02], [1, 0.58], [0.86, 0.68], [0.4, 0.78], [0.36, 0.95], [0.44, 0.96], [0.44, 1], [0, 1.002]];

/** Oil and vinegar on a small tray. */
export function bottles(b: ElementBuilder, x: number, y: number, z: number, tray: string) {
  b.part("wood", tray, SOLID).placed(lying(x, y + 0.0005, z)).slab(roundedRectangle(0.23, 0.125, 0.02), 0, 0.011, { bevel: 0.0022 });
  const stand = y + 0.0115;
  const glass = b.part("dark-ware", "enamel-dark", SOLID);
  const shape = (scale: number, height: number) => BOTTLE.map(([r, h]): [number, number] => [r * scale, h * height]);
  glass.lathe([x - 0.055, stand, z - 0.008], shape(0.034, 0.255), 18);
  b.part("stoneware", "ceramic-sand", SOLID).lathe([x + 0.022, stand, z + 0.014], shape(0.03, 0.19), 18);
  // A little bowl of salt beside them.
  b.part("stoneware", "ceramic-sand", SOLID).lathe([x + 0.08, stand, z - 0.012], [[0.016, 0], [0.026, 0.012], [0.028, 0.03], [0.0255, 0.03], [0.022, 0.016], [0, 0.014]], 14);
  for (const [px, top, pz] of [[x - 0.055, stand + 0.255, z - 0.008], [x + 0.022, stand + 0.19, z + 0.014]]) {
    b.part("pulls", "metal", SMALL).lathe([px, top, pz], [[0.0085, 0], [0.0085, 0.006], [0.004, 0.01], [0.0032, 0.034], [0, 0.0345]], 9);
  }
}

/** Heavy pot with a lid and two ears. */
export function pot(b: ElementBuilder, x: number, y: number, z: number, r: number, turn: number) {
  const enamel = b.part("dark-ware", "enamel-dark", SOLID);
  const high = r * 0.92;
  enamel.lathe([x, y, z], [[r * 0.82, 0], [r * 0.93, 0.006], [r * 0.985, 0.03], [r, high], [r * 1.025, high + 0.003], [r * 1.025, high + 0.009], [r * 0.97, high + 0.013], [r * 0.6, high + 0.026], [r * 0.14, high + 0.031], [0, high + 0.0312]], 30);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  for (const side of [1, -1]) {
    const at = (out: number, along: number): Vec3 => [x + side * out * c - along * s, y + high * 0.8, z - side * out * s - along * c];
    enamel.tube(roundCorners([at(r * 0.96, -0.038), at(r + 0.032, -0.032), at(r + 0.032, 0.032), at(r * 0.96, 0.038)], 0.018, 3), 0.0068, { segments: 8, caps: false });
  }
  b.part("pulls", "metal", SMALL).lathe([x, y + high + 0.03, z], [[0.007, 0], [0.007, 0.007], [0.019, 0.013], [0.0205, 0.018], [0.014, 0.0235], [0, 0.025]], 16);
}

/** Outline of plates or bowls in each other: the rims show, one above the next. */
function pile(r: number, high: number, pitch: number, count: number): Profile {
  const rims = Array.from({ length: count }, (_, i): Profile => {
    const y = i * pitch + high;
    return [[r * (i === 0 ? 0.62 : 0.93), i === 0 ? 0.002 : y - pitch * 0.55], [r * 0.99, y - 0.0025], [r, y - 0.0008], [r * 0.985, y]];
  });
  const top = (count - 1) * pitch + high;
  return [[r * 0.55, 0], ...rims.flat(), [r * 0.93, top - high * 0.16], [r * 0.6, top - high * 0.72], [0, top - high * 0.8]];
}

const TUMBLER: Profile = [[0.027, 0], [0.031, 0.003], [0.0355, 0.092], [0.0345, 0.0925], [0.031, 0.02], [0, 0.016]];
const JUG: Profile = [[0.042, 0], [0.05, 0.004], [0.064, 0.055], [0.06, 0.11], [0.041, 0.165], [0.043, 0.205], [0.046, 0.215], [0.0425, 0.214], [0.037, 0.165], [0, 0.12]];

/** Everyday dishes on an open shelf: plates, bowls and cups on the lower one, a bowl and a jug on the upper one. */
export function shelfWare(b: ElementBuilder, x: number, y: number, z: number, shelf: number) {
  const white = b.part("dishes", "porcelain", SOLID);
  const sand = b.part("stoneware", "ceramic-sand", SOLID);
  if (shelf === 0) {
    white.lathe([-x + 0.24, y, z], pile(0.126, 0.02, 0.0095, 6), 28);
    sand.lathe([-x + 0.49, y, z + 0.01], pile(0.076, 0.055, 0.02, 4), 22);
    if (x < 0.7) return;
    for (const [dx, dz] of [[0, 0.045], [0.084, 0.04], [0.168, 0.047], [0.04, -0.045], [0.126, -0.04]]) sand.lathe([x - 0.36 + dx, y, z + dz], TUMBLER, 18);
    if (x > 1.3) white.lathe([x * 0.12, y, z], pile(0.062, 0.05, 0.018, 3), 20);
    return;
  }
  sand.lathe([x - 0.24, y, z], [[0.05, 0], [0.054, 0.006], [0.098, 0.04], [0.124, 0.085], [0.1225, 0.0885], [0.118, 0.085], [0.09, 0.042], [0, 0.014]], 30);
  if (x < 0.7) return;
  white.lathe([x - 0.5, y, z], JUG, 24);
  const at = (out: number, up: number): Vec3 => [x - 0.5 - out * 0.94, y + up, z + out * 0.34];
  white.tube(roundCorners([at(0.0415, 0.19), at(0.092, 0.186), at(0.092, 0.085), at(0.061, 0.076)], 0.026, 4), 0.0056, { segments: 8, caps: false });
  sand.lathe([-x + 0.36, y, z], pile(0.098, 0.05, 0.02, 3), 24);
}

/** Pump bottle for soap. */
export function soap(b: ElementBuilder, x: number, y: number, z: number) {
  b.part("stoneware", "ceramic-sand", SOLID).lathe([x, y, z], [[0.027, 0], [0.031, 0.004], [0.031, 0.108], [0.025, 0.121], [0.012, 0.126]], 18);
  const metal = b.part("pulls", "metal", SMALL);
  metal.lathe([x, y + 0.125, z], [[0.0125, 0], [0.0125, 0.013], [0.0045, 0.016], [0.0045, 0.034]], 12);
  // Button on top, and the nozzle from under it.
  metal.lathe([x, y + 0.157, z], [[0.0045, 0], [0.0105, 0.0025], [0.0105, 0.0085], [0, 0.0095]], 12);
  metal.tube([[x, y + 0.1615, z + 0.006], [x, y + 0.1605, z + 0.044]], 0.0036, { segments: 8 });
}

/** Shallow bowl of lemons. */
export function lemons(b: ElementBuilder, x: number, y: number, z: number, bowl: string, random: () => number) {
  const r = 0.155;
  b.part("bowl", bowl, SOLID).lathe([x, y, z], [[r * 0.42, 0], [r * 0.46, 0.006], [r * 0.78, 0.026], [r, 0.062], [r * 0.985, 0.0655], [r * 0.955, 0.063], [r * 0.72, 0.032], [r * 0.4, 0.014], [0, 0.011]], 34);
  const fruit = b.part("lemons", "lemon", { cellSize: 0.1 });
  // Five around one, and one on top: centre, height and heading.
  const spots = [0, 1, 2, 3, 4].map((i): [number, number, number] => [Math.cos((i / 5) * TURN + 0.4) * 0.082, 0.05, Math.sin((i / 5) * TURN + 0.4) * 0.082]);
  for (const [dx, dy, dz] of [...spots, [0.004, 0.047, 0.002], [0.026, 0.094, -0.022]]) {
    const size = 0.0275 + random() * 0.0025;
    const tilt = 62 + random() * 40;
    const placed = fruit.placed(turned([x + dx, y + dy, z + dz], "y", random() * 180)).placed(turned([0, 0, 0], "z", tilt));
    egg(placed, [0, 0, 0], [size, size * 1.22, size], 11, 9, 0.17);
  }
}

/**
 * Linen laid over an edge or a bar: `path` is [z, y] along the middle of the cloth
 * and `half` its half width around x. Doubled over, so it has two faces and no open sides.
 */
export function linen(builder: MeshBuilder, x: number, half: number, path: Array<[number, number]>, thick: number, sway: number) {
  const lengths = path.map((point, i) => (i === 0 ? 0 : Math.hypot(point[0] - path[i - 1][0], point[1] - path[i - 1][1])));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  const loop = [...path.map((point, i) => ({ point, i, side: 1 })), ...path.map((point, i) => ({ point, i, side: -1 })).reverse()];
  loop.push(loop[0]);
  const last = path.length - 1;
  const columns = 13;
  let along = 0;
  const share = lengths.map((value) => (along += value) / total);
  builder.surface(
    columns,
    loop.length - 1,
    (u, v) => {
      const { point, i, side } = loop[Math.round(v * (loop.length - 1))];
      const [back, on] = [path[Math.max(0, i - 1)], path[Math.min(last, i + 1)]];
      const [tz, ty] = [on[0] - back[0], on[1] - back[1]];
      const l = Math.hypot(tz, ty) || 1;
      // Pinched at the sides, where the two faces meet.
      const hem = Math.min(1, Math.min(u, 1 - u) * columns) * (i === 0 || i === last ? 0.5 : 1);
      const off = side * (thick / 2) * (0.02 + 0.98 * hem);
      // The long end hangs in soft folds, closes up toward the bottom, and isn't quite straight.
      const hanging = Math.max(0, share[i] - 0.5) / 0.5;
      const wave = (Math.sin(u * 9.4 + 0.6) + 0.35 * Math.sin(u * 17 + 2)) * sway * hanging ** 0.7;
      const narrow = 1 - 0.09 * hanging;
      const slack = 0.012 * hanging * (u - 0.5);
      return [x + half * (1 - 2 * u) * narrow, point[1] + (tz / l) * off + slack, point[0] - (ty / l) * off + wave];
    },
    [half * 2, total * 2],
  );
}

/** Everything one person needs for dinner. The person sits toward +z of the frame, and the plate is at its origin. */
export function placeSetting(parts: (name: "plates" | "cutlery" | "glasses" | "napkins") => MeshBuilder, frame: Frame, random: () => number) {
  // Laid by hand: nothing is quite straight.
  const by = (most: number) => (random() - 0.5) * 2 * most;
  const of = (name: Parameters<typeof parts>[0], x = 0, z = 0, turn = 0) => parts(name).placed(frame).placed(turned([x, 0, z], "y", turn));
  const plates = of("plates");
  for (const [r, y] of [[0.137, 0], [0.104, 0.0075]]) {
    plates.lathe([0, y, 0], [[r * 0.6, 0], [r, r * 0.12], [r * 0.98, r * 0.135], [r * 0.68, r * 0.05]], 36);
    // On its own, so the glaze isn't drawn together in the middle.
    plates.disc([0, y + r * 0.05, 0], r * 0.68, [0, 1, 0], 36);
  }
  // Napkin on the left with the fork on it, knife and spoon on the right.
  const [nx, nz, askew] = [-0.214 + by(0.004), by(0.006), by(2.5)];
  const napkin = of("napkins", nx, nz, askew);
  napkin.box([-0.048, 0.0002, -0.1], [0.048, 0.004, 0.1], { step: 0.1, bevel: 0.0018, grain: "z", skip: ["-y"] });
  napkin.box([-0.0465, 0.0036, -0.0985], [0.0475, 0.0076, 0.0975], { step: 0.1, bevel: 0.0018, grain: "z", skip: ["-y"] });
  fork(of("cutlery", nx, nz, askew + by(2)), 0.006, 0.0078);
  const cutlery = of("cutlery", by(0.003), by(0.004), by(0.8));
  handle(cutlery, 0.176, 0.0004, -0.005, 0.105);
  cutlery.placed(lying(0.176, 0.0006, 0)).slab([[0.0045, 0.004], [0.0085, 0.012], [0.0085, 0.085], [0.002, 0.108], [-0.0045, 0.108], [-0.0045, 0.004]], 0, 0.0018, { bevel: 0.0006 });
  handle(cutlery, 0.207, 0.0004, -0.03, 0.1);
  egg(cutlery, [0.207, 0.0045, -0.062], [0.0165, 0.0042, 0.028], 10, 5);
  of("glasses").lathe([0.178 + by(0.007), 0, -0.178 + by(0.007)], [[0.029, 0], [0.034, 0.003], [0.0385, 0.05], [0.0375, 0.092], [0.0362, 0.0925], [0.0355, 0.05], [0.029, 0.014], [0, 0.012]], 20);
}

/** Handle of a fork, knife or spoon from z0 to z1. */
function handle(metal: MeshBuilder, x: number, y: number, z0: number, z1: number) {
  metal.placed(lying(x, y, z1)).slab([[0.0062, 0.002], [0.0068, 0.02], [0.0034, z1 - z0], [-0.0034, z1 - z0], [-0.0068, 0.02], [-0.0062, 0.002], [0, 0]], 0, 0.0032, { bevel: 0.0011 });
}

function fork(metal: MeshBuilder, x: number, y: number) {
  handle(metal, x, y, -0.028, 0.098);
  metal.placed(lying(x, y + 0.0012, -0.026)).slab([[0.0034, 0], [0.0115, 0.012], [0.0118, 0.028], [-0.0118, 0.028], [-0.0115, 0.012], [-0.0034, 0]], 0, 0.0022, { bevel: 0.0006 });
  for (const k of [-1.5, -0.5, 0.5, 1.5]) {
    const cx = x + k * 0.0064;
    metal.box([cx - 0.0014, y + 0.0014, -0.098], [cx + 0.0014, y + 0.0032, -0.054], { step: 0.2, bevel: 0.0005, skip: ["-y", "+z"] });
  }
}
