/**
 * Runs the light solver on background threads and keeps a `LightField` current.
 *
 * All workers trace rays and direct light, and each solves the layers it is home
 * to. What the camera sees comes first, and new light shows while the rest of a
 * home is still being worked on. A change shows up in two steps: a quick solution
 * while the user drags, then a refined one.
 */
import { thisComputer } from "../trace/client";
import { carryLight, changeOf } from "./change";
import { openingKey, type Light } from "./lights";
import { LightField, RAY_BATCH } from "./solver";
import { buffersOf, type SolverMesh, type Surfaces } from "./surfaces";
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
/** With more layers than this, solving them again for a few more rays takes longer than it is worth. */
const FEW_LAYERS = 15;
/** New light is passed on about this often, in milliseconds. So is the same light with less grain, which is hard to tell apart. */
const SHOW_EVERY = { new: 500, finer: 3000 };
/** Jobs that each worker has at a time, so that none waits while the page is busy drawing. */
const AHEAD = 2;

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

/** Lights whose direct light is calculated together. */
type Job = {
  lights: Light[];
  /** They were in the picture already, and the person is changing them. */
  moved: boolean;
  /** Runs of samples that no worker has started on, and how many aren't finished. */
  runs: Array<[from: number, to: number]>;
  left: number;
  /** Lux per sample of each light. */
  dense: Float32Array[] | null;
  done: boolean;
};

/** The item with the lowest number. */
function lowest<T>(items: T[], numberOf: (item: T) => number): T | undefined {
  let [best, least]: [T | undefined, number] = [undefined, Infinity];
  for (const item of items) {
    const number = numberOf(item);
    if (best === undefined || number < least) [best, least] = [item, number];
  }
  return best;
}

export class SolverClient {
  private ports: Port[];
  private surfaces: Surfaces | null = null;
  private field: LightField | null = null;
  /** The last scene given, for starting over. */
  private scene: Scene | null = null;
  /** The scene, while it still has to be built. */
  private wantedMeshes: Scene | null = null;
  /** What the workers have. */
  private built: SolverMesh[] | null = null;
  private wanted: Light[] = [];
  private have = new Map<string, { shape: string; output: number; layer: number }>();
  private solvedLayers = new Set<number>();
  private staleLayers = new Set<number>();
  /** Solved, and not passed on yet. */
  private newLayers = new Set<number>();
  private passedOn = 0;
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
  /** Lights with a low number are calculated first. Those below 1 are all in the first picture. */
  urgency: (light: Light) => number = () => 0;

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
    const { ports } = this;
    try {
      const parts = await all(
        ports.map((port, home) => port.send({ type: "probe", points, normals, lights: this.wanted.filter(({ layer }) => this.homeOf(layer) === home), rays }) as Promise<SolverResponses["probe"]>),
      );
      return new Map(parts.flat());
    } catch (error) {
      if (ports.some((port) => port.failed)) return null;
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

  /** The worker that keeps a layer and its lights. */
  private homeOf(layer: number) {
    return layer % this.ports.length;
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
    this.built = null;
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
          await this.trace(this.solvedLayers.size > FEW_LAYERS ? Infinity : this.rays < DRAFT_RAYS ? 1 : 3);
          for (const layer of this.solvedLayers) this.staleLayers.add(layer);
          if (this.dirty) continue;
        }
        if (this.staleLayers.size > 0) {
          await this.calculate([], this.staleLayers);
          continue;
        }
        // The picture is finished. Now what other scenes will need.
        this.passOn(true);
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
    const lights = this.wanted.filter(({ later }) => !later);
    const known = lights.length > 0 ? lights.filter(({ id }) => this.have.has(id)).length / lights.length : 1;
    this.onStatus({ progress: (known + Math.min(1, this.rays / this.targetRays)) / 2, busy, error: this.error });
  }

