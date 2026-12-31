/** Vanities: cabinet, counter, basins, faucets, mirror, and what stands on the counter. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { roundedRectangle, turned, type MeshBuilder } from "../meshBuilder";
import { AXIS, foldedTowel, offWall, popUp, post, revolve, rosette, SLIM, spout, sprig, TERRY } from "./bathParts";
import { choice, count, LENS, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { cabinetFronts, pulls } from "./cabinetry";

/** Top of the counter, and how far it comes out of the wall. */
const TOP = 0.86;
const DEEP = 0.54;
const SLAB = 0.03;

const BASIN = { vessel: 0, undermount: 1, integrated: 2 };

/** Middle of a basin along the counter and its half width; z0 and z1 are its back and front. */
type Basin = { x: number; half: number; z0: number; z1: number };

/** Bowl of a vessel basin: a small foot, a thin round lip and a flat place for the drain. */
const BOWL: Array<[number, number]> = [
  [0.082, 0],
  [0.086, 0.004],
  [0.122, 0.014],
  [0.16, 0.042],
  [0.187, 0.085],
  [0.1985, 0.116],
  [0.2, 0.12],
  [0.1985, 0.1225],
  [0.1955, 0.1225],
  [0.1935, 0.119],
  [0.18, 0.084],
  [0.151, 0.044],
  [0.108, 0.022],
  [0.05, 0.0145],
  [0, 0.0135],
];

/** Tall enough for a bowl on the counter, or low over a basin in it. */
const FAUCETS = { tall: { body: 0.13, height: 0.262, reach: 0.165 }, low: { body: 0.078, height: 0.158, reach: 0.135 } };

/** One-handle faucet on the counter: a body with a side lever, and a slimmer spout that rises out of it. */
function deckFaucet(metal: MeshBuilder, [x, y, z]: Vec3, { body, height, reach }: (typeof FAUCETS)["tall"]) {
  const r = 0.0175;
  metal.lathe([x, y, z], [[0.0255, 0], [0.0255, 0.0032], [0.024, 0.0048], [r, 0.0048], [r, body - 0.0015], [r - 0.0015, body], [0.011, body]], 24);
  spout(metal, [[x, y + body - 0.002, z], [x, y + height, z], [x, y + height, z + reach], [x, y + height - 0.045, z + reach]], 0.0112, 0.036);
  // The lever turns on a short stub with a hairline joint.
  const at = y + body * 0.66;
  post(metal.placed(turned([x + r - 0.002, at, z], "z", -90)), [0, 0, 0], 0.0095, 0.006);
  post(metal.placed(turned([x + r + 0.0045, at, z], "z", -90)), [0, 0, 0], 0.0115, 0.02);
  metal.tube([[x + r + 0.0145, at, z], [x + r + 0.0205, at + 0.078, z + 0.006]], 0.0036, { segments: 9 });
}

/** Spout and two lever handles out of the wall. */
function wallFaucet(metal: MeshBuilder, x: number, y: number, reach: number) {
  rosette(offWall(metal, [x, y, 0]), [0, 0, 0], 0.027, 0.006, 0.0112);
  spout(metal, [[x, y, 0.004], [x, y, reach], [x, y - 0.03, reach]], 0.0112, 0.022);
  for (const side of [-1, 1]) {
    const handle = offWall(metal, [x + side * 0.105, y, 0]);
    rosette(handle, [0, 0, 0], 0.024, 0.006, 0.0135);
    post(handle, [0, 0.004, 0], 0.0135, 0.034);
    post(handle, [0, 0.0395, 0], 0.0145, 0.018);
    metal.tube([[x + side * 0.105, y, 0.0485], [x + side * 0.168, y + 0.008, 0.052]], 0.0036, { segments: 9 });
  }
}

/** Outline of a cutout or of a bowl below it, counter-clockwise from above, with corners along its sides too. */
function ring(w: number, d: number, r: number) {
  const corners = roundedRectangle(w, d, r);
  return corners.flatMap((point, i) => {
    if (i % 5 !== 4) return [point];
    const next = corners[(i + 1) % corners.length];
    return [0, 1 / 3, 2 / 3].map((t): [number, number] => [point[0] + (next[0] - point[0]) * t, point[1] + (next[1] - point[1]) * t]);
  });
}

