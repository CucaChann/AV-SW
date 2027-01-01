/** Turns the draughtsman's strokes into pictures as they come in: sharp exports, scans, photos of paper, colored plans, blueprints. */
import { boundsOf, isInside, toward } from "../../geometry";
import type { Strokes } from "../../testing/draw";
import type { Point } from "../../types";
import type { Pixels } from "../trace/ink";

export type Paper = {
  /** Pixels for one metre. */
  scale: number;
  /** Turned clockwise, degrees. */
  turn?: number;
  /** Softness, pixels. */
  blur?: number;
  /** Spread of the grain, as a share of white. */
  noise?: number;
  /** Specks of dirt in every million pixels. */
  specks?: number;
  /** Share of the light that is missing in the darkest corner. */
  shadow?: number;
  /** Rooms in pastel colors: their outlines, metres. */
  rooms?: Point[][];
  /** Light lines on black or on blue. */
  ground?: "black" | "blue";
  /** Steps of the blocks a JPEG file is made of, as its quality from 1 to 100. */
  jpeg?: number;
  /** Color of walls that are filled, 0 to 1. */
  shade?: number;
  /** Paper around the drawing, metres. */
  margin?: number;
};

export type Print = { pixels: Pixels; /** Where a place in the building is on the picture. */ put(p: Point): Point };

/** Letters as strokes on a field 4 wide and 6 high: pairs of x and y. */
const LETTERS: Readonly<Record<string, string>> = {
  A: "062046 1434", B: "0600304133033344453606", C: "4130100105163645", D: "06003041453606", E: "40000646 0333", F: "400006 0333", G: "41301001051636454323", H: "0006 4046 0343",
  I: "2026", J: "4045361605", K: "0006 400346", L: "000646", M: "0600234046", N: "06004640", O: "103041453616050110", P: "06003041423303", Q: "103041453616050110 2446", R: "06003041423303 2346",
  S: "413010010213334445361605", T: "0040 2026", U: "000516364540", V: "002640", W: "0016233640", X: "0046 4006", Y: "002340 2326", Z: "00400646",
  0: "103041453616050110", 1: "112026", 2: "01103041420646", 3: "0110304142334445361605", 4: "300444 3036", 5: "4000023344453606", 6: "30100105163645443303", 7: "004016", 8: "103041331301 10", 9: "4330100102134340 4536",
  "'": "2021", '"': "1011 3031", "-": "1333", ".": "2526", "/": "0640",
};

const PASTELS = [[250, 226, 214], [221, 235, 247], [226, 240, 217], [255, 242, 204], [237, 226, 246], [217, 217, 214]];

/** Even spread of numbers from 0 to 1 that is the same every time. */
export function dice(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How much of a pixel at `at` lies between two borders. */
const between = (at: number, low: number, high: number) => Math.max(0, Math.min(high, at + 0.5) - Math.max(low, at - 0.5));

class Canvas {
  readonly data: Float32Array;

  constructor(readonly width: number, readonly height: number, ground: readonly number[]) {
    this.data = new Float32Array(width * height * 3);
    for (let i = 0; i < this.data.length; i += 1) this.data[i] = ground[i % 3];
  }

  paint(points: Point[], around: number, color: readonly number[], cover: (x: number, y: number) => number) {
    const { left, right, top, bottom } = boundsOf(points);
    for (let y = Math.max(0, Math.floor(top - around)); y < Math.min(this.height, bottom + around); y += 1) {
      for (let x = Math.max(0, Math.floor(left - around)); x < Math.min(this.width, right + around); x += 1) {
        const share = Math.min(1, cover(x + 0.5, y + 0.5));
        if (share > 0) for (let k = 0; k < 3; k += 1) this.data[(y * this.width + x) * 3 + k] += (color[k] - this.data[(y * this.width + x) * 3 + k]) * share;
      }
    }
  }

  line(a: Point, b: Point, pen: number, color: readonly number[]) {
    const [dx, dy] = toward(a, b);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.paint([a, b], pen / 2 + 1, color, (x, y) => between((x - a[0]) * -dy + (y - a[1]) * dx, -pen / 2, pen / 2) * between((x - a[0]) * dx + (y - a[1]) * dy, 0, length));
  }

  arc([cx, cy]: Point, radius: number, from: number, to: number, pen: number, color: readonly number[]) {
    this.paint([[cx - radius, cy - radius], [cx + radius, cy + radius]], pen / 2 + 1, color, (x, y) => {
      const angle = (((Math.atan2(y - cy, x - cx) * 180) / Math.PI - from) % 360 + 360) % 360;
      return angle <= to - from ? between(Math.hypot(x - cx, y - cy) - radius, -pen / 2, pen / 2) : 0;
    });
  }

  /** An area without inner corners. */
  fill(outline: Point[], color: readonly number[]) {
    const sides = outline.map((a, i) => ({ a, d: toward(a, outline[(i + 1) % outline.length]) }));
    this.paint(outline, 1, color, (x, y) => 0.5 - Math.max(...sides.map(({ a, d }) => (x - a[0]) * d[1] - (y - a[1]) * d[0])));
  }
}

function blurred(data: Float32Array, width: number, height: number, sigma: number) {
  const reach = Math.ceil(sigma * 3);
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let from = data;
  for (const across of [true, false]) {
    const out = new Float32Array(data.length);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let k = -reach; k <= reach; k += 1) {
      const [u, v] = across ? [Math.min(width - 1, Math.max(0, x + k)), y] : [x, Math.min(height - 1, Math.max(0, y + k))];
      for (let c = 0; c < 3; c += 1) out[(y * width + x) * 3 + c] += (from[(v * width + u) * 3 + c] * weights[k + reach]) / sum;
    }
    from = out;
  }
  return from;
}

