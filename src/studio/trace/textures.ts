/** Pictures of surfaces the way the ray tracer reads them: plain bytes with ever smaller copies. */

export type TraceTexture = {
  width: number;
  height: number;
  /** Sizes stored: the full one, then halves of it. */
  levels: number;
  /** Red, green, blue and alpha of every size, one after another; the first row is at v = 0. */
  data: Uint8Array;
  /** Once instead of again and again. */
  single: boolean;
};

/** Sizes below this show nothing more. */
const SMALLEST = 4;

/** `pixels` starts with the row at v = 0. Width and height have to be powers of two. */
export function traceTexture(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, single = false): TraceTexture {
  let size = 0;
  let levels = 0;
  for (let w = width, h = height; ; w >>= 1, h >>= 1) {
    size += w * h * 4;
    levels += 1;
    if (Math.min(w, h) <= SMALLEST) break;
  }
  const data = new Uint8Array(size);
  data.set(pixels.subarray(0, width * height * 4));
  let from = 0;
  let to = width * height * 4;
  for (let level = 1, w = width, h = height; level < levels; level += 1) {
    const [halfW, halfH] = [w >> 1, h >> 1];
    for (let y = 0; y < halfH; y += 1) {
      for (let x = 0; x < halfW; x += 1) {
        const a = from + (y * 2 * w + x * 2) * 4;
        const b = a + w * 4;
        const o = to + (y * halfW + x) * 4;
        for (let k = 0; k < 4; k += 1) data[o + k] = (data[a + k] + data[a + k + 4] + data[b + k] + data[b + k + 4] + 2) >> 2;
      }
    }
    from = to;
    to += halfW * halfH * 4;
    w = halfW;
    h = halfH;
  }
  return { width, height, levels, data, single };
}

/** Largest power of two that isn't more than `value`. */
export const powerOfTwo = (value: number) => 2 ** Math.max(2, Math.floor(Math.log2(Math.max(4, value))));

/** Screen values to linear light, for each of the 256 steps. */
export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const value = i / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

/** Straight 0 to 1, for pictures that hold measurements instead of colors. */
export const PLAIN = Float64Array.from({ length: 256 }, (_, i) => i / 255);

/** What `readTexture` found: red, green, blue and alpha. */
export const TEXEL = new Float64Array(4);

/** Color at u, v between the four nearest points, in the size where one step covers about `footprint` of the whole picture. */
export function readTexture({ width, height, levels, data, single }: TraceTexture, u: number, v: number, footprint: number, scale: Float64Array) {
  let level = 0;
  let offset = 0;
  let w = width;
  let h = height;
  // The size whose pixels are just finer than what one ray stands for.
  for (let covered = footprint * width; covered >= 2 && level < levels - 1; covered /= 2) {
    offset += w * h * 4;
    w >>= 1;
    h >>= 1;
    level += 1;
  }
  let x = u * w - 0.5;
  let y = v * h - 0.5;
  if (single) {
    x = Math.min(w - 1.001, Math.max(0, x));
    y = Math.min(h - 1.001, Math.max(0, y));
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const left = (x0 & (w - 1)) * 4;
  const right = ((x0 + 1) & (w - 1)) * 4;
  const low = offset + (y0 & (h - 1)) * w * 4;
  const high = offset + ((y0 + 1) & (h - 1)) * w * 4;
  const a = (1 - fx) * (1 - fy);
  const b = fx * (1 - fy);
  const c = (1 - fx) * fy;
  const d = fx * fy;
  TEXEL[0] = scale[data[low + left]] * a + scale[data[low + right]] * b + scale[data[high + left]] * c + scale[data[high + right]] * d;
  TEXEL[1] = scale[data[low + left + 1]] * a + scale[data[low + right + 1]] * b + scale[data[high + left + 1]] * c + scale[data[high + right + 1]] * d;
  TEXEL[2] = scale[data[low + left + 2]] * a + scale[data[low + right + 2]] * b + scale[data[high + left + 2]] * c + scale[data[high + right + 2]] * d;
  TEXEL[3] = (data[low + left + 3] * a + data[low + right + 3] * b + data[high + left + 3] * c + data[high + right + 3] * d) / 255;
}
