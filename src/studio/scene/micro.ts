/**
 * The smallest structure of materials: pores in wood, the marks of a paint
 * roller, brush strokes in metal, threads in cloth. Photos of surfaces stop at a
 * millimetre or two, and up close that is where a picture starts to look made
 * up. The app draws this structure itself, so there is nothing to download.
 *
 * Every picture repeats without a seam and holds deviations from the average,
 * so a surface keeps its color, roughness and light when they are added.
 */
import { seededNumbers } from "./meshBuilder";

export type MicroKind = "pores" | "stipple" | "grit" | "polish" | "brushed" | "weave" | "pebble" | "crease" | "holes";

/** How much of it a material shows, as typical deviations. */
export type Micro = {
  kind: MicroKind;
  /** Slope of the surface: 0.05 leans it about three degrees. */
  slope: number;
  /** Shares of its roughness and of its color. */
  rough: number;
  tone: number;
};

/** Slow changes over a hand or an arm's length: no wall or door is the same all over. */
export type Clouds = {
  /** Shares of the color and of the roughness. */
  tone: number;
  rough: number;
  /** Slope: what makes reflections in lacquer and polished stone swim a little. */
  wave: number;
};

/** Pixels along each side of a picture, a power of two. */
export const MICRO_SIZE = 512;
export const CLOUD_SIZE = 256;
/** What a picture covers, metres along u and v. Grain, strokes and boards run along v. */
export const MICRO_TILE: Record<MicroKind, readonly [number, number]> = {
  pores: [0.13, 0.42],
  stipple: [0.27, 0.27],
  grit: [0.19, 0.19],
  polish: [0.43, 0.43],
  brushed: [0.055, 0.47],
  weave: [0.046, 0.046],
  pebble: [0.13, 0.13],
  crease: [0.79, 0.93],
  holes: [0.14, 0.14 * Math.sqrt(0.75)],
};
export const CLOUD_TILE = 3.1;
export const MICRO_KINDS = Object.keys(MICRO_TILE) as MicroKind[];

/** Deviations of this many times the typical one are the largest that are kept. */
export const MICRO_RANGE = 3.2;
/** The byte that stands for no deviation, and the deviation of one step. */
export const MICRO_MIDDLE = 128;
export const MICRO_STEP = MICRO_RANGE / 127;

type Field = Float32Array;

/** One layer of a picture: height of the surface, how rough it is, and how light. Each on its own scale. */
type Layers = { height: Field; rough: Field; tone: Field };

/** Slopes along u and v, roughness and tone for each pixel; the first row is at v = 0. */
export function microPicture(kind: MicroKind): Uint8Array {
  const [across, along] = MICRO_TILE[kind];
  return pack(DRAW[kind](), MICRO_SIZE, across / MICRO_SIZE, along / MICRO_SIZE);
}

export function cloudPicture(): Uint8Array {
  const size = CLOUD_SIZE;
  const mottled = (seed: string) => mix([smooth(noise(seed, size), size, 2), 0.5], [smooth(noise(`${seed}2`, size), size, 6), 0.4], [smooth(noise(`${seed}3`, size), size, 16), 0.35]);
  return pack({ height: smooth(noise("wave", size), size, 5), rough: mottled("smudge"), tone: mottled("shade") }, size, CLOUD_TILE / size, CLOUD_TILE / size);
}

function pack({ height, rough, tone }: Layers, size: number, du: number, dv: number) {
  const slopeU = new Float32Array(size * size);
  const slopeV = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const up = ((y + 1) % size) * size;
    const down = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      slopeU[i] = (height[y * size + ((x + 1) % size)] - height[y * size + ((x + size - 1) % size)]) / (2 * du);
      slopeV[i] = (height[up + x] - height[down + x]) / (2 * dv);
    }
  }
  const picture = new Uint8Array(size * size * 4);
  // Both slopes on one scale: grain is steep across and gentle along.
  [...within(slopeU, slopeV), ...within(rough.slice()), ...within(tone.slice())].forEach((channel, k) => {
    for (let i = 0; i < channel.length; i += 1) picture[i * 4 + k] = MICRO_MIDDLE + Math.round(channel[i] / MICRO_STEP);
  });
  return picture;
}

/** Average 0 and a typical deviation of 1 for all together, with the farthest ones cut off. Changes the fields themselves. */
function within(...fields: Field[]): Field[] {
  // Cutting off changes both again, less each time.
  for (let round = 0; round < 5; round += 1) {
    let squares = 0;
    const means = fields.map((field) => {
      let sum = 0;
      let square = 0;
      for (let i = 0; i < field.length; i += 1) {
        sum += field[i];
        square += field[i] * field[i];
      }
      const mean = sum / field.length;
      squares += square / field.length - mean * mean;
      return mean;
    });
    const scale = 1 / (Math.sqrt(squares / fields.length) || 1);
    fields.forEach((field, k) => {
      const mean = means[k];
      for (let i = 0; i < field.length; i += 1) {
        const value = (field[i] - mean) * scale;
        field[i] = value > MICRO_RANGE ? MICRO_RANGE : value < -MICRO_RANGE ? -MICRO_RANGE : value;
      }
    });
  }
  return fields;
}

