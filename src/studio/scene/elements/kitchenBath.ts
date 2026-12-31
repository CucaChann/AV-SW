import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { choice, count, length, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { cabinetFronts } from "./storage";

const LENS = 0.012;
const COUNTER_HEIGHT = 0.92;
const TOE_HEIGHT = 0.1;

/** Bar pulls: horizontal on drawers, vertical on doors. */
function pulls(b: ElementBuilder, fronts: Array<{ x0: number; x1: number; y0: number; y1: number }>, z: number, high: boolean) {
  const metal = b.part("pulls", "metal", { cellSize: 0.3, occludes: false });
  fronts.forEach((front, index) => {
    const drawer = front.y1 - front.y0 < 0.45;
    const cx = (front.x0 + front.x1) / 2;
    if (drawer) {
      const y = front.y1 - 0.045;
      metal.box([cx - 0.08, y - 0.005, z + 0.018], [cx + 0.08, y + 0.005, z + 0.03], { step: 0.2 });
      return;
    }
    // Doors open in pairs, so pulls meet in the middle.
    const x = index % 2 === 0 ? front.x1 - 0.035 : front.x0 + 0.035;
    const y0 = high ? front.y0 + 0.04 : front.y1 - 0.24;
    metal.box([x - 0.005, y0, z + 0.018], [x + 0.005, y0 + 0.2, z + 0.03], { step: 0.2 });
  });
}

/** Worktop with an undermount sink cut into it. */
function counterWithSink(b: ElementBuilder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, sink: { x: number; w: number; d: number } | null) {
  const top = b.part("counter", "counter", { cellSize: 0.12 });
  const step = 0.05;
  const holes = sink
    ? [{ u0: sink.x - sink.w / 2 - x0, u1: sink.x + sink.w / 2 - x0, v0: z1 - (z0 + 0.12 + sink.d), v1: z1 - (z0 + 0.12) }]
    : [];
  top.quad([x0, y1, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], { step, holes });
  top.quad([x0, y0, z1], [x1 - x0, 0, 0], [0, y1 - y0, 0], { step });
  top.quad([x1, y0, z1], [0, 0, z0 - z1], [0, y1 - y0, 0], { step });
  top.quad([x0, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], { step });
  // The underside is cut out too, or the sink would sit in the dark.
  top.quad([x0, y0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], { step: 0.12, holes: holes.map((hole) => ({ ...hole, v0: 0.12, v1: 0.12 + sink!.d })) });
  if (!sink) return;
  const bowl = b.part("sink", "metal", { cellSize: 0.12 });
  const sx = sink.x - sink.w / 2;
  const sz = z0 + 0.12;
  const deep = 0.2;
  const floor = y1 - deep;
  bowl.quad([sx, floor, sz + sink.d], [sink.w, 0, 0], [0, 0, -sink.d], { step: 0.08 });
  bowl.quad([sx, floor, sz], [sink.w, 0, 0], [0, deep, 0], { step: 0.08 });
  bowl.quad([sx + sink.w, floor, sz + sink.d], [-sink.w, 0, 0], [0, deep, 0], { step: 0.08 });
  bowl.quad([sx, floor, sz + sink.d], [0, 0, -sink.d], [0, deep, 0], { step: 0.08 });
  bowl.quad([sx + sink.w, floor, sz], [0, 0, sink.d], [0, deep, 0], { step: 0.08 });
  faucet(b, sink.x, y1, z0 + 0.065, 0.32, 0.2);
}

function faucet(b: ElementBuilder, x: number, y: number, z: number, height: number, reach: number) {
  const metal = b.part("faucet", "metal", { cellSize: 0.3, occludes: false });
  const r = 0.011;
  metal.cylinder([x, y, z], 0.022, 0.012, { segments: 20 });
  metal.cylinder([x, y, z], r, height, { segments: 16 });
  metal.box([x - r, y + height - r, z - r], [x + r, y + height + r, z + reach], { step: 0.2, bevel: 0.007 });
  metal.cylinder([x, y + height - 0.035, z + reach - r], r * 0.9, 0.035, { segments: 16 });
}

export const kitchenElement: ElementDefinition = {
  kind: "kitchen",
  label: "Kitchen wall",
  group: "Kitchen and bath",
  mount: "wall",
  params: [
    length("width", "Width", feet(13), 0.9, 10),
    choice("uppers", "Above the counter", 1, [
      { value: 0, label: "Nothing" },
      { value: 1, label: "Wall cabinets" },
      { value: 2, label: "Open shelves" },
    ]),
    length("upperHeight", "Cabinet height", inches(36), 0.4, 1.6),
    toggle("sink", "Sink", true),
    toggle("cooktop", "Cooktop", true),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinets", uses: ["cabinet"], default: "oak-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "splash", label: "Backsplash", uses: ["wall", "counter"], default: "marble-white" },
    { key: "metal", label: "Hardware", uses: ["metal"], default: "metal-brass" },
  ],
  size: (p) => ({ width: p.width, height: p.uppers === 1 ? 1.42 + p.upperHeight : 2, depth: 0.65 }),
  build(b) {
    const w = b.p("width");
    const x = w / 2;
    const upperBottom = 1.42;
    const uppers = b.p("uppers");
    const cabinet = b.part("carcass", "cabinet", { cellSize: 0.12 });
    cabinet.box([-x + 0.01, 0, 0.01], [x - 0.01, TOE_HEIGHT, 0.54], { step: 0.15, skip: ["-y", "-z", "+y"] });
    cabinet.box([-x, TOE_HEIGHT, 0], [x, COUNTER_HEIGHT - 0.04, 0.598], { step: 0.12, skip: ["-z", "+z", "+y"] });
    const fronts = cabinetFronts(b.part("fronts", "cabinet", { cellSize: 0.12 }), -x, x, TOE_HEIGHT, COUNTER_HEIGHT - 0.042, 0.6, 0.52, (i) => (i % 3 === 1 ? 3 : 1));
    pulls(b, fronts, 0.602, false);
    const sink = b.p("sink") && w > 1.4 ? { x: w > 2.4 ? -w * 0.18 : 0, w: 0.72, d: 0.4 } : null;
    counterWithSink(b, -x, x, COUNTER_HEIGHT - 0.04, COUNTER_HEIGHT, 0, 0.65, sink);
    if (b.p("cooktop") && w > 2.4) {
      const cx = w * 0.22;
      b.part("cooktop", "screen-off", { cellSize: 0.2 }).box([cx - 0.38, COUNTER_HEIGHT, 0.09], [cx + 0.38, COUNTER_HEIGHT + 0.005, 0.6], { step: 0.1, bevel: 0.002 });
    }
    const splashTop = uppers === 1 ? upperBottom : Math.min(2.1, b.room.height - 0.02);
    b.part("splash", "splash", { cellSize: 0.12 }).quad([-x, COUNTER_HEIGHT, 0.01], [w, 0, 0], [0, splashTop - COUNTER_HEIGHT, 0], { step: 0.035 });

    if (uppers === 1) {
      const height = Math.min(b.p("upperHeight"), b.room.height - upperBottom);
      const top = upperBottom + height;
      const upper = b.part("uppers", "cabinet", { cellSize: 0.12 });
      upper.box([-x, upperBottom + 0.018, 0], [x, top, 0.34], { step: 0.07, skip: ["-z", "+z"] });
      pulls(b, cabinetFronts(b.part("upper-fronts", "cabinet", { cellSize: 0.12 }), -x, x, upperBottom, top, 0.341, 0.48), 0.343, true);
      b.slot("under-cabinet", "under-cabinet", "Under the wall cabinets", [-x + 0.02, upperBottom + 0.018 - LENS, 0.3], [x - 0.02, upperBottom + 0.018 - LENS, 0.3], [0, -1, -0.25]);
      if (b.room.height - top > 0.12) {
        b.slot("above-cabinet", "cove", "Above the wall cabinets, uplight", [-x + 0.02, top + LENS, 0.17], [x - 0.02, top + LENS, 0.17], [0, 1, 0]);
      }
    } else if (uppers === 2) {
      [1.42, 1.82].forEach((y, index) => {
        b.part("shelves", "cabinet", { cellSize: 0.12 }).box([-x, y, 0.01], [x, y + 0.045, 0.29], { step: 0.045, bevel: 0.002, grain: "x" });
        b.slot(`shelf-${index + 1}`, "shelf", `Under shelf ${index + 1}`, [-x + 0.02, y - LENS, 0.25], [x - 0.02, y - LENS, 0.25], [0, -1, -0.3]);
      });
    }
    b.slot("toe", "toe-kick", "Toe-kick", [-x + 0.03, TOE_HEIGHT - LENS, 0.575], [x - 0.03, TOE_HEIGHT - LENS, 0.575], [0, -1, 0.3]);
    b.slot("nosing", "counter", "Under the counter edge", [-x + 0.02, COUNTER_HEIGHT - 0.04 - LENS * 0.6, 0.637], [x - 0.02, COUNTER_HEIGHT - 0.04 - LENS * 0.6, 0.637], [0, -1, 0]);
  },
};

