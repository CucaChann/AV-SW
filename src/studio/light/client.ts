/**
 * Runs the light solver on background threads and keeps a `LightField` current.
 *
 * One worker coordinates: it holds the traced rays and every light's
 * contribution. All workers trace rays and direct light. A change shows up in
 * two steps: a quick solution while the user drags, then a refined one.
 */
import { openingKey, type Light } from "./lights";
import { LightField, RAY_BATCH } from "./solver";
import type { SolverMesh, Surfaces } from "./surfaces";
import { SolverCore, type SolverRequest, type SolverResponses } from "./workerCore";

type Port = {
  /** It stopped, and will never answer again. */
  readonly failed: boolean;
  send(request: SolverRequest, transfer?: ArrayBuffer[]): Promise<unknown>;
  close(): void;
};

class WorkerPort implements Port {
  failed = false;
  private next = 1;
  private waiting = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>();

  constructor(
    private readonly worker: Worker,
    onFail: () => void,
  ) {
    worker.onmessage = (event: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const { id, result, error } = event.data;
      const entry = this.waiting.get(id);
      if (!entry) return;
      this.waiting.delete(id);
      if (error === undefined) entry.resolve(result);
      else entry.reject(new Error(error));
    };
    // Its script didn't load, it crashed, or an answer got lost.
    const fail = () => {
      if (this.failed) return;
      this.close();
      onFail();
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
  }

  send(request: SolverRequest, transfer: ArrayBuffer[] = []) {
    return new Promise<unknown>((resolve, reject) => {
      if (this.failed) throw new Error("A light worker stopped.");
      const id = this.next;
      this.next += 1;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, request }, transfer);
    });
  }

  close() {
    this.failed = true;
    this.worker.terminate();
    for (const entry of this.waiting.values()) entry.reject(new Error("A light worker stopped."));
    this.waiting.clear();
  }
}

/** Same work on the page's own thread, yielding between steps so the page stays usable. */
class LocalPort implements Port {
  readonly failed = false;
  private core = new SolverCore();

  async send(request: SolverRequest) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    return this.core.handle(request).result;
  }

  close() {}
}

export type SolverStatus = {
  /** 0 to 1 while refining; 1 when settled. */
  progress: number;
  /** Something is being computed right now. */
  busy: boolean;
  error: string | null;
};

export type SolverOptions = {
  /** Bounce rays per cell once settled. */
  rays?: number;
  workers?: number;
  /** Test hook and fallback: run without workers. */
  local?: boolean;
};

const DRAFT_RAYS = 64;

/** `Promise.all` that also waits when one part fails, so nothing of it is still running when the next step starts. */
async function all<T>(parts: Array<Promise<T>>): Promise<T[]> {
  await Promise.allSettled(parts);
  return Promise.all(parts);
}

const tableIds = new WeakMap<object, number>();
let nextTableId = 1;

/** Changes when anything but brightness or layer changes. */
function shapeOf(light: Light) {
  let table = 0;
  if ("table" in light) {
    table = tableIds.get(light.table) ?? 0;
    if (!table) {
      table = nextTableId;
      nextTableId += 1;
      tableIds.set(light.table, table);
    }
  }
  const round = (v: readonly number[]) => v.map((value) => value.toFixed(4)).join(",");
  switch (light.kind) {
    case "point":
      return `p${table}|${round(light.position)}|${round(light.axis)}|${round(light.front)}`;
    case "line":
      return `l${table}|${round(light.start)}|${round(light.end)}|${round(light.axis)}`;
    case "ring":
      return `r${table}|${round(light.center)}|${round(light.halfU)}|${round(light.halfV)}|${round(light.axis)}|${light.front ? round(light.front) : ""}`;
    case "area":
      return `a${table}|${round(light.center)}|${round(light.halfU)}|${round(light.halfV)}`;
    case "sun":
      return `s|${round(light.axis)}|${light.panes.map(({ center, right, half }) => round([...center, ...right, ...half])).join(";")}`;
  }
}

