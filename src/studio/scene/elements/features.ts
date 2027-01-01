/** Fireplaces, feature walls, art, screens, stairs and plinths. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { getFinish, rowsOf } from "../finishes";
import { wallHeight } from "../frames";
import { gridLines, toWorld, turned, type MeshBuilder } from "../meshBuilder";
import { capProfile, frameProfile, runProfile, within, type Edges, type Lie, type Profile, type ProfilePoint, type Side } from "../moulding";
import { ceilingOver, choice, count, LENS, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";

/** Small parts: too thin to throw a shadow that the light calculation could show. */
const SMALL = { cellSize: 0.3, occludes: false } as const;
const UPRIGHTS: readonly Side[] = ["left", "right"];

/** Around the middle of a picture. */
const around = (width: number, height: number): Edges => ({ x0: -width / 2, x1: width / 2, y0: -height / 2, y1: height / 2 });

/** Canvas on a stretcher. The picture goes on around its edges. */
function canvas(builder: MeshBuilder, { x0, x1, y0, y1 }: Edges, back: number, front: number) {
  const soft = 0.002;
  const [w, h] = [x1 - x0, y1 - y0];
  builder.quad([x0 + soft, y0 + soft, front], [w - soft * 2, 0, 0], [0, h - soft * 2, 0], { step: 0.04, fitTexture: true });
  const sides: Array<[from: [number, number], to: [number, number], normal: Vec3]> = [
    [[0, 0], [1, 0], [0, -1, 0]],
    [[1, 0], [1, 1], [1, 0, 0]],
    [[1, 1], [0, 1], [0, 1, 0]],
    [[0, 1], [0, 0], [-1, 0, 0]],
  ];
  for (const [from, to, normal] of sides) {
    const parts = Math.max(1, Math.round(Math.hypot((to[0] - from[0]) * w, (to[1] - from[1]) * h) / 0.2));
    const rows = Array.from({ length: parts + 1 }, (_, i) => {
      const [u, v] = [from[0] + ((to[0] - from[0]) * i) / parts, from[1] + ((to[1] - from[1]) * i) / parts];
      const at = (inset: number, z: number): Vec3 => [x0 + inset + (w - inset * 2) * u, y0 + inset + (h - inset * 2) * v, z];
      const low = builder.vertex(at(0, back), normal, u, v);
      builder.vertex(at(0, front - soft), normal, u, v);
      builder.vertex(at(soft, front), [0, 0, 1], u, v);
      return low;
    });
    for (let i = 0; i < parts; i += 1) {
      for (const k of [0, 1]) {
        const [a, b] = [rows[i] + k, rows[i + 1] + k];
        builder.triangle(a, b, b + 1);
        builder.triangle(a, b + 1, a + 1);
      }
    }
  }
}

const artElement: ElementDefinition = {
  kind: "art",
  label: "Artwork",
  group: "Features",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(36),
  params: [
    length("width", "Width", feet(4), 0.2, 4),
    length("height", "Height", feet(5), 0.2, 3),
    length("offset", "Off the wall", 0, 0, 1),
    toggle("frame", "Frame", true),
    choice("mounting", "Framed as", 0, [
      { value: 0, label: "Canvas" },
      { value: 1, label: "Paper with mat" },
    ]),
  ],
  finishes: [
    { key: "art", label: "Artwork", uses: ["art"], default: "art-horizon" },
    { key: "frame", label: "Frame", uses: ["metal", "cabinet"], default: "metal-black" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const random = seededRandom(b.element.id);
    // Nothing on a wall hangs perfectly straight, and larger things are hung with more care.
    const level = turned([0, h / 2, 0], "z", ((random() - 0.5) * 0.36) / Math.max(1, w));
    const all = around(w, h);
    const picture = b.part("canvas", "art", { cellSize: 0.1 }).placed(level);
    if (!b.p("frame")) {
      canvas(picture, all, 0.004, 0.032);
      return;
    }
    const paper = b.p("mounting") === 1;
    const [face, back, front, inside] = paper ? [0.015, 0.006, 0.034, 0.018] : [0.013, 0.006, 0.045, 0.014];
    const gap = 0.008;
    const frame = b.part("frame", "frame", { cellSize: 0.2 }).placed(level);
    // Around the back it steps in: a thin shadow all around, and what the picture hangs on.
    const profile: Profile = [[0.02, 0], [0.02, back], [0, back], [0, front], [face, front], [face, inside - (paper ? 0.001 : 0)]];
    // A canvas floats in its frame: they meet only at the bottom of the gap between them.
    frameProfile(frame, all, paper ? profile : [...profile, [face + gap + 0.001, inside]], { step: 0.25, soft: 0.0012, random });
    if (!paper) {
      canvas(picture, within(all, face + gap), inside - 0.001, 0.04);
      return;
    }
    const mat = Math.min(0.11, Math.min(w, h) * 0.16);
    const board = b.part("mat", "paper", { cellSize: 0.2 }).placed(level);
    const window = within(all, face + mat);
    // The cut edge of the board is slanted, and catches the light.
    frameProfile(board, within(all, face), [[0, inside], [mat, inside], [mat + 0.0025, inside - 0.0025]], { step: 0.12 });
    picture.quad([window.x0, window.y0, inside - 0.0025], [window.x1 - window.x0, 0, 0], [0, window.y1 - window.y0, 0], { step: 0.05, fitTexture: true });
    const glass = within(all, face - 0.0005);
    const corner = (x: number, y: number): Vec3 => {
      const [u, v, z] = [level.x, level.y, front - 0.006];
      return toWorld(b.frame, [u[0] * x + v[0] * y, h / 2 + u[1] * x + v[1] * y, z]);
    };
    b.panes.push({
      id: `${b.element.id}/glass`,
      ownerId: b.element.id,
      kind: "glass",
      corners: [corner(glass.x0, glass.y0), corner(glass.x1, glass.y0), corner(glass.x1, glass.y1), corner(glass.x0, glass.y1)],
      ...(b.element.wall ? { hideBehind: b.element.wall } : {}),
    });
  },
};

/** Sizes that slabs of stone and sheets of veneer come in, and how much their edges are eased. Other facings are laid or plastered in one go. */
function piecesOf(id: string): { width: number; height: number; ease: number } | null {
  const { uses } = getFinish(id);
  if (uses.includes("counter") && !rowsOf(id)) return { width: 1.55, height: 3.05, ease: 0.002 };
  if (uses.includes("cabinet") && id !== "wood-slat") return { width: 1.25, height: 3.05, ease: 0.0025 };
  return null;
}

/** One flat piece facing +z with slanted edges: where two meet, that makes the joint. */
function facing(builder: MeshBuilder, edges: Edges, z: number, ease: number, step: number) {
  const flat = within(edges, ease - 0.0002);
  // The pattern goes on from piece to piece, as in slabs cut one after the other.
  builder.quad([flat.x0, flat.y0, z], [flat.x1 - flat.x0, 0, 0], [0, flat.y1 - flat.y0, 0], { step, uv: [flat.x0 + 7, flat.y0] });
  frameProfile(builder, edges, [[0, z - ease], [ease, z]], { step: 0.2 });
}

/** Evenly divided, in parts no larger than `most`. */
function divided(from: number, to: number, most: number): Array<[number, number]> {
  const parts = Math.max(1, Math.ceil((to - from) / most - 1e-6));
  return Array.from({ length: parts }, (_, i) => [from + ((to - from) * i) / parts, from + ((to - from) * (i + 1)) / parts]);
}

/** Points and triangles of a ball, for the upper half of stones: 13 corners. */
const STONE = (() => {
  const points: Vec3[] = [];
  const index = new Map<string, number>();
  const at = (p: Vec3) => {
    const l = Math.hypot(...p);
    const q = p.map((value) => value / l) as Vec3;
    const key = q.map((value) => Math.round(value * 100)).join();
    if (!index.has(key)) index.set(key, points.push(q) - 1);
    return index.get(key)!;
  };
  const triangles: Array<[number, number, number]> = [];
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const [a, b, c]: Vec3[] = sx * sz > 0 ? [[sx, 0, 0], [0, 1, 0], [0, 0, sz]] : [[0, 0, sz], [0, 1, 0], [sx, 0, 0]];
      const between = (p: Vec3, q: Vec3) => at([p[0] + q[0], p[1] + q[1], p[2] + q[2]]);
      const [ab, bc, ca] = [between(a, b), between(b, c), between(c, a)];
      triangles.push([at(a), ab, ca], [ab, at(b), bc], [ca, bc, at(c)], [ab, bc, ca]);
    }
  }
  return { points, triangles };
})();

