import { describe, expect, it } from "vitest";
import { lambertTable } from "../photometry/distribution";
import { SolverClient, type SolverStatus } from "./client";
import type { PointLight } from "./lights";
import type { LightField } from "./solver";
import type { Surfaces } from "./surfaces";
import { boxRoom } from "./testScene";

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

function harness() {
  const client = new SolverClient({ local: true, rays: 64 });
  let surfaces: Surfaces | null = null;
  let field: LightField | null = null;
  let updates = 0;
  let settle: (() => void) | null = null;
  const errors: string[] = [];
  client.onScene = (s, f) => {
    surfaces = s;
    field = f;
  };
  client.onUpdate = () => {
    updates += 1;
  };
  client.onStatus = (status: SolverStatus) => {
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
  return { client, settled, total, errors, updates: () => updates, field: () => field };
}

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