/** Wall of a hole or bowl through these rings, from the top down, facing in. */
function bowlOf(builder: MeshBuilder, x: number, z: number, rings: Array<{ w: number; d: number; r: number; y: number }>) {
  const lines = rings.map(({ w, d, r }) => ring(w, d, r));
  const around = lines[0].length;
  builder.surface(around, rings.length - 1, (u, v) => {
    const row = Math.round(v * (rings.length - 1));
    const [px, pz] = lines[row][Math.round(u * around) % around];
    return [x + px, rings[row].y, z - pz];
  });
}

/** Counter with rounded cutouts, with the same eased edges as a box. */
function cutCounter(stone: MeshBuilder, x: number, basins: Basin[], r: number, random: () => number) {
  const e = 0.0015;
  const [y0, y1, w, d, h] = [TOP - SLAB, TOP, (x - e) * 2, DEEP - e, SLAB - e];
  // The grain runs along the counter and folds over its front edge.
  const [along, over] = [random() * 7, random() * 7];
  const step = 0.05;
  const holes = basins.map(({ x: cx, half, z0, z1 }) => ({ u0: cx - half + x - e, u1: cx + half + x - e, v0: d - z1, v1: d - z0 }));
  stone.quad([-x + e, y1, d], [w, 0, 0], [0, 0, -d], { step, turnGrain: true, uv: [along, over], holes });
  stone.quad([-x + e, y1 - e, DEEP], [w, 0, 0], [0, e, -e], { step, turnGrain: true, uv: [along, over - e * 1.4] });
  stone.quad([-x + e, y0, DEEP], [w, 0, 0], [0, h, 0], { step, turnGrain: true, uv: [along, over - e * 1.4 - h] });
  for (const side of [1, -1]) {
    // From front to back on the right, from back to front on the left.
    const from = side > 0 ? d : 0;
    const run: Vec3 = [0, 0, -side * d];
    stone.quad([side * x, y1 - e, from], run, [-side * e, e, 0], { step });
    stone.quad([side * x, y0, from], run, [0, h, 0], { step });
    stone.quad([side > 0 ? x - e : -x, y0, side > 0 ? DEEP : d], [e, 0, -side * e], [0, h, 0], { step });
    const n = Math.sqrt(1 / 3);
    const corner = [[side * (x - e), y1, d], [side * (x - e), y1 - e, DEEP], [side * x, y1 - e, d]].map((p) => stone.vertex(p as Vec3, [side * n, n, n], along, over));
    stone.triangle(corner[0], corner[side > 0 ? 1 : 2], corner[side > 0 ? 2 : 1]);
  }
  stone.quad([-x, y0, 0], [x * 2, 0, 0], [0, 0, DEEP], { step: 0.12, holes: basins.map(({ x: cx, half, z0, z1 }) => ({ u0: cx - half + x, u1: cx + half + x, v0: z0, v1: z1 })) });
  for (const { x: cx, half, z0, z1 } of basins) {
    const [cz, long] = [(z0 + z1) / 2, z1 - z0];
    bowlOf(stone, cx, cz, [{ w: half * 2, d: long, r, y: y1 }, { w: half * 2, d: long, r, y: y0 }]);
    // The quad can only leave out a rectangle: its corners are filled up to the rounding.
    const outline = roundedRectangle(half * 2, long, r);
    [0, 1, 2, 3].forEach((quarter) => {
      const flat = ([px, pz]: [number, number]) => stone.vertex([cx + px, y1, cz - pz], [0, 1, 0], over + d - cz + pz, along + cx + px + x - e);
      const tip = flat([quarter === 0 || quarter === 3 ? half : -half, quarter < 2 ? long / 2 : -long / 2]);
      const arc = outline.slice(quarter * 5, quarter * 5 + 5).map(flat);
      for (let i = 0; i < 4; i += 1) stone.triangle(tip, arc[i + 1], arc[i]);
    });
  }
}

/** Porcelain bowl glued under the cutout, a hand's width deep and falling to the drain. */
function undermountBowl(b: ElementBuilder, { x, half, z0, z1 }: Basin, r: number) {
  const y = TOP - SLAB;
  const [w, d, z] = [half * 2, z1 - z0, (z0 + z1) / 2];
  // How far inside the cutout, how far below the counter, and the radius of the corners. The rim reaches under the stone everywhere.
  const rows: Vec3[] = [[-0.004, 0.0006, r + 0.002], [0, 0.03, r + 0.006], [0.008, 0.092, 0.042], [0.018, 0.112, 0.048], [0.036, 0.124, 0.048], [0.08, 0.13, 0.036], [0.12, 0.133, 0.02]];
  bowlOf(b.part("basins", "porcelain", { cellSize: 0.12 }), x, z, [
    ...rows.map(([inset, down, corner]) => ({ w: w - inset * 2, d: d - inset * 2, r: corner, y: y - down })),
    { w: 0.006, d: 0.006, r: 0.001, y: y - 0.135 },
  ]);
  popUp(b.part("faucet", "metal", SLIM), [x, y - 0.134, z], 0.033);
}