export const islandElement: ElementDefinition = {
  kind: "island",
  label: "Kitchen island",
  group: "Kitchen and bath",
  mount: "floor",
  params: [
    length("width", "Length", feet(9), 1, 6),
    length("depth", "Depth", inches(42), 0.6, 2),
    length("overhang", "Seating overhang", 0.32, 0, 0.45),
    toggle("waterfall", "Waterfall ends", true),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinets", uses: ["cabinet"], default: "walnut-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "metal", label: "Hardware", uses: ["metal"], default: "metal-brass" },
  ],
  size: (p) => ({ width: p.width, height: COUNTER_HEIGHT, depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const d = b.p("depth");
    const over = Math.min(b.p("overhang"), d - 0.4);
    const x = w / 2;
    const z = d / 2;
    const slab = 0.05;
    const top = COUNTER_HEIGHT;
    const ends = b.p("waterfall") ? slab : 0.02;
    const inner = x - ends;
    const back = -z + over;
    const cabinet = b.part("carcass", "cabinet", { cellSize: 0.12 });
    cabinet.box([-inner + 0.06, 0, back + 0.07], [inner - 0.06, TOE_HEIGHT, z - 0.08], { step: 0.15, skip: ["-y", "+y"] });
    cabinet.box([-inner, TOE_HEIGHT, back], [inner, top - slab, z - 0.04], { step: 0.07, skip: ["+z", "+y"], grain: "y" });
    pulls(b, cabinetFronts(b.part("fronts", "cabinet", { cellSize: 0.12 }), -inner, inner, TOE_HEIGHT, top - slab - 0.002, z - 0.04, 0.52, (i) => (i % 2 === 0 ? 3 : 1)), z - 0.038, false);
    const counter = b.part("counter", "counter", { cellSize: 0.12 });
    counter.box([-x, top - slab, -z], [x, top, z], { step: 0.05, bevel: 0.003, grain: "x" });
    if (b.p("waterfall")) {
      counter.box([-x, 0, -z], [-x + slab, top - slab, z], { step: 0.07, skip: ["+y", "-y"], grain: "y" });
      counter.box([x - slab, 0, -z], [x, top - slab, z], { step: 0.07, skip: ["+y", "-y"], grain: "y" });
    }
    const y = TOE_HEIGHT - LENS;
    const down: Vec3 = [0, -1, 0];
    b.slot("toe-front", "toe-kick", "Toe-kick, working side", [-inner + 0.03, y, z - 0.06], [inner - 0.03, y, z - 0.06], down);
    b.slot("toe-back", "toe-kick", "Toe-kick, seating side", [inner - 0.03, y, back + 0.035], [-inner + 0.03, y, back + 0.035], down);
    if (over > 0.1) {
      b.slot("overhang", "counter", "Under the seating overhang", [inner - 0.02, top - slab - LENS, -z + 0.06], [-inner + 0.02, top - slab - LENS, -z + 0.06], [0, -1, 0.5]);
    }
  },
};

