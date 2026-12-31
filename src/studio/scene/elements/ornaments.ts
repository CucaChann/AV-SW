/** Vases, bowls, boxes, candles and small sculpture for shelves and niches. */
import type { Vec3 } from "../../model/types";
import { roundCorners, turned, type MeshBuilder } from "../meshBuilder";
import type { ElementBuilder } from "./builder";

/** Outline of a turned piece from its foot up: radius and height. */
type Profile = Array<[number, number]>;

/** Small parts: seen well, but too small to throw a shadow worth calculating. */
const SMALL = { cellSize: 0.12 };

export const decor = (b: ElementBuilder, finish: string) => b.part(`decor-${finish}`, finish, SMALL);

/** What lies in the dark: gaps between doors, and soil under leaves. */
export const dark = (b: ElementBuilder) => b.part("gaps", "rubber-black", { cellSize: 0.3, occludes: false });

/**
 * Turned piece around an upright axis. Neighbouring rings share their corners,
 * so it takes half as many as a lathe; sharp bends need a profile of their own.
 */
export function spun(m: MeshBuilder, [x, y, z]: Vec3, profile: Profile, segments = 26) {
  const last = profile.length - 1;
  const first = m.vertexCount;
  let along = 0;
  profile.forEach(([r, h], j) => {
    const [before, after] = [profile[Math.max(0, j - 1)], profile[Math.min(last, j + 1)]];
    const [dr, dh] = [after[0] - before[0], after[1] - before[1]];
    const l = Math.hypot(dr, dh) || 1;
    if (j > 0) along += Math.hypot(r - before[0], h - before[1]);
    // A tip closes on the axis, or thin gaps would open between its triangles.
    const out = r > 0.001 ? r : 0;
    for (let i = 0; i <= segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      m.vertex([x + c * out, y + h, z - s * out], [(c * dh) / l, -dr / l, (-s * dh) / l], angle * Math.max(r, 0.02), along);
    }
  });
  const row = segments + 1;
  for (let j = 0; j < last; j += 1) {
    for (let i = 0; i < segments; i += 1) {
      const a = first + j * row + i;
      if (profile[j][0] > 0.001) m.triangle(a, a + 1, a + row + 1);
      if (profile[j + 1][0] > 0.001) m.triangle(a, a + row + 1, a + row);
    }
  }
}

/** Shapes of vases one unit high: outside from the foot to the lip, and down into the neck. */
const VASES: Record<string, { profile: Profile; mouth: Profile }> = {
  moon: {
    profile: [[0.2, 0], [0.225, 0.012], [0.36, 0.13], [0.462, 0.31], [0.488, 0.5], [0.445, 0.7], [0.33, 0.865], [0.2, 0.945], [0.182, 0.965], [0.19, 0.995]],
    mouth: [[0.19, 0.995], [0.178, 1], [0.164, 0.985], [0.2, 0.89]],
  },
  bottle: {
    profile: [[0.17, 0], [0.19, 0.01], [0.25, 0.14], [0.262, 0.28], [0.225, 0.43], [0.13, 0.56], [0.072, 0.66], [0.058, 0.8], [0.06, 0.94], [0.078, 0.99]],
    mouth: [[0.078, 0.99], [0.071, 1], [0.056, 0.98], [0.045, 0.82]],
  },
  shoulder: {
    profile: [[0.16, 0], [0.175, 0.01], [0.215, 0.2], [0.262, 0.42], [0.3, 0.62], [0.292, 0.74], [0.215, 0.85], [0.12, 0.9], [0.1, 0.93], [0.118, 0.99]],
    mouth: [[0.118, 0.99], [0.109, 1], [0.09, 0.98], [0.085, 0.89]],
  },
  column: {
    profile: [[0.205, 0], [0.213, 0.01], [0.215, 0.2], [0.216, 0.5], [0.216, 0.8], [0.215, 0.94], [0.214, 0.99]],
    mouth: [[0.214, 0.99], [0.206, 1], [0.196, 0.985], [0.19, 0.6]],
  },
  gourd: {
    profile: [[0.18, 0], [0.2, 0.012], [0.31, 0.12], [0.34, 0.25], [0.285, 0.39], [0.165, 0.5], [0.15, 0.56], [0.2, 0.66], [0.205, 0.76], [0.14, 0.88], [0.09, 0.94], [0.1, 0.99]],
    mouth: [[0.1, 0.99], [0.092, 1], [0.075, 0.98], [0.07, 0.88]],
  },
};
export type VaseShape = "moon" | "bottle" | "shoulder" | "column" | "gourd";

