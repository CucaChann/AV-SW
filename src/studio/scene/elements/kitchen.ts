/** Kitchen walls and islands. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { wallLength } from "../frames";
import { gridLines, roundCorners, roundedRectangle, turned, type BoxFace, type Frame, type MeshBuilder } from "../meshBuilder";
import { getFinish } from "../finishes";
import { ceilingOver, choice, LENS, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { bar, BOARD, cabinetFronts, frontStyle, GAP, pulls, pullStyle, stackOfFronts, type Front } from "./cabinetry";
import { bottles, cuttingBoards, lemons, linen, pot, shelfWare, soap, utensils } from "./kitchenware";

const COUNTER_HEIGHT = 0.92;
const TOE_HEIGHT = 0.1;
/** Stone of the kitchen wall: its thickness, and how far it comes out from the wall. */
const STONE = 0.04;
const COUNTER_DEPTH = 0.65;
/** Backs of the doors below and above the counter. */
const BASE_FRONT = 0.6;
const UPPER_FRONT = 0.341;
/** Underside of the doors above the counter. The cabinets themselves end a little higher, which hides the light there. */
const UPPER_BOTTOM = 1.42;
const VALANCE = 0.018;
/** Face of the backsplash. */
const SPLASH = 0.012;
/** End panels, as thick as the doors or a little less, and how far the counter goes past them. */
const PANEL = 0.018;
const PAST_PANEL = 0.008;
/** Pulls stay just inside the edge of the counter. */
const PULL_REACH = 0.029;
/** Stone is cut from slabs about this long. */
const SLAB_LENGTH = 3.1;
/** Edges of stone are eased by this much. */
const EASED_STONE = 0.0022;

const SOLID = { cellSize: 0.12 };
const SMALL = { cellSize: 0.3, occludes: false };

const APPLIANCES = { none: 0, dishwasher: 1, oven: 2, both: 3 } as const;
const COOKTOP = { glass: 0, gas: 1 } as const;
const FAUCET = { curved: 0, square: 1 } as const;

type Cutout = { x: number; w: number; d: number; back: number };
type Unit = { x0: number; x1: number; use: "door" | "drawers" | "sink" | "cooktop" | "dishwasher" };

const middleOf = ({ x0, x1 }: Unit) => (x0 + x1) / 2;
const widthOf = ({ x0, x1 }: Unit) => x1 - x0;

const WASHER = 0.6;
/** What is left between two cabinets goes to one of them if it is narrower than this. */
const NARROW = 0.15;
/** Wider cabinets have two doors. */
const ONE_DOOR = 0.62;

/** Even cabinets from x0 to x1. The one beside the cooktop has drawers. */
function evenly(x0: number, x1: number, drawers: "first" | "last" | null): Unit[] {
  const near = Math.max(1, Math.round((x1 - x0) / 0.52));
  // Three with one door each look calmer than two with a pair of narrow ones.
  const count = near > 1 && (x1 - x0) / near >= ONE_DOOR ? near + 1 : near;
  const wide = (x1 - x0) / count;
  const cooking = drawers === "first" ? 0 : drawers === "last" ? count - 1 : -1;
  return Array.from({ length: count }, (_, i) => ({ x0: x0 + wide * i, x1: x0 + wide * (i + 1), use: i === cooking && wide > 0.3 ? "drawers" : "door" }));
}

/** Cabinets from `from` to `to`: one in the middle of the sink and one of the cooktop, the rest as even as it goes. */
export function baseUnits(from: number, to: number, sink: Cutout | null, cooktop: number | null, dishwasher: boolean): Unit[] {
  const fixed: Unit[] = [];
  const add = (x0: number, x1: number, use: Unit["use"]) => fixed.push({ x0: Math.max(from, x0), x1: Math.min(to, x1), use });
  if (sink) add(sink.x - sink.w / 2 - 0.06, sink.x + sink.w / 2 + 0.06, "sink");
  if (cooktop !== null) add(cooktop - 0.4, cooktop + 0.4, "cooktop");
  if (sink && dishwasher) {
    const [{ x0, x1 }, next] = fixed;
    // To the right of the sink, or to the left where that is too narrow.
    if ((next?.x0 ?? to) - x1 >= WASHER) add(x1, x1 + WASHER, "dishwasher");
    else if (x0 - from >= WASHER) add(x0 - WASHER, x0, "dishwasher");
    fixed.sort((a, b) => a.x0 - b.x0);
  }
  const units: Unit[] = [];
  let x = from;
  let before: Unit | null = null;
  for (const unit of [...fixed, null]) {
    const end = unit?.x0 ?? to;
    if (end - x >= NARROW) units.push(...evenly(x, end, before?.use === "cooktop" ? "first" : unit?.use === "cooktop" ? "last" : null));
    else if (unit && (unit.use !== "dishwasher" || !before)) unit.x0 = x;
    else if (before) before.x1 = end;
    if (!unit) break;
    units.push(unit);
    x = unit.x1;
    before = unit;
  }
  return units;
}

/** Where the pull of a single door is. Neighbors open away from each other, and the last one is hinged at the end of the wall. */
const pullSide = (units: Unit[], index: number) => (index % 2 === 0 && index < units.length - 1 ? "right" : "left");

/** Fronts of one cabinet, without the gaps between them. */
function frontsOf(unit: Unit, y0: number, y1: number, single: "left" | "right"): Front[] {
  const { x0, x1, use } = unit;
  if (use === "dishwasher") return [{ x0, x1, y0, y1, pull: "across" }];
  if (use === "drawers" || use === "cooktop") {
    // Two deep ones below a shallow one, at the same heights all along the wall.
    const heights = [0, 0.4, 0.8, 1].map((share) => y0 + (y1 - y0) * share);
    return heights.slice(1).map((high, i) => ({ x0, x1, y0: heights[i], y1: high, pull: "across" }));
  }
  if (use === "door" && x1 - x0 < ONE_DOOR) return [{ x0, x1, y0, y1, pull: single }];
  const middle = (x0 + x1) / 2;
  return [
    { x0, x1: middle, y0, y1, pull: "right" },
    { x0: middle, x1, y0, y1, pull: "left" },
  ];
}

