import type { Room, Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { wallHeight } from "../frames";
import { choice, count, length, toggle, type ElementBuilder, type ElementDefinition } from "./builder";

const LENS = 0.012;

export const artElement: ElementDefinition = {
  kind: "art",
  label: "Artwork",
  group: "Features",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(36),
  params: [
    length("width", "Width", feet(4), 0.2, 4),
    length("height", "Height", feet(5), 0.2, 3),
    length("offset", "Off the wall", 0, 0, 1),
    toggle("frame", "Frame", true),
  ],
  finishes: [
    { key: "art", label: "Artwork", uses: ["art"], default: "art-horizon" },
    { key: "frame", label: "Frame", uses: ["metal", "cabinet"], default: "metal-black" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const x = w / 2;
    const t = b.p("frame") ? 0.022 : 0;
    const z = 0.032;
    b.part("canvas", "art", { cellSize: 0.1 }).quad([-x + t, t, z], [w - 2 * t, 0, 0], [0, h - 2 * t, 0], { step: 0.035, fitTexture: true });
    if (t > 0) {
      const frame = b.part("frame", "frame", { cellSize: 0.2 });
      const depth = 0.045;
      frame.box([-x, 0, 0], [x, t, depth], { step: 0.12, bevel: 0.002 });
      frame.box([-x, h - t, 0], [x, h, depth], { step: 0.12, bevel: 0.002 });
      frame.box([-x, t, 0], [-x + t, h - t, depth], { step: 0.12, bevel: 0.002 });
      frame.box([x - t, t, 0], [x, h - t, depth], { step: 0.12, bevel: 0.002 });
    } else {
      b.part("edges", "lacquer-white", { cellSize: 0.2 }).box([-x, 0, 0], [x, h, z - 0.0005], { step: 0.12, skip: ["+z", "-z"] });
    }
  },
};

export const fireplaceElement: ElementDefinition = {
  kind: "fireplace",
  label: "Fireplace",
  group: "Features",
  mount: "wall",
  params: [
    length("width", "Width", feet(8), 1.2, 6),
    length("height", "Height", feet(12), 1, 4.5),
    length("depth", "Depth", 0.36, 0.2, 0.9),
    length("openingWidth", "Firebox width", inches(54), 0.5, 3.5),
    length("openingHeight", "Firebox height", 0.46, 0.3, 1.2),
    length("hearth", "Hearth height", 0.36, 0, 0.6),
  ],
  finishes: [
    { key: "surround", label: "Surround", uses: ["wall", "counter", "cabinet"], default: "limestone" },
    { key: "hearth", label: "Hearth", uses: ["counter"], default: "stone-black" },
  ],
  size: (p, room) => ({ width: p.width, height: Math.min(p.height, wallHeight(room)), depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const h = Math.min(b.p("height"), wallHeight(b.room));
    const d = b.p("depth");
    const x = w / 2;
    const ow = Math.min(b.p("openingWidth"), w - 0.3) / 2;
    const y0 = b.p("hearth") + 0.06;
    const y1 = Math.min(y0 + b.p("openingHeight"), h - 0.2);
    const face = b.part("surround", "surround", { cellSize: 0.12 });
    const step = 0.05;
    face.quad([-x, 0, d], [w, 0, 0], [0, h, 0], { step, holes: [{ u0: x - ow, u1: x + ow, v0: y0, v1: y1 }] });
    face.quad([x, 0, d], [0, 0, -d], [0, h, 0], { step });
    face.quad([-x, 0, 0], [0, 0, d], [0, h, 0], { step });
    if (h < wallHeight(b.room) - 0.01) face.quad([-x, h, d], [w, 0, 0], [0, 0, -d], { step });

    const box = b.part("firebox", "firebox", { cellSize: 0.12 });
    const deep = d - 0.02;
    box.quad([-ow, y0, d - deep], [ow * 2, 0, 0], [0, y1 - y0, 0], { step: 0.05 });
    box.quad([-ow, y0, d], [ow * 2, 0, 0], [0, 0, -deep], { step: 0.05 });
    box.quad([-ow, y1, d - deep], [ow * 2, 0, 0], [0, 0, deep], { step: 0.05 });
    box.quad([-ow, y0, d], [0, 0, -deep], [0, y1 - y0, 0], { step: 0.05 });
    box.quad([ow, y0, d - deep], [0, 0, deep], [0, y1 - y0, 0], { step: 0.05 });
    b.slot("burner", "panel", "Burner line", [-ow + 0.12, y0 + 0.03, d - deep / 2], [ow - 0.12, y0 + 0.03, d - deep / 2], [0, 1, 0]);

    if (b.p("hearth") > 0.08) {
      const front = d + 0.34;
      const top = b.p("hearth");
      b.part("hearth", "hearth", { cellSize: 0.12 }).box([-x, top - 0.08, d - 0.01], [x, top, front], { step: 0.05, bevel: 0.003, grain: "x" });
      b.slot("hearth", "toe-kick", "Under the hearth", [-x + 0.03, top - 0.08 - LENS, d + 0.12], [x - 0.03, top - 0.08 - LENS, d + 0.12], [0, -1, 0]);
    }
    b.slot("left-reveal", "panel", "Left reveal, wall wash", [-x - LENS, 0.04, 0.05], [-x - LENS, h - 0.04, 0.05], [-1, 0, -0.35]);
    b.slot("right-reveal", "panel", "Right reveal, wall wash", [x + LENS, h - 0.04, 0.05], [x + LENS, 0.04, 0.05], [1, 0, -0.35]);
  },
};

/** Halo slots behind a panel held off the wall, facing outward from each edge. */
function haloSlots(b: ElementBuilder, name: string, x: number, y0: number, y1: number, z: number, inset: number) {
  const e = inset - LENS;
  b.slot("halo-top", "panel", `${name} halo, top`, [-x + inset, y1 - e, z], [x - inset, y1 - e, z], [0, 1, 0]);
  b.slot("halo-left", "panel", `${name} halo, left`, [-x + e, y0 + inset, z], [-x + e, y1 - inset, z], [-1, 0, 0]);
  b.slot("halo-right", "panel", `${name} halo, right`, [x - e, y1 - inset, z], [x - e, y0 + inset, z], [1, 0, 0]);
}

/** Ceiling over a light this far off the wall. A floating one is open to the slab along the wall, but not farther into the room. */
function ceilingOver(room: Room, off: number) {
  return room.ceiling.type === "floating" && off >= room.ceiling.gap ? room.height : wallHeight(room);
}

export const featurePanelElement: ElementDefinition = {
  kind: "feature-panel",
  label: "Feature wall",
  group: "Features",
  mount: "wall",
  params: [
    length("width", "Width", feet(8), 0.4, 10),
    length("height", "Height", 4, 0.4, 4.5),
    length("thickness", "Thickness", 0.05, 0.02, 0.3),
  ],
  finishes: [{ key: "face", label: "Material", uses: ["wall", "cabinet", "counter"], default: "stone-split" }],
  size: (p, room) => ({ width: p.width, height: Math.min(p.height, wallHeight(room)), depth: p.thickness + 0.03 }),
  build(b) {
    const w = b.p("width");
    const h = Math.min(b.p("height"), wallHeight(b.room));
    const x = w / 2;
    const gap = 0.03;
    const front = gap + b.p("thickness");
    const face = b.part("face", "face", { cellSize: 0.12 });
    face.quad([-x, 0, front], [w, 0, 0], [0, h, 0], { step: 0.045 });
    face.quad([x, 0, front], [0, 0, gap - front], [0, h, 0], { step: 0.06 });
    face.quad([-x, 0, gap], [0, 0, front - gap], [0, h, 0], { step: 0.06 });
    if (h < wallHeight(b.room) - 0.01) face.quad([-x, h, front], [w, 0, 0], [0, 0, gap - front], { step: 0.06 });
    // Recessed core that the halo light mounts to.
    b.part("core", "firebox", { cellSize: 0.25 }).box([-x + 0.05, 0, 0], [x - 0.05, h - (h < wallHeight(b.room) - 0.01 ? 0.05 : 0), gap], { step: 0.3, skip: ["-z", "+z"] });
    const full = h >= wallHeight(b.room) - 0.01;
    const off = front + 0.11;
    const y = Math.min(h + 0.05, ceilingOver(b.room, off) - LENS);
    b.slot("graze", "panel", "Grazer from above", [-x + 0.02, y, off], [x - 0.02, y, off], [0, -1, -0.1]);
    b.slot("floor-graze", "panel", "Grazer from the floor", [-x + 0.02, LENS, front + 0.11], [x - 0.02, LENS, front + 0.11], [0, 1, -0.1]);
    haloSlots(b, "Panel", x, 0, full ? h + 0.05 : h, gap / 2, 0.05);
  },
};

/** Screen sizes by diagonal, 16:9. */
const inch = 0.0254;
const SCREEN_WIDTH = 16 / Math.hypot(16, 9);
const SCREEN_HEIGHT = 9 / Math.hypot(16, 9);

export const displayElement: ElementDefinition = {
  kind: "display",
  label: "TV",
  group: "Features",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(26),
  params: [
    choice("diagonal", "Size", 77, [55, 65, 77, 83, 98].map((value) => ({ value, label: `${value}"` }))),
    length("offset", "Off the wall", 0, 0, 1),
  ],
  finishes: [],
  size: (p) => ({ width: p.diagonal * inch * SCREEN_WIDTH, height: p.diagonal * inch * SCREEN_HEIGHT, depth: 0.06 }),
  build(b) {
    const diagonal = b.p("diagonal") * inch;
    const x = (diagonal * SCREEN_WIDTH) / 2;
    const h = diagonal * SCREEN_HEIGHT;
    b.part("mount", "metal-black", { cellSize: 0.25 }).box([-x + 0.12, 0.12, 0], [x - 0.12, h - 0.12, 0.035], { step: 0.2, skip: ["-z"] });
    b.part("screen", "screen-off", { cellSize: 0.2 }).box([-x, 0, 0.035], [x, h, 0.058], { step: 0.1, bevel: 0.002 });
    const z = 0.018;
    const e = 0.12 - LENS;
    b.slot("halo-top", "panel", "TV bias light, top", [-x + 0.13, h - e, z], [x - 0.13, h - e, z], [0, 1, 0]);
    b.slot("halo-bottom", "panel", "TV bias light, bottom", [x - 0.13, e, z], [-x + 0.13, e, z], [0, -1, 0]);
    b.slot("halo-left", "panel", "TV bias light, left", [-x + e, 0.13, z], [-x + e, h - 0.13, z], [-1, 0, 0]);
    b.slot("halo-right", "panel", "TV bias light, right", [x - e, h - 0.13, z], [x - e, 0.13, z], [1, 0, 0]);
  },
};

export const stairElement: ElementDefinition = {
  kind: "stair",
  label: "Stair",
  group: "Features",
  mount: "wall",
  params: [
    count("risers", "Risers", 9, 2, 18),
    length("rise", "Rise", 0.178, 0.12, 0.2),
    length("run", "Tread depth", 0.28, 0.22, 0.36),
    length("width", "Stair width", inches(42), 0.7, 2),
  ],
  finishes: [
    { key: "tread", label: "Treads", uses: ["cabinet", "floor", "counter"], default: "oak-veneer" },
    { key: "riser", label: "Risers", uses: ["cabinet", "wall"], default: "lacquer-white" },
  ],
  size: (p) => ({ width: p.risers * p.run, height: p.risers * p.rise, depth: p.width }),
  build(b) {
    const risers = b.p("risers");
    const rise = b.p("rise");
    const run = b.p("run");
    const w = b.p("width");
    const start = (-risers * run) / 2;
    const board = 0.036;
    const nosing = 0.026;
    const risersPart = b.part("risers", "riser", { cellSize: 0.12 });
    const treads = b.part("treads", "tread", { cellSize: 0.12 });
    for (let i = 0; i < risers; i += 1) {
      const x0 = start + i * run;
      const top = (i + 1) * rise;
      // Solid blocks: the flight is open underneath, so their backs and undersides show.
      // Each reaches down past the tread before it, or light slips through where the two only touch.
      risersPart.box([x0, i === 0 ? 0 : i * rise - board, 0], [x0 + run, top - board, w], { step: 0.05, skip: i === 0 ? ["-z", "+y", "-y"] : ["-z", "+y"] });
      treads.box([x0 - nosing, top - board, 0], [x0 + run, top, w + 0.012], { step: 0.05, bevel: 0.003, grain: "z" });
      b.slot(
        `tread-${i + 1}`,
        "stair",
        `Under tread ${i + 1}`,
        [x0 - nosing / 2, top - board - LENS * 0.6, 0.03],
        [x0 - nosing / 2, top - board - LENS * 0.6, w - 0.03],
        [-0.15, -1, 0],
      );
    }
  },
};

export const plinthElement: ElementDefinition = {
  kind: "plinth",
  label: "Plinth",
  group: "Features",
  mount: "floor",
  params: [length("width", "Width", 0.4, 0.15, 2), length("depth", "Depth", 0.4, 0.15, 2), length("height", "Height", inches(36), 0.1, 1.6)],
  finishes: [{ key: "body", label: "Material", uses: ["counter", "cabinet", "wall"], default: "lacquer-white" }],
  size: (p) => ({ width: p.width, height: p.height, depth: p.depth }),
  build(b) {
    const x = b.p("width") / 2;
    const z = b.p("depth") / 2;
    b.part("body", "body").box([-x, 0, -z], [x, b.p("height"), z], { step: 0.05, bevel: 0.002, grain: "y" });
  },
};

export const headboardElement: ElementDefinition = {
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
    const fabric = b.part("upholstery", "fabric", { cellSize: 0.1 });
    const channels = Math.max(1, Math.round(w / b.p("channel")));
    const cw = w / channels;
    const flat = 0.055;
    const puff = Math.min(0.045, cw * 0.28);
    const segments = 8;
    const rows = Math.max(2, Math.round(h / 0.07));
    for (let c = 0; c < channels; c += 1) {
      const left = -x + c * cw;
      const first = fabric.vertexCount;
      for (let j = 0; j <= rows; j += 1) {
        const y = 0.02 + ((h - 0.02) * j) / rows;
        for (let i = 0; i <= segments; i += 1) {
          const t = i / segments;
          const z = flat + puff * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
          // Normal of the elliptical cushion, never fully sideways so the seams keep some light.
          const nx = (2 * t - 1) * 0.9;
          const nz = Math.sqrt(1 - nx * nx);
          fabric.vertex([left + cw * t, y, z], [nx, 0, nz], left + cw * t, y);
        }
      }
      for (let j = 0; j < rows; j += 1) {
        for (let i = 0; i < segments; i += 1) {
          const a = first + j * (segments + 1) + i;
          fabric.triangle(a, a + 1, a + segments + 2);
          fabric.triangle(a, a + segments + 2, a + segments + 1);
        }
      }
    }
    const edge = flat + puff * 0.6;
    fabric.quad([-x, h, edge], [w, 0, 0], [0, 0, -edge], { step: 0.05 });
    fabric.quad([x, 0.02, edge], [0, 0, -edge], [0, h - 0.02, 0], { step: 0.06 });
    fabric.quad([-x, 0.02, 0], [0, 0, edge], [0, h - 0.02, 0], { step: 0.06 });
    b.slot("top", "headboard", "Above the headboard, uplight", [-x + 0.02, h + LENS, 0.035], [x - 0.02, h + LENS, 0.035], [0, 1, 0]);
    b.slot("left", "headboard", "Headboard left edge", [-x - LENS, 0.05, 0.035], [-x - LENS, h - 0.03, 0.035], [-1, 0, -0.2]);
    b.slot("right", "headboard", "Headboard right edge", [x + LENS, h - 0.03, 0.035], [x + LENS, 0.05, 0.035], [1, 0, -0.2]);

    if (b.p("nightstands")) {
      const inner = b.p("bed") / 2 + 0.07;
      const outer = Math.min(x - 0.02, inner + 0.62);
      if (outer - inner > 0.25) {
        for (const side of [1, -1]) {
          const x0 = Math.min(side * inner, side * outer);
          const x1 = Math.max(side * inner, side * outer);
          b.part("nightstands", "wood", { cellSize: 0.1 }).box([x0, 0.34, 0.06], [x1, 0.54, 0.46], { step: 0.05, bevel: 0.003, grain: "x" });
          const y = 0.34 - LENS;
          b.slot(side < 0 ? "nightstand-left" : "nightstand-right", "toe-kick", `Under the ${side < 0 ? "left" : "right"} nightstand`, [x0 + 0.03, y, 0.24], [x1 - 0.03, y, 0.24], [0, -1, 0]);
        }
      }
    }
  },
};

export const draperyElement: ElementDefinition = {
  kind: "drapery",
  label: "Drapery",
  group: "Soft goods",
  mount: "wall",
  params: [
    length("width", "Width", feet(4), 0.3, 9),
    length("height", "Height", 4, 1, 4.5),
    length("pleat", "Pleat width", 0.13, 0.08, 0.3),
  ],
  finishes: [{ key: "fabric", label: "Fabric", uses: ["fabric"], default: "linen-white" }],
  size: (p, room) => ({ width: p.width, height: Math.min(p.height, wallHeight(room)), depth: 0.2 }),
  build(b) {
    const w = b.p("width");
    const h = Math.min(b.p("height"), wallHeight(b.room)) - 0.015;
    const pleats = Math.max(2, Math.round(w / b.p("pleat")));
    const pitch = w / pleats;
    const amplitude = Math.min(0.045, pitch * 0.34);
    const columns = pleats * 10;
    const rows = Math.max(3, Math.round(h / 0.11));
    const fabric = b.part("fabric", "fabric", { twoSided: true, cellSize: 0.14 });
    const middle = 0.1;
    const first = fabric.vertexCount;
    for (let j = 0; j <= rows; j += 1) {
      const y = 0.012 + ((h - 0.012) * j) / rows;
      // Pleats open a little toward the hem.
      const open = 1 - (0.35 * y) / h;
      for (let i = 0; i <= columns; i += 1) {
        const x = -w / 2 + (w * i) / columns;
        const k = (2 * Math.PI) / pitch;
        const sway = 0.35 * Math.sin(x * 9.7 + 1.3) * (1 - y / h);
        const phase = k * x + sway;
        const z = middle + amplitude * open * Math.sin(phase);
        const slope = amplitude * open * k * Math.cos(phase);
        const l = Math.hypot(slope, 1);
        const normal: Vec3 = [-slope / l, 0, 1 / l];
        fabric.vertex([x, y, z], normal, x * 1.6, y);
      }
    }
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < columns; i += 1) {
        const a = first + j * (columns + 1) + i;
        fabric.triangle(a, a + 1, a + columns + 2);
        fabric.triangle(a, a + columns + 2, a + columns + 1);
      }
    }
    const off = 0.22;
    const top = Math.min(h, ceilingOver(b.room, off)) - LENS;
    b.slot("pocket", "drapery", "Drapery pocket, grazer", [-w / 2 + 0.01, top, off], [w / 2 - 0.01, top, off], [0, -1, -0.12]);
  },
};

export const rugElement: ElementDefinition = {
  kind: "rug",
  label: "Area rug",
  group: "Soft goods",
  mount: "floor",
  params: [length("width", "Width", feet(10), 0.6, 9), length("depth", "Depth", feet(8), 0.6, 9)],
  finishes: [{ key: "pile", label: "Rug", uses: ["rug"], default: "carpet-wool" }],
  size: (p) => ({ width: p.width, height: 0.014, depth: p.depth }),
  build(b) {
    const x = b.p("width") / 2;
    const z = b.p("depth") / 2;
    b.part("pile", "pile", { cellSize: 0.16 }).box([-x, 0.001, -z], [x, 0.014, z], { step: 0.075, bevel: 0.006, grain: "x" });
  },
};

