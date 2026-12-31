/** Cabinet fronts and the pulls on them, for every kind of millwork. */
import type { Vec3 } from "../../model/types";
import { turned, type MeshBuilder } from "../meshBuilder";
import { choice, type ElementBuilder } from "./builder";

/** Where the pull is: near the left or right edge of a door, or across a drawer. Without it doors open in pairs. */
export type Front = { x0: number; x1: number; y0: number; y1: number; pull?: "left" | "right" | "across" | "none" };

export const FRONT_STYLE = { flat: 0, frame: 1, fluted: 2 } as const;
export const PULL_STYLE = { bar: 0, edge: 1, knob: 2, none: 3 } as const;

/** Settings that any piece with cabinet doors can offer. */
export const frontStyle = () =>
  choice("front", "Doors and drawers", FRONT_STYLE.flat, [
    { value: FRONT_STYLE.flat, label: "Flat" },
    { value: FRONT_STYLE.frame, label: "Slim frame" },
    { value: FRONT_STYLE.fluted, label: "Fluted" },
  ]);
export const pullStyle = () =>
  choice("pull", "Pulls", PULL_STYLE.bar, [
    { value: PULL_STYLE.bar, label: "Bar" },
    { value: PULL_STYLE.edge, label: "Edge pull" },
    { value: PULL_STYLE.knob, label: "Knob" },
    { value: PULL_STYLE.none, label: "None" },
  ]);

/** Doors and drawer fronts are boards of this thickness. */
export const BOARD = 0.02;
/** Left free along every edge of a front, so two of them are twice this apart. */
export const GAP = 0.0014;

export type FrontOptions = {
  /** One of FRONT_STYLE. */
  style?: number;
  /** Mesh of something nearly black, for what shows in the gaps between the fronts. */
  dark?: MeshBuilder;
};

/** Row of cabinet fronts between x0 and x1, about `target` wide each. Their backs are at z. */
export function cabinetFronts(
  builder: MeshBuilder,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z: number,
  target: number,
  /** Splits a front into this many drawers. */
  drawers: (index: number) => number = () => 1,
  options: FrontOptions = {},
): Front[] {
  const total = x1 - x0;
  const columns = Math.max(1, Math.round(total / target));
  const stacks = Array.from({ length: columns }, (_, i): Front[] => {
    const rows = drawers(i);
    return Array.from({ length: rows }, (_, j) => ({
      x0: x0 + (total * i) / columns,
      x1: x0 + (total * (i + 1)) / columns,
      y0: y0 + ((y1 - y0) * j) / rows,
      y1: y0 + ((y1 - y0) * (j + 1)) / rows,
      ...(rows > 1 ? {} : { pull: i % 2 === 0 ? "right" : "left" }),
    }));
  });
  options.dark?.quad([x0, y0, z - 0.001], [total, 0, 0], [0, y1 - y0, 0], { step: Infinity });
  return stacks.flatMap((stack, i) => stackOfFronts(builder, stack, z, i, options.style));
}

