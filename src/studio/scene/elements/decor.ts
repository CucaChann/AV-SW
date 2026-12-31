/** Styles shelves and niches: books, and a few good things with room around them. */
import type { Vec3 } from "../../model/types";
import { turned } from "../meshBuilder";
import { book, BOTH, type Seen, type Volume } from "./books";
import { seededRandom, type ElementBuilder } from "./builder";
import { clothIndex, EDITIONS, FORMATS, type ClothId, type Format } from "./editions";
import { bookend, bookendWidth, bowl, cairn, candle, compote, dark, decor, frame, girth, knot, lidded, pebble, ring, spun, trailing, vase, type VaseShape } from "./ornaments";

/** Floor at y, from x0 to x1, back at z0 and front edge at z1. Between `open` ends nothing holds a row of books. */
export type Compartment = { x0: number; x1: number; y: number; height: number; z0: number; z1: number; open?: boolean };

/** Colors that a designer would put together: cloth of the books, clay, a second clay, metal, stone and the lids of boxes. */
type Palette = { cloths: ClothId[]; pale: string; deep: string; metal: string; stone: string; box: string };

/** Chosen by what the shelves are made of, so two bookcases in one room belong together. */
const PALETTES: Record<"dark" | "wood" | "painted", Palette> = {
  dark: { cloths: ["linen", "white", "sand", "clay", "olive", "ink", "jacket", "stone"], pale: "ceramic-white", deep: "ceramic-dark", metal: "metal-brass", stone: "stone-pale", box: "book-cream" },
  wood: { cloths: ["white", "linen", "stone", "olive", "charcoal", "jacket", "ink", "tobacco"], pale: "ceramic-white", deep: "ceramic-dark", metal: "metal-bronze", stone: "stone-pale", box: "book-moss" },
  painted: { cloths: ["linen", "jacket", "white", "stone", "ink", "sand", "charcoal", "tobacco"], pale: "ceramic-white", deep: "ceramic-dark", metal: "metal-brass", stone: "stone-pale", box: "book-cream" },
};

const paletteFor = (finish: string) => PALETTES[/walnut|black|charcoal|navy|forest|slat/.test(finish) ? "dark" : /oak|wood/.test(finish) ? "wood" : "painted"];

type Kit = {
  b: ElementBuilder;
  random: () => number;
  palette: Palette;
  vases: () => VaseShape;
  things: () => Thing;
  toppings: () => Topping;
  cloth: () => ClothId;
  /** Whether a plant may hang down in front of the shelf; not over the counter of a cabinet. */
  overhang: boolean;
};

/** 1 is right, -1 left. */
type Side = 1 | -1;

/** All of a stock in random order before anything comes back. */
function dealt<T>(stock: readonly T[], random: () => number): () => T {
  let left: T[] = [];
  return () => {
    if (left.length === 0) left = [...stock];
    return left.splice(Math.floor(random() * left.length), 1)[0];
  };
}

/** Styles all compartments of one piece together: `rows` from the bottom up, each from left to right. */
export function fillShelves(b: ElementBuilder, rows: Compartment[][], finish: string, overhang = false) {
  const random = seededRandom(b.element.id);
  const palette = paletteFor(finish);
  const kit: Kit = {
    b,
    random,
    palette,
    vases: dealt<VaseShape>(["moon", "bottle", "shoulder", "column", "gourd"], random),
    things: dealt<Thing>(["pebble", "bowl", "knot", "candles", "ring"], random),
    toppings: dealt<Topping>(["bowl", "stone", "vase", "knot", "none"], random),
    cloth: dealt(palette.cloths, random),
    overhang,
  };
  const shift = random() < 0.5 ? 0 : 1;
  const bookish = dealt<Scene>([rowAndThing, rowAndStack, longRow, rowAndThing, rowAndStack], random);
  const airy = dealt<Scene>([alone, stackAndVase, group, picture, boxes, stackAndVase, plant], random);
  rows.forEach((row, level) =>
    row.forEach((box, bay) => {
      const wide = box.x1 - box.x0;
      if (wide < 0.18 || box.height < 0.15 || box.z1 - box.z0 < 0.1) return;
      // Books and air take turns like the fields of a chessboard, so the whole stays in balance.
      const books = (level + bay + shift) % 2 === 0;
      const side: Side = (level + Math.floor((bay + shift) / 2)) % 2 === 0 ? -1 : 1;
      const deep = box.z1 - box.z0;
      if (deep < 0.165) alone(kit, box, side);
      else (books ? bookish() : airy())({ ...kit, overhang: overhang && level > 0 }, box, side);
    }),
  );
}

