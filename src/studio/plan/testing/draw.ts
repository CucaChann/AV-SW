/**
 * Draws a known plan the way draughtspeople do, in several styles, with the
 * furniture, dimensions and notes that make finding the walls hard.
 */
import { formatLength } from "../../model/units";
import { along, boundsOf, distance, dot2, inward, minus, toward } from "../geometry";
import { outlineOf } from "../outline";
import type { Sheet, SheetArc, SheetFill, SheetLine, SheetText } from "../read/types";
import type { PlanDraft, PlanOpening, PlanWall, Point } from "../types";

export type Style = {
  /** Two lines per wall, those lines with the wall blackened or hatched in between or with the layers of the wall as more lines, only black walls, or one thick or thin line. */
  walls: "double" | "double-filled" | "hatched" | "layered" | "filled" | "single-thick" | "single-thin";
  /** A quarter circle with the open leaf as a line or as a slab, only the leaf, or nothing. */
  doors: "swing" | "slab" | "leaf" | "gap";
  windows: "glass" | "box" | "gap";
  furniture: boolean;
  dimensions: "none" | "feet" | "mm";
  labels: boolean;
  titleBlock: boolean;
  /** Real layer names as in CAD, or everything on one. */
  layers: boolean;
};

export const PLAIN: Style = { walls: "double", doors: "swing", windows: "glass", furniture: false, dimensions: "none", labels: true, titleBlock: false, layers: false };

/** Metres in the building, before it is put on a sheet. */
export type Strokes = {
  lines: Array<{ a: Point; b: Point; pen: number; layer: string }>;
  arcs: Array<{ center: Point; radius: number; from: number; to: number; pen: number; layer: string }>;
  fills: Array<{ outline: Point[]; shade: number; layer: string }>;
  texts: Array<{ text: string; at: Point; height: number; turn: number; layer: string }>;
};

const THIN = 0.009;
const THICK = 0.035;
const degrees = ([x, z]: Point) => (Math.atan2(z, x) * 180) / Math.PI;

