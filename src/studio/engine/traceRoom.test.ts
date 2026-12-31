import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from "three";
import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { assembleLights, LayerTable } from "../light/assemble";
import { TEMPLATES } from "../model/templates";
import { luminanceOf, type Rgb } from "../photometry/color";
import { buildScene } from "../scene/build";
import { KIND } from "../trace/room";
import { buildFixture, buildRun } from "./fixtureMeshes";
import { TraceModel, type TraceMesh, type TraceTextures } from "./traceRoom";

const catalog = createCatalog(GENERIC_FAMILIES);
const noTextures = { color: () => null, detail: () => null } as unknown as TraceTextures;

function modelOf(id: string, meshes: TraceMesh[] = []) {
  const document = TEMPLATES.find((template) => template.id === id)!.build(catalog);
  const plan = assembleLights(document, buildScene(document), catalog, new LayerTable());
  const fixtures = plan.fixtures.map((placed) => ({ placed, visual: buildFixture(placed) }));
  const runs = plan.runs.map((placed) => ({ placed, visual: buildRun(placed) }));
  return { plan, model: new TraceModel({ meshes, panes: [], fixtures, runs, plan }, noTextures) };
}

describe("room for the ray tracer", () => {
  it.each(TEMPLATES.map(({ id }) => id))("shows the outside of every fixture in %s", (id) => {
    const { geometry, objects } = modelOf(id).model.room;
    const { positions, normals, indices, kinds } = geometry;
    let inside = 0;
    for (let t = 0; t < kinds.length; t += 1) {
      if (!(kinds[t] & KIND.fitting) || objects[geometry.objects[t]].lamp !== undefined) continue;
      const [a, b, c] = [0, 1, 2].map((corner) => indices[t * 3 + corner] * 3);
      const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
      const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (face.reduce((sum, value, k) => sum + value * (normals[a + k] + normals[b + k] + normals[c + k]), 0) < -1e-9) inside += 1;
    }
    expect(inside).toBe(0);
  });

  it("lights fixtures like the room around them", () => {
    const warm: Rgb = [140, 100, 60];
    const positions = Float32Array.from([-3, 0, -3, 3, 0, -3, 3, 0, 3]);
    const normals = Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const floor: TraceMesh = {
      mesh: new Mesh(new BufferGeometry(), new MeshStandardMaterial()),
      solver: { positions, normals, indices: Uint32Array.from([0, 2, 1]), reflectance: [0.5, 0.5, 0.5], occludes: true, receives: true },
      light: new BufferAttribute(Float32Array.from([...warm, ...warm, ...warm]), 3),
      open: false,
    };
    const { model, plan } = modelOf("gallery", [floor]);
    const { lux } = model.light(plan.lights, new Map(), 80, null, false);
    const own = [...lux.subarray(9, 12)] as Rgb;
    expect(luminanceOf(own)).toBeCloseTo(80, 2);
    expect(own[0] / own[2]).toBeCloseTo(warm[0] / warm[2], 3);
    expect([...lux.subarray(-3)]).toEqual([...lux.subarray(9, 12)]);
  });
});