/** Where slabs of stone meet: at a joint between cabinets, away from what is cut into them. */
function stoneJoints(x: number, units: Unit[], cuts: Array<[number, number]>) {
  const pieces = Math.ceil((x * 2) / SLAB_LENGTH);
  const free = units.slice(1).map((unit) => unit.x0).filter((at) => cuts.every(([from, to]) => at < from - 0.05 || at > to + 0.05));
  return Array.from({ length: pieces - 1 }, (_, i) => {
    const wanted = -x + (x * 2 * (i + 1)) / pieces;
    return free.reduce((best, at) => (Math.abs(at - wanted) < Math.abs(best - wanted) ? at : best), free[0] ?? wanted);
  }).filter((at, i, all) => all.indexOf(at) === i);
}

/** The same mesh, drawn on from another slab: the pattern of stone is picked by plane. */
function fromSlab(builder: MeshBuilder, index: number) {
  const back = index * 0.008;
  const slab = builder.placed({ origin: [0, -back, -back], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
  return (min: Vec3, max: Vec3, step: number, bevel: number, skip: BoxFace[]) =>
    slab.box([min[0], min[1] + back, min[2] + back], [max[0], max[1] + back, max[2] + back], { step, bevel, skip, grain: "y" });
}

/** Half the width of the joint between two slabs. */
const JOINT = 0.0004;

/** Worktop with the sink cut into it. */
function worktop(b: ElementBuilder, x: number, sink: Cutout | null, joints: number[]) {
  const stone = b.part("counter", "counter", SOLID);
  const [y0, y1] = [COUNTER_HEIGHT - STONE, COUNTER_HEIGHT];
  const deep = [0, ...(sink ? [sink.back, sink.back + sink.d] : []), BASE_FRONT, COUNTER_DEPTH];
  const ends = [-x, ...joints, x];
  ends.slice(1).forEach((end, i) => {
    const slab = fromSlab(stone, i);
    const [from, to] = [ends[i] + (i > 0 ? JOINT : 0), end - (i < joints.length ? JOINT : 0)];
    const cut = sink && sink.x > from && sink.x < to ? sink : null;
    const across = cut ? [from, cut.x - cut.w / 2, cut.x + cut.w / 2, to] : [from, to];
    // Pieces side by side share the lines of their grids, so no crack shows between them.
    for (let k = 0; k + 1 < across.length; k += 1) {
      for (let j = 0; j + 1 < deep.length; j += 1) {
        if (cut && k === 1 && j === 1) continue;
        const front = j + 2 === deep.length;
        const skip: BoxFace[] = ["-z"];
        if (!front) skip.push("+z", "-y");
        if (k > 0 || i > 0) skip.push("-x");
        if (k + 2 < across.length || i < joints.length) skip.push("+x");
        slab([across[k], y0, deep[j]], [across[k + 1], y1, deep[j + 1]], 0.055, EASED_STONE, skip);
      }
    }
    if (i === joints.length) return;
    // Filled with resin, a little below the surface.
    stone.quad([end - 0.002, y1 - 0.001, COUNTER_DEPTH - 0.001], [0.004, 0, 0], [0, 0, 0.001 - COUNTER_DEPTH], { step: 0.1 });
    stone.quad([end - 0.002, y0, COUNTER_DEPTH - 0.001], [0.004, 0, 0], [0, STONE - 0.001, 0], { step: 0.1 });
  });
  // Underside where the stone goes past the end panels.
  for (const x0 of [-x, x - PAST_PANEL - 0.002]) stone.quad([x0, y0, 0], [PAST_PANEL + 0.002, 0, 0], [0, 0, BASE_FRONT], { step: 0.2 });
  if (!sink) return;
  const at = (dx: number, y: number, dz: number): Vec3 => [sink.x + dx, y, sink.back + sink.d / 2 + dz];
  const edge = cutoutEdge(sink.w, sink.d, CORNER);
  // Stone in the corners of the cut, and its polished edge.
  [0, 1, 2, 3].forEach((corner) => {
    const [sx, sz] = [corner === 0 || corner === 3 ? 1 : -1, corner < 2 ? -1 : 1];
    const arc = Array.from({ length: ARC + 1 }, (_, k) => arcPoint(sink.w, sink.d, CORNER, corner, k / ARC));
    const [first, ...rest] = [[(sx * sink.w) / 2, (sz * sink.d) / 2], ...arc].map(([dx, dz]) => stone.vertex(at(dx, y1, dz), [0, 1, 0], dz, dx));
    rest.slice(1).forEach((_, k) => stone.triangle(first, rest[k + 1], rest[k]));
  });
  stone.surface(edge.length, 1, (u, v) => {
    const [dx, dz] = edge[Math.round(u * edge.length) % edge.length];
    return at(dx, v === 0 ? y1 : y0, dz);
  });
  bowl(b, sink);
}

/** Corner radius of a sink, and corners of the mesh along it. */
const CORNER = 0.022;
const ARC = 3;

/** Point on a rounded corner of a w x d rectangle seen from above; corners run counter-clockwise from the back right. */
function arcPoint(w: number, d: number, r: number, corner: number, share: number): [number, number] {
  const [sx, sz] = [corner === 0 || corner === 3 ? 1 : -1, corner < 2 ? -1 : 1];
  const angle = ((corner + share) * Math.PI) / 2;
  return [sx * (w / 2 - r) + Math.cos(angle) * r, sz * (d / 2 - r) - Math.sin(angle) * r];
}

/** Outline of a sink from above, always with the same number of corners. */
function cutoutEdge(w: number, d: number, r: number): Array<[number, number]> {
  return [0, 1, 2, 3].flatMap((corner) => {
    const arc = Array.from({ length: ARC + 1 }, (_, k) => arcPoint(w, d, r, corner, k / ARC));
    const [from, to] = [arc[ARC], arcPoint(w, d, r, (corner + 1) % 4, 0)];
    const parts = corner % 2 === 0 ? 5 : 3;
    const side = Array.from({ length: parts - 1 }, (_, k): [number, number] => [from[0] + ((to[0] - from[0]) * (k + 1)) / parts, from[1] + ((to[1] - from[1]) * (k + 1)) / parts]);
    return [...arc, ...side];
  });
}

/** Bowl hung under the stone, with a strainer in its drain. */
function bowl(b: ElementBuilder, sink: Cutout) {
  const [cx, cz] = [sink.x, sink.back + sink.d / 2];
  const rim = COUNTER_HEIGHT - STONE - 0.0004;
  const floor = COUNTER_HEIGHT - 0.235;
  const drain = 0.044;
  // How far in from the cut in the stone, height and corner radius. A narrow rim shows below the stone.
  const rows: Array<[number, number, number]> = [
    [-0.004, rim, CORNER + 0.004],
    [0.0035, rim, CORNER - 0.002],
    [0.0052, rim - 0.003, CORNER - 0.003],
    [0.0065, rim - 0.07, CORNER],
    [0.009, floor + 0.026, CORNER + 0.002],
    [0.0165, floor + 0.007, CORNER + 0.004],
    [0.034, floor + 0.0015, CORNER + 0.008],
    [0.06, floor + 0.0006, CORNER + 0.02],
  ];
  const rings = rows.map(([inset, y, r]) => cutoutEdge(sink.w - inset * 2, sink.d - inset * 2, r).map(([dx, dz]): Vec3 => [cx + dx, y, cz + dz]));
  // Brushed around the sides.
  const around = rings[0].length;
  const steel = b.part("sink", "metal", SOLID);
  steel.surface(rings.length - 1, around, (u, v) => rings[Math.round(u * (rings.length - 1))][(around * 2 - 1 - Math.round(v * around)) % around], [0.27, (sink.w + sink.d) * 2]);
  bowlFloor(steel, rings[rings.length - 1], [cx, floor - 0.003, cz], drain);
  const metal = b.part("pulls", "metal", SMALL);
  const y = floor - 0.003;
  metal.lathe([cx, y, cz], [[drain + 0.002, -0.001], [drain, 0.0014], [0.036, 0.0014], [0.0335, -0.009]], 24);
  b.part("dark", "rubber-black", { cellSize: 0.3 }).disc([cx, y - 0.0085, cz], 0.0345, [0, 1, 0], 16);
  metal.lathe([cx, y, cz], [[0.027, -0.008], [0.0262, -0.0045], [0.0075, -0.0035], [0.0055, 0.005], [0.0075, 0.0085], [0, 0.0095]], 18);
}

/** Floor of a sink from `edge` in and down to a round drain, brushed along its length. */
function bowlFloor(steel: MeshBuilder, edge: Vec3[], [cx, y, cz]: Vec3, drain: number) {
  const rings = [0, 0.55, 1].map((share) =>
    edge.map(([px, py, pz]) => {
      const inward = share * (1 - drain / Math.hypot(px - cx, pz - cz));
      const [x, z] = [px + (cx - px) * inward, pz + (cz - pz) * inward];
      return steel.vertex([x, py + (y - py) * share, z], [0, 1, 0], z, x);
    }),
  );
  rings.slice(1).forEach((inner, k) =>
    inner.forEach((own, i) => {
      const next = (i + 1) % edge.length;
      steel.triangle(rings[k][i], rings[k][next], inner[next]);
      steel.triangle(rings[k][i], inner[next], own);
    }),
  );
}

/** Faucet with a lever and a spray head that pulls out, over the middle of the sink. */
function faucet(b: ElementBuilder, x: number, z: number, style: number) {
  const metal = b.part("pulls", "metal", SMALL);
  const y = COUNTER_HEIGHT;
  metal.lathe([x, y, z], [[0.0275, 0], [0.027, 0.004], [0.0225, 0.0062], [0.0215, 0.055], [0.0205, 0.115], [0.0185, 0.121], [0.0125, 0.1225]], 22);
  const reach = 0.215;
  const high = style === FAUCET.square ? 0.36 : 0.4;
  const tip = y + (style === FAUCET.square ? 0.245 : 0.262);
  const spout: Vec3[] =
    style === FAUCET.square
      ? roundCorners([[x, y + 0.12, z], [x, y + high, z], [x, y + high, z + reach], [x, tip, z + reach]], 0.022, 5)
      : roundCorners([[x, y + 0.12, z], [x, y + high, z], [x, y + high, z + reach], [x, tip, z + reach]], reach / 2, 9);
  metal.tube(spout, 0.0118, { segments: 12, caps: false });
  // The head sits in a collar, with a hair of a joint above it.
  metal.lathe([x, tip - 0.092, z + reach], [[0.0125, 0], [0.0158, 0.0015], [0.0164, 0.02], [0.0152, 0.075], [0.0138, 0.0835], [0.0118, 0.0845]], 16);
  metal.lathe([x, tip - 0.006, z + reach], [[0.0118, 0], [0.0142, 0.001], [0.0142, 0.0085], [0.0118, 0.0095]], 16);
  const dark = b.part("dark", "rubber-black", { cellSize: 0.3 });
  dark.lathe([x, tip - 0.0085, z + reach], [[0.0121, 0], [0.0121, 0.003]], 14);
  dark.disc([x, tip - 0.0915, z + reach], 0.0126, [0, -1, 0], 12);
  // Lever on the right, tilted up and a little forward.
  metal.placed(turned([x + 0.0185, y + 0.084, z], "z", -90)).lathe([0, 0, 0], [[0.0125, 0], [0.0125, 0.017], [0.011, 0.0195], [0, 0.02]], 14);
  metal.tube([[x + 0.0305, y + 0.086, z], [x + 0.044, y + 0.176, z + 0.012]], 0.0046, { segments: 8, taper: (t) => 1 + t * 0.12 });
}

/** Black glass with a beveled edge, level with the stone but for its own bevel. */
function glassCooktop(b: ElementBuilder, x: number) {
  const top = COUNTER_HEIGHT + 0.0022;
  const [half, back, front] = [0.38, 0.076, 0.586];
  b.part("cooktop", "cooktop-glass", SOLID).box([x - half, COUNTER_HEIGHT - 0.002, back], [x + half, top, front], { step: 0.09, bevel: 0.0018, skip: ["-y"] });
  const print = b.part("print", "cooktop-print", SMALL);
  const y = top + 0.0003;
  for (const [dx, z, r] of [[-0.2, 0.2, 0.072], [-0.2, 0.415, 0.1], [0.2, 0.2, 0.1], [0.2, 0.425, 0.072]]) ring(print, [x + dx, y, z], r, 0.0014);
  // Touch controls along the front.
  for (let i = 0; i < 9; i += 1) print.quad([x - 0.062 + i * 0.0135, y, front - 0.026], [0.009, 0, 0], [0, 0, -0.0016], { step: Infinity });
  for (const dx of [-0.1, 0.095]) ring(print, [x + dx, y, front - 0.027], 0.0055, 0.0013);
}

/** Flat ring facing up. */
function ring(builder: MeshBuilder, [x, y, z]: Vec3, r: number, wide: number) {
  const segments = r > 0.02 ? 44 : 14;
  const first = builder.vertexCount;
  for (let i = 0; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    for (const at of [r - wide, r]) builder.vertex([x + Math.cos(angle) * at, y, z - Math.sin(angle) * at], [0, 1, 0], at, angle * r);
  }
  for (let i = 0; i < segments; i += 1) {
    const a = first + i * 2;
    builder.triangle(a, a + 1, a + 3);
    builder.triangle(a, a + 3, a + 2);
  }
}

/** Steel tray with five burners, cast-iron grates in three pieces, and knobs along the front. */
function gasCooktop(b: ElementBuilder, x: number) {
  const [half, back, front] = [0.38, 0.07, 0.592];
  const top = COUNTER_HEIGHT + 0.009;
  b.part("tray", "metal-nickel", SOLID).box([x - half, COUNTER_HEIGHT + 0.0004, back], [x + half, top, front], { step: 0.1, bevel: 0.0024, skip: ["-y"] });
  const iron = b.part("grates", "metal-black", { cellSize: 0.2 });
  const burners: Array<[number, number, number]> = [[-0.25, 0.185, 0.034], [-0.25, 0.42, 0.027], [0, 0.29, 0.047], [0.25, 0.185, 0.027], [0.25, 0.42, 0.034]];
  for (const [dx, z, r] of burners) {
    iron.lathe([x + dx, top, z], [[r * 1.25, 0], [r * 1.2, 0.007], [r * 0.92, 0.009], [r * 0.92, 0.013], [r, 0.0145], [r * 0.97, 0.02], [r * 0.3, 0.0225], [0, 0.0228]], 20);
  }
  const [low, high] = [top + 0.026, top + 0.037];
  const rail = (x0: number, z0: number, x1: number, z1: number) => iron.box([x0, low, z0], [x1, high, z1], { step: 0.3, bevel: 0.0018 });
  for (const dx of [-0.25, 0, 0.25]) {
    const [x0, x1, z0, z1] = [x + dx - 0.119, x + dx + 0.119, 0.085, 0.53];
    for (const z of [z0, z1 - 0.011]) rail(x0, z, x1, z + 0.011);
    for (const px of [x0, x1 - 0.011]) rail(px, z0 + 0.0112, px + 0.011, z1 - 0.0112);
    for (const share of dx === 0 ? [0.28, 0.72] : [0.23, 0.5, 0.77]) rail(x0 + 0.0112, z0 + (z1 - z0) * share - 0.005, x1 - 0.0112, z0 + (z1 - z0) * share + 0.005);
    for (const px of [x0 + 0.001, x1 - 0.011]) for (const pz of [z0 + 0.001, z1 - 0.011]) iron.box([px, top, pz], [px + 0.01, low + 0.001, pz + 0.01], { step: 0.3, skip: ["-y", "+y"] });
  }
  for (let i = 0; i < 5; i += 1) iron.lathe([x - 0.17 + i * 0.085, top, 0.561], [[0.0185, 0], [0.0165, 0.004], [0.0155, 0.022], [0.0135, 0.0245], [0, 0.0248]], 16);
}

/** Oven door with its controls above it, in the front of a cabinet. */
function oven(b: ElementBuilder, unit: Unit, y0: number, y1: number) {
  const glass = b.part("cooktop", "cooktop-glass", SOLID);
  const [x0, x1] = [unit.x0 + GAP, unit.x1 - GAP];
  const split = y1 - 0.1;
  const face = BASE_FRONT + BOARD + 0.002;
  glass.box([x0, y0 + GAP, BASE_FRONT], [x1, split - GAP, face], { step: 0.12, bevel: 0, skip: ["-z"] });
  glass.box([x0, split + GAP, BASE_FRONT], [x1, y1 - GAP, face - 0.0004], { step: 0.12, bevel: 0, skip: ["-z"] });
  const y = split - 0.045;
  bar(b.part("pulls", "metal", SMALL), [x0 + 0.05, y, face], [x1 - 0.05, y, face], COUNTER_DEPTH - 0.001 - face);
  const print = b.part("print", "cooktop-print", SMALL);
  const [cx, cy] = [middleOf(unit), split + (y1 - split) / 2];
  for (let i = 0; i < 6; i += 1) print.quad([cx - 0.038 + i * 0.0135, cy - 0.001, face], [0.008, 0, 0], [0, 0.002, 0], { step: Infinity });
}

const isPale = (finish: string) => getFinish(finish).reflectance[1] > 0.18;

/** Outlet lying on its side, about as light as what it is set in, so that it doesn't draw the eye. */
function outlet(b: ElementBuilder, frame: Frame, behind: string) {
  const plate = b.part("plates", isPale(b.finish(behind)) ? "porcelain" : "enamel-dark", SMALL).placed(frame);
  plate.slab(roundedRectangle(0.118, 0.074, 0.004, 2), 0, 0.0035, { bevel: 0.0012 });
  plate.slab(roundedRectangle(0.067, 0.034, 0.002, 1), 0.0034, 0.0052, { bevel: 0.0008 });
  const dark = b.part("dark", "rubber-black", { cellSize: 0.3 }).placed(frame);
  for (const x of [-0.0185, 0.0185]) {
    for (const [dy, tall] of [[0.0062, 0.0085], [-0.0062, 0.0072]]) dark.quad([x - tall / 2, dy - 0.0008, 0.0055], [tall, 0, 0], [0, 0.0016, 0], { step: Infinity });
    dark.disc([x + 0.0098, 0, 0.0055], 0.0022, [0, 0, 1], 8);
  }
}

/** Panel at the end of a run, from `y0` up, with its front edge in line with the doors. Its inside shows below and beside them. */
function endPanel(cabinets: MeshBuilder, side: 1 | -1, from: number, to: number, y0: number, y1: number, face: number, skip: BoxFace[]) {
  const [x0, x1] = side > 0 ? [from, to] : [-to, -from];
  cabinets.box([x0, y0, 0], [x1, y1, face], { step: 0.09, bevel: 0.0014, grain: "y", skip: ["-z", ...skip] });
}

/** Whether the end of the run is in a corner of the room. */
function meetsWall({ element, room }: ElementBuilder, x: number, side: 1 | -1) {
  return element.wall !== null && Math.abs(wallLength(room, element.wall) / 2 - side * element.along - x) < 0.002;
}

const kitchenElement: ElementDefinition = {
  kind: "kitchen",
  label: "Kitchen wall",
  group: "Kitchen and bath",
  mount: "wall",
  params: [
    length("width", "Width", feet(13), 0.9, 10),
    choice("uppers", "Above the counter", 1, [
      { value: 0, label: "Nothing" },
      { value: 1, label: "Wall cabinets" },
      { value: 2, label: "Open shelves" },
    ]),
    length("upperHeight", "Cabinet height", inches(36), 0.4, 1.6),
    frontStyle(),
    pullStyle(),
    toggle("sink", "Sink", true),
    choice("faucet", "Faucet", FAUCET.curved, [
      { value: FAUCET.curved, label: "Curved" },
      { value: FAUCET.square, label: "Square" },
    ]),
    toggle("cooktop", "Cooktop", true),
    choice("burners", "Cooktop type", COOKTOP.glass, [
      { value: COOKTOP.glass, label: "Black glass" },
      { value: COOKTOP.gas, label: "Gas" },
    ]),
    choice("appliances", "Built in", APPLIANCES.none, [
      { value: APPLIANCES.none, label: "Nothing" },
      { value: APPLIANCES.dishwasher, label: "Dishwasher" },
      { value: APPLIANCES.oven, label: "Oven" },
      { value: APPLIANCES.both, label: "Dishwasher and oven" },
    ]),
    toggle("styled", "Styled", true),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinets", uses: ["cabinet"], default: "oak-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "splash", label: "Backsplash", uses: ["wall", "counter"], default: "marble-white" },
    { key: "metal", label: "Hardware", uses: ["metal"], default: "metal-brass" },
  ],
  size: (p) => ({ width: p.width, height: p.uppers === 1 ? UPPER_BOTTOM + p.upperHeight : 2.1, depth: 0.665 }),
  build(b) {
    const w = b.p("width");
    const x = w / 2;
    const uppers = b.p("uppers");
    const built = b.p("appliances");
    const style = b.p("front");
    const pull = { style: b.p("pull"), reach: PULL_REACH };
    const cabinets = b.part("cabinets", "cabinet", SOLID);
    const dark = b.part("dark", "rubber-black", { cellSize: 0.3 });
    const under = COUNTER_HEIGHT - STONE;

    const sink: Cutout | null = b.p("sink") && w > 1.4 ? { x: w > 2.4 ? -w * 0.18 : 0, w: 0.72, d: 0.4, back: 0.12 } : null;
    const cooktop = b.p("cooktop") && w > 2.4 ? w * 0.22 : null;
    const inner = x - PAST_PANEL - PANEL;
    const units = baseUnits(-inner, inner, sink, cooktop, built === APPLIANCES.dishwasher || built === APPLIANCES.both);

    // Base cabinets: plinth, underside, end panels, and darkness behind the doors.
    cabinets.box([-inner, 0, 0.01], [inner, TOE_HEIGHT, 0.54], { step: 0.15, skip: ["-y", "-z", "+y", "-x", "+x"] });
    cabinets.quad([-inner, TOE_HEIGHT, 0], [inner * 2, 0, 0], [0, 0, BASE_FRONT], { step: 0.15 });
    dark.quad([-inner, TOE_HEIGHT, BASE_FRONT - 0.001], [inner * 2, 0, 0], [0, under - TOE_HEIGHT, 0], { step: Infinity });
    // In a corner of the room the panel is a filler, and goes up to the wall.
    for (const side of [1, -1] as const) endPanel(cabinets, side, inner, inner + PANEL + (meetsWall(b, x, side) ? PAST_PANEL : 0), 0, under, BASE_FRONT + BOARD, ["-y", "+y"]);
    const [low, high] = [TOE_HEIGHT, under - 0.002];
    const fronts = units.flatMap((unit, i) => {
      const all = frontsOf(unit, low, high, pullSide(units, i));
      if (unit.use !== "cooktop" || (built !== APPLIANCES.oven && built !== APPLIANCES.both)) return stacks(cabinets, all, i, BASE_FRONT, style);
      const split = high - 0.62;
      oven(b, unit, split, high);
      return stackOfFronts(cabinets, [{ ...unit, y0: low, y1: split, pull: "none" }], BASE_FRONT, i, style);
    });
    pulls(b, fronts, BASE_FRONT + 0.002, false, pull);

    const joints = stoneJoints(x, units, [
      ...(sink ? [[sink.x - sink.w / 2, sink.x + sink.w / 2] as [number, number]] : []),
      ...(cooktop === null ? [] : [[cooktop - 0.38, cooktop + 0.38] as [number, number]]),
    ]);
    worktop(b, x, sink, joints);
    if (sink) faucet(b, sink.x, 0.062, b.p("faucet"));
    if (cooktop !== null) (b.p("burners") === COOKTOP.gas ? gasCooktop : glassCooktop)(b, cooktop);

    // The backsplash stands on the counter, with a joint too thin to see into.
    const splashTop = uppers === 1 ? UPPER_BOTTOM + VALANCE : Math.min(2.1, b.room.height - 0.02);
    const splash = b.part("splash", "splash", SOLID);
    const ends = [-x + 0.001, ...joints, x - 0.001];
    ends.slice(1).forEach((end, i) =>
      fromSlab(splash, i)([ends[i] + (i > 0 ? JOINT : 0), COUNTER_HEIGHT + 0.0006, 0], [end - (i < joints.length ? JOINT : 0), splashTop, SPLASH], 0.045, 0.0009, uppers === 1 ? ["-z", "+y"] : ["-z"]),
    );
    for (const at of outletSpots(x, sink, cooktop)) outlet(b, { origin: [at, 1.115, SPLASH], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, "splash");

    if (uppers === 1) wallCabinets(b, x, units, pull);
    else if (uppers === 2) {
      [1.42, 1.82].forEach((y, index) => {
        cabinets.box([-x, y, SPLASH], [x, y + 0.045, 0.29], { step: 0.045, bevel: 0.002, grain: "x", skip: ["-z"] });
        if (b.p("styled")) shelfWare(b, x, y + 0.0455, 0.15, index);
        b.slot(`shelf-${index + 1}`, "shelf", `Under shelf ${index + 1}`, [-x + 0.02, y - LENS, 0.25], [x - 0.02, y - LENS, 0.25], [0, -1, -0.3]);
      });
    }
    b.slot("toe", "toe-kick", "Toe-kick", [-x + 0.03, TOE_HEIGHT - LENS, 0.575], [x - 0.03, TOE_HEIGHT - LENS, 0.575], [0, -1, 0.3]);
    b.slot("nosing", "counter", "Under the counter edge", [-x + 0.02, under - LENS * 0.6, 0.637], [x - 0.02, under - LENS * 0.6, 0.637], [0, -1, 0]);
    if (b.p("styled")) dress(b, x, sink, cooktop);
  },
};

/** Fronts side by side in one cabinet share a sheet of veneer with those above and below them. */
function stacks(builder: MeshBuilder, fronts: Front[], unit: number, z: number, style: number) {
  const starts = [...new Set(fronts.map(({ x0 }) => x0))];
  return starts.flatMap((x0, i) => stackOfFronts(builder, fronts.filter((front) => front.x0 === x0), z, unit * 2 + i, style));
}

function wallCabinets(b: ElementBuilder, x: number, units: Unit[], pull: { style: number; reach: number }) {
  const cabinets = b.part("cabinets", "cabinet", SOLID);
  const height = Math.min(b.p("upperHeight"), b.room.height - UPPER_BOTTOM);
  const top = UPPER_BOTTOM + height;
  const bottom = UPPER_BOTTOM + VALANCE;
  const inner = x - PANEL;
  cabinets.box([-inner, bottom, 0], [inner, top, UPPER_FRONT - 0.002], { step: 0.09, bevel: 0, grain: "x", skip: ["-z", "+z", "-x", "+x"] });
  for (const side of [1, -1] as const) endPanel(cabinets, side, inner, x, UPPER_BOTTOM, top, UPPER_FRONT + BOARD, []);
  // The doors hang lower than the cabinets: dark in the gaps between them, wood on their backs.
  const low = UPPER_BOTTOM + GAP;
  b.part("dark", "rubber-black", { cellSize: 0.3 }).quad([-inner, low, UPPER_FRONT + 0.001], [inner * 2, 0, 0], [0, top - low, 0], { step: Infinity });
  cabinets.quad([inner, low, UPPER_FRONT], [-inner * 2, 0, 0], [0, VALANCE - GAP, 0], { step: 0.12, turnGrain: true });
  // Doors in line with the cabinets below the counter.
  const doors = units.flatMap((unit, i) => {
    const above: Unit = { x0: i === 0 ? -inner : unit.x0, x1: i === units.length - 1 ? inner : unit.x1, use: "door" };
    return frontsOf(above, UPPER_BOTTOM, top, pullSide(units, i)).flatMap((door, k) => stackOfFronts(cabinets, [door], UPPER_FRONT, 60 + i * 2 + k, b.p("front")));
  });
  pulls(b, doors, UPPER_FRONT + 0.002, true, pull);
  const cooking = units.find(({ use }) => use === "cooktop");
  if (cooking) hood(b, middleOf(cooking), Math.min(0.72, widthOf(cooking) - 0.06), bottom);
  b.slot("under-cabinet", "under-cabinet", "Under the wall cabinets", [-x + 0.02, bottom - LENS, 0.3], [x - 0.02, bottom - LENS, 0.3], [0, -1, -0.25]);
  if (b.room.height - top > 0.12) {
    b.slot("above-cabinet", "cove", "Above the wall cabinets, uplight", [-x + 0.02, top + LENS, 0.17], [x - 0.02, top + LENS, 0.17], [0, 1, 0]);
    return;
  }
  // Too little space for light: closed up to the ceiling, a step back from the doors.
  const ceiling = ceilingOver(b.room, UPPER_FRONT);
  if (ceiling - top > 0.004 && ceiling - top < 0.3) cabinets.box([-x, top, 0], [x, ceiling, UPPER_FRONT - 0.012], { step: 0.12, bevel: 0, grain: "x", skip: ["-z", "+y", "-y"] });
}

/** Fan built into the cabinet over the cooktop: a panel with a slot around it, behind the light. */
function hood(b: ElementBuilder, x: number, wide: number, under: number) {
  const half = wide / 2;
  b.part("pulls", "metal", SMALL).box([x - half, under - 0.0025, 0.03], [x + half, under + 0.002, 0.282], { step: 0.2, bevel: 0.001, skip: ["+y"] });
  b.part("dark", "rubber-black", { cellSize: 0.3 }).box([x - half + 0.012, under - 0.0032, 0.042], [x + half - 0.012, under - 0.002, 0.27], { step: 0.3, bevel: 0, skip: ["+y"] });
  b.part("pulls", "metal", SMALL).box([x - half + 0.022, under - 0.0055, 0.052], [x + half - 0.022, under - 0.003, 0.26], { step: 0.2, bevel: 0.001, skip: ["+y"] });
}

/** Two or three, clear of the sink, the cooktop and what stands on the counter. */
function outletSpots(x: number, sink: Cutout | null, cooktop: number | null) {
  const wanted = [
    ...(sink ? [sink.x + sink.w / 2 + 0.2] : []),
    ...(cooktop === null ? [] : [Math.min(cooktop + 0.38 + 0.47, x - 0.2)]),
    ...(sink && sink.x - sink.w / 2 + x > 0.95 ? [sink.x - sink.w / 2 - 0.62] : []),
    ...(!sink && cooktop === null ? [0] : []),
  ];
  return wanted.filter((at) => Math.abs(at) < x - 0.12 && (cooktop === null || Math.abs(at - cooktop) > 0.44));
}

/** A few things people use every day. They keep clear of the sink, the faucet and the light. */
function dress(b: ElementBuilder, x: number, sink: Cutout | null, cooktop: number | null) {
  const random = seededRandom(`${b.element.id}|styled`);
  const y = COUNTER_HEIGHT;
  // Another wood than that of the cabinets.
  const wood = isPale(b.finish("cabinet")) ? "walnut-veneer" : "oak-veneer";
  const free = (from: number, to: number) => from > -x + 0.04 && to < x - 0.04;
  if (sink) {
    const left = sink.x - sink.w / 2;
    if (free(left - 0.47, left)) cuttingBoards(b, left - 0.3, y, SPLASH, wood, "counter");
    soap(b, sink.x + 0.17, y, 0.066);
    towel(b, sink);
  }
  if (cooktop === null) return;
  const beside = cooktop - 0.38 - 0.14;
  if (free(beside - 0.1, beside) && (!sink || beside - 0.1 > sink.x + sink.w / 2 + 0.05)) utensils(b, beside, y, 0.115, wood, random);
  if (free(cooktop, cooktop + 0.38 + 0.31)) bottles(b, cooktop + 0.38 + 0.17, y, 0.11, wood);
  pot(b, cooktop - 0.2, y + (b.p("burners") === COOKTOP.gas ? 0.0465 : 0.0025), b.p("burners") === COOKTOP.gas ? 0.2 : 0.205, 0.108, 0.5);
}

/** Dish towel over the front of the sink: one end hangs in the bowl, the other in front of the doors. */
function towel(b: ElementBuilder, sink: Cutout) {
  const thick = 0.0052;
  const off = thick / 2 + 0.0004;
  const y = COUNTER_HEIGHT + off;
  const [inside, outside] = [sink.back + sink.d - off, COUNTER_DEPTH + off];
  const path = roundCorners([[inside, y - 0.1, 0], [inside, y, 0], [outside, y, 0], [outside, y - 0.12, 0], [outside, y - 0.25, 0]], 0.006, 3);
  linen(b.part("towel", "linen-natural", { cellSize: 0.2, occludes: false }), sink.x - 0.17, 0.088, path.map(([z, h]) => [z, h]), thick, 0.0036);
}

/** One corner of a stone surface: where it is, the way it faces, and its place in the slab. */
type Corner = { p: Vec3; n: Vec3; t: [number, number] };

/** Joins rows of corners into one surface. It faces (along a row) x (from row to row). */
function weave(builder: MeshBuilder, rows: Corner[][]) {
  const first = builder.vertexCount;
  for (const { p, n, t } of rows.flat()) builder.vertex(p, n, t[0], t[1]);
  const across = rows[0].length;
  for (let j = 0; j + 1 < rows.length; j += 1) {
    for (let i = 0; i + 1 < across; i += 1) {
      const a = first + j * across + i;
      builder.triangle(a, a + 1, a + across + 1);
      builder.triangle(a, a + across + 1, a + across);
    }
  }
}

type Stone = { x: number; z: number; top: number; thick: number; waterfall: boolean };

/**
 * Top of an island. At the ends it is mitered, and one slab runs over the edge and
 * down to the floor with its veins unbroken.
 */
function islandStone(stone: MeshBuilder, { x, z, top, thick, waterfall }: Stone, random: () => number) {
  const e = EASED_STONE;
  const [du, dv] = [random() * 7, random() * 7];
  const under = top - thick;
  const up: Vec3 = [0, 1, 0];
  const across = gridLines((z - e) * 2, 0.056).map((line) => z - e - line);
  const along = gridLines((x - e) * 2, 0.056).map((line) => line - x + e);
  const miter = waterfall ? x - thick : x - e;

  /** One row from end to end; `t` is where it is in the slab, across it. */
  const row = (y: number, pz: number, n: Vec3, end: number, t: number): Corner[] =>
    along.map((px, i) => {
      const at = i === 0 ? -end : i === along.length - 1 ? end : px;
      return { p: [at, y, pz], n, t: [dv + at, du + t] };
    });
  weave(stone, [
    row(under, z, [0, 0, 1], miter, z + thick),
    row(top - e, z, [0, 0, 1], x - e, z + e),
    ...across.map((pz) => row(top, pz, up, x - e, pz)),
    row(top - e, -z, [0, 0, -1], x - e, -z - e),
    row(under, -z, [0, 0, -1], miter, -z - thick),
  ]);

  const bottom = waterfall ? 0 : under;
  const heights = gridLines(1, waterfall ? 0.085 : 1);
  for (const s of [1, -1]) {
    // From the inner edge at the front, around the outside, to the inner edge at the back.
    const columns: Array<{ px: number; pz: number; n: Vec3; high: number; t: number }> = [
      ...(waterfall ? [{ px: miter, pz: z, n: [0, 0, 1] as Vec3, high: under, t: z + thick }] : []),
      { px: x - e, pz: z, n: [0, 0, 1], high: top - e, t: z + e },
      ...across.map((pz) => ({ px: x, pz, n: [s, 0, 0] as Vec3, high: top - e, t: pz })),
      { px: x - e, pz: -z, n: [0, 0, -1], high: top - e, t: -z - e },
      ...(waterfall ? [{ px: miter, pz: -z, n: [0, 0, -1] as Vec3, high: under, t: -z - thick }] : []),
    ];
    const outward = s > 0 ? columns : [...columns].reverse();
    weave(
      stone,
      heights.map((share) =>
        outward.map(({ px, pz, n, high, t }): Corner => {
          const y = bottom + (high - bottom) * share;
          return { p: [s * px, y, pz], n, t: [dv + s * (x + top - y), du + t] };
        }),
      ),
    );
    // Where the two pieces of stone meet.
    const edge = s > 0 ? [...across].reverse() : across;
    weave(stone, [
      edge.map((pz): Corner => ({ p: [s * (x - e), top, pz], n: up, t: [dv + s * (x - e), du + pz] })),
      edge.map((pz): Corner => ({ p: [s * x, top - e, pz], n: [s, 0, 0], t: [dv + s * (x + e), du + pz] })),
    ]);
    for (const q of [1, -1]) {
      const a = stone.vertex([s * (x - e), top, q * (z - e)], up, dv + s * x, du + q * z);
      const c = stone.vertex([s * x, top - e, q * (z - e)], [s, 0, 0], dv + s * x, du + q * z);
      const f = stone.vertex([s * (x - e), top - e, q * z], [0, 0, q], dv + s * x, du + q * z);
      if (s * q > 0) stone.triangle(a, f, c);
      else stone.triangle(a, c, f);
    }
    if (waterfall) {
      const inside = { step: 0.085, turnGrain: true, uv: [du, dv] as [number, number] };
      if (s > 0) stone.quad([miter, 0, -z], [0, 0, z * 2], [0, under, 0], inside);
      else stone.quad([-miter, 0, z], [0, 0, -z * 2], [0, under, 0], inside);
    }
  }
}

const islandElement: ElementDefinition = {
  kind: "island",
  label: "Kitchen island",
  group: "Kitchen and bath",
  mount: "floor",
  params: [
    length("width", "Length", feet(9), 1, 6),
    length("depth", "Depth", inches(42), 0.6, 2),
    length("overhang", "Seating overhang", 0.32, 0, 0.45),
    toggle("waterfall", "Waterfall ends", true),
    frontStyle(),
    pullStyle(),
    toggle("styled", "Styled", true),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinets", uses: ["cabinet"], default: "walnut-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "metal", label: "Hardware", uses: ["metal"], default: "metal-brass" },
  ],
  size: (p) => ({ width: p.width + 0.006, height: COUNTER_HEIGHT + (p.styled ? 0.14 : 0), depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const d = b.p("depth");
    const over = Math.min(b.p("overhang"), d - 0.4);
    const x = w / 2;
    const z = d / 2;
    const thick = 0.05;
    const top = COUNTER_HEIGHT;
    const under = top - thick;
    const waterfall = b.p("waterfall") === 1;
    const inner = x - (waterfall ? thick : 0.02 + PANEL);
    const back = -z + over;
    const front = z - 0.032 - BOARD;
    const style = b.p("front");
    const cabinets = b.part("cabinets", "cabinet", SOLID);
    const dark = b.part("dark", "rubber-black", { cellSize: 0.3 });

    cabinets.box([-inner + 0.004, 0, back + 0.07], [inner - 0.004, TOE_HEIGHT, z - 0.08], { step: 0.15, bevel: 0, skip: ["-y", "+y"] });
    cabinets.quad([-inner, TOE_HEIGHT, back + BOARD], [inner * 2, 0, 0], [0, 0, front - back - BOARD], { step: 0.15 });
    if (!waterfall) {
      for (const side of [1, -1]) {
        const at = side > 0 ? inner : -inner - PANEL;
        cabinets.box([at, 0, back], [at + PANEL, under, front + BOARD], { step: 0.08, bevel: 0.0014, grain: "y", skip: ["-y", "+y"] });
      }
    }
    // Working side: drawers and doors.
    dark.quad([-inner, TOE_HEIGHT, front - 0.001], [inner * 2, 0, 0], [0, under - TOE_HEIGHT, 0], { step: Infinity });
    const fronts = cabinetFronts(cabinets, -inner, inner, TOE_HEIGHT, under - 0.002, front, 0.52, (i) => (i % 2 === 0 ? 3 : 1), { style });
    pulls(b, fronts, front + 0.002, false, { style: b.p("pull"), reach: PULL_REACH });
    // Seating side: panels with a shadow line between them.
    const behind = turned([0, 0, 0], "y", 180);
    const panels = Math.max(1, Math.round((inner * 2) / 0.62));
    dark.placed(behind).quad([-inner, TOE_HEIGHT, -back - BOARD - 0.001], [inner * 2, 0, 0], [0, under - TOE_HEIGHT, 0], { step: Infinity });
    cabinetFronts(cabinets.placed(behind), -inner, inner, TOE_HEIGHT, under - 0.002, -back - BOARD, (inner * 2) / panels, () => 1, { style });

    const stone = b.part("counter", "counter", SOLID);
    islandStone(stone, { x, z, top, thick, waterfall }, seededRandom(`${b.element.id}|stone`));
    const half = waterfall ? x - thick : x;
    stone.quad([-half, under, -z], [half * 2, 0, 0], [0, 0, over + BOARD], { step: 0.085 });
    stone.quad([-half, under, front], [half * 2, 0, 0], [0, 0, z - front], { step: 0.12 });
    if (over > 0.16) brackets(dark, inner, -z, back, under, panels);
    // Let into the stone, so that it hardly stands out.
    outlet(b, turned([(waterfall ? x : inner + PANEL) - 0.003, 0.66, z * 0.42], "y", 90), waterfall ? "counter" : "cabinet");

    const y = TOE_HEIGHT - LENS;
    const down: Vec3 = [0, -1, 0];
    // The ends of the light keep to where they were before there were end panels.
    const reach = x - (waterfall ? thick : 0.02) - 0.03;
    b.slot("toe-front", "toe-kick", "Toe-kick, working side", [-reach, y, z - 0.06], [reach, y, z - 0.06], down);
    b.slot("toe-back", "toe-kick", "Toe-kick, seating side", [reach, y, back + 0.035], [-reach, y, back + 0.035], down);
    if (over > 0.1) {
      b.slot("overhang", "counter", "Under the seating overhang", [reach + 0.01, under - LENS, -z + 0.06], [-reach - 0.01, under - LENS, -z + 0.06], [0, -1, 0.5]);
    }
    if (b.p("styled")) lemons(b, -w * 0.16, top + 0.0004, Math.min(0.06, z - 0.2), "enamel-dark", seededRandom(`${b.element.id}|styled`));
  },
};

/** Flat steel under the overhang, from the joints between the panels almost to the light at the edge. */
function brackets(dark: MeshBuilder, inner: number, edge: number, back: number, under: number, panels: number) {
  for (let i = 1; i < panels; i += 1) {
    const x = -inner + (inner * 2 * i) / panels;
    dark.box([x - 0.0225, under - 0.008, edge + 0.085], [x + 0.0225, under - 0.0002, back], { step: 0.3, bevel: 0.0012, skip: ["+y", "+z"] });
  }
}

export const KITCHEN: readonly ElementDefinition[] = [kitchenElement, islandElement];