type Scene = (kit: Kit, box: Compartment, side: Side) => void;

const between = (random: () => number, low: number, high: number) => low + random() * (high - low);
/** Position a share of the way from one end; `side` is the end it counts from. */
const from = (box: Compartment, side: Side, share: number) => (side < 0 ? box.x0 + (box.x1 - box.x0) * share : box.x1 - (box.x1 - box.x0) * share);
const middleOf = (box: Compartment) => (box.z0 + box.z1) / 2 + 0.01;

const rowAndThing: Scene = (kit, box, side) => {
  const wide = box.x1 - box.x0;
  const end = row(kit, box, side, wide < 0.42 ? 0.6 : between(kit.random, 0.46, 0.6), true);
  const free = wide - end;
  if (free > 0.17) thing(kit, { ...box, ...stretch(box, side, end, wide) }, (side * -1) as Side);
};

const rowAndStack: Scene = (kit, box, side) => {
  const wide = box.x1 - box.x0;
  if (wide < 0.62) return rowAndThing(kit, box, side);
  const end = row(kit, box, side, between(kit.random, 0.32, 0.42), false);
  const rest = { ...box, ...stretch(box, side, end + 0.05, wide) };
  const top = stack(kit, rest, (rest.x0 + rest.x1) / 2, 2 + Math.floor(kit.random() * 2));
  if (top) small(kit, top);
};

const longRow: Scene = (kit, box, side) => {
  row(kit, box, side, between(kit.random, 0.76, 0.86), true);
};

const alone: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const deep = box.z1 - box.z0;
  const shape = kit.vases();
  const tall = Math.min(0.36, box.height * between(random, 0.62, 0.76), (deep / 2 - 0.012) / girth(shape));
  vase(b, [from(box, side, between(random, 0.34, 0.46)), box.y, middleOf(box)], shape, tall, random() < 0.68 ? palette.pale : palette.deep);
};

const stackAndVase: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const wide = box.x1 - box.x0;
  if (wide < 0.5) return alone(kit, box, side);
  const top = stack(kit, box, from(box, side, 0.32), 2 + Math.floor(random() * 2));
  if (top) small(kit, top);
  const shape = kit.vases();
  const tall = Math.min(0.32, box.height * between(random, 0.6, 0.74), ((box.z1 - box.z0) / 2 - 0.012) / girth(shape));
  const at: Vec3 = [from(box, side, 0.74), box.y, middleOf(box) - 0.01];
  // Some are bare clay below and glazed above.
  if (random() < 0.35) vase(b, at, shape, tall, random() < 0.5 ? palette.deep : palette.stone, palette.pale);
  else vase(b, at, shape, tall, random() < 0.5 ? palette.deep : palette.pale);
};

/** Three things of different heights, close together. */
const group: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const wide = box.x1 - box.x0;
  const deep = box.z1 - box.z0;
  if (wide < 0.46) return alone(kit, box, side);
  const middle = from(box, side, 0.42);
  const shape = kit.vases();
  const tall = Math.min(0.31, box.height * 0.74, (deep / 2 - 0.012) / girth(shape));
  const r = girth(shape) * tall;
  vase(b, [middle, box.y, middleOf(box) - 0.015], shape, tall, palette.pale);
  const bowlAt = middle + side * (r + 0.105);
  bowl(b, [bowlAt, box.y, middleOf(box) + 0.015], Math.min(0.092, deep / 2 - 0.02), 0.062, palette.deep);
  if (wide > 0.62) pebble(decor(b, palette.stone), [middle - side * (r + 0.062), box.y - 0.001, middleOf(box) + 0.03], [0.042, 0.024, 0.034], between(random, -40, 40));
};

/** A framed picture leaning at the back, with something small before it. */
const picture: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const tall = Math.min(0.3, box.height * 0.78);
  const wide = tall * 0.8;
  if (box.x1 - box.x0 < wide + 0.12 || tall < 0.16) return alone(kit, box, side);
  const x = from(box, side, 0.36);
  const deep = frame(b, x, box.y, box.z0, wide, tall, palette.metal, random() < 0.5 ? "art-ink" : "art-horizon");
  const room = box.z1 - box.z0 - deep;
  const r = Math.min(0.055, room / 2 - 0.012);
  const beside = x + (side < 0 ? 1 : -1) * (wide / 2 + 0.02);
  if (r > 0.03) vase(b, [beside, box.y, box.z1 - r - 0.03], "gourd", r / girth("gourd"), palette.deep);
};

