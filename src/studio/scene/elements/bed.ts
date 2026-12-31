/** Beds and headboard walls. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { roundCorners, seededNumbers, turned, type Frame, type MeshBuilder } from "../meshBuilder";
import { choice, LENS, length, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { hills, net, pillow, plump, smooth, steps } from "./cloth";

/** What the bedding lies on: `half` to either side, `foot` from the head of the bed, `top` above the floor. */
type Mattress = { half: number; foot: number; top: number };

/** Bend of the bedding over the edge, how much the sides stand out to clear the frame, and the edge of a corner in `Place.edge`. */
const BEND = 0.05;
const LEAN = 0.16;
const TURN = Math.PI / 2 - LEAN;
const ARC = BEND * TURN;
const CORNER = 0.25;

/** Where a point of the flat cloth is: how far down over the edge, which way out, and how far along the edge, from the head on the right round to the head on the left. */
type Place = { down: number; outX: number; outZ: number; edge: number };

/**
 * Cloth lying over a bed. `s` runs across the bed and `t` toward the foot, in
 * metres on the flat cloth; `high` is the distance from what it lies on. All
 * layers go through here, so none of them cuts through another.
 */
function drape({ half, foot, top }: Mattress) {
  const flatS = half - BEND * Math.sin(TURN);
  const flatT = foot - BEND * Math.sin(TURN);
  const around = 2 * (flatT + CORNER + flatS);
  const place = (s: number, t: number): Place => {
    const overS = Math.max(0, Math.abs(s) - flatS);
    const overT = Math.max(0, t - flatT);
    const angle = Math.atan2(overT, overS);
    const edge = Math.min(t, flatT) + (angle / (Math.PI / 2)) * CORNER + (overT > 0 ? flatS - Math.min(Math.abs(s), flatS) : 0);
    return {
      // The corner of a square cloth hangs lower.
      down: (overS ** 4 + overT ** 4) ** 0.25,
      outX: Math.sign(s) * Math.cos(angle),
      outZ: Math.sin(angle),
      edge: s >= 0 ? edge : around - edge,
    };
  };
  const at = (s: number, t: number, high: number): Vec3 => {
    const { down, outX, outZ } = place(s, t);
    const bend = Math.min(down, ARC) / BEND;
    const rest = Math.max(0, down - ARC);
    const out = down > 0 ? (BEND + high) * Math.sin(bend) + rest * Math.cos(bend) : 0;
    const y = top - BEND + (BEND + high) * Math.cos(bend) - rest * Math.sin(bend);
    return [Math.sign(s) * Math.min(Math.abs(s), flatS) + outX * out, y, Math.min(t, flatT) + outZ * out];
  };
  return { flatS, flatT, around, place, at };
}

type Drape = ReturnType<typeof drape>;

/** Lines across a cloth from the flat top down to its hem, close together where it bends and at the hem. */
const overEdge = (flat: number, fall: number, hem: readonly number[]) =>
  [ARC / 4, ARC / 2, ARC * 0.75, ARC, ...steps(ARC, fall - hem[0], 0.032).slice(1), ...hem.slice(1).map((up) => fall - up)].map((down) => flat + down);

/** The same on both sides, right to left, so that the cloth faces up. */
const overBoth = (flat: number, fall: number, step: number, hem: readonly number[]) => {
  const right = overEdge(flat, fall, hem);
  return [...right.slice().reverse(), ...steps(flat, -flat, step), ...right.map((s) => -s)];
};

/** Thickness of the duvet, and of the part of it that is folded back. */
const LOFT = 0.056;
const FOLD = 0.044;
/** It is nowhere thinner, and no fold stands out farther, than this. */
const LEAST = 0.036;
const MOST = 0.094;
/** Its hem, seen in section: where the seam is, the flat border sewn off with a row of stitches, and how soon it is full from there. */
const SEAM = 0.02;
const BORDER = 0.034;
const EDGE = 0.05;