/** A stone that lies half in its bed. */
function stone(builder: MeshBuilder, at: Vec3, size: number, random: () => number) {
  const turn = random() * Math.PI * 2;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const radii = [size * (0.45 + random() * 0.18), size * (0.28 + random() * 0.14), size * (0.34 + random() * 0.12)];
  const corners = STONE.points.map((p) => {
    const lump = 0.9 + random() * 0.2;
    const [x, y, z] = p.map((value, k) => value * radii[k] * lump);
    const n = p.map((value, k) => value / radii[k]);
    const l = Math.hypot(...n);
    return builder.vertex([at[0] + x * c + z * s, at[1] + y, at[2] - x * s + z * c], [(n[0] * c + n[2] * s) / l, n[1] / l, (-n[0] * s + n[2] * c) / l], x, z + y);
  });
  for (const [p, q, r] of STONE.triangles) builder.triangle(corners[p], corners[q], corners[r]);
}

/** Broken glass poured level: a crust of flat facets. */
function shards(builder: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number, pitch: number, random: () => number) {
  const [columns, rows] = [x1 - x0, z1 - z0].map((size) => Math.max(1, Math.round(size / pitch)));
  const points = Array.from({ length: rows + 1 }, (_, j) =>
    Array.from({ length: columns + 1 }, (_, i): Vec3 => {
      const edge = i === 0 || j === 0 || i === columns || j === rows;
      const off = () => (edge ? 0 : (random() - 0.5) * 0.7);
      return [x0 + ((x1 - x0) * (i + off())) / columns, y + (edge ? 0 : random() * 0.009), z1 - ((z1 - z0) * (j + off())) / rows];
    }),
  );
  const facet = (...corners: [Vec3, Vec3, Vec3]) => {
    const [a, b, c] = corners;
    const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n);
    const [p, q, r] = corners.map((corner) => builder.vertex(corner, [n[0] / l, n[1] / l, n[2] / l], corner[0], corner[2]));
    builder.triangle(p, q, r);
  };
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < columns; i += 1) {
      const [a, b, c, d] = [points[j][i], points[j][i + 1], points[j + 1][i + 1], points[j + 1][i]];
      if (random() < 0.5) {
        facet(a, b, c);
        facet(a, c, d);
      } else {
        facet(a, b, d);
        facet(b, c, d);
      }
    }
  }
}

/** Stones strewn over a strip, none too close to another. */
function strew(builder: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number, pitch: number, random: () => number) {
  const many = Math.max(3, Math.round(((x1 - x0) * (z1 - z0)) / pitch ** 2));
  const edge = Math.min(pitch * 0.45, (z1 - z0) / 2.2);
  const lain: Array<[number, number]> = [];
  for (let tries = 0; lain.length < many && tries < many * 12; tries += 1) {
    const [x, z] = [x0 + edge + random() * (x1 - x0 - edge * 2), z0 + edge + random() * (z1 - z0 - edge * 2)];
    if (lain.some(([a, b]) => Math.hypot(a - x, b - z) < pitch * 0.72)) continue;
    lain.push([x, z]);
    // Smaller at the edge, or it would stick out through the steel.
    const room = Math.min(x - x0, x1 - x, z - z0, z1 - z);
    stone(builder, [x, y, z], Math.min(pitch * (1 + random() * 0.45), room * 1.42), random);
  }
}

