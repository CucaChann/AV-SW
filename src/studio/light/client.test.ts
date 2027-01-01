import { afterEach, describe, expect, it, vi } from "vitest";
import { lambertTable } from "../photometry/distribution";
import { SolverClient, type SolverOptions, type SolverStatus } from "./client";
import type { PointLight } from "./lights";
import type { LightField } from "./solver";
import type { SolverMesh, Surfaces } from "./surfaces";
import { boxRoom, moved, patch } from "./testScene";
import { SolverCore, type SolverRequest } from "./workerCore";

const table = lambertTable();
const light = (extra: Partial<PointLight> = {}): PointLight => ({
  id: "a",
  layer: 0,
  kind: "point",
  position: [0, 2.7, 0],
  axis: [0, -1, 0],
  front: [1, 0, 0],
  table,
  output: 1000,
  ...extra,
});

function harness(options: SolverOptions = { local: true }) {
  const client = new SolverClient({ rays: 64, ...options });
  let surfaces: Surfaces | null = null;
  let field: LightField | null = null;
  let updates = 0;
  let settle: (() => void) | null = null;
  let last: SolverStatus | null = null;
  const errors: string[] = [];
  client.onScene = (s, f) => {
    surfaces = s;
    field = f;
  };
  client.onUpdate = () => {
    updates += 1;
  };
  client.onStatus = (status: SolverStatus) => {
    last = status;
    if (status.error) errors.push(status.error);
    if (!status.busy) settle?.();
  };
  const settled = () => new Promise<void>((resolve) => (settle = resolve));
  const total = (levels: Array<[number, number]>) => {
    const out = new Float32Array(surfaces!.sampleCount * 3);
    field!.compose(new Map(levels.map(([layer, level]) => [layer, { level, color: [1, 1, 1] as [number, number, number] }])), out);
    let sum = 0;
    for (let i = 0; i < surfaces!.sampleCount; i += 1) sum += out[i * 3 + 1] * surfaces!.area[i];
    return sum;
  };
  /** Lux of a layer at full output on every sample. */
  const luxOf = (layer: number) => {
    const out = new Float32Array(surfaces!.sampleCount * 3);
    field!.compose(new Map([[layer, { level: 1, color: [1, 1, 1] }]]), out);
    return out.filter((_, i) => i % 3 === 1);
  };
  return { client, settled, total, luxOf, errors, updates: () => updates, field: () => field, status: () => last };
}

/** Closed rooms of 3 m in a row, 4 m apart. */
const row = (count: number) => Array.from({ length: count }, (_, i) => boxRoom(3, 3, 3, 0.5, 0.5).map((side, k) => ({ ...moved(side, [i * 4, 0, 0]), name: `${i}/${k}` }))).flat();
/** A lamp on the ceiling of each, every one a zone of its own. */
const lamps = (count: number) => Array.from({ length: count }, (_, i) => light({ id: String(i), layer: i, position: [i * 4, 2.7, 0] }));
/** A board to stand on the floor. */
const board = (x: number) => ({ ...patch([x - 0.4, 0.5, 0.4], [0.8, 0, 0], [0, 0, -0.8], 0.2), name: "board" });

/**
 * Stands in for the browser's Worker and runs the real solver. `lives` says how many requests each one answers
 * before it fails; 0 is a script that never loads.
 */
function fakeWorkers(lives: number[]) {
  const workers: Array<{ fail(): void }> = [];
  const asked: SolverRequest[] = [];
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: object) => void) | null = null;
    private readonly core = new SolverCore();
    private left = lives[workers.length] ?? Infinity;
    private alive = true;

    constructor() {
      workers.push({ fail: () => this.fail() });
      if (this.left === 0) setTimeout(() => this.fail(), 0);
    }

    private fail() {
      this.alive = false;
      this.onerror?.({});
    }

    postMessage(data: { id: number; request: SolverRequest }, transfer: ArrayBuffer[]) {
      const { id, request } = structuredClone(data, { transfer });
      asked.push(request);
      setTimeout(() => {
        if (!this.alive) return;
        if (this.left === 0) return this.fail();
        this.left -= 1;
        this.onmessage?.({ data: { id, result: this.core.handle(request).result } });
      }, 0);
    }

    terminate() {
      this.alive = false;
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  return Object.assign(workers, { asked });
}

afterEach(() => vi.unstubAllGlobals());

describe("the number of workers", () => {
  it.each([[2, 8, 1], [4, 8, 3], [16, 8, 6], [16, 4, 3]])("with %i cores and %i GB is %i", (hardwareConcurrency, deviceMemory, count) => {
    const workers = fakeWorkers([]);
    vi.stubGlobal("navigator", { hardwareConcurrency, deviceMemory });
    new SolverClient().close();
    expect(workers).toHaveLength(count);
  });
});

