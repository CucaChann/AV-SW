/**
 * The garden outside, painted once for each kind of light: sun, sky and its own
 * lamps. The pictures show the same garden and are added up, each as strong as
 * its light is at the moment (see `outdoors.ts`).
 */

export const GARDEN_WIDTH = 2048;
export const GARDEN_HEIGHT = 1024;
/** Row of the horizon: a touch below eye level, as seen from a raised ground floor. */
export const HORIZON = 524;
/** Pixels per degree. */
export const DEGREE = GARDEN_WIDTH / 360;

/** RGBA pixels, top row first. */
export type Painted = Uint8ClampedArray;

export type GardenMaps = {
  /** What white sunlight and white skylight make of the garden. Where the sky shows, they are transparent. */
  sun: Painted;
  sky: Painted;
  /** Garden lights, lit windows of far houses and, in front of the sky, stars. */
  lamps: Painted;
};

type Palette = {
  hills: string;
  woods: [string, string];
  /** Dark to light. */
  leaves: string[];
  trunk: string;
  /** From the horizon to the house. */
  lawn: [string, string];
  terrace: string;
  water: string;
  /** Trees with a lamp at their foot; without it, all are the same. */
  lit?: { leaves: string[]; trunk: string };
};

// Greens are grayer than leaves really are: outdoors is overexposed in an interior photo, and pales.
const SUNLIT: Palette = {
  hills: "#8d9a86",
  woods: ["#65755a", "#8b996f"],
  leaves: ["#36422a", "#5f7142", "#93a35f", "#c6cd8e"],
  trunk: "#75695a",
  lawn: ["#b4bb7f", "#9aa565"],
  terrace: "#ddd4c2",
  water: "#9ec9cb",
};

const SKYLIT: Palette = {
  hills: "#8a968f",
  woods: ["#5b6a56", "#6c7a62"],
  leaves: ["#35402d", "#56654a", "#72805b", "#8c9871"],
  trunk: "#5f584c",
  lawn: ["#949f70", "#838e60"],
  terrace: "#c2bbad",
  water: "#7fa3a8",
};

const LAMPLIT: Palette = {
  hills: "#000000",
  woods: ["#000000", "#000000"],
  leaves: ["#000000"],
  trunk: "#000000",
  lawn: ["#000000", "#050403"],
  terrace: "#1c150d",
  water: "#2a949e",
  lit: { leaves: ["#0d0a05", "#3a2c15", "#86683a", "#e0b878"], trunk: "#c99a5c" },
};

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function blankCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const FIRST = GARDEN_WIDTH / 2;

