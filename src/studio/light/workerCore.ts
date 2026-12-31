/** What a solver worker does. Also runs on the main thread where workers aren't available. */
import { directLights, type Light } from "./lights";
import { LightSolver, RAY_BATCH, traceRays, type LayerSolution } from "./solver";
import { buildSurfaces, type SolverMesh, type Surfaces } from "./surfaces";

export type SolverRequest =
  | { type: "build"; meshes: SolverMesh[] }
  | { type: "adopt"; surfaces: Surfaces }
  | { type: "trace"; from: number; to: number; rayFrom: number }
  /** Lights of one opening (see `openingKey`); their results follow each other. */
  | { type: "direct"; lights: Light[]; from: number; to: number }
  | { type: "add-rays"; batch: Uint16Array }
  | { type: "set-light"; light: Light; dense: Float32Array }
  | { type: "rescale"; id: string; output: number; layer: number }
  | { type: "remove-light"; id: string }
  | { type: "drop-layer"; layer: number }
  | { type: "solve"; layer: number; maxRays?: number; maxBounces?: number }
  | { type: "probe"; points: Float32Array; normals: Float32Array; lights: Light[]; rays: number };

export type SolverResponses = {
  build: Surfaces;
  adopt: null;
  trace: Uint16Array;
  direct: Float32Array;
  "add-rays": null;
  "set-light": null;
  rescale: null;
  "remove-light": null;
  "drop-layer": null;
  solve: LayerSolution;
  probe: Array<[number, Float32Array]>;
};

export class SolverCore {
  private solver: LightSolver | null = null;

  private get active() {
    if (!this.solver) throw new Error("The light solver has no scene yet.");
    return this.solver;
  }

  /** Runs one request. `transfer` lists buffers the caller may hand over without copying. */
  handle(request: SolverRequest): { result: unknown; transfer: Transferable[] } {
    switch (request.type) {
      case "build": {
        const surfaces = buildSurfaces(request.meshes);
        this.solver = new LightSolver(surfaces);
        return { result: surfaces, transfer: [] };
      }
      case "adopt":
        this.solver = new LightSolver(request.surfaces);
        return { result: null, transfer: [] };
      case "trace": {
        const { surfaces } = this.active;
        const out = new Uint16Array((request.to - request.from) * RAY_BATCH);
        traceRays(surfaces, surfaces.cellPosition, surfaces.cellNormal, request.from, request.to, request.rayFrom, request.rayFrom + RAY_BATCH, out);
        return { result: out, transfer: [out.buffer] };
      }
      case "direct": {
        const { surfaces } = this.active;
        const out = new Float32Array((request.to - request.from) * request.lights.length);
        directLights(surfaces.bvh, surfaces, request.lights, request.from, request.to, out);
        return { result: out, transfer: [out.buffer] };
      }
      case "add-rays":
        this.active.addRays(request.batch);
        return { result: null, transfer: [] };
      case "set-light":
        this.active.setContribution(request.light, request.dense);
        return { result: null, transfer: [] };
      case "rescale":
        this.active.rescale(request.id, request.output, request.layer);
        return { result: null, transfer: [] };
      case "remove-light":
        this.active.removeLight(request.id);
        return { result: null, transfer: [] };
      case "drop-layer":
        this.active.dropLayer(request.layer);
        return { result: null, transfer: [] };
      case "solve": {
        const solution = this.active.solveLayer(request.layer, { maxRays: request.maxRays, maxBounces: request.maxBounces });
        // The solver keeps `direct` for probes, so the page gets its own copy.
        const copy = { direct: solution.direct.slice(), toward: solution.toward.slice(), bounced: solution.bounced };
        return { result: copy, transfer: [copy.direct.buffer, copy.toward.buffer, copy.bounced.buffer as ArrayBuffer] };
      }
      case "probe":
        return {
          result: [...this.active.probe(request.points, request.normals, request.lights, request.rays)],
          transfer: [],
        };
    }
  }
}