describe("solver client", () => {
  it("solves a scene, then follows changes to its lights", async () => {
    const h = harness();
    let done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0.5));
    h.client.setLights([light()]);
    await done;
    // 1000 lm in a closed room of 50% surfaces: 2000 lm arrive in total.
    expect(Math.abs(h.total([[0, 1]]) / 2000 - 1)).toBeLessThan(0.08);

    done = h.settled();
    h.client.setLights([light({ output: 500 }), light({ id: "b", layer: 1, position: [1, 2.7, 1] })]);
    await done;
    expect(Math.abs(h.total([[0, 1]]) / 1000 - 1)).toBeLessThan(0.08);
    expect(Math.abs(h.total([[1, 1]]) / 2000 - 1)).toBeLessThan(0.08);

    done = h.settled();
    h.client.setLights([light({ id: "b", layer: 1, position: [1, 2.7, 1] })]);
    await done;
    expect(h.field()!.layerIds).toEqual([1]);
    expect(h.errors).toEqual([]);
    h.client.close();
  });

  it("ends on the last position after a fast drag", async () => {
    const h = harness();
    let done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0.3));
    h.client.setLights([light()]);
    await done;
    done = h.settled();
    for (let i = 1; i <= 10; i += 1) h.client.setLights([light({ position: [i / 10, 2.7, 0] })], true);
    await done;
    const dragged = h.total([[0, 1]]);

    const fresh = harness();
    done = fresh.settled();
    fresh.client.setScene(boxRoom(3, 3, 3, 0.5, 0.3));
    fresh.client.setLights([light({ position: [1, 2.7, 0] })]);
    await done;
    expect(dragged / fresh.total([[0, 1]])).toBeCloseTo(1, 2);
    expect(h.errors).toEqual([]);
    h.client.close();
    fresh.client.close();
  });

  it.each([
    ["the first doesn't start", [0]],
    ["the last doesn't start", [Infinity, Infinity, 0]],
    ["none starts", [0, 0, 0]],
    ["the first stops halfway", [6]],
    ["two stop, one after the other", [Infinity, 2, 4]],
    ["all stop, one after the other", [9, 5, 3]],
  ])("lights the room without the workers that fail: %s", async (_, lives) => {
    fakeWorkers(lives);
    const h = harness({ workers: 3 });
    let done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0.5));
    h.client.setLights([light(), light({ id: "b", layer: 1, position: [1, 2.7, 1] })]);
    await done;
    expect(Math.abs(h.total([[0, 1]]) / 2000 - 1)).toBeLessThan(0.08);
    expect(Math.abs(h.total([[1, 1]]) / 2000 - 1)).toBeLessThan(0.08);

    done = h.settled();
    h.client.setLights([light({ output: 500, position: [0.5, 2.7, 0] })]);
    await done;
    expect(Math.abs(h.total([[0, 1]]) / 1000 - 1)).toBeLessThan(0.08);
    expect(h.field()!.layerIds).toEqual([0]);
    expect(h.errors).toEqual([]);
    h.client.close();
  });

  it("starts with the room that the camera is in and shows it while it works on the others", async () => {
    fakeWorkers([]);
    const h = harness({ workers: 2 });
    h.client.urgency = ({ id }) => Math.abs(Number(id) - 7);
    const shown: number[][] = [];
    h.client.onUpdate = (field) => shown.push(field.layerIds);
    const done = h.settled();
    h.client.setScene(row(12));
    h.client.setLights(lamps(12));
    await done;
    expect(shown[0]).toContain(7);
    expect(shown[0].length).toBeLessThan(6);
    expect(shown[shown.length - 1]).toHaveLength(12);
    for (const layer of [0, 7, 11]) expect(Math.abs(h.total([[layer, 1]]) / 2000 - 1)).toBeLessThan(0.08);
    expect(h.errors).toEqual([]);
    h.client.close();
  });

  it("has all the light of the room that the camera is in when it first shows it", async () => {
    fakeWorkers([]);
    const h = harness({ workers: 2 });
    h.client.urgency = ({ id }) => (["3", "6", "9"].includes(id) ? 0 : 1);
    let first: number[] | null = null;
    h.client.onUpdate = (field) => (first ??= field.layerIds);
    const done = h.settled();
    h.client.setScene(row(12));
    h.client.setLights(lamps(12));
    await done;
    expect(first).toEqual(expect.arrayContaining([3, 6, 9]));
    expect(first!.length).toBeLessThan(12);
    h.client.close();
  });

  it("solves each of many zones twice: for the first picture, and when all rays are there", async () => {
    const { asked } = fakeWorkers([]);
    const h = harness({ workers: 2, rays: 256 });
    const done = h.settled();
    h.client.setScene(row(17));
    h.client.setLights(lamps(17));
    await done;
    expect(asked.filter(({ type }) => type === "solve")).toHaveLength(34);
    h.client.close();
  });

  describe("after something in one of the rooms changed", () => {
    /** Lights five rooms, makes the change, and compares with the same room calculated from the start. */
    async function change(before: SolverMesh[], after: SolverMesh[]) {
      const { asked } = fakeWorkers([]);
      const h = harness({ workers: 2 });
      let done = h.settled();
      h.client.setScene(before);
      h.client.setLights(lamps(5));
      await done;
      const totals = (one: typeof h) => lamps(5).map(({ layer }) => one.total([[layer, 1]]));
      const was = totals(h);

      const first = asked.length;
      /** The light when the new room comes up, before anything of it is calculated. */
      let meanwhile: number[] = [];
      const adopt = h.client.onScene;
      h.client.onScene = (...scene) => {
        adopt(...scene);
        meanwhile = totals(h);
      };
      done = h.settled();
      h.client.setScene(after);
      await done;
      const again = asked.slice(first).flatMap((request) => (request.type === "direct" && request.from === 0 ? request.lights.map(({ id }) => id) : []));

      const fresh = harness({ workers: 2 });
      done = fresh.settled();
      fresh.client.setScene(after);
      fresh.client.setLights(lamps(5));
      await done;
      for (const { layer } of lamps(5)) h.luxOf(layer).forEach((lux, i) => expect(Math.abs(lux - fresh.luxOf(layer)[i])).toBeLessThan(0.01));
      expect([...h.errors, ...fresh.errors]).toEqual([]);
      h.client.close();
      fresh.client.close();
      return { was, meanwhile, again };
    }

    it.each([
      ["came", row(5), [...row(5), board(8)], ["2"]],
      ["went", [...row(2), board(8), ...row(5).slice(12)], row(5), ["2"]],
      ["moved", [board(8), ...row(5)], [board(8.3), ...row(5)], ["2"]],
      ["moved to another room", [board(0), ...row(5)], [board(4), ...row(5)], ["0", "1"]],
    ])("calculates only the lamps that shine there again: something %s", async (_, before, after, expected) => {
      const { was, meanwhile, again } = await change(before, after);
      expect(again.sort()).toEqual(expected);
      // Until then every zone gives the light that it gave before.
      meanwhile.forEach((total, i) => expect(Math.abs(total / was[i] - 1)).toBeLessThan(0.1));
    });

    it("calculates no lamp again for another color", async () => {
      const painted = row(5).map((side, i) => (i === 2 ? { ...side, reflectance: [0.8, 0.2, 0.1] as [number, number, number] } : side));
      expect((await change(row(5), painted)).again).toEqual([]);
    });
  });

  it("starts over when the worker that holds the light stops later on", async () => {
    const workers = fakeWorkers([]);
    const h = harness({ workers: 2 });
    const points = [new Float32Array([0, 0.75, 0]), new Float32Array([0, 1, 0])] as const;
    let done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0));
    h.client.setLights([light()]);
    await done;
    const before = (await h.client.probe(...points))!.get(0)![1];

    done = h.settled();
    const reading = h.client.probe(...points);
    workers[0].fail();
    // No number from a light that is gone.
    expect(await reading).toBeNull();
    await done;
    expect((await h.client.probe(...points))!.get(0)![1]).toBeCloseTo(before, 3);
    expect(h.errors).toEqual([]);
    h.client.close();
  });

  it("says what to do when the light can't be calculated, until it can", async () => {
    const h = harness();
    let done = h.settled();
    h.client.setScene([{ receives: true } as SolverMesh]);
    h.client.setLights([light()]);
    await done;
    expect(h.status()!.error).toMatch(/^The light couldn't be calculated\. Save the room to a file and reload the page\./);

    // A new light changes nothing about the room.
    done = h.settled();
    h.client.setLights([light({ output: 500 })]);
    await done;
    expect(h.status()!.error).toMatch(/^The light couldn't be calculated/);
    expect(h.updates()).toBe(0);

    done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0.5));
    await done;
    expect(h.status()!.error).toBeNull();
    expect(Math.abs(h.total([[0, 1]]) / 1000 - 1)).toBeLessThan(0.08);
    h.client.close();
  });

  it("reads lux at a point per layer", async () => {
    const h = harness();
    const done = h.settled();
    h.client.setScene(boxRoom(3, 3, 3, 0.5, 0));
    h.client.setLights([light()]);
    await done;
    const result = await h.client.probe(new Float32Array([0, 0.75, 0]), new Float32Array([0, 1, 0]));
    // Black room: only the direct light, 1000/pi cd at 1.95 m.
    expect(result!.get(0)![1]).toBeCloseTo(1000 / Math.PI / 1.95 ** 2, 0);
    h.client.close();
  });
});