/** One log: ridges of bark along it, a bend or two, and broken ends. */
function log(builder: MeshBuilder, from: Vec3, to: Vec3, radius: number, random: () => number) {
  const way = from.map((value, k) => to[k] - value);
  const long = Math.hypot(...way);
  const axis = way.map((value) => value / long) as Vec3;
  const flat = Math.hypot(axis[0], axis[2]);
  // Level and square to the log, then square to both.
  const side: Vec3 = [axis[2] / flat, 0, -axis[0] / flat];
  const up: Vec3 = [axis[1] * side[2] - axis[2] * side[1], axis[2] * side[0] - axis[0] * side[2], axis[0] * side[1] - axis[1] * side[0]];
  const [around, rings] = [10, Math.max(4, Math.round(long / 0.075))];
  const ridges = Array.from({ length: around }, () => 0.9 + random() * 0.2);
  const spine = Array.from({ length: rings + 1 }, () => [(random() - 0.5) * radius * 0.3, (random() - 0.5) * radius * 0.3, 0.88 + random() * 0.24]);
  const shape = Array.from({ length: rings + 1 }, () => ridges.map((ridge) => ridge * (0.94 + random() * 0.12)));
  const at = (k: number, i: number): Vec3 => {
    const angle = (k / around) * Math.PI * 2;
    const r = radius * spine[i][2] * shape[i][k % around];
    const [c, s] = [Math.cos(angle) * r + spine[i][0], Math.sin(angle) * r + spine[i][1]];
    return [0, 1, 2].map((n) => from[n] + (way[n] * i) / rings + side[n] * c + up[n] * s) as Vec3;
  };
  builder.surface(around, rings, (u, v) => at(Math.round(u * around), Math.round(v * rings)), [radius * 6, long]);
  for (const end of [0, rings]) {
    const n = axis.map((value) => (end === 0 ? -value : value)) as Vec3;
    const middle = builder.vertex([0, 1, 2].map((k) => from[k] + (way[k] * end) / rings + side[k] * spine[end][0] + up[k] * spine[end][1]) as Vec3, n, 0, 0);
    const rim = Array.from({ length: around + 1 }, (_, k) => {
      const angle = (k / around) * Math.PI * 2;
      return builder.vertex(at(k, end), n, Math.cos(angle) * radius, Math.sin(angle) * radius);
    });
    for (let k = 0; k < around; k += 1) builder.triangle(middle, rim[end === 0 ? k + 1 : k], rim[end === 0 ? k : k + 1]);
  }
}

/** Ceramic logs behind and before the burner; none crosses the flame. */
function logs(builder: MeshBuilder, x0: number, x1: number, y: number, z: number, reach: number, random: () => number) {
  const groups = Math.max(1, Math.round((x1 - x0) / 0.6));
  const wide = (x1 - x0) / groups;
  for (let i = 0; i < groups; i += 1) {
    const at = (share: number) => x0 + wide * (i + share);
    const skew = () => (random() - 0.5) * reach * 0.35;
    const thick = 0.027 + random() * 0.006;
    const back = z - reach;
    log(builder, [at(0.06), y + thick * 0.85, back + skew()], [at(0.8 + random() * 0.12), y + thick * 0.85, back + skew()], thick, random);
    // A thinner one lies across the first, away from the fire.
    log(builder, [at(0.42), y + thick * 2.35, back - reach * 0.1], [at(0.99), y + 0.018, back - reach * 0.22 + skew() * 0.4], 0.016, random);
    const low = 0.015 + random() * 0.005;
    log(builder, [at(0.3 + random() * 0.1), y + low * 0.8, z + reach + skew()], [at(0.72 + random() * 0.15), y + low * 0.8, z + reach + skew() * 0.6], low, random);
  }
}

/** Steel around the burner and what lies beside it. The slot of the flame runs along the middle at `y` + 0.03. */
function burner(b: ElementBuilder, half: number, y: number, z: number, reach: number) {
  const random = seededRandom(b.element.id);
  const steel = b.part("firebox", "firebox-steel");
  // Seen from above: up is to the front of the profile.
  const above = steel.placed(turned([0, y, z], "x", -90));
  const tray = around((half + 0.055) * 2, reach * 2);
  frameProfile(above, tray, [[0, 0], [0, 0.02], [0.003, 0.02], [0.003, 0.004]], { step: 0.4, soft: 0.0008 });
  const channel = around((half + 0.006) * 2, 0.026);
  frameProfile(above, channel, [[0, 0.004], [0, 0.0305], [0.0035, 0.0305], [0.0035, 0.0185]], { step: 0.4, soft: 0.0008 });
  steel.quad([-half - 0.004, y + 0.0186, z + 0.0115], [half * 2 + 0.008, 0, 0], [0, 0, -0.023], { step: 0.2 });

  const media = b.p("media");
  const [x0, x1] = [tray.x0 + 0.003, tray.x1 - 0.003];
  const strips = [
    [z + 0.013, z + reach - 0.003],
    [z - reach + 0.003, z - 0.013],
  ];
  const area = strips.reduce((sum, [from, to]) => sum + (to - from) * (x1 - x0), 0);
  if (media === 0) {
    const glass = b.part("media", "fire-glass", { cellSize: 0.2, occludes: false });
    for (const [from, to] of strips) shards(glass, x0, x1, from, to, y + 0.012, Math.max(0.016, Math.sqrt(area / 520)), random);
    return;
  }
  const stones = b.part("media", "fire-stone", { cellSize: 0.2, occludes: false });
  const pitch = Math.max(0.028, Math.sqrt(area / 200));
  for (const [from, to] of strips) {
    steel.quad([x0, y + 0.011, to], [x1 - x0, 0, 0], [0, 0, from - to], { step: 0.2 });
    strew(stones, x0, x1, from, to, y + 0.0105, pitch, random);
  }
  if (media === 2) logs(b.part("logs", "ceramic-log", { cellSize: 0.15 }), x0 + 0.02, x1 - 0.02, y + 0.016, z, reach * 0.62, random);
}