/** `things` are lines of what else stands in the house: x and z of both ends. */
export function drawPlan({ plan, openings }: PlanDraft, style: Style, things: ReadonlyArray<readonly [number, number, number, number]> = []): Strokes {
  const out: Strokes = { lines: [], arcs: [], fills: [], texts: [] };
  const line = (a: Point, b: Point, layer: string, pen = THIN) => out.lines.push({ a, b, pen, layer });
  const loop = (points: Point[], layer: string, pen = THIN) => points.forEach((p, i) => line(p, points[(i + 1) % points.length], layer, pen));
  const box = (x: number, z: number, w: number, d: number, layer: string) => loop([[x, z], [x + w, z], [x + w, z + d], [x, z + d]], layer);

  const place = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const ends = (wall: PlanWall) => [place.get(wall.from)!, place.get(wall.to)!] as const;
  /** Middle of the wall at both sides of an opening, the wall's direction and half its thickness. */
  const spot = (opening: PlanOpening) => {
    const wall = plan.walls.find(({ id }) => id === opening.wallId)!;
    const [a, b] = ends(wall);
    const d = toward(a, b);
    return { d, across: inward(d), half: wall.thickness / 2, start: along(a, d, opening.at - opening.width / 2), stop: along(a, d, opening.at + opening.width / 2) };
  };
  const outline = outlineOf(plan);

  /** What openings leave of a line along a wall. */
  const pieces = (a: Point, b: Point, walls: string[]): Array<[Point, Point]> => {
    const d = toward(a, b);
    const length = distance(a, b);
    let left: Array<[number, number]> = [[0, length]];
    for (const opening of openings.filter(({ wallId }) => walls.includes(wallId))) {
      const { start, stop } = spot(opening);
      const [from, to] = [start, stop].map((p) => dot2(minus(p, a), d)).sort((x, y) => x - y);
      left = left.flatMap(([x, y]) => (to <= x || from >= y ? [[x, y]] : [[x, from], [to, y]].filter(([p, q]) => q - p > 1e-6) as Array<[number, number]>));
    }
    return left.map(([x, y]) => [along(a, d, x), along(a, d, y)]);
  };

  if (style.walls === "layered") {
    // Half an inch of drywall on both sides.
    for (const wall of plan.walls) {
      if (wall.open) continue;
      const [a, b] = ends(wall);
      const across = inward(toward(a, b));
      for (const depth of [-1, 1]) for (const [p, q] of pieces(a, b, [wall.id])) line(along(p, across, depth * (wall.thickness / 2 - 0.0127)), along(q, across, depth * (wall.thickness / 2 - 0.0127)), "A-WALL");
    }
  }
  const double = style.walls === "double" || style.walls === "double-filled" || style.walls === "hatched" || style.walls === "layered";
  if (double) {
    const pen = style.walls === "double" ? THIN * 2 : THIN;
    for (const side of [...outline.areas.flatMap(({ sides, holes }) => [sides, ...holes]), ...outline.outside].flat()) {
      if (side.walls.length > 0) for (const [a, b] of pieces(side.a, side.b, side.walls)) line(a, b, "A-WALL", pen);
    }
    for (const opening of openings) {
      const { across, half, start, stop } = spot(opening);
      for (const p of [start, stop]) line(along(p, across, -half), along(p, across, half), "A-WALL", pen);
    }
  }
  if (style.walls === "double-filled" || style.walls === "filled" || style.walls === "hatched") {
    for (const { wallId, corners } of outline.bars) {
      const solid = corners.length === 4 ? pieces(corners[0], corners[1], [wallId]).map(([a, b]) => {
        const width = minus(corners[3], corners[0]);
        return [a, b, [b[0] + width[0], b[1] + width[1]], [a[0] + width[0], a[1] + width[1]]] as Point[];
      }) : [corners];
      for (const outlined of solid) {
        if (style.walls !== "hatched") out.fills.push({ outline: outlined, shade: 0.15, layer: "A-WALL-PATT" });
        else if (outlined.length === 4) {
          // Lines at 45 degrees to the wall, as wide apart as the wall is thick.
          const [a, b, , d] = outlined;
          const along1 = toward(a, b);
          const wide = distance(a, d);
          for (let s = 0; s + wide < distance(a, b); s += wide / 1.5) line(along(a, along1, s), along(d, along1, s + wide), "A-WALL-PATT", THIN / 2);
        }
      }
    }
  }
  if (style.walls === "single-thick" || style.walls === "single-thin") {
    for (const wall of plan.walls) if (!wall.open) for (const [a, b] of pieces(...ends(wall), [wall.id])) line(a, b, "A-WALL", style.walls === "single-thick" ? wall.thickness : THIN * 2);
  }

  for (const opening of openings) {
    const { d, across, half, start, stop } = spot(opening);
    const { width } = opening;
    if (opening.kind === "window" || opening.kind === "sliding-door") {
      if (style.windows === "gap") continue;
      const depths = opening.kind === "sliding-door" ? [] : style.windows === "glass" ? [-half, 0, half] : [-half, half];
      for (const depth of depths) line(along(start, across, depth), along(stop, across, depth), "A-GLAZ");
      if (opening.kind === "sliding-door") {
        const middle = along(start, d, width / 2);
        for (const [a, b, depth] of [[start, along(middle, d, 0.04), -0.02], [along(middle, d, -0.04), stop, 0.02]] as Array<[Point, Point, number]>) loop([along(a, across, depth - 0.015), along(b, across, depth - 0.015), along(b, across, depth + 0.015), along(a, across, depth + 0.015)], "A-GLAZ");
      }
      continue;
    }
    if (opening.kind === "passage" || opening.kind === "garage-door" || style.doors === "gap") continue;
    // `inward` is to the right when going along the wall.
    const opens = opening.opens === "left" ? ([-across[0], -across[1]] as Point) : across;
    const face = (p: Point) => along(p, opens, half);
    const leaves: Array<[hinge: Point, closed: Point, length: number]> =
      opening.kind === "double-door" ? [[start, d, width / 2], [stop, [-d[0], -d[1]], width / 2]] : opening.hinge === "to" ? [[stop, [-d[0], -d[1]], width]] : [[start, d, width]].map(([p, q, r]) => [p, q, r] as [Point, Point, number]);
    for (const [hinge, closed, length] of leaves) {
      const at = face(hinge);
      if (style.doors === "slab") loop([at, along(at, opens, length), along(along(at, opens, length), closed, 0.0445), along(at, closed, 0.0445)], "A-DOOR");
      else line(at, along(at, opens, length), "A-DOOR");
      if (style.doors === "leaf") continue;
      let [from, to] = [degrees(closed), degrees(opens)];
      if ((((to - from) % 360) + 360) % 360 > 180) [from, to] = [to, from];
      out.arcs.push({ center: at, radius: length, from, to: to < from ? to + 360 : to, pen: THIN, layer: "A-DOOR" });
    }
  }

  if (style.furniture && things.length > 0) for (const [x0, z0, x1, z1] of things) line([x0, z0], [x1, z1], "A-FURN");
  else if (style.furniture) furnish(plan, box, line, out);
  if (style.labels) {
    for (const { name, x, z } of plan.rooms) {
      out.texts.push({ text: name.toUpperCase(), at: [x, z], height: 0.18, turn: 0, layer: "A-ANNO-TEXT" });
    }
  }
  const { left, right, top, bottom } = boundsOf(plan.corners.map(({ x, z }) => [x, z] as Point));
  if (style.dimensions !== "none") {
    // One chain along the top and one along the left, with the total outside of it.
    const say = (meters: number) => (style.dimensions === "mm" ? String(Math.round(meters * 1000)) : formatLength(meters, "imperial"));
    const chain = (from: Point, d: Point, across: Point, stops: number[], away: number, turn: number) => {
      const at = (s: number, depth: number) => along(along(from, d, s), across, depth);
      line(at(stops[0], away), at(stops[stops.length - 1], away), "A-ANNO-DIMS");
      stops.forEach((s, i) => {
        line(at(s, 0.35), at(s, away + 0.12), "A-ANNO-DIMS");
        line(along(at(s, away - 0.07), d, -0.07), along(at(s, away + 0.07), d, 0.07), "A-ANNO-DIMS", THIN * 2);
        if (i > 0) out.texts.push({ text: say(s - stops[i - 1]), at: at((s + stops[i - 1]) / 2, away + 0.14), height: 0.14, turn, layer: "A-ANNO-DIMS" });
      });
    };
    const xs = [...new Set(plan.corners.filter(({ z }) => z <= top + 0.01).map(({ x }) => x))].sort((a, b) => a - b);
    const zs = [...new Set(plan.corners.filter(({ x }) => x <= left + 0.01).map(({ z }) => z))].sort((a, b) => a - b);
    if (xs.length > 1) chain([0, top], [1, 0], [0, -1], xs, 1, 0);
    chain([0, top], [1, 0], [0, -1], [left, right], 1.6, 0);
    if (zs.length > 1) chain([left, 0], [0, 1], [-1, 0], zs, 1, -90);
    chain([left, 0], [0, 1], [-1, 0], [top, bottom], 1.6, -90);
  }
  if (style.titleBlock) {
    box(left - 3, top - 3, right - left + 9, bottom - top + 6, "A-ANNO-TTLB");
    box(right + 2.5, top - 3, 3.5, bottom - top + 6, "A-ANNO-TTLB");
    for (let i = 1; i < 5; i += 1) line([right + 2.5, bottom + 3 - i * 0.6], [right + 6, bottom + 3 - i * 0.6], "A-ANNO-TTLB");
    out.texts.push({ text: "FLOOR PLAN", at: [right + 4.25, bottom + 2.7], height: 0.25, turn: 0, layer: "A-ANNO-TTLB" });
    out.texts.push({ text: "A-101", at: [right + 4.25, bottom + 1.5], height: 0.3, turn: 0, layer: "A-ANNO-TTLB" });
  }
  return out;
}

