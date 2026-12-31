/** Drapery and rugs. */
import type { Vec3 } from "../../model/types";
import { feet } from "../../model/units";
import { wallHeight } from "../frames";
import { seededNumbers, type MeshBuilder } from "../meshBuilder";
import { ceilingOver, choice, LENS, length, type ElementBuilder, type ElementDefinition } from "./builder";
import { hills, net, smooth, steps } from "./cloth";

const TRACK = 0;
const ROD = 1;
/** The cloth hangs this far off the wall. */
const HANG = 0.1;
/** Sewn band at the top, and the hem at the bottom. */
const HEADING = 0.095;
const HEM = 0.1;
/** Lines beside the middle of a pleat, as shares of the way to the next one. */
const BESIDE = [0, 0.07, 0.17, 0.3, 0.42, 0.5];

type Pleat = { x: number; deep: number; leaves: number; second: number; phase: number };

/** Where the pleats are sewn, and how each one falls. */
function pleatsOf(width: number, pitch: number, seed: string): Pleat[] {
  const random = seededNumbers(`${seed} pleats`);
  const count = Math.max(2, Math.round(width / pitch));
  return Array.from({ length: count }, (_, i) => ({
    x: (width * (i + 0.5)) / count - width / 2,
    deep: 0.82 + random() * 0.3,
    // How far its fold strays on the way down.
    leaves: (random() - 0.5) * 0.024,
    second: random() ** 2 * 0.012,
    phase: random() * 6,
  }));
}

/**
 * Pinch-pleated cloth: flat between the pleats at the top, then every pleat opens
 * into a fold, and no two folds are the same. Both ends are turned back.
 */
function drawCurtain(fabric: MeshBuilder, pleats: Pleat[], width: number, top: number, seed: string) {
  const pitch = width / pleats.length;
  const stray = hills(`${seed} folds`);
  const amplitude = Math.min(0.041, pitch * 0.32);
  /** Which fold, and how far from its middle, as a share of the way to the next. */
  const columns: Array<{ i: number; q: number; back: number }> = [];
  pleats.forEach((_, i) => {
    for (const q of [...BESIDE.slice(1).reverse().map((value) => -value), ...BESIDE]) if (q > -0.5 || i === 0) columns.push({ i, q, back: 0 });
  });
  // Side hems: the cloth turns back at both edges and stays right behind itself. The edges are
  // sharp, so only a narrow strip turns toward the light from the side.
  const strip = 0.5 - 0.003 / pitch;
  const turnBack = (i: number, side: number) => [0.5, 0.42, 0.3].map((q) => ({ i, q: side * q, back: 1 }));
  columns.splice(1, 0, { i: 0, q: -strip, back: 0 });
  columns.splice(-1, 0, { i: pleats.length - 1, q: strip, back: 0 });
  columns.unshift(...turnBack(0, -1).reverse());
  columns.push(...turnBack(pleats.length - 1, 1));

  const at = ({ i, q, back }: { i: number; q: number; back: number }, y: number): Vec3 => {
    const down = top - y;
    const pleat = pleats[i];
    const next = pleats[Math.min(pleats.length - 1, Math.max(0, i + Math.sign(q)))];
    const share = Math.abs(q);
    const mixed = (a: number, b: number) => a + (b - a) * share;
    // Free below the stitches, and freer toward the hem.
    const open = smooth((down - HEADING) / 0.34);
    const free = down / top;
    const deep = amplitude * mixed(pleat.deep, next.deep) * (0.86 + 0.22 * free) * open;
    const wander = (p: Pleat, k: number) => free * (p.leaves + 0.014 * stray(y / 1.3, k * 1.7)) * (p === pleats[0] || p === pleats[pleats.length - 1] ? 0.4 : 1);
    const turn = q * 2 * Math.PI;
    // Folds are fuller than a wave: round in front and behind, with steep sides.
    let x = pleat.x + q * pitch + mixed(wander(pleat, i), wander(next, i + Math.sign(q))) + 0.055 * pitch * open * Math.sin(2 * turn);
    let z = HANG + deep * Math.cos(turn) + (pleat.second * open * free * Math.sin(turn * 2 + pleat.phase) * share * (1 - share)) * 4;
    // The pleat itself, sewn together at the foot of the heading and fanning out above.
    const sewn = 1 - smooth((down - HEADING) / 0.12);
    const fan = Math.abs(down - HEADING) < 0.004 ? 0.62 : 1;
    z += sewn * (0.034 * fan * Math.exp(-((share / 0.1) ** 2)) - 0.004);
    // Stitches of the heading tape and of the hem, which is twice as thick.
    const stitched = [0.012, HEADING].some((line) => Math.abs(down - line) < 0.001) || Math.abs(y - HEM) < 0.001;
    if (stitched) z -= 0.0016;
    else if (y < HEM) z += 0.0012;
    if (back > 0) {
      z -= 0.0026;
      if (share === 0.5) x += Math.sign(x) * 0.0008;
    }
    return [x, y, z];
  };
  const across: number[] = [];
  columns.forEach(({ i, q }, k) => across.push(k === 0 ? 0 : across[k - 1] + Math.max(0.003, Math.abs(i + q - columns[k - 1].i - columns[k - 1].q) * pitch * 2)));
  const heading = [0, 0.006, 0.012, 0.018, 0.05, 0.08, HEADING - 0.006, HEADING, HEADING + 0.006, 0.12, 0.155, 0.21, 0.28, 0.37, 0.48].map((down) => top - down).filter((y) => y > HEM + 0.12);
  const hem = [0.003, 0.03, 0.065, HEM - 0.005, HEM, HEM + 0.005, HEM + 0.05];
  const low = heading[heading.length - 1];
  const up = [...hem, ...steps(hem[hem.length - 1], low, 0.165).slice(1, -1), ...heading.reverse()];
  net(fabric, across, up, (_s, y, k) => at(columns[k], y));
}

