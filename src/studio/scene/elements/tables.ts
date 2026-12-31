/** Tables drawn from dimensions. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { turned, type Frame, type MeshBuilder } from "../meshBuilder";
import { choice, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { placeSetting } from "./kitchenware";

/** The top is this thick in the middle, and thinner at the edge where people see it. */
const TOP = 0.032;
const EDGE = 0.014;
/** How far the slope under the edge goes in. */
const SLOPE = 0.062;
/** Faces that meet at a slant go this far past each other. */
const LAP = 0.0004;
/** Middle of a plate from the edge of the table, its radius, and the width one person needs. */
const PLATE_IN = 0.17;
const PLATE = 0.137;
const SEAT = 0.62;
/** Outer corner of the napkin beside a plate, from the middle of the plate. */
const NAPKIN: [number, number] = [0.268, 0.108];
/** From the middle of a plate to the far side of the glass. */
const GLASS_IN = 0.224;
/** Candles, the highest things on a set table. */
const CANDLES = 0.36;

const tableElement: ElementDefinition = {
  kind: "table",
  label: "Dining table",
  group: "Furniture",
  mount: "floor",
  params: [
    choice("shape", "Shape", 0, [
      { value: 0, label: "Rectangular" },
      { value: 1, label: "Round" },
    ]),
    length("width", "Length", feet(8), 0.6, 5),
    length("depth", "Depth", inches(42), 0.5, 1.8),
    length("height", "Height", 0.75, 0.35, 1.1),
    toggle("set", "Set for dinner", false),
  ],
  finishes: [
    { key: "top", label: "Top", uses: ["cabinet", "counter"], default: "walnut-veneer" },
    { key: "base", label: "Base", uses: ["cabinet", "counter", "metal"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height + (p.set ? CANDLES : 0), depth: p.shape === 1 ? p.width : p.depth }),
  build(b) {
    const round = b.p("shape") === 1;
    if (round) roundTable(b, b.p("width") / 2, b.p("height"));
    else trestleTable(b, b.p("width"), b.p("depth"), b.p("height"));
    if (b.p("set")) dinner(b, round, b.p("width"), round ? b.p("width") : b.p("depth"), b.p("height"));
  },
};

function trestleTable(b: ElementBuilder, w: number, d: number, h: number) {
  const top = b.part("top", "top", { cellSize: 0.1 });
  const base = b.part("base", "base", { cellSize: 0.12 });
  const [x, z] = [w / 2, d / 2];
  top.box([-x, h - EDGE - LAP, -z], [x, h, z], { step: 0.055, bevel: 0.0024, grain: "x", skip: ["-y"] });
  underside(top, x, z, h);

  const leg = 0.052;
  const cx = x - Math.min(0.42, w * 0.18);
  const deep = d * 0.35;
  const [under, cleat] = [h - TOP, 0.03];
  for (const side of [1, -1]) {
    const at = side * cx;
    base.box([at - leg / 2, 0, -deep], [at + leg / 2, under - cleat, deep], { step: 0.075, bevel: 0.007, grain: "y", skip: ["+y"] });
    // Screwed to the top, which can swell and shrink on it.
    base.box([at - 0.046, under - cleat, -d * 0.4], [at + 0.046, under, d * 0.4], { step: 0.09, bevel: 0.005, grain: "z", skip: ["+y"] });
  }
  // The stretcher goes through both legs; its ends stand out a little on the outside.
  const [low, high] = [h * 0.34, h * 0.34 + Math.min(0.085, h * 0.12)];
  const inner = cx - leg / 2;
  const tenon = cx + leg / 2;
  base.box([-inner, low, -0.017], [inner, high, 0.017], { step: 0.09, bevel: 0.0024, grain: "x", skip: ["-x", "+x"] });
  for (const side of [1, -1]) {
    const [from, to] = side > 0 ? [tenon, tenon + 0.006] : [-tenon - 0.006, -tenon];
    base.box([from, low + 0.006, -0.0155], [to, high - 0.006, 0.0155], { step: 0.2, bevel: 0.002, grain: "x", skip: [side > 0 ? "-x" : "+x"] });
  }
}

/** Slopes from the thin edge in to the full thickness, and the flat part between them. */
function underside(top: MeshBuilder, x: number, z: number, h: number) {
  const slope = Math.min(SLOPE, z * 0.4, x * 0.4);
  const [ix, iz] = [x - slope, z - slope];
  // Around the edge, seen from below: each side from corner to corner. The slopes run
  // a hair through the flat part, and it through them, so that no light gets in between.
  const [sx, sz, low] = [ix - LAP, iz - LAP, h - TOP - (LAP * (TOP - EDGE)) / slope];
  const outer: Vec3[] = [[-x, h - EDGE, z], [x, h - EDGE, z], [x, h - EDGE, -z], [-x, h - EDGE, -z]];
  const inner: Vec3[] = [[-sx, low, sz], [sx, low, sz], [sx, low, -sz], [-sx, low, -sz]];
  const between = (a: Vec3, c: Vec3, t: number): Vec3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
  outer.forEach((from, i) => {
    const [to, end, start] = [outer[(i + 1) % 4], inner[(i + 1) % 4], inner[i]];
    const long = Math.hypot(to[0] - from[0], to[2] - from[2]);
    top.surface(1, Math.max(1, Math.round(long / 0.12)), (u, v) => between(between(from, to, v), between(start, end, v), u), [slope, long]);
  });
  const [fx, fz] = [ix + LAP, iz + LAP];
  top.quad([-fx, h - TOP, -fz], [fx * 2, 0, 0], [0, 0, fz * 2], { step: 0.14, turnGrain: true });
}

function roundTable(b: ElementBuilder, r: number, h: number) {
  const top = b.part("top", "top", { cellSize: 0.1 });
  const under = h - TOP;
  const slope = Math.min(SLOPE, r * 0.3);
  top.disc([0, h, 0], r - 0.0026, [0, 1, 0], 72);
  // Flat below as well, so the grain runs straight there too.
  top.disc([0, under, 0], r - slope, [0, -1, 0], 72);
  top.lathe([0, under, 0], [[r - slope, 0], [r - 0.0015, TOP - EDGE], [r, TOP - EDGE + 0.0015], [r, TOP - 0.0026], [r - 0.0026, TOP]], 72);
  pedestal(b.part("base", "base", { cellSize: 0.12 }), r, under);
}

/** Turned from one piece: a flat foot, a waist, and a plate the top is screwed to. */
function pedestal(base: MeshBuilder, r: number, high: number) {
  const segments = 44;
  const [foot, waist, plate] = [r * 0.46 - 0.003, r * 0.115, r * 0.31];
  const [low, middle, top] = [0.014, high * 0.49, high - 0.017];
  base.lathe([0, 0, 0], [[foot, 0], [foot + 0.003, 0.003], [foot + 0.003, 0.011], [foot, low]], segments);
  base.lathe([0, 0, 0], [[plate, top], [r * 0.34, top + 0.0025], [r * 0.34, high]], segments);
  // Two curves that start upright at the waist and end level, the lower one wider and fuller.
  const curve = (turn: number): [number, number] => {
    const [wide, end, power] = turn < 0 ? [foot, low, 2 / 3] : [plate, top, 1 / 2];
    const angle = (Math.abs(turn) * Math.PI) / 2;
    return [wide - (wide - waist) * Math.cos(angle), middle + (end - middle) * Math.sin(angle) ** power];
  };
  // One width of veneer all the way up: turned wood shows the same grain closer in the waist.
  base.surface(
    segments,
    24,
    (u, v) => {
      const [radius, y] = curve(v * 2 - 1);
      return [Math.cos(u * Math.PI * 2) * radius, y, -Math.sin(u * Math.PI * 2) * radius];
    },
    [Math.PI * 2 * r * 0.24, high * 1.4],
  );
}

/** Plates, glasses, cutlery and napkins for everyone who fits, and candles in the middle. */
function dinner(b: ElementBuilder, round: boolean, w: number, d: number, h: number) {
  const y = h + 0.0004;
  const parts = {
    plates: b.part("plates", "porcelain", { cellSize: 0.12 }),
    cutlery: b.part("cutlery", "metal-nickel", { cellSize: 0.3, occludes: false }),
    glasses: b.part("glasses", "glass-smoke", { cellSize: 0.12 }),
    napkins: b.part("napkins", "linen-natural", { cellSize: 0.2, occludes: false }),
  };
  const random = seededRandom(`${b.element.id}|dinner`);
  for (const frame of round ? aroundCircle(w / 2, y) : alongSides(w, d, y)) placeSetting((name) => parts[name], frame, random);
  // Only where the plates and glasses leave room in the middle.
  if (round ? plateRing(w / 2) < PLATE + 0.1 : d / 2 - PLATE_IN - GLASS_IN < 0.07) return;
  const candles = b.part("candles", "paper", { cellSize: 0.12 });
  const spread = round ? 0.055 : Math.min(0.2, w * 0.08);
  [[-spread, 0.02, 0.105], [spread * 0.1, -0.03, 0.15], [spread, 0.015, 0.075]].forEach(([x, z, high]) => {
    parts.cutlery.lathe([x, y, z], [[0.036, 0], [0.035, 0.003], [0.008, 0.007], [0.0055, 0.016], [0.0055, high - 0.018], [0.0125, high - 0.012], [0.0135, high], [0.0112, high]], 16);
    candles.lathe([x, y + high - 0.004, z], [[0.0108, 0], [0.0098, 0.165], [0.004, 0.172], [0, 0.1725]], 12);
  });
}

/** How far the plates are from the middle of a round table. On a small one they move in, so the napkins stay on it. */
const plateRing = (r: number) => Math.min(r - PLATE_IN, Math.sqrt(Math.max(0, (r - 0.008) ** 2 - NAPKIN[0] ** 2)) - NAPKIN[1]);

/** Seats turned to the middle, each with their own +z toward the person. */
function aroundCircle(r: number, y: number): Frame[] {
  const from = Math.max(0, plateRing(r));
  const seats = from < PLATE ? 1 : Math.max(2, Math.min(14, Math.floor((from * Math.PI * 2) / (SEAT * 0.95))));
  return Array.from({ length: seats }, (_, i) => {
    const degrees = (360 * i) / seats;
    const angle = (degrees * Math.PI) / 180;
    return turned([Math.sin(angle) * from, y, Math.cos(angle) * from], "y", degrees);
  });
}

function alongSides(w: number, d: number, y: number): Frame[] {
  // Someone at each end needs the room of a plate and a half along the sides, and their glass must clear the napkins there.
  const ends = d >= 1 && w >= 1.7;
  const long = w - (ends ? 0.56 : 0.1);
  const seats = Math.max(1, Math.floor(long / SEAT));
  // Across a narrow table there is only room on one side.
  const sides = d >= 0.68 ? [0, 180] : [0];
  const frames = sides.flatMap((degrees) =>
    Array.from({ length: seats }, (_, i) => turned([-long / 2 + (long * (i + 0.5)) / seats, y, (degrees === 0 ? 1 : -1) * (d / 2 - PLATE_IN)], "y", degrees)),
  );
  if (ends) for (const side of [1, -1]) frames.push(turned([side * (w / 2 - PLATE_IN), y, 0], "y", side * 90));
  return frames;
}

export const TABLES: readonly ElementDefinition[] = [tableElement];