/** Basin of the counter's own stone: a slope that lets the water run into a slot at the back. */
function rampBasin(b: ElementBuilder, stone: MeshBuilder, { x, half, z0, z1 }: Basin) {
  const [front, back, slot, lip] = [0.03, 0.088, 0.016, 0.014];
  const [w, d] = [half * 2, z1 - z0];
  const step = 0.05;
  stone.quad([x + half, TOP - front, z1], [-w, 0, 0], [0, front - SLAB, 0], { step });
  stone.quad([x - half, TOP - back, z0], [w, 0, 0], [0, back - SLAB, 0], { step, turnGrain: true });
  stone.quad([x - half, TOP - back, z1], [0, 0, -d], [0, back - SLAB, 0], { step, turnGrain: true });
  stone.quad([x + half, TOP - back, z0], [0, 0, d], [0, back - SLAB, 0], { step, turnGrain: true });
  stone.quad([x - half, TOP - front, z1], [w, 0, 0], [0, front + lip - back, slot - d], { step, turnGrain: true });
  stone.quad([x + half, TOP - back, z0 + slot], [-w, 0, 0], [0, lip, 0], { step: 0.2 });
  b.part("faucet", "metal", SLIM).box([x - half, TOP - back - 0.01, z0], [x + half, TOP - back + 0.002, z0 + slot], { step: 0.2, bevel: 0, skip: ["-y", "-z", "+z", "-x", "+x"] });
}

/** What stands on a used but tidy counter, in the free places beside and between the basins. */
function dressCounter(b: ElementBuilder, x: number, basins: Basin[]) {
  const random = seededRandom(b.element.id);
  const edges = [-x, ...basins.flatMap((basin) => [basin.x - basin.half, basin.x + basin.half]), x];
  const free = basins.map((_, i) => [edges[i * 2], edges[i * 2 + 1]]).concat([[edges[edges.length - 2], x]]);
  const wide = ([from, to]: number[]) => to - from;
  const last = free[free.length - 1];
  if (wide(last) > 0.2) {
    const [w, d, h] = [Math.min(0.235, wide(last) - 0.05), 0.17, 0.036];
    const at = (last[0] + x) / 2 + 0.01;
    const towels = b.part("towels", TERRY, { cellSize: 0.1 });
    for (let i = 0; i < 3; i += 1) foldedTowel(towels, [at + (random() - 0.5) * 0.008, TOP + i * (h - 0.0015), 0.2 + (random() - 0.5) * 0.008], w - i * 0.004, d, h, random);
  }
  // The first of the widest places that are left.
  const best = free.slice(0, -1).reduce((a, c) => (wide(c) > wide(a) + 0.01 ? c : a));
  const middle = (best[0] + best[1]) / 2;
  const both = wide(best) > 0.5;
  if (wide(best) > 0.31) tray(b, [both ? middle - 0.055 : middle, TOP, 0.165]);
  if (both) budVase(b, [middle + 0.155, TOP, 0.115], random);
}

/** Small vase with a narrow neck and a sprig in it. */
function budVase(b: ElementBuilder, [x, y, z]: Vec3, random: () => number) {
  revolve(
    b.part("jars", "ceramic-sand", { cellSize: 0.1 }),
    [x, y, z],
    [[0.02, 0], [0.025, 0.0025], [0.0345, 0.022], [0.037, 0.04], [0.0335, 0.06], [0.0205, 0.084], [0.0125, 0.1], [0.0105, 0.116], [0.0122, 0.1275], [0.0125, 0.1295], [0.0108, 0.13], [0.0092, 0.126], [0.0085, 0.1]],
    24,
  );
  sprig(b.part("sprig", "leaf-olive", SLIM), [x + 0.002, y + 0.1, z], 0.2, random);
}

