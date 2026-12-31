/**
 * Tells ink from paper. What counts is how much darker a pixel is than the
 * paper around it, so uneven light, gray scans and colored rooms don't matter,
 * and white lines on a dark ground are turned around first.
 */
import { aroundSheet } from "./table";

/** Four bytes per pixel, as a canvas gives them. */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export type InkMap = {
  width: number;
  height: number;
  /** How much darker than its paper every pixel is, 0 to 255. */
  ink: Uint8Array;
  /** What the darkest strokes reach. */
  full: number;
  /** Spread of the values on bare paper. */
  noise: number;
  /** Light lines on a dark ground. */
  inverted: boolean;
};

/** Paper is told from walls by looking this far around, as a share of the long side: wider than any wall. */
const AROUND = 1 / 12;
/** Colored rooms and closets are wider than this. */
const COLORED = 1 / 40;
/** Colors keep at least this share of the paper's light; anything darker is a wall. */
const LIGHT = 0.74;
/** More noise than this is smoothed before looking for lines. */
const NOISY = 5;

/** Value below which a share of all pixels lies. */
export function percentile(counts: ArrayLike<number>, share: number) {
  let total = 0;
  for (let i = 0; i < counts.length; i += 1) total += counts[i];
  let sum = 0;
  for (let i = 0; i < counts.length; i += 1) {
    sum += counts[i];
    if (sum > total * share) return i;
  }
  return counts.length - 1;
}

function brightness({ width, height, data }: Pixels) {
  const light = new Uint8Array(width * height);
  let clear = 0;
  let bright = 0;
  let seen = 0;
  for (let p = 0; p < data.length; p += 28) {
    seen += 1;
    if (data[p + 3] < 128) clear += 1;
    else bright += data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11;
  }
  // Light lines on nothing at all are meant for a dark ground.
  const ground = clear > seen / 2 && bright > 170 * (seen - clear) ? 0 : 255;
  for (let i = 0, p = 0; i < light.length; i += 1, p += 4) {
    const value = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    const alpha = data[p + 3];
    light[i] = alpha === 255 ? value : (value * alpha + ground * (255 - alpha)) / 255;
  }
  return light;
}

/**
 * Whether light lines are drawn on a dark ground: then hardly any square of the
 * picture is light all over. A sheet of paper on a dark table has plenty.
 */
function isDark(light: Uint8Array, width: number, height: number) {
  const counts = new Uint32Array(256);
  for (let i = 0; i < light.length; i += 3) counts[light[i]] += 1;
  const middle = (percentile(counts, 0.003) + percentile(counts, 0.997)) / 2;
  let [plain, dark, all] = [0, 0, 0];
  for (let top = 0; top + 8 <= height; top += 8) {
    for (let left = 0; left + 8 <= width; left += 8) {
      let above = 0;
      for (let y = top; y < top + 8; y += 1) for (let i = y * width + left; i < y * width + left + 8; i += 1) if (light[i] > middle) above += 1;
      all += 1;
      if (above > 62) plain += 1;
      else if (above < 2) dark += 1;
    }
  }
  return middle < 160 && dark > all * 0.35 && plain < all * 0.22;
}

/** Highest (or lowest) value within `reach` cells, along rows and then columns. */
function spread(values: Float32Array, width: number, height: number, reach: number, pick: (a: number, b: number) => number) {
  let from = values;
  for (const [step, length, lines, next] of [[1, width, height, width], [width, height, width, 1]]) {
    const out = new Float32Array(values.length);
    for (let line = 0; line < lines; line += 1) {
      for (let i = 0; i < length; i += 1) {
        let best = from[line * next + i * step];
        for (let j = Math.max(0, i - reach); j <= Math.min(length - 1, i + reach); j += 1) best = pick(best, from[line * next + j * step]);
        out[line * next + i * step] = best;
      }
    }
    from = out;
  }
  return from;
}

