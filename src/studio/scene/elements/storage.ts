/** Bookcases, niches, shelves and closets. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { band, compartmentWalls, LIP, mirrored, panel, places, shelfBoard, SOFT, stile, type Board } from "./boards";
import { choice, count, LENS, length, seededRandom, toggle, type ElementBuilder, type ElementDefinition } from "./builder";
import { cabinetFronts, pulls } from "./cabinetry";
import { fillBath, fillShelves, topOfDrawers, type Compartment } from "./decor";
import { reveal } from "./openings";
import { dark } from "./ornaments";
import { bag, hang, LONG, LOWER, pile, rail, shoes, SHORT, storageBoxes } from "./wardrobe";

/** Face of the back panel: 3/4" off the wall, in front of the room's baseboard. */
const BACK = 0.019;
/** Shelf light sits behind the front edge and leans back onto the shelf. */
const SHELF_AIM: Vec3 = [0, -1, -0.45];
/** Where a case meets the wall it steps back this much, for a fine line of shadow. */
const SCRIBE = 0.01;
/** Doors open from a groove under the counter: no pulls. */
const GROOVE = 0.013;
/** Least height from one shelf to the next. */
const SHELF_STEP = 0.1;
/** Least height of a bookcase above its cabinet. */
const ABOVE_CABINET = 0.3;

/** As many of the shelves that were asked for as fit. */
const shelvesIn = (height: number, wanted: number) => Math.min(wanted, Math.floor(height / SHELF_STEP + 1e-6) - 1);

const NICHE_DECOR = [
  { value: 0, label: "Empty" },
  { value: 1, label: "Shelf styling" },
  { value: 2, label: "Bath" },
];

const nicheElement: ElementDefinition = {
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
    choice("decor", "Styled", 1, NICHE_DECOR),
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
    const shelves = shelvesIn(h, b.p("shelves"));
    const x = w / 2;
    b.recess(-x, x, 0, h);
    const inside = b.part("inside", "interior", { cellSize: 0.08 });
    reveal(inside, w, h, depth, 0.035);
    inside.quad([-x, 0, -depth], [w, 0, 0], [0, h, 0], { step: 0.03 });
    nicheEdge(inside, x, h);

    const z = -0.028;
    b.slot("top", "niche", "Niche top", [-x + 0.01, h - LENS, z], [x - 0.01, h - LENS, z], SHELF_AIM);
    const board = 0.024;
    const front = -0.012;
    const rows: Compartment[][] = [];
    let below = 0;
    for (let i = 0; i < shelves; i += 1) {
      const y = (h * (i + 1)) / (shelves + 1);
      shelfBoard(b.part("shelves", "shelf", { cellSize: 0.08 }), { x0: -x, x1: x, y0: y - board / 2, y1: y + board / 2, z0: -depth + 0.001, z1: front }, { lip: true, step: 0.05, uv: [i * 0.37, i * 0.61] });
      const under = y - board / 2 - LENS;
      b.slot(`shelf-${i + 1}`, "niche", `Niche shelf ${i + 1}`, [-x + 0.01, under, z - 0.006], [x - 0.01, under, z - 0.006], SHELF_AIM);
      rows.push([{ x0: -x + LENS + 0.002, x1: x - LENS - 0.002, y: below, height: under - below, z0: -depth, z1: front }]);
      below = y + board / 2;
    }
    rows.push([{ x0: -x + LENS + 0.002, x1: x - LENS - 0.002, y: below, height: h - LENS - below, z0: -depth, z1: front }]);
    if (b.p("decor") === 1) fillShelves(b, rows, b.finish("shelf"));
    if (b.p("decor") === 2) fillBath(b, rows);
    b.slot("bottom", "niche", "Niche bottom, uplight", [-x + 0.01, LENS, z], [x - 0.01, LENS, z], [0, 1, -0.45]);
    b.slot("left", "niche", "Niche left side", [-x + LENS, 0.02, z], [-x + LENS, h - 0.02, z], [1, 0, -0.45]);
    b.slot("right", "niche", "Niche right side", [x - LENS, 0.02, z], [x - LENS, h - 0.02, z], [-1, 0, -0.45]);
  },
};