const DRAW: Record<MicroKind, () => Layers> = {
  /** Vessels cut open by the saw: short dark grooves, more of them in the wood that grew in spring. */
  pores() {
    const size = MICRO_SIZE;
    const random = seededNumbers("pores");
    const rings = smooth(noise("rings", size), size, 7, size);
    const depth = new Float32Array(size * size);
    for (let count = 0; count < 5200; ) {
      const [x, y] = [Math.floor(random() * size), Math.floor(random() * size)];
      if (random() > Math.max(0.28, 0.5 + 0.16 * rings[y * size + x])) continue;
      count += 1;
      const long = 4 + random() ** 2 * 18;
      const deep = 0.35 + random() * 0.65;
      const lean = (random() - 0.5) * 0.06;
      for (let k = 0; k < long; k += 1) {
        const taper = Math.min(1, (k + 1) / 2, (long - k) / 2) * deep;
        const at = x + lean * k;
        const left = Math.floor(at);
        const row = ((y + k) % size) * size;
        for (const [column, share] of [[left - 1, 0.25], [left, 1 - (at - left) * 0.6], [left + 1, 0.4 + (at - left) * 0.6]]) {
          const i = row + ((column + size) % size);
          depth[i] = Math.max(depth[i], taper * share);
        }
      }
    }
    const fibers = smooth(noise("fibers", size), size, 0, 9);
    const groove = map(depth, (value) => -value);
    return { height: mix([groove, 1], [fibers, 0.06]), rough: mix([depth, 1], [fibers, 0.12]), tone: mix([groove, 1], [fibers, 0.3]) };
  },

  /** Wet paint pulls up into little hills behind the roller. */
  stipple() {
    const size = MICRO_SIZE;
    const hills = map(between(noise("roller", size), size, 1, 4), (value) => Math.exp(0.7 * value));
    return { height: hills, rough: mix([between(noise("dry", size), size, 3, 12), 1], [hills, -0.3]), tone: smooth(noise("pigment", size), size, 1) };
  },

  /** Grains of all sizes, and here and there a pit. */
  grit() {
    const size = MICRO_SIZE;
    const random = seededNumbers("pits");
    const pits = new Float32Array(size * size);
    for (let k = 0; k < 900; k += 1) {
      const [x, y] = [Math.floor(random() * size), Math.floor(random() * size)];
      const radius = 0.7 + random() ** 4 * 2.6;
      const reach = Math.ceil(radius) + 1;
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const deep = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(dx, dy))) * Math.min(1.6, radius);
          const i = ((y + dy + size) % size) * size + ((x + dx + size) % size);
          pits[i] = Math.min(pits[i], -deep);
        }
      }
    }
    const grains = mix([noise("sand", size), 0.35], [smooth(noise("grain", size), size, 1), 0.7], [smooth(noise("coarse", size), size, 4), 0.8]);
    return { height: mix([grains, 1], [pits, 1.5]), rough: mix([smooth(noise("worn", size), size, 2), 1], [pits, -0.8]), tone: mix([grains, 0.8], [pits, 1.2]) };
  },

  /** Lacquer that ran together before it dried, hands that touched it, a cloth that wiped it. */
  polish() {
    const size = MICRO_SIZE;
    const touched = map(smooth(noise("hands", size), size, 14), (value) => Math.max(0, value) ** 1.5);
    const wiped = smooth(noise("cloth", size), size, 0, 40);
    return { height: between(noise("peel", size), size, 5, 13), rough: mix([touched, 1], [wiped, 0.35], [noise("dust", size), 0.15]), tone: smooth(noise("depth", size), size, 5) };
  },

  /** Strokes of a belt along v, long and short. */
  brushed() {
    const size = MICRO_SIZE;
    const strokes = mix([smooth(noise("belt", size), size, 0, 90), 1], [smooth(noise("belt2", size), size, 0, 28), 0.7], [smooth(noise("belt3", size), size, 1, 60), 0.6]);
    return { height: strokes, rough: mix([strokes, 0.6], [smooth(noise("wear", size), size, 3, 60), 0.8]), tone: strokes };
  },

  /** One thread over, one under. No thread is as thick as the next. */
  weave() {
    const size = MICRO_SIZE;
    const threads = 64;
    const width = size / threads;
    const random = seededNumbers("loom");
    const thickness = Array.from({ length: threads * 2 }, () => 0.93 + random() * 0.14);
    const height = new Float32Array(size * size);
    const twist = noise("twist", size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const [i, j] = [Math.floor(x / width), Math.floor(y / width)];
        const a = (x + 0.5) / width - i - 0.5;
        const b = (y + 0.5) / width - j - 0.5;
        const over = (i + j) % 2 === 0;
        const [side, along, thread] = over ? [a, b, thickness[i]] : [b, a, thickness[threads + j]];
        const round = Math.sqrt(Math.max(0, 1 - (side / (0.5 * thread)) ** 2));
        height[y * size + x] = thread * round * (0.55 + 0.45 * Math.cos(along * Math.PI)) + twist[y * size + x] * 0.05;
      }
    }
    return { height, rough: map(height, (value) => -value), tone: mix([map(height, (value) => Math.min(value, 0.6)), 1], [twist, 0.03]) };
  },

  /** Grain of leather: small cushions with creases between them. */
  pebble() {
    const size = MICRO_SIZE;
    const cells = 72;
    const width = size / cells;
    const random = seededNumbers("hide");
    const middles = Array.from({ length: cells * cells }, () => [0.15 + random() * 0.7, 0.15 + random() * 0.7]);
    const height = new Float32Array(size * size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const [cx, cy] = [Math.floor(x / width), Math.floor(y / width)];
        let first = 9;
        let second = 9;
        for (let j = cy - 1; j <= cy + 1; j += 1) {
          for (let i = cx - 1; i <= cx + 1; i += 1) {
            const [mx, my] = middles[((j + cells) % cells) * cells + ((i + cells) % cells)];
            const away = Math.hypot(i + mx - x / width, j + my - y / width);
            if (away < first) [first, second] = [away, first];
            else if (away < second) second = away;
          }
        }
        const inside = Math.min(1, (second - first) / 0.45);
        height[y * size + x] = inside * (2 - inside);
      }
    }
    const creases = smooth(height, size, 1);
    return { height: mix([creases, 1], [smooth(noise("skin", size), size, 1), 0.06]), rough: map(creases, (value) => -value), tone: creases };
  },

  /** Linen and cotton that were folded, sat on and smoothed out by hand: soft creases, long and short, that flow the same way for a while. */
  crease() {
    const size = MICRO_SIZE;
    const last = size - 1;
    const random = seededNumbers("creases");
    const flow = smooth(noise("flow", size), size, 45);
    const [up, down] = [new Float32Array(size * size), new Float32Array(size * size)];
    for (let k = 0; k < 330; k += 1) {
      const [x, y] = [Math.floor(random() * size), Math.floor(random() * size)];
      const angle = flow[y * size + x] * 1.1 + (random() - 0.5) * (random() < 0.8 ? 0.7 : 2.4);
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const half = 17 + random() ** 2 * 72;
      // One side of a crease is steeper than the other.
      const near = 1.7 + random() ** 2 * 2.6 + half * 0.05;
      const far = near * (1 + random() * 1.8);
      // Long ones are gentle, or the eye finds them again in the next repeat.
      const high = ((0.35 + 0.65 * random()) * near) / (1 + half / 110);
      const bow = ((random() - 0.5) * 0.8) / half;
      const bent = Math.abs(bow) * half * half;
      const reach = Math.ceil(half + far * 3);
      const folds = random() < 0.65 ? up : down;
      for (let dy = -reach; dy <= reach; dy += 1) {
        const row = ((y + dy) & last) * size;
        // Only the part of the row that the stroke crosses.
        const [a, b] = crossing(-half - dy * s, half - dy * s, c);
        const [p, q] = crossing(dy * c - near * 3 - bent, dy * c + far * 3 + bent, s);
        for (let dx = Math.max(-reach, Math.ceil(Math.max(a, p))), to = Math.min(reach, Math.min(b, q)); dx <= to; dx += 1) {
          const along = dx * c + dy * s;
          const side = dy * c - dx * s - bow * along * along;
          const away = side > 0 ? side / near : -side / far;
          if (away > 3) continue;
          const end = 1 - (along / half) ** 2;
          const value = high * end * end * Math.exp(-away * Math.sqrt(away));
          // Where two meet the higher one wins: added up they would make a knot.
          const at = row + ((x + dx) & last);
          if (value > folds[at]) folds[at] = value;
        }
      }
    }
    for (let i = 0; i < up.length; i += 1) up[i] -= down[i];
    const crest = between(up, size, 1, 12);
    return { height: mix([smooth(up, size, 1), 1], [smooth(noise("slack", size), size, 20), 0.6]), rough: mix([crest, 0.6], [smooth(noise("pressed", size), size, 10), 1]), tone: crest };
  },

  /**
   * Round holes punched in sheet metal, every second row half a step aside. Their
   * number is a power of two both ways, so that the smaller copies of the picture
   * average whole holes: from afar it is one even tone, without bands.
   */
  holes() {
    const size = MICRO_SIZE;
    const step = size / 64;
    const metal = new Float32Array(size * size);
    for (let y = 0; y < size; y += 1) {
      const above = Math.floor((y + 0.5) / step);
      for (let x = 0; x < size; x += 1) {
        let nearest = 9;
        for (let k = above - 1; k <= above + 1; k += 1) {
          const across = (x + 0.5) / step - (k & 1) / 2;
          // The tile is less high than it is wide.
          nearest = Math.min(nearest, Math.hypot(across - Math.floor(across) - 0.5, ((y + 0.5) / step - k - 0.5) * Math.sqrt(0.75)));
        }
        metal[y * size + x] = Math.min(1, Math.max(0, (nearest - 0.33) * step + 0.5));
      }
    }
    return { height: metal, rough: map(metal, (value) => -value), tone: metal };
  },
};