const sized = (profile: Profile, by: number): Profile => profile.map(([r, h]) => [r * by, h * by]);

/** The same line with a point in the middle of its long stretches, on a curve through its neighbors. */
const rounded = (profile: Profile): Profile =>
  profile.flatMap((point, i): Profile => {
    const next = profile[i + 1];
    if (!next || Math.hypot(next[0] - point[0], next[1] - point[1]) < 0.09) return [point];
    const [before, after] = [profile[i - 1] ?? point, profile[i + 2] ?? next];
    const middle = [0, 1].map((k) => (9 * (point[k] + next[k]) - before[k] - after[k]) / 16);
    return [point, [middle[0], middle[1]]];
  });

/** Widest radius of a vase one unit high. */
export const girth = (shape: VaseShape) => Math.max(...VASES[shape].profile.map(([r]) => r));

/** `dipped` is the glaze its upper part was dipped in. */
export function vase(b: ElementBuilder, at: Vec3, shape: VaseShape, tall: number, finish: string, dipped?: string) {
  const { mouth } = VASES[shape];
  const profile = rounded(rounded(VASES[shape].profile));
  const segments = tall > 0.2 ? 30 : 24;
  if (!dipped) spun(decor(b, finish), at, sized(profile, tall), segments);
  else {
    const cut = Math.floor(profile.length * 0.45);
    spun(decor(b, finish), at, sized(profile.slice(0, cut + 1), tall), segments);
    // The glaze is a coat on top: it stands out by half a millimetre.
    const [r, h] = profile[cut];
    const coat = sized(profile.slice(cut), tall).map(([radius, height]): [number, number] => [radius + 0.0005, height]);
    spun(decor(b, dipped), at, [[r * tall - 0.0004, h * tall - 0.0012], ...coat], segments);
  }
  spun(decor(b, dipped ?? finish), at, sized(mouth, tall), segments);
}

/** Open bowl on a foot. */
export function bowl(b: ElementBuilder, at: Vec3, radius: number, tall: number, finish: string, foot = 0.12) {
  const m = decor(b, finish);
  const f = tall * foot;
  spun(m, at, [[radius * 0.4, 0], [radius * 0.38, f * 0.9]], 20);
  spun(m, at, [[radius * 0.37, f], [radius * 0.62, f + tall * 0.1], [radius * 0.85, tall * 0.42], [radius * 0.96, tall * 0.72], [radius, tall * 0.985], [radius * 0.985, tall], [radius * 0.965, tall * 0.985]], 30);
  spun(m, at, [[radius * 0.965, tall * 0.985], [radius * 0.92, tall * 0.7], [radius * 0.78, f + tall * 0.3], [radius * 0.5, f + tall * 0.12], [0.0008, f + tall * 0.08]], 30);
}

/** Footed dish: a shallow bowl on a turned stem. */
export function compote(b: ElementBuilder, at: Vec3, radius: number, tall: number, finish: string) {
  const m = decor(b, finish);
  spun(m, at, [[radius * 0.52, 0], [radius * 0.52, 0.004], [radius * 0.4, 0.01], [radius * 0.17, tall * 0.2], [radius * 0.13, tall * 0.42], [radius * 0.2, tall * 0.56]], 22);
  spun(m, at, [[radius * 0.18, tall * 0.55], [radius * 0.6, tall * 0.64], [radius * 0.93, tall * 0.84], [radius, tall * 0.98], [radius * 0.985, tall], [radius * 0.96, tall * 0.985]], 30);
  spun(m, at, [[radius * 0.96, tall * 0.985], [radius * 0.85, tall * 0.85], [radius * 0.5, tall * 0.72], [0.0008, tall * 0.69]], 30);
}

/** Box with a lid that sits on it with a thin dark line, and a small knob. */
export function lidded(b: ElementBuilder, [x, y, z]: Vec3, wide: number, tall: number, deep: number, finish: string, knob: string, yaw = 0) {
  const m = b.part(`decor-${finish}`, finish, SMALL).placed(turned([x, y, z], "y", yaw));
  const [w, d] = [wide / 2, deep / 2];
  const lid = Math.min(0.03, tall * 0.34);
  const options = { step: 0.12, bevel: 0.0014, grain: "x" as const };
  m.box([-w, 0, -d], [w, tall - lid - 0.0016, d], { ...options, skip: ["-y"] });
  // The rim inside, which the lid sits on.
  m.box([-w + 0.003, tall - lid - 0.002, -d + 0.003], [w - 0.003, tall - lid + 0.001, d - 0.003], { step: 0.3, bevel: 0, skip: ["-y", "+y"] });
  // No corner of its grid is under the knob: the shadow there would spread over the whole lid.
  m.box([-w - 0.0006, tall - lid, -d - 0.0006], [w + 0.0006, tall, d + 0.0006], { ...options, step: 0.5 });
  spun(decor(b, knob), [x, y + tall, z], [[0.0045, -0.0004], [0.0036, 0.003], [0.0068, 0.0078], [0.0062, 0.0125], [0.0008, 0.0138]], 12);
}

