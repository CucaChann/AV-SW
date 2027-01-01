/** What the trades put on walls and ceilings: keypads, outlets, speakers, air. */
import { inches } from "../../model/units";
import { hexToLinear } from "../../photometry/color";
import { getFinish } from "../finishes";
import { roundedRectangle, turned, type Frame, type MeshBuilder } from "../meshBuilder";
import { choice, count, length, toggle, type ElementBuilder, type ElementDefinition, type FinishSpec } from "./builder";

/** They are too thin for the light to go around. */
const THIN = { cellSize: 0.3, occludes: false };
/** Plates stand this far off the wall, which leaves a line of shadow around them. */
const OFF = 0.0012;
/** One face for each side of a small part. */
const PLAIN = { step: 1 };

type Outline = Array<[number, number]>;

/** Where the drawing is in: x to the right and y up from the middle of the device, z out into the room. */
const onWall = (height: number): Frame => turned([0, height / 2, 0], "x", 0);
/** On the ceiling y points to the front of the device. */
const OVERHEAD: Frame = turned([0, 0, 0], "x", 90);

const circle = (radius: number, segments: number): Outline =>
  Array.from({ length: segments }, (_, i) => {
    const angle = (i / segments) * Math.PI * 2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  });

const moved = (outline: Outline, x: number, y: number): Outline => outline.map(([a, b]) => [a + x, b + y]);

const plateFinish = (label: string): FinishSpec => ({ key: "plate", label, uses: ["metal"], default: "metal-white" });
const offWall = length("offset", "Off the wall", 0, 0, 1);
/** Bottom of something whose middle is at this height. */
const around = (middle: number, height: number) => middle - height / 2;

/** One gang, and what every other one adds. */
const GANG = { width: inches(2.75), more: inches(1.8125), height: inches(4.5) };
const gangs = (number: number) => GANG.width + GANG.more * (number - 1);