/** Where `by` times something is between two values. */
const crossing = (low: number, high: number, by: number) => (by > 0 ? [low / by, high / by] : by < 0 ? [high / by, low / by] : low <= 0 && high >= 0 ? [-Infinity, Infinity] : [1, 0]);

/** Even random numbers around 0 with a typical deviation of 1. */
function noise(seed: string, size: number): Field {
  const random = seededNumbers(`micro ${seed}`);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i += 1) out[i] = (random() - 0.5) * 3.4641;
  return out;
}

/** Averages over boxes that reach `across` pixels to either side along u and `along` along v, three times, so that no box shows. */
function smooth(field: Field, size: number, across: number, along = across): Field {
  let from = field;
  for (let round = 0; round < 3; round += 1) {
    if (across > 0) from = alongRows(from, size, across);
    if (along > 0) from = alongColumns(from, size, along);
  }
  return unit(from);
}

/** Running averages along u. The picture repeats, so a row has no ends. */
function alongRows(field: Field, size: number, reach: number): Field {
  const out = new Float32Array(field.length);
  const half = halfOf(reach, size);
  const share = 1 / (2 * half + 1);
  const last = size - 1;
  for (let start = 0; start < field.length; start += size) {
    let sum = 0;
    for (let k = -half; k <= half; k += 1) sum += field[start + (k & last)];
    for (let k = 0; k < size; k += 1) {
      out[start + k] = sum * share;
      sum += field[start + ((k + half + 1) & last)] - field[start + ((k - half) & last)];
    }
  }
  return out;
}