/** Smooth stone, wider than it is high. */
export function pebble(m: MeshBuilder, [x, y, z]: Vec3, [rx, ry, rz]: Vec3, yaw: number) {
  const local = m.placed(turned([x, y + ry, z], "y", yaw));
  // More rows than columns need: stones are seen from the side.
  const [columns, rows] = [18, 12];
  local.surface(columns, rows, (u, v) => {
    const angle = u * Math.PI * 2;
    // A hair short of the poles, so that every corner has a direction.
    const up = (Math.min(0.99999, Math.max(0.00001, v)) - 0.5) * Math.PI;
    // Rounder at its rim than an egg, and a little lopsided, as stones from a river are.
    const out = Math.cos(up) ** 0.7 * (1 + 0.05 * Math.sin(angle * 2 + rx * 90));
    return [Math.cos(angle) * rx * out, Math.sign(up) * Math.abs(Math.sin(up)) ** 1.15 * ry, -Math.sin(angle) * rz * out];
  }, [rx * 6, ry * 4]);
}

/** Three flat stones on top of each other, all from one river. */
export function cairn(b: ElementBuilder, [x, y, z]: Vec3, wide: number, finish: string) {
  const r = wide / 2;
  const m = decor(b, finish);
  pebble(m, [x, y - 0.001, z], [r, r * 0.33, r * 0.76], 12);
  pebble(m, [x + r * 0.1, y + r * 0.63, z], [r * 0.68, r * 0.25, r * 0.55], -24);
  pebble(m, [x - r * 0.04, y + r * 1.1, z], [r * 0.38, r * 0.2, r * 0.33], 40);
}

/** A bar tied into a knot, lying on two of its bends. */
export function knot(b: ElementBuilder, [x, y, z]: Vec3, size: number, finish: string, yaw: number) {
  const bar = size * 0.132;
  const loop = size * 0.5 - bar;
  const steps = size > 0.12 ? 60 : 48;
  const path = Array.from({ length: steps }, (_, i): Vec3 => {
    const t = (i / steps) * Math.PI * 2;
    const r = (loop * (2.2 + Math.cos(3 * t))) / 3.2;
    return [Math.cos(2 * t) * r, Math.sin(3 * t) * loop * 0.46, Math.sin(2 * t) * r];
  });
  // Stood up on two of its three loops.
  const angle = (-30 * Math.PI) / 180;
  const upright = path.map(([px, py, pz]): Vec3 => [px * Math.cos(angle) - pz * Math.sin(angle), px * Math.sin(angle) + pz * Math.cos(angle), py]);
  const low = Math.min(...upright.map(([, py]) => py)) - bar;
  decor(b, finish).placed(turned([x, y - low - 0.0006, z], "y", yaw)).tube(upright, bar, { segments: size > 0.12 ? 11 : 9, closed: true });
}

/** Ring standing on a small block. */
export function ring(b: ElementBuilder, [x, y, z]: Vec3, size: number, finish: string, base: string, yaw: number) {
  const [block, bar] = [0.024, size * 0.085];
  const r = size / 2 - bar;
  const path = Array.from({ length: 30 }, (_, i): Vec3 => [Math.cos((i / 30) * Math.PI * 2) * r, block + size / 2 - 0.004 + Math.sin((i / 30) * Math.PI * 2) * r, 0]);
  decor(b, finish).placed(turned([x, y, z], "y", yaw)).tube(path, bar, { segments: 11, closed: true });
  decor(b, base).placed(turned([x, y, z], "y", yaw)).box([-size * 0.2, 0, -0.028], [size * 0.2, block, 0.028], { step: 0.1, skip: ["-y"] });
}