/** Slim ceiling track with a glider over every pleat. Below the ceiling it hangs from the wall. */
function drawTrack(metal: MeshBuilder, pleats: Pleat[], half: number, top: number, onCeiling: boolean) {
  metal.box([-half, top - 0.014, HANG - 0.011], [half, top, HANG + 0.011], { step: 0.12, bevel: 0.0015, skip: onCeiling ? ["+y"] : [] });
  for (const { x } of pleats) metal.box([x - 0.004, top - 0.032, HANG - 0.003], [x + 0.004, top - 0.0135, HANG + 0.003], { step: 1, bevel: 0, skip: ["+y"] });
  if (onCeiling) return;
  for (const x of steps(-half + 0.08, half - 0.08, 0.9)) {
    metal.box([x - 0.012, top, 0.003], [x + 0.012, top + 0.004, HANG + 0.008], { step: 1, bevel: 0 });
    metal.box([x - 0.012, top - 0.03, 0], [x + 0.012, top + 0.004, 0.003], { step: 1, bevel: 0, skip: ["-z"] });
  }
}

/** Rod on brackets, with a ring for every pleat. */
function drawRod(metal: MeshBuilder, pleats: Pleat[], half: number, y: number) {
  const reach = half + 0.055;
  metal.tube(steps(-reach, reach, 0.14).map((x): Vec3 => [x, y, HANG]), ROD_RADIUS, { segments: 12, caps: false });
  for (const side of [1, -1]) {
    metal.tube([0, 0.004, 0.02, 0.024].map((d): Vec3 => [side * (reach - 0.002 + d), y, HANG]), 0.018, { segments: 12, taper: (t) => (t < 0.1 || t > 0.9 ? 0.86 : 1) });
  }
  for (const x of steps(-half - 0.018, half + 0.018, 1.6)) {
    metal.tube([[x, y, 0.004], [x, y, HANG - ROD_RADIUS + 0.003]], 0.006, { segments: 8, caps: false });
    metal.tube([[x, y, 0], [x, y, 0.006]], 0.022, { segments: 16 });
  }
  for (const { x } of pleats) {
    const ring = steps(0, 1, 1 / 14).slice(0, -1).map((t): Vec3 => [x + 0.003 * Math.sin(x * 90), y - RING_DROP + RING * Math.cos(t * 2 * Math.PI), HANG + RING * Math.sin(t * 2 * Math.PI)]);
    metal.tube(ring, 0.0022, { closed: true, segments: 5 });
  }
}
const ROD_RADIUS = 0.013;
const RING = 0.021;
/** A ring rests on the rod, so its middle is lower. */
const RING_DROP = RING - 0.0022 - ROD_RADIUS;

