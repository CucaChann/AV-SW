/**
 * Ray-traced pictures of the room on screen: one that gets better for as long
 * as nothing moves, and photos of any size.
 */
import { Box2, DataTexture, FloatType, NearestFilter, RGBAFormat, Vector2, type Texture, type WebGLRenderer, type WebGLRenderTarget } from "three";
import { TraceClient, type TraceOptions } from "../trace/client";
import { TraceFilm, type TileAverages } from "../trace/film";
import type { TraceLight, TraceView } from "../trace/room";
import type { Tile } from "../trace/tracer";
import type { Cutaway } from "./cutaway";
import { Denoiser, pictureTarget, type FilmLayers } from "./denoise";
import { TraceModel, TraceTextures, type Sharper, type TraceSource } from "./traceRoom";

/** Pixels of a photo worked on at once; their samples take a lot of memory. */
const BAND_PIXELS = 2_000_000;
/** Rows that neighbouring bands share, so that the denoiser leaves no seam. */
const OVERLAP = 40;
/** Samples every pixel needs before the picture is worth showing; with fewer, edges are dotted. */
const PRESENTABLE = 4;

/** A film whose averages are kept on the graphics card. */
class LiveFilm {
  readonly layers: FilmLayers;
  readonly denoiser: Denoiser;
  private readonly film: TraceFilm;
  private readonly textures: DataTexture[];
  private readonly region = new Box2();
  private readonly place = new Vector2();

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly width: number,
    readonly height: number,
  ) {
    this.film = new TraceFilm(width, height);
    this.textures = Array.from({ length: 4 }, () => {
      const texture = new DataTexture(null, width, height, RGBAFormat, FloatType);
      // Half the memory, and exact enough: everything here is brightness, color or direction.
      texture.internalFormat = "RGBA16F";
      texture.minFilter = NearestFilter;
      texture.magFilter = NearestFilter;
      // Only the memory: tiles bring the contents.
      texture.source.dataReady = false;
      texture.needsUpdate = true;
      return texture;
    });
    const [matt, shine, color, facing] = this.textures as Texture[];
    this.layers = { matt, shine, color, facing };
    this.denoiser = new Denoiser(renderer, width, height);
  }

  clear() {
    this.film.clear();
  }

  add(tile: Tile, samples: Float32Array, count: number) {
    const averages: TileAverages = this.film.add(tile, samples, count);
    this.region.min.set(0, 0);
    this.region.max.set(tile.width, tile.height);
    this.place.set(tile.x, this.height - tile.y - tile.height);
    averages.forEach((data, i) => {
      this.renderer.copyTextureToTexture(new DataTexture(data, tile.width, tile.height, RGBAFormat, FloatType), this.textures[i], this.region, this.place);
    });
  }

  dispose() {
    for (const texture of this.textures) texture.dispose();
    this.denoiser.dispose();
  }
}

export type TracedPhoto = {
  view: TraceView;
  /** Samples of every pixel. */
  samples: number;
  signal?: AbortSignal;
  onProgress?(share: number): void;
};

export class TracedRoom {
  private readonly client: TraceClient;
  private readonly textures = new TraceTextures();
  private model: TraceModel | null = null;
  private film: LiveFilm | null = null;
  private target: WebGLRenderTarget | null = null;
  private view: TraceView | null = null;
  /** Samples every pixel has, and those the picture on screen was made from. */
  private samples = 0;
  private drawn = 0;
  private total = 1;

  constructor(
    private readonly renderer: WebGLRenderer,
    options: TraceOptions = {},
  ) {
    this.client = new TraceClient(options);
  }

  /** It failed, and needs the room again. */
  get broken() {
    return this.client.broken;
  }

  setRoom(source: TraceSource, sharper: Sharper) {
    this.stop();
    this.model = new TraceModel(source, this.textures, sharper);
    this.client.setRoom(this.model.room);
  }

  /** What a view from outside looks past. */
  hiddenBy(cutaway: Cutaway) {
    return this.model?.hiddenBy(cutaway) ?? null;
  }