/** Stone tray with a soap dispenser, a candle in a jar and a ring dish. */
function tray(b: ElementBuilder, [x, y, z]: Vec3) {
  const dark = b.part("tray", "stone-black", SLIM);
  dark.placed(turned([x, y, z], "x", -90)).slab(roundedRectangle(0.27, 0.115, 0.012), 0.0004, 0.0095, { bevel: 0.0012 });

  const metal = b.part("faucet", "metal", SLIM);
  const ceramic = b.part("jars", "ceramic-sand", { cellSize: 0.1 });
  const floor = y + 0.0097;
  const soap: Vec3 = [x - 0.084, floor, z - 0.002];
  revolve(ceramic, soap, [[0.031, 0], [0.034, 0.003], [0.0345, 0.01], [0.0345, 0.092], [0.033, 0.103], [0.027, 0.112], [0.0155, 0.1165], [0.0125, 0.119], [0, 0.119]], 24);
  post(metal, [soap[0], floor + 0.1185, soap[2]], 0.0135, 0.014);
  post(metal, [soap[0], floor + 0.13, soap[2]], 0.0042, 0.024, 9);
  post(metal, [soap[0], floor + 0.152, soap[2]], 0.0088, 0.0085, 14);
  metal.tube([[soap[0], floor + 0.1568, soap[2]], [soap[0] + 0.012, floor + 0.1568, soap[2] + 0.03], [soap[0] + 0.0165, floor + 0.151, soap[2] + 0.041]], 0.0036, { segments: 9 });

  const jar: Vec3 = [x + 0.003, floor, z - 0.006];
  // The wax is as white as the jar, and needs no part of its own.
  const white = b.part("basins", "porcelain", { cellSize: 0.12 });
  revolve(white, jar, [[0.033, 0], [0.036, 0.003], [0.0365, 0.01], [0.0365, 0.076], [0.036, 0.0785], [0.034, 0.0785], [0.0333, 0.076], [0.033, 0.058]], 24);
  white.lathe(jar, [[0.0333, 0.0595], [0.02, 0.0585], [AXIS, 0.0585]], 20);
  dark.tube([[jar[0], floor + 0.058, jar[2]], [jar[0] + 0.0015, floor + 0.069, jar[2] + 0.001]], 0.0011, { segments: 6 });

  revolve(ceramic, [x + 0.09, floor, z + 0.006], [[0.014, 0], [0.024, 0.0035], [0.0335, 0.014], [0.0338, 0.0155], [0.0325, 0.0158], [0.023, 0.0068], [0, 0.0045]], 22);
  const band = metal.placed(turned([x + 0.088, floor + 0.0068, z + 0.008], "x", 8));
  band.tube(Array.from({ length: 16 }, (_, i): Vec3 => [Math.cos((i / 16) * Math.PI * 2) * 0.0095, 0.0012, Math.sin((i / 16) * Math.PI * 2) * 0.0095]), 0.0011, { segments: 6, closed: true });
}

