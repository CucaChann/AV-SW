/** Tubs and glass screens. Vanities are in vanity.ts, and what hangs in a bathroom in bathFittings.ts. */
import type { Vec3 } from "../../model/types";
import { feet } from "../../model/units";
import { roundedRectangle, turned } from "../meshBuilder";
import { BATH_FITTINGS } from "./bathFittings";
import { AXIS, foldedTowel, hose, popUp, post, revolve, SLIM, spout, TERRY } from "./bathParts";
import { choice, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { vanityElement } from "./vanity";

/**
 * Section through a tub of height h: how far inside the outline at the ends and
 * at the sides, and how high. Up the outside, over a rim as thick all around,
 * down the sloped inside and to the drain.
 */
const tubSection = (h: number): Vec3[] => [
  [0.15, 0.106, 0],
  [0.146, 0.102, 0.007],
  [0.128, 0.088, h * 0.18],
  [0.097, 0.066, h * 0.4],
  [0.058, 0.039, h * 0.62],
  [0.02, 0.013, h * 0.84],
  [0.003, 0.002, h - 0.022],
  [0, 0, h - 0.01],
  [0.003, 0.003, h - 0.003],
  [0.01, 0.01, h],
  [0.027, 0.027, h],
  [0.0345, 0.0345, h - 0.003],
  [0.0385, 0.0385, h - 0.011],
  [0.045, 0.042, h - 0.04],
  [0.066, 0.048, h * 0.81],
  [0.093, 0.056, h * 0.69],
  [0.128, 0.067, h * 0.57],
  [0.168, 0.081, h * 0.46],
  [0.215, 0.1, h * 0.36],
  [0.27, 0.13, h * 0.28],
  [0.35, 0.18, h * 0.225],
  [0.48, 0.25, h * 0.205],
];

const FILLER_OFF = 0.1;

/** Floor-standing filler behind the tub: mixer, spout, and a hand shower on its hose. */
function tubFiller(b: ElementBuilder, h: number, z: number) {
  const metal = b.part("filler", "metal", SLIM);
  const mixer = h + 0.14;
  const top = h + 0.33;
  metal.lathe([0, 0, z], [[0.052, 0], [0.052, 0.007], [0.0505, 0.0085], [0.0185, 0.0085], [0.0185, 0.03], [0.0165, 0.032]], 28);
  metal.tube([[0, 0.025, z], [0, mixer / 2, z], [0, mixer, z]], 0.0165, { segments: 16, caps: false });
  spout(metal, [[0, mixer, z], [0, top, z], [0, top, z + 0.235], [0, top - 0.05, z + 0.235]], 0.0142, 0.045);
  // The mixer lies across the pipe, with the lever on one end and the diverter on the other.
  const lying = metal.placed(turned([-0.075, mixer, z], "z", -90));
  lying.lathe([0, 0, 0], [[AXIS, 0], [0.0194, 0], [0.021, 0.0016], [0.021, 0.1484], [0.0194, 0.15], [AXIS, 0.15]], 22);
  post(lying, [0, 0.151, 0], 0.0205, 0.026, 22);
  metal.tube([[0.09, mixer + 0.012, z], [0.093, mixer + 0.03, z + 0.004], [0.097, mixer + 0.105, z + 0.012]], 0.0042, { segments: 9 });
  post(metal.placed(turned([-0.076, mixer, z], "z", 90)), [0, 0, 0], 0.0125, 0.014);
  // Cradle and hand shower on the side of the diverter.
  const [hx, hz] = [-0.112, z + 0.004];
  metal.lathe([hx, mixer - 0.016, hz], [[0.012, 0], [0.0175, 0], [0.0175, 0.03], [0.012, 0.03], [0.012, 0.012]], 18);
  metal.lathe([hx, mixer - 0.03, hz], [[AXIS, 0], [0.0095, 0], [0.0105, 0.014], [0.0115, 0.04], [0.0115, 0.195], [0.0098, 0.2], [AXIS, 0.2005]], 16);
  hose(metal, [hx, mixer - 0.028, hz], [-0.045, mixer - 0.018, z], mixer - 0.43);
}

/** Board across the tub with a towel and a small jar on it. */
function bathBoard(b: ElementBuilder, a: number, c: number, h: number) {
  const x = a * 0.36;
  // As long as the tub is wide there, so its ends lie on the rim.
  const long = c * (1 - (x / a) ** 2.5) ** (1 / 2.5) + 0.006;
  // Neither the board nor what lies on it is thick enough to throw a shadow on the tub: it would be blotches.
  const resting = { cellSize: 0.1, occludes: false };
  const board = b.part("board", "board", SLIM);
  const lying = board.placed(turned([x, h + 0.0004, 0], "x", -90));
  lying.slab(roundedRectangle(0.185, long * 2, 0.012), 0, 0.017, { bevel: 0.002, back: true });
  const random = seededRandom(b.element.id);
  const cloth = b.part("towels", TERRY, resting);
  // Turned to lie with its fold toward the bather.
  const turnedCloth = cloth.placed(turned([x + 0.004, h + 0.0175, long * 0.42], "y", -90));
  for (let i = 0; i < 2; i += 1) foldedTowel(turnedCloth, [0, i * 0.0325, 0], 0.22 - i * 0.004, 0.15, 0.034, random);
  revolve(b.part("jar", "ceramic-sand", resting), [x, h + 0.0174, -long * 0.52], [[0.03, 0], [0.034, 0.003], [0.0365, 0.012], [0.0365, 0.074], [0.036, 0.0765], [0.034, 0.0765], [0.0332, 0.073], [0.031, 0.014], [0, 0.009]], 24);
}

const tubElement: ElementDefinition = {
  kind: "tub",
  label: "Freestanding tub",
  group: "Kitchen and bath",
  mount: "floor",
  params: [
    length("width", "Length", 1.7, 1.2, 2),
    length("depth", "Width", 0.8, 0.6, 1.1),
    length("height", "Height", 0.58, 0.45, 0.75),
    toggle("filler", "Floor filler", true),
    toggle("board", "Bath board", true),
  ],
  finishes: [
    { key: "metal", label: "Filler", uses: ["metal"], default: "metal-brass" },
    { key: "board", label: "Bath board", uses: ["cabinet"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height + (p.filler ? 0.35 : 0.1), depth: p.depth + (p.filler ? (FILLER_OFF + 0.055) * 2 : 0) }),
  build(b) {
    const h = b.p("height");
    const a = b.p("width") / 2;
    const c = b.p("depth") / 2;
    const rows: Vec3[] = [...tubSection(h), [a - 0.002, c - 0.002, h * 0.2]];
    const squarish = 2 / 2.5;
    b.part("shell", "porcelain", { cellSize: 0.1 }).surface(64, rows.length - 1, (u, v) => {
      const angle = -u * Math.PI * 2;
      const [ends, sides, y] = rows[Math.round(v * (rows.length - 1))];
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [Math.sign(cos) * Math.abs(cos) ** squarish * (a - ends), y, Math.sign(sin) * Math.abs(sin) ** squarish * (c - sides)];
    });
    const metal = b.part("filler", "metal", SLIM);
    popUp(metal, [0, h * 0.2 + 0.001, 0], 0.036);
    // The overflow lies flat on the wall below the spout, which slopes less the taller the tub is.
    const slope = (Math.atan2(0.014, h * 0.31 - 0.04) * 180) / Math.PI;
    popUp(metal.placed(turned([0, h * 0.81, -c + 0.0485], "x", 90 - slope)), [0, 0, 0], 0.031);
    if (b.p("filler")) tubFiller(b, h, -c - FILLER_OFF);
    if (b.p("board")) bathBoard(b, a, c, h);
  },
};

const DOOR = { none: 0, left: 1, right: 2 };
/** Half the thickness of the glass. */
const GLASS = 0.005;

/** Glass from x0 to x1, with the edges that show polished. */
function glassPanel(b: ElementBuilder, key: string, x0: number, x1: number, y0: number, y1: number, open: Array<"left" | "right" | "bottom">) {
  b.pane(key, "glass", x0, x1, y0, y1, 0);
  // Thin blocks rather than faces: the edge shows through the glass from the other side too.
  const edge = b.part("glass-edge", "glass-edge", SLIM);
  const t = 0.0018;
  const options = { step: 0.3, bevel: 0 };
  edge.box([x0, y1 - t, -GLASS], [x1, y1, GLASS], options);
  if (open.includes("bottom")) edge.box([x0, y0, -GLASS], [x1, y0 + t, GLASS], options);
  if (open.includes("left")) edge.box([x0, y0 + t, -GLASS], [x0 + t, y1 - t, GLASS], options);
  if (open.includes("right")) edge.box([x1 - t, y0 + t, -GLASS], [x1, y1 - t, GLASS], options);
}

/**
 * U-shaped channel the glass stands in: on the floor, or up the wall at `wall`
 * with the glass to its right (1) or left (-1). Nothing dark in it, which would
 * break up into dots from across the room.
 */
function channel(b: ElementBuilder, from: number, to: number, wall?: { x: number; side: 1 | -1 }) {
  const metal = b.part("channel", "metal", SLIM);
  /** From `end` inside both ends and off the wall or floor, so that no two strips share a face. */
  const strip = (tall: number, z0: number, z1: number, bevel: number, end: number) => {
    const [near, far] = wall ? [wall.x + wall.side * end, wall.x + wall.side * tall].sort((p, q) => p - q) : [end, tall];
    if (wall) metal.box([near, from + end, z0], [far, to - end, z1], { step: 0.3, bevel });
    else metal.box([from + end, near, z0], [to - end, far, z1], { step: 0.3, bevel });
  };
  // On the wall it reaches past a baseboard.
  const high = wall ? 0.016 : 0.01;
  const [inside, thick] = [GLASS + 0.0006, 0.003];
  strip(high, inside, inside + thick, 0.0007, 0);
  strip(high, -inside - thick, -inside, 0.0007, 0);
  // Its floor runs in under both sides, or a dark slit shows along them.
  strip(high - 0.0045, -inside - 0.001, inside + 0.001, 0, 0.0005);
}

const glassScreenElement: ElementDefinition = {
  kind: "glass-screen",
  label: "Glass screen",
  group: "Kitchen and bath",
  mount: "floor",
  params: [
    length("width", "Width", feet(4), 0.3, 5),
    length("height", "Height", feet(7), 0.8, 4),
    choice("fixing", "Held by", 0, [
      { value: 0, label: "Channels" },
      { value: 1, label: "Clamps" },
    ]),
    choice("door", "Door", DOOR.none, [
      { value: DOOR.none, label: "None" },
      { value: DOOR.left, label: "On the left" },
      { value: DOOR.right, label: "On the right" },
    ]),
    toggle("rail", "Rail along the top", false),
  ],
  finishes: [{ key: "metal", label: "Channel", uses: ["metal"], default: "metal-black" }],
  size: (p) => ({ width: p.width, height: p.height, depth: p.door ? 0.13 : 0.03 }),
  build(b) {
    const x = b.p("width") / 2;
    const h = Math.min(b.p("height"), b.room.height);
    const metal = b.part("channel", "metal", SLIM);
    const clamps = b.p("fixing") === 1;
    const door = x > 0.35 ? b.p("door") : DOOR.none;
    // The door hangs on the wall at one end, the fixed glass is held by the wall at the other.
    const leaf = door === DOOR.none ? 0 : Math.min(0.75, x);
    const [from, to] = [door === DOOR.left ? -x + leaf : -x, door === DOOR.right ? x - leaf : x];
    const wall = door === DOOR.left ? ({ x, side: -1 } as const) : ({ x: -x, side: 1 } as const);
    const free = wall.side > 0 ? "right" : "left";
    const [left, right] = wall.side > 0 ? [from + 0.001, to] : [from, to - 0.001];
    glassPanel(b, "glass", left, right, clamps ? 0.008 : 0.006, h, clamps ? ["left", "right", "bottom"] : [free]);
    if (clamps) {
      const clamp = (cx: number, cy: number) => metal.box([cx - 0.022, cy - 0.022, -0.0125], [cx + 0.022, cy + 0.022, 0.0125], { step: 0.2, bevel: 0.002 });
      const number = Math.max(2, Math.round((to - from) / 0.9) + 1);
      for (let i = 0; i < number; i += 1) clamp(from + 0.12 + ((to - from - 0.24) * i) / (number - 1), 0.0225);
      for (const y of [h * 0.3, h * 0.88]) clamp(wall.x + wall.side * 0.0225, y);
    } else {
      channel(b, from, to);
      channel(b, 0.0105, h, wall);
    }
    // The rail caps the free end of the glass too.
    if (b.p("rail")) metal.box([wall.side > 0 ? from + 0.0015 : from - 0.001, h - 0.011, -0.0095], [wall.side > 0 ? to + 0.001 : to - 0.0015, h + 0.0004, 0.0095], { step: 0.3, bevel: 0.0015 });
    if (door === DOOR.left) glassDoor(b, -x, from, h);
    if (door === DOOR.right) glassDoor(b, x, to, h);
  },
};

/** Glass door on two hinges on the wall, with a bar handle on both sides where it closes. */
function glassDoor(b: ElementBuilder, hinge: number, latch: number, h: number) {
  const metal = b.part("channel", "metal", SLIM);
  const inward = Math.sign(latch - hinge);
  const [x0, x1] = [hinge + inward * 0.005, latch - inward * 0.004].sort((p, q) => p - q);
  glassPanel(b, "door", x0, x1, 0.009, h - 0.003, ["left", "right", "bottom"]);
  for (const y of [h * 0.13, h * 0.85]) {
    // A plate on the wall, and the clamp that turns in front of it.
    const block = (from: number, to: number, z: number) => {
      const [near, far] = [hinge + inward * from, hinge + inward * to].sort((p, q) => p - q);
      metal.box([near, y - 0.045, -z], [far, y + 0.045, z], { step: 0.2, bevel: 0.0018 });
    };
    block(0, 0.006, 0.026);
    block(0.0075, 0.058, 0.0135);
  }
  const [x, middle, half] = [latch - inward * 0.07, 1.05, 0.17];
  for (const side of [1, -1]) {
    metal.tube([[x, middle - half, side * 0.048], [x, middle + half, side * 0.048]], 0.0095, { segments: 14 });
    for (const y of [middle - half + 0.03, middle + half - 0.03]) {
      const standoff = metal.placed(turned([x, y, side * GLASS], "x", side * 90));
      post(standoff, [0, 0, 0], 0.0115, 0.004);
      post(standoff, [0, 0.003, 0], 0.0065, 0.036, 12);
    }
  }
}

export const BATH: readonly ElementDefinition[] = [vanityElement, tubElement, glassScreenElement, ...BATH_FITTINGS];