const brightness = (id: string) => {
  const [r, g, b] = hexToLinear(getFinish(id).color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** What shows in the gaps. Between white parts so much light gets in that they are gray, not black. */
const joints = (b: ElementBuilder, at: Frame) => b.part("joints", brightness(b.finish("plate")) > 0.7 ? "device-joint" : "device-gap", THIN).placed(at);

/** What is made of the metal that was chosen. */
const metal = (b: ElementBuilder) => {
  const id = b.finish("plate");
  return b.part("plate", getFinish(id).micro?.kind === "brushed" ? `${id}-fine` : id, THIN);
};

/** A plate in its own finish with a line of shadow between it and the wall. Returns how far its front is off the wall. */
function plate(b: ElementBuilder, at: Frame, outline: Outline, inner: Outline, front = 0.0062, bevel = 0.0012) {
  joints(b, at).slab(inner, 0, OFF + 0.0004, { bevel: 0 });
  metal(b).placed(at).slab(outline, OFF, front, { bevel });
  return front;
}

const rectangle = (width: number, height: number, radius = 0.0035): [Outline, Outline] => [
  roundedRectangle(width, height, radius, 3),
  roundedRectangle(width - 0.003, height - 0.003, radius, 1),
];

/** Corners of an upright rectangle. */
type Box = [x0: number, y0: number, x1: number, y1: number];

/** Half the width of the joint around buttons and inserts. */
const JOINT = 0.00035;

/** What shows between the parts set into a plate. */
const bed = (mesh: MeshBuilder, [x0, y0, x1, y1]: Box, z: number) =>
  mesh.box([x0 - JOINT, y0 - JOINT, z - 0.001], [x1 + JOINT, y1 + JOINT, z + 0.0002], { ...PLAIN, bevel: 0, skip: ["-z"] });

/** Something set into a plate, over its bed. Returns how far its front is off the wall. */
function insert(mesh: MeshBuilder, [x0, y0, x1, y1]: Box, z: number, proud = 0.0016) {
  mesh.box([x0 + JOINT, y0 + JOINT, z], [x1 - JOINT, y1 - JOINT, z + proud], { ...PLAIN, bevel: 0.0007, skip: ["-z"] });
  return z + proud;
}

/** Marks stand off what they are on by this much, or the two would flicker. */
const PRINT = 0.00025;

/** A line with corners, as an engraver cuts it. One that ends where it starts is closed. */
function stroke(mesh: MeshBuilder, points: Outline, width: number, z: number) {
  const end = points.length - 1;
  const direction = (i: number): [number, number] => {
    const [[x0, y0], [x1, y1]] = [points[i], points[i + 1]];
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    return [(x1 - x0) / l, (y1 - y0) / l];
  };
  const closed = points[0][0] === points[end][0] && points[0][1] === points[end][1];
  let last = -1;
  points.forEach(([x, y], i) => {
    const before = direction(i > 0 ? i - 1 : closed ? end - 1 : 0);
    const after = direction(i < end ? i : closed ? 0 : end - 1);
    // Both sides stay parallel around a corner; at a sharp one the tip is cut short.
    const share = width / 2 / Math.max(0.45, 1 + before[0] * after[0] + before[1] * after[1]);
    const [nx, ny] = [-(before[1] + after[1]) * share, (before[0] + after[0]) * share];
    const left = mesh.vertex([x + nx, y + ny, z], [0, 0, 1], x + nx, y + ny);
    mesh.vertex([x - nx, y - ny, z], [0, 0, 1], x - nx, y - ny);
    if (last >= 0) {
      mesh.triangle(last + 1, left + 1, left);
      mesh.triangle(last + 1, left, last);
    }
    last = left;
  });
}

const oval = (corners: number): Outline => Array.from({ length: corners + 1 }, (_, i) => {
  const angle = ((i % corners) / corners) * Math.PI * 2;
  return [0.3 - Math.sin(angle) * 0.3, 0.5 - Math.cos(angle) * 0.5];
});

/** Capitals and figures as lines, one unit high. Where two lines meet, the second stops at the edge of the first. */
const GLYPHS: Record<string, { wide: number; lines: Outline[] }> = {
  A: { wide: 0.64, lines: [[[0, 0], [0.32, 1], [0.64, 0]], [[0.21, 0.33], [0.43, 0.33]]] },
  D: { wide: 0.6, lines: [[[0, 0], [0.32, 0], [0.54, 0.2], [0.6, 0.5], [0.54, 0.8], [0.32, 1], [0, 1], [0, 0]]] },
  E: { wide: 0.5, lines: [[[0.5, 1], [0, 1], [0, 0], [0.5, 0]], [[0.076, 0.52], [0.42, 0.52]]] },
  F: { wide: 0.48, lines: [[[0.48, 1], [0, 1], [0, 0]], [[0.076, 0.52], [0.4, 0.52]]] },
  H: { wide: 0.6, lines: [[[0, 0], [0, 1]], [[0.6, 0], [0.6, 1]], [[0.076, 0.52], [0.524, 0.52]]] },
  I: { wide: 0, lines: [[[0, 0], [0, 1]]] },
  L: { wide: 0.46, lines: [[[0, 1], [0, 0], [0.46, 0]]] },
  M: { wide: 0.76, lines: [[[0, 0], [0, 1], [0.38, 0.3], [0.76, 1], [0.76, 0]]] },
  N: { wide: 0.6, lines: [[[0, 0], [0, 1], [0.6, 0], [0.6, 1]]] },
  O: { wide: 0.6, lines: [oval(8)] },
  R: { wide: 0.56, lines: [[[0, 0], [0, 1], [0.36, 1], [0.54, 0.76], [0.36, 0.5], [0.076, 0.5]], [[0.326, 0.386], [0.56, 0]]] },
  S: { wide: 0.52, lines: [[[0.5, 0.86], [0.27, 1], [0.03, 0.78], [0.48, 0.28], [0.26, 0], [0, 0.14]]] },
  T: { wide: 0.56, lines: [[[0, 1], [0.56, 1]], [[0.28, 0], [0.28, 0.924]]] },
  // Figures are shown large, so they are rounder.
  "0": { wide: 0.6, lines: [oval(18)] },
  "1": { wide: 0.3, lines: [[[0, 0.8], [0.26, 1], [0.26, 0]]] },
  "2": { wide: 0.56, lines: [[[0.02, 0.74], [0.06, 0.88], [0.16, 0.97], [0.29, 1], [0.42, 0.96], [0.51, 0.86], [0.53, 0.72], [0.48, 0.56], [0, 0], [0.56, 0]]] },
  "7": { wide: 0.54, lines: [[[0, 1], [0.54, 1], [0.18, 0]]] },
};
const SPACE = 0.3;

/** Words centered on (x, y), with capitals `size` high. */
function write(mesh: MeshBuilder, text: string, x: number, y: number, size: number, z: number, weight = 0.15) {
  const glyphs = [...text].flatMap((letter) => GLYPHS[letter] ?? []);
  let at = x - ((glyphs.reduce((sum, { wide }) => sum + wide, 0) + SPACE * (glyphs.length - 1)) * size) / 2;
  for (const { wide, lines } of glyphs) {
    for (const line of lines) stroke(mesh, line.map(([u, v]): [number, number] => [at + u * size, y + (v - 0.5) * size]), weight * size, z);
    at += (wide + SPACE) * size;
  }
}

/** Marks have to show on the finish they are in. */
const markFinish = (b: ElementBuilder) => (brightness(b.finish("plate")) < 0.12 ? "device-mark-light" : "device-mark-dark");

/**
 * A frame in one piece: the same section all around a rectangle, mitred at the
 * corners. `section` is [distance in from the edge, height], from the outside in.
 */
function rim(mesh: MeshBuilder, width: number, height: number, section: Outline, step = 0.15) {
  const slopes = section.slice(1).map(([d, z], i): [number, number, number] => {
    const [dd, dz] = [d - section[i][0], z - section[i][1]];
    const l = Math.hypot(dd, dz);
    return [-dz / l, dd / l, l];
  });
  // The shading rolls over slanted edges, as on boxes.
  const facing = (i: number, end: 0 | 1) => (slopes[i][2] > 0.0025 ? slopes[i] : (slopes[i + (end ? 1 : -1)] ?? slopes[i]));
  for (const [tx, ty] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const [half, deep] = tx ? [width / 2, height / 2] : [height / 2, width / 2];
    const columns = Math.max(1, Math.ceil((half * 2) / step));
    slopes.forEach((_, i) => {
      const rows = ([0, 1] as const).map((end) => {
        const [d, z] = section[i + end];
        const [inward, up] = facing(i, end);
        return Array.from({ length: columns + 1 }, (_, k) => {
          const along = (half - d) * ((2 * k) / columns - 1);
          const out = deep - d;
          return mesh.vertex([tx * along + ty * out, ty * along - tx * out, z], [-ty * inward, tx * inward, up], d + z, along);
        });
      });
      for (let k = 0; k < columns; k += 1) {
        mesh.triangle(rows[0][k], rows[0][k + 1], rows[1][k + 1]);
        mesh.triangle(rows[0][k], rows[1][k + 1], rows[1][k]);
      }
    });
  }
}

/** Section of a flat frame that stands `t` off the wall, with its inside edge going down to `floor`. */
const frameSection = (wide: number, t: number, floor = 0): Outline => [[0, 0], [0, t - 0.0009], [0.0009, t], [wide - 0.0007, t], [wide, t - 0.0007], [wide, floor]];

const flat = (mesh: MeshBuilder, x: number, y: number, width: number, height: number, z: number) =>
  mesh.quad([x - width / 2, y - height / 2, z], [width, 0, 0], [0, height, 0], PLAIN);

/** Glass set flush: a face without sides. They would catch the light in a line too thin to draw, which breaks into dashes. */
function sheet(mesh: MeshBuilder, outline: Outline, z: number) {
  const middle = mesh.vertex([0, 0, z], [0, 0, 1], 0, 0);
  const corners = outline.map(([x, y]) => mesh.vertex([x, y, z], [0, 0, 1], x, y));
  corners.forEach((corner, i) => mesh.triangle(middle, corner, corners[(i + 1) % corners.length]));
}

/** What is written on the buttons, for each number of them in a column. The second column has its own. */
const WORDS: Record<number, string[]> = { 1: ["ON"], 2: ["ON", "OFF"], 3: ["ON", "DIM", "OFF"], 4: ["HOME", "DINE", "REST", "OFF"], 5: ["HOME", "DINE", "REST", "DIM", "OFF"], 6: ["HOME", "DINE", "REST", "FILM", "DIM", "OFF"] };
const MORE_WORDS = ["READ", "FAN", "SHADE", "HEAT", "TEA", "ALL"];

const keypadElement: ElementDefinition = {
  kind: "keypad",
  label: "Keypad",
  alsoCalled: "lighting control scene buttons",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(48), GANG.height),
  params: [
    count("buttons", "Buttons in a column", 4, 1, 6),
    count("columns", "Columns", 1, 1, 2),
    count("gangs", "Gangs", 1, 1, 2),
    offWall,
    toggle("marks", "Engraved", true),
  ],
  finishes: [plateFinish("Plate and buttons")],
  size: (p) => ({ width: gangs(p.gangs), height: GANG.height, depth: 0.0085 }),
  build(b) {
    const width = gangs(b.p("gangs"));
    const at = onWall(GANG.height);
    const front = plate(b, at, ...rectangle(width, GANG.height));
    const [rows, columns] = [b.p("buttons"), b.p("columns")];
    const buttons = metal(b).placed(at);
    const field = { x: width / 2 - 0.0105, y: GANG.height / 2 - 0.0135 };
    // One or two large buttons would be larger than a hand needs.
    const tall = Math.min((field.y * 2) / rows, 0.034);
    const wide = (field.x * 2) / columns;
    const marks = b.part("marks", markFinish(b), THIN).placed(at);
    bed(joints(b, at), [-field.x, (-tall * rows) / 2, field.x, (tall * rows) / 2], front);
    for (let column = 0; column < columns; column += 1) {
      for (let row = 0; row < rows; row += 1) {
        const x = -field.x + wide * (column + 0.5);
        const y = (tall * rows) / 2 - tall * (row + 0.5);
        const top = insert(buttons, [x - wide / 2, y - tall / 2, x + wide / 2, y + tall / 2], front) + PRINT;
        // The button pressed last is the one that glows.
        const lit = column === 0 && row === 0;
        flat(lit ? b.part("light", "device-light", THIN).placed(at) : marks, x - wide / 2 + 0.0042, y, 0.0011, 0.004, top);
        if (b.p("marks")) write(marks, (column === 0 ? WORDS[rows] : MORE_WORDS)[row], x + 0.001, y, 0.0027, top);
      }
    }
  },
};

/** Opening of a plate for a switch or an outlet. */
const BAY = { width: 0.0335, height: 0.0668 };

const switchElement: ElementDefinition = {
  kind: "light-switch",
  label: "Switch or dimmer",
  alsoCalled: "lighting control paddle",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(48), GANG.height),
  params: [
    choice("style", "Type", 1, [
      { value: 0, label: "Switch" },
      { value: 1, label: "Dimmer" },
    ]),
    count("gangs", "Gangs", 1, 1, 4),
    offWall,
  ],
  finishes: [plateFinish("Plate and paddles")],
  size: (p) => ({ width: gangs(p.gangs), height: GANG.height, depth: 0.0105 }),
  build(b) {
    const number = b.p("gangs");
    const at = onWall(GANG.height);
    const front = plate(b, at, ...rectangle(gangs(number), GANG.height));
    const gap = b.part("gap", "device-gap", THIN).placed(at);
    const body = metal(b);
    for (let i = 0; i < number; i += 1) {
      const x = GANG.more * (i - (number - 1) / 2);
      const [w, h] = [BAY.width / 2, BAY.height / 2];
      bed(joints(b, at), [x - w + JOINT, -h + JOINT, x + w - JOINT, h - JOINT], front);
      const split = b.p("style") === 1 ? w - 0.0086 : w - JOINT * 2;
      // A paddle rocks in the middle: pressed in at the top here, so its lower half stands out.
      const rocker = body.placed(at).placed(turned([x, 0, front], "x", 1.7));
      rocker.box([-w + JOINT * 2, -h + JOINT * 2, -0.002], [split, h - JOINT * 2, 0.0024], { ...PLAIN, bevel: 0.0008, skip: ["-z"] });
      if (b.p("style") === 1) {
        const left = x + split + JOINT * 2;
        const right = x + w - JOINT * 2;
        body.placed(at).box([left, -h + JOINT * 2, front - 0.0005], [right, h - JOINT * 2, front + 0.0011], { ...PLAIN, bevel: 0.0004, skip: ["-z"] });
        const middle = (left + right) / 2;
        flat(gap, middle, 0, 0.0014, 0.049, front + 0.0011 + PRINT);
        body.placed(at).box([left + 0.0007, 0.0085, front + 0.0006], [right - 0.0007, 0.0145, front + 0.0034], { ...PLAIN, bevel: 0.0006, skip: ["-z"] });
      }
      flat(b.part("light", "device-light", THIN).placed(at), x - w + 0.0045, -h - 0.0048, 0.0032, 0.0011, front + PRINT);
    }
  },
};