/** The steps that brightness is rounded to in JPEG files, by how fine the pattern is. */
const STEPS = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100,
  103, 99,
];
const WAVES = Array.from({ length: 64 }, (_, i) => Math.cos((((i % 8) * 2 + 1) * (i >> 3) * Math.PI) / 16) * (i < 8 ? Math.SQRT1_2 : 1) * 0.5);

/** Leaves the marks that saving as a JPEG file does. */
function pressed(data: Float32Array, width: number, height: number, quality: number) {
  const scale = quality < 50 ? 50 / quality : 2 - quality / 50;
  const [block, waves] = [new Float32Array(64), new Float32Array(64)];
  /** Rows into waves and back, twice: along and across. */
  const turn = (back: boolean) => {
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 8; i += 1) for (let u = 0; u < 8; u += 1) {
        let sum = 0;
        for (let x = 0; x < 8; x += 1) sum += block[i * 8 + x] * (back ? WAVES[x * 8 + u] : WAVES[u * 8 + x]);
        waves[u * 8 + i] = sum;
      }
      block.set(waves);
    }
  };
  for (let c = 0; c < 3; c += 1) for (let top = 0; top < height; top += 8) for (let left = 0; left < width; left += 8) {
    const at = (i: number) => (Math.min(height - 1, top + (i >> 3)) * width + Math.min(width - 1, left + (i % 8))) * 3 + c;
    for (let i = 0; i < 64; i += 1) block[i] = data[at(i)] - 128;
    turn(false);
    for (let i = 0; i < 64; i += 1) {
      const step = Math.max(1, STEPS[i] * scale);
      block[i] = Math.round(block[i] / step) * step;
    }
    turn(true);
    for (let i = 0; i < 64; i += 1) if (top + (i >> 3) < height && left + (i % 8) < width) data[at(i)] = block[i] + 128;
  }
}

