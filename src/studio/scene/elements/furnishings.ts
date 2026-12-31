/** Furniture drawn from dimensions: beds, tables, tubs and glass screens. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import type { MeshBuilder } from "../meshBuilder";
import { choice, length, toggle, type ElementDefinition } from "./builder";

/** Soft cushion centred on `c`, puffed in the middle and pinched at the corners. */
function pillow(builder: MeshBuilder, c: Vec3, w: number, h: number, thick: number, lean: number) {
  const cos = Math.cos(lean);
  const sin = Math.sin(lean);
  const half = (side: number) =>
    builder.surface(14, 10, (u, v) => {
      // Rows bunch up toward the edge, where the cushion turns.
      const a = Math.sin((u - 0.5) * Math.PI);
      const b = Math.sin((v - 0.5) * Math.PI);
      const puff = Math.sqrt(Math.max(0, 1 - a ** 4)) * Math.sqrt(Math.max(0, 1 - b ** 4));
      const x = side * a * (w / 2) * (1 - 0.05 * b * b);
      const y = b * (h / 2) * (1 - 0.07 * a * a);
      const z = side * (thick / 2) * puff;
      // Lean back around the bottom edge.
      return [c[0] + x, c[1] + (y + h / 2) * cos - z * sin, c[2] + z * cos - (y + h / 2) * sin];
    });
  half(1);
  half(-1);
}

/**
 * Cloth lying on a bed that ends at x = +-half and z = end. Takes a position on
 * the flat cloth and says where it hangs; corners fan out like real bedding.
 */
function drape(half: number, end: number, radius: number) {
  const arc = (Math.PI / 2) * radius;
  return (s: number, t: number) => {
    const flatS = half - radius;
    const flatT = end - radius;
    const overS = Math.max(0, Math.abs(s) - flatS);
    const overT = Math.max(0, t - flatT);
    // Rounded so the corner of the cloth hangs a little lower, as it does.
    const over = (overS ** 4 + overT ** 4) ** 0.25;
    const l = Math.hypot(overS, overT) || 1;
    const outX = (Math.sign(s) * overS) / l;
    const outZ = overT / l;
    const reach = over < arc ? radius * Math.sin(over / radius) : radius;
    const drop = over < arc ? radius * (1 - Math.cos(over / radius)) : radius + over - arc;
    return {
      x: Math.sign(s) * Math.min(Math.abs(s), flatS) + outX * reach,
      z: Math.min(t, flatT) + outZ * reach,
      drop,
      outX,
      outZ,
    };
  };
}