/** Beds, tables, counters, stairs and baths, made of the straight parallel lines that are easily taken for walls. */
function furnish(plan: PlanDraft["plan"], box: (x: number, z: number, w: number, d: number, layer: string) => void, line: (a: Point, b: Point, layer: string) => void, out: Strokes) {
  const layer = "A-FURN";
  const circle = (x: number, z: number, radius: number, on = layer) => out.arcs.push({ center: [x, z], radius, from: 0, to: 360, pen: THIN, layer: on });
  for (const { name, x, z } of plan.rooms) {
    if (/bedroom/i.test(name)) {
      box(x - 0.8, z - 1, 1.6, 2, layer);
      box(x - 0.7, z - 0.95, 0.6, 0.4, layer);
      box(x + 0.1, z - 0.95, 0.6, 0.4, layer);
      line([x - 0.8, z - 0.4], [x + 0.8, z - 0.4], layer);
    } else if (/living|great/i.test(name)) {
      box(x - 1.1, z + 0.4, 2.2, 0.9, layer);
      box(x - 1.1, z + 1.1, 2.2, 0.2, layer);
      box(x - 0.6, z - 0.5, 1.2, 0.6, layer);
      circle(x + 1.6, z + 0.2, 0.25);
    } else if (/kitchen/i.test(name)) {
      box(x - 1, z - 0.45, 2, 0.9, "A-FLOR-CASE");
      box(x - 0.35, z - 0.2, 0.7, 0.4, "A-FLOR-FIXT");
      for (const i of [-0.6, 0, 0.6]) circle(x + i, z + 0.75, 0.2);
    } else if (/bath|powder/i.test(name)) {
      box(x - 0.5, z - 0.75, 0.75, 1.5, "A-FLOR-FIXT");
      circle(x + 0.55, z, 0.2, "A-FLOR-FIXT");
    } else if (/hall/i.test(name)) {
      // A flight of stairs.
      for (let i = 0; i <= 8; i += 1) line([x - 0.5, z - 0.1 + i * 0.08], [x + 0.5, z - 0.1 + i * 0.08], "A-FLOR-STRS");
    } else {
      box(x - 0.6, z - 0.35, 1.2, 0.7, layer);
    }
  }
}