/** Holes are darker than what they are in, black too. */
const holes = (b: ElementBuilder, at: Frame) => b.part("gap", brightness(b.finish("insert")) < 0.05 ? "device-hole" : "device-gap", THIN).placed(at);

/** The holes of a receptacle around (x, y): two blades and the round one under them. */
function receptacle(dark: MeshBuilder, x: number, y: number, z: number) {
  flat(dark, x - 0.0063, y + 0.0026, 0.0017, 0.0082, z);
  flat(dark, x + 0.0063, y + 0.0026, 0.0017, 0.0066, z);
  const arch: Outline = [[-0.0025, -0.0028], [0.0025, -0.0028], [0.0025, 0], [0.0018, 0.0018], [0, 0.0025], [-0.0018, 0.0018], [-0.0025, 0]];
  dark.slab(moved(arch, x, y - 0.0066), z - 0.0004, z, { bevel: 0 });
}

const outletElement: ElementDefinition = {
  kind: "outlet",
  label: "Outlet",
  alsoCalled: "receptacle power plug socket",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(16), GANG.height),
  params: [
    choice("style", "Type", 0, [
      { value: 0, label: "Duplex" },
      { value: 1, label: "Square" },
      { value: 2, label: "Square with USB" },
    ]),
    count("gangs", "Gangs", 1, 1, 3),
    toggle("sideways", "Sideways", false),
    offWall,
  ],
  finishes: [plateFinish("Plate"), { key: "insert", label: "Outlet", uses: ["metal"], default: "metal-white" }],
  size: (p) => {
    const [across, up] = outletPlate(p.style, p.gangs);
    return p.sideways ? { width: up, height: across, depth: 0.0085 } : { width: across, height: up, depth: 0.0085 };
  },
  build(b) {
    const [style, number] = [b.p("style"), b.p("gangs")];
    const [width, height] = outletPlate(style, number);
    const upright = b.p("sideways") === 0;
    const at = upright ? onWall(height) : turned([0, width / 2, 0], "z", 90);
    const front = plate(b, at, ...rectangle(width, height));
    const pitch = style === 0 ? GANG.more : SQUARE;
    for (let i = 0; i < number; i += 1) {
      const x = pitch * (i - (number - 1) / 2);
      const [w, h] = style === 0 ? [BAY.width / 2, BAY.height / 2] : [0.0225, 0.0225];
      bed(joints(b, at), [x - w, -h, x + w, h], front);
      const top = insert(b.part("insert", "insert", THIN).placed(at), [x - w, -h, x + w, h], front) + PRINT;
      const dark = holes(b, at);
      if (style === 0) for (const y of [0.0172, -0.0172]) receptacle(dark, x, y, top);
      else receptacle(dark, x, style === 1 ? 0.001 : 0.0058, top);
      if (style === 2) for (const side of [-0.0075, 0.0075]) usbPort(dark, x + side, -0.0142, top);
    }
  },
};
const SQUARE = inches(3.375);
const outletPlate = (style: number, number: number): [number, number] => (style === 0 ? [gangs(number), GANG.height] : [SQUARE * number, SQUARE]);

