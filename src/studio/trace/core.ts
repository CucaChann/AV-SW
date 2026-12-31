/** What a ray tracing worker does. Also runs on the page's own thread where workers aren't available. */
import { createRays } from "../rays/rays";
import { buildRayTree, type RayTree } from "../rays/tree";
import type { TraceLight, TraceRoom, TraceView } from "./room";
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
  | { type: "light"; light: TraceLight }
  /** Samples `from` to `to` of every pixel of a tile. */
  | { type: "trace"; view: TraceView; tile: Tile; from: number; to: number };

export type TraceResult = Float32Array | RayTree | null;

export class TraceCore {
  private tracer: Tracer | null = null;
  private light: TraceLight | null = null;
  private textures = new Map<number, TraceTexture>();

  handle(request: TraceRequest): { result: TraceResult; transfer: Transferable[] } {
    switch (request.type) {
      case "room": {
        const { room, added, tree: given } = request;
        // Lets go of the old room before making the new one: both together may be too much.
        this.tracer = null;
        this.light = null;
        for (const number of [...this.textures.keys()]) if (!room.textures.includes(number)) this.textures.delete(number);
        for (const [number, texture] of added) this.textures.set(number, texture);
        const { positions, indices, kinds } = room.geometry;
        const tree = given ?? buildRayTree(positions, indices, kinds);
        const rays = createRays(tree);
        this.tracer = createTracer({ ...room, textures: room.textures.map((number) => this.textures.get(number)!) }, rays);
        if (given) return { result: null, transfer: [] };
        // The WebAssembly kernel has a copy of its own.
        return { result: tree, transfer: rays.engine === "wasm" ? [tree.data] : [] };
      }
      case "light":
        if (!this.tracer) throw new Error("The ray tracer has no room yet.");
        this.light = request.light;
        this.tracer.setLight(request.light);
        return { result: null, transfer: [] };
      case "trace": {
        if (!this.tracer || !this.light) throw new Error("The ray tracer has no light yet.");
        const film = this.tracer.trace(request.view, request.tile, request.from, request.to);
        return { result: film, transfer: [film.buffer as ArrayBuffer] };
      }
    }
  }
}
