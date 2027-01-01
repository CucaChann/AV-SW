import { afterEach, describe, expect, it, vi } from "vitest";
import { roomBytes, threadsFor, TraceClient } from "./client";
import { TraceCore, type TraceRequest } from "./core";
import type { TraceLight, TraceRoom } from "./room";
import { box, lookAt, makeRoom } from "./testRoom";
import { traceTexture } from "./textures";

/** Stands in for the browser's Worker and runs the real ray tracer, unless it is broken: then it stops and never answers. */
function fakeWorkers() {
  const state = { broken: false, noMemory: false, running: 0, made: 0 };
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    private readonly core = new TraceCore();
    private readonly alive = !state.broken;

    constructor() {
      state.running += 1;
      state.made += 1;
      if (!this.alive) setTimeout(() => this.onerror?.({ message: "" }), 1);
    }

    postMessage({ id, request }: { id: number; request: TraceRequest }) {
      if (!this.alive) return;
      setTimeout(() => {
        try {
          if (state.noMemory && request.type === "room") throw new RangeError("Array buffer allocation failed");
          this.onmessage?.({ data: { id, result: this.core.handle(request).result } });
        } catch (error) {
          this.onmessage?.({ data: { id, error: String(error) } });
        }
      }, 0);
    }

    terminate() {
      state.running -= 1;
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  return state;
}

const { room, lux } = makeRoom(box([4, 2.5, 4], { lux: 100 }));
const light: TraceLight = { lux, lamps: [], outside: null, plain: true };
const view = lookAt([0, 1, 0], [0, 0, -1]);

/** What comes of asking for a picture; null when there is no answer. */
const attempt = (client: TraceClient) =>
  Promise.race([
    client.run({ view, samples: 1, onTile: () => {} }).then(
      (finished) => (finished ? "finished" : "given up"),
      (error: Error) => error.message,
    ),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
  ]);

describe("ray tracing threads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["broken", "noMemory"] as const)("say what went wrong, and new ones take over with the next room (%s)", async (trouble) => {
    const workers = fakeWorkers();
    workers[trouble] = true;
    const client = new TraceClient({ workers: 4 });
    client.setRoom(room);
    client.setLight(light);
    expect(await attempt(client)).toMatch(trouble === "broken" ? /stopped working/ : /allocation failed/);
    expect(client.broken).toBe(true);
    // Asked again without more ado, they say so at once.
    expect(await attempt(client)).not.toBeNull();

    workers[trouble] = false;
    client.setRoom(room);
    client.setLight(light);
    expect(client.broken).toBe(false);
    expect(await attempt(client)).toBe("finished");
    // Four were too many for this computer.
    expect(client.threadCount).toBe(2);
    expect(workers.running).toBe(2);
    client.close();
  });

  it("come and go with the size of the room", async () => {
    const workers = fakeWorkers();
    vi.stubGlobal("navigator", { hardwareConcurrency: 16, deviceMemory: 8 });
    const client = new TraceClient();
    const large: TraceRoom = { ...room, textures: [traceTexture(new Uint8Array(4), 1, 1)] };
    Object.defineProperty(large.textures[0], "data", { value: { byteLength: 600e6 } });
    for (const [one, threads] of [[room, 8], [large, 2], [room, 8]] as const) {
      client.setRoom(one);
      client.setLight(light);
      expect(client.threadCount).toBe(threads);
      expect(workers.running).toBe(threads);
      expect(await attempt(client)).toBe("finished");
    }
    // Two of them stayed all the time.
    expect(workers.made).toBe(14);
    client.close();
  });
});

describe("the number of threads", () => {
  const computer = (cores: number, memory: number) => ({ cores, memory });

  it("leaves one core to the page", () => {
    expect(threadsFor(50e6, computer(4, 8))).toBe(3);
    expect(threadsFor(50e6, computer(1, 8))).toBe(1);
    expect(threadsFor(50e6, computer(32, 8))).toBe(8);
  });

  it("keeps all copies of a large home within a fifth of the memory", () => {
    for (const memory of [2, 4, 8, 16]) {
      for (const bytes of [100e6, 300e6, 560e6]) {
        const threads = threadsFor(bytes, computer(16, memory));
        expect(threads).toBeGreaterThanOrEqual(1);
        if (threads > 1) expect(threads * bytes).toBeLessThan(memory * 0.2e9);
      }
    }
    expect(threadsFor(560e6, computer(16, 8))).toBe(2);
    expect(threadsFor(560e6, computer(16, 4))).toBe(1);
  });

  it("goes by the shapes and every picture on them", () => {
    const plain = roomBytes(room);
    const picture = traceTexture(new Uint8Array(4 * 64 * 64), 64, 64);
    expect(roomBytes({ ...room, textures: [picture, picture] }) - plain).toBe(2 * picture.data.byteLength);
    const { positions, normals, uvs, indices } = room.geometry;
    expect(plain).toBeGreaterThan(positions.byteLength + normals.byteLength + uvs.byteLength + indices.byteLength + lux.byteLength);
  });
});