/** Small oval opening. */
const usbPort = (dark: MeshBuilder, x: number, y: number, z: number) => dark.slab(moved(roundedRectangle(0.0088, 0.0031, 0.0014, 2), x, y), z - 0.0004, z, { bevel: 0 });

/** Square opening with a notch for the clip. */
function dataPort(dark: MeshBuilder, x: number, y: number, z: number) {
  flat(dark, x, y - 0.001, 0.0118, 0.0072, z);
  flat(dark, x, y + 0.0035, 0.0062, 0.0018, z);
}

const dataPlateElement: ElementDefinition = {
  kind: "data-plate",
  label: "USB or data plate",
  alsoCalled: "network ethernet jack charger port",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(16), GANG.height),
  params: [
    choice("style", "Type", 0, [
      { value: 0, label: "USB" },
      { value: 1, label: "Data" },
    ]),
    choice("ports", "Ports", 2, [1, 2, 4].map((value) => ({ value, label: String(value) }))),
    offWall,
  ],
  finishes: [plateFinish("Plate"), { key: "insert", label: "Insert", uses: ["metal"], default: "metal-white" }],
  size: () => ({ width: GANG.width, height: GANG.height, depth: 0.0085 }),
  build(b) {
    const at = onWall(GANG.height);
    const front = plate(b, at, ...rectangle(GANG.width, GANG.height));
    const bay: Box = [-BAY.width / 2, -BAY.height / 2, BAY.width / 2, BAY.height / 2];
    bed(joints(b, at), bay, front);
    const top = insert(b.part("insert", "insert", THIN).placed(at), bay, front) + PRINT;
    const dark = holes(b, at);
    const rows = Math.min(2, b.p("ports"));
    const columns = b.p("ports") / rows;
    for (let i = 0; i < rows * columns; i += 1) {
      const x = ((i % columns) - (columns - 1) / 2) * 0.0155;
      const y = ((rows - 1) / 2 - Math.floor(i / columns)) * 0.024;
      (b.p("style") === 0 ? usbPort : dataPort)(dark, x, y, top);
    }
  },
};