/** Fronts above each other, cut from one sheet of veneer: the grain runs through. Returns them without the gaps around them. */
export function stackOfFronts(builder: MeshBuilder, stack: Front[], z: number, sheet: number, style: number = FRONT_STYLE.flat): Front[] {
  // Veneer is picked by plane, so another one is a matter of drawing from a little farther back.
  const back = 0.008 * (sheet + 1);
  const leaf = builder.placed({ origin: [0, 0, -back], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
  return stack.map((front) => {
    const own = { ...front, x0: front.x0 + GAP, x1: front.x1 - GAP, y0: front.y0 + GAP, y1: front.y1 - GAP };
    const [width, height] = [own.x1 - own.x0, own.y1 - own.y0];
    if (style === FRONT_STYLE.frame && width > 0.14 && height > 0.1) framed(leaf, own, z + back);
    else if (style === FRONT_STYLE.fluted && width > 0.1) fluted(leaf, own, z + back);
    else leaf.box([own.x0, own.y0, z + back], [own.x1, own.y1, z + back + BOARD], { step: 0.07, bevel: 0.0016, grain: "y", skip: ["-z"] });
    return own;
  });
}

/** Two stiles, two rails between them and a panel set back. */
function framed(builder: MeshBuilder, { x0, x1, y0, y1 }: Front, z: number) {
  const wide = 0.024;
  const face = z + BOARD;
  // Sharp edges: so many thin highlights side by side would shimmer.
  const piece = { step: 0.2, bevel: 0 };
  for (const x of [x0, x1 - wide]) builder.box([x, y0, z], [x + wide, y1, face], { ...piece, grain: "y", skip: ["-z"] });
  // A hair behind the stiles, so the joint shows and the two never share a plane.
  for (const y of [y0, y1 - wide]) builder.box([x0 + wide, y, z], [x1 - wide, y + wide, face - 0.0002], { ...piece, grain: "x", skip: ["-z", "-x", "+x"] });
  // Just up to the frame: corners inside the wood would get no light, and darken the panel around them.
  builder.quad([x0 + wide, y0 + wide, face - 0.007], [x1 - x0 - wide * 2, 0, 0], [0, y1 - y0 - wide * 2, 0], { step: 0.07, uv: [x0, y0] });
}

/** Half-round ribs side by side on a board. */
function fluted(builder: MeshBuilder, { x0, x1, y0, y1 }: Front, z: number) {
  const ribs = Math.max(3, Math.round((x1 - x0) / 0.024));
  const pitch = (x1 - x0) / ribs;
  const high = 0.005;
  const base = z + BOARD - high;
  builder.box([x0, y0, z], [x1, y1, base], { step: 0.2, bevel: 0, grain: "y", skip: ["-z", "+z"] });
  // At least three, or light from right above a drawer would seem to fill all of it.
  const rows = Math.max(3, Math.round((y1 - y0) / 0.17));
  // Slope where two ribs meet, from the circle through their width and height.
  const lean = 2 * Math.atan((2 * high) / pitch);
  const across: Array<[number, number, number]> = [[0, 0, -lean], [0.5, high, 0], [1, 0, lean]];
  for (let i = 0; i < ribs; i += 1) {
    const first = builder.vertexCount;
    for (let j = 0; j <= rows; j += 1) {
      const y = y0 + ((y1 - y0) * j) / rows;
      for (const [share, out, angle] of across) {
        const x = x0 + pitch * (i + share);
        builder.vertex([x, y, base + out], [Math.sin(angle), 0, Math.cos(angle)], x, y);
      }
    }
    for (let j = 0; j < rows; j += 1) {
      for (const k of [0, 1]) {
        const a = first + j * 3 + k;
        builder.triangle(a, a + 1, a + 4);
        builder.triangle(a, a + 4, a + 3);
      }
    }
    for (const side of [1, -1]) {
      const [a, m, c] = across.map(([share, out]) => builder.vertex([x0 + pitch * (i + share), side > 0 ? y1 : y0, base + out], [0, side, 0], pitch * share, out));
      builder.triangle(a, side > 0 ? m : c, side > 0 ? c : m);
    }
  }
}

export type PullOptions = {
  /** One of PULL_STYLE. */
  style?: number;
  /** How far they stand out from the fronts. Within the counter above, or people catch on them. */
  reach?: number;
};

/** Pulls for fronts whose backs are 2 mm behind z. On wall cabinets (`high`) they are at the bottom of the door. */
export function pulls(b: ElementBuilder, fronts: Front[], z: number, high: boolean, { style = PULL_STYLE.bar, reach = BOARD }: PullOptions = {}) {
  if (style === PULL_STYLE.none) return;
  const metal = b.part("pulls", "metal", { cellSize: 0.3, occludes: false });
  const face = z + BOARD - 0.002;
  fronts.forEach((front, index) => {
    const [width, height] = [front.x1 - front.x0, front.y1 - front.y0];
    // Doors open in pairs, so pulls meet in the middle.
    const pull = front.pull ?? (height < 0.45 ? "across" : index % 2 === 0 ? "right" : "left");
    if (pull === "none") return;
    const across = pull === "across";
    const middle = (front.x0 + front.x1) / 2;
    const side = Math.min(width / 2, 0.04);
    const x = across ? middle : pull === "right" ? front.x1 - side : front.x0 + side;
    if (style === PULL_STYLE.edge) {
      const half = across ? Math.min(0.11, width * 0.3) : Math.min(0.06, width * 0.3);
      const place = across ? middle : pull === "right" ? front.x1 - half - 0.03 : front.x0 + half + 0.03;
      edgePull(metal, place, half, high && !across ? front.y0 : front.y1, high && !across ? -1 : 1, face, Math.min(reach, 0.016));
      return;
    }
    if (style === PULL_STYLE.knob) {
      const y = across ? (front.y0 + front.y1) / 2 : high ? front.y0 + 0.055 : front.y1 - 0.055;
      // Wide drawers have two, or they jam.
      const places = across && width > 0.7 ? [front.x0 + width / 4, front.x1 - width / 4] : [x];
      for (const place of places) knob(metal, [place, y, face], reach);
      return;
    }
    if (across) {
      const y = height < 0.2 ? (front.y0 + front.y1) / 2 : front.y1 - 0.065;
      const half = Math.min(0.16, width * 0.24);
      bar(metal, [x - half, y, face], [x + half, y, face], reach);
      return;
    }
    // Tall doors are pulled at the height of a hand.
    const long = Math.min(height > 1.4 ? 0.42 : 0.22, height * 0.5);
    const low = height > 1.4 ? Math.min(front.y1 - long - 0.06, Math.max(front.y0 + 0.06, 1.05 - long / 2)) : high ? front.y0 + 0.055 : front.y1 - 0.055 - long;
    bar(metal, [x, low, face], [x, low + long, face], reach);
  });
}

/** Slim bar on two posts, level or upright, from one end to the other. */
export function bar(metal: MeshBuilder, from: Vec3, to: Vec3, reach: number) {
  const level = Math.abs(to[0] - from[0]) > Math.abs(to[1] - from[1]);
  const [half, thick] = [0.005, Math.min(0.009, reach * 0.42)];
  const out = from[2] + reach;
  const [dx, dy] = level ? [0, half] : [half, 0];
  metal.box([from[0] - dx, from[1] - dy, out - thick], [to[0] + dx, to[1] + dy, out], { step: 0.3, bevel: 0.0021 });
  const inset = Math.min(0.024, (level ? to[0] - from[0] : to[1] - from[1]) * 0.2);
  for (const end of [from, to]) {
    const inward = (end === from ? 1 : -1) * inset;
    const [x, y] = level ? [end[0] + inward, end[1]] : [end[0], end[1] + inward];
    // Into the bar, past its eased edge.
    metal.box([x - 0.004, y - 0.004, from[2]], [x + 0.004, y + 0.004, out - thick + 0.0024], { step: 0.3, bevel: 0.001, skip: ["-z", "+z"] });
  }
}

/** Bent strip on the top or bottom edge of a front, with a lip to pull at. */
function edgePull(metal: MeshBuilder, x: number, half: number, edge: number, up: 1 | -1, face: number, reach: number) {
  const [thick, lip] = [0.0015, 0.011];
  const at = (from: number, to: number): [number, number] => (up > 0 ? [edge + from, edge + to] : [edge - to, edge - from]);
  const [p0, p1] = at(0.0002, 0.0002 + thick);
  metal.box([x - half, p0, face - 0.014], [x + half, p1, face + reach], { step: 0.3, bevel: 0.0005 });
  // Into the first piece, and a hair smaller, so that nothing shows between them.
  const [l0, l1] = at(-lip, 0.0002 + thick / 2);
  const inset = 0.0002;
  metal.box([x - half + inset, l0, face + reach - thick - inset], [x + half - inset, l1, face + reach - inset], { step: 0.3, bevel: 0.0005, skip: [up > 0 ? "+y" : "-y"] });
}

function knob(metal: MeshBuilder, at: Vec3, reach: number) {
  const h = reach / 0.0245;
  const profile: Array<[number, number]> = [
    [0.0082, 0],
    [0.0052, 0.0035],
    [0.0052, 0.011],
    [0.0135, 0.0168],
    [0.014, 0.0205],
    [0.0105, 0.0242],
    [0, 0.0245],
  ];
  metal.placed(turned(at, "x", 90)).lathe([0, 0, 0], profile.map(([r, y]): [number, number] => [r, y * h]), 14);
}