/** A box for what nobody should see, and a ring or a knot. */
const boxes: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const deep = box.z1 - box.z0;
  const wide = box.x1 - box.x0;
  if (wide < 0.5 || box.height < 0.24) return alone(kit, box, side);
  lidded(b, [from(box, side, 0.34), box.y, middleOf(box)], 0.25, Math.min(0.1, box.height * 0.3), Math.min(0.19, deep - 0.07), palette.box, palette.metal, between(random, -2, 2));
  const size = Math.min(0.2, box.height * 0.6);
  const at: Vec3 = [from(box, side, 0.72), box.y, middleOf(box)];
  if (random() < 0.5) knot(b, at, size, palette.stone, between(random, -30, 30));
  else ring(b, at, size, palette.metal, palette.deep, between(random, -30, 30));
};

const plant: Scene = (kit, box, side) => {
  const { random, palette, b } = kit;
  const wide = box.x1 - box.x0;
  if (wide < 0.4 || box.height < 0.26 || box.z1 - box.z0 < 0.27) return alone(kit, box, side);
  const r = 0.062;
  // Without room in front all leaves stay above the shelf.
  const z = box.z1 - (kit.overhang ? r + 0.055 : 0.14);
  trailing(b, random, [from(box, side, 0.3), box.y, z], r, 0.105, palette.pale, { front: box.z1 - z, drop: kit.overhang ? 0.17 : 0 });
  if (wide > 0.66) {
    const top = stack(kit, box, from(box, side, 0.72), 2);
    if (top) small(kit, top);
  }
};

/** Part of a compartment, measured from the end where its row of books starts. */
const stretch = (box: Compartment, side: Side, near: number, far: number) => (side < 0 ? { x0: box.x0 + near, x1: box.x0 + far } : { x0: box.x1 - far, x1: box.x1 - near });

type Thing = "pebble" | "bowl" | "knot" | "candles" | "ring";

/** One thing, or a group of the same, in the middle of a free stretch. */
function thing(kit: Kit, box: Compartment, side: Side) {
  const { b, random, palette } = kit;
  const wide = box.x1 - box.x0;
  const reach = Math.min(wide / 2 - 0.02, (box.z1 - box.z0) / 2 - 0.02);
  const x = from(box, side, 0.5);
  const at: Vec3 = [x, box.y, middleOf(box)];
  if (reach < 0.05) return;
  const kind = kit.things();
  if (kind === "candles" && box.height > 0.35 && wide > 0.24) {
    const tallest = Math.min(0.15, box.height - 0.24);
    candle(b, [x - 0.045, box.y, at[2] - 0.02], tallest, 0.17, palette.metal);
    candle(b, [x + 0.05, box.y, at[2] + 0.025], tallest * 0.6, 0.15, palette.metal);
  } else if (kind === "bowl" && reach > 0.075) {
    if (random() < 0.5) compote(b, at, Math.min(0.115, reach), Math.min(0.13, box.height * 0.45), palette.pale);
    else bowl(b, at, Math.min(0.125, reach), 0.078, palette.deep);
  } else if (kind === "knot" && reach > 0.075) knot(b, at, Math.min(0.17, reach * 2, box.height * 0.6), palette.stone, between(random, -35, 35));
  else if (kind === "ring" && reach > 0.075) ring(b, at, Math.min(0.2, reach * 2, box.height * 0.65), palette.metal, palette.deep, between(random, -35, 35));
  else if (kind === "pebble" && reach > 0.06) cairn(b, at, Math.min(0.15, reach * 2), palette.stone);
  else {
    const shape = kit.vases();
    vase(b, at, shape, Math.min(0.3, box.height * 0.7, reach / girth(shape)), random() < 0.6 ? palette.pale : palette.deep);
  }
}

type Topping = "bowl" | "stone" | "vase" | "knot" | "none";

