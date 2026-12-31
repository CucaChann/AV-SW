import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import type { MeshBuilder } from "../meshBuilder";
import { count, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { fillCompartment } from "./decor";
import { reveal } from "./openings";

/** Lens height below the surface a strip is mounted under. */
const LENS = 0.012;
/** Face of the back panel: 3/4" off the wall, in front of the room's baseboard. */
const BACK = 0.019;
/** Shelf light sits behind the front edge and leans back onto the shelf. */
const SHELF_AIM: Vec3 = [0, -1, -0.45];

export const nicheElement: ElementDefinition = {
  kind: "niche",
  label: "Niche",
  group: "Millwork",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(36),
  params: [
    length("width", "Width", inches(42), 0.25, 4),
    length("height", "Height", feet(5), 0.25, 3),
    length("depth", "Depth", 0.3, 0.1, 0.6),
    count("shelves", "Shelves", 2, 0, 8),
    toggle("decor", "Styled", true),
  ],
  finishes: [
    { key: "interior", label: "Inside", uses: ["wall", "cabinet", "counter"], default: "plaster-limewash" },
    { key: "shelf", label: "Shelves", uses: ["cabinet", "counter"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.02 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const depth = b.p("depth");
    const shelves = b.p("shelves");
    const x = w / 2;
    b.opening(-x, x, 0, h, false);
    const inside = b.part("inside", "interior", { cellSize: 0.08 });
    reveal(inside, w, h, depth, 0.035);
    inside.quad([-x, 0, -depth], [w, 0, 0], [0, h, 0], { step: 0.03 });

    const z = -0.028;
    b.slot("top", "niche", "Niche top", [-x + 0.01, h - LENS, z], [x - 0.01, h - LENS, z], SHELF_AIM);
    const random = seededRandom(b.element.id);
    const board = 0.024;
    let below = 0;
    for (let i = 0; i < shelves; i += 1) {
      const y = (h * (i + 1)) / (shelves + 1);
      b.part("shelves", "shelf", { cellSize: 0.08 }).box([-x, y - board / 2, -depth + 0.002], [x, y + board / 2, -0.012], {
        step: 0.035,
        skip: ["-z", "-x", "+x"],
      });
      const under = y - board / 2 - LENS;
      b.slot(`shelf-${i + 1}`, "niche", `Niche shelf ${i + 1}`, [-x + 0.01, under, z - 0.006], [x - 0.01, under, z - 0.006], SHELF_AIM);
      if (b.p("decor")) compartment(b, random, -x, x, below, y - board / 2, -depth, -0.012);
      below = y + board / 2;
    }
    if (b.p("decor")) compartment(b, random, -x, x, below, h, -depth, -0.012);
    b.slot("bottom", "niche", "Niche bottom, uplight", [-x + 0.01, LENS, z], [x - 0.01, LENS, z], [0, 1, -0.45]);
    b.slot("left", "niche", "Niche left side", [-x + LENS, 0.02, z], [-x + LENS, h - 0.02, z], [1, 0, -0.45]);
    b.slot("right", "niche", "Niche right side", [x - LENS, 0.02, z], [x - LENS, h - 0.02, z], [-1, 0, -0.45]);
  },
};

function compartment(b: ElementBuilder, random: () => number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  fillCompartment(b, random, { x0: x0 + 0.03, x1: x1 - 0.03, y: y0, height: y1 - y0, z0, z1 });
}

/** Row of flat cabinet fronts between x0 and x1, about `target` wide each. */
export function cabinetFronts(
  builder: MeshBuilder,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z: number,
  target: number,
  /** Splits a front into this many drawers. */
  drawers: (index: number) => number = () => 1,
): Array<{ x0: number; x1: number; y0: number; y1: number }> {
  const total = x1 - x0;
  const columns = Math.max(1, Math.round(total / target));
  const gap = 0.0016;
  const fronts: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  for (let i = 0; i < columns; i += 1) {
    const from = x0 + (total * i) / columns;
    const to = x0 + (total * (i + 1)) / columns;
    const rows = drawers(i);
    for (let j = 0; j < rows; j += 1) {
      const low = y0 + ((y1 - y0) * j) / rows;
      const high = y0 + ((y1 - y0) * (j + 1)) / rows;
      const front = { x0: from + gap, x1: to - gap, y0: low + gap, y1: high - gap };
      builder.box([front.x0, front.y0, z], [front.x1, front.y1, z + 0.02], { step: 0.07, bevel: 0.0016, grain: "y" });
      fronts.push(front);
    }
  }
  return fronts;
}

export const bookcaseElement: ElementDefinition = {
  kind: "bookcase",
  label: "Bookcase",
  group: "Millwork",
  mount: "wall",
  params: [
    length("width", "Width", feet(9), 0.5, 7),
    length("height", "Height", feet(8), 0.8, 3.6),
    length("depth", "Shelf depth", inches(14), 0.2, 0.7),
    count("bays", "Bays", 3, 1, 10),
    count("shelves", "Shelves", 4, 1, 9),
    length("base", "Cabinet height", 0.6, 0, 1),
    toggle("decor", "Styled", true),
  ],
  finishes: [
    { key: "body", label: "Millwork", uses: ["cabinet"], default: "walnut-veneer" },
    { key: "back", label: "Back panel", uses: ["cabinet", "wall"], default: "walnut-veneer" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: p.depth + (p.base > 0.1 ? 0.08 : 0) }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const d = b.p("depth");
    const bays = b.p("bays");
    const shelves = b.p("shelves");
    const base = b.p("base") > 0.1 ? b.p("base") : 0;
    const x = w / 2;
    const t = 0.026;
    const body = b.part("body", "body", { cellSize: 0.1 });
    const step = 0.05;

    if (base > 0) {
      const front = d + 0.08;
      const toe = 0.075;
      body.box([-x + 0.01, 0, 0.01], [x - 0.01, toe, front - 0.07], { step: 0.12, skip: ["-y", "-z", "+y"] });
      body.box([-x, toe, 0], [x, base - 0.03, front - 0.021], { step: 0.12, skip: ["-z", "+z", "+y"] });
      cabinetFronts(b.part("fronts", "body", { cellSize: 0.1 }), -x, x, toe, base - 0.032, front - 0.02, 0.5);
      body.box([-x, base - 0.03, 0], [x, base, front], { step, bevel: 0.002, grain: "x" });
      b.slot("toe", "toe-kick", "Toe-kick", [-x + 0.03, toe - LENS, front - 0.05], [x - 0.03, toe - LENS, front - 0.05], [0, -1, 0.35]);
    }
    const bottom = base > 0 ? base : 0.08;
    if (base === 0) {
      body.box([-x + 0.01, 0, 0.01], [x - 0.01, 0.055, d - 0.04], { step: 0.12, skip: ["-y", "-z"] });
      body.box([-x, 0.055, 0], [x, bottom, d], { step, grain: "x", skip: ["-z"] });
    }
    body.box([-x, h - t, 0], [x, h, d], { step, grain: "x", skip: ["-z"] });
    for (let i = 0; i <= bays; i += 1) {
      const cx = -x + t / 2 + ((w - t) * i) / bays;
      body.box([cx - t / 2, bottom, 0.004], [cx + t / 2, h - t, d], { step, grain: "y", skip: ["-z", "-y", "+y"] });
    }
    b.part("back", "back", { cellSize: 0.1 }).quad([-x + t, bottom, BACK], [w - t * 2, 0, 0], [0, h - t - bottom, 0], {
      step: 0.04,
      turnGrain: true,
    });

    const random = seededRandom(b.element.id);
    const z = d - 0.032;
    for (let bay = 0; bay < bays; bay += 1) {
      const x0 = -x + t + ((w - t) * bay) / bays;
      const x1 = -x + ((w - t) * (bay + 1)) / bays;
      let floor = bottom;
      for (let i = 0; i <= shelves; i += 1) {
        const top = i === shelves ? h - t : bottom + ((h - t - bottom) * (i + 1)) / (shelves + 1) - t / 2;
        const name = i === shelves ? "top" : `shelf ${i + 1}`;
        b.slot(
          `bay${bay + 1}-${i === shelves ? "top" : `shelf${i + 1}`}`,
          "shelf",
          `Bay ${bay + 1}, ${name}`,
          [x0 + 0.004, top - LENS, z],
          [x1 - 0.004, top - LENS, z],
          SHELF_AIM,
        );
        if (b.p("decor")) compartment(b, random, x0, x1, floor, top, BACK, d);
        if (i < shelves) {
          body.box([x0, top, BACK], [x1, top + t, d - 0.006], { step: 0.045, grain: "x", skip: ["-z", "-x", "+x"] });
          floor = top + t;
        }
      }
    }
    b.slot("crown", "cove", "Above the bookcase, uplight", [-x + 0.02, h + LENS, d * 0.5], [x - 0.02, h + LENS, d * 0.5], [0, 1, 0]);
  },
};

export const floatingShelvesElement: ElementDefinition = {
  kind: "floating-shelves",
  label: "Floating shelves",
  group: "Millwork",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(40),
  params: [
    length("width", "Width", feet(5), 0.3, 5),
    length("depth", "Depth", 0.28, 0.12, 0.6),
    count("count", "Shelves", 3, 1, 8),
    length("spacing", "Spacing", inches(16), 0.2, 0.8),
    length("thickness", "Thickness", 0.05, 0.02, 0.12),
    toggle("decor", "Styled", true),
  ],
  finishes: [{ key: "body", label: "Shelves", uses: ["cabinet", "counter"], default: "oak-veneer" }],
  size: (p) => ({ width: p.width, height: p.spacing * (p.count - 1) + p.thickness + 0.3, depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const d = b.p("depth");
    const t = b.p("thickness");
    const x = w / 2;
    const random = seededRandom(b.element.id);
    for (let i = 0; i < b.p("count"); i += 1) {
      const y = i * b.p("spacing");
      b.part("shelves", "body", { cellSize: 0.1 }).box([-x, y, 0], [x, y + t, d], { step: 0.04, bevel: 0.002, grain: "x" });
      b.slot(
        `shelf-${i + 1}`,
        "shelf",
        `Under shelf ${i + 1}`,
        [-x + 0.02, y - LENS, d - 0.045],
        [x - 0.02, y - LENS, d - 0.045],
        SHELF_AIM,
      );
      if (b.p("decor")) {
        const height = i === b.p("count") - 1 ? 0.45 : b.p("spacing") - t;
        const half = Math.max(1, Math.round(w / 0.8));
        for (let k = 0; k < half; k += 1) {
          compartment(b, random, -x + (w * k) / half, -x + (w * (k + 1)) / half, y + t, y + t + height, 0.01, d);
        }
      }
    }
  },
};

const GARMENTS = ["garment-light", "garment-mid", "garment-dark", "garment-mid", "garment-light"];

/** A row of clothes on a rail. */
function garments(b: ElementBuilder, random: () => number, x0: number, x1: number, rail: number, z: number, drop: number) {
  let x = x0 + 0.05;
  let color = Math.floor(random() * GARMENTS.length);
  while (x < x1 - 0.06) {
    const t = 0.026 + random() * 0.022;
    const tall = drop * (0.82 + random() * 0.18);
    const half = 0.2 + random() * 0.03;
    if (random() < 0.3) color = Math.floor(random() * GARMENTS.length);
    const finish = GARMENTS[color];
    const builder = b.part(`clothes-${finish}`, finish, { cellSize: 0.12 });
    const top = rail - 0.055;
    // Body, then two sloped shoulders so the row doesn't read as boxes.
    builder.box([x, top - tall, z - half + 0.012], [x + t, top - 0.07, z + half - 0.012], { step: 0.1, bevel: 0.009, grain: "y" });
    for (const side of [1, -1]) {
      const outer = z + side * (half - 0.012);
      const inner = z + side * 0.05;
      const slopeUp: Vec3 = [0, 0.055, inner - outer];
      if (side > 0) builder.quad([x, top - 0.07, outer], [t, 0, 0], slopeUp, { step: 0.1 });
      else builder.quad([x + t, top - 0.07, outer], [-t, 0, 0], slopeUp, { step: 0.1 });
    }
    x += t + 0.016 + random() * 0.012;
  }
}

export const closetElement: ElementDefinition = {
  kind: "closet",
  label: "Closet system",
  group: "Millwork",
  mount: "wall",
  params: [
    length("width", "Width", feet(10), 0.8, 9),
    length("height", "Height", feet(8), 1.8, 3.4),
    length("depth", "Depth", 0.6, 0.35, 0.8),
    count("bays", "Bays", 3, 1, 10),
    toggle("decor", "Styled", true),
  ],
  finishes: [
    { key: "body", label: "Millwork", uses: ["cabinet"], default: "oak-veneer" },
    { key: "metal", label: "Rails and pulls", uses: ["metal"], default: "metal-brass" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: p.depth }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const d = b.p("depth");
    const bays = b.p("bays");
    const x = w / 2;
    const t = 0.028;
    const body = b.part("body", "body", { cellSize: 0.12 });
    const step = 0.06;
    body.box([-x + 0.01, 0, 0.01], [x - 0.01, 0.07, d - 0.05], { step: 0.15, skip: ["-y", "-z"] });
    body.box([-x, 0.07, 0], [x, 0.07 + t, d], { step, grain: "x", skip: ["-z"] });
    body.box([-x, h - t, 0], [x, h, d], { step, grain: "x", skip: ["-z"] });
    b.part("back", "body", { cellSize: 0.12 }).quad([-x + t, 0.07 + t, BACK], [w - 2 * t, 0, 0], [0, h - 0.07 - 2 * t, 0], {
      step: 0.06,
      turnGrain: true,
    });
    const random = seededRandom(b.element.id);
    const z = d - 0.03;
    const low = 0.07 + t;
    const high = h - t;

    for (let bay = 0; bay <= bays; bay += 1) {
      const cx = -x + t / 2 + ((w - t) * bay) / bays;
      body.box([cx - t / 2, low, 0.004], [cx + t / 2, high, d], { step, grain: "y", skip: ["-z", "-y", "+y"] });
    }
    for (let bay = 0; bay < bays; bay += 1) {
      const x0 = -x + t + ((w - t) * bay) / bays;
      const x1 = -x + ((w - t) * (bay + 1)) / bays;
      const label = `Bay ${bay + 1}`;
      b.slot(`bay${bay + 1}-left`, "closet", `${label}, left stile`, [x0 + LENS, low + 0.02, z], [x0 + LENS, high - 0.02, z], [1, 0, -0.75]);
      b.slot(`bay${bay + 1}-right`, "closet", `${label}, right stile`, [x1 - LENS, low + 0.02, z], [x1 - LENS, high - 0.02, z], [-1, 0, -0.75]);

      const shelf = (y: number, key: string) => {
        body.box([x0, y, BACK], [x1, y + t, d - 0.008], { step, grain: "x", skip: ["-z", "-x", "+x"] });
        b.slot(`bay${bay + 1}-${key}`, "closet", `${label}, under shelf`, [x0 + 0.006, y - LENS, z - 0.01], [x1 - 0.006, y - LENS, z - 0.01], SHELF_AIM);
      };
      const rail = (y: number, drop: number) => {
        b.part("rails", "metal", { cellSize: 0.2 }).box([x0, y - 0.012, d / 2 - 0.009], [x1, y + 0.012, d / 2 + 0.009], { step: 0.2, bevel: 0.006 });
        if (b.p("decor")) garments(b, random, x0, x1, y, d / 2, drop);
      };
      const topShelf = high - 0.34;
      shelf(topShelf, "top-shelf");
      if (b.p("decor")) compartment(b, random, x0, x1, topShelf + t, high, BACK, d - 0.05);
      switch (bay % 3) {
        case 0:
          rail(topShelf - 0.07, Math.min(1.25, topShelf - low - 0.25));
          break;
        case 1: {
          const drawersTop = low + 0.86;
          const fronts = cabinetFronts(b.part("fronts", "body", { cellSize: 0.12 }), x0, x1, low, drawersTop, d - 0.022, 3, () => 4);
          for (const front of fronts) {
            const middle = (front.x0 + front.x1) / 2;
            b.part("rails", "metal", { cellSize: 0.2 }).box([middle - 0.09, front.y1 - 0.045, d - 0.002], [middle + 0.09, front.y1 - 0.033, d + 0.014], { step: 0.2 });
          }
          body.box([x0, drawersTop, BACK], [x1, drawersTop + t, d], { step, grain: "x", skip: ["-z", "-x", "+x"] });
          const middle = (drawersTop + t + topShelf) / 2;
          shelf(middle, "mid-shelf");
          if (b.p("decor")) {
            compartment(b, random, x0, x1, drawersTop + t, middle, BACK, d - 0.05);
            compartment(b, random, x0, x1, middle + t, topShelf, BACK, d - 0.05);
          }
          break;
        }
        default: {
          const middle = (low + topShelf) / 2;
          rail(topShelf - 0.07, topShelf - middle - 0.2);
          shelf(middle, "mid-shelf");
          rail(middle - 0.07, middle - low - 0.2);
        }
      }
    }
  },
};
