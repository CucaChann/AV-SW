/** Kitchens: cabinets along the best walls, and an island where people can walk around it. */
import type { Face } from "../../scene/shell";
import { clamp, hangDrapery, hangFree, plant } from "./dressing";
import { furnishDining } from "./dining";
import type { Tools } from "./palette";
import { model, onFace, onFloor, onWall, sizeOf, type Item } from "./pieces";
import { from, rectangle } from "./shapes";

/** Counter, and the way in front of it: two people pass, and drawers open. */
const COUNTER = 0.665;
const AISLE = 1.05;
const LONGEST = 5.4;
/** A kitchen this large, square metres, has a table as well as an island. */
const LARGE = 27;
const SHORTEST = 1.2;

type Run = { face: Face; u0: number; u1: number };

/** Free parts of the walls. In a corner they go right up to the next wall. */
function runs({ site }: Tools, depth: number): Run[] {
  return site.space.faces.flatMap((face) => {
    const half = face.length / 2;
    return site.stretches(face, 0.02, 2.3, depth).map(([u0, u1]) => ({ face, u0: u0 < 0.03 - half ? -half : u0, u1: u1 > half - 0.03 ? half : u1 }));
  });
}

const endsAtWall = ({ face, u0, u1 }: Run) => Number(u0 === -face.length / 2 && face.turns[0] !== null && face.turns[0]! > 80) + Number(u1 === face.length / 2 && face.turns[1] !== null && face.turns[1]! > 80);

function cabinets({ palette }: Tools, face: Face, u0: number, u1: number, params: Record<string, number>, name = "Kitchen cabinets"): Item {
  const width = u1 - u0;
  return onWall("kitchen", name, face, (u0 + u1) / 2, {
    params: { width, uppers: 1, upperHeight: clamp(face.height - 1.44 - 0.42, 0.6, 1.02), cooktop: width > 1.7 ? 1 : 0, ...params },
    finishes: { cabinet: palette.cabinets, counter: palette.stone, splash: palette.stone, metal: palette.metal },
  });
}

/** The same run made shorter from its free ends, for corners that aren't square. */
function* shorter({ u0, u1 }: Run, longest: number, end: number) {
  const width = Math.min(longest, u1 - u0);
  const spare = u1 - u0 - width;
  const [left, right] = [u0 + spare * end, u0 + spare * end + width];
  for (const cut of [0, 0.04, 0.3, 0.6, 1]) {
    if (width - cut >= SHORTEST) yield [left + cut / 2, right - cut / 2] as const;
  }
}

/** Cabinets on the longest free wall, with sink and range. */
function mainRun(tools: Tools, longest: number): (Run & { item: Item }) | null {
  const { site } = tools;
  const found = runs(tools, COUNTER)
    .filter(({ u0, u1 }) => u1 - u0 >= SHORTEST)
    .map((run) => {
      const ahead = site.ahead(from(onFace(run.face, (run.u0 + run.u1) / 2), 0, 0.02));
      return { run, score: Math.min(LONGEST, run.u1 - run.u0) + endsAtWall(run) * 0.35 + Math.min(1.5, (ahead - 2) * 0.4) };
    })
    .sort((one, two) => two.score - one.score);
  for (const { run } of found) {
    // A run that is shorter than its wall starts in a corner.
    const end = run.u0 === -run.face.length / 2 ? 0 : run.u1 === run.face.length / 2 ? 1 : 0.5;
    for (const [u0, u1] of shorter(run, longest, end)) {
      const oven = u1 - u0 > 2.4 ? 3 : 0;
      const item = { ...cabinets(tools, run.face, u0, u1, { sink: 1, faucet: 0, appliances: oven }), main: true };
      if (site.add(item)) return { face: run.face, u0, u1, item };
    }
  }
  return null;
}

/** More cabinets around the corner, without another sink. */
function sideRun(tools: Tools, main: Run): Run | null {
  const { site } = tools;
  const corners = [
    { face: site.wallBeside(main.face, -1), meets: main.u0 === -main.face.length / 2 && square(main.face.turns[0]), left: false },
    { face: site.wallBeside(main.face, 1), meets: main.u1 === main.face.length / 2 && square(main.face.turns[1]), left: true },
  ];
  for (const { face, meets, left } of corners) {
    if (!face || !meets) continue;
    const half = face.length / 2;
    const run = runs(tools, COUNTER).find((one) => one.face === face && (left ? one.u0 < -half + 0.75 : one.u1 > half - 0.75));
    if (!run) continue;
    const width = Math.min(run.u1 - run.u0, 3);
    if (width < 0.9) continue;
    const [u0, u1] = left ? [run.u0, run.u0 + width] : [run.u1 - width, run.u1];
    if (site.add(cabinets(tools, face, u0, u1, { sink: 0, cooktop: 0, appliances: 0 }, "Kitchen cabinets, side"))) return { face, u0, u1 };
  }
  return null;
}

