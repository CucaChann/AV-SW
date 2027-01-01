/** Pieces to furnish with, and the space each of them really takes up. */
import type { Element } from "../../model/types";
import { paramValue } from "../../scene/elements/builder";
import { getElementDefinition } from "../../scene/elements";
import { FEET } from "../../scene/feet";
import { getFurniture } from "../../scene/furniture";
import type { Face } from "../../scene/shell";
import { from, rectangle, turnOf, type Shape, type Spot } from "./shapes";

/** Part of a piece, in its own directions: right, up, and to the front. */
type Block = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];

export type Solid = { shape: Shape; low: number; high: number };

/** A piece at its place, before it has an id. */
export type Item = {
  element: Omit<Element, "id">;
  spot: Spot;
  solids: Solid[];
  /** What touches the floor. */
  base: Shape | null;
  /** The piece a room is about: people have to get there. */
  main?: boolean;
  /** What it stands on, for small things. */
  on?: Item;
};

export type Looks = { params?: Record<string, number>; finishes?: Record<string, string> };

/** How far a hearth stands out from its fireplace, however high it is. */
export const HEARTH_DEPTH = 0.342;
/** The kitchen's counter with the towel and pulls that stand out from it. */
const COUNTER = 0.665;

type Sizes = (p: (key: string) => number, height: number) => Block[];

/**
 * What each kind takes up where that isn't simply the box of its size: measured
 * from the parts it is built of. Things on a wall start at the wall.
 */
const TAKES: Record<string, Sizes> = {
  drapery: (p, h) => [[-p("width") / 2 - 0.012, p("width") / 2 + 0.012, 0, h, 0, 0.155]],
  bookcase: (p) => {
    const [w, base] = [p("width") / 2, p("base")];
    return base > 0.1 ? [[-w, w, 0, base + 0.05, 0, p("depth") + 0.08], [-w, w, base + 0.05, p("height"), 0, p("depth") + 0.045]] : [[-w, w, 0, p("height"), 0, p("depth")]];
  },
  niche: (p) => [[-p("width") / 2, p("width") / 2, 0, p("height"), 0, 0.01]],
  "floating-shelves": (p) => [[-p("width") / 2, p("width") / 2, 0, p("spacing") * (p("count") - 1) + p("thickness") + 0.3, 0, p("depth")]],
  closet: (p) => [[-p("width") / 2, p("width") / 2, 0, p("height"), 0, p("depth") + 0.01]],
  kitchen: (p) => {
    const w = p("width") / 2;
    return [[-w, w, 0, 1.4, 0, COUNTER], [-w, w, 1.4, p("uppers") === 1 ? 1.42 + p("upperHeight") : 2.1, 0, p("uppers") === 0 ? 0.03 : 0.4]];
  },
  island: (p) => [[-p("width") / 2 - 0.004, p("width") / 2 + 0.004, 0, 1.06, -p("depth") / 2, p("depth") / 2]],
  vanity: (p) => {
    const [w, m] = [p("width") / 2 + 0.005, p("mirrorWidth") / 2 + 0.005];
    return [[-w, w, p("floating") ? 0.3 : 0, 1.2, 0, 0.54], [-m, m, 1.05, 1.08 + p("mirrorHeight"), 0, 0.06]];
  },
  tub: (p) => {
    const [a, c] = [p("width") / 2, p("depth") / 2];
    return [[-a, a, 0, p("height") + (p("board") ? 0.1 : 0.005), -c, c], ...(p("filler") ? [[-0.16, 0.13, 0, p("height") + 0.36, -c - 0.16, -c + 0.16] as Block] : [])];
  },
  "glass-screen": (p) => {
    const thick = p("door") ? 0.06 : 0.015;
    return [[-p("width") / 2, p("width") / 2, 0, p("height"), -thick, thick]];
  },
  shower: (p) => [[-0.13, 0.42, 0.5, p("headHeight") + 0.095, 0, p("reach") + p("headSize") / 2]],
  "towel-bar": (p) => {
    const [side, high] = p("style") === 2 ? [0.36, 1.08] : [p("width") / 2 + 0.01, p("style") === 3 ? p("height") + 0.01 : 0.73];
    return [[-side, side, 0, high, 0, p("style") === 1 ? 0.18 : 0.125]];
  },
  toilet: (p) => [[-0.19, 0.19, 0.08, 1.1, 0, 0.545], ...(p("paper") ? [[0.19, 0.47, 0.5, 0.75, 0, 0.13] as Block] : [])],
  fireplace: (p, h) => {
    const w = p("width") / 2;
    return [[-w, w, 0, Math.min(p("height"), h), 0, p("depth") + 0.002], ...(p("hearth") > 0 ? [[-w, w, 0, p("hearth") + 0.005, 0, p("depth") + HEARTH_DEPTH] as Block] : [])];
  },
  "feature-panel": (p, h) => [[-p("width") / 2, p("width") / 2, 0, Math.min(p("height"), h), 0, p("thickness") + 0.032]],
  art: (p) => [[-p("width") / 2 - 0.002, p("width") / 2 + 0.002, -0.002, p("height") + 0.002, 0, 0.05]],
  headboard: (p) => {
    const [w, inner] = [p("width") / 2, p("bed") / 2 + 0.07];
    const panel: Block = [-w - 0.013, w + 0.013, 0.015, p("height") + 0.013, 0, 0.12];
    const outer = Math.min(w - 0.02, inner + 0.62);
    // The nightstands hang on it, with a few things on top.
    return p("nightstands") && outer - inner > 0.25 ? [panel, [-outer, -inner, 0.1, 0.95, 0, 0.46], [inner, outer, 0.1, 0.95, 0, 0.46]] : [panel];
  },
  bed: (p) => {
    const w = p("size") / 2;
    // Only the pillows are high: the rest fits under most windows.
    return [[0.06 - w, w - 0.06, 0, 0.3, 0.1, 1.96], [-w - 0.14, w + 0.14, 0.08, 1.08, 0, 0.8], [-w - 0.14, w + 0.14, 0.08, 0.72, 0.8, 2.16]];
  },
  table: (p) => {
    const [x, z] = [p("width") / 2, (p("shape") === 1 ? p("width") : p("depth")) / 2];
    return [[-x, x, 0, p("height"), -z, z]];
  },
};