/** Filled cover that hangs over both sides and the foot. `high` is its upper side; other layers lie on that. */
function duvetOn(cloth: Drape, seed: string, fall: number) {
  const { flatS, flatT, around, place } = cloth;
  const random = seededNumbers(`${seed} duvet`);
  const [puffs, dents, rim] = [hills(`${seed} puffs`), hills(`${seed} dents`), hills(`${seed} rim`)];
  const [side, end] = [flatS + fall, flatT + fall];
  // Folds that open toward the hem: a big one on each corner, the others where they happen to fall.
  const folds: Array<{ at: number; wide: number; out: number; slant: number }> = [];
  const corners = [flatT, around - flatT - CORNER];
  for (let at = 0.95 + random() * 0.2; at < around - 0.95; at += 0.2 + random() * 0.24) {
    if (corners.some((corner) => at > corner - 0.12 && at < corner + CORNER + 0.12)) continue;
    folds.push({ at, wide: 0.04 + random() * 0.035, out: 0.026 + random() * 0.03, slant: (random() - 0.5) * 0.5 });
  }
  for (const corner of corners) {
    folds.push({ at: corner + CORNER / 2, wide: 0.05, out: 0.036, slant: 0 });
    folds.push({ at: corner - 0.05 - random() * 0.04, wide: 0.045, out: 0.03, slant: 0.2 });
    folds.push({ at: corner + CORNER + 0.05 + random() * 0.04, wide: 0.045, out: 0.03, slant: -0.2 });
  }
  // Long soft creases on top, most of them across.
  const creases = Array.from({ length: 16 }, () => {
    const turn = (random() - 0.5) * 1.5;
    return { s: (random() - 0.5) * 2 * flatS, t: 0.7 + random() * (flatT - 0.7), cos: Math.cos(turn), sin: Math.sin(turn), long: 0.16 + random() * 0.3, wide: 0.02 + random() * 0.022, up: (random() < 0.6 ? 1 : -1) * (0.0045 + random() * 0.0045) };
  });
  const toHem = (s: number, t: number) => Math.min(side - Math.abs(s), end - t);
  const thick = (s: number, t: number) => {
    const { down, edge } = place(s, t);
    let loft = LOFT - 0.012 * smooth(down / ARC) + 0.018 * puffs(s / 0.42, t / 0.42) + 0.007 * dents(s / 0.18, t / 0.18);
    if (down < ARC) {
      for (const { s: s0, t: t0, cos, sin, long, wide, up } of creases) {
        const [along, across] = [(s - s0) * cos + (t - t0) * sin, (t - t0) * cos - (s - s0) * sin];
        if (Math.abs(along) < long) loft += up * Math.exp(-((across / wide) ** 2)) * Math.cos((along / long) * (Math.PI / 2)) ** 2;
      }
    }
    if (down > 0) {
      const open = smooth(down / (fall * 0.95));
      for (const { at, wide, out, slant } of folds) loft += open * out * Math.exp(-(((edge - at - slant * down) / wide) ** 2));
    }
    // Where folds meet they don't add up without end, and there is filling everywhere.
    if (loft < LEAST + 0.012) return LEAST + 0.012 * Math.exp((loft - LEAST - 0.012) / 0.012);
    return loft > MOST - 0.024 ? MOST - 0.024 * Math.exp((MOST - 0.024 - loft) / 0.024) : loft;
  };
  /** Height of the upper side at a place on the cloth. */
  const high = (s: number, t: number) => {
    const hem = toHem(s, t);
    return SEAM + 0.005 * plump(hem, 0.006) * (1 - 0.8 * Math.exp(-(((hem - BORDER) / 0.004) ** 2))) + (thick(s, t) - SEAM - 0.005) * plump(hem - BORDER, EDGE);
  };
  /** The hem is never quite straight. */
  const hang = (s: number, t: number, up: number): Vec3 => {
    const { down, edge } = place(s, t);
    const [overS, overT] = [Math.max(0, Math.abs(s) - flatS), Math.max(0, t - flatT)];
    // The filling keeps the corners blunt.
    const more = (1 + 0.035 * rim(edge / 0.33) * smooth((down - ARC) / 0.1)) * (1 - 0.14 * Math.min(1, (overS * overT) / fall ** 2) ** 3);
    return cloth.at(Math.sign(s) * (Math.min(Math.abs(s), flatS) + overS * more), Math.min(t, flatT) + overT * more, up);
  };
  return { side, end, high, hang };
}

type Duvet = ReturnType<typeof duvetOn>;