/** Taper candle on a turned holder. */
export function candle(b: ElementBuilder, at: Vec3, holder: number, wax: number, finish: string) {
  const m = decor(b, finish);
  spun(m, at, [[0.038, 0], [0.0385, 0.003], [0.036, 0.006], [0.02, 0.0095], [0.0075, 0.016], [0.0055, holder * 0.3], [0.0055, holder - 0.034], [0.0085, holder - 0.026], [0.0145, holder - 0.018], [0.015, holder]], 20);
  spun(m, at, [[0.015, holder], [0.0118, holder], [0.0112, holder - 0.004]], 20);
  const top = holder + wax;
  spun(decor(b, "wax"), at, [[0.0109, holder - 0.004], [0.0106, holder + wax * 0.5], [0.0092, top - 0.012], [0.007, top - 0.004], [0.0008, top - 0.002]], 14);
  m.cylinder([at[0], at[1] + top - 0.003, at[2]], 0.0008, 0.011, { segments: 5, step: 1, caps: false });
}

/** Framed picture that leans on the back of a shelf. Returns how far its foot is from there. */
export function frame(b: ElementBuilder, x: number, y: number, back: number, wide: number, tall: number, finish: string, art: string) {
  const lean = 9;
  const foot = back + Math.sin((lean * Math.PI) / 180) * tall + 0.0165;
  const at = turned([x, y + 0.0002, foot - 0.016], "x", -lean);
  const m = b.part(`decor-${finish}`, finish, SMALL).placed(at);
  const [w, bar, deep] = [wide / 2, 0.011, 0.016];
  const options = { step: 0.2, bevel: 0.001 };
  m.box([-w, 0, 0], [-w + bar, tall, deep], { ...options, grain: "y" });
  m.box([w - bar, 0, 0], [w, tall, deep], { ...options, grain: "y" });
  m.box([-w + bar, 0, 0], [w - bar, bar, deep], { ...options, grain: "x", skip: ["-x", "+x"] });
  m.box([-w + bar, tall - bar, 0], [w - bar, tall, deep], { ...options, grain: "x", skip: ["-x", "+x"] });
  const mat = Math.min(wide, tall) * 0.17;
  const [iw, ih] = [wide - bar * 2, tall - bar * 2];
  b.part("mats", "paper", { cellSize: 0.3 })
    .placed(at)
    .quad([-iw / 2, bar, deep - 0.007], [iw, 0, 0], [0, ih, 0], { step: 0.2, holes: [{ u0: mat, u1: iw - mat, v0: mat * 1.1, v1: ih - mat }] });
  b.part(`decor-${art}`, art, { cellSize: 0.3 })
    .placed(at)
    .quad([-iw / 2 + mat - 0.002, bar + mat * 1.1 - 0.002, deep - 0.0085], [iw - mat * 2 + 0.004, 0, 0], [0, ih - mat * 2.1 + 0.004, 0], { step: 0.2, fitTexture: true });
  return foot - back;
}

/** Stone that keeps a row of books from falling over: a quarter disc or a block. `side` is where the books are. */
export function bookend(b: ElementBuilder, [x, y, z]: Vec3, size: number, side: 1 | -1, finish: string, block = false) {
  const steps = 9;
  const outline = block
    ? [[size * 0.36, 0], [size * 0.36, size * 0.92], [0, size * 0.92]].map(([px, py]): [number, number] => [px, py])
    : Array.from({ length: steps + 1 }, (_, i): [number, number] => {
        const angle = (i / steps) * (Math.PI / 2);
        return [Math.cos(angle) * size * 0.82, Math.sin(angle) * size];
      });
  // Counter-clockwise from the corner at the books.
  const shape: Array<[number, number]> = side < 0 ? [[0, 0], ...outline] : [[0, 0], ...outline.map(([px, py]): [number, number] => [-px, py]).reverse()];
  decor(b, finish).placed(turned([x, y + 0.0003, z], "y", 0)).slab(shape, -0.045, 0.045, { bevel: 0.0014, back: true });
}
/** How much of a shelf it takes, as a share of its size. */
export const bookendWidth = (block: boolean) => (block ? 0.36 : 0.82);

