/** Beds and headboard walls. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import type { MeshBuilder } from "../meshBuilder";
import { choice, LENS, length, toggle, type ElementDefinition } from "./builder";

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

const bedElement: ElementDefinition = {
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

const headboardElement: ElementDefinition = {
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

export const BEDROOM: readonly ElementDefinition[] = [headboardElement, bedElement];