function drawDuvet(builder: MeshBuilder, { flatS, flatT }: Drape, { side, end, high, hang }: Duvet, from: number, fall: number) {
  const hem = [BORDER + 0.05, BORDER + 0.028, BORDER + 0.012, BORDER + 0.004, BORDER, BORDER - 0.005, 0.006, 0];
  const across = overBoth(flatS, fall, 0.033, hem);
  const along = [...steps(from, flatT, 0.035), ...overEdge(flatT, fall, hem)];
  net(builder, across, along, (s, t) => hang(s, t, high(s, t)));
  // Around the hem and up the inside, until it touches what it hangs on.
  const rim = [
    ...along.map((t) => [side, t]),
    ...across.slice(1).map((s) => [s, end]),
    ...along.slice(0, -1).reverse().map((t) => [-side, t]),
  ];
  let far = 0;
  const way = rim.map(([s, t], i) => (far += i > 0 ? Math.hypot(s - rim[i - 1][0], t - rim[i - 1][1]) : 0));
  net(builder, way, [0, 0.01, 0.03, 0.09], (_, inward, i) => {
    const [s, t] = rim[i];
    const back = from + ((t - from) * (end - inward - from)) / (end - from);
    return hang(s * (1 - inward / side), back, SEAM * (1 - plump(inward, BORDER + EDGE)));
  });
}

/** The end of the duvet folded back from the head: seen from the side, its lining on the way from under the fold to the hem. `at` is metres from the fold, `up` a share of the whole height. */
const FOLDED = 0.34;
const FOLD_PROFILE: ReadonlyArray<readonly [at: number, up: number]> = [
  [0.075, 0], [0.034, 0.03], [0.01, 0.16], [0, 0.38], [0.006, 0.62], [0.024, 0.83], [0.055, 0.95], [0.1, 1], [0.15, 1], [0.2, 0.985], [0.24, 0.97],
  // A stitched hem as wide as three fingers.
  [0.268, 0.965], [0.274, 0.93], [0.28, 0.965], [0.305, 0.95], [0.323, 0.91], [0.335, 0.83], [FOLDED, 0.7], [FOLDED - 0.0015, 0.53],
];

function drawFold(builder: MeshBuilder, cloth: Drape, duvet: Duvet, seed: string, from: number, fall: number) {
  const [wave, soft] = [hills(`${seed} fold`), hills(`${seed} lining`)];
  const across = overBoth(cloth.flatS, fall - 0.012, 0.036, [0.05, 0.028, 0.013, 0.004, 0]);
  let far = 0;
  const along = FOLD_PROFILE.map(([at, up], j) => {
    const [before, low] = FOLD_PROFILE[Math.max(0, j - 1)];
    return (far += Math.hypot(at - before, (up - low) * (LOFT + FOLD)));
  });
  net(builder, across, along, (s, _, i, j) => {
    const [at, up] = FOLD_PROFILE[j];
    const t = from + 0.012 * wave(s / 0.6) + at * (1 + 0.03 * wave(s / 0.45, 5));
    // The filling ends in the side seams, like the rest of the duvet.
    const full = plump(across[0] - Math.abs(across[i]), EDGE);
    const whole = duvet.high(s, Math.max(t, from + 0.12)) + FOLD * (1 - 0.3 * smooth((Math.abs(s) - cloth.flatS) / ARC)) * (1 + 0.14 * soft(s / 0.3, at / 0.2));
    return duvet.hang(s, t, whole * (0.56 + (up - 0.56) * full));
  });
}

/** How high the bedding is above the mattress along the middle of the bed, for what stands on it. */
function foldHeight(from: number, z: number) {
  const next = FOLD_PROFILE.findIndex(([at], j) => j > 3 && from + at >= z);
  if (z < from || next < 0) return z < from ? 0 : LOFT;
  const [[a, low], [b, high]] = [FOLD_PROFILE[next - 1], FOLD_PROFILE[next]];
  return (low + ((high - low) * (z - from - a)) / (b - a || 1)) * (LOFT + FOLD);
}

/** Folded blanket laid across the foot, a little askew. It hangs farther on one side. */
const THROW = { width: 0.56, thick: 0.015, skew: 0.045, right: 0.25, left: 0.15 };
/** Its section: metres in from an edge and a share of its thickness, from underneath to the top. */
const THROW_EDGE: ReadonlyArray<readonly [number, number]> = [[0.05, 0], [0.012, 0.06], [0.001, 0.3], [0, 0.62], [0.005, 0.9], [0.016, 1]];