export function print(strokes: Strokes, paper: Paper): Print {
  const { scale, turn = 0, blur = 0, noise = 0, specks = 0, shadow = 0, rooms = [], ground, jpeg = 100, shade, margin = 0.7 } = paper;
  const angle = (turn * Math.PI) / 180;
  const spin = ([x, z]: Point): Point => [(x * Math.cos(angle) - z * Math.sin(angle)) * scale, (x * Math.sin(angle) + z * Math.cos(angle)) * scale];
  const all = [...strokes.lines.flatMap(({ a, b }) => [a, b]), ...strokes.fills.flatMap(({ outline }) => outline), ...strokes.texts.map(({ at }) => at), ...strokes.arcs.flatMap(({ center: [x, z], radius }): Point[] => [[x - radius, z - radius], [x + radius, z + radius]])];
  const { left, right, top, bottom } = boundsOf(all.map(spin));
  const put = (p: Point): Point => {
    const [x, y] = spin(p);
    return [x - left + margin * scale, y - top + margin * scale];
  };
  const [width, height] = [Math.ceil(right - left + 2 * margin * scale), Math.ceil(bottom - top + 2 * margin * scale)];
  const canvas = new Canvas(width, height, ground === "blue" ? [24, 62, 130] : ground === "black" ? [12, 12, 14] : [255, 255, 255]);
  const ink = (dark: number) => Array.from({ length: 3 }, () => (ground ? 255 - dark * 120 : dark * 255));
  rooms.forEach((outline, i) => {
    const points = outline.map(put);
    canvas.paint(points, 0, PASTELS[i % PASTELS.length], (x, y) => (isInside(points, [x, y]) ? 1 : 0));
  });
  for (const { outline, shade: usual } of strokes.fills) canvas.fill(outline.map(put), ink(shade ?? usual));
  for (const { a, b, pen } of strokes.lines) canvas.line(put(a), put(b), pen * scale, ink(0.08));
  for (const { center, radius, from, to, pen } of strokes.arcs) canvas.arc(put(center), radius * scale, from + turn, to + turn, pen * scale, ink(0.08));
  for (const { text, at, height: tall, turn: own } of strokes.texts) {
    const [c, s] = [Math.cos((own * Math.PI) / 180), Math.sin((own * Math.PI) / 180)];
    [...text].forEach((letter, i) => {
      const place = (x: number, y: number): Point => {
        const [u, v] = [((i - text.length / 2) * 0.86 + (x / 6) * 0.95 + 0.1) * tall, (y / 6 - 0.5) * tall];
        return put([at[0] + u * c - v * s, at[1] + u * s + v * c]);
      };
      for (const track of (LETTERS[letter.toUpperCase()] ?? "").split(" ")) {
        for (let k = 0; k + 3 < track.length; k += 2) canvas.line(place(Number(track[k]), Number(track[k + 1])), place(Number(track[k + 2]), Number(track[k + 3])), Math.max(1, tall * 0.1 * scale), ink(0.1));
      }
    });
  }

  let { data } = canvas;
  const roll = dice(7);
  for (let i = 0; i < (specks * width * height) / 1e6; i += 1) {
    const [x, y, size] = [roll() * width, roll() * height, 0.6 + roll() * 1.6];
    canvas.paint([[x, y]], size + 1, ink(0.3), (u, v) => size + 0.5 - Math.hypot(u - x, v - y));
  }
  if (blur > 0) data = blurred(data, width, height, blur);
  for (let i = 0; i < width * height; i += 1) {
    const light = 1 - shadow * ((i % width) / width) * (Math.floor(i / width) / height);
    const grain = noise > 0 ? Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll()) * noise * 255 : 0;
    // Paper in a photo is gray at best.
    for (let c = 0; c < 3; c += 1) data[i * 3 + c] = data[i * 3 + c] * light * (shadow > 0 ? 0.86 : 1) + (shadow > 0 ? 18 : 0) + grain;
  }
  if (jpeg < 100) pressed(data, width, height, jpeg);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) out.set([data[i * 3], data[i * 3 + 1], data[i * 3 + 2], 255], i * 4);
  return { pixels: { width, height, data: out }, put };
}

/** The picture that a phone takes of a sheet on a gray table by the window, when its upper and its left edge are turned away from the phone by so many degrees. */
export function photograph({ width: wide, height: high, data }: Pixels, upper: number, left: number): Pixels {
  const [width, height] = [wide, high].map((size) => Math.round(size * 1.16));
  const lens = Math.hypot(width, height) * 0.6;
  const [su, cu, sl, cl] = [upper, left].flatMap((degrees) => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]);
  // Where the sheet's right side, its lower edge and its front are turned to. It is as far away as the lens is long.
  const [right, down, front] = [[cl, 0, -sl], [-su * sl, cu, -su * cl], [sl * cu, su, cl * cu]];
  const seen = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) {
    const ray = [(i % width) - width / 2, Math.floor(i / width) - height / 2, lens];
    const on = (d: number[]) => ray[0] * d[0] + ray[1] * d[1] + ray[2] * d[2];
    const far = (lens * front[2]) / on(front);
    const [x, y] = [on(right) * far - lens * right[2] + wide / 2, on(down) * far - lens * down[2] + high / 2];
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    const inside = x0 >= 0 && y0 >= 0 && x0 < wide - 1 && y0 < high - 1;
    const at = (y0 * wide + x0) * 4;
    for (let k = 0; k < 3; k += 1) {
      const [above, below] = [at, at + wide * 4].map((row) => data[row + k] * (1 - x + x0) + data[row + 4 + k] * (x - x0));
      seen[i * 4 + k] = inside ? above * (1 - y + y0) + below * (y - y0) : 80 + (40 * (i % width)) / width;
    }
  }
  return { width, height, data: seen };
}
