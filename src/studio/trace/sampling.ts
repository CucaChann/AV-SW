/**
 * Evenly spread random numbers for the ray tracer.
 *
 * Plain random numbers clump, and a picture made with them stays grainy for
 * long. These come from a Sobol sequence, shuffled differently for every pixel
 * and every decision (Burley, "Practical Hash-based Owen Scrambling", 2020), so
 * any number of samples covers all possibilities evenly.
 */

/** Where the functions here leave their two or three results; nothing is allocated for each ray. */
export const OUT = new Float64Array(4);

const TO_UNIT = 1 / 4294967296;

export function hash(a: number, b: number) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return h ^ (h >>> 15);
}

function reverse(x: number) {
  let v = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1);
  v = ((v >>> 2) & 0x33333333) | ((v & 0x33333333) << 2);
  v = ((v >>> 4) & 0x0f0f0f0f) | ((v & 0x0f0f0f0f) << 4);
  v = ((v >>> 8) & 0x00ff00ff) | ((v & 0x00ff00ff) << 8);
  return (v >>> 16) | (v << 16);
}

/** Shuffles so that every bit depends only on the ones below it (Laine and Karras). */
function permute(x: number, seed: number) {
  let v = (x + seed) | 0;
  v ^= Math.imul(v, 0x6c50b47c);
  v ^= Math.imul(v, 0xb82f1e52);
  v ^= Math.imul(v, 0xc7afe638);
  v ^= Math.imul(v, 0x8d22f6e6);
  return v;
}

/** Second dimension of the Sobol sequence, one table for each byte of the index. */
const SOBOL = (() => {
  const tables = new Int32Array(1024);
  const direction = new Int32Array(32);
  let v = 1 << 31;
  for (let bit = 0; bit < 32; bit += 1) {
    direction[bit] = v;
    v ^= v >>> 1;
  }
  for (let byte = 0; byte < 4; byte += 1) {
    for (let i = 0; i < 256; i += 1) {
      let value = 0;
      for (let bit = 0; bit < 8; bit += 1) if (i & (1 << bit)) value ^= direction[byte * 8 + bit];
      tables[byte * 256 + i] = value;
    }
  }
  return tables;
})();

/**
 * Two numbers from 0 to 1 for sample `index` of a pixel. `pixel` is any number
 * that differs between pixels, `decision` says what they are used for.
 */
export function pair(index: number, pixel: number, decision: number) {
  const seed = hash(pixel, decision);
  // The order of the samples is shuffled too, so that decisions don't go hand in hand.
  const reversed = permute(reverse(index), seed);
  const i = reverse(reversed);
  const second = SOBOL[i & 255] ^ SOBOL[256 + ((i >>> 8) & 255)] ^ SOBOL[512 + ((i >>> 16) & 255)] ^ SOBOL[768 + (i >>> 24)];
  OUT[0] = (reverse(permute(i, Math.imul(seed, 0x2545f491) ^ 0x3c6ef372)) >>> 0) * TO_UNIT;
  OUT[1] = (reverse(permute(reverse(second), Math.imul(seed, 0x5bd1e995) ^ 0x1b873593)) >>> 0) * TO_UNIT;
}

/** A direction around a unit normal, more often along it, the way a matt surface gathers light. */
export function cosineDirection(nx: number, ny: number, nz: number, a: number, b: number) {
  // A point on a sphere that touches the surface.
  const z = 1 - 2 * a;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  const angle = 2 * Math.PI * b;
  let x = nx + r * Math.cos(angle);
  let y = ny + r * Math.sin(angle);
  let w = nz + z;
  const length = Math.sqrt(x * x + y * y + w * w);
  if (length < 1e-6) {
    x = nx;
    y = ny;
    w = nz;
    OUT[0] = x;
    OUT[1] = y;
    OUT[2] = w;
    return;
  }
  OUT[0] = x / length;
  OUT[1] = y / length;
  OUT[2] = w / length;
}

/**
 * Normal of one of the tiny facets a glossy surface is made of, picked as often
 * as it is seen from direction v (Heitz, "Sampling the GGX Distribution of
 * Visible Normals", 2018, with Dupuy and Benyoub's spherical caps, 2023).
 */
export function facetNormal(nx: number, ny: number, nz: number, vx: number, vy: number, vz: number, alpha: number, a: number, b: number) {
  // Any two directions at right angles to the normal (Duff and others, 2017).
  const sign = nz >= 0 ? 1 : -1;
  const p = -1 / (sign + nz);
  const q = nx * ny * p;
  const tx = 1 + sign * nx * nx * p;
  const ty = sign * q;
  const tz = -sign * nx;
  const bx = q;
  const by = sign + ny * ny * p;
  const bz = -ny;
  // The view, in a space where the facets form half a ball.
  let x = (vx * tx + vy * ty + vz * tz) * alpha;
  let y = (vx * bx + vy * by + vz * bz) * alpha;
  let z = vx * nx + vy * ny + vz * nz;
  const length = Math.sqrt(x * x + y * y + z * z);
  x /= length;
  y /= length;
  z /= length;
  const angle = 2 * Math.PI * a;
  const height = (1 - b) * (1 + z) - z;
  const r = Math.sqrt(Math.min(1, Math.max(0, 1 - height * height)));
  x = (x + r * Math.cos(angle)) * alpha;
  y = (y + r * Math.sin(angle)) * alpha;
  z = Math.max(1e-7, z + height);
  const scale = 1 / Math.sqrt(x * x + y * y + z * z);
  x *= scale;
  y *= scale;
  z *= scale;
  OUT[0] = tx * x + bx * y + nx * z;
  OUT[1] = ty * x + by * y + ny * z;
  OUT[2] = tz * x + bz * y + nz * z;
}
