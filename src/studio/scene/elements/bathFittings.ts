/** Shower fittings, towel bars, toilets and bath mats. */
import type { Vec3 } from "../../model/types";
import { inches } from "../../model/units";
import { roundCorners, roundedRectangle, turned, type MeshBuilder } from "../meshBuilder";
import { AXIS, drapedTowel, foldedTowel, hookedTowel, hose, offWall, PILE, post, rosette, SLIM, spout, TERRY } from "./bathParts";
import { choice, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";

const DRAIN = { none: 0, linear: 1, square: 2 };
/** Where the rail of the hand shower is, right of the rain head. */
const RAIL = 0.33;
const PIPE = 0.0105;

/** Thin rain head that hangs from its arm, with rubber nozzles in its face. `y` is its underside. */
function rainHead(b: ElementBuilder, y: number, z: number, size: number, square: boolean) {
  const metal = b.part("fittings", "metal", SLIM);
  const r = size / 2;
  const thick = 0.008;
  if (square) {
    metal.placed(turned([0, y, z], "x", -90)).slab(roundedRectangle(size, size, 0.012), 0, thick, { bevel: 0.0015, back: true });
    metal.lathe([0, y + thick, z], [[0.03, 0], [0.028, 0.006], [0.0165, 0.011], [0.0165, 0.034], [PIPE, 0.036]], 20);
  } else {
    metal.lathe([0, y, z], [[AXIS, 0], [r - 0.0015, 0], [r, 0.0015], [r, thick - 0.002], [r - 0.003, thick], [0.034, thick + 0.004], [0.0165, thick + 0.012], [0.0165, thick + 0.034], [PIPE, thick + 0.036]], 36);
  }
  const nozzles = b.part("nozzles", "rubber-black", SLIM);
  const spots: Array<[number, number]> = [];
  if (square) {
    const side = Math.max(4, Math.min(7, Math.round(size / 0.04)));
    for (let i = 0; i < side; i += 1) for (let k = 0; k < side; k += 1) spots.push([(i / (side - 1) - 0.5) * (size - 0.05), (k / (side - 1) - 0.5) * (size - 0.05)]);
  } else {
    for (const [share, number] of [[0.2, 5], [0.42, 10], [0.63, 15], [0.84, 20]]) {
      for (let i = 0; i < number; i += 1) spots.push([Math.cos((i / number) * Math.PI * 2) * r * share, Math.sin((i / number) * Math.PI * 2) * r * share]);
    }
  }
  for (const [px, pz] of spots) nozzles.disc([px, y - 0.0008, z + pz], 0.0024, [0, -1, 0], 6);
}

/** Plate with two handles: how much water, and below it how warm. */
function thermostat(metal: MeshBuilder, y: number) {
  metal.placed({ origin: [0, y, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }).slab(roundedRectangle(0.105, 0.25, 0.016), 0, 0.007, { bevel: 0.0014 });
  for (const [up, r, long, lean] of [[0.064, 0.021, 0.04, 0.018], [-0.054, 0.0275, 0.048, -0.012]]) {
    const handle = offWall(metal, [0, y + up, 0]);
    post(handle, [0, 0.0065, 0], r - 0.002, 0.004, 22);
    post(handle, [0, 0.0095, 0], r, long, 22);
    metal.tube([[r - 0.003, y + up, 0.0095 + long * 0.62], [r + 0.05, y + up + lean, 0.0125 + long * 0.62]], 0.004, { segments: 9 });
  }
}

/** Slide rail with a hand shower, and the hose from its outlet in the wall. */
function handShower(b: ElementBuilder, y: number) {
  const metal = b.part("fittings", "metal", SLIM);
  const off = 0.054;
  const [low, high, held] = [y - 0.02, y + 0.68, y + 0.5];
  metal.tube([[RAIL, low, off], [RAIL, y + 0.33, off], [RAIL, high, off]], 0.009, { segments: 14 });
  for (const at of [low + 0.035, high - 0.035]) {
    const bracket = offWall(metal, [RAIL, at, 0]);
    rosette(bracket, [0, 0, 0], 0.0205, 0.005, 0.0085);
    post(bracket, [0, 0.003, 0], 0.0085, off - 0.006, 14);
  }
  // Slider with an arm to the side, so that the hose hangs clear of the rail.
  metal.lathe([RAIL, held - 0.019, off], [[0.009, 0], [0.0155, 0], [0.0165, 0.001], [0.0165, 0.037], [0.0155, 0.038], [0.009, 0.038]], 18);
  const hang: Vec3 = [RAIL + 0.04, held, off + 0.034];
  metal.tube([[RAIL + 0.012, held, off + 0.006], hang], 0.0085, { segments: 12 });
  // Leans away from the wall.
  const set = metal.placed(turned(hang, "x", 20));
  set.lathe([0, 0, 0], [[AXIS, -0.124], [0.0088, -0.124], [0.0098, -0.11], [0.0116, -0.06], [0.0125, 0.02], [0.0118, 0.075], [0.0095, 0.1], [AXIS, 0.102]], 16);
  set.lathe([0, -0.014, 0], [[0.0125, 0], [0.0172, 0], [0.0172, 0.028], [0.0125, 0.028]], 16);
  const head = turned([0, 0.112, -0.004], "x", 106);
  set.placed(head).lathe([0, 0, 0], [[AXIS, -0.006], [0.02, -0.004], [0.043, 0.002], [0.046, 0.005], [0.046, 0.012], [0.0445, 0.0135], [AXIS, 0.0135]], 26);
  const nozzles = b.part("nozzles", "rubber-black", SLIM).placed(turned(hang, "x", 20)).placed(head);
  for (const [r, number] of [[0.014, 6], [0.031, 13]]) {
    for (let i = 0; i < number; i += 1) nozzles.disc([Math.cos((i / number) * Math.PI * 2) * r, 0.0142, Math.sin((i / number) * Math.PI * 2) * r], 0.0018, [0, 1, 0], 6);
  }
  const outlet: Vec3 = [RAIL - 0.055, y - 0.13, 0];
  rosette(offWall(metal, outlet), [0, 0, 0], 0.0215, 0.005, 0.0095);
  spout(metal, [[outlet[0], outlet[1], 0.003], [outlet[0], outlet[1], 0.044], [outlet[0], outlet[1] - 0.03, 0.044]], 0.0095, 0.018);
  const lean = (20 * Math.PI) / 180;
  const end: Vec3 = [hang[0], held - 0.122 * Math.cos(lean), hang[2] - 0.122 * Math.sin(lean)];
  hose(metal, [outlet[0], outlet[1] - 0.034, 0.044], end, Math.max(0.1, outlet[1] - 0.42));
}

/** Drain in the floor: a frame, and a cover plate with a slot around it. */
function floorDrain(b: ElementBuilder, z: number, w: number, d: number) {
  const metal = b.part("fittings", "metal", SLIM);
  const [x, back, front] = [w / 2, z - d / 2, z + d / 2];
  const [lip, slot, high] = [0.004, 0.0065, 0.0026];
  const flat = { step: 0.3, bevel: 0.0008, skip: ["-y" as const] };
  b.part("gap", "rubber-black", SLIM).box([-x + 0.001, 0, back + 0.001], [x - 0.001, 0.0008, front - 0.001], { step: 0.4, bevel: 0, skip: ["-y"] });
  metal.box([-x, 0, back], [x, high, back + lip], flat);
  metal.box([-x, 0, front - lip], [x, high, front], flat);
  metal.box([-x, 0, back + lip], [-x + lip, high, front - lip], flat);
  metal.box([x - lip, 0, back + lip], [x, high, front - lip], flat);
  const inset = lip + slot;
  metal.box([-x + inset, 0, back + inset], [x - inset, high - 0.0004, front - inset], flat);
}

const showerElement: ElementDefinition = {
  kind: "shower",
  label: "Shower fittings",
  group: "Kitchen and bath",
  mount: "wall",
  params: [
    length("headHeight", "Rain head height", inches(82), 1.8, 2.7),
    length("reach", "Rain head off the wall", inches(16), 0.25, 0.7),
    choice("head", "Rain head", 0, [
      { value: 0, label: "Round" },
      { value: 1, label: "Square" },
    ]),
    length("headSize", "Rain head size", inches(10), 0.2, 0.45),
    length("valveHeight", "Controls height", inches(44), 0.8, 1.3),
    toggle("hand", "Hand shower", true),
    choice("drain", "Floor drain", DRAIN.linear, [
      { value: DRAIN.none, label: "None" },
      { value: DRAIN.linear, label: "Along the wall" },
      { value: DRAIN.square, label: "Under the rain head" },
    ]),
    length("drainWidth", "Long drain", inches(32), 0.4, 1.8),
  ],
  finishes: [{ key: "metal", label: "Fittings", uses: ["metal"], default: "metal-nickel" }],
  size: (p, room) => ({
    width: Math.max(p.headSize, 0.11, p.hand ? (RAIL + 0.09) * 2 : 0, p.drain === DRAIN.linear ? p.drainWidth : 0),
    height: Math.min(p.headHeight, room.height - 0.095) + 0.093,
    depth: p.reach + p.headSize / 2,
  }),
  build(b) {
    const y = Math.min(b.p("headHeight"), b.room.height - 0.095);
    const reach = b.p("reach");
    const metal = b.part("fittings", "metal", SLIM);
    const arm = y + 0.062;
    rosette(offWall(metal, [0, arm, 0]), [0, 0, 0], 0.03, 0.007, PIPE);
    rainHead(b, y, reach, b.p("headSize"), b.p("head") === 1);
    metal.tube(roundCorners([[0, arm, 0.004], [0, arm, reach], [0, y + 0.03, reach]], 0.024), PIPE, { segments: 14, caps: false });
    thermostat(metal, b.p("valveHeight"));
    if (b.p("hand")) handShower(b, b.p("valveHeight"));
    if (b.p("drain") === DRAIN.linear) floorDrain(b, 0.095, b.p("drainWidth"), 0.07);
    if (b.p("drain") === DRAIN.square) floorDrain(b, reach, 0.15, 0.15);
  },
};

const BAR = { one: 0, two: 1, hooks: 2, ladder: 3 };
/** Heights of the bar and of the hooks above the bottom of the element, which is where the longest towel ends. */
const BAR_HEIGHT = 0.68;
const HOOK_HEIGHT = 1.04;
const LADDER_OFF = 0.078;

function bars(b: ElementBuilder, w: number, offs: number[]) {
  const metal = b.part("bar", "metal", SLIM);
  const y = BAR_HEIGHT;
  for (const z of offs) metal.tube([[-w / 2, y, z], [0, y, z], [w / 2, y, z]], 0.0095, { segments: 14 });
  for (const side of [-1, 1]) {
    const arm = offWall(metal, [side * (w / 2 - 0.022), y, 0]);
    rosette(arm, [0, 0, 0], 0.0235, 0.006, 0.0088);
    post(arm, [0, 0.004, 0], 0.0088, offs[offs.length - 1] - 0.006, 14);
  }
}

/** Upright rails with groups of rungs between them, and a control at the foot. Where the rungs are. */
function ladder(b: ElementBuilder, w: number, h: number) {
  const metal = b.part("bar", "metal", SLIM);
  const [x, z] = [w / 2 - 0.02, LADDER_OFF];
  for (const side of [-1, 1]) {
    metal.lathe([side * x, 0.03, z], [[AXIS, 0], [0.0125, 0], [0.014, 0.0015], [0.014, h * 0.3], [0.014, h * 0.6], [0.014, h - 0.0315], [0.0125, h - 0.03], [AXIS, h - 0.03]], 18);
    for (const y of [0.13, h - 0.1]) {
      const bracket = offWall(metal, [side * x, y, 0]);
      rosette(bracket, [0, 0, 0], 0.0195, 0.005, 0.0085);
      post(bracket, [0, 0.003, 0], 0.0085, z - 0.008, 14);
    }
  }
  post(metal, [x, 0, z], 0.0165, 0.029, 18);
  const rungs: number[] = [];
  for (let y = 0.085, i = 0; y < h - 0.02; i += 1, y += i % 4 === 0 ? 0.13 : 0.046) rungs.push(y);
  for (const y of rungs) metal.tube([[-x, y, z], [0, y, z], [x, y, z]], 0.0095, { segments: 11, caps: false });
  return rungs;
}

function hooks(b: ElementBuilder, w: number) {
  const metal = b.part("bar", "metal", SLIM);
  const y = HOOK_HEIGHT;
  metal.placed({ origin: [0, y + 0.012, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }).slab(roundedRectangle(w, 0.034, 0.006), 0, 0.009, { bevel: 0.0014 });
  const number = Math.max(2, Math.round(w / 0.2));
  return Array.from({ length: number }, (_, i) => {
    const x = -w / 2 + (w * (i + 0.5)) / number;
    const path: Vec3[] = [[x, y + 0.012, 0.008], [x, y + 0.002, 0.034], [x, y, 0.046], [x, y + 0.006, 0.057], [x, y + 0.024, 0.064]];
    metal.tube(path, 0.0062, { segments: 12 });
    post(metal.placed(turned([x, y + 0.022, 0.0635], "x", 14)), [0, 0, 0], 0.0088, 0.009, 16);
    return x;
  });
}

const towelBarElement: ElementDefinition = {
  kind: "towel-bar",
  label: "Towel bar",
  group: "Kitchen and bath",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(22),
  params: [
    choice("style", "Style", BAR.one, [
      { value: BAR.one, label: "One bar" },
      { value: BAR.two, label: "Two bars" },
      { value: BAR.hooks, label: "Hooks" },
      { value: BAR.ladder, label: "Heated rail" },
    ]),
    length("width", "Width", inches(24), 0.4, 1.2),
    length("height", "Heated rail height", inches(44), 0.6, 1.8),
    toggle("towels", "Towels", true),
  ],
  finishes: [{ key: "metal", label: "Metal", uses: ["metal"], default: "metal-nickel" }],
  size: (p) => ({
    // A towel on the outer hook is wider than the board.
    width: p.width + (p.style === BAR.hooks ? 0.12 : 0),
    height: p.style === BAR.ladder ? p.height : p.style === BAR.hooks ? HOOK_HEIGHT + 0.035 : BAR_HEIGHT + 0.045,
    depth: p.style === BAR.two ? 0.18 : 0.13,
  }),
  build(b) {
    const w = b.p("width");
    const style = b.p("style");
    const random = seededRandom(b.element.id);
    const cloth = b.p("towels") ? b.part("towels", TERRY, { cellSize: 0.12 }) : null;
    const bath = Math.min(0.38, w - 0.12);
    if (style === BAR.hooks) {
      const at = hooks(b, w);
      if (!cloth) return;
      hookedTowel(cloth, [at[0], HOOK_HEIGHT + 0.004, 0.047], 0.98, random);
      if (at.length > 2) hookedTowel(cloth, [at[2], HOOK_HEIGHT + 0.004, 0.047], 0.78, random);
      return;
    }
    if (style === BAR.ladder) {
      const h = b.p("height");
      const rungs = ladder(b, w, h);
      if (!cloth) return;
      const top = rungs[rungs.length - 1];
      const place = { x: 0, z: LADDER_OFF, radius: 0.0095, sway: 0.0008 };
      drapedTowel(cloth, { ...place, y: top, w: bath, front: Math.min(0.52, top - 0.06), back: Math.min(0.44, top - 0.08), thick: 0.019 }, random);
      return;
    }
    const offs = style === BAR.two ? [0.062, 0.135] : [0.068];
    bars(b, w, offs);
    if (!cloth) return;
    const small = Math.min(0.25, bath - 0.08);
    const y = BAR_HEIGHT;
    const x = -(w - bath) * 0.12;
    drapedTowel(cloth, { x, y, z: offs[0], w: bath, radius: 0.0095, front: 0.62, back: 0.52, thick: 0.021, sway: style === BAR.two ? 0.003 : 0.006 }, random);
    // A hand towel lies over the bath towel, or hangs on the bar in front of it.
    if (style === BAR.one) drapedTowel(cloth, { x: x + 0.012, y, z: offs[0], w: small, radius: 0.0318, front: 0.35, back: 0.3, thick: 0.013, sway: 0.002 }, random);
    else drapedTowel(cloth, { x: x + 0.02, y, z: offs[1], w: small + 0.04, radius: 0.0095, front: 0.42, back: 0.36, thick: 0.015, sway: 0.004 }, random);
  },
};

/** Half width, front, and height as a share of the way from the lowest point to the rim, of a wall-hung pan. */
const PAN: Vec3[] = [
  [0.02, 0.2, 0],
  [0.1, 0.32, 0],
  [0.121, 0.352, 0.022],
  [0.142, 0.402, 0.12],
  [0.158, 0.455, 0.3],
  [0.1685, 0.497, 0.54],
  [0.1755, 0.522, 0.8],
  [0.178, 0.53, 0.965],
  [0.1775, 0.5295, 0.99],
  [0.1755, 0.5275, 1],
  [0.004, 0.008, 1],
];
const PAN_LOW = 0.085;
/** The seat and its lid end this far from the wall, in front of the hinges. */
const HINGE = 0.07;

/** Outline seen from above: from the wall along the left side, around the front and back along the right. */
function panOutline(t: number, half: number, back: number, front: number): [number, number] {
  const round = Math.min(half * 1.5, (front - back) * 0.8);
  const start = front - round;
  if (t < 0.125) return [-half, back + (start - back) * (t / 0.125)];
  if (t > 0.875) return [half, back + (start - back) * ((1 - t) / 0.125)];
  const angle = ((t - 0.125) / 0.75) * Math.PI;
  const c = Math.cos(angle);
  return [-Math.sign(c) * Math.abs(c) ** 0.86 * half, start + Math.sin(angle) ** 0.94 * round];
}

/** Seat or lid: a D-shaped plate with a soft edge, a little higher in the middle. */
function panPlate(builder: MeshBuilder, half: number, back: number, front: number, y0: number, y1: number, soft: number) {
  const rows: Array<[number, number]> = [[0.03, y0], [0.003, y0], [0, y0 + 0.002], [0, y1 - soft], [soft * 0.3, y1 - soft * 0.3], [soft, y1], [0.05, y1 + 0.0015], [1, y1 + 0.0025]];
  const around = 36;
  const rear = 4;
  builder.surface(around, rows.length - 1, (u, v) => {
    const [inset, y] = rows[Math.round(v * (rows.length - 1))];
    const middle = (back + front) / 2;
    const i = Math.round(u * around);
    // The last row is the same outline, drawn together to a point.
    const [gone, share] = inset === 1 ? [0.05, 0.0005] : [inset, 1];
    const [h, b0, b1] = [half - gone, back + gone, front - gone];
    const [x, z] = i <= around - rear ? panOutline(i / (around - rear), h, b0, b1) : [h - (2 * h * (i - around + rear)) / rear, b0];
    return [x * share, y, middle + (z - middle) * share];
  });
}

/** Paper on an arm beside the toilet, with its loose end hanging in front. */
function paperRoll(b: ElementBuilder, metal: MeshBuilder, x: number, y: number) {
  const z = 0.072;
  rosette(offWall(metal, [x, y, 0]), [0, 0, 0], 0.0225, 0.006, 0.008);
  metal.tube(roundCorners([[x, y, 0.004], [x, y, z], [x + 0.14, y, z]], 0.018), 0.008, { segments: 14 });
  const paper = b.part("paper", "towel-white", SLIM);
  // The roll rests on the arm, so its middle is lower.
  const middle = y - 0.012;
  const r = 0.053;
  paper.placed(turned([x + 0.026, middle, z], "z", -90)).lathe([0, 0, 0], [[0.0205, 0], [r - 0.001, 0], [r, 0.001], [r, 0.099], [r - 0.001, 0.1], [0.0205, 0.1], [0.0205, 0]], 30);
  paper.box([x + 0.027, middle - 0.105, z + r - 0.0006], [x + 0.125, middle - 0.002, z + r + 0.0002], { step: 0.2, bevel: 0 });
}

const toiletElement: ElementDefinition = {
  kind: "toilet",
  label: "Toilet",
  group: "Kitchen and bath",
  mount: "wall",
  params: [length("seatHeight", "Seat height", inches(17), 0.38, 0.5), toggle("paper", "Paper holder", true)],
  finishes: [{ key: "metal", label: "Flush plate", uses: ["metal"], default: "metal-nickel" }],
  size: (p) => ({ width: p.paper ? 0.96 : 0.37, height: 1.1, depth: 0.545 }),
  build(b) {
    const seat = b.p("seatHeight");
    const rim = seat - 0.048;
    const white = b.part("pan", "porcelain", { cellSize: 0.1 });
    white.surface(32, PAN.length - 1, (u, v) => {
      const [half, front, up] = PAN[Math.round(v * (PAN.length - 1))];
      const [x, z] = panOutline(u, half, 0.0005, front);
      return [x, PAN_LOW + (rim - PAN_LOW) * up, z];
    });
    panPlate(white, 0.1795, HINGE, 0.535, rim + 0.003, rim + 0.0185, 0.004);
    panPlate(white, 0.182, HINGE - 0.002, 0.5385, rim + 0.021, rim + 0.0455, 0.007);

    const metal = b.part("fittings", "metal", SLIM);
    for (const side of [-1, 1]) post(metal, [side * 0.078, rim - 0.001, HINGE - 0.0145], 0.0125, 0.03, 18);
    const plate = (w: number, h: number, x: number, z0: number, z1: number, builder: MeshBuilder) =>
      builder.placed({ origin: [x, 1.01, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }).slab(roundedRectangle(w, h, 0.004), z0, z1, { bevel: 0.001 });
    plate(0.245, 0.165, 0, 0, 0.009, metal);
    plate(0.197, 0.1, 0, 0.009, 0.0094, b.part("gap", "rubber-black", SLIM));
    plate(0.121, 0.0965, -0.036, 0.0094, 0.0125, metal);
    plate(0.0695, 0.0965, 0.0618, 0.0094, 0.0125, metal);
    if (b.p("paper")) paperRoll(b, metal, 0.32, seat + 0.24);
  },
};

/** Slatted stool: its size, and how far it stands from the mat. */
const STOOL = { w: 0.38, d: 0.29, h: 0.43, gap: 0.09 };

/** Slats on two rails between four legs. */
function stool(wood: MeshBuilder, [x, , z]: Vec3) {
  const [a, c, h] = [STOOL.w / 2, STOOL.d / 2, STOOL.h];
  const [leg, thick, slats, gap] = [0.032, 0.02, 5, 0.006];
  const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, grain: "x" | "y" | "z") =>
    wood.box([x + x0, y0, z + z0], [x + x1, y1, z + z1], { step: 0.2, bevel: 0.0022, grain });
  const wide = (STOOL.d - gap * (slats - 1)) / slats;
  for (let i = 0; i < slats; i += 1) block(-a, a, h - thick, h, -c + i * (wide + gap), -c + i * (wide + gap) + wide, "x");
  for (const side of [-1, 1]) {
    const [x0, x1] = [side * (a - 0.03), side * (a - 0.03 - leg)].sort((p, q) => p - q);
    for (const end of [-1, 1]) {
      const [z0, z1] = [end * (c - 0.012), end * (c - 0.012 - leg)].sort((p, q) => p - q);
      block(x0, x1, 0, h - thick - 0.0005, z0, z1, "y");
    }
    for (const y of [h - thick - 0.046, 0.12]) block(x0 + 0.005, x1 - 0.005, y, y + 0.045, -c + 0.0125 + leg, c - 0.0125 - leg, "z");
  }
  block(-a + 0.0305 + leg, a - 0.0305 - leg, 0.132, 0.152, -0.03, 0.03, "x");
}

/** How high the pile of a mat is, as a share, at each distance from its edge: soft edges, and a flat woven frame inside them. */
const MAT_EDGE: Array<[number, number]> = [[0, 0], [0.002, 0.5], [0.006, 0.84], [0.014, 1], [0.045, 1], [0.049, 0.68], [0.076, 0.68], [0.08, 1]];

/** Places across a mat, close together near both edges. */
function matLines(w: number) {
  const edge = MAT_EDGE.map(([off]) => off - w / 2);
  const inner = w / 2 - MAT_EDGE[MAT_EDGE.length - 1][0];
  const number = Math.max(2, Math.round((inner * 2) / 0.085));
  return [...edge, ...Array.from({ length: number - 1 }, (_, i) => inner * (((i + 1) * 2) / number - 1)), ...edge.map((at) => -at).reverse()];
}

/** Height of the pile `off` the edge of a mat, as a share. */
function pile(off: number) {
  const next = MAT_EDGE.findIndex(([at]) => at >= off - 1e-6);
  if (next < 1) return next < 0 ? 1 : 0;
  const [[a, low], [c, high]] = [MAT_EDGE[next - 1], MAT_EDGE[next]];
  return low + ((high - low) * (off - a)) / (c - a);
}

/** Thick terry mat with rounded corners. */
function mat(cloth: MeshBuilder, x: number, w: number, d: number, random: () => number) {
  const phase = random() * 6;
  const [across, along] = [matLines(w), matLines(d)];
  const corner = 0.022;
  cloth.surface(
    across.length - 1,
    along.length - 1,
    (u, v) => {
      const [ox, oz] = [across[Math.round(u * (across.length - 1))], along[Math.round(v * (along.length - 1))]];
      const [a, c] = [w / 2 - Math.abs(ox), d / 2 - Math.abs(oz)];
      const [ra, rc] = [Math.max(0, corner - a), Math.max(0, corner - c)];
      const round = ra > 0 && rc > 0 ? 1 - Math.max(ra, rc) / Math.hypot(ra, rc) : 0;
      // Edges are never quite straight, and the pile is never quite even.
      const [wx, wz] = [0.002 * Math.sin(oz * 9 + phase), 0.002 * Math.sin(ox * 8 + phase * 2)];
      const high = 0.016 * pile(Math.min(a, c)) * (1 + 0.05 * Math.sin(ox * 19 + phase) * Math.sin(oz * 23));
      return [x + ox - Math.sign(ox) * ra * round + wx, 0.0006 + high, -oz + Math.sign(oz) * rc * round + wz];
    },
    (u, v) => [across[Math.round(u * (across.length - 1))] * PILE * 0.6, along[Math.round(v * (along.length - 1))] * PILE * 0.6],
  );
}

const bathMatElement: ElementDefinition = {
  kind: "bath-mat",
  label: "Bath mat and stool",
  group: "Kitchen and bath",
  mount: "floor",
  params: [
    length("width", "Mat length", inches(32), 0.5, 1.6),
    length("depth", "Mat width", inches(20), 0.35, 1),
    toggle("stool", "Stool with a towel", true),
  ],
  finishes: [{ key: "wood", label: "Stool", uses: ["cabinet"], default: "oak-veneer" }],
  size: (p) => ({ width: p.width + (p.stool ? STOOL.w + STOOL.gap : 0), height: p.stool ? STOOL.h + 0.11 : 0.02, depth: Math.max(p.depth, p.stool ? STOOL.d : 0) }),
  build(b) {
    const w = b.p("width");
    const random = seededRandom(b.element.id);
    const beside = b.p("stool") ? STOOL.w + STOOL.gap : 0;
    mat(b.part("mat", TERRY, SLIM), beside / 2, w, b.p("depth"), random);
    if (!beside) return;
    const at: Vec3 = [-(w + STOOL.gap) / 2, 0, 0];
    stool(b.part("stool", "wood", { cellSize: 0.1 }), at);
    const cloth = b.part("towels", TERRY, { cellSize: 0.1 });
    for (let i = 0; i < 2; i += 1) foldedTowel(cloth, [at[0] + (random() - 0.5) * 0.01, STOOL.h + 0.0004 + i * 0.0475, (random() - 0.5) * 0.01], 0.29 - i * 0.006, 0.225, 0.048, random);
  },
};

export const BATH_FITTINGS: readonly ElementDefinition[] = [showerElement, towelBarElement, toiletElement, bathMatElement];