  /** Other sharper pictures for the same room. */
  setSharper(sharper: Sharper) {
    if (!this.model) return;
    this.stop();
    const { materials, textures } = this.model.look(sharper);
    this.client.setLook(materials, textures);
  }

  /** Has to follow `setRoom`. */
  setLight(make: (model: TraceModel) => TraceLight) {
    if (!this.model) return;
    this.stop();
    this.client.setLight(make(this.model));
  }

  /** Begins a picture; `onBetter` tells every time it is worth drawing again. */
  start(view: TraceView, samples: number, onBetter: () => void, onError: (reason: Error) => void) {
    this.stop();
    if (!this.film || this.film.width !== view.width || this.film.height !== view.height) {
      this.film?.dispose();
      this.target?.dispose();
      this.film = new LiveFilm(this.renderer, view.width, view.height);
      this.target = pictureTarget(view.width, view.height);
    }
    const { film } = this;
    film.clear();
    this.view = view;
    this.total = samples;
    this.client
      .run({
        view,
        samples,
        onTile: (tile, data, count) => film.add(tile, data, count),
        onRound: (count) => {
          this.samples = count;
          onBetter();
        },
      })
      .catch((reason: unknown) => {
        if (this.view === view) onError(reason instanceof Error ? reason : new Error(String(reason)));
      });
  }

  /** Forgets the picture on screen. */
  stop() {
    this.client.stop();
    this.view = null;
    this.samples = 0;
    this.drawn = 0;
  }

  /** Samples per second on this computer, as far as known. */
  get speed() {
    return this.client.speed;
  }

  /** Share of the samples that every pixel has. */
  get progress() {
    return this.samples / this.total;
  }

  /** The picture so far, before the tone curve. Null until it is worth showing. */
  picture(): Texture | null {
    const { film, target, view } = this;
    if (!film || !target || !view || this.samples < Math.min(PRESENTABLE, this.total)) return null;
    if (this.drawn !== this.samples) {
      const { width, height } = view;
      film.denoiser.run(film.layers, view, { target, x: 0, y: 0, width, height, fromX: 0, fromY: 0 });
      this.drawn = this.samples;
    }
    return target.texture;
  }

  /** Makes a whole picture at once. The caller disposes of the target it gets. */
  async photograph({ view, samples, signal, onProgress }: TracedPhoto): Promise<WebGLRenderTarget> {
    this.stop();
    const { width, height } = view;
    const target = pictureTarget(width, height);
    const stop = () => this.client.stop();
    signal?.addEventListener("abort", stop);
    try {
      const rows = Math.max(64, Math.floor(BAND_PIXELS / width) - 2 * OVERLAP);
      const count = Math.max(1, Math.ceil(height / rows));
      let done = 0;
      for (let i = 0; i < count; i += 1) {
        signal?.throwIfAborted();
        const top = Math.round((height * i) / count);
        const bottom = Math.round((height * (i + 1)) / count);
        const first = Math.max(0, top - OVERLAP);
        const last = Math.min(height, bottom + OVERLAP);
        const part: TraceView = { ...view, height: last - first, corner: [0, 1, 2].map((k) => view.corner[k] + view.down[k] * first) as TraceView["corner"] };
        const film = new LiveFilm(this.renderer, width, part.height);
        try {
          const all = width * part.height * samples;
          let traced = 0;
          const finished = await this.client.run({
            view: part,
            samples,
            whole: true,
            onTile: (tile, data, more) => {
              film.add(tile, data, more);
              traced += tile.width * tile.height * more;
              onProgress?.((done + (traced / all) * (bottom - top)) / height);
            },
          });
          signal?.throwIfAborted();
          if (!finished) throw new DOMException("The picture was given up", "AbortError");
          film.denoiser.run(film.layers, part, { target, x: 0, y: height - bottom, width, height: bottom - top, fromX: 0, fromY: last - bottom });
        } finally {
          film.dispose();
        }
        done += bottom - top;
      }
      return target;
    } catch (error) {
      target.dispose();
      throw error;
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  dispose() {
    this.client.close();
    this.film?.dispose();
    this.target?.dispose();
  }
}