const DIAL = inches(3.375);

const thermostatElement: ElementDefinition = {
  kind: "thermostat",
  label: "Thermostat",
  alsoCalled: "climate temperature heating cooling",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(52), DIAL),
  params: [
    choice("shape", "Shape", 0, [
      { value: 0, label: "Round" },
      { value: 1, label: "Square" },
    ]),
    choice("shows", "Display", 1, [
      { value: 0, label: "Off" },
      { value: 1, label: "Fahrenheit" },
      { value: 2, label: "Celsius" },
    ]),
    offWall,
  ],
  finishes: [plateFinish("Case")],
  size: () => ({ width: DIAL, height: DIAL, depth: 0.018 }),
  build(b) {
    const at = onWall(DIAL);
    const round = b.p("shape") === 0;
    const shape = (size: number, segments: number, radius: number) => (round ? circle(size / 2, segments) : roundedRectangle(size, size, radius, 4));
    const front = plate(b, at, shape(DIAL, 36, 0.009), shape(DIAL - 0.004, 18, 0.008), 0.0155, 0.0018);
    b.part("glass", "screen-off", THIN).placed(at).slab(shape(DIAL - 0.008, 36, 0.006), front, front + 0.0016, { bevel: 0.0009 });
    if (b.p("shows") === 0) return;
    const text = b.part("display", "device-display", THIN).placed(at);
    const z = front + 0.0016 + PRINT;
    write(text, b.p("shows") === 1 ? "70" : "21", -0.001, 0.002, 0.0165, z, 0.075);
    write(text, "O", 0.0162, 0.0092, 0.0028, z, 0.24);
    write(b.part("dim", "device-mark-dark", THIN).placed(at), "HEAT", 0, -0.0165, 0.0032, z);
  },
};

/** Glass around the picture of a touch screen, and the metal around that. */
const RIM = { glass: 0.009, metal: 0.0016 };
const screenSize = (diagonal: number) => {
  const across = inches(diagonal) / Math.hypot(16, 10);
  return { width: across * 16 + (RIM.glass + RIM.metal) * 2, height: across * 10 + (RIM.glass + RIM.metal) * 2 };
};