function drawThrow(b: ElementBuilder, cloth: Drape, duvet: Duvet, seed: string) {
  const { flatS, flatT } = cloth;
  const { width, thick, skew, right, left } = THROW;
  const random = seededNumbers(`${seed} throw`);
  const waves = hills(`${seed} throw`);
  const middle = flatT - 0.1 - width / 2 - skew;
  const ends = [flatS + ARC + right, -(flatS + ARC + left)];
  // Slack that nobody smoothed out.
  const ridges = Array.from({ length: 7 }, (_, i) => ({ at: ((i + 0.2 + random() * 0.6) / 7 - 0.5) * 2 * flatS, wide: 0.03 + random() * 0.028, up: 0.008 + random() * 0.012, slant: (random() - 0.5) * 0.7, from: random() < 0.5 ? -1 : 1 }));
  /** Place on the bed of a point of the blanket: `a` along it, `c` across from its middle, `up` above what is under it. */
  const at = (a: number, c: number, up: number): Vec3 => {
    const s = a;
    const t = middle + c * (1 + 0.03 * waves(a / 0.5)) + (skew * a) / flatS + 0.012 * waves(a / 0.35, 3);
    // It lies on the high places and spans the low ones.
    const under = Math.max(duvet.high(s, t), ...[-0.05, 0.05].map((d) => (duvet.high(s + d, t) + duvet.high(s, t + d)) / 2));
    return duvet.hang(s, t, under + 0.0025 + up);
  };
  const slack = (a: number, c: number) => {
    let up = 0;
    for (const { at: from, wide, up: most, slant, from: side } of ridges) up += most * Math.exp(-(((a - from - slant * c) / wide) ** 2)) * smooth(0.6 + (side * c) / width);
    return up;
  };
  const half = width / 2;
  const inner = steps(-half + 0.05, half - 0.05, 0.042);
  const section: Array<readonly [number, number]> = [
    ...THROW_EDGE.map(([d, k]) => [-half + d, k] as const),
    ...inner.map((c) => [c, 1] as const),
    ...THROW_EDGE.slice().reverse().map(([d, k]) => [half - d, k] as const),
  ];
  let far = 0;
  const along = section.map(([c, k], j) => (far += j > 0 ? Math.hypot(c - section[j - 1][0], (k - section[j - 1][1]) * thick) : 0));
  const bends = [ARC, ARC * 0.66, ARC * 0.33].map((d) => flatS + d);
  const across = [ends[0], ends[0] - 0.008, ends[0] - 0.024, ...steps(ends[0] - 0.05, bends[0], 0.04), ...bends.slice(1), ...steps(flatS, -flatS, 0.034), ...bends.slice(1).reverse().map((s) => -s), ...steps(-bends[0], ends[1] + 0.05, 0.04), ends[1] + 0.024, ends[1] + 0.008, ends[1]];
  net(b.part("throw", "accent", { cellSize: 0.12, occludes: false }), across, along, (a, _, i, j) => {
    const [c, k] = section[j];
    // Both ends are thin, where the fringe begins.
    const full = plump(Math.min(ends[0] - a, a - ends[1]), 0.03);
    return at(a, c, k > 0.5 || full < 1 ? (0.4 + (k - 0.4) * full) * thick + slack(a, c) * full : k * thick + slack(a, c) * k);
  });

  const fringe = b.part("fringe", "accent", { cellSize: 0.3, occludes: false });
  for (const end of ends) {
    const sign = Math.sign(end);
    for (const c of steps(-half + 0.012, half - 0.012, 0.021)) {
      const [lean, long] = [(random() - 0.5) * 0.01, 0.047 + random() * 0.005];
      const path = [-0.006, 0.006, 0.014, long * 0.6, long].map((d) => at(end + sign * d, c + (lean * d) / long, 0.4 * thick));
      fringe.tube(path, 0.0045, { segments: 4, caps: false, taper: (t) => (t < 0.2 ? 0.5 : t < 0.3 ? 1 : t < 0.8 ? 0.8 : 0.95) });
    }
  }
}

/** Section through the upholstered base: metres in from its face, and above the floor. */
const BASE_TOP = 0.325;
const BASE_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.04, 0.1], [0.013, 0.1], [0.004, 0.104], [0, 0.113], [0, 0.15], [0, 0.195], [0, 0.24], [0, 0.285], [0, 0.312], [0.004, 0.321], [0.013, BASE_TOP], [0.045, BASE_TOP],
];