/** What lies on a stack of books; now and then nothing. */
function small(kit: Kit, { x, y, z, room }: Top) {
  const { b, random, palette } = kit;
  if (room < 0.06) return;
  const kind = kit.toppings();
  if (kind === "bowl") bowl(b, [x, y, z], 0.06, Math.min(0.036, room - 0.02), palette.metal);
  else if (kind === "stone") pebble(decor(b, palette.stone), [x - 0.012, y - 0.0008, z], [0.052, 0.02, 0.038], between(random, -30, 30));
  else if (kind === "vase" && room > 0.13) vase(b, [x + 0.02, y, z], "moon", Math.min(0.115, room - 0.03), palette.deep);
  else if (kind === "knot" && room > 0.12) knot(b, [x, y, z], Math.min(0.105, room - 0.02), palette.metal, between(random, -30, 30));
}

/** A free place on top of something, with the height above it. */
type Top = { x: number; y: number; z: number; room: number };

/** Books stand back from the edge as far as the shelf allows, so that the light in front of them reaches their spines. */
const spineLine = (box: Compartment, deepest: number) => box.z1 - Math.min(0.072, Math.max(0.012, box.z1 - box.z0 - deepest - 0.014));

/** Books that fit upright into a compartment, by format. */
const fitting = (box: Compartment, reach: number) =>
  (Object.keys(FORMATS) as Format[]).filter((format) => Math.min(...FORMATS[format].heights) + 0.03 < box.height && FORMATS[format].depth[1] + 0.02 < reach);

function volume({ random }: Kit, cloth: ClothId, format: Format, tallest: number): Volume {
  const column = clothIndex(cloth);
  const choices = EDITIONS.filter((edition) => edition.cloth === column && edition.format === format && edition.height < tallest);
  const { thickness, depth } = FORMATS[format];
  const edition = choices[Math.floor(random() * choices.length)];
  return { edition, thick: between(random, ...thickness), height: edition.height, deep: between(random, ...depth), flat: cloth === "jacket" || random() < 0.3 };
}

/**
 * Upright books from one end of a compartment, over about `share` of its width.
 * Returns how far they reach.
 */
function row(kit: Kit, box: Compartment, side: Side, share: number, ends: boolean): number {
  const { b, random, palette } = kit;
  const wide = box.x1 - box.x0;
  const reach = box.z1 - box.z0;
  const formats = fitting(box, reach);
  if (formats.length === 0) return 0;
  const goal = wide * share - (box.open ? 0.05 : 0);
  const tallest = box.height - 0.028;
  const books: Volume[] = [];
  let used = 0.004;
  // Shelves are filled in groups: a set of equal volumes here, a few big ones there.
  let size = Math.floor(random() * formats.length);
  while (used < goal && books.length < 60) {
    const format = formats[size % formats.length];
    size += 1 + Math.floor(random() * 1.6);
    const cloth = kit.cloth();
    const set = random() < 0.34;
    const count = set ? 3 + Math.floor(random() * 4) : 2 + Math.floor(random() * 3);
    const model = volume(kit, cloth, format, tallest);
    for (let i = 0; i < count && used < goal; i += 1) {
      const next = set ? model : volume(kit, i === 0 || random() < 0.6 ? cloth : kit.cloth(), format, tallest);
      if (used + next.thick > goal + 0.012) break;
      books.push(next);
      used += next.thick + 0.0007;
    }
    if (goal - used < 0.014) break;
  }
  if (books.length === 0) return 0;

  const m = b.part("books", "books", { cellSize: 0.14 });
  const deepest = Math.max(...books.map(({ deep }) => deep));
  const front = spineLine(box, deepest);
  let at = 0.004;
  if (box.open) {
    const size = Math.min(0.12, books[0].height * 0.5);
    at += size * bookendWidth(true);
    bookend(b, [side < 0 ? box.x0 + at : box.x1 - at, box.y, front - 0.075], size, (side * -1) as Side, palette.stone, true);
    at += 0.0008;
  }
  books.forEach((each, i) => {
    const before = books[i - 1]?.height ?? 0;
    const after = books[i + 1]?.height ?? 0;
    // Neighbours hide each other's covers up to where the shorter one ends.
    const seen: Seen = side < 0 ? { left: hidden(before, each), right: hidden(after, each) } : { left: hidden(after, each), right: hidden(before, each) };
    const x = side < 0 ? box.x0 + at : box.x1 - at - each.thick;
    // Pushed in by hand: never quite in line.
    book(m.placed(turned([x, box.y, front - random() * 0.0035 - (random() < 0.08 ? 0.007 : 0)], "y", 0)), each, seen);
    at += each.thick + 0.0007;
  });

  const last = books[books.length - 1];
  const free = wide - at;
  // What stands at an open end needs something to hold it.
  const kind = ends ? random() : box.open ? 0.8 : 1;
  if (kind < 0.55 && free > 0.12) {
    // The last one leans on the others.
    const cloth = random() < 0.5 ? kit.cloth() : palette.cloths[0];
    const choice = volume(kit, cloth, last.edition.format, tallest);
    const leaner = { ...choice, deep: Math.min(choice.deep, deepest) };
    const angle = between(random, 5, 11);
    const a = (angle * Math.PI) / 180;
    const slide = leaner.height * Math.cos(a) <= last.height ? leaner.height * Math.sin(a) : last.height * Math.tan(a);
    const foot = at + slide + 0.001;
    const width = leaner.thick * Math.cos(a);
    if (foot + width + 0.01 < wide) {
      if (side < 0) book(m.placed(turned([box.x0 + foot, box.y, front - 0.004], "z", angle)), leaner, BOTH);
      else {
        // Turned about its right lower edge.
        const origin: Vec3 = [box.x1 - foot - leaner.thick * Math.cos(a), box.y + leaner.thick * Math.sin(a), front - 0.004];
        book(m.placed(turned(origin, "z", -angle)), leaner, BOTH);
      }
      return foot + width;
    }
  }
  if (kind < 0.85 && free > 0.16) {
    const size = Math.min(0.115, last.height * 0.5);
    const block = random() < 0.4;
    bookend(b, [side < 0 ? box.x0 + at + 0.0008 : box.x1 - at - 0.0008, box.y, front - 0.075], size, side, palette.stone, block);
    return at + size * bookendWidth(block) + 0.002;
  }
  return at;
}

