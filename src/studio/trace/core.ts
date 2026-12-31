/** What a ray tracing worker does. Also runs on the page's own thread where workers aren't available. */
import { createRays } from "../rays/rays";
import { buildRayTree } from "../rays/tree";
import type { TraceLight, TraceRoom, TraceView } from "./room";
import { createTracer, type Tile, type Tracer } from "./tracer";

export type TraceRequest =
  | { type: "room"; room: TraceRoom }
  | { type: "light"; light: TraceLight }
  /** Samples `from` to `to` of every pixel of a tile. */
  | { type: "trace"; view: TraceView; tile: Tile; from: number; to: number };

export class TraceCore {
  private tracer: Tracer | null = null;
  private light: TraceLight | null = null;

  handle(request: TraceRequest): { result: Float32Array | null; transfer: Transferable[] } {
    switch (request.type) {
      case "room": {
        const { geometry } = request.room;
        this.tracer = createTracer(request.room, createRays(buildRayTree(geometry.positions, geometry.indices, geometry.kinds)));
        this.light = null;
        return { result: null, transfer: [] };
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