const touchScreenElement: ElementDefinition = {
  kind: "touch-screen",
  label: "Touch screen",
  alsoCalled: "control panel tablet",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(54), screenSize(8).height),
  params: [
    choice("diagonal", "Size", 8, [7, 8, 10].map((value) => ({ value, label: `${value}"` }))),
    toggle("upright", "Upright", false),
    offWall,
  ],
  finishes: [{ ...plateFinish("Frame"), default: "metal-black" }],
  size: (p) => {
    const { width, height } = screenSize(p.diagonal);
    return p.upright ? { width: height, height: width, depth: 0.0075 } : { width, height, depth: 0.0075 };
  },
  build(b) {
    const screen = screenSize(b.p("diagonal"));
    const [width, height] = b.p("upright") ? [screen.height, screen.width] : [screen.width, screen.height];
    const at = onWall(height);
    const front = plate(b, at, ...rectangle(width, height, 0.005), 0.0062, 0.0008);
    sheet(b.part("glass", "screen-off", THIN).placed(at), roundedRectangle(width - RIM.metal * 2, height - RIM.metal * 2, 0.004, 3), front + PRINT);
    // The camera, or a sensor that wakes it up.
    b.part("lens", "device-mark-dark", THIN).placed(at).disc([0, height / 2 - RIM.metal - RIM.glass / 2, front + PRINT * 2], 0.0011, [0, 0, 1], 8);
  },
};

const INTERCOM = { width: inches(3.75), height: inches(8) };

const intercomElement: ElementDefinition = {
  kind: "intercom",
  label: "Intercom",
  alsoCalled: "door station doorbell",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(54), INTERCOM.height),
  params: [offWall],
  finishes: [plateFinish("Plate")],
  size: () => ({ ...INTERCOM, depth: 0.012 }),
  build(b) {
    const { width, height } = INTERCOM;
    const at = onWall(height);
    const front = plate(b, at, ...rectangle(width, height, 0.004), 0.008);
    const gap = joints(b, at);
    const camera = height / 2 - 0.031;
    gap.slab(moved(circle(0.0132, 16), 0, camera), front - 0.001, front + 0.0002, { bevel: 0 });
    b.part("glass", "screen-off", THIN).placed(at).slab(moved(circle(0.0126, 20), 0, camera), front, front + 0.0022, { bevel: 0.0011 });
    b.part("grille", `${b.finish("plate")}-perforated`, THIN).placed(at).slab(moved(roundedRectangle(0.052, 0.04, 0.003, 2), 0, 0.012), front, front + 0.0004, { bevel: 0.0002 });
    const button = -height / 2 + 0.043;
    gap.slab(moved(circle(0.0152, 20), 0, button), front - 0.001, front + 0.0002, { bevel: 0 });
    metal(b).placed(at).slab(moved(circle(0.0143, 24), 0, button), front, front + 0.0022, { bevel: 0.0008 });
    flat(b.part("light", "device-light", THIN).placed(at), 0, button, 0.0045, 0.0045, front + 0.0022 + PRINT);
  },
};

/** A grille over the frame it clips into. */
function grille(b: ElementBuilder, at: Frame, frame: Outline, inner: Outline, mesh: Outline, front = 0.0042) {
  const face = plate(b, at, frame, inner, front, 0.001);
  b.part("grille", `${b.finish("plate")}-perforated`, THIN).placed(at).slab(mesh, face, face + 0.0012, { bevel: 0.0008 });
}

/** What the frame of a speaker adds to its cone. */
const SPEAKER_RIM = inches(2.5);
const cones = (sizes: number[]) => sizes.map((value) => ({ value, label: value % 1 ? `${Math.floor(value)} 1/2"` : `${value}"` }));

const wallSpeakerElement: ElementDefinition = {
  kind: "speaker-wall",
  label: "In-wall speaker",
  alsoCalled: "audio sound music",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: around(inches(42), inches(6.5 + 6)),
  params: [choice("cone", "Speaker", 6.5, cones([5.5, 6.5, 8])), toggle("sideways", "Sideways", false), offWall],
  finishes: [plateFinish("Grille")],
  size: (p) => {
    const [across, along] = [inches(p.cone) + SPEAKER_RIM - inches(0.5), inches(p.cone + 6)];
    return p.sideways ? { width: along, height: across, depth: 0.006 } : { width: across, height: along, depth: 0.006 };
  },
  build(b) {
    const { width, height } = wallSpeakerElement.size({ cone: b.p("cone"), sideways: b.p("sideways") }, b.room);
    grille(b, onWall(height), ...rectangle(width, height, 0.006), roundedRectangle(width - 0.007, height - 0.007, 0.004, 3));
  },
};

