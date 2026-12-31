/** Tables drawn from dimensions. */
import { feet, inches } from "../../model/units";
import { choice, length, type ElementDefinition } from "./builder";

const tableElement: ElementDefinition = {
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

export const TABLES: readonly ElementDefinition[] = [tableElement];