const fireplaceElement: ElementDefinition = {
  kind: "fireplace",
  label: "Fireplace",
  group: "Features",
  mount: "wall",
  params: [
    length("width", "Width", feet(8), 1.2, 6),
    length("height", "Height", feet(12), 1, 4.5),
    length("depth", "Depth", 0.36, 0.2, 0.9),
    length("openingWidth", "Firebox width", inches(54), 0.5, 3.5),
    length("openingHeight", "Firebox height", 0.46, 0.3, 1.2),
    length("hearth", "Hearth height", 0.36, 0, 0.6),
    choice("media", "Fire bed", 0, [
      { value: 0, label: "Crushed glass" },
      { value: 1, label: "Stones" },
      { value: 2, label: "Ceramic logs" },
    ]),
  ],
  finishes: [
    { key: "surround", label: "Surround", uses: ["wall", "counter", "cabinet"], default: "limestone" },
    { key: "hearth", label: "Hearth", uses: ["counter"], default: "stone-black" },
    { key: "trim", label: "Firebox frame", uses: ["metal"], default: "metal-black" },
  ],
  size: (p, room) => ({ width: p.width, height: Math.min(p.height, wallHeight(room)), depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const h = Math.min(b.p("height"), wallHeight(b.room));
    const d = b.p("depth");
    const x = w / 2;
    const ow = Math.min(b.p("openingWidth"), w - 0.3) / 2;
    const y0 = b.p("hearth") + 0.06;
    const y1 = Math.min(y0 + b.p("openingHeight"), h - 0.2);
    const open: Edges = { x0: -ow, x1: ow, y0, y1 };
    const face = b.part("surround", "surround", { cellSize: 0.12 });
    // As fine as the walls.
    const step = 0.055;
    const pieces = piecesOf(b.finish("surround"));
    const ease = pieces?.ease ?? 0.002;
    // The stone above stands on the hearth, on corners of its own: those below lie in the dark.
    const foot = b.p("hearth") > 0.08 ? b.p("hearth") + 0.0005 : 0;
    if (pieces) {
      // Beside and below the opening, then slabs up to the top.
      facing(face, { x0: -x, x1: -ow, y0: foot, y1 }, d, ease, step);
      facing(face, { x0: ow, x1: x, y0: foot, y1 }, d, ease, step);
      facing(face, { x0: -ow, x1: ow, y0: foot, y1: y0 }, d, ease, step);
      for (const [from, to] of divided(-x, x, pieces.width)) {
        for (const [low, high] of divided(y1, h, pieces.height)) facing(face, { x0: from, x1: to, y0: low, y1: high }, d, ease, step);
        if (foot) facing(face, { x0: from, x1: to, y0: 0, y1: foot }, d, ease, step);
      }
    } else {
      const half = x - ease;
      const hole = { u0: half - ow - ease, u1: half + ow + ease, v0: y0 - ease - foot, v1: y1 + ease - foot };
      face.quad([-half, foot, d], [half * 2, 0, 0], [0, h - foot, 0], { step, holes: [hole], uv: [0, foot] });
      if (foot) face.quad([-half, 0, d], [half * 2, 0, 0], [0, foot, 0], { step });
      frameProfile(face, { x0: -x, x1: x, y0: 0, y1: h }, [[0, d - ease], [ease, d]], { sides: UPRIGHTS, step: 0.2 });
      frameProfile(face, within(open, -ease), [[0, d], [ease, d - ease]], { step: 0.2 });
    }
    face.quad([x, 0, d - ease], [0, 0, ease - d], [0, h, 0], { step });
    face.quad([-x, 0, 0], [0, 0, d - ease], [0, h, 0], { step });
    if (h < wallHeight(b.room) - 0.01) face.quad([-x, h, d - (pieces ? ease : 0)], [w, 0, 0], [0, 0, (pieces ? ease : 0) - d], { step });

    // The stone goes on around the edge of the opening, up to a slim steel frame.
    const set = d - 0.03;
    frameProfile(face, open, [[0, d - ease], [0, set - 0.002]], { step: 0.1 });
    frameProfile(b.part("trim", "trim", { cellSize: 0.2 }), open, [[-0.001, set], [0.011, set], [0.011, set - 0.03]], { step: 0.25, soft: 0.0012 });

    // Steel panels inside: flutes at the back, flat ones around.
    const box = b.part("firebox", "firebox-steel", { cellSize: 0.12 });
    const back = 0.02;
    const { x0: bx0, x1: bx1, y0: by0, y1: by1 } = within(open, 0.003);
    const [bw, bh, deep] = [bx1 - bx0, by1 - by0, set - back];
    box.quad([bx0, by0, set], [bw, 0, 0], [0, 0, -deep], { step: 0.12 });
    box.quad([bx0, by1, back], [bw, 0, 0], [0, 0, deep], { step: 0.12 });
    box.quad([bx0, by0, set], [0, 0, -deep], [0, bh, 0], { step: 0.12 });
    box.quad([bx1, by0, back], [0, 0, deep], [0, bh, 0], { step: 0.12 });
    const flutes = Math.min(48, Math.round(bw / 0.034));
    const wave = Array.from({ length: flutes * 4 + 1 }, (_, i): ProfilePoint => [(bw * i) / (flutes * 4), back + 0.005 * Math.abs(Math.sin((i * Math.PI) / 4))]);
    runProfile(box, wave, { start: [bx1, by0, 0], along: [0, 1, 0], inward: [-1, 0, 0], front: [0, 0, 1], length: bh }, { step: 0.16 });

    const middle = d - (d - 0.02) / 2;
    b.slot("burner", "panel", "Burner line", [-ow + 0.12, y0 + 0.03, middle], [ow - 0.12, y0 + 0.03, middle], [0, 1, 0]);
    burner(b, ow - 0.12, y0, middle, Math.min(0.105, middle - back - 0.02, set - 0.035 - middle));

    if (b.p("hearth") > 0.08) {
      const front = d + 0.34;
      const top = b.p("hearth");
      const slab = b.part("hearth", "hearth", { cellSize: 0.12 });
      const [dark, seam] = [b.part("joints", "rubber-black", SMALL), 0.003];
      // Long hearths come in three pieces, cut in line with the firebox.
      const cuts = w > 1.8 && x - ow > 0.2 ? [-x, -ow, ow, x] : [-x, x];
      for (let i = 0; i + 1 < cuts.length; i += 1) {
        const [from, to] = [cuts[i] + (i > 0 ? 0.0006 : 0), cuts[i + 1] - (i + 2 < cuts.length ? 0.0006 : 0)];
        slab.box([from, top - 0.08, d + 0.002], [to, top, front], { step: 0.06, bevel: 0.0022, grain: "x" });
        if (i > 0) dark.box([cuts[i] - 0.0012, top - 0.0796, d + 0.003], [cuts[i] + 0.0012, top - seam, front - 0.0018], { step: 0.4, bevel: 0, skip: ["-x", "+x", "-z"] });
      }
      dark.quad([-x + 0.001, top - seam, d + 0.003], [w - 0.002, 0, 0], [0, 0, -0.004], { step: 0.4 });
      b.slot("hearth", "toe-kick", "Under the hearth", [-x + 0.03, top - 0.08 - LENS, d + 0.12], [x - 0.03, top - 0.08 - LENS, d + 0.12], [0, -1, 0]);
    }
    b.slot("left-reveal", "panel", "Left reveal, wall wash", [-x - LENS, 0.04, 0.05], [-x - LENS, h - 0.04, 0.05], [-1, 0, -0.35]);
    b.slot("right-reveal", "panel", "Right reveal, wall wash", [x + LENS, h - 0.04, 0.05], [x + LENS, 0.04, 0.05], [1, 0, -0.35]);
  },
};

/** Halo slots behind a panel held off the wall, facing outward from each edge. There is none at the top when that meets the ceiling. */
function haloSlots(b: ElementBuilder, name: string, x: number, y0: number, y1: number, z: number, inset: number, full: boolean) {
  const e = inset - LENS;
  const end = full ? y1 : y1 - inset;
  if (!full) b.slot("halo-top", "panel", `${name} halo, top`, [-x + inset, y1 - e, z], [x - inset, y1 - e, z], [0, 1, 0]);
  b.slot("halo-left", "panel", `${name} halo, left`, [-x + e, y0 + inset, z], [-x + e, end, z], [-1, 0, 0]);
  b.slot("halo-right", "panel", `${name} halo, right`, [x - e, end, z], [x - e, y0 + inset, z], [1, 0, 0]);
}

const featurePanelElement: ElementDefinition = {
  kind: "feature-panel",
  label: "Feature wall",
  group: "Features",
  mount: "wall",
  params: [
    length("width", "Width", feet(8), 0.4, 10),
    length("height", "Height", 4, 0.4, 4.5),
    length("thickness", "Thickness", 0.05, 0.02, 0.3),
  ],
  finishes: [{ key: "face", label: "Material", uses: ["wall", "cabinet", "counter"], default: "stone-split" }],
  size: (p, room) => ({ width: p.width, height: Math.min(p.height, wallHeight(room)), depth: p.thickness + 0.03 }),
  build(b) {
    const w = b.p("width");
    const h = Math.min(b.p("height"), wallHeight(b.room));
    const x = w / 2;
    const gap = 0.03;
    const front = gap + b.p("thickness");
    const full = h >= wallHeight(b.room) - 0.01;
    const face = b.part("face", "face", { cellSize: 0.12 });
    const pieces = piecesOf(b.finish("face"));
    const ease = pieces?.ease ?? 0.002;
    if (pieces) {
      for (const [from, to] of divided(-x, x, pieces.width)) {
        for (const [low, high] of divided(0, h, pieces.height)) facing(face, { x0: from, x1: to, y0: low, y1: high }, front, ease, 0.045);
      }
    } else {
      face.quad([-x + ease, 0, front], [w - ease * 2, 0, 0], [0, h - (full ? 0 : ease), 0], { step: 0.045 });
      frameProfile(face, { x0: -x, x1: x, y0: 0, y1: h }, [[0, front - ease], [ease, front]], { sides: full ? UPRIGHTS : ["right", "top", "left"], step: 0.2 });
    }
    const edge = front - ease;
    face.quad([x, 0, edge], [0, 0, gap - edge], [0, h, 0], { step: 0.06 });
    face.quad([-x, 0, gap], [0, 0, edge - gap], [0, h, 0], { step: 0.06 });
    if (!full) face.quad([-x, h, edge], [w, 0, 0], [0, 0, gap - edge], { step: 0.06 });
    // Recessed core that the halo light mounts to.
    b.part("core", "firebox", { cellSize: 0.25 }).box([-x + 0.05, 0, 0], [x - 0.05, h - (full ? 0 : 0.05), gap], { step: 0.3, skip: ["-z", "+z"] });
    const off = front + 0.11;
    const y = Math.min(h + 0.05, ceilingOver(b.room, off) - LENS);
    b.slot("graze", "panel", "Grazer from above", [-x + 0.02, y, off], [x - 0.02, y, off], [0, -1, -0.1]);
    b.slot("floor-graze", "panel", "Grazer from the floor", [-x + 0.02, LENS, front + 0.11], [x - 0.02, LENS, front + 0.11], [0, 1, -0.1]);
    haloSlots(b, "Panel", x, 0, h, gap / 2, 0.05, full);
  },
};

/** Screen sizes by diagonal, 16:9. */
const inch = 0.0254;
const SCREEN_WIDTH = 16 / Math.hypot(16, 9);
const SCREEN_HEIGHT = 9 / Math.hypot(16, 9);
/** A soundbar and the space above it. */
const SOUNDBAR = 0.115;

const displayElement: ElementDefinition = {
  kind: "display",
  label: "TV",
  group: "Features",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(26),
  params: [
    choice("diagonal", "Size", 77, [55, 65, 77, 83, 98].map((value) => ({ value, label: `${value}"` }))),
    length("offset", "Off the wall", 0, 0, 1),
    toggle("soundbar", "Soundbar", false),
  ],
  finishes: [],
  size: (p) => ({ width: p.diagonal * inch * SCREEN_WIDTH, height: p.diagonal * inch * SCREEN_HEIGHT + (p.soundbar ? SOUNDBAR : 0), depth: p.soundbar ? 0.095 : 0.06 }),
  build(b) {
    const diagonal = b.p("diagonal") * inch;
    const x = (diagonal * SCREEN_WIDTH) / 2;
    const y = b.p("soundbar") ? SOUNDBAR : 0;
    const top = y + diagonal * SCREEN_HEIGHT;
    const body = b.part("mount", "metal-black", { cellSize: 0.25 });
    body.box([-x + 0.12, y + 0.12, 0], [x - 0.12, top - 0.12, 0.035], { step: 0.2, skip: ["-z", "+z"] });
    // Thin at the edges; the glass lies a hair behind its metal rim.
    const all: Edges = { x0: -x, x1: x, y0: y, y1: top };
    const rim: Profile = [[0.13, 0.035], [0, 0.039], [0, 0.058], [0.0035, 0.058], [0.0035, 0.0564]];
    frameProfile(body, all, rim, { step: 0.3, soft: 0.0008 });
    const glass = within(all, 0.0032);
    b.part("screen", "screen-off", { cellSize: 0.2 }).quad([glass.x0, glass.y0, 0.0566], [glass.x1 - glass.x0, 0, 0], [0, glass.y1 - glass.y0, 0], { step: 0.12 });
    if (y > 0) {
      const half = Math.min(0.6, x * 0.72);
      body.box([-half, 0, 0.004], [half, 0.062, 0.088], { step: 0.2, bevel: 0.009, grain: "x" });
      body.box([-half * 0.6, 0.012, 0], [half * 0.6, 0.05, 0.0045], { step: 0.4, skip: ["-z", "+z"] });
    }
    const z = 0.018;
    const e = 0.12 - LENS;
    b.slot("halo-top", "panel", "TV bias light, top", [-x + 0.13, top - e, z], [x - 0.13, top - e, z], [0, 1, 0]);
    b.slot("halo-bottom", "panel", "TV bias light, bottom", [x - 0.13, y + e, z], [-x + 0.13, y + e, z], [0, -1, 0]);
    b.slot("halo-left", "panel", "TV bias light, left", [-x + e, y + 0.13, z], [-x + e, top - 0.13, z], [-1, 0, 0]);
    b.slot("halo-right", "panel", "TV bias light, right", [x - e, top - 0.13, z], [x - e, y + 0.13, z], [1, 0, 0]);
  },
};

/** Height at a place along the stair. */
type Line = (x: number) => number;

/** Upright face to +z, or to -z, between two lines. Neighbors with the same lines share their corners. */
function between(builder: MeshBuilder, xs: number[], low: Line, high: Line, z: number, rows: number, facing: 1 | -1 = 1) {
  const columns = xs.map((x) => {
    const [from, to] = [low(x), Math.max(low(x), high(x))];
    const first = builder.vertexCount;
    for (let j = 0; j <= rows; j += 1) builder.vertex([x, from + ((to - from) * j) / rows, z], [0, 0, facing], x, from + ((to - from) * j) / rows);
    return { first, tall: to - from > 1e-5 };
  });
  const triangle = (a: number, b: number, c: number) => (facing > 0 ? builder.triangle(a, b, c) : builder.triangle(a, c, b));
  for (let i = 0; i + 1 < columns.length; i += 1) {
    const [near, far] = [columns[i], columns[i + 1]];
    for (let j = 0; j < rows; j += 1) {
      const [a, b] = [near.first + j, far.first + j];
      if (far.tall) triangle(a, b, b + 1);
      if (near.tall) triangle(a, far.tall ? b + 1 : b, a + 1);
    }
  }
}

// The section of a stair, metres.
const TREAD = 0.036;
const NOSING = 0.026;
/** Treads stick out this far past the side of the stair. */
const RETURN = 0.012;
/** Depth of the flight below the inner corners of its steps, measured straight down. */
const WAIST = 0.16;
/** Below this height the space under the flight is closed: nobody could clean it. */
const TOE = 0.14;
/** The back of the flight, just before the baseboard of the room. */
const BEHIND = 0.0152;
/** The skirting on the wall: how far above the nosings, and above the last tread. */
const SKIRTING = 0.045;
const LANDING = 0.1;
const RAIL_HEIGHT = 0.9;

/** Quarter of a circle in three parts, from one direction to the next, for profiles. */
const quarter = (a: number, b: number, r: number, from: number): ProfilePoint[] =>
  [0, 30, 60, 90].map((degrees) => {
    const angle = ((from + degrees) * Math.PI) / 180;
    return [a - r * Math.cos(angle), b + r * Math.sin(angle)];
  });

const stairElement: ElementDefinition = {
  kind: "stair",
  label: "Stair",
  group: "Features",
  mount: "wall",
  params: [
    count("risers", "Risers", 9, 2, 18),
    length("rise", "Rise", 0.178, 0.12, 0.2),
    length("run", "Tread depth", 0.28, 0.22, 0.36),
    length("width", "Stair width", inches(42), 0.7, 2),
    choice("rail", "Railing", 0, [
      { value: 0, label: "None" },
      { value: 1, label: "Balusters" },
      { value: 2, label: "Glass" },
    ]),
  ],
  finishes: [
    { key: "tread", label: "Treads", uses: ["cabinet", "floor", "counter"], default: "oak-veneer" },
    { key: "riser", label: "Risers", uses: ["cabinet", "wall"], default: "lacquer-white" },
    { key: "rail", label: "Handrail", uses: ["metal", "cabinet"], default: "metal-black" },
  ],
  size: (p, room) => {
    const top = p.risers * p.rise;
    const above = p.rail ? p.rise * 0.5 + RAIL_HEIGHT + 0.08 : LANDING;
    return { width: p.risers * p.run, height: Math.max(top, Math.min(top + above, wallHeight(room))), depth: p.width + RETURN };
  },
  build(b) {
    const risers = b.p("risers");
    const rise = b.p("rise");
    const run = b.p("run");
    const w = b.p("width");
    const start = (-risers * run) / 2;
    const end = start + risers * run;
    const slope = rise / run;
    const random = seededRandom(b.element.id);
    const inner: Line = (x) => slope * (x - start);
    const soffit: Line = (x) => inner(x) - WAIST;
    const toe = Math.min(end, start + (WAIST + TOE) / slope);
    const hangs = toe < end - 0.02;
    const string: Line = (x) => Math.max(0, inner(x) - TREAD);

    const body = b.part("risers", "riser", { cellSize: 0.12 });
    const treads = b.part("treads", "tread", { cellSize: 0.12 });
    const lower = quarter(0.004, -TREAD + 0.004, 0.004, -90);
    const upper = quarter(0.008, -0.008, 0.008, 0);
    const depth = NOSING + run + 0.004;
    const section: Profile = [[NOSING + 0.003, -TREAD], ...lower, ...upper, ...[0.3, 0.53, 0.76, 1].map((share): ProfilePoint => [depth * share, 0])];
    for (let i = 0; i < risers; i += 1) {
      const x0 = start + i * run;
      const top = (i + 1) * rise;
      // Corners right above the tread, or the dark under it creeps up the riser.
      const foot = i === 0 ? 0 : i * rise + 0.002;
      if (i > 0) body.quad([x0, i * rise - 0.003, 0], [0, 0, w], [0, 0.005, 0], { step: 0.05 });
      body.quad([x0, foot, 0], [0, 0, w], [0, top - TREAD - foot, 0], { step: 0.05 });
      // The same beside the end of the tread below, and in the shadow of the one above.
      const shade = top - TREAD - 0.03;
      const xs = gridLines(run, 0.07, [0.006, run - 0.03 / slope, ...(i === 0 ? [TREAD / slope] : []), ...(hangs ? [toe - x0] : [])]).map((line) => x0 + line);
      between(body, hangs ? xs.filter((x) => x < toe + 1e-6) : xs, () => 0, string, w, 2);
      if (hangs) between(body, xs.filter((x) => x > toe - 1e-6), soffit, string, w, 2);
      between(body, xs, string, () => shade, w, 2);
      between(body, xs, (x) => Math.max(string(x), shade), () => top - TREAD, w, 2);
      const lie: Lie = { start: [x0 - NOSING, top, 0], along: [0, 0, 1], inward: [1, 0, 0], front: [0, 1, 0], length: w + RETURN };
      runProfile(treads, section, lie, { step: 0.055, uv: [random() * 7, random() * 7] });
      capProfile(treads, [...section, [depth, -TREAD], section[0]], lie, "end", [depth / 2, -TREAD / 2]);
      b.slot(
        `tread-${i + 1}`,
        "stair",
        `Under tread ${i + 1}`,
        [x0 - NOSING / 2, top - TREAD - LENS * 0.6, 0.03],
        [x0 - NOSING / 2, top - TREAD - LENS * 0.6, w - 0.03],
        [-0.15, -1, 0],
      );
    }
    // What shows of the treads past the side of the stair behind their nosings, from below and from behind.
    for (let i = 0; i < risers; i += 1) {
      const [low, from, to] = [(i + 1) * rise - TREAD, start + i * run + 0.003, start + i * run - NOSING + depth];
      const past = i + 1 === risers ? w + RETURN : RETURN + 0.001;
      treads.quad([from, low, w - 0.001], [to - from, 0, 0], [0, 0, RETURN + 0.001], { step: 0.3 });
      treads.quad([to, low, w + RETURN], [0, 0, -past], [0, TREAD, 0], { step: 0.3, turnGrain: true });
    }
    if (hangs) {
      body.quad([toe, 0, w], [0, 0, -w], [0, TOE, 0], { step: 0.1 });
      // Plastered like a ceiling.
      b.part("soffit", b.room.finishes.ceiling, { cellSize: 0.12 }).quad([toe, TOE, 0], [end - toe, soffit(end) - TOE, 0], [0, 0, w], { step: 0.1 });
    }
    const low = hangs ? soffit(end) : 0;
    body.quad([end, low, w], [0, 0, -w], [0, risers * rise - TREAD - low, 0], { step: 0.15 });
    skirting(b, body, { start, end, slope, rise, top: risers * rise });
    // A back before the baseboard, and a bottom. Without them the wall and the floor would see the lit treads
    // from inside and shine out below.
    const back: Line = (x) => inner(x) + rise * 0.3;
    const closed = hangs ? toe : end;
    between(body, [start, closed], () => 0, back, BEHIND, 1, -1);
    if (hangs) between(body, [toe, end], soffit, back, BEHIND, 1, -1);
    body.quad([start, 0.004, BEHIND], [closed - start, 0, 0], [0, 0, w - BEHIND], { step: 0.3 });
    if (b.p("rail") > 0) railing(b, { start, run, rise, risers, slope, z: w - 0.045 });
  },
};

/** The board that covers where the steps meet the wall. It turns level above the last tread. */
function skirting(b: ElementBuilder, body: MeshBuilder, { start, end, slope, rise, top }: { start: number; end: number; slope: number; rise: number; top: number }) {
  const thick = 0.0165;
  const from = start - NOSING - 0.03;
  const level = Math.max(top + 0.02, Math.min(top + LANDING, wallHeight(b.room) - 0.002));
  const line: Line = (x) => slope * (x - start + NOSING) + rise + SKIRTING;
  const bend = Math.min(end - 0.01, start - NOSING + (level - rise - SKIRTING) / slope);
  const edge: Line = (x) => (x < bend ? line(x) : line(bend));
  const cos = 1 / Math.hypot(1, slope);
  // Slopes toward the wall at the top, like the baseboard it takes over from.
  const lip = 0.02;
  const xs = gridLines(end - from, 0.07, [start - from, bend - from]).map((x) => from + x);
  between(body, xs, (x) => Math.max(0, slope * (x - start) - 0.01), (x) => edge(x) - (x < bend ? lip / cos : lip) , thick, 4);
  // It comes out from just behind the board below it, so that no light gets in between.
  const moulding: Profile = [[-lip - 0.002, thick - 0.0004], [-lip, thick], [-0.0145, thick - 0.0015], [-0.0035, thick - 0.0065], [0, thick - 0.0092], [0, 0.0025], [0.002, 0]];
  const [turn, plumb] = [Math.tan(Math.atan(slope) / 2), slope];
  const sloped: Lie = { start: [from, line(from), 0], along: [cos, slope * cos, 0], inward: [-slope * cos, cos, 0], front: [0, 0, 1], length: (bend - from) / cos };
  runProfile(body, moulding, sloped, { step: 0.2, soft: 0.0012, cut: [([a]) => a * plumb, ([a]) => -a * turn] });
  const flat: Lie = { start: [bend, line(bend), 0], along: [1, 0, 0], inward: [0, 1, 0], front: [0, 0, 1], length: end - bend };
  runProfile(body, moulding, flat, { step: 0.2, soft: 0.0012, cut: [([a]) => -a * turn, () => 0] });
  // Both ends, the lower one cut plumb.
  body.quad([from, 0, 0], [0, 0, thick], [0, line(from) - lip / cos, 0], { step: 0.1 });
  capProfile(body, moulding.slice(1), { start: [from, line(from), 0], along: [1, 0, 0], inward: [0, 1 / cos, 0], front: [0, 0, 1], length: 0 }, "start", [-lip, 0]);
  body.quad([end, top - TREAD, thick], [0, 0, -thick], [0, line(bend) - lip - top + TREAD, 0], { step: 0.1 });
  capProfile(body, moulding.slice(1), flat, "end", [-lip, 0]);
}

/** Posts at both ends, a rail along the slope, and bars or glass below it. */
function railing(b: ElementBuilder, { start, run, rise, risers, slope, z }: { start: number; run: number; rise: number; risers: number; slope: number; z: number }) {
  const metal = b.part("railing", "rail", { cellSize: 0.12 });
  const rail: Line = (x) => slope * (x - start + NOSING) + rise + RAIL_HEIGHT;
  // It ends below the ceiling, where a stair to the floor above goes on through it.
  const first = start + run * 0.25;
  const last = Math.min(start + (risers - 0.5) * run, start - NOSING + (wallHeight(b.room) - 0.08 - rise - RAIL_HEIGHT) / slope);
  if (last - first < run) return;
  const cos = 1 / Math.hypot(1, slope);
  const lie: Lie = { start: [first - 0.06, rail(first - 0.06), z], along: [cos, slope * cos, 0], inward: [-slope * cos, cos, 0], front: [0, 0, 1], length: (last - first + 0.12) / cos };
  // Walked from below the front around to the back, so that the open air stays on the left.
  const round = Array.from({ length: 13 }, (_, i): ProfilePoint => {
    const angle = (-i / 12) * Math.PI * 2 - Math.PI / 2;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const power = (value: number) => Math.sign(value) * Math.abs(value) ** 0.7;
    return [power(s) * 0.017, -power(c) * 0.024];
  });
  runProfile(metal, round, lie, { step: 0.3 });
  capProfile(metal, round, lie, "start");
  capProfile(metal, round, lie, "end");
  const stepUnder = (x: number) => (Math.min(risers - 1, Math.max(0, Math.floor((x - start + NOSING) / run))) + 1) * rise;
  const post = (x: number, half: number) => metal.box([x - half, stepUnder(x), z - half], [x + half, rail(x) - 0.008, z + half], { step: 0.25, bevel: 0.0015, skip: ["-y", "+y"] });
  post(first, 0.018);
  post(last, 0.018);
  if (b.p("rail") === 1) {
    const bars = Math.max(1, Math.round((last - first) / (run / 3)));
    for (let i = 1; i < bars; i += 1) {
      const x = first + ((last - first) * i) / bars;
      metal.cylinder([x, stepUnder(x), z], 0.007, rail(x) - 0.01 - stepUnder(x), { segments: 8, caps: false, step: 0.35 });
    }
    return;
  }
  // Glass stands in a slim shoe that lies on the nosings.
  const low: Line = (x) => slope * (x - start + NOSING) + rise + 0.0215 / cos;
  const shoe: Lie = { ...lie, start: [first + 0.018, low(first + 0.018), z], length: (last - first - 0.036) / cos };
  runProfile(metal, [[-0.022, 0.009], [0.022, 0.009], [0.022, -0.009], [-0.022, -0.009], [-0.022, 0.009]], shoe, { step: 0.4, soft: 0.0008 });
  divided(first + 0.018, last - 0.018, 1.2).forEach(([from, to], i) => {
    const [x0, x1] = [from + 0.004, to - 0.004];
    b.panes.push({
      id: `${b.element.id}/glass-${i + 1}`,
      ownerId: b.element.id,
      kind: "glass",
      corners: [[x0, low(x0), z], [x1, low(x1), z], [x1, rail(x1) - 0.012, z], [x0, rail(x0) - 0.012, z]].map((p) => toWorld(b.frame, p as Vec3)) as [Vec3, Vec3, Vec3, Vec3],
      ...(b.element.wall ? { hideBehind: b.element.wall } : {}),
    });
  });
}

const plinthElement: ElementDefinition = {
  kind: "plinth",
  label: "Plinth",
  group: "Features",
  mount: "floor",
  params: [length("width", "Width", 0.4, 0.15, 2), length("depth", "Depth", 0.4, 0.15, 2), length("height", "Height", inches(36), 0.1, 1.6)],
  finishes: [{ key: "body", label: "Material", uses: ["counter", "cabinet", "wall"], default: "lacquer-white" }],
  size: (p) => ({ width: p.width, height: p.height, depth: p.depth }),
  build(b) {
    const x = b.p("width") / 2;
    const z = b.p("depth") / 2;
    const lift = 0.012;
    b.part("body", "body").box([-x, lift, -z], [x, b.p("height"), z], { step: 0.05, bevel: 0.002, grain: "y" });
    // Stands on a dark foot, set back so that it seems to float.
    b.part("foot", "rubber-black", SMALL).box([-x + 0.016, 0, -z + 0.016], [x - 0.016, lift + 0.001, z - 0.016], { step: 0.3, bevel: 0, skip: ["-y", "+y"] });
  },
};

export const FEATURES: readonly ElementDefinition[] = [fireplaceElement, featurePanelElement, artElement, displayElement, stairElement, plinthElement];