type Scene = { meshes: SolverMesh[]; tag: unknown };

export class SolverClient {
  private ports: Port[];
  private surfaces: Surfaces | null = null;
  private field: LightField | null = null;
  /** The last scene given, for starting over. */
  private scene: Scene | null = null;
  /** The scene, while it still has to be built. */
  private wantedMeshes: Scene | null = null;
  private wanted: Light[] = [];
  private have = new Map<string, { shape: string; output: number; layer: number }>();
  private solvedLayers = new Set<number>();
  private staleLayers = new Set<number>();
  private rays = 0;
  private readonly targetRays: number;
  private running = false;
  private dirty = false;
  private closed = false;
  private interactive = false;
  private done = true;
  private error: string | null = null;

  /** A new field was created (the scene's geometry changed). `tag` is the one given to `setScene`. */
  onScene: (surfaces: Surfaces, field: LightField, tag: unknown) => void = () => {};
  /** The field holds new light; `shown` is false when it is only for a scene that isn't on. */
  onUpdate: (field: LightField, shown: boolean) => void = () => {};
  onStatus: (status: SolverStatus) => void = () => {};

  constructor(options: SolverOptions = {}) {
    this.targetRays = options.rays ?? 256;
    this.ports = options.local ? [new LocalPort()] : createPorts(options.workers, () => this.startOver());
  }

  /** Whether the light that was last asked for is there. What may still be going on is for scenes that aren't on. */
  get finished() {
    return this.done;
  }

  setScene(meshes: SolverMesh[], tag?: unknown) {
    this.scene = this.wantedMeshes = { meshes, tag };
    this.wake();
  }

  /** `interactive` favors speed: set it while something is being dragged. */
  setLights(lights: Light[], interactive = false) {
    this.wanted = lights;
    this.interactive = interactive;
    this.wake();
  }

  /**
   * Lux at free points per layer (white light, full output), or null while there is no solution to read.
   * A reading at one point gets many more rays than each point of a large grid: 1 % grain rather than 5 %.
   */
  async probe(points: Float32Array, normals: Float32Array, rays = Math.round(Math.min(4096, Math.max(192, (120000 * 3) / points.length)))) {
    if (!this.surfaces) return null;
    const port = this.ports[0];
    try {
      return new Map((await port.send({ type: "probe", points, normals, lights: this.wanted, rays })) as SolverResponses["probe"]);
    } catch (error) {
      if (port.failed) return null;
      throw error;
    }
  }

  close() {
    this.closed = true;
    for (const port of this.ports) port.close();
  }

  private ask(port: number, request: SolverRequest, transfer?: ArrayBuffer[]) {
    return this.ports[port].send(request, transfer);
  }

  private wake() {
    this.dirty = true;
    this.done = false;
    if (!this.running) void this.run();
  }

  /** Each worker holds a part of the work, so once one of them stops all of it is done again. */
  private startOver() {
    if (!this.scene) return;
    this.wantedMeshes = this.scene;
    this.wake();
  }

  /** Goes on with the workers that still answer, or without any: slower, but it works. */
  private leaveFailed() {
    if (!this.ports.some((port) => port.failed)) return;
    this.ports = this.ports.filter((port) => !port.failed);
    if (this.ports.length === 0) this.ports = [new LocalPort()];
    this.surfaces = null;
  }