const hidden = (neighbor: number, { height }: Volume) => (neighbor === 0 ? 0 : neighbor >= height - 0.002 ? height : neighbor - 0.006);

/** Books lying on each other, the largest at the bottom. Returns the place on top of them. */
function stack(kit: Kit, box: Compartment, x: number, count: number): Top | null {
  const { b, random } = kit;
  const reach = box.z1 - box.z0;
  const wide = 2 * Math.min(x - box.x0, box.x1 - x) - 0.02;
  const formats = (Object.keys(FORMATS) as Format[]).filter((format) => Math.max(...FORMATS[format].heights) < wide && FORMATS[format].depth[1] + 0.03 < reach);
  if (formats.length === 0) return null;
  const books = Array.from({ length: count }, () => volume(kit, kit.cloth(), formats[0], 1)).sort((p, q) => q.height * q.deep - p.height * p.deep);
  const m = b.part("books", "books", { cellSize: 0.14 });
  const front = spineLine(box, Math.max(...books.map(({ deep }) => deep)) + 0.03);
  let y = box.y + 0.0003;
  let top = books[0];
  for (const [i, each] of books.entries()) {
    if (y + each.thick > box.y + box.height * 0.6) break;
    top = each;
    const yaw = (random() - 0.5) * (i === 0 ? 2 : 7);
    // On its back, head to the left: the spine can be read.
    const lying = m.placed(turned([x, y, front - each.deep / 2], "y", yaw)).placed({ origin: [each.height / 2, 0, each.deep / 2], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] });
    book(lying, each, { left: each.height, right: 0, foot: true });
    y += each.thick + 0.0004;
  }
  return { x, y, z: front - top.deep / 2, room: box.y + box.height - y };
}

/** On a chest of drawers in a closet: a box, a bowl for keys and watches, and a vase. Closets in one room differ. */
export function topOfDrawers(b: ElementBuilder, box: Compartment) {
  const palette = paletteFor(b.finish("body"));
  const wide = box.x1 - box.x0;
  const deep = box.z1 - box.z0;
  if (wide < 0.4 || box.height < 0.2 || deep < 0.2) return;
  const random = seededRandom(`still ${b.element.id}`);
  const side: Side = random() < 0.5 ? -1 : 1;
  const shape = (["shoulder", "bottle", "moon"] as const)[Math.floor(random() * 3)];
  const x = from(box, side, 0.3);
  lidded(b, [x, box.y, middleOf(box)], 0.24, 0.085, 0.17, random() < 0.5 ? "book-moss" : "book-cream", "metal-brass", -2 * side);
  bowl(b, [x - side * 0.235, box.y, middleOf(box) + 0.05], 0.066, 0.036, palette.deep);
  // What is left beside the bowl decides how large the vase can be.
  const r = Math.min(wide * 0.52 - 0.315, deep / 2 - 0.02);
  if (r > 0.05) vase(b, [from(box, side, 0.82), box.y, middleOf(box)], shape, Math.min(0.28, box.height * 0.68, r / girth(shape)), palette.pale);
}