/** Upholstered board around all four sides, with rounded corners and seams. */
function drawBase(builder: MeshBuilder, half: number, foot: number) {
  const round = 0.05;
  const head = 0.006;
  const outline = roundCorners([[0, 0, foot], [half, 0, foot], [half, 0, head], [-half, 0, head], [-half, 0, foot], [0, 0, foot]], round, 5);
  const seams = [[half, foot - round - 0.03], [half - round - 0.03, foot], [half, foot / 2], [-half, foot / 2], [round + 0.03 - half, foot], [-half, foot - round - 0.03]];
  const lines: Array<{ at: number; x: number; z: number; outX: number; outZ: number; deep: number }> = [];
  let far = 0;
  for (let i = 0; i + 1 < outline.length; i += 1) {
    const [[x0, , z0], [x1, , z1]] = [outline[i], outline[i + 1]];
    const long = Math.hypot(x1 - x0, z1 - z0);
    const here = seams.map(([x, z]) => ((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / long).filter((d, k) => d > 0.01 && d < long - 0.01 && Math.abs((seams[k][0] - x0) * (z1 - z0) - (seams[k][1] - z0) * (x1 - x0)) / long < 0.001);
    const places = [...steps(0, long, 0.075), ...here.flatMap((d) => [d - 0.006, d - 0.0022, d, d + 0.0022, d + 0.006])].sort((a, b) => a - b);
    places.forEach((d, k) => {
      if ((k === 0 && i > 0) || (k > 0 && d - places[k - 1] < 0.0015)) return;
      const [x, z] = [x0 + ((x1 - x0) * d) / long, z0 + ((z1 - z0) * d) / long];
      // Out from the middle of the bend in the corners, straight out between them.
      const [inX, inZ] = [Math.min(half - round, Math.max(round - half, x)), Math.min(foot - round, Math.max(head + round, z))];
      const away = Math.hypot(x - inX, z - inZ) || 1;
      lines.push({ at: far + d, x, z, outX: (x - inX) / away, outZ: (z - inZ) / away, deep: here.includes(d) ? 0.0035 : 0 });
    });
    far += long;
  }
  let up = 0;
  const along = BASE_PROFILE.map(([inset, y], j) => (up += j > 0 ? Math.hypot(inset - BASE_PROFILE[j - 1][0], y - BASE_PROFILE[j - 1][1]) : 0));
  net(builder, lines.map(({ at }) => at), along, (_s, _t, i, j) => {
    const { x, z, outX, outZ, deep } = lines[i];
    const [inset, y] = BASE_PROFILE[j];
    return [x - outX * (inset + deep), y, z - outZ * (inset + deep)];
  });
  // Closed from below, a little higher than the rim.
  builder.quad([-half + 0.03, 0.1015, head + 0.03], [half * 2 - 0.06, 0, 0], [0, 0, foot - head - 0.06], { step: 0.4 });
}

const bedElement: ElementDefinition = {
  kind: "bed",
  label: "Bed",
  group: "Furniture",
  mount: "wall",
  standsAlone: true,
  params: [
    choice("size", "Size", 1.93, [
      { value: 0.97, label: "Twin" },
      { value: 1.52, label: "Queen" },
      { value: 1.93, label: "King" },
    ]),
    length("offset", "Off the wall", 0.12, 0, 1.5),
    toggle("throw", "Throw blanket", true),
  ],
  finishes: [
    { key: "frame", label: "Frame", uses: ["fabric", "cabinet"], default: "linen-natural" },
    { key: "bedding", label: "Bedding", uses: ["fabric"], default: "linen-white" },
    { key: "accent", label: "Throw", uses: ["fabric", "rug"], default: "linen-charcoal" },
  ],
  size: (p) => ({ width: p.size + 0.35, height: 1.08, depth: 2.2 }),
  build(b) {
    const w = b.p("size");
    const x = w / 2;
    const long = 2.03;
    const seed = b.element.id;
    const base = { half: x + 0.03, foot: long + 0.03 };
    drawBase(b.part("frame", "frame", { cellSize: 0.12 }), base.half, base.foot);
    b.part("plinth", "firebox", { cellSize: 0.2 }).box([-x + 0.06, 0, 0.1], [x - 0.06, 0.1, long - 0.07], { step: 0.2, skip: ["+y", "-y"] });

    // Only the head end of the mattress shows; the duvet hides where it stops.
    const top = 0.57;
    const sheets = b.part("sheets", "bed-sheet", { cellSize: 0.1 });
    sheets.box([-x, BASE_TOP - 0.02, 0.012], [x, top, 0.72], { step: 0.06, bevel: 0.036, grain: "x", skip: ["-y", "+z"] });
    const cord = top - 0.034;
    const edge: Vec3[] = roundCorners([[x + 0.0015, cord, 0.72], [x + 0.0015, cord, 0.0105], [-x - 0.0015, cord, 0.0105], [-x - 0.0015, cord, 0.72]], 0.036, 5);
    sheets.tube(edge.flatMap((p, i) => (i + 1 < edge.length ? steps(0, 1, 0.09 / Math.hypot(edge[i + 1][0] - p[0], edge[i + 1][2] - p[2])).slice(0, -1).map((k) => p.map((value, axis) => value + (edge[i + 1][axis] - value) * k) as Vec3) : [p])), 0.0045, { segments: 6, caps: false });

    const cloth = drape({ half: x + 0.004, foot: long + 0.004, top });
    const fall = 0.355;
    const fold = 0.52;
    const duvet = duvetOn(cloth, seed, fall);
    const bedding = b.part("bedding", "bedding", { cellSize: 0.1 });
    drawDuvet(bedding, cloth, duvet, fold + 0.22, fall);
    drawFold(sheets, cloth, duvet, seed, fold, fall);

    // Large pillows against the headboard, sleeping pillows against those.
    const pairs = w > 1.3 ? 2 : 1;
    const room = w / pairs;
    const random = seededNumbers(`${seed} pillows`);
    const little = (most: number) => (random() - 0.5) * 2 * most;
    const ground = () => top;
    for (let i = 0; i < pairs; i += 1) {
      const middle = -x + room * (i + 0.5);
      const wide = Math.min(0.92, room - 0.03);
      pillow(bedding, `${seed} large ${i}`, { at: [middle + little(0.01), top + 0.045, 0.214 + little(0.006)], width: wide - 0.08, height: 0.44, thick: 0.2, lean: 0.41, turn: little(0.03), slide: little(0.02), flange: 0.04, ground });
      pillow(sheets, `${seed} sleeping ${i}`, { at: [middle + little(0.025), top + 0.02, 0.442 + little(0.01)], width: Math.min(0.74, wide - 0.1), height: 0.43, thick: 0.22, lean: 0.67, turn: little(0.06), slide: little(0.03), ground });
    }
    pillow(b.part("cushion", "accent", { cellSize: 0.1 }), `${seed} cushion`, { at: [little(0.05), top + 0.07, 0.605], width: 0.52, height: 0.33, thick: 0.23, lean: 0.69, turn: little(0.09), slide: little(0.03), piping: 0.0045, ground: (_, z) => top + foldHeight(fold, z) });
    if (b.p("throw")) drawThrow(b, cloth, duvet, seed);
  },
};

/** Depth of the headboard's board with its cover, without the filling of the channels. */
const BOARD = 0.055;

/** Channels sewn into the cover, rounded at both ends, inside a cord and a plain border. */
function drawHeadboard(fabric: MeshBuilder, width: number, height: number, channel: number, seed: string) {
  const x = width / 2;
  const cord = 0.005;
  const [left, low, high] = [-x + 2 * cord, 0.02, height - 2 * cord];
  const count = Math.max(1, Math.round(width / channel));
  const wide = (width - 4 * cord) / count;
  const puff = Math.min(0.045, wide * 0.28);
  const uneven = hills(`${seed} channels`);
  const round = Math.min(0.045, puff * 1.2);
  const rows = [low, low + round * 0.3, low + round, ...steps(low + round, high - round, 0.07).slice(1), high - round * 0.55, high - round * 0.22, high - round * 0.05, high];
  // Narrow channels are round enough with fewer lines.
  const last = wide < 0.11 ? 6 : 8;
  const turns = Array.from({ length: last + 1 }, (_, i) => (1 - Math.cos((i / last) * Math.PI)) / 2);
  for (let c = 0; c < count; c += 1) {
    const from = left + c * wide;
    const full = puff * (1 + 0.07 * uneven(c * 1.7, 9));
    net(fabric, turns.map((t) => from + t * wide), rows, (px, y, i) => {
      const across = Math.sin((i / last) * Math.PI);
      const end = plump(Math.min(y - low, high - y), round);
      return [px, y, BOARD - 0.004 + (full * end + 0.003 * uneven(c * 1.7, y / 0.3) * end) * across + 0.004 * end];
    });
  }
  // The border: up one side, over the top and down the other. Its faces end inside the cord, so that no gap shows.
  const [ex, ey] = [x - 0.0012, height - 0.0012];
  fabric.quad([-ex, ey, BOARD], [2 * ex, 0, 0], [0, 0, -BOARD], { step: 0.05 });
  fabric.quad([ex, low, BOARD], [0, 0, -BOARD], [0, ey - low, 0], { step: 0.06 });
  fabric.quad([-ex, low, 0], [0, 0, BOARD], [0, ey - low, 0], { step: 0.06 });
  fabric.quad([-ex, low, 0], [2 * ex, 0, 0], [0, 0, BOARD - 0.004], { step: 0.4 });
  fabric.quad([-ex, low, BOARD - 0.004], [2 * ex, 0, 0], [0, ey - low, 0], { step: 0.2, holes: [{ u0: left + ex, u1: ex - left, v0: 0, v1: high - low }] });
  const [cx, cy] = [x - cord, height - cord];
  const corners = roundCorners([[-cx, low - 0.001, BOARD], [-cx, cy, BOARD], [cx, cy, BOARD], [cx, low - 0.001, BOARD]], 0.012, 4);
  fabric.tube(corners.flatMap((p, i) => (i + 1 < corners.length ? between(p, corners[i + 1], 0.1).slice(0, -1) : [p])), cord, { segments: 6 });
}

/** Points on the straight way between two others. */
const between = (from: Vec3, to: Vec3, step: number) =>
  steps(0, 1, step / Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])).map((k) => from.map((value, axis) => value + (to[axis] - value) * k) as Vec3);