const draperyElement: ElementDefinition = {
  kind: "drapery",
  label: "Drapery",
  group: "Soft goods",
  mount: "wall",
  params: [
    length("width", "Width", feet(4), 0.3, 9),
    length("height", "Height", 4, 1, 4.5),
    length("pleat", "Pleat width", 0.13, 0.08, 0.3),
    choice("rail", "Hung from", TRACK, [
      { value: TRACK, label: "Ceiling track" },
      { value: ROD, label: "Rod with rings" },
    ]),
  ],
  finishes: [
    { key: "fabric", label: "Fabric", uses: ["fabric"], default: "linen-white" },
    { key: "rail", label: "Track or rod", uses: ["metal"], default: "metal-white" },
  ],
  size: (p, room) => ({ width: p.width + (p.rail === ROD ? 0.16 : 0.03), height: Math.min(p.height, wallHeight(room)), depth: 0.2 }),
  build(b) {
    const w = b.p("width");
    // In a gap along the wall that is wide enough it goes up to the slab.
    const ceiling = ceilingOver(b.room, HANG + 0.03);
    const high = Math.min(b.p("height"), ceiling);
    const seed = b.element.id;
    const pleats = pleatsOf(w, b.p("pleat"), seed);
    const metal = b.part("rail", "rail", { cellSize: 0.3, occludes: false });
    const fabric = b.part("fabric", "fabric", { twoSided: true, cellSize: 0.3 });
    if (b.p("rail") === ROD) {
      const y = high - 0.045;
      drawRod(metal, pleats, w / 2, y);
      drawCurtain(fabric, pleats, w, y - RING_DROP - RING - 0.001, seed);
    } else {
      const onCeiling = ceiling - high < 0.01;
      const top = onCeiling ? high : high - 0.004;
      drawTrack(metal, pleats, w / 2, top, onCeiling);
      drawCurtain(fabric, pleats, w, top - 0.024, seed);
    }
    // The channel is on the ceiling, also above a curtain that hangs lower: there is nothing else to hold it.
    const off = 0.22;
    const top = Math.min(ceiling - 0.015, ceilingOver(b.room, off)) - LENS;
    b.slot("pocket", "drapery", "Drapery pocket, grazer", [-w / 2 + 0.01, top, off], [w / 2 - 0.01, top, off], [0, -1, -0.12]);
  },
};

const BOUND = 0;
const FRINGE = 1;
const PILE = 2;
const PILE_HEIGHT = 0.014;
/** Square with the rug, like most of what stands on it: so the shadow of a table top runs along the lines, not across them. */
const RUG_STEP = 0.045;
const TAPE = 0.022;
const STRANDS = 0.055;
/** A tassel of the fringe, from the rug to its end: how far along, half its width, and how thick. Its knot comes first, then the threads fan out. */
const TASSEL: ReadonlyArray<readonly [along: number, wide: number, thick: number]> = [[0, 0.0032, 0.0066], [0.17, 0.0048, 0.0076], [0.34, 0.0034, 0.0052], [1, 0.0046, 0.0026]];

type Edge = ReadonlyArray<readonly [inset: number, y: number]>;
/** Sections from the floor up over the edge: of the pile where nothing covers it, beside a binding, and of the binding. */
const PILE_EDGE: Edge = [[0, 0.0005], [0.0005, 0.006], [0.0022, 0.0108], [0.006, 0.0132], [0.013, PILE_HEIGHT]];
const PILE_BESIDE: Edge = [[TAPE - 0.003, 0.004], [TAPE - 0.0015, 0.0112], [TAPE + 0.003, 0.0134], [TAPE + 0.009, PILE_HEIGHT]];
const TAPE_EDGE: Edge = [[0, 0.0005], [0.0005, 0.0052], [0.0024, 0.0092], [0.007, 0.0108], [TAPE - 0.007, 0.0112], [TAPE - 0.001, 0.0098]];