/** Bottles, soap and towels for a niche in a shower or over a tub. */
export function fillBath(b: ElementBuilder, rows: Compartment[][]) {
  const random = seededRandom(b.element.id);
  rows.forEach((row, level) =>
    row.forEach((box) => {
      const wide = box.x1 - box.x0;
      const deep = box.z1 - box.z0;
      if (wide < 0.14 || box.height < 0.12 || deep < 0.07) return;
      const z = (box.z0 + box.z1) / 2;
      const side: Side = level % 2 === 0 ? -1 : 1;
      const end = from(box, side, 0);
      const r = Math.min(0.034, deep / 2 - 0.012);
      const tall = Math.min(0.17, box.height - 0.075);
      // Up to three dispensers of one family at one end.
      const bottles = wide > 0.6 ? 3 : wide > 0.3 ? 2 : 1;
      for (let i = 0; i < bottles; i += 1) {
        const at: Vec3 = [end - side * (0.055 + r + i * (r * 2 + 0.022)), box.y, z + (random() - 0.5) * 0.006];
        dispenser(b, at, r, i === 2 ? tall * 0.72 : tall, i === 1 ? "ceramic-dark" : "ceramic-white", i === 2, random() * 50 - 25);
      }
      if (wide > 0.42) soap(b, [from(box, side, wide > 0.8 ? 0.52 : 0.66), box.y, z], Math.min(0.062, wide * 0.09), Math.min(0.042, deep / 2 - 0.012));
      if (wide > 0.95) succulent(b, random, [from(box, side, 0.68), box.y, z], Math.min(0.036, deep / 2 - 0.012));
      if (wide > 0.55) rolls(b, [from(box, side, 1), box.y, z], Math.min(0.0275, deep * 0.24), Math.min(0.15, wide * 0.2, deep - 0.01), side);
    }),
  );
}

/** Refillable bottle with a pump, or with a round stopper. */
function dispenser(b: ElementBuilder, at: Vec3, r: number, tall: number, finish: string, stopper: boolean, yaw: number) {
  const m = decor(b, finish);
  spun(m, at, [[r * 0.93, 0], [r, 0.004], [r, tall * 0.5], [r, tall * 0.93], [r * 0.93, tall * 0.985], [r * 0.55, tall]], 24);
  const metal = decor(b, "metal-brass");
  spun(metal, at, [[r * 0.5, tall - 0.001], [r * 0.5, tall + 0.012], [r * 0.44, tall + 0.014], [0.0042, tall + 0.0145]], 18);
  const [x, y, z] = at;
  if (stopper) {
    spun(metal, [x, y + tall + 0.014, z], [[0.006, 0], [0.0115, 0.006], [0.0125, 0.013], [0.0085, 0.021], [0.0008, 0.0245]], 14);
    return;
  }
  spun(metal, at, [[0.0032, tall + 0.013], [0.0032, tall + 0.032]], 8);
  const head = metal.placed(turned([x, y + tall + 0.032, z], "y", yaw));
  spun(head, [0, 0, 0], [[0.0085, 0], [0.009, 0.001], [0.009, 0.008], [0.0078, 0.0098], [0.0008, 0.0102]], 14);
  head.tube([[0, 0.0052, 0.004], [0, 0.0052, 0.03], [0, 0.0032, 0.037], [0, -0.0015, 0.0395]], 0.0031, { segments: 7 });
}

/** A bar of soap on a ribbed dish. */
function soap(b: ElementBuilder, [x, y, z]: Vec3, half: number, deep: number) {
  const dish = decor(b, "stone-pale");
  dish.box([x - half, y, z - deep], [x + half, y + 0.011, z + deep], { step: 0.2, bevel: 0.003, skip: ["-y"] });
  for (const k of [-1, 0, 1]) dish.box([x - half * 0.78, y + 0.0105, z + k * deep * 0.45 - 0.002], [x + half * 0.78, y + 0.0135, z + k * deep * 0.45 + 0.002], { step: 0.3, bevel: 0.0008, skip: ["-y"] });
  const bar = decor(b, "soap").placed(turned([x, y + 0.0133, z], "y", 7));
  const [w, d] = [half * 0.62, deep * 0.66];
  bar.box([-w, 0, -d], [w, 0.021, d], { step: 0.2, bevel: 0.0085 });
}