const square = (turn: number | null) => turn !== null && Math.abs(turn - 90) < 1;

const ISLANDS = [
  { depth: 1.1, overhang: 0.33, stools: true },
  { depth: 0.95, overhang: 0.33, stools: true },
  { depth: 0.9, overhang: 0, stools: false },
  { depth: 0.75, overhang: 0, stools: false },
];

/** Around an island, and behind the stools at it. */
const AROUND = 0.85;
const BEHIND_STOOLS = 0.55;

/** An island in front of the cabinets, with stools on its far side. Returns how long it is. */
function island({ site, palette }: Tools, { face, u0, u1 }: Run): number {
  const s = sizeOf("bar-stool-barrel");
  const middle = (u0 + u1) / 2;
  for (const { depth, overhang, stools } of ISLANDS) {
    for (const width of [3.1, 2.7, 2.4, 2.1, 1.8, 1.5]) {
      if (width > u1 - u0 + 0.6) continue;
      for (const aisle of [AISLE + 0.15, AISLE]) {
        for (const shift of [0, -0.3, 0.3, -0.6, 0.6, -0.9, 0.9]) {
          const spot = from(onFace(face, middle + shift), 0, COUNTER + aisle + depth / 2, 180);
          const behind = stools ? s.depth - 0.02 + BEHIND_STOOLS : AROUND;
          // Local "back" is the far side: seen from the cabinets, it is ahead.
          if (!site.isOpen(rectangle(spot, -width / 2 - AROUND, width / 2 + AROUND, -depth / 2 - behind, depth / 2))) continue;
          const finishes = { cabinet: palette.wood, counter: palette.stone, metal: palette.metal };
          const block = onFloor("island", "Kitchen island", spot, { params: { width, depth, overhang, waterfall: 1, styled: 1 }, finishes });
          const count = stools ? Math.floor((width - 0.3) / 0.6) : 0;
          const pitch = Math.min(0.78, (width - 0.3) / Math.max(1, count));
          const seats = Array.from({ length: count }, (_, i) => model("bar-stool-barrel", "Bar stool", from(spot, (i - (count - 1) / 2) * pitch, -depth / 2 - s.depth / 2 + 0.02)));
          if (site.add(block, ...seats)) return width;
        }
      }
    }
  }
  return 0;
}

/** Nothing else stands in the way in front of cabinets. */
const aisleOf = ({ face, u0, u1 }: Run, deep: number) => rectangle(onFace(face), u0, u1, 0, COUNTER + deep);

export type KitchenOptions = {
  /** Whether the room is for more than cooking. */
  shared?: boolean;
  /** Whether people eat here too. */
  table?: boolean;
  /** How much of the room it may take: one wall, a corner, or an island as well. */
  most?: "wall" | "corner" | "island";
};

/** Returns how much of a kitchen it is; 0 where none fits. */
export function furnishKitchen(tools: Tools, { shared = false, table = true, most = "island" }: KitchenOptions = {}): number {
  const { site } = tools;
  /** Cabinets, then what stands in front of them. */
  const plan = (around: boolean, block: boolean) => () => {
    const main = mainRun(tools, shared ? 4.6 : LONGEST);
    if (!main) return 0;
    const side = around ? sideRun(tools, main) : null;
    site.keepFree(aisleOf(main, AISLE), ...(side ? [aisleOf(side, 0.95)] : []));
    const length = main.u1 - main.u0 + (side ? (side.u1 - side.u0) * 0.7 : 0);
    const top = block ? island(tools, main) : 0;
    const eats = !shared && (site.space.size > LARGE || (table && top === 0)) ? furnishDining(tools, { seats: 8, rug: false }) : null;
    return length + (top > 0 ? 1.5 + top * 1.4 : 0) + (eats ? 2 : 0);
  };
  const plans = { island: [plan(true, true), plan(false, true), plan(true, false)], corner: [plan(true, false)], wall: [plan(false, false)] };
  return site.best(plans[most]);
}

export function finishKitchen(tools: Tools) {
  hangDrapery(tools, ({ low }) => low < 0.1);
  if (tools.site.space.size > 24) plant(tools);
  hangFree(tools, 1);
}

/** A counter with a sink, for a laundry. */
export function furnishLaundry(tools: Tools): boolean {
  const { site } = tools;
  for (const run of runs(tools, COUNTER).sort((one, two) => two.u1 - two.u0 + endsAtWall(two) - one.u1 + one.u0 - endsAtWall(one))) {
    const end = run.u0 === -run.face.length / 2 ? 0 : 1;
    for (const [u0, u1] of shorter(run, 2.6, end)) if (site.add({ ...cabinets(tools, run.face, u0, u1, { sink: 1, cooktop: 0, appliances: 0, styled: 0 }, "Laundry cabinets"), main: true })) return true;
  }
  return false;
}