/** The light of the paper in every square of `size` pixels, with walls and lines taken away. */
function paperLight(light: Uint8Array, width: number, height: number, size: number) {
  const [columns, rows] = [Math.ceil(width / size), Math.ceil(height / size)];
  const levels = new Float32Array(columns * rows);
  const counts = new Uint16Array(32);
  const sums = new Float64Array(32);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      counts.fill(0);
      sums.fill(0);
      let total = 0;
      for (let y = row * size; y < Math.min(height, (row + 1) * size); y += 1) {
        for (let x = column * size; x < Math.min(width, (column + 1) * size); x += 1) {
          const value = light[y * width + x];
          counts[value >> 3] += 1;
          sums[value >> 3] += value;
          total += 1;
        }
      }
      // The brighter half: lines cover less than that.
      let [count, sum] = [0, 0];
      for (let i = 31; i >= 0 && count < total / 2; i -= 1) {
        count += counts[i];
        sum += sums[i];
      }
      levels[row * columns + column] = sum / Math.max(1, count);
    }
  }
  const long = Math.max(columns, rows);
  const filled = (share: number) => {
    const reach = Math.max(1, Math.round((long * share) / 2));
    return spread(spread(levels, columns, rows, reach, Math.max), columns, rows, reach, Math.min);
  };
  const [wide, near] = [filled(AROUND), filled(COLORED)];
  const usual = Float32Array.from(wide).sort()[wide.length >> 1];
  const paper = wide.map((value, i) => Math.max(1, usual * 0.5, near[i] >= value * LIGHT ? near[i] : value));
  // Without this the squares would show as steps.
  const smooth = new Float32Array(paper.length);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      let [sum, count] = [0, 0];
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y += 1) {
        for (let x = Math.max(0, column - 1); x <= Math.min(columns - 1, column + 1); x += 1) {
          sum += paper[y * columns + x];
          count += 1;
        }
      }
      smooth[row * columns + column] = sum / count;
    }
  }
  return { paper: smooth, columns, rows, around: aroundSheet(near, levels, { columns, rows }) };
}

/** Evens out noise with a small soft brush. */
function smoothed(ink: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(ink.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let i = y * width + 1; i < (y + 1) * width - 1; i += 1) {
      const sides = ink[i - 1] + ink[i + 1] + ink[i - width] + ink[i + width];
      const edges = ink[i - width - 1] + ink[i - width + 1] + ink[i + width - 1] + ink[i + width + 1];
      out[i] = (ink[i] * 4 + sides * 2 + edges + 8) >> 4;
    }
  }
  return out;
}

export function inkOf(pixels: Pixels): InkMap {
  const { width, height } = pixels;
  const light = brightness(pixels);
  const inverted = isDark(light, width, height);
  if (inverted) for (let i = 0; i < light.length; i += 1) light[i] = 255 - light[i];
  const size = Math.max(width, height) > 1200 ? 8 : 4;
  const { paper, columns, rows, around } = paperLight(light, width, height, size);

  let ink: Uint8Array = new Uint8Array(light.length);
  const steps = new Uint32Array(256);
  const line = new Float32Array(columns + 1);
  for (let y = 0; y < height; y += 1) {
    const v = Math.max(0, Math.min(rows - 1, (y + 0.5) / size - 0.5));
    const row = Math.min(rows - 1, Math.floor(v));
    const below = Math.min(rows - 1, row + 1);
    for (let i = 0; i < columns; i += 1) line[i] = paper[row * columns + i] * (1 - v + row) + paper[below * columns + i] * (v - row);
    line[columns] = line[columns - 1];
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      const u = Math.max(0, Math.min(columns - 1, (x + 0.5) / size - 0.5));
      const column = u | 0;
      const ground = line[column] + (line[column + 1] - line[column]) * (u - column);
      const value = 255 - (light[i] * 255) / ground;
      ink[i] = value > 0 && !around?.[Math.floor(y / size) * columns + Math.floor(x / size)] ? value : 0;
      if (x > 1 && (x + y) % 3 === 0 && value < 40) steps[Math.min(255, Math.round((Math.abs(light[i] - light[i - 2]) * 255) / ground))] += 1;
    }
  }
  // The median step between neighbors, as the spread of a bell curve.
  const total = steps.reduce((sum, count) => sum + count, 0);
  let [index, before] = [0, 0];
  while (index < 255 && before + steps[index] < total / 2) before += steps[index++];
  const median = steps[0] > total * 0.7 ? 0 : index - 0.5 + (total / 2 - before) / Math.max(1, steps[index]);
  let noise = Math.max(0, median) / 0.954;
  if (noise > NOISY) {
    ink = smoothed(ink, width, height);
    noise *= 0.45;
  }

  const counts = new Uint32Array(256);
  const least = Math.max(40, noise * 5);
  for (let i = 0; i < ink.length; i += 1) if (ink[i] > least) counts[ink[i]] += 1;
  return { width, height, ink, full: Math.max(90, percentile(counts, 0.95)), noise, inverted };
}

/** Ink between the pixels. The middle of the first pixel is at 0.5, 0.5. */
export function inkAt({ ink, width, height }: InkMap, x: number, y: number) {
  const [u, v] = [x - 0.5, y - 0.5];
  const [column, row] = [Math.floor(u), Math.floor(v)];
  if (column < 0 || row < 0 || column >= width - 1 || row >= height - 1) return 0;
  const [s, t] = [u - column, v - row];
  const i = row * width + column;
  return (ink[i] * (1 - s) + ink[i + 1] * s) * (1 - t) + (ink[i + width] * (1 - s) + ink[i + width + 1] * s) * t;
}