/** Narrow edge at the top and the sides that hides the lights behind it. None at the bottom, where water has to run out. */
function nicheEdge(m: ReturnType<ElementBuilder["part"]>, x: number, h: number) {
  // The inside faces stick out of the wall a little. Uncovered, their edge would shine as a thin line around the niche.
  const [z, over] = [0.0034, 0.0005];
  const [side, top] = [x + over, h + over];
  const up = places(top, 0.12);
  const out = [0, z - SOFT - 0.0002];
  for (const [low, high] of [[-side, -x + LENS], [x - LENS, side]]) {
    stile(m, low, high, 0, top, z, LIP.thick, [low, 0]);
    panel(m, [high, 0, z - LIP.thick], [-1, 0, 0], [0, 1, 0], [0, high - low], up);
    panel(m, [low, 0, 0.0002], [1, 0, 0], [0, 0, 1], [0, high - low], out);
  }
  lightRail(m, -x + LENS, x - LENS, top, z);
  panel(m, [-side, top, z - SOFT], [1, 0, 0], [0, 0, -1], places(side * 2, 0.3), out);
}

const bookcaseElement: ElementDefinition = {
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
    const base = b.p("base") > 0.1 ? Math.min(b.p("base"), h - ABOVE_CABINET) : 0;
    const x = w / 2;
    const t = 0.026;
    const body = b.part("body", "body", { cellSize: 0.1 });
    const back = b.part("back", "back", { cellSize: 0.1 });

    if (base > 0) baseCabinet(b, x, base, d + 0.08);
    const bottom = base > 0 ? base : 0.08;
    const shelves = shelvesIn(h - t - bottom, b.p("shelves"));
    if (base === 0) {
      body.box([-x + 0.01, 0, 0.01], [x - 0.01, 0.055, d - 0.04], { step: 0.12, skip: ["-y", "-z"] });
      shelfBoard(body, { x0: -x, x1: x, y0: 0.055, y1: bottom, z0: 0, z1: d }, { ends: true });
    }
    shelfBoard(body, { x0: -x, x1: x, y0: h - t, y1: h, z0: 0, z1: d }, { ends: true, step: 0.14, uv: [0.4, 0.2] });

    const front = d - 0.006;
    /** Left side of an upright. */
    const upright = (i: number) => -x + ((w - t) * i) / bays;
    for (let i = 0; i <= bays; i += 1) {
      stile(body, upright(i), upright(i) + t, bottom, h - t, d, d - front, [i * 0.31, 0]);
    }
    outerSides(b, body, x, bottom, h - t, front);

    const rows: Compartment[][] = Array.from({ length: shelves + 1 }, () => []);
    const z = d - 0.032;
    for (let bay = 0; bay < bays; bay += 1) {
      const [x0, x1] = [upright(bay) + t, upright(bay + 1)];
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
        const uv: [number, number] = [bay * 0.23 + i * 0.41, bay * 0.77 + i * 0.13];
        compartmentWalls(body, back, { x0, x1, y0: floor, y1: top, z0: BACK, z1: front }, 0.066, true, uv);
        rows[i].push({ x0, x1, y: floor, height: top - LIP.drop - floor, z0: BACK, z1: front });
        if (i === shelves) lightRail(body, x0, x1, top, front);
        else {
          shelfBoard(body, { x0, x1, y0: top, y1: top + t, z0: BACK, z1: front }, { lip: true, uv });
          floor = top + t;
        }
      }
    }
    if (b.p("decor")) fillShelves(b, rows, b.finish("body"), base > 0);
    b.slot("crown", "cove", "Above the bookcase, uplight", [-x + 0.02, h + LENS, d * 0.5], [x - 0.02, h + LENS, d * 0.5], [0, 1, 0]);
  },
};

/** Strip under the front edge of a board that hides the light behind it. */
function lightRail(m: ReturnType<ElementBuilder["part"]>, x0: number, x1: number, y: number, z: number) {
  const at = places(x1 - x0, 0.12);
  band(m, "x", x0, at, y - LIP.drop, y, z);
  panel(m, [x0, y - LIP.drop, z - LIP.thick], [1, 0, 0], [0, 0, 1], at, [0, LIP.thick - 0.0016], { turnGrain: true });
  panel(m, [x1, y - LIP.drop, z - LIP.thick], [-1, 0, 0], [0, 1, 0], at, [0, LIP.drop], { turnGrain: true });
}