/** The garden all the way around: the left and right edges meet. */
function paintGarden(look: Palette, c: CanvasRenderingContext2D) {
  const WIDTH = GARDEN_WIDTH;
  const HEIGHT = GARDEN_HEIGHT;
  const r = random(7919);
  const between = (from: number, to: number) => from + (to - from) * r();
  const gradient = (y0: number, y1: number, stops: Array<[number, string]>) => {
    const fill = c.createLinearGradient(0, y0, 0, y1);
    for (const [stop, color] of stops) fill.addColorStop(stop, color);
    return fill;
  };
  const blob = (x: number, y: number, rx: number, ry: number, color: string) => {
    c.fillStyle = color;
    for (const wrap of [-WIDTH, 0, WIDTH]) {
      if (x + wrap + rx < 0 || x + wrap - rx > WIDTH) continue;
      c.beginPath();
      c.ellipse(x + wrap, y, rx, ry, 0, 0, 6.3);
      c.fill();
    }
  };
  /** A rolling outline that joins up with itself. */
  const ridge = (base: number, height: number, color: string, waves: number) => {
    const parts = Array.from({ length: 5 }, (_, k) => ({ f: waves * (k + 1) + Math.floor(r() * 3), a: 1 / (k + 1.5), p: r() * 6.28 }));
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, HEIGHT);
    for (let x = 0; x <= WIDTH; x += 8) {
      const angle = (x / WIDTH) * Math.PI * 2;
      c.lineTo(x, base - height * (0.6 + 0.3 * parts.reduce((sum, w) => sum + w.a * Math.sin(angle * w.f + w.p), 0)));
    }
    c.lineTo(WIDTH, HEIGHT);
    c.fill();
  };
  /** Leaves catch the light on top and to one side, or from a lamp below; the other side of every clump stays dark. */
  const crown = (x: number, y: number, w: number, h: number, lobes: number, lamp: boolean) => {
    const leaves = lamp && look.lit ? look.lit.leaves : look.leaves;
    const above = lamp && look.lit ? -1 : 1;
    const clumps = Array.from({ length: lobes }, () => {
      const angle = r() * 6.283;
      const out = Math.sqrt(r()) * 0.34;
      return { x: x + Math.cos(angle) * out * w, y: y + Math.sin(angle) * out * h, w: w * between(0.32, 0.56), h: h * between(0.26, 0.46) };
    }).sort((a, b) => b.y - a.y);
    for (const clump of clumps) {
      const count = Math.round(26 + clump.w * 0.9);
      // A lamp at the foot reaches the lowest branches best.
      const reach = above > 0 ? 0 : ((clump.y - y) / h) * 0.9 - 0.05;
      for (let i = 0; i < count; i += 1) {
        const angle = r() * 6.283;
        const out = Math.sqrt(r());
        const dx = Math.cos(angle) * out;
        const dy = Math.sin(angle) * out;
        const tone = 0.42 - above * dy * 0.36 + dx * 0.12 + reach + between(-0.26, 0.26);
        const size = between(1.6, 5.2);
        blob(clump.x + dx * clump.w * 0.5, clump.y + dy * clump.h * 0.5, size * 1.2, size, leaves[Math.min(leaves.length - 1, Math.max(0, Math.floor(tone * leaves.length)))]);
      }
    }
  };

  // Far away, the air in between takes over: the sky shows through hills.
  c.globalAlpha = 0.5;
  ridge(HORIZON + 4, 5 * DEGREE, look.hills, 3);
  c.globalAlpha = 0.82;
  ridge(HORIZON + 6, 4.4 * DEGREE, look.woods[0], 7);
  c.globalAlpha = 1;
  for (let i = 0; i < 240; i += 1) {
    const size = between(4, 12);
    blob(r() * WIDTH, HORIZON - between(-0.4, 3.4) * DEGREE, size, size * 0.8, look.woods[r() < 0.6 ? 0 : 1]);
  }

  c.fillStyle = gradient(HORIZON, HORIZON + 24 * DEGREE, [[0, look.lawn[0]], [1, look.lawn[1]]]);
  c.fillRect(0, HORIZON, WIDTH, HEIGHT - HORIZON);
  // Mown lawn is never one color: long soft patches, thinner toward the horizon.
  c.globalAlpha = 0.1;
  for (let i = 0; i < 240; i += 1) {
    const down = between(0.02, 1) ** 1.6;
    blob(r() * WIDTH, HORIZON + down * 24 * DEGREE, 30 + 130 * down, 2 + 14 * down, look.leaves[r() < 0.5 ? 0 : look.leaves.length - 1]);
  }
  c.globalAlpha = 1;

  // A pool on two sides, seen flat from the house.
  for (const middle of [FIRST * 0.52, FIRST * 1.52]) {
    const top = HORIZON + 8.5 * DEGREE;
    const bottom = HORIZON + 12.5 * DEGREE;
    c.fillStyle = look.terrace;
    c.beginPath();
    for (const [x, y] of [[-17, top - 5], [17, top - 5], [25.5, bottom + 9], [-25.5, bottom + 9]]) c.lineTo(middle + x * DEGREE, y);
    c.fill();
    c.fillStyle = gradient(top, bottom, [[0, look.water], [1, look.water]]);
    c.beginPath();
    for (const [x, y] of [[-15, top], [15, top], [22, bottom], [-22, bottom]]) c.lineTo(middle + x * DEGREE, y);
    c.fill();
  }

  // Trees in rows, far to near, with sky between them.
  for (const { trees, low, high } of [{ trees: 34, low: 5, high: 10 }, { trees: 19, low: 9, high: 17 }, { trees: 7, low: 18, high: 27 }]) {
    for (let i = 0; i < trees; i += 1) {
      const x = ((i + between(0.05, 0.95)) / trees) * WIDTH;
      const height = between(low, high) * DEGREE;
      const foot = HORIZON + (0.8 + height / DEGREE / 5.5) * DEGREE;
      const width = height * between(0.55, 1.05);
      const lamp = trees < 30 && i % 2 === 0;
      c.globalAlpha = 0.24;
      blob(x + width * 0.1, foot, width * 0.6, height * 0.035, look.leaves[0]);
      c.globalAlpha = 1;
      c.fillStyle = lamp && look.lit ? look.lit.trunk : look.trunk;
      for (const wrap of [-WIDTH, 0, WIDTH]) c.fillRect(x + wrap - height * 0.014, foot - height * 0.45, height * 0.028, height * 0.45);
      crown(x, foot - height * 0.62, width, height * 0.76, 6 + Math.round(height / 14), lamp);
    }
  }
  // Shrubs along the garden's edge.
  for (let x = 0; x < WIDTH; x += 22) if (Math.sin((x / WIDTH) * 6.283 * 4 + 1) > -0.5) crown(x, HORIZON + between(2.2, 3.4) * DEGREE, between(34, 60), between(2.6, 5) * DEGREE, 2, false);

  // The terrace the windows open onto.
  c.fillStyle = gradient(HORIZON + 21 * DEGREE, HORIZON + 23 * DEGREE, [[0, `${look.terrace}00`], [1, look.terrace]]);
  c.fillRect(0, HORIZON + 21 * DEGREE, WIDTH, HEIGHT);
}

