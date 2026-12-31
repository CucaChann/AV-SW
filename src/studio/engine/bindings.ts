/**
 * Spines, covers and page edges of all books, painted at run time. Titles are
 * single everyday words, and the lines for authors can't be read: none of them
 * is a real book.
 */
import { CLOTHS, COLUMN, EDITIONS, FORMATS, PAGES, PLAIN, type Edition } from "../scene/elements/editions";

/** Pixels along each side: half a millimetre each. */
export const BINDINGS_SIZE = 2048;

const TITLES = [
  "GARDENS", "HARBORS", "Orchards", "TIMBER", "Kilns", "MEADOWS", "Courtyards", "LOOMS", "Tides", "ATLAS", "Essays", "LETTERS",
  "Poems", "BIRDS", "STONE", "Bridges", "SALT", "Roofs", "RIVERS", "Paper", "WINTER", "Islands", "COLOR", "Shade", "PLASTER", "Glass",
  "FORESTS", "Bread", "TEXTILES", "Stairs", "DUNES", "Rain", "CHAIRS", "Olives", "WALLS", "Sketches", "CLOUDS", "Letters II", "NORTH", "Grain",
];

type Kind = "title" | "label" | "bands" | "head" | "plain" | "block";
/** Every column has a few plain ones: a shelf where each spine shouts looks like a shop. */
const KINDS: Kind[] = ["title", "label", "bands", "title", "head", "title", "plain", "title", "bands", "title", "head", "block", "label"];