/** Outer faces of a case, and the set-back strip where it meets the wall. */
function outerSides(b: ElementBuilder, m: ReturnType<ElementBuilder["part"]>, x: number, y0: number, y1: number, front: number) {
  const up = places(y1 - y0, 0.16);
  const deep = places(front - SCRIBE, 0.12);
  panel(m, [-x, y0, SCRIBE], [0, 0, 1], [0, 1, 0], deep, up);
  panel(m, [x, y0, front], [0, 0, -1], [0, 1, 0], mirrored(deep), up, { uv: [0.7, 0] });
  const gaps = dark(b);
  for (const side of [-1, 1]) {
    const [from, to] = [side * (x - 0.005), side * (x - 0.02)];
    gaps.box([Math.min(from, to), y0, 0], [Math.max(from, to), y1, SCRIBE + 0.002], { step: 0.5, bevel: 0, skip: ["-z", "-y", "+y", side < 0 ? "+x" : "-x"] });
    // Closes the case behind the strip.
    panel(m, [side * x, y0, SCRIBE], side < 0 ? [1, 0, 0] : [-1, 0, 0], [0, 1, 0], [0, 0.02], [0, y1 - y0]);
  }
}

/** Closed cabinet with a counter; its doors open from a groove under it. */
function baseCabinet(b: ElementBuilder, x: number, high: number, front: number) {
  const body = b.part("body", "body");
  const toe = 0.075;
  const counter = high - 0.03;
  const face = front - 0.004;
  body.box([-x + 0.01, 0, 0.01], [x - 0.01, toe, front - 0.07], { step: 0.12, skip: ["-y", "-z", "+y"] });
  body.box([-x, toe, 0], [x, counter, face - 0.0215], { step: 0.14, skip: ["-z", "+y", "+z"] });
  shelfBoard(body, { x0: -x, x1: x, y0: counter, y1: high, z0: 0, z1: front }, { ends: true, under: 0.4, uv: [0.15, 0.5] });
  cabinetFronts(body, -x, x, toe, counter - GROOVE, face - 0.02, 0.5);
  // What shows in the gaps between the doors is dark, as inside a closed cabinet.
  dark(b).quad([-x + 0.0006, toe + 0.0005, face - 0.0212], [x * 2 - 0.0012, 0, 0], [0, counter - toe - 0.0008, 0], { step: 0.4 });
  b.slot("toe", "toe-kick", "Toe-kick", [-x + 0.03, toe - LENS, front - 0.05], [x - 0.03, toe - LENS, front - 0.05], [0, -1, 0.35]);
}

const floatingShelvesElement: ElementDefinition = {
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
    const shelves = b.p("count");
    const rows: Compartment[][] = [];
    for (let i = 0; i < shelves; i += 1) {
      const y = i * b.p("spacing");
      shelfBoard(b.part("shelves", "body", { cellSize: 0.1 }), { x0: -x, x1: x, y0: y, y1: y + t, z0: 0, z1: d }, { ends: true, step: 0.05, under: 0.08, uv: [i * 0.33, i * 0.57] });
      b.slot(
        `shelf-${i + 1}`,
        "shelf",
        `Under shelf ${i + 1}`,
        [-x + 0.02, y - LENS, d - 0.045],
        [x - 0.02, y - LENS, d - 0.045],
        SHELF_AIM,
      );
      // Nothing holds a row of books at the open ends, so things stay clear of them.
      const height = i === shelves - 1 ? 0.3 : Math.min(0.42, b.p("spacing") - t - LENS);
      const half = Math.max(1, Math.round(w / 0.9));
      rows.push(Array.from({ length: half }, (_, k) => ({ x0: -x + (w * k) / half + 0.035, x1: -x + (w * (k + 1)) / half - 0.035, y: y + t, height, z0: 0.006, z1: d, open: true })));
    }
    if (b.p("decor")) fillShelves(b, rows, b.finish("body"));
  },
};