export const bedElement: ElementDefinition = {
  kind: "bed",
  label: "Bed",
  group: "Furniture",
  mount: "wall",
  params: [
    choice("size", "Size", 1.93, [
      { value: 0.97, label: "Twin" },
      { value: 1.52, label: "Queen" },
      { value: 1.93, label: "King" },
    ]),
    length("offset", "Off the wall", 0.12, 0, 1.5),
    toggle("throw", "Throw blanket", true),
  ],
  finishes: [
    { key: "frame", label: "Frame", uses: ["fabric", "cabinet"], default: "linen-natural" },
    { key: "bedding", label: "Bedding", uses: ["fabric"], default: "linen-white" },
    { key: "accent", label: "Throw", uses: ["fabric", "rug"], default: "linen-charcoal" },
  ],
  size: (p) => ({ width: p.size + 0.12, height: 0.72, depth: 2.14 }),
  build(b) {
    const w = b.p("size");
    const x = w / 2;
    const z0 = 0;
    const long = 2.03;
    const z1 = z0 + long;
    const frame = b.part("frame", "frame", { cellSize: 0.12 });
    frame.box([-x - 0.05, 0.1, z0], [x + 0.05, 0.33, z1 + 0.05], { step: 0.07, bevel: 0.022, grain: "x" });
    b.part("plinth", "firebox", { cellSize: 0.2 }).box([-x + 0.08, 0, z0 + 0.1], [x - 0.08, 0.1, z1 - 0.1], { step: 0.2, skip: ["+y", "-y"] });
    const bedding = b.part("bedding", "bedding", { cellSize: 0.1 });
    bedding.box([-x, 0.33, z0 + 0.005], [x, 0.56, z1], { step: 0.06, bevel: 0.035, grain: "x" });

    // Duvet: over the mattress and down both sides and the foot, with soft folds.
    const top = 0.6;
    const hem = 0.38;
    const start = z0 + 0.52;
    const half = x + 0.028;
    const fall = top - hem;
    const span = half * 2 + fall * 2;
    const length2 = z1 + 0.028 - start;
    const cloth = drape(half, length2, 0.06);
    bedding.surface(46, 40, (u, v) => {
      // Runs right to left, so the cloth faces up.
      const s = (0.5 - u) * span;
      const t = v * (length2 + fall);
      const p = cloth(s, t);
      const folds = 0.006 * Math.sin(s * 5.1 + t * 2.3) + 0.004 * Math.sin(t * 9.1 - s * 3.7);
      // Hanging cloth ripples outward, more toward the hem.
      const sway = 0.014 * Math.min(1, p.drop / 0.2) * Math.sin((p.x + p.z) * 15);
      return [p.x + p.outX * sway, top - p.drop + folds, start + p.z + p.outZ * sway];
    });
    // Turned-down edge at the head of the duvet.
    bedding.box([-half + 0.01, 0.565, start - 0.09], [half - 0.01, 0.622, start + 0.17], { step: 0.06, bevel: 0.026, grain: "x" });

    const pillows = w > 1.3 ? 2 : 1;
    const pw = Math.min(0.88, w / pillows - 0.04);
    for (let i = 0; i < pillows; i += 1) {
      const cx = -x + (w * (i + 0.5)) / pillows;
      pillow(bedding, [cx, 0.565, z0 + 0.17], pw, 0.46, 0.17, 0.36);
      pillow(bedding, [cx, 0.565, z0 + 0.33], pw * 0.86, 0.42, 0.16, 0.5);
    }
    if (pillows === 2) pillow(b.part("cushion", "accent", { cellSize: 0.1 }), [0, 0.57, z0 + 0.47], 0.66, 0.3, 0.15, 0.55);
    if (b.p("throw")) {
      const at = z1 - 0.62;
      const side = drape(half + 0.008, 10, 0.06);
      b.part("throw", "accent", { cellSize: 0.1 }).surface(44, 12, (u, v) => {
        const s = (0.5 - u) * (span - 0.03);
        const p = side(s, 0);
        const ripple = 0.005 * Math.sin(v * 17 + s * 2.1);
        return [p.x, top + 0.013 - p.drop + ripple * 0.6, at + v * 0.44 + 0.012 * Math.sin(s * 3)];
      });
    }
  },
};

export const tableElement: ElementDefinition = {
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
  ],
  finishes: [
    { key: "top", label: "Top", uses: ["cabinet", "counter"], default: "walnut-veneer" },
    { key: "base", label: "Base", uses: ["cabinet", "counter", "metal"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: p.shape === 1 ? p.width : p.depth }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const top = b.part("top", "top", { cellSize: 0.1 });
    const base = b.part("base", "base", { cellSize: 0.12 });
    if (b.p("shape") === 1) {
      const r = w / 2;
      const t = 0.03;
      top.disc([0, h, 0], r - 0.006, [0, 1, 0], 72);
      top.lathe([0, h - t, 0], [[0.001, 0], [r - 0.03, 0], [r - 0.004, t * 0.6], [r, t * 0.8], [r - 0.006, t]], 72);
      base.lathe([0, 0, 0], [[r * 0.46, 0], [r * 0.46, 0.012], [r * 0.4, 0.03], [r * 0.16, 0.12], [r * 0.11, h * 0.45], [r * 0.15, h - t - 0.08], [r * 0.32, h - t]], 48);
      return;
    }
    const d = b.p("depth");
    top.box([-w / 2, h - 0.042, -d / 2], [w / 2, h, d / 2], { step: 0.05, bevel: 0.005, grain: "x" });
    for (const side of [1, -1]) {
      const cx = side * (w / 2 - Math.min(0.42, w * 0.18));
      base.box([cx - 0.035, 0, -d * 0.36], [cx + 0.035, h - 0.042, d * 0.36], { step: 0.07, bevel: 0.004, grain: "y" });
    }
    base.box([-w / 2 + Math.min(0.42, w * 0.18), h * 0.32, -0.03], [w / 2 - Math.min(0.42, w * 0.18), h * 0.32 + 0.07, 0.03], { step: 0.1, bevel: 0.004, grain: "x" });
  },
};