export const vanityElement: ElementDefinition = {
  kind: "vanity",
  label: "Vanity and mirror",
  group: "Kitchen and bath",
  mount: "wall",
  params: [
    length("width", "Width", feet(6), 0.6, 4),
    count("basins", "Basins", 2, 1, 3),
    choice("basinStyle", "Basin style", BASIN.vessel, [
      { value: BASIN.vessel, label: "Bowl on the counter" },
      { value: BASIN.undermount, label: "Undermount" },
      { value: BASIN.integrated, label: "Carved from the counter" },
    ]),
    choice("faucet", "Faucets", 0, [
      { value: 0, label: "On the counter" },
      { value: 1, label: "On the wall" },
    ]),
    toggle("floating", "Floating", true),
    length("backsplash", "Backsplash", inches(4), 0, 0.12),
    length("mirrorHeight", "Mirror height", inches(42), 0.4, 2),
    length("mirrorWidth", "Mirror width", inches(66), 0.4, 4),
    toggle("decor", "Styled", true),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinet", uses: ["cabinet"], default: "walnut-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "metal", label: "Fittings", uses: ["metal"], default: "metal-nickel" },
  ],
  size: (p) => ({ width: Math.max(p.width, p.mirrorWidth), height: 1.08 + p.mirrorHeight, depth: DEEP }),
  build(b) {
    const w = b.p("width");
    const x = w / 2;
    const bottom = b.p("floating") ? 0.3 : 0.08;
    const d = DEEP;
    const body = b.part("cabinet", "cabinet", { cellSize: 0.1 });
    if (!b.p("floating")) body.box([-x + 0.02, 0, 0.01], [x - 0.02, 0.08, d - 0.08], { step: 0.15, skip: ["-y", "-z", "+y"] });
    // Open at the top, where basins hang into it. The counter closes it.
    body.box([-x, bottom, 0], [x, TOP - SLAB - 0.0005, d - 0.042], { step: 0.07, skip: ["-z", "+y"] });
    pulls(b, cabinetFronts(b.part("fronts", "cabinet", { cellSize: 0.1 }), -x, x, bottom, TOP - 0.034, d - 0.04, 0.6, () => 2), d - 0.038, false);

    const style = b.p("basinStyle");
    const number = Math.min(b.p("basins"), Math.max(1, Math.floor(w / 0.6)));
    const half = style === BASIN.vessel ? 0.2 : Math.min(style === BASIN.undermount ? 0.25 : 0.28, w / number / 2 - 0.05);
    const basins = Array.from({ length: number }, (_, i): Basin => ({ x: -x + (w * (i + 0.5)) / number, half, z0: 0.13, z1: 0.45 }));
    const stone = b.part("counter", "counter", { cellSize: 0.1 });
    if (style === BASIN.vessel) stone.box([-x - 0.004, TOP - SLAB, 0], [x + 0.004, TOP, d], { step: 0.05, bevel: 0.002, grain: "x" });
    else cutCounter(stone, x + 0.004, basins, style === BASIN.undermount ? 0.028 : 0.003, seededRandom(`${b.element.id}/counter`));
    const splash = b.p("backsplash");
    if (splash > 0.015) stone.box([-x - 0.004, TOP, 0], [x + 0.004, TOP + splash, 0.018], { step: 0.05, bevel: 0.0015, grain: "x", skip: ["-y", "-z"] });

    const metal = b.part("faucet", "metal", SLIM);
    const onWall = b.p("faucet") === 1;
    for (const basin of basins) {
      if (style === BASIN.vessel) {
        const at: Vec3 = [basin.x, TOP, 0.3];
        revolve(b.part("basins", "porcelain", { cellSize: 0.12 }), at, BOWL, 48);
        popUp(metal, [at[0], TOP + 0.0142, at[2]], 0.033);
      } else if (style === BASIN.undermount) undermountBowl(b, basin, 0.028);
      else rampBasin(b, stone, basin);
      if (onWall) wallFaucet(metal, basin.x, TOP + 0.16, style === BASIN.vessel ? 0.215 : 0.2);
      else deckFaucet(metal, [basin.x, TOP, 0.07], style === BASIN.vessel ? FAUCETS.tall : FAUCETS.low);
    }
    if (b.p("decor")) dressCounter(b, x, basins);
    mirror(b);
    if (b.p("floating")) {
      b.slot("under", "toe-kick", "Under the vanity", [-x + 0.03, bottom - LENS, 0.26], [x - 0.03, bottom - LENS, 0.26], [0, -1, 0]);
    }
  },
};

/** Mirror held off the wall by a smaller backing, which carries the halo light. */
function mirror(b: ElementBuilder) {
  const mw = b.p("mirrorWidth") / 2;
  const m0 = 1.08;
  const m1 = Math.min(m0 + b.p("mirrorHeight"), b.room.height - 0.05);
  b.part("mirror-back", "metal", { cellSize: 0.2 }).box([-mw + 0.05, m0 + 0.05, 0], [mw - 0.05, m1 - 0.05, 0.03], { step: 0.12, skip: ["-z"] });
  // The slanted edge stays free of the pane, so it catches other light than the mirror does.
  const edge = 0.0024;
  b.part("mirror", "mirror", { cellSize: 0.2 }).box([-mw, m0, 0.03], [mw, m1, 0.037], { step: 0.12, bevel: edge });
  b.pane("mirror", "mirror", -mw + edge, mw - edge, m0 + edge, m1 - edge, 0.0375);
  const z = 0.017;
  const e = 0.05 - LENS;
  b.slot("mirror-top", "mirror", "Mirror halo, top", [-mw + 0.06, m1 - e, z], [mw - 0.06, m1 - e, z], [0, 1, 0]);
  b.slot("mirror-bottom", "mirror", "Mirror halo, bottom", [mw - 0.06, m0 + e, z], [-mw + 0.06, m0 + e, z], [0, -1, 0]);
  b.slot("mirror-left", "mirror", "Mirror halo, left", [-mw + e, m0 + 0.06, z], [-mw + e, m1 - 0.06, z], [-1, 0, 0]);
  b.slot("mirror-right", "mirror", "Mirror halo, right", [mw - e, m1 - 0.06, z], [mw - e, m0 + 0.06, z], [1, 0, 0]);
}