export const vanityElement: ElementDefinition = {
  kind: "vanity",
  label: "Vanity and mirror",
  group: "Kitchen and bath",
  mount: "wall",
  params: [
    length("width", "Width", feet(6), 0.6, 4),
    count("basins", "Basins", 2, 1, 3),
    toggle("floating", "Floating", true),
    length("mirrorHeight", "Mirror height", inches(42), 0.4, 2),
    length("mirrorWidth", "Mirror width", inches(66), 0.4, 4),
  ],
  finishes: [
    { key: "cabinet", label: "Cabinet", uses: ["cabinet"], default: "walnut-veneer" },
    { key: "counter", label: "Counter", uses: ["counter"], default: "marble-white" },
    { key: "metal", label: "Fittings", uses: ["metal"], default: "metal-nickel" },
  ],
  size: (p) => ({ width: Math.max(p.width, p.mirrorWidth), height: 1.08 + p.mirrorHeight, depth: 0.54 }),
  build(b) {
    const w = b.p("width");
    const x = w / 2;
    const bottom = b.p("floating") ? 0.3 : 0.08;
    const top = 0.86;
    const d = 0.54;
    const body = b.part("cabinet", "cabinet", { cellSize: 0.1 });
    if (!b.p("floating")) body.box([-x + 0.02, 0, 0.01], [x - 0.02, 0.08, d - 0.08], { step: 0.15, skip: ["-y", "-z", "+y"] });
    body.box([-x, bottom, 0], [x, top - 0.032, d - 0.042], { step: 0.07, skip: ["-z", "+z"] });
    const fronts = cabinetFronts(b.part("fronts", "cabinet", { cellSize: 0.1 }), -x, x, bottom, top - 0.034, d - 0.04, 0.6, () => 2);
    pulls(b, fronts, d - 0.038, false);
    b.part("counter", "counter", { cellSize: 0.1 }).box([-x - 0.004, top - 0.03, 0], [x + 0.004, top, d], { step: 0.05, bevel: 0.002, grain: "x" });

    const basins = Math.min(b.p("basins"), Math.max(1, Math.floor(w / 0.6)));
    for (let i = 0; i < basins; i += 1) {
      const cx = -x + (w * (i + 0.5)) / basins;
      const r = 0.2;
      b.part("basins", "porcelain", { cellSize: 0.12 }).lathe([cx, top, 0.27], [
        [r * 0.62, 0],
        [r * 0.86, 0.03],
        [r, 0.115],
        [r * 0.985, 0.12],
        [r * 0.95, 0.115],
        [r * 0.8, 0.045],
        [r * 0.5, 0.022],
        [0.001, 0.018],
      ], 40);
      faucet(b, cx, top, 0.045, 0.22, 0.14);
    }

    const mw = b.p("mirrorWidth") / 2;
    const m0 = 1.08;
    const m1 = Math.min(m0 + b.p("mirrorHeight"), b.room.height - 0.05);
    // Mirror held off the wall by a smaller backing, which carries the halo light.
    b.part("mirror-back", "metal", { cellSize: 0.2 }).box([-mw + 0.05, m0 + 0.05, 0], [mw - 0.05, m1 - 0.05, 0.03], { step: 0.12, skip: ["-z"] });
    b.part("mirror", "mirror", { cellSize: 0.2 }).box([-mw, m0, 0.03], [mw, m1, 0.037], { step: 0.12 });
    b.pane("mirror", "mirror", -mw, mw, m0, m1, 0.0385);
    const z = 0.017;
    const e = 0.05 - LENS;
    b.slot("mirror-top", "mirror", "Mirror halo, top", [-mw + 0.06, m1 - e, z], [mw - 0.06, m1 - e, z], [0, 1, 0]);
    b.slot("mirror-bottom", "mirror", "Mirror halo, bottom", [mw - 0.06, m0 + e, z], [-mw + 0.06, m0 + e, z], [0, -1, 0]);
    b.slot("mirror-left", "mirror", "Mirror halo, left", [-mw + e, m0 + 0.06, z], [-mw + e, m1 - 0.06, z], [-1, 0, 0]);
    b.slot("mirror-right", "mirror", "Mirror halo, right", [mw - e, m1 - 0.06, z], [mw - e, m0 + 0.06, z], [1, 0, 0]);
    if (b.p("floating")) {
      b.slot("under", "toe-kick", "Under the vanity", [-x + 0.03, bottom - LENS, 0.26], [x - 0.03, bottom - LENS, 0.26], [0, -1, 0]);
    }
  },
};