/** The same along v, a whole row at a time. */
function alongColumns(field: Field, size: number, reach: number): Field {
  const out = new Float32Array(field.length);
  const half = halfOf(reach, size);
  const share = 1 / (2 * half + 1);
  const last = size - 1;
  const sums = new Float64Array(size);
  for (let k = -half; k <= half; k += 1) {
    const row = (k & last) * size;
    for (let x = 0; x < size; x += 1) sums[x] += field[row + x];
  }
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    const enter = ((y + half + 1) & last) * size;
    const leave = ((y - half) & last) * size;
    for (let x = 0; x < size; x += 1) {
      out[row + x] = sums[x] * share;
      sums[x] += field[enter + x] - field[leave + x];
    }
  }
  return out;
}

/** A box as wide as the picture averages everything in it. */
const halfOf = (reach: number, size: number) => Math.min(reach, Math.floor((size - 1) / 2));

/** Only features between two sizes. */
const between = (field: Field, size: number, fine: number, coarse: number) => mix([smooth(field, size, fine), 1], [smooth(field, size, coarse), -0.7]);

/** Average 0 and typical deviation 1. */
function unit(field: Field): Field {
  const { length } = field;
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < length; i += 1) {
    sum += field[i];
    squares += field[i] * field[i];
  }
  const mean = sum / length;
  const scale = 1 / (Math.sqrt(squares / length - mean * mean) || 1);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (field[i] - mean) * scale;
  return out;
}

function map(field: Field, change: (value: number) => number): Field {
  const out = new Float32Array(field.length);
  for (let i = 0; i < out.length; i += 1) out[i] = change(field[i]);
  return out;
}

/** Adds fields, each brought to a typical deviation of 1 and then counted by its share. */
function mix(...parts: Array<[Field, number]>): Field {
  const out = new Float32Array(parts[0][0].length);
  for (const [field, share] of parts) {
    const even = unit(field);
    for (let i = 0; i < out.length; i += 1) out[i] += even[i] * share;
  }
  return unit(out);
}