  private async rebuild(scene: Scene) {
    this.onStatus({ progress: 0, busy: true, error: this.error });
    const { surfaces, copies } = (await this.ask(0, { type: "build", meshes: scene.meshes, copies: this.ports.length - 1 })) as SolverResponses["build"];
    // Something newer arrived while this one was being prepared.
    if (this.wantedMeshes !== scene) return;
    const change = this.built && changeOf(this.built, scene.meshes);
    const adopted = this.ports.map((port, index) => {
      const copy = index > 0 ? copies[index - 1] : null;
      return port.send({ type: "adopt", surfaces: copy, change }, copy ? buffersOf(copy) : []) as Promise<SolverResponses["adopt"]>;
    });
    const kept = new Set((await all(adopted)).flat());
    if (this.wantedMeshes === scene) this.wantedMeshes = null;
    this.error = null;
    this.rays = 0;
    for (const id of [...this.have.keys()]) if (!kept.has(id)) this.have.delete(id);
    this.solvedLayers.clear();
    this.newLayers.clear();
    this.staleLayers = new Set([...this.have.values()].map(({ layer }) => layer));
    const field = new LightField(surfaces.sampleCount, surfaces.cellCount, surfaces.blendCell, surfaces.blendWeight);
    // Until it is calculated, every zone gives the light that it gave before.
    const layers = new Set(this.wanted.map(({ layer }) => layer));
    if (this.built && this.surfaces && this.field) carryLight({ meshes: this.built, surfaces: this.surfaces, field: this.field }, { meshes: scene.meshes, surfaces, field }, layers);
    this.built = scene.meshes;
    this.surfaces = surfaces;
    this.field = field;
    this.onScene(surfaces, field, scene.tag);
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
      await all(this.ports.map((port) => port.send({ type: "add-rays", batch })));
      this.rays += RAY_BATCH;
      if (this.wantedMeshes || this.dirty) return;
    }
  }

  /** Brings the solution in line with the lights that are wanted, or with those for `later` too. Returns whether there was anything to do. */
  private async updateLights(later: boolean) {
    const lights = this.wanted;
    const interactive = this.interactive;
    /** Layers with a light that was in the picture already and isn't the same any more. */
    const moved = new Set<number>();
    const present = new Set(lights.map((light) => light.id));
    for (const [id, entry] of this.have) {
      if (present.has(id)) continue;
      moved.add(entry.layer);
      this.have.delete(id);
      await this.ask(this.homeOf(entry.layer), { type: "remove-light", id });
    }

    const changed: Light[] = [];
    for (const light of lights) {
      const shape = shapeOf(light);
      const entry = this.have.get(light.id);
      if (light.later && !later && entry?.shape !== shape) continue;
      if (entry && entry.shape === shape && this.homeOf(entry.layer) === this.homeOf(light.layer)) {
        if (entry.output !== light.output || entry.layer !== light.layer) {
          moved.add(entry.layer);
          moved.add(light.layer);
          this.have.set(light.id, { shape, output: light.output, layer: light.layer });
          await this.ask(this.homeOf(light.layer), { type: "rescale", id: light.id, output: light.output, layer: light.layer });
        }
        continue;
      }
      if (entry) {
        moved.add(entry.layer);
        moved.add(light.layer);
      }
      changed.push(light);
    }

    const used = new Set(lights.map((light) => light.layer));
    for (const layer of this.field?.layerIds ?? []) {
      if (used.has(layer)) continue;
      this.solvedLayers.delete(layer);
      this.field?.removeLayer(layer);
      await this.ask(this.homeOf(layer), { type: "drop-layer", layer });
    }
    for (const layer of [...moved, ...changed.map(({ layer }) => layer)]) this.staleLayers.add(layer);
    for (const layer of [...this.staleLayers]) if (!used.has(layer)) this.staleLayers.delete(layer);
    // Those that are only waiting for more rays can wait a little longer.
    const due = [...this.staleLayers].filter((layer) => moved.has(layer) || !this.solvedLayers.has(layer) || changed.some((light) => light.layer === layer));
    if (due.length === 0) return false;
    await this.calculate(changed, due, moved, interactive);
    // Quick results are shown now and redone properly once the dragging stops.
    if (interactive) for (const layer of due) this.staleLayers.add(layer);
    if (interactive && !this.dirty) this.interactive = false;
    return true;
  }

  /**
   * Calculates what these lights shine on, and every due layer as soon as that is known for all of its lights.
   * It stops when there is something newer to do, except for layers that `moved`: they have to follow the hand.
   */
  private async calculate(lights: Light[], due: Iterable<number>, moved = new Set<number>(), draft = false) {
    const layers = new Set(due);
    const jobs = this.jobsFor(lights);
    const stopped = (isMoved: boolean) => this.wantedMeshes !== null || (this.dirty && !isMoved);
    const work = async (port: Port, home: number) => {
      for (;;) {
        const urgency = new Map<number, number>();
        for (const light of this.wanted) urgency.set(light.layer, Math.min(urgency.get(light.layer) ?? Infinity, this.urgency(light)));
        const urgencyOf = (layer: number) => (moved.has(layer) ? -1 : (urgency.get(layer) ?? Infinity));
        const waiting = new Set(jobs.filter(({ done }) => !done).flatMap((job) => job.lights.map(({ layer }) => layer)));
        const layer = lowest([...layers].filter((one) => this.homeOf(one) === home && !waiting.has(one)), urgencyOf);
        if (layer !== undefined && !stopped(moved.has(layer))) {
          layers.delete(layer);
          await this.solve(layer, draft);
          continue;
        }
        const job = lowest(jobs.filter(({ runs }) => runs.length > 0), (one) => (one.moved ? -1 : Math.min(...one.lights.map((light) => urgencyOf(light.layer)))));
        if (!job || stopped(job.moved)) return;
        await this.shine(port, job);
      }
    };
    // The last lights of a layer may be ready after its worker ran out of work, so they all look twice.
    for (let round = 0; round < 2; round += 1) await all(Array.from({ length: AHEAD }, () => this.ports.map(work)).flat());
    if (draft || !this.dirty) this.passOn(true);
  }

  private jobsFor(lights: Light[]): Job[] {
    const openings = new Map<string, Light[]>();
    for (const light of lights) openings.set(openingKey(light), [...(openings.get(openingKey(light)) ?? []), light]);
    // A few lights are split across workers; many lights go one per worker.
    const parts = openings.size >= this.ports.length ? 1 : this.ports.length;
    const { sampleCount } = this.surfaces!;
    const cut = (part: number) => Math.round((sampleCount * part) / parts);
    return [...openings.values()].map((group) => ({
      lights: group,
      moved: group.some(({ id }) => this.have.has(id)),
      runs: Array.from({ length: parts }, (_, part) => [cut(part), cut(part + 1)]),
      left: parts,
      dense: null,
      done: false,
    }));
  }

  /** Does the next run of a job. After the last one the result goes to where the layers of its lights live. */
  private async shine(port: Port, job: Job) {
    const { sampleCount } = this.surfaces!;
    const [from, to] = job.runs.shift()!;
    const values = (await port.send({ type: "direct", lights: job.lights, from, to })) as Float32Array;
    job.dense ??= job.lights.map(() => new Float32Array(sampleCount));
    job.dense.forEach((dense, k) => dense.set(values.subarray(k * (to - from), (k + 1) * (to - from)), from));
    job.left -= 1;
    if (job.left > 0) return;
    for (const [k, light] of job.lights.entries()) {
      const known = this.have.get(light.id);
      if (known && this.homeOf(known.layer) !== this.homeOf(light.layer)) await this.ask(this.homeOf(known.layer), { type: "remove-light", id: light.id });
      await this.ask(this.homeOf(light.layer), { type: "set-light", light, dense: job.dense[k] }, [job.dense[k].buffer as ArrayBuffer]);
      this.have.set(light.id, { shape: shapeOf(light), output: light.output, layer: light.layer });
    }
    job.done = true;
  }

  private async solve(layer: number, draft: boolean) {
    this.staleLayers.delete(layer);
    const solution = (await this.ask(this.homeOf(layer), {
      type: "solve",
      layer,
      ...(draft ? { maxRays: DRAFT_RAYS, maxBounces: 4 } : {}),
    })) as SolverResponses["solve"];
    if (this.wantedMeshes || !this.field) return;
    const wait = this.solvedLayers.has(layer) && !draft ? SHOW_EVERY.finer : SHOW_EVERY.new;
    this.field.setLayer(layer, solution);
    this.solvedLayers.add(layer);
    this.newLayers.add(layer);
    if (performance.now() - this.passedOn > wait) this.passOn(false);
  }

  /** Shows what is new. Unless it has to be `now`, that waits until all of the light is there where the camera is. */
  private passOn(now: boolean) {
    const { field, newLayers } = this;
    if (!field || newLayers.size === 0) return;
    if (!now && this.wanted.some((light) => !light.later && this.urgency(light) < 1 && !field.layer(light.layer))) return;
    const shown = this.wanted.some((light) => !light.later && newLayers.has(light.layer));
    newLayers.clear();
    if (!this.done) this.status(true);
    this.onUpdate(field, shown);
    this.passedOn = performance.now();
  }
}

/** Every worker has its own copy of the home, a quarter of a gigabyte for a large one: fewer of them where memory is short. */
function workersFor({ cores, memory }: ReturnType<typeof thisComputer>, wanted = cores - 1) {
  return Math.max(1, Math.min(memory > 4 ? 6 : 3, wanted));
}

function createPorts(requested: number | undefined, onFail: () => void): Port[] {
  const count = workersFor(thisComputer(), requested);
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
