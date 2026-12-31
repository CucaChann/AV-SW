/**
 * Runs the ray tracer on background threads.
 *
 * Every thread has its own copy of the room. A picture is cut into tiles that
 * go to whichever thread is free, again and again with more samples, so that a
 * complete picture is there early and gets cleaner from then on.
 */
import type { RayTree } from "../rays/tree";
import { TraceCore, type TraceRequest, type TraceResult } from "./core";
import type { TraceLight, TraceMaterial, TraceRoom, TraceView } from "./room";
import type { TraceTexture } from "./textures";
import type { Tile } from "./tracer";

type Port = {
  send(request: TraceRequest): Promise<TraceResult>;
  close(): void;
};

class WorkerPort implements Port {
  private next = 1;
  private waiting = new Map<number, { resolve(value: TraceResult): void; reject(reason: Error): void }>();

  constructor(private readonly worker: Worker) {
    worker.onmessage = (event: MessageEvent<{ id: number; result?: TraceResult; error?: string }>) => {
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
    return new Promise<TraceResult>((resolve, reject) => {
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
      await pause();
      return this.core.handle(request).result;
    });
    this.last = next.catch(() => {});
    return next;
  }

  close() {}
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

type Thread = {
  port: Port;
  /** Settles when the thread knows the room and the light. */
  ready: Promise<unknown>;
  /** Textures it has. */
  textures: Set<number>;
};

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
  /** The picture isn't looked at before it is finished, so each tile can be done in one go. */
  whole?: boolean;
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
  private threads: Thread[];
  /** Counts up with every new room, light or picture; answers to older questions are dropped. */
  private turn = 0;
  /** Turns in which the newest room and light arrived; older ones needn't be handed out any more. */
  private latestRoom = 0;
  private latestLight = 0;
  private numbers = new WeakMap<TraceTexture, number>();
  private nextNumber = 1;
  /** Samples made lately, and the milliseconds they took. */
  private done = 0;
  private spent = 0;

  constructor(options: TraceOptions = {}) {
    const ports = options.local ? [new LocalPort()] : createPorts(options.workers);
    this.threads = ports.map((port) => ({ port, ready: Promise.resolve(), textures: new Set() }));
  }

  get threadCount() {
    return this.threads.length;
  }

  /** Samples per second here, as far as known. */
  get speed(): number | null {
    return this.spent > 500 ? (this.done / this.spent) * 1000 : null;
  }

  /** Textures go to each thread only once, and by number after that. */
  private numbered(pictures: readonly TraceTexture[]) {
    const textures = pictures.map((texture) => {
      let number = this.numbers.get(texture);
      if (!number) {
        number = this.nextNumber;
        this.nextNumber += 1;
        this.numbers.set(texture, number);
      }
      return number;
    });
    /** Those a thread doesn't have yet. From here on it does. */
    const missing = ({ textures: known }: Thread) => {
      const added = new Map<number, TraceTexture>();
      textures.forEach((number, i) => {
        if (!known.has(number)) added.set(number, pictures[i]);
      });
      known.clear();
      for (const number of textures) known.add(number);
      return [...added];
    };
    return { textures, missing };
  }

  /** Other materials for the shapes that `setRoom` brought. They keep their light. */
  setLook(materials: TraceMaterial[], pictures: readonly TraceTexture[]) {
    this.stop();
    const { latestRoom } = this;
    const { textures, missing } = this.numbered(pictures);
    for (const thread of this.threads) {
      thread.ready = thread.ready.then(async () => {
        if (this.latestRoom === latestRoom) await thread.port.send({ type: "look", materials, textures, added: missing(thread) });
      });
    }
    this.watch();
  }

  setRoom(room: TraceRoom) {
    this.stop();
    const { turn } = this;
    this.latestRoom = turn;
    const { textures, missing } = this.numbered(room.textures);
    const give = (thread: Thread, tree?: RayTree) => thread.port.send({ type: "room", room: { ...room, textures }, added: missing(thread), tree });
    // Sorting the room for quick ray tests takes a moment. One thread does it for all.
    const [first, ...others] = this.threads;
    const after = (thread: Thread) => thread.ready.catch(() => {});
    const sorted = after(first).then(async () => (this.latestRoom === turn ? ((await give(first)) as RayTree) : null));
    first.ready = sorted;
    let last: Promise<unknown> = sorted;
    for (const thread of others) {
      // One after another, with pauses: copying a room is noticeable.
      last = Promise.all([sorted, last, after(thread)]).then(async ([tree]) => {
        await pause();
        if (tree && this.latestRoom === turn) await give(thread, tree);
      });
      thread.ready = last;
    }
    this.watch();
  }

  /** Has to follow `setRoom`. */
  setLight(light: TraceLight) {
    this.stop();
    const { turn } = this;
    this.latestLight = turn;
    for (const thread of this.threads) {
      thread.ready = thread.ready.then(async () => {
        if (this.latestLight === turn) await thread.port.send({ type: "light", light });
      });
    }
    this.watch();
  }

  /** What goes wrong in preparations is reported by the pictures that need them. */
  private watch() {
    for (const { ready } of this.threads) ready.catch(() => {});
  }

  /** Drops the picture being made. */
  stop() {
    this.turn += 1;
  }

  /** Makes a picture. Resolves to true when it is finished, false when something newer took its place. */
  async run({ view, samples, onTile, onRound, whole = false }: TraceJob): Promise<boolean> {
    this.turn += 1;
    const { turn } = this;
    const tiles = tilesOf(view.width, view.height);
    const rounds = whole ? [[0, samples] as const] : roundsOf(samples);
    /** Tiles of each round that aren't done yet. */
    const left = rounds.map(() => tiles.length);
    let round = 0;
    let next = 0;
    let finished = 0;
    let last = 0;
    const count = (samples: number) => {
      const now = performance.now();
      // The first answer also had to wait for the room.
      if (last > 0) {
        this.done += samples;
        this.spent += now - last;
        // Older pictures count for less: the next one may be of a brighter or simpler place.
        if (this.spent > 20_000) {
          this.done /= 2;
          this.spent /= 2;
        }
      }
      last = now;
    };
    const serve = async ({ port, ready }: Thread) => {
      await ready;
      while (round < rounds.length && turn === this.turn) {
        const own = round;
        const [from, to] = rounds[own];
        const tile = tiles[next];
        next += 1;
        if (next === tiles.length) {
          next = 0;
          round += 1;
        }
        for (let at = from; at < to && turn === this.turn; at += LARGEST_ROUND) {
          const until = Math.min(to, at + LARGEST_ROUND);
          const film = (await port.send({ type: "trace", view, tile, from: at, to: until })) as Float32Array;
          count(tile.width * tile.height * (until - at));
          if (turn === this.turn) onTile(tile, film, until - at);
        }
        left[own] -= 1;
        while (turn === this.turn && finished < rounds.length && left[finished] === 0) {
          onRound?.(rounds[finished][1]);
          finished += 1;
        }
      }
    };
    // Two tiles on their way for each thread, so none has to wait for the page.
    await Promise.all(this.threads.flatMap((thread) => [serve(thread), serve(thread)]));
    return turn === this.turn;
  }

  close() {
    this.stop();
    for (const { port } of this.threads) port.close();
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
