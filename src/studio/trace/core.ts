/** What a ray tracing worker does. Also runs on the page's own thread where workers aren't available. */
import { createRays, type Rays } from "../rays/rays";
import { buildRayTree, type RayTree } from "../rays/tree";
import { KIND, type TraceLight, type TraceMaterial, type TraceRoom, type TraceView } from "./room";
import type { TraceTexture } from "./textures";
import { createTracer, type Tile, type Tracer } from "./tracer";

export type TraceRequest =
  | {
      type: "room";
      /** Textures by number; `added` has those this worker doesn't have yet. */
      room: Omit<TraceRoom, "textures"> & { textures: number[] };
      added: Array<[number, TraceTexture]>;
      /** Made by another worker already. Without it, this one makes it and returns it. */
      tree?: RayTree;
    }
  /** Other materials and textures for the same shapes, in the same light. */
  | { type: "look"; materials: TraceMaterial[]; textures: number[]; added: Array<[number, TraceTexture]> }
  | { type: "light"; light: TraceLight }
  /** Samples `from` to `to` of every pixel of a tile. */
  | { type: "trace"; view: TraceView; tile: Tile; from: number; to: number };

export type TraceResult = Float32Array | RayTree | null;

export class TraceCore {
  private tracer: Tracer | null = null;
  private room: TraceRoom | null = null;
  private rays: Rays | null = null;
  private light: TraceLight | null = null;
  /** What the camera looked past last time. */
  private hidden: Uint8Array | null = null;
  private textures = new Map<number, TraceTexture>();

  /** Lets go of the textures that aren't among these any more, and takes the new ones. */
  private keep(numbers: number[], added: Array<[number, TraceTexture]>): TraceTexture[] {
    for (const number of [...this.textures.keys()]) if (!numbers.includes(number)) this.textures.delete(number);
    for (const [number, texture] of added) this.textures.set(number, texture);
    return numbers.map((number) => this.textures.get(number)!);
  }

  /** Marks what the camera looks past. The same list comes with every tile of a picture. */
  private hide(hidden: Uint8Array | null) {
    const same = hidden === null || this.hidden === null ? hidden === this.hidden : hidden.length === this.hidden.length && hidden.every((flag, i) => flag === this.hidden![i]);
    if (same || !this.room || !this.rays) return;
    this.hidden = hidden;
    const { kinds, objects } = this.room.geometry;
    this.rays.setKinds(hidden ? kinds.map((kind, t) => (hidden[objects[t]] ? kind | KIND.hidden : kind)) : kinds);
  }

  handle(request: TraceRequest): { result: TraceResult; transfer: Transferable[] } {
    switch (request.type) {
      case "room": {
        const { room, added, tree: given } = request;
        // Lets go of the old room before making the new one: both together may be too much.
        this.tracer = null;
        this.room = null;
        this.rays = null;
        this.light = null;
        this.hidden = null;
        const textures = this.keep(room.textures, added);
        const { positions, indices, kinds } = room.geometry;
        const tree = given ?? buildRayTree(positions, indices, kinds);
        const rays = createRays(tree);
        this.rays = rays;
        this.room = { ...room, textures };
        this.tracer = createTracer(this.room, rays);
        if (given) return { result: null, transfer: [] };
        // The WebAssembly kernel has a copy of its own.
        return { result: tree, transfer: rays.engine === "wasm" ? [tree.data] : [] };
      }
      case "look":
        if (!this.room || !this.rays) throw new Error("The ray tracer has no room yet.");
        this.tracer = null;
        this.room = { ...this.room, materials: request.materials, textures: this.keep(request.textures, request.added) };
        this.tracer = createTracer(this.room, this.rays);
        if (this.light) this.tracer.setLight(this.light);
        return { result: null, transfer: [] };
      case "light":
        if (!this.tracer) throw new Error("The ray tracer has no room yet.");
        this.light = request.light;
        this.tracer.setLight(request.light);
        return { result: null, transfer: [] };
      case "trace": {
        if (!this.tracer || !this.light) throw new Error("The ray tracer has no light yet.");
        this.hide(request.view.hidden);
        const film = this.tracer.trace(request.view, request.tile, request.from, request.to);
        return { result: film, transfer: [film.buffer as ArrayBuffer] };
      }
    }
  }
}