function solidsAt(spot: Spot, blocks: readonly Block[], lift: number): Solid[] {
  return blocks.map(([x0, x1, y0, y1, z0, z1]) => ({ shape: rectangle(spot, x0, x1, z0, z1), low: y0 + lift, high: y1 + lift }));
}

const byKind = (kind: string, params: Record<string, number>) => {
  const definition = getElementDefinition(kind);
  if (!definition) throw new Error(`There is no ${kind}`);
  const element = { params } as Element;
  return { definition, p: (key: string) => paramValue(definition, element, key) };
};

/** Turns what is asked for into what the element really gets, so that both have the same size. */
function heldParams(kind: string, params: Record<string, number>) {
  const { definition, p } = byKind(kind, params);
  const known = new Set(definition.params.map(({ key }) => key));
  return Object.fromEntries(Object.entries(params).map(([key, given]) => [key, known.has(key) ? round(p(key)) : given]));
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;

function blocksOf(kind: string, params: Record<string, number>, roomHeight: number): Block[] {
  const { definition, p } = byKind(kind, params);
  const own = TAKES[kind];
  if (own) return own(p, roomHeight);
  const { width, height, depth } = definition.size(Object.fromEntries(definition.params.map(({ key }) => [key, p(key)])), { height: roomHeight, ceiling: { type: "flat" } } as never);
  return definition.mount === "wall" ? [[-width / 2, width / 2, 0, height, 0, depth]] : [[-width / 2, width / 2, 0, height, -depth / 2, depth / 2]];
}

/** Middle of a wall, `u` to the right, as a place that looks into the room. */
export const onFace = ({ a, b, right, normal }: Face, u = 0): Spot => ({
  at: [(a[0] + b[0]) / 2 + right[0] * u, (a[1] + b[1]) / 2 + right[1] * u],
  turn: turnOf(normal),
});

/** Kinds on a wall that hang there, even where they reach almost down to the floor. */
const HANGS = new Set(["drapery", "headboard", "art", "display", "niche"]);

/** Something on or against a wall, `u` from its middle to the right. `offset` stands it off the wall. */
export function onWall(kind: string, name: string, face: Face, u: number, { params = {}, finishes = {} }: Looks = {}, elevation = 0): Item {
  const held = heldParams(kind, params);
  const spot = onFace(face, round(u));
  const off = held.offset > 0 ? held.offset : 0;
  const blocks = blocksOf(kind, held, face.height).map(([x0, x1, y0, y1, z0, z1]): Block => [x0, x1, y0, y1, z0 + off, z1 + off]);
  return {
    element: { kind, name, wall: face.id, along: round(u), x: 0, z: 0, rotation: 0, elevation: round(elevation), params: held, finishes },
    spot,
    solids: solidsAt(spot, blocks, elevation),
    base: blocks[0][2] + elevation < 0.03 && !HANGS.has(kind) ? rectangle(spot, blocks[0][0], blocks[0][1], blocks[0][4], blocks[0][5]) : null,
  };
}

/** Something loose, drawn from dimensions. */
export function onFloor(kind: string, name: string, spot: Spot, { params = {}, finishes = {} }: Looks = {}, roomHeight = 2.4): Item {
  const held = heldParams(kind, params);
  const blocks = blocksOf(kind, held, roomHeight);
  const [x0, x1, , , z0, z1] = blocks[0];
  const { at, turn } = spot;
  return {
    element: { kind, name, wall: null, along: 0, x: round(at[0]), z: round(at[1]), rotation: turn, elevation: 0, params: held, finishes },
    spot,
    solids: kind === "rug" ? [] : solidsAt(spot, blocks, 0),
    base: rectangle(spot, x0, x1, z0, z1),
  };
}

/** Furniture and objects that come as models. */
export function model(modelId: string, name: string, spot: Spot, scale = 1): Item {
  const { size } = getFurniture(modelId)!;
  const [w, h, d] = size.map((n) => n * scale);
  const { at, turn } = spot;
  const feet = FEET[modelId]?.map(([x, z]) => from(spot, x * scale, z * scale).at);
  return {
    element: { kind: "model", modelId, name, wall: null, along: 0, x: round(at[0]), z: round(at[1]), rotation: turn, elevation: 0, params: scale === 1 ? {} : { scale }, finishes: {} },
    spot,
    solids: solidsAt(spot, [[-w / 2, w / 2, 0, h, -d / 2, d / 2]], 0),
    base: feet ?? rectangle(spot, -w / 2, w / 2, -d / 2, d / 2),
  };
}

export const sizeOf = (modelId: string) => {
  const [width, height, depth] = getFurniture(modelId)!.size;
  return { width, height, depth };
};

/** A small thing on a piece, `x` to its right and `z` to its front from the middle of its top. */
export function onTop(holder: Item, modelId: string, name: string, x: number, z: number, top: number, turn = 0, scale = 1): Item {
  const item = model(modelId, name, from(holder.spot, x, z, turn), scale);
  item.element.elevation = round(top);
  return { ...item, solids: item.solids.map(({ shape, low, high }) => ({ shape, low: low + top, high: high + top })), base: null, on: holder };
}
