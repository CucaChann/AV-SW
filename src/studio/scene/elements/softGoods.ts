/** Drapery and rugs. */
import type { Vec3 } from "../../model/types";
import { feet } from "../../model/units";
import { wallHeight } from "../frames";
import { ceilingOver, LENS, length, type ElementDefinition } from "./builder";

const draperyElement: ElementDefinition = {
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

const rugElement: ElementDefinition = {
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

export const SOFT_GOODS: readonly ElementDefinition[] = [draperyElement, rugElement];