const ceilingSpeakerElement: ElementDefinition = {
  kind: "speaker-ceiling",
  label: "In-ceiling speaker",
  alsoCalled: "audio sound music",
  group: "Devices",
  mount: "ceiling",
  params: [
    choice("shape", "Shape", 0, [
      { value: 0, label: "Round" },
      { value: 1, label: "Square" },
    ]),
    choice("cone", "Speaker", 6.5, cones([4, 6.5, 8])),
  ],
  finishes: [plateFinish("Grille")],
  size: (p) => ({ width: inches(p.cone) + SPEAKER_RIM, height: 0.006, depth: inches(p.cone) + SPEAKER_RIM }),
  round: (p) => p.shape === 0,
  build(b) {
    const size = inches(b.p("cone")) + SPEAKER_RIM;
    if (b.p("shape") === 0) grille(b, OVERHEAD, circle(size / 2, 48), circle(size / 2 - 0.0015, 24), circle(size / 2 - 0.0035, 48));
    else grille(b, OVERHEAD, ...rectangle(size, size, 0.006), roundedRectangle(size - 0.007, size - 0.007, 0.004, 3));
  },
};

/** Turned about the middle of a device; `profile` is [radius, distance from the ceiling], from the edge to the middle. */
const lathed = (mesh: MeshBuilder, profile: Outline, segments: number) => mesh.placed(OVERHEAD).placed(turned([0, 0, 0], "x", 90)).lathe([0, 0, 0], profile, segments);

const ACCESS_POINT = inches(8);

const accessPointElement: ElementDefinition = {
  kind: "access-point",
  label: "Wireless access point",
  alsoCalled: "wifi wi-fi network wap",
  group: "Devices",
  mount: "ceiling",
  params: [toggle("light", "Status light", true)],
  finishes: [plateFinish("Cover")],
  size: () => ({ width: ACCESS_POINT, height: 0.012, depth: ACCESS_POINT }),
  round: () => true,
  build(b) {
    const r = ACCESS_POINT / 2;
    const cover = metal(b);
    // It sits in the ceiling: a ring around the hole, a narrow gap, and the cover, slightly domed.
    lathed(cover, [[r, 0], [r - 0.0006, 0.0018], [r - 0.0085, 0.0026], [r - 0.009, 0.0004]], 36);
    joints(b, OVERHEAD).slab(circle(r - 0.0088, 24), 0, 0.0008, { bevel: 0 });
    lathed(cover, [[r - 0.0102, 0.0006], [r - 0.0102, 0.0028], [r - 0.0128, 0.0046], [r * 0.6, 0.0084], [0, 0.0102]], 36);
    if (b.p("light")) b.part("light", "device-light", THIN).placed(OVERHEAD).disc([0, r * 0.45, 0.0094], 0.0019, [0, 0, 1], 8);
  },
};

const DETECTOR = inches(4.5);

const smokeDetectorElement: ElementDefinition = {
  kind: "smoke-detector",
  label: "Smoke detector",
  alsoCalled: "fire alarm",
  group: "Devices",
  mount: "ceiling",
  params: [],
  finishes: [plateFinish("Cover")],
  size: () => ({ width: DETECTOR, height: 0.036, depth: DETECTOR }),
  round: () => true,
  build(b) {
    const r = DETECTOR / 2;
    const cover = metal(b);
    lathed(cover, [[r, 0], [r, 0.0085], [r - 0.004, 0.0125], [r - 0.013, 0.0135]], 28);
    // Air goes in all around, between the base and the cap.
    lathed(b.part("gap", "device-gap", THIN), [[r - 0.0125, 0.013], [r - 0.0125, 0.021]], 20);
    lathed(cover, [[r - 0.0125, 0.0195], [r - 0.0085, 0.0205], [r - 0.0085, 0.0225], [r - 0.017, 0.0315], [0, 0.0352]], 28);
    joints(b, OVERHEAD).slab(circle(0.0088, 16), 0.03, 0.0354, { bevel: 0 });
    cover.placed(OVERHEAD).slab(circle(0.008, 16), 0.03, 0.036, { bevel: 0.0005 });
    b.part("light", "device-light", THIN).placed(OVERHEAD).disc([0, 0.0155, 0.0354], 0.0011, [0, 0, 1], 8);
  },
};

const sprinklerElement: ElementDefinition = {
  kind: "sprinkler",
  label: "Sprinkler cover",
  alsoCalled: "fire",
  group: "Devices",
  mount: "ceiling",
  params: [],
  finishes: [plateFinish("Cover")],
  size: () => ({ width: inches(3.25), height: 0.0045, depth: inches(3.25) }),
  round: () => true,
  build(b) {
    const r = inches(3.25) / 2;
    // It hangs a little below the ceiling, so that warm air gets to what holds it.
    joints(b, OVERHEAD).slab(circle(r - 0.006, 20), 0, 0.0034, { bevel: 0 });
    metal(b).placed(OVERHEAD).slab(circle(r, 32), 0.003, 0.0044, { bevel: 0.0006, back: true });
  },
};