export function paintBindings(context: CanvasRenderingContext2D, size: number, random: () => number) {
  const px = (metres: number) => metres * size;
  /** Rectangle by its lower left corner in the picture, metres. */
  const fill = (u: number, v: number, w: number, h: number, color: string, alpha = 1) => {
    context.globalAlpha = alpha;
    context.fillStyle = color;
    context.fillRect(px(u), px(1 - v - h), px(w), px(h));
    context.globalAlpha = 1;
  };

  CLOTHS.forEach(({ color }, column) => {
    fill(column * COLUMN, 0, COLUMN, 1, color);
    // The edges of pages: white, cream, and older ones.
    const paper = ["#ece6d8", "#e6decb", "#dfd5bf", "#e9e3d6"][column % 4];
    fill(column * COLUMN, 0, COLUMN, (PAGES[1] + PLAIN[0]) / 2, paper);
    for (let u = 0; u < COLUMN; u += 1 / size) {
      if (random() < 0.55) fill(column * COLUMN + u, 0, 1 / size, PAGES[1], random() < 0.6 ? "#8f826a" : "#fffaf0", 0.05 + random() * 0.17);
    }
  });

  EDITIONS.forEach((edition, index) => spine(edition, index));

  function spine({ cloth, format, u, top, height, which }: Edition, index: number) {
    const { color, print } = CLOTHS[cloth];
    const { heights, thickness } = FORMATS[format];
    const wide = COLUMN / heights.length;
    const left = u - wide / 2;
    // No two dye lots are the same, and spines fade.
    fill(left, top - height - 0.004, wide, height + 0.006, random() < 0.5 ? "#ffffff" : "#000000", random() * 0.07);
    // Rubbed at the head, a little soiled at the foot.
    for (const deep of [0.0015, 0.003, 0.0045]) {
      fill(left, top - deep, wide, deep + 0.002, "#ffffff", 0.025);
      fill(left, top - height - 0.002, wide, deep + 0.002, "#000000", 0.03);
    }

    const jacket = CLOTHS[cloth].id === "jacket";
    const kind = jacket ? (index % 2 === 0 ? "block" : "title") : KINDS[(index * 5 + cloth * 3) % KINDS.length];
    const thin = thickness[0];
    const title = TITLES[(index * 11 + 3) % TITLES.length];
    const serif = (index * 7) % 3 !== 0;
    const foot = top - height;
    const text = (words: string, from: number, tall: number, alpha: number, tone = print) => {
      context.save();
      context.globalAlpha = alpha;
      context.fillStyle = tone;
      context.font = `${serif ? 500 : 600} ${px(tall)}px ${serif ? "Georgia, 'Times New Roman', serif" : "'Helvetica Neue', Arial, sans-serif"}`;
      context.textBaseline = "middle";
      context.letterSpacing = `${px(tall * 0.08)}px`;
      // Reads from head to foot, as on most books in English.
      context.translate(px(u), px(1 - from));
      context.rotate(Math.PI / 2);
      context.fillText(words, 0, 0);
      const long = context.measureText(words).width / size;
      context.restore();
      return long;
    };
    /** Print too small to read: a row of short strokes. */
    const smallPrint = (from: number, long: number, tall: number, alpha: number, tone = print) => {
      for (let at = 0; at < long; ) {
        const word = 0.004 + random() * 0.009;
        for (let x = 0; x < word; x += 0.0011) fill(u - tall / 2, from - at - x - 0.0008, tall * (0.62 + random() * 0.38), 0.0007, tone, alpha);
        at += word + 0.0022;
      }
    };
    const across = (v: number, tall: number, alpha: number, inset = 0) => fill(left + inset, v, wide - inset * 2, tall, print, alpha);

    const letter = Math.min(0.011, thin * 0.42);
    switch (kind) {
      case "title": {
        const from = top - height * (0.1 + random() * 0.06);
        const long = text(title, from, letter, 0.82);
        smallPrint(from - long - 0.014, 0.03 + random() * 0.02, letter * 0.45, 0.6);
        fill(u - 0.0022, foot + 0.014, 0.0044, 0.0044, print, 0.55);
        break;
      }
      case "label": {
        const half = thin * 0.4;
        const [low, tall] = [top - height * 0.42, height * 0.26];
        const dark = random() < 0.5;
        const paper = dark ? "#4a3a2c" : "#e9e2d2";
        fill(u - half, low, half * 2, tall, paper, 0.92);
        fill(u - half + 0.001, low + 0.001, half * 2 - 0.002, 0.0006, dark ? "#c8a878" : "#8d8270", 0.8);
        fill(u - half + 0.001, low + tall - 0.0016, half * 2 - 0.002, 0.0006, dark ? "#c8a878" : "#8d8270", 0.8);
        text(title, low + tall - 0.006, letter * 0.8, 0.85, dark ? "#d8bf94" : "#4b4335");
        break;
      }
      case "bands": {
        for (const v of [top - 0.02, top - 0.0245, foot + 0.022, foot + 0.0265]) across(v, 0.0011, 0.7);
        across(top - height * 0.36, 0.0009, 0.6);
        text(title, top - height * 0.4, letter * 0.85, 0.75);
        fill(u - 0.003, foot + 0.034, 0.006, 0.001, print, 0.6);
        break;
      }
      case "head": {
        // A short word across, as on thick volumes, here only as two small lines.
        for (const [k, share] of [0.62, 0.44].entries()) fill(u - (thin * share) / 2, top - 0.034 - k * 0.0055, thin * share, 0.0018, print, 0.7);
        across(top - 0.046, 0.0006, 0.45, wide / 2 - thin * 0.34);
        fill(u - 0.0028, foot + 0.016, 0.0056, 0.0056, print, 0.4);
        break;
      }
      case "block": {
        const shade = ["#a88c68", "#77806f", "#5c6670", "#9a6b51"][(index + which) % 4];
        fill(left, foot - 0.004, wide, height * 0.3, shade, jacket ? 0.9 : 0.35);
        const long = text(title, top - height * 0.09, letter * 1.05, 0.85);
        smallPrint(top - height * 0.09 - long - 0.012, 0.028, letter * 0.42, 0.6);
        fill(u - 0.0025, foot + 0.012, 0.005, 0.005, jacket ? "#f0eadc" : print, 0.7);
        break;
      }
      case "plain":
        fill(u - 0.002, foot + 0.018, 0.004, 0.004, print, 0.35);
    }
  }
}