/** Soft round lights: path lights with their pools on the lawn, windows and street lamps far away. */
function paintLamps(c: CanvasRenderingContext2D) {
  const r = random(104729);
  const glow = (x: number, y: number, rx: number, ry: number, color: string, strength: number, core: number) => {
    c.save();
    c.translate(x, y);
    c.scale(1, ry / rx);
    const disc = c.createRadialGradient(0, 0, rx * core, 0, 0, rx);
    disc.addColorStop(0, color);
    disc.addColorStop(1, `${color}00`);
    c.globalAlpha = strength;
    c.fillStyle = disc;
    c.fillRect(-rx, -rx, rx * 2, rx * 2);
    c.restore();
  };
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 26; i += 1) {
    const x = ((i + 0.3 + r() * 0.4) / 26) * GARDEN_WIDTH;
    const down = i % 2 === 0 ? 7 + r() * 2 : 15 + r() * 3;
    const y = HORIZON + down * DEGREE;
    glow(x, y, down * 4.2, down * 1.1, "#ffc98a", 0.5, 0);
    glow(x, y - down * 0.75, down * 0.32, down * 0.32, "#ffe9c4", 0.95, 0.4);
  }
  const colors = ["#ffd7a0", "#ffc27a", "#fff0d8", "#ffb35c"];
  for (let i = 0; i < 64; i += 1) {
    const size = 2.5 + r() * 7;
    glow(r() * GARDEN_WIDTH, HORIZON - 26 + r() * 40, size, size, colors[Math.floor(r() * colors.length)], 0.2 + r() * 0.55, 0.6);
  }
}

function paintStars(c: CanvasRenderingContext2D) {
  const r = random(15485863);
  for (let i = 0; i < 620; i += 1) {
    // Evenly over the sky, not over the picture, which is stretched at the top.
    const height = (Math.asin(r()) * 180) / Math.PI;
    const size = 0.55 + r() ** 8 * 0.7;
    c.globalAlpha = 0.12 + 0.88 * r() ** 4;
    c.fillStyle = r() < 0.75 ? "#dfe8ff" : "#ffe9d0";
    c.beginPath();
    c.ellipse(r() * GARDEN_WIDTH, HORIZON - height * DEGREE, size / Math.max(0.15, Math.cos((height * Math.PI) / 180)), size, 0, 0, 6.3);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** Out of focus. Shrinking and enlarging blurs in every browser; canvas filters don't. */
function soften(source: HTMLCanvasElement) {
  const small = blankCanvas(GARDEN_WIDTH / 4, GARDEN_HEIGHT / 4);
  const result = blankCanvas(GARDEN_WIDTH, GARDEN_HEIGHT);
  const s = small.getContext("2d");
  const c = result.getContext("2d");
  if (!s || !c) return null;
  s.imageSmoothingQuality = "high";
  s.drawImage(source, 0, 0, small.width, small.height);
  c.imageSmoothingQuality = "high";
  c.drawImage(small, 0, 0, GARDEN_WIDTH, GARDEN_HEIGHT);
  return c;
}

function painted(draw: (c: CanvasRenderingContext2D) => void, after?: (c: CanvasRenderingContext2D) => void): Painted {
  const canvas = blankCanvas(GARDEN_WIDTH, GARDEN_HEIGHT);
  const c = canvas.getContext("2d");
  if (c) draw(c);
  const soft = c && soften(canvas);
  if (!soft) return new Uint8ClampedArray(GARDEN_WIDTH * GARDEN_HEIGHT * 4);
  after?.(soft);
  return soft.getImageData(0, 0, GARDEN_WIDTH, GARDEN_HEIGHT).data;
}

/** Each picture is painted when it is first needed: a room by night never needs the sunny one. */
export function createGarden(): GardenMaps {
  const maps: Partial<GardenMaps> = {};
  return {
    get sun() {
      return (maps.sun ??= painted((c) => paintGarden(SUNLIT, c)));
    },
    get sky() {
      return (maps.sky ??= painted((c) => paintGarden(SKYLIT, c)));
    },
    get lamps() {
      return (maps.lamps ??= painted(
        (c) => paintGarden(LAMPLIT, c),
        (c) => {
          // Behind everything that stands in front of them, and sharp.
          c.globalCompositeOperation = "destination-over";
          paintStars(c);
          paintLamps(c);
        },
      ));
    },
  };
}
