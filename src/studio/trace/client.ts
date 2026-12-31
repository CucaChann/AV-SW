/**
 * Runs the ray tracer on background threads.
 *
 * Every thread has its own copy of the room. A picture is cut into tiles that
 * go to whichever thread is free, again and again with more samples, so that a
 * complete picture is there early and gets cleaner from then on.
 */
import { TraceCore, type TraceRequest } from "./core";
import type { TraceLight, TraceRoom, TraceView } from "./room";
import type { Tile } from "./tracer";

type Port = {
  send(request: TraceRequest): Promise<Float32Array | null>;
  close(): void;
};

class WorkerPort implements Port {
  private next = 1;
  private waiting = new Map<number, { resolve(value: Float32Array | null): void; reject(reason: Error): void }>();

  constructor(private readonly worker: Worker) {
    worker.onmessage = (event: MessageEvent<{ id: number; result?: Float32Array | null; error?: string }>) => {
      const { id, result, error } = event.data;
      const entry = this.waiting.get(id);
      if (!entry) return;
      this.waiting.delete(id);
      if (error === undefined) entry.resolve(result ?? null);
      else entry.reject(new Error(error));
    };
    worker.onerror = (event) => this.fail(event.message || "The ray tracer stopped working.");
  }

  private fail(message: string) {
    for (const entry of this.waiting.values()) entry.reject(new Error(message));
    this.waiting.clear();
  }

  send(request: TraceRequest) {
    return new Promise<Float32Array | null>((resolve, reject) => {
      const id = this.next;
      this.next += 1;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, request });
    });
  }

  close() {
    this.worker.terminate();
    this.fail("closed");
  }
}

/** Same work on the page's own thread, with pauses so the page stays usable. */
class LocalPort implements Port {
  private core = new TraceCore();
  private last: Promise<unknown> = Promise.resolve();

  send(request: TraceRequest) {
    const next = this.last.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return this.core.handle(request).result;
    });
    this.last = next.catch(() => {});
    return next;
  }

  close() {}
}

export type TraceOptions = {
  workers?: number;
  /** Test hook and fallback: run without workers. */
  local?: boolean;
};

export type TraceJob = {
  view: TraceView;
  /** Samples of every pixel when the picture is finished. */
  samples: number;
  /** New samples of one tile. */
  onTile(tile: Tile, film: Float32Array, samples: number): void;
  /** Every pixel has at least this many samples now. */
  onRound?(samples: number): void;
};

/** Pixels along the side of a tile. */
const TILE = 48;
/** Most samples of one pixel in a single round; keeps rounds short enough to stop quickly. */
const LARGEST_ROUND = 16;

/** Tiles of a picture, from the middle outward. */
export function tilesOf(width: number, height: number): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y += TILE) {
    for (let x = 0; x < width; x += TILE) tiles.push({ x, y, width: Math.min(TILE, width - x), height: Math.min(TILE, height - y) });
  }
  const away = ({ x, y }: Tile) => Math.hypot(x + TILE / 2 - width / 2, y + TILE / 2 - height / 2);
  return tiles.sort((a, b) => away(a) - away(b));
}

/** Samples of each round: 1, 1, 2, 4, 8, 16, 16 and so on, until there are `total`. */
export function roundsOf(total: number): Array<[number, number]> {
  const rounds: Array<[number, number]> = [];
  for (let from = 0; from < total; ) {
    const to = Math.min(total, from + Math.max(1, Math.min(LARGEST_ROUND, from)));
    rounds.push([from, to]);
    from = to;
  }
  return rounds;
}

export class TraceClient {
  private ports: Port[];
  /** Counts up with every new room, light or picture; answers to older questions are dropped. */
  private turn = 0;
  private closed = false;

  constructor(options: TraceOptions = {}) {
    this.ports = options.local ? [new LocalPort()] : createPorts(options.workers);
  }

  get threads() {
    return this.ports.length;
  }

  setRoom(room: TraceRoom) {
    this.stop();
    this.broadcast({ type: "room", room });
  }

  /** Has to follow `setRoom`. */
  setLight(light: TraceLight) {
    this.stop();
    this.broadcast({ type: "light", light });
  }

  private broadcast(request: TraceRequest) {
    // What goes wrong here goes wrong again in the pictures that follow, which report it.
    for (const port of this.ports) port.send(request).catch(() => {});
  }

  /** Drops the picture being made. */
  stop() {
    this.turn += 1;
  }

  /** Makes a picture. Resolves to true when it is finished, false when something newer took its place. */
  async run({ view, samples, onTile, onRound }: TraceJob): Promise<boolean> {
    this.turn += 1;
    const turn = this.turn;
    const tiles = tilesOf(view.width, view.height);
    for (const [from, to] of roundsOf(samples)) {
      let next = 0;
      const serve = async (port: Port) => {
        while (next < tiles.length && turn === this.turn) {
          const tile = tiles[next];
          next += 1;
          const film = await port.send({ type: "trace", view, tile, from, to });
          if (film && turn === this.turn) onTile(tile, film, to - from);
        }
      };
      // Two tiles on their way for each thread, so none has to wait for the page.
      await Promise.all(this.ports.flatMap((port) => [serve(port), serve(port)]));
      if (turn !== this.turn) return false;
      onRound?.(to);
    }
    return true;
  }

  close() {
    this.closed = true;
    this.stop();
    for (const port of this.ports) port.close();
  }

  get isClosed() {
    return this.closed;
  }
}

/** Fewer threads where memory is short, because each one holds the whole room. */
function createPorts(requested?: number): Port[] {
  const here = typeof navigator === "undefined" ? null : (navigator as Navigator & { deviceMemory?: number });
  const cores = here?.hardwareConcurrency || 2;
  const most = (here?.deviceMemory ?? 8) <= 4 ? 3 : 8;
  const count = Math.max(1, Math.min(most, requested ?? cores - 1));
  try {
    return Array.from({ length: count }, () => new WorkerPort(new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })));
  } catch {
    // Some embedded pages forbid workers; slower, but it still works.
    return [new LocalPort()];
  }
}
