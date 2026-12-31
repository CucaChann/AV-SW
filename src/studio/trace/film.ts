/** Adds up the samples of a picture as its tiles come in. */
import type { Tile } from "./tracer";
import { CHANNELS, FILM } from "./tracer";

/**
 * Averages of a tile, four numbers for each pixel in each of four layers:
 * light on matt surfaces times their color, and how uncertain that light is;
 * everything else, and how uncertain that is; the matt color, and the distance;
 * the direction the surface faces, and 1.
 */
export type TileAverages = [Float32Array, Float32Array, Float32Array, Float32Array];

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export class TraceFilm {
  private readonly sums: Float32Array;
  /** Samples of every tile, by its corner. */
  private readonly counts = new Map<number, number>();

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.sums = new Float32Array(width * height * CHANNELS);
  }

  /** Adds new samples of a tile and returns its averages so far. */
  add(tile: Tile, samples: Float32Array, count: number): TileAverages {
    const { sums, width } = this;
    const key = tile.y * width + tile.x;
    const total = (this.counts.get(key) ?? 0) + count;
    this.counts.set(key, total);
    const size = tile.width * tile.height * 4;
    const layers: TileAverages = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    const [matt, shine, color, normal] = layers;
    const share = 1 / total;
    for (let y = 0; y < tile.height; y += 1) {
      for (let x = 0; x < tile.width; x += 1) {
        const from = (y * tile.width + x) * CHANNELS;
        const at = ((tile.y + y) * width + tile.x + x) * CHANNELS;
        for (let k = 0; k < CHANNELS; k += 1) sums[at + k] += samples[from + k];
        const to = (y * tile.width + x) * 4;
        for (let k = 0; k < 3; k += 1) {
          matt[to + k] = sums[at + FILM.matt + k] * share;
          shine[to + k] = sums[at + FILM.shine + k] * share;
          color[to + k] = sums[at + FILM.color + k] * share;
          normal[to + k] = sums[at + FILM.normal + k] * share;
        }
        color[to + 3] = sums[at + FILM.distance] * share;
        normal[to + 3] = 1;
        if (total < 2) {
          // One sample can't tell how far it is off.
          matt[to + 3] = -1;
          shine[to + 3] = -1;
          continue;
        }
        const light = sums[at + FILM.light] * share;
        const glow = luminance(shine[to], shine[to + 1], shine[to + 2]);
        matt[to + 3] = Math.max(0, sums[at + FILM.lightSquared] * share - light * light) / (total - 1);
        shine[to + 3] = Math.max(0, sums[at + FILM.shineSquared] * share - glow * glow) / (total - 1);
      }
    }
    return layers;
  }
}