  private async run() {
    this.running = true;
    let told = false;
    try {
      while (!this.closed) {
        if (this.dirty) told = false;
        this.dirty = false;
        this.leaveFailed();
        if (this.wantedMeshes) {
          await this.rebuild(this.wantedMeshes);
          continue;
        }
        if (!this.surfaces) break;
        if (this.rays === 0) await this.trace(1);
        await this.updateLights(false);
        if (this.dirty) continue;
        if (this.rays < this.targetRays) {
          this.status(true);
          // Bigger helpings once the first picture is up.
          await this.trace(this.rays < DRAFT_RAYS ? 1 : 3);
          for (const layer of this.solvedLayers) this.staleLayers.add(layer);
          if (this.dirty) continue;
        }
        if (this.staleLayers.size > 0) {
          await this.solveStale(false);
          continue;
        }
        // The picture is finished. Now what other scenes will need.
        if (!told) this.status(false);
        told = true;
        if (await this.updateLights(true)) continue;
        break;
      }
      if (!this.closed && !told) this.status(false);
    } catch (error) {
      this.wantedMeshes ??= this.scene;
      // After a worker stopped, the next run follows at once. Any other problem would only come back.
      if (!this.closed && !this.dirty) {
        const reason = error instanceof Error ? error.message : String(error);
        this.error = `The light couldn't be calculated. Save the room to a file and reload the page. If that doesn't help, remove some furniture. (${reason})`;
        this.done = true;
        this.onStatus({ progress: 0, busy: false, error: this.error });
      }
    } finally {
      this.running = false;
    }
    if (this.dirty && !this.closed) void this.run();
  }

  private status(busy: boolean) {
    this.done = !busy;
    this.onStatus({ progress: Math.min(1, this.rays / this.targetRays), busy, error: this.error });
  }

  private async rebuild(scene: Scene) {
    this.onStatus({ progress: 0, busy: true, error: this.error });
    const surfaces = (await this.ask(0, { type: "build", meshes: scene.meshes })) as SolverResponses["build"];
    // Something newer arrived while this one was being prepared.
    if (this.wantedMeshes !== scene) return;
    await all(this.ports.slice(1).map((port) => port.send({ type: "adopt", surfaces })));
    if (this.wantedMeshes === scene) this.wantedMeshes = null;
    this.error = null;
    this.surfaces = surfaces;
    this.rays = 0;
    this.have.clear();
    this.solvedLayers.clear();
    this.staleLayers.clear();
    this.field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
    this.onScene(surfaces, this.field, scene.tag);
  }

  private async trace(batches: number) {
    const { cellCount } = this.surfaces!;
    const workers = this.ports.length;
    for (let b = 0; b < batches && this.rays < this.targetRays; b += 1) {
      const rayFrom = this.rays;
      const chunk = Math.ceil(cellCount / workers);
      const parts = await all(
        this.ports.map(async (port, index) => {
          const from = Math.min(cellCount, index * chunk);
          const to = Math.min(cellCount, from + chunk);
          return from < to ? ((await port.send({ type: "trace", from, to, rayFrom })) as Uint16Array) : new Uint16Array(0);
        }),
      );
      const batch = new Uint16Array(cellCount * RAY_BATCH);
      let offset = 0;
      for (const part of parts) {
        batch.set(part, offset);
        offset += part.length;
      }
      await this.ask(0, { type: "add-rays", batch }, [batch.buffer]);
      this.rays += RAY_BATCH;
      if (this.wantedMeshes) return;
    }
  }

  /** Brings the solution in line with the lights that are wanted, or with those for `later` too. Returns whether there was anything to do. */
  private async updateLights(later: boolean) {
    const lights = this.wanted;
    const interactive = this.interactive;
    const present = new Set(lights.map((light) => light.id));
    for (const [id, entry] of this.have) {
      if (present.has(id)) continue;
      this.staleLayers.add(entry.layer);
      this.have.delete(id);
      await this.ask(0, { type: "remove-light", id });
    }

    const changed: Light[] = [];
    for (const light of lights) {
      const shape = shapeOf(light);
      const entry = this.have.get(light.id);
      if (light.later && !later && entry?.shape !== shape) continue;
      if (entry && entry.shape === shape) {
        if (entry.output !== light.output || entry.layer !== light.layer) {
          this.staleLayers.add(entry.layer);
          this.staleLayers.add(light.layer);
          this.have.set(light.id, { shape, output: light.output, layer: light.layer });
          await this.ask(0, { type: "rescale", id: light.id, output: light.output, layer: light.layer });
        }
        continue;
      }
      if (entry) this.staleLayers.add(entry.layer);
      changed.push(light);
    }

    await this.solveDirect(changed, later);
    const used = new Set(lights.map((light) => light.layer));
    for (const layer of [...this.solvedLayers]) {
      if (used.has(layer)) continue;
      this.solvedLayers.delete(layer);
      this.staleLayers.delete(layer);
      this.field?.removeLayer(layer);
      await this.ask(0, { type: "drop-layer", layer });
    }
    for (const layer of [...this.staleLayers]) if (!used.has(layer)) this.staleLayers.delete(layer);
    if (this.staleLayers.size > 0) {
      const layers = [...this.staleLayers];
      await this.solveStale(interactive);
      // Quick results are shown now and redone properly once the dragging stops.
      if (interactive) for (const layer of layers) this.staleLayers.add(layer);
      if (interactive && !this.dirty) this.interactive = false;
      return true;
    }
    return false;
  }