const STAND = { low: 0.34, high: 0.54, back: 0.06, front: 0.46, board: 0.02 };

/** Hangs on the wall: a case of four boards, and a drawer that is opened by the gap above it. */
function drawNightstand(wood: MeshBuilder, x0: number, x1: number) {
  const { low, high, back, front, board } = STAND;
  wood.box([x0, high - board, back], [x1, high, front], { step: 0.05, grain: "x", skip: ["-z"], bevel: 0.0018 });
  wood.box([x0, low, back], [x1, low + board, front], { step: 0.07, grain: "x", skip: ["-z"], bevel: 0.0018 });
  for (const [from, to] of [[x0 + 0.0006, x0 + board], [x1 - board, x1 - 0.0006]]) {
    // A little way into the eased edges above and below, so that no gap shows.
    wood.box([from, low + board - 0.0015, back], [to, high - board + 0.0015, front - 0.0008], { step: 0.08, grain: "y", skip: ["-z", "+y", "-y"] });
  }
  const [y0, y1] = [low + board, high - board];
  wood.quad([x0 + board, y0, front - 0.04], [x1 - x0 - 2 * board, 0, 0], [0, y1 - y0, 0], { step: 0.1 });
  wood.box([x0 + board + 0.003, y0 + 0.003, front - 0.024], [x1 - board - 0.003, y1 - 0.016, front - 0.002], { step: 0.07, grain: "x", skip: ["-z"], bevel: 0.0018 });
}

