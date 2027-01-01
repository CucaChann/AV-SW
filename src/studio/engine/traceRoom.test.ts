import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from "three";
import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { assembleLights, LayerTable } from "../light/assemble";
import { TEMPLATES } from "../model/templates";
import type { Rgb } from "../photometry/color";
import { buildScene } from "../scene/build";
import { shellOf } from "../scene/shell";
import { KIND } from "../trace/room";
import { cutawayFrom, wallOfRun } from "./cutaway";
import { buildFixture, buildRun } from "./fixtureMeshes";
import { TraceModel, type TraceMesh, type TraceTextures } from "./traceRoom";

const catalog = createCatalog(GENERIC_FAMILIES);
const noTextures = { color: () => null, detail: () => null } as unknown as TraceTextures;

function modelOf(id: string, meshes: TraceMesh[] = []) {
  const document = TEMPLATES.find((template) => template.id === id)!.build(catalog);
  const plan = assembleLights(document, buildScene(document), catalog, new LayerTable());
  const fixtures = plan.fixtures.map((placed) => ({ placed, visual: buildFixture(placed), wall: null }));
  const runs = plan.runs.map((placed) => ({ placed, visual: buildRun(placed), wall: wallOfRun(document.room, document.elements, placed) }));
  return { document, plan, runs, model: new TraceModel({ meshes, panes: [], fixtures, runs, plan }, noTextures, new Map()) };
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

  it("gives each fixture the light around it, and the rest its own", () => {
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
    const ids = [...plan.fixtures.map(({ fixture }) => `fixture/${fixture.id}`), ...plan.runs.map(({ run }) => `run/${run.id}`)];
    const around = new Map(ids.map((id, i) => [id, [i + 1, 2 * i + 2, 3 * i + 3] as Rgb]));
    const { lux } = model.light(plan.lights, new Map(), around, null, false);
    expect([...lux.subarray(0, 9)]).toEqual([...warm, ...warm, ...warm]);
    const seen = new Set<number>();
    for (let i = 9; i < lux.length; i += 3) {
      seen.add(lux[i]);
      expect(lux[i + 1]).toBe(2 * lux[i]);
      expect(lux[i + 2]).toBe(3 * lux[i]);
    }
    expect([...seen]).toEqual(ids.map((_, i) => i + 1));
  });

  it("leaves the light in millwork out together with its wall", () => {
    const { document, model, plan, runs } = modelOf("kitchen");
    const wall = runs.find((run) => run.wall)!.wall!;
    const { normal, a } = shellOf(document.room).faces.get(wall)!;
    const hidden = model.hiddenBy(cutawayFrom(document.room, [a[0] - normal[0] * 5, 1.6, a[1] - normal[1] * 5]))!;
    const lamps = plan.lights.filter(({ kind }) => kind !== "sun").map(({ id }) => id);
    const { objects } = model.room;
    for (const { placed, wall: own } of runs) {
      const lens = objects.findIndex(({ lamp }) => lamp === lamps.indexOf(`run/${placed.run.id}`));
      expect(hidden[lens], placed.slot?.label).toBe(own === wall ? 1 : 0);
    }
  });
});