  /** With `patient` it stops as soon as something more urgent comes up. */
  private async solveDirect(lights: Light[], patient: boolean) {
    if (lights.length === 0) return;
    const { sampleCount } = this.surfaces!;
    const openings = new Map<string, Light[]>();
    for (const light of lights) {
      const key = openingKey(light);
      const group = openings.get(key);
      if (group) group.push(light);
      else openings.set(key, [light]);
    }
    // A few lights are split across workers; many lights go one per worker.
    const parts = openings.size >= this.ports.length ? 1 : this.ports.length;
    const chunk = Math.ceil(sampleCount / parts);
    const jobs = [...openings.values()].map((group) => ({ group, dense: group.map(() => new Float32Array(sampleCount)), left: parts }));
    const queue = jobs.flatMap((job) =>
      Array.from({ length: parts }, (_, k) => ({ job, from: Math.min(sampleCount, k * chunk), to: Math.min(sampleCount, (k + 1) * chunk) })),
    );
    let next = 0;
    await all(
      this.ports.map(async (port) => {
        while (next < queue.length && !this.wantedMeshes && !(patient && this.dirty)) {
          const { job, from, to } = queue[next];
          next += 1;
          if (from < to) {
            const values = (await port.send({ type: "direct", lights: job.group, from, to })) as Float32Array;
            job.dense.forEach((dense, k) => dense.set(values.subarray(k * (to - from), (k + 1) * (to - from)), from));
          }
          job.left -= 1;
          if (job.left > 0) continue;
          for (const [k, light] of job.group.entries()) {
            const dense = job.dense[k];
            await this.ask(0, { type: "set-light", light, dense }, [dense.buffer]);
            this.have.set(light.id, { shape: shapeOf(light), output: light.output, layer: light.layer });
            this.staleLayers.add(light.layer);
          }
        }
      }),
    );
  }

  private async solveStale(draft: boolean) {
    const layers = [...this.staleLayers];
    this.staleLayers.clear();
    for (const layer of layers) {
      const solution = (await this.ask(0, {
        type: "solve",
        layer,
        ...(draft ? { maxRays: DRAFT_RAYS, maxBounces: 4 } : {}),
      })) as SolverResponses["solve"];
      if (this.wantedMeshes || !this.field) return;
      this.field.setLayer(layer, solution);
      this.solvedLayers.add(layer);
    }
    if (this.field && layers.length > 0) this.onUpdate(this.field, this.wanted.some((light) => !light.later && layers.includes(light.layer)));
  }
}

function createPorts(requested: number | undefined, onFail: () => void): Port[] {
  const cores = typeof navigator === "undefined" ? 2 : navigator.hardwareConcurrency || 2;
  const count = Math.max(1, Math.min(6, requested ?? cores - 1));
  try {
    return Array.from(
      { length: count },
      () => new WorkerPort(new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }), onFail),
    );
  } catch {
    // Some embedded pages forbid workers; slower, but it still works.
    return [new LocalPort()];
  }
}
