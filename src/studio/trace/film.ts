/** Adds up the samples of a picture as its tiles come in. */
import { CHANNELS, FILM, type Tile } from "./tracer";

/**
 * Averages of a tile as the denoiser wants them: four numbers for each pixel in
 * each of four layers, the bottom row first.
 *
 * - light on matt surfaces times their color, and how uncertain it is
 * - everything else, and how uncertain that is
 * - the matt color, and the number of samples
 * - the direction the surface faces, and how far away it is
 *
 * How uncertain a number is, is the typical error of the average in cd/m2, or
 * -1 after the first sample, which can't tell.
 */
export type TileAverages = [Float32Array, Float32Array, Float32Array, Float32Array];

export class TraceFilm {
  private readonly sums: Float32Array;
  /** Samples of every tile so far, by its corner. */
  private readonly counts = new Map<number, number>();

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.sums = new Float32Array(width * height * CHANNELS);
  }

  /** Starts a new picture of the same size. */
  clear() {
    this.sums.fill(0);
    this.counts.clear();
  }

  /** Adds new samples of a tile and returns its averages so far. */
  add(tile: Tile, samples: Float32Array, count: number): TileAverages {
    const { sums, width } = this;
    const key = tile.y * width + tile.x;
    const total = (this.counts.get(key) ?? 0) + count;
    this.counts.set(key, total);
    const size = tile.width * tile.height * 4;
    const layers: TileAverages = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    const [matt, shine, color, facing] = layers;
    const share = 1 / total;
    const uncertain = (squares: number, average: number) => (total < 2 ? -1 : Math.sqrt(Math.max(0, squares * share - average * average) / (total - 1)));
    for (let y = 0; y < tile.height; y += 1) {
      let from = y * tile.width * CHANNELS;
      let at = ((tile.y + y) * width + tile.x) * CHANNELS;
      let to = (tile.height - 1 - y) * tile.width * 4;
      for (let x = 0; x < tile.width; x += 1) {
        for (let k = 0; k < CHANNELS; k += 1) sums[at + k] += samples[from + k];
        for (let k = 0; k < 3; k += 1) {
          matt[to + k] = sums[at + FILM.matt + k] * share;
          shine[to + k] = sums[at + FILM.shine + k] * share;
          color[to + k] = sums[at + FILM.color + k] * share;
          facing[to + k] = sums[at + FILM.normal + k] * share;
        }
        matt[to + 3] = uncertain(sums[at + FILM.lightSquared], sums[at + FILM.light] * share);
        shine[to + 3] = uncertain(sums[at + FILM.shineSquared], 0.2126 * shine[to] + 0.7152 * shine[to + 1] + 0.0722 * shine[to + 2]);
        color[to + 3] = total;
        facing[to + 3] = sums[at + FILM.distance] * share;
        from += CHANNELS;
        at += CHANNELS;
        to += 4;
      }
    }
    return layers;
  }
}