export const tubElement: ElementDefinition = {
  kind: "tub",
  label: "Freestanding tub",
  group: "Kitchen and bath",
  mount: "floor",
  params: [length("width", "Length", 1.7, 1.2, 2), length("depth", "Width", 0.8, 0.6, 1.1), length("height", "Height", 0.58, 0.45, 0.75), toggle("filler", "Floor filler", true)],
  finishes: [{ key: "metal", label: "Filler", uses: ["metal"], default: "metal-brass" }],
  size: (p) => ({ width: p.width, height: p.height, depth: p.depth }),
  build(b) {
    const h = b.p("height");
    const a = b.p("width") / 2;
    const c = b.p("depth") / 2;
    // Outside from the floor up, over the rim, down the inside to the drain: [scale, height].
    const wall = 0.045;
    const profile: Array<[number, number]> = [
      [0.8, 0],
      [0.82, 0.05],
      [0.88, h * 0.45],
      [0.965, h * 0.85],
      [1, h - 0.018],
      [0.992, h - 0.004],
      [1 - wall / c, h],
      [1 - (wall * 1.5) / c, h - 0.012],
      [0.83, h * 0.6],
      [0.72, h * 0.34],
      [0.55, h * 0.24],
      [0.3, h * 0.21],
      [0.002, h * 0.205],
    ];
    const at = (t: number): [number, number] => {
      const k = Math.min(profile.length - 2, Math.floor(t * (profile.length - 1)));
      const f = t * (profile.length - 1) - k;
      const p = (i: number) => profile[Math.min(profile.length - 1, Math.max(0, i))];
      // Catmull-Rom through the profile keeps the rim round.
      const spline = (axis: 0 | 1) => {
        const [p0, p1, p2, p3] = [p(k - 1)[axis], p(k)[axis], p(k + 1)[axis], p(k + 2)[axis]];
        return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f ** 3);
      };
      return [Math.max(0.001, spline(0)), Math.max(0, spline(1))];
    };
    const squarish = 2 / 2.5;
    b.part("shell", "porcelain", { cellSize: 0.1 }).surface(64, 48, (u, v) => {
      const angle = -u * Math.PI * 2;
      const [scale, y] = at(v);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [Math.sign(cos) * Math.abs(cos) ** squarish * a * scale, y, Math.sign(sin) * Math.abs(sin) ** squarish * c * scale];
    });
    if (b.p("filler")) {
      const metal = b.part("filler", "metal", { cellSize: 0.3, occludes: false });
      const z = -c - 0.1;
      metal.cylinder([0, 0, z], 0.045, 0.012, { segments: 24 });
      metal.cylinder([0, 0, z], 0.014, h + 0.3, { segments: 16 });
      metal.box([-0.012, h + 0.276, z - 0.012], [0.012, h + 0.3, z + 0.24], { step: 0.2, bevel: 0.008 });
      metal.box([-0.05, h + 0.13, z - 0.01], [0.05, h + 0.15, z + 0.01], { step: 0.2, bevel: 0.007 });
    }
  },
};

export const glassScreenElement: ElementDefinition = {
  kind: "glass-screen",
  label: "Glass screen",
  group: "Kitchen and bath",
  mount: "floor",
  params: [length("width", "Width", feet(4), 0.3, 5), length("height", "Height", feet(7), 0.8, 4)],
  finishes: [{ key: "metal", label: "Channel", uses: ["metal"], default: "metal-black" }],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.03 }),
  build(b) {
    const x = b.p("width") / 2;
    const h = Math.min(b.p("height"), b.room.height);
    const metal = b.part("channel", "metal", { cellSize: 0.3, occludes: false });
    metal.box([-x, 0, -0.012], [x, 0.022, 0.012], { step: 0.2 });
    metal.box([-x, h - 0.014, -0.01], [x, h, 0.01], { step: 0.2 });
    metal.box([-x, 0.022, -0.008], [-x + 0.012, h - 0.014, 0.008], { step: 0.2 });
    b.pane("glass", "glass", -x, x, 0.022, h - 0.014, 0);
  },
};