/** Trailing plant in a pot: stems over the rim, a leaf at every bend. */
export function trailing(b: ElementBuilder, random: () => number, at: Vec3, radius: number, tall: number, pot: string, reach: { front: number; drop: number }) {
  const [x, y, z] = at;
  const m = decor(b, pot);
  spun(m, at, [[radius * 0.72, 0], [radius * 0.75, 0.003], [radius * 0.94, tall * 0.55], [radius, tall * 0.97], [radius * 0.985, tall], [radius * 0.93, tall - 0.002]], 24);
  spun(m, at, [[radius * 0.93, tall - 0.002], [radius * 0.9, tall * 0.8]], 24);
  spun(dark(b), at, [[radius * 0.91, tall * 0.82], [radius * 0.5, tall * 0.86], [0.0008, tall * 0.87]], 12);
  const leaves = b.part("leaves", "leaf", { cellSize: 0.12, twoSided: true });
  const count = 9;
  for (let k = 0; k < count; k += 1) {
    // Most of them hang where the light is.
    const angle = ((k + 0.5) / count) * Math.PI * 1.7 - Math.PI * 0.35 + (random() - 0.5) * 0.4;
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const long = 0.6 + random() * 0.6;
    const over = dz > 0.5 && reach.drop > 0;
    const out = radius * (1.1 + random() * 0.35);
    // Those in front go past the edge of the shelf before they drop.
    const [ex, ez] = over ? [dx * radius * 1.7, reach.front + 0.014 + random() * 0.01] : [dx * out, dz * out];
    const down = over ? -reach.drop * long : -tall * 0.35 * random();
    const path = roundCorners(
      [
        [x + dx * radius * 0.3, y + tall * 0.84, z + dz * radius * 0.3],
        [x + dx * radius * 0.7, y + tall * 1.35, z + dz * radius * 0.7],
        [x + ex, y + tall * (over ? 1.12 : 1.02), z + ez],
        [x + ex * 1.05, y + tall * 0.9 + down, z + ez + (over ? 0.003 : dz * out * 0.02)],
      ],
      0.03,
      3,
    );
    leaves.tube(path, 0.0011, { segments: 4, caps: false });
    // In front of the shelf they all face the room, where it is light and nothing is in their way.
    const ahead = () => Math.PI / 2 + (random() < 0.5 ? -1 : 1) * (0.25 + random() * 0.85);
    path.forEach((p, i) => {
      if (i === 0) return;
      const turn = over && p[2] - z > reach.front - 0.045 ? ahead() : angle + (i % 2 === 0 ? 0.9 : -0.9) + (random() - 0.5) * 0.5;
      leaf(leaves, p, turn, i < 5 ? 0.35 : -0.75 - random() * 0.3, 0.03 + random() * 0.014);
    });
    if (!over) continue;
    // The last, hanging stretch is long and has leaves of its own.
    const [a, c] = [path[path.length - 2], path[path.length - 1]];
    for (let i = 1; i <= 3; i += 1) {
      const t = i / 4;
      leaf(leaves, [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t], ahead(), -0.8 - random() * 0.3, 0.032 + random() * 0.012);
    }
  }
}

/** Heart-shaped leaf, folded a little along its middle. `lift` tells how it points up or down. */
function leaf(m: MeshBuilder, from: Vec3, turn: number, lift: number, long: number) {
  const ahead: Vec3 = [Math.cos(turn) * Math.cos(lift), Math.sin(lift), Math.sin(turn) * Math.cos(lift)];
  const side: Vec3 = [-Math.sin(turn), 0, Math.cos(turn)];
  const up: Vec3 = [-Math.cos(turn) * Math.sin(lift), Math.cos(lift), -Math.sin(turn) * Math.sin(lift)];
  const at = (a: number, s: number, h: number): Vec3 => [0, 1, 2].map((k) => from[k] + (ahead[k] * a + side[k] * s + up[k] * h) * long) as Vec3;
  const shape: Vec3[] = [at(0.12, 0, 0), at(0.5, 0, -0.03), at(1, 0, -0.16), at(0, 0.24, 0.08), at(0.32, 0.4, 0.09), at(0.72, 0.22, 0), at(0, -0.24, 0.08), at(0.32, -0.4, 0.09), at(0.72, -0.22, 0)];
  const lean = (s: number): Vec3 => {
    const n = [0, 1, 2].map((k) => up[k] - side[k] * s) as Vec3;
    const l = Math.hypot(...n);
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const ids = shape.map((p, i) => m.vertex(p, lean(i < 3 ? 0 : i < 6 ? 0.3 : -0.3), 0, 0));
  for (const [a, c, d] of [[0, 3, 4], [0, 4, 1], [1, 4, 5], [1, 5, 2]]) m.triangle(ids[a], ids[c], ids[d]);
  for (const [a, c, d] of [[0, 7, 6], [0, 1, 7], [1, 8, 7], [1, 2, 8]]) m.triangle(ids[a], ids[c], ids[d]);
}