/** Closed book lying on its back cover, its spine to the left. */
function drawBook(cover: MeshBuilder, paper: MeshBuilder, frame: Frame, width: number, depth: number, thick: number) {
  const board = 0.0024;
  const [outside, inside] = [cover.placed(frame), paper.placed(frame)];
  const [w, d] = [width / 2, depth / 2];
  outside.box([-w, 0, -d], [w, board, d], { step: 1 });
  outside.box([-w, thick - board, -d], [w, thick, d], { step: 1 });
  outside.box([-w, board, -d], [-w + board, thick - board, d], { step: 1, bevel: 0, skip: ["+y", "-y"] });
  inside.box([-w + board, board, 0.004 - d], [w - 0.004, thick - board, d - 0.004], { step: 1, bevel: 0, skip: ["+y", "-y", "-x"] });
}

/** Within reach of the bed: a few books on one side of where a lamp stands, and something small on the other. */
function setNightstand(b: ElementBuilder, x0: number, x1: number, side: number) {
  const { high } = STAND;
  const thin = { cellSize: 0.3, occludes: false };
  const random = seededNumbers(`${b.element.id} nightstand ${side}`);
  const nearBed = side > 0 ? x0 : x1;
  const farSide = side > 0 ? x1 : x0;
  const paper = b.part("pages", "paper", thin);
  const books = side > 0 ? [["book-cream", 0.17, 0.236, 0.027], ["book-ink", 0.15, 0.216, 0.021], ["book-cream", 0.13, 0.186, 0.016]] as const : [["book-ink", 0.165, 0.23, 0.03], ["book-cream", 0.142, 0.2, 0.018]] as const;
  let y = high + 0.0005;
  for (const [finish, width, depth, thick] of books) {
    const spot: Vec3 = [nearBed + side * (0.113 + (random() - 0.5) * 0.012), y, 0.3 + (random() - 0.5) * 0.02];
    drawBook(b.part(finish, finish, thin), paper, turned(spot, "y", side * 5 + (random() - 0.5) * 16), width, depth, thick);
    y += thick + 0.0004;
  }
  const [cx, cz] = [farSide - side * 0.078, 0.31];
  const clay = b.part("vessels", "ceramic-sand", thin);
  // A candle in its cup; on the other side a dish for a ring and a watch.
  if (side > 0) {
    clay.lathe([cx, high + 0.0005, cz], [[0, 0], [0.034, 0], [0.0385, 0.004], [0.0395, 0.012], [0.04, 0.0865], [0.039, 0.0885], [0.0372, 0.0885], [0.0362, 0.0865], [0.0362, 0.064]], 24);
    paper.lathe([cx, high + 0.0005, cz], [[0.0366, 0.0668], [0.03, 0.0655], [0.006, 0.0652], [0, 0.0652]], 16);
    b.part("book-ink", "book-ink", thin).tube([[cx, high + 0.065, cz], [cx + 0.001, high + 0.077, cz]], 0.0011, { segments: 4 });
  }
  if (side < 0) clay.lathe([cx, high + 0.0005, cz], [[0, 0], [0.024, 0], [0.027, 0.003], [0.045, 0.014], [0.054, 0.024], [0.0535, 0.0255], [0.043, 0.0175], [0.024, 0.0075], [0, 0.006]], 24);
}