const closetElement: ElementDefinition = {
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
    const styled = b.p("decor") > 0;
    const x = w / 2;
    const t = 0.028;
    const body = b.part("body", "body", { cellSize: 0.12 });
    const random = seededRandom(b.element.id);
    const z = d - 0.03;
    const low = 0.07 + t;
    const high = h - t;
    const front = d - 0.009;
    // Near the front, with room for their heels.
    const forShoes = Math.max(0.17, Math.min(d * 0.62, d - 0.2));
    body.box([-x + 0.01, 0, 0.01], [x - 0.01, 0.07, d - 0.05], { step: 0.15, skip: ["-y", "-z"] });
    shelfBoard(body, { x0: -x, x1: x, y0: 0.07, y1: low, z0: 0, z1: d }, { ends: true, step: 0.09, under: 0.4 });
    shelfBoard(body, { x0: -x, x1: x, y0: high, y1: h, z0: 0, z1: d }, { ends: true, step: 0.2, under: 0.12, uv: [0.4, 0.3] });

    const upright = (i: number) => -x + ((w - t) * i) / bays;
    for (let i = 0; i <= bays; i += 1) faceFrame(body, upright(i), upright(i) + t, low, high, d, front, [i * 0.31, 0], i > 0, i < bays);
    outerSides(b, body, x, low, high, front);

    for (let bay = 0; bay < bays; bay += 1) {
      const [x0, x1] = [upright(bay) + t, upright(bay + 1)];
      const label = `Bay ${bay + 1}`;
      b.slot(`bay${bay + 1}-left`, "closet", `${label}, left stile`, [x0 + LENS, low + 0.02, z], [x0 + LENS, high - 0.02, z], [1, 0, -0.75]);
      b.slot(`bay${bay + 1}-right`, "closet", `${label}, right stile`, [x1 - LENS, low + 0.02, z], [x1 - LENS, high - 0.02, z], [-1, 0, -0.75]);

      const uv: [number, number] = [bay * 0.43, bay * 0.19];
      const field = (y0: number, y1: number): Board => ({ x0, x1, y0, y1, z0: BACK, z1: front });
      const walls = (y0: number, y1: number) => compartmentWalls(body, body, field(y0, y1), 0.095, false, uv);
      const shelf = (y: number, key: string) => {
        shelfBoard(body, field(y, y + t), { lip: true, step: 0.09, under: 0.14, uv: [uv[0] + y, uv[1]] });
        b.slot(`bay${bay + 1}-${key}`, "closet", `${label}, under shelf`, [x0 + 0.006, y - LENS, z - 0.01], [x1 - 0.006, y - LENS, z - 0.01], SHELF_AIM);
      };
      const topShelf = high - 0.34;
      shelf(topShelf, "top-shelf");
      walls(topShelf + t, high);
      if (styled) topOfCloset(b, random, field(topShelf + t, high), bay);
      const inner = { x0: x0 + LENS, x1: x1 - LENS };
      switch (bay % 3) {
        case 0: {
          walls(low, topShelf);
          rail(b, x0, x1, topShelf - 0.07, d / 2);
          if (!styled) break;
          hang(b, random, LONG[Math.floor(bay / 3) % LONG.length], x0, x1, topShelf - 0.07, d / 2, Math.min(1.35, topShelf - low - 0.32), d);
          shoes(b, random, inner.x0, inner.x1, low, forShoes, 0.92);
          break;
        }
        case 1: {
          const drawersTop = low + 0.86;
          const middle = (drawersTop + t + topShelf) / 2;
          drawers(b, x0, x1, low, drawersTop, d);
          shelfBoard(body, field(drawersTop, drawersTop + t), { step: 0.09, under: 0.5, uv });
          shelf(middle, "mid-shelf");
          walls(drawersTop + t, middle);
          walls(middle + t, topShelf);
          if (styled) {
            topOfDrawers(b, { ...inner, y: drawersTop + t, height: middle - LENS - drawersTop - t, z0: BACK, z1: front });
            knitwear(b, random, { ...field(middle + t, topShelf), ...inner });
          }
          break;
        }
        default: {
          const middle = (low + topShelf) / 2;
          walls(middle + t, topShelf);
          walls(low, middle);
          shelf(middle, "mid-shelf");
          for (const [y, floor] of [[topShelf - 0.07, middle + t], [middle - 0.07, low]]) rail(b, x0, x1, y, d / 2);
          if (!styled) break;
          hang(b, random, SHORT[Math.floor(bay / 3) % SHORT.length], x0, x1, topShelf - 0.07, d / 2, topShelf - 0.07 - middle - t, d);
          hang(b, random, LOWER[Math.floor(bay / 3) % LOWER.length], x0, x1, middle - 0.07, d / 2, middle - 0.07 - low, d);
          if (middle - low > 0.85) shoes(b, random, inner.x0, inner.x1, low, forShoes, 0.7);
        }
      }
    }
  },
};

/** Front of an upright, wider than the upright itself where it hides the light beside it. */
function faceFrame(m: ReturnType<ElementBuilder["part"]>, x0: number, x1: number, y0: number, y1: number, d: number, front: number, uv: [number, number], left: boolean, right: boolean) {
  const [low, high] = [left ? x0 - LIP.drop : x0, right ? x1 + LIP.drop : x1];
  stile(m, low, high, y0, y1, d, d - front, uv);
  const up = places(y1 - y0, 0.3);
  if (left) panel(m, [x0, y0, front], [-1, 0, 0], [0, 1, 0], [0, LIP.drop], up, { uv });
  if (right) panel(m, [high, y0, front], [-1, 0, 0], [0, 1, 0], [0, LIP.drop], up, { uv });
}