export type OnSheet = {
  source?: Sheet["source"];
  /** Metres for one unit of the sheet. */
  meters?: number;
  /** Turned clockwise, degrees. */
  turn?: number;
  /** Whether the file says how large its units are. */
  says?: boolean;
  /** Metres on paper for one unit. */
  paper?: number;
  layers?: boolean;
};

/** Where a place on the sheet is in the building. */
export const placeInBuilding = ({ meters = 0.0254, turn = 0 }: OnSheet) => {
  const angle = (-turn * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return ([x, y]: Point): Point => {
    const [u, v] = [(x - 100) * meters, (y - 100) * meters];
    return [u * c - v * s, u * s + v * c];
  };
};

/** Where a place in the building ends up on the sheet. */
export const placeOnSheet = ({ meters = 0.0254, turn = 0 }: OnSheet) => {
  const angle = (turn * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return ([x, z]: Point): Point => [(x * c - z * s) / meters + 100, (x * s + z * c) / meters + 100];
};

export function sheetOf(strokes: Strokes, on: OnSheet = {}): Sheet {
  const { source = "dxf", meters = 0.0254, turn = 0, says = source === "dxf", paper = null, layers = false } = on;
  const put = placeOnSheet(on);
  const names = layers ? [...new Set([...strokes.lines, ...strokes.arcs, ...strokes.fills, ...strokes.texts].map(({ layer }) => layer))].sort() : ["0"];
  const layer = (name: string) => Math.max(0, names.indexOf(name));
  const lines: SheetLine[] = strokes.lines.map((item) => ({ a: put(item.a), b: put(item.b), pen: source === "dxf" ? 0 : item.pen / meters, layer: layer(item.layer) }));
  const arcs: SheetArc[] = strokes.arcs.map((item) => ({ center: put(item.center), radius: item.radius / meters, from: item.from + turn, to: item.to + turn, pen: source === "dxf" ? 0 : item.pen / meters, layer: layer(item.layer) }));
  const fills: SheetFill[] = strokes.fills.map((item) => ({ outline: item.outline.map(put), shade: item.shade, layer: layer(item.layer) }));
  const texts: SheetText[] = strokes.texts.map((item) => ({ text: item.text, at: put(item.at), height: item.height / meters, width: (item.text.length * item.height * 0.6) / meters, turn: item.turn + turn, layer: layer(item.layer) }));
  const bounds = boundsOf([...lines.flatMap(({ a, b }) => [a, b]), ...fills.flatMap(({ outline }) => outline), ...texts.map(({ at }) => at)]);
  return { name: "test", source, bounds, lines, arcs, fills, texts, layers: layers ? names : [""], unit: says ? { meters, because: "Units in the file" } : null, paper, picture: null };
}

/** What real files have and clean drawings don't. */
export type Roughness = {
  /** Line ends are off by at most this much, metres. */
  loose?: number;
  /** Share of the lines drawn twice, a hair apart. */
  doubled?: number;
  /** Lines longer than this are broken into pieces, metres. */
  broken?: number;
};

/** Numbers from 0 to 1 that look random and are the same every time. */
export function dice(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function roughen(strokes: Strokes, { loose = 0, doubled = 0, broken = 0 }: Roughness, seed = 1): Strokes {
  const roll = dice(seed);
  const off = ([x, z]: Point): Point => [x + (roll() * 2 - 1) * loose, z + (roll() * 2 - 1) * loose];
  const lines = strokes.lines.flatMap((line) => {
    const length = distance(line.a, line.b);
    const count = broken > 0 && length > broken ? Math.ceil(length / (broken * (0.6 + roll() * 0.8))) : 1;
    const d = toward(line.a, line.b);
    const pieces = Array.from({ length: count }, (_, i) => ({ ...line, a: off(along(line.a, d, (length * i) / count)), b: off(along(line.a, d, (length * (i + 1)) / count)) }));
    return roll() < doubled ? [...pieces, { ...line, a: off(line.a), b: off(line.b) }] : pieces;
  });
  return { ...strokes, lines };
}

/** What finding lines in a picture gives: whole pixels, often one off, and no words or circles. */
export function traced(sheet: Sheet, seed = 1): Sheet {
  const roll = dice(seed);
  const off = (value: number) => Math.round(value) + (roll() < 0.25 ? -1 : roll() > 0.75 ? 1 : 0);
  const pixel = ([x, y]: Point): Point => [off(x), off(y)];
  return {
    ...sheet,
    source: "picture",
    lines: sheet.lines.map((line) => ({ ...line, a: pixel(line.a), b: pixel(line.b), pen: Math.max(1, Math.round(line.pen)), layer: 0 })),
    fills: sheet.fills.map((fill) => ({ ...fill, outline: fill.outline.map(pixel), layer: 0 })),
    texts: [],
    layers: [""],
    unit: null,
  };
}
