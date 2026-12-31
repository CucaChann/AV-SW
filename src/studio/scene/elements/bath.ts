/** Vanities, tubs and glass screens. */
import { feet, inches } from "../../model/units";
import { count, LENS, length, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { cabinetFronts, pulls } from "./cabinetry";

function faucet(b: ElementBuilder, x: number, y: number, z: number, height: number, reach: number) {
  const metal = b.part("faucet", "metal", { cellSize: 0.3, occludes: false });
  const r = 0.011;
  metal.cylinder([x, y, z], 0.022, 0.012, { segments: 20 });
  metal.cylinder([x, y, z], r, height, { segments: 16 });
  metal.box([x - r, y + height - r, z - r], [x + r, y + height + r, z + reach], { step: 0.2, bevel: 0.007 });
  metal.cylinder([x, y + height - 0.035, z + reach - r], r * 0.9, 0.035, { segments: 16 });
}

const vanityElement: ElementDefinition = {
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
    body.box([-x, bottom, 0], [x, top - 0.032, d - 0.042], { step: 0.07, skip: ["-z"] });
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

const tubElement: ElementDefinition = {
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

const glassScreenElement: ElementDefinition = {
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

export const BATH: readonly ElementDefinition[] = [vanityElement, tubElement, glassScreenElement];