/** Lies on the floor, `x` and `z` to either side. Hands wove it, so its sides aren't quite straight. */
function drawRug(b: ElementBuilder, x: number, z: number, edge: number) {
  const wave = hills(`${b.element.id} rug`);
  const { frays, long } = { frays: edge === FRINGE, long: x >= z };
  // A fringe hangs from the two short ends and is part of the size.
  const [fx, fz] = frays ? [long ? STRANDS : 0, long ? 0 : STRANDS] : [0, 0];
  const [hx, hz] = [x - fx - 0.003, z - fz - 0.003];
  const uneven = (px: number, pz: number): Vec3 => {
    const [nearX, nearZ] = [Math.max(0, 1 - (hx - Math.abs(px)) / 0.12), Math.max(0, 1 - (hz - Math.abs(pz)) / 0.12)];
    return [px + 0.003 * nearX * wave(pz / 0.42, px > 0 ? 3 : 7), 0, pz + 0.003 * nearZ * wave(px / 0.42, pz > 0 ? 11 : 5)];
  };
  const section = edge === BOUND ? PILE_BESIDE : PILE_EDGE;
  const inner = section[section.length - 1][0];
  const linesOf = (half: number) => {
    const side = section.map(([inset]) => half - inset);
    return [...side.map((value) => -value), ...steps(inner - half, half - inner, RUG_STEP).slice(1, -1), ...side.reverse()];
  };
  const [across, along] = [linesOf(hx), linesOf(hz).reverse()];
  const ring = (k: number, count: number) => Math.min(k, count - 1 - k);
  const inside = section.length - 1;
  net(b.part("pile", "pile", { cellSize: 0.16 }), across, along, (px, pz, i, j) => {
    const p = uneven(px, pz);
    p[1] = section[Math.min(ring(i, across.length), ring(j, along.length), inside)][1];
    return p;
  });

  if (edge === BOUND) {
    // Tape around the edge, as four nets that meet in the corners.
    const tape = b.part("trim", "trim", { cellSize: 0.3, occludes: false });
    let far = 0;
    const widths = TAPE_EDGE.map(([inset, y], k) => (far += k > 0 ? Math.hypot(inset - TAPE_EDGE[k - 1][0], y - TAPE_EDGE[k - 1][1]) : 0));
    for (const [half, other, turn] of [[hx, hz, 0], [hz, hx, 1], [hx, hz, 2], [hz, hx, 3]]) {
      net(tape, steps(-half, half, 0.09), widths, (s, _, _i, k) => {
        const [inset, y] = TAPE_EDGE[k];
        // Mitred: farther in, each side is shorter.
        const [a, c] = [(s * (half - inset)) / half, other - inset];
        const [px, pz] = turn === 0 ? [a, c] : turn === 1 ? [c, -a] : turn === 2 ? [-a, -c] : [-c, a];
        const p = uneven(px, pz);
        p[1] = y;
        return p;
      });
    }
  }
  if (frays) {
    const strands = b.part("trim", "trim", { cellSize: 0.3, occludes: false });
    const random = seededNumbers(`${b.element.id} fringe`);
    const width = long ? hz : hx;
    for (const side of [1, -1]) {
      for (const c of steps(-width + 0.012, width - 0.012, 0.017)) {
        const [lean, bend, reach] = [(random() - 0.5) * 0.022, (random() - 0.5) * 0.008, STRANDS * (0.76 + random() * 0.2)];
        net(strands, [-1, 0, 1], TASSEL.map(([t]) => t * reach), (s, t, i, k) => {
          const [share, wide, thick] = TASSEL[k];
          const out = (long ? hx : hz) - 0.002 + t;
          const along = c + s * wide + lean * share + bend * Math.sin(share * Math.PI);
          const p = long ? uneven(side * out, side * along) : uneven(-side * along, side * out);
          p[1] = i === 1 ? thick : 0.0006;
          return p;
        });
      }
    }
  }
}

const rugElement: ElementDefinition = {
  kind: "rug",
  label: "Area rug",
  group: "Soft goods",
  mount: "floor",
  params: [
    length("width", "Width", feet(10), 0.6, 9),
    length("depth", "Depth", feet(8), 0.6, 9),
    choice("edge", "Edge", BOUND, [
      { value: BOUND, label: "Bound" },
      { value: FRINGE, label: "Short fringe" },
      { value: PILE, label: "Plain pile" },
    ]),
  ],
  finishes: [
    { key: "pile", label: "Rug", uses: ["rug"], default: "carpet-wool" },
    { key: "trim", label: "Binding or fringe", uses: ["fabric"], default: "linen-natural" },
  ],
  size: (p) => ({ width: p.width, height: PILE_HEIGHT, depth: p.depth }),
  build(b) {
    drawRug(b, b.p("width") / 2, b.p("depth") / 2, b.p("edge"));
  },
};

export const SOFT_GOODS: readonly ElementDefinition[] = [draperyElement, rugElement];