/** Washcloths rolled up and piled near an end of the shelf: two below, one on top. Their ends show the winding. */
function rolls(b: ElementBuilder, [x, y, z]: Vec3, r: number, long: number, side: Side) {
  const m = b.part("towels", "towel-white", { cellSize: 0.12 });
  for (const [k, [along, up]] of [[0, 0], [2 * r + 0.001, 0], [r, r * 1.74]].entries()) {
    roll(m, [x + side * (0.035 + r + along), y + up, z], r * (k === 1 ? 0.97 : 1), long, k * 70);
  }
}

/** Lies with its end to the viewer. */
function roll(m: ReturnType<typeof decor>, [x, y, z]: Vec3, r: number, long: number, turn: number) {
  const half = Math.min(long / 2, r * 2.2);
  const start = (turn * Math.PI) / 180;
  // The cloth's own edge ends in a small step on the outside.
  const outer = (t: number): number => r * (0.955 + 0.045 * t);
  m.surface(18, 2, (u, v) => {
    const angle = start + u * Math.PI * 2;
    const inset = v === 0.5 ? 1 : 0.94;
    return [x + Math.cos(angle) * outer(u) * inset, y + r + Math.sin(angle) * outer(u) * inset, z + half - v * half * 2];
  }, [r * 6.3, half * 2]);
  // Winding: a ribbon that turns inward and stands out a little less with every round.
  const turns = 2.6;
  const steps = 30;
  const first = m.vertexCount;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = start + Math.PI * 2 * (1 - t * turns);
    const outside = r * 0.94 * (1 - t * 0.86);
    const thick = Math.min(r * 0.36, outside * 0.86);
    for (const k of [0, 1, 2]) {
      const at = outside - (thick * k) / 2;
      const n: Vec3 = [Math.cos(angle) * (1 - k) * 0.48, Math.sin(angle) * (1 - k) * 0.48, k === 1 ? 1 : 0.877];
      const [px, py] = [Math.cos(angle) * at, Math.sin(angle) * at];
      m.vertex([x + px, y + r + py, z + half + (k === 1 ? 0.0035 : 0) - t * 0.002], n, px, py);
    }
  }
  for (let i = 0; i < steps; i += 1) {
    for (const k of [0, 1]) {
      const a = first + i * 3 + k;
      m.triangle(a, a + 1, a + 4);
      m.triangle(a, a + 4, a + 3);
    }
  }
}

/** Rosette of thick leaves in a small pot. */
function succulent(b: ElementBuilder, random: () => number, at: Vec3, r: number) {
  const [x, y, z] = at;
  const tall = r * 1.5;
  spun(decor(b, "ceramic-white"), at, [[r * 0.72, 0], [r * 0.76, 0.003], [r * 0.95, tall * 0.5], [r, tall * 0.96], [r * 0.97, tall], [r * 0.86, tall - 0.002], [r * 0.84, tall * 0.8]], 22);
  spun(dark(b), at, [[r * 0.845, tall * 0.83], [r * 0.5, tall * 0.87], [0.0008, tall * 0.89]], 12);
  const leaves = b.part("leaves", "leaf", { cellSize: 0.12, twoSided: true });
  for (const [ring, count] of [7, 6, 4].entries()) {
    for (let i = 0; i < count; i += 1) {
      const turn = ((i + ring * 0.5) / count) * 360 + random() * 14;
      const lift = 28 + ring * 24;
      const long = r * (1.02 - ring * 0.24);
      const local = leaves.placed(turned([x, y + tall * 0.92, z], "y", turn)).placed(turned([0, 0, 0], "x", -lift));
      local.surface(4, 4, (u, v) => {
        const wide = Math.sin(Math.PI * Math.min(0.985, 0.16 + v * 0.83)) ** 0.8 * long * 0.3;
        const s = (u - 0.5) * 2;
        return [s * wide, long * 0.07 * (1 - s * s) + v * v * long * 0.16, v * long];
      });
    }
  }
}