const airDiffuserElement: ElementDefinition = {
  kind: "air-diffuser",
  label: "Linear air diffuser",
  alsoCalled: "climate vent register supply slot",
  group: "Devices",
  mount: "ceiling",
  params: [length("length", "Length", inches(48), 0.3, 6), count("slots", "Slots", 2, 1, 4)],
  finishes: [plateFinish("Frame")],
  size: (p) => ({ width: p.length, height: 0.005, depth: slotWidth(p.slots) }),
  build(b) {
    const [x, slots] = [b.p("length") / 2, b.p("slots")];
    const y = slotWidth(slots) / 2;
    const t = 0.0045;
    // Slots are black all the way in. Close behind the front they stay dark when seen from the side, too.
    const dark = t - 0.0012;
    const frame = metal(b).placed(OVERHEAD);
    // On a long one the light doesn't change much from hand to hand.
    const step = Math.max(0.15, x / 7);
    rim(frame, x * 2, y * 2, frameSection(FLANGE, t, dark - 0.0005), step);
    b.part("recess", "device-recess", THIN).placed(OVERHEAD).quad([-x + 0.002, -y + 0.002, dark], [x * 2 - 0.004, 0, 0], [0, y * 2 - 0.004, 0], { step: step * 2 });
    // What is between the slots is black, too: white bars would break the line into dashes from across the room.
    const blades = b.part("blades", "metal-black", THIN).placed(OVERHEAD);
    const blade = (from: number, wide: number, front: number) =>
      blades.box([-x + FLANGE, from, dark - 0.0005], [x - FLANGE, from + wide, front], { step: step * 2, bevel: 0.0003, skip: ["-z", "-x", "+x"] });
    for (let i = 0; i < slots; i += 1) {
      const from = -y + FLANGE + i * (SLOT + BAR);
      if (i > 0) blade(from - BAR, BAR, t - 0.0004);
      // It steers the air, and shows as a faint line in the dark.
      blade(from + SLOT * 0.4, 0.0016, t - 0.0006);
    }
  },
};
const FLANGE = 0.011;
const SLOT = 0.019;
const BAR = 0.007;
const slotWidth = (slots: number) => FLANGE * 2 + SLOT * slots + BAR * (slots - 1);

/** Widths of the frame around a grille and of the bars in it. */
const MARGIN = 0.016;
const BLADE = 0.0058;

/** Bars in a frame. Between white ones the light finds its way in, so what is behind them isn't black. */
function barGrille(b: ElementBuilder, at: Frame, width: number, height: number) {
  const [x, y] = [width / 2 - MARGIN, height / 2 - MARGIN];
  const t = 0.0065;
  const frame = metal(b).placed(at);
  rim(frame, width, height, frameSection(MARGIN, t));
  joints(b, at).quad([-x - 0.006, -y - 0.006, 0.0006], [x * 2 + 0.012, 0, 0], [0, y * 2 + 0.012, 0], { step: 0.3 });
  const bars = Math.max(1, Math.round((y * 2) / 0.0127) - 1);
  const gap = (y * 2 - bars * BLADE) / (bars + 1);
  const step = Math.max(0.3, x);
  for (let i = 0; i < bars; i += 1) {
    const from = -y + gap + i * (gap + BLADE);
    frame.box([-x, from, 0.0006], [x, from + BLADE, t - 0.0008], { step, bevel: 0.0008, skip: ["-z", "-x", "+x"] });
  }
}

const returnParams = [length("width", "Width", inches(16), 0.15, 1.2), length("height", "Height", inches(6), 0.08, 0.6)];

const airReturnElement: ElementDefinition = {
  kind: "air-return",
  label: "Wall return grille",
  alsoCalled: "climate vent register exhaust",
  group: "Devices",
  mount: "wall",
  hangs: true,
  heightToMiddle: true,
  defaultElevation: inches(8),
  params: [...returnParams, offWall],
  finishes: [plateFinish("Grille")],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.0068 }),
  build: (b) => barGrille(b, onWall(b.p("height")), b.p("width"), b.p("height")),
};

const ceilingReturnElement: ElementDefinition = {
  kind: "air-return-ceiling",
  label: "Ceiling return grille",
  alsoCalled: "climate vent register exhaust",
  group: "Devices",
  mount: "ceiling",
  params: [returnParams[0], { ...returnParams[1], key: "depth", label: "Depth" }],
  finishes: [plateFinish("Grille")],
  size: (p) => ({ width: p.width, height: 0.0068, depth: p.depth }),
  build: (b) => barGrille(b, OVERHEAD, b.p("width"), b.p("depth")),
};

export const DEVICES: readonly ElementDefinition[] = [
  keypadElement,
  switchElement,
  outletElement,
  dataPlateElement,
  thermostatElement,
  touchScreenElement,
  intercomElement,
  wallSpeakerElement,
  ceilingSpeakerElement,
  accessPointElement,
  smokeDetectorElement,
  sprinklerElement,
  airDiffuserElement,
  airReturnElement,
  ceilingReturnElement,
];