/** Drawers set back behind the lights at the sides, so these wash over them. */
function drawers(b: ElementBuilder, x0: number, x1: number, y0: number, y1: number, d: number) {
  const face = d - 0.062;
  const body = b.part("body", "body");
  const fronts = cabinetFronts(body, x0 + 0.001, x1 - 0.001, y0, y1, face - 0.02, 3, () => 4);
  pulls(b, fronts, face - 0.02, false);
  dark(b).quad([x0, y0, face - 0.0212], [x1 - x0, 0, 0], [0, y1 - y0, 0], { step: 0.4 });
  // The sides of the bay in front of the drawers.
  const up = places(y1 - y0, 0.095);
  const front = d - 0.009;
  const deep = [0, (front - face + 0.02) / 2, front - face + 0.02];
  panel(body, [x0, y0, front], [0, 0, -1], [0, 1, 0], deep, up);
  panel(body, [x1, y0, face - 0.02], [0, 0, 1], [0, 1, 0], deep, up);
}

/** Boxes for the seasons, a bag, or blankets on the highest shelf. */
function topOfCloset(b: ElementBuilder, random: () => number, { x0, x1, y0, y1, z0, z1 }: Board, bay: number) {
  const wide = x1 - x0;
  const deep = z1 - z0;
  const room = y1 - y0 - 0.03;
  const z = (z0 + z1) / 2 + 0.02;
  if (wide < 0.34 || room < 0.12) return;
  const middle = (x0 + x1) / 2;
  const box: Vec3 = [Math.min(0.34, wide * 0.42), Math.min(0.19, room), Math.min(0.32, deep - 0.1)];
  switch (bay % 4) {
    case 0:
      storageBoxes(b, wide > 0.7 ? [middle - box[0] * 0.53, middle + box[0] * 0.53] : [middle], y0, z, box, "linen-natural");
      break;
    case 1:
      pile(b, random, [wide > 0.6 ? x0 + wide * 0.32 : middle, y0, z], ["garment-mid", "garment-light", "garment-camel"], [Math.min(0.4, wide * 0.5), Math.min(0.3, deep - 0.1)], room);
      if (wide > 0.8) storageBoxes(b, [x0 + wide * 0.76], y0, z, [0.24, Math.min(0.14, room), Math.min(0.28, deep - 0.1)], "linen-natural");
      break;
    case 2: {
      const carried = Math.min(0.34, wide * 0.44);
      if (room > 0.26) bag(b, [x0 + 0.07 + carried / 2, y0, z], carried, Math.min(0.19, room * 0.68), 0.13, 8);
      const beside = Math.min(box[0], wide - carried - 0.2);
      if (beside > 0.2) storageBoxes(b, [x1 - 0.06 - beside / 2], y0, z, [beside, box[1], box[2]], "linen-natural");
      break;
    }
    default:
      storageBoxes(b, [middle], y0, z, [Math.min(0.44, wide * 0.6), box[1], box[2]], "linen-natural");
  }
}

/** Two or three stacks of sweaters with air between them. */
function knitwear(b: ElementBuilder, random: () => number, { x0, x1, y0, y1, z0, z1 }: Board) {
  const wide = x1 - x0;
  const stacks: string[][] = [
    ["garment-dark", "garment-mid", "garment-camel", "garment-light"],
    ["garment-light", "garment-light", "garment-blue"],
    ["garment-camel", "garment-mid", "garment-mid", "garment-dark"],
  ];
  const count = Math.max(1, Math.min(3, Math.floor(wide / 0.29)));
  const first = Math.floor(random() * stacks.length);
  const size: [number, number] = [Math.min(0.26, wide - 0.06), Math.min(0.33, z1 - z0 - 0.06)];
  for (let i = 0; i < count; i += 1) {
    pile(b, random, [x0 + (wide * (i + 0.5)) / count, y0, z1 - size[1] / 2 - 0.045], stacks[(first + i) % stacks.length], size, Math.min(0.24, y1 - y0 - LENS - 0.05));
  }
}

export const MILLWORK: readonly ElementDefinition[] = [bookcaseElement, nicheElement, floatingShelvesElement, closetElement];