const headboardElement: ElementDefinition = {
  kind: "headboard",
  label: "Headboard wall",
  group: "Features",
  mount: "wall",
  params: [
    length("width", "Width", feet(11), 1.2, 7),
    length("height", "Height", inches(52), 0.8, 2.6),
    length("channel", "Channel width", 0.17, 0.08, 0.6),
    toggle("nightstands", "Nightstands", true),
    length("bed", "Bed width", inches(76), 0.9, 2.3),
    toggle("styled", "Books on the nightstands", true),
  ],
  finishes: [
    { key: "fabric", label: "Upholstery", uses: ["fabric"], default: "linen-natural" },
    { key: "wood", label: "Nightstands", uses: ["cabinet"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: p.nightstands ? 0.46 : 0.12 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const x = w / 2;
    drawHeadboard(b.part("upholstery", "fabric", { cellSize: 0.1 }), w, h, b.p("channel"), b.element.id);
    b.slot("top", "headboard", "Above the headboard, uplight", [-x + 0.02, h + LENS, 0.035], [x - 0.02, h + LENS, 0.035], [0, 1, 0]);
    b.slot("left", "headboard", "Headboard left edge", [-x - LENS, 0.05, 0.035], [-x - LENS, h - 0.03, 0.035], [-1, 0, -0.2]);
    b.slot("right", "headboard", "Headboard right edge", [x + LENS, h - 0.03, 0.035], [x + LENS, 0.05, 0.035], [1, 0, -0.2]);

    if (!b.p("nightstands")) return;
    const inner = b.p("bed") / 2 + 0.07;
    const outer = Math.min(x - 0.02, inner + 0.62);
    if (outer - inner <= 0.25) return;
    for (const side of [1, -1]) {
      const x0 = Math.min(side * inner, side * outer);
      const x1 = Math.max(side * inner, side * outer);
      drawNightstand(b.part("nightstands", "wood", { cellSize: 0.1 }), x0, x1);
      const y = STAND.low - LENS;
      b.slot(side < 0 ? "nightstand-left" : "nightstand-right", "toe-kick", `Under the ${side < 0 ? "left" : "right"} nightstand`, [x0 + 0.03, y, 0.24], [x1 - 0.03, y, 0.24], [0, -1, 0]);
      // A lamp takes the middle; a narrow one has no room for more.
      if (b.p("styled") && x1 - x0 > 0.54) setNightstand(b, x0, x1, side);
    }
  },
};

export const BEDROOM: readonly ElementDefinition[] = [headboardElement, bedElement];
