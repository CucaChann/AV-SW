/** Windows and doors. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import type { MeshBuilder } from "../meshBuilder";
import { count, length, type ElementDefinition } from "./builder";

/** Inside faces stick out this far, or single background pixels show between them and the wall. */
const LIP = 0.0015;

/** Inside faces of a hole in the wall: bottom, top, left, right. Wood grain runs around it. */
export function reveal(builder: MeshBuilder, w: number, h: number, depth: number, step: number) {
  const x = w / 2;
  const across: Vec3 = [w, 0, 0];
  const up: Vec3 = [0, h, 0];
  const inward: Vec3 = [0, 0, -depth - LIP];
  const outward: Vec3 = [0, 0, depth + LIP];
  builder.quad([-x, 0, LIP], across, inward, { step, turnGrain: true });
  builder.quad([-x, h, -depth], across, outward, { step, turnGrain: true });
  builder.quad([-x, 0, LIP], inward, up, { step });
  builder.quad([x, 0, -depth], outward, up, { step });
}

const WALL_DEPTH = 0.2;

const windowElement: ElementDefinition = {
  kind: "window",
  label: "Window",
  group: "Openings",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(18),
  params: [
    length("width", "Width", feet(6), 0.4, 7),
    length("height", "Height", feet(7), 0.4, 3.6),
    count("columns", "Panes across", 2, 1, 8),
    count("rows", "Panes high", 1, 1, 6),
  ],
  finishes: [{ key: "frame", label: "Frame", uses: ["metal"], default: "metal-black" }],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const columns = b.p("columns");
    const rows = b.p("rows");
    const x = w / 2;
    b.opening(-x, x, 0, h, true);
    reveal(b.part("reveal", "lacquer-white"), w, h, WALL_DEPTH, 0.08);
    if (b.element.elevation > 0.05) {
      b.part("reveal", "lacquer-white").box([-x - 0.03, -0.022, 0], [x + 0.03, 0, 0.03], { step: 0.1, skip: ["-z"] });
    }

    const frame = b.part("frame", "frame", { cellSize: 0.2 });
    const back = -WALL_DEPTH;
    const front = back + 0.06;
    const t = 0.045;
    const step = 0.2;
    frame.box([-x, 0, back], [x, t, front], { step });
    frame.box([-x, h - t, back], [x, h, front], { step });
    frame.box([-x, t, back], [-x + t, h - t, front], { step });
    frame.box([x - t, t, back], [x, h - t, front], { step });
    for (let i = 1; i < columns; i += 1) {
      const cx = -x + (w * i) / columns;
      frame.box([cx - 0.016, t, back + 0.01], [cx + 0.016, h - t, front - 0.01], { step });
    }
    for (let j = 1; j < rows; j += 1) {
      const cy = (h * j) / rows;
      frame.box([-x + t, cy - 0.013, back + 0.012], [x - t, cy + 0.013, front - 0.012], { step });
    }
    b.pane("glass", "window", -x + t, x - t, t, h - t, back + 0.03);
  },
};

const doorElement: ElementDefinition = {
  kind: "door",
  label: "Door",
  group: "Openings",
  mount: "wall",
  params: [length("width", "Width", feet(3), 0.6, 2.4), length("height", "Height", feet(8), 1.9, 3.4)],
  finishes: [
    { key: "leaf", label: "Door", uses: ["cabinet"], default: "lacquer-white" },
    { key: "hardware", label: "Hardware", uses: ["metal"], default: "metal-black" },
  ],
  size: (p) => ({ width: p.width + 0.16, height: p.height + 0.08, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const x = w / 2;
    const casing = 0.075;
    const trim = b.part("casing", "leaf");
    trim.box([-x - casing, 0, 0], [-x, h + casing, 0.02], { step: 0.12, bevel: 0.003 });
    trim.box([x, 0, 0], [x + casing, h + casing, 0.02], { step: 0.12, bevel: 0.003 });
    trim.box([-x, h, 0], [x, h + casing, 0.02], { step: 0.12, bevel: 0.003 });
    const leaf = b.part("leaf", "leaf");
    // Double doors above a width no single leaf is made in.
    const leaves = w > 1.2 ? 2 : 1;
    for (let i = 0; i < leaves; i += 1) {
      const from = -x + (w * i) / leaves + 0.003;
      const to = -x + (w * (i + 1)) / leaves - 0.003;
      leaf.box([from, 0.006, 0], [to, h - 0.003, 0.009], { step: 0.09, bevel: 0.002 });
      const side = leaves === 2 && i === 0 ? to - 0.06 : from + 0.06;
      const handle = leaves === 2 && i === 0 ? to - 0.06 : leaves === 2 ? from + 0.06 : to - 0.06;
      const hx = leaves === 1 ? handle : side;
      b.part("hardware", "hardware").box([hx - 0.011, 0.85, 0.045], [hx + 0.011, 1.25, 0.06], { step: 0.2, bevel: 0.004 });
      for (const y of [0.9, 1.2]) {
        b.part("hardware", "hardware").box([hx - 0.007, y - 0.007, 0.009], [hx + 0.007, y + 0.007, 0.046], { step: 0.2 });
      }
    }
  },
};

export const OPENINGS: readonly ElementDefinition[] = [windowElement, doorElement];
