import { BufferAttribute, BufferGeometry, SphereGeometry } from "three";
import { describe, expect, it } from "vitest";
import { buildBvh, closestHit, HIT } from "../light/bvh";
import type { PointLight } from "../light/lights";
import { LightField, LightSolver } from "../light/solver";
import { buildSurfaces } from "../light/surfaces";
import { boxRoom } from "../light/testScene";
import { beamTable } from "../photometry/distribution";
import { MeshBuilder, type MeshData } from "../scene/meshBuilder";
import { splitLongEdges } from "./furniture";

function geometryOf(mesh: MeshData) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(mesh.uvs, 2));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  return geometry;
}

/** A sideboard the way models have it: twelve large triangles, and every side with corners of its own. */
const sideboard = () => geometryOf(new MeshBuilder().box([-1.2, 0, -0.25], [1.2, 0.7, 0.25], { step: Infinity }).build());

function read(geometry: BufferGeometry) {
  const array = (name: string) => Array.from(geometry.attributes[name].array);
  const [place, normal, uv] = [array("position"), array("normal"), array("uv")];
  const triangles = Array.from({ length: geometry.index!.count / 3 }, (_, t) => [0, 1, 2].map((k) => geometry.index!.getX(t * 3 + k)));
  const at = (i: number) => place.slice(i * 3, i * 3 + 3);
  const edges = triangles.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]]);
  const length = ([a, b]: number[]) => Math.hypot(...at(a).map((value, k) => value - at(b)[k]));
  return { place, normal, uv, triangles, at, edges, length };
}

describe("splitting the large triangles of furniture", () => {
  it("leaves no long edges, and shorter ones on top than on the sides", () => {
    const { edges, length, at, normal } = read(splitLongEdges(sideboard()));
    const longest = (test: (i: number) => boolean) => Math.max(...edges.filter((edge) => edge.every(test)).map(length));
    expect(longest((i) => normal[i * 3 + 1] > 0.9)).toBeLessThanOrEqual(0.1);
    expect(longest((i) => at(i)[1] < 0.6)).toBeGreaterThan(0.12);
    expect(longest(() => true)).toBeLessThanOrEqual(0.25);
  });

  it("opens no cracks: every edge still has a neighbour with the same two ends", () => {
    const { edges, at } = read(splitLongEdges(sideboard()));
    const uses = new Map<string, number>();
    for (const [a, b] of edges) {
      const key = [at(a).join(), at(b).join()].sort().join(" ");
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
    expect(new Set(uses.values())).toEqual(new Set([2]));
  });

  it("keeps the front of every triangle, the size, the texture and the shading", () => {
    // Shaded round from left to right, with a texture that runs along.
    const geometry = geometryOf(new MeshBuilder().quad([-1, 0.7, 0.25], [2, 0, 0], [0, 0, -0.5], { step: Infinity }).build());
    const slanted = [-1, 1, -1, 1].flatMap((side) => [side * Math.SQRT1_2, Math.SQRT1_2, 0]);
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(slanted), 3));
    const { place, normal, uv, triangles, at } = read(splitLongEdges(geometry));
    let area = 0;
    for (const [a, b, c] of triangles) {
      const up = (at(b)[2] - at(a)[2]) * (at(c)[0] - at(a)[0]) - (at(b)[0] - at(a)[0]) * (at(c)[2] - at(a)[2]);
      expect(up).toBeGreaterThan(0);
      area += up / 2;
    }
    expect(area).toBeCloseTo(1, 5);
    for (let i = 0; i < place.length / 3; i += 1) {
      const [x, y, z] = at(i);
      expect(y).toBeCloseTo(0.7, 6);
      expect(uv[i * 2]).toBeCloseTo(x + 1, 5);
      expect(uv[i * 2 + 1]).toBeCloseTo(0.25 - z, 5);
      const [nx, ny, nz] = normal.slice(i * 3, i * 3 + 3);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
      // Slants the way its place on the board says.
      expect(Math.sign(Math.round(nx * 100))).toBe(Math.sign(Math.round(x * 100)));
    }
  });

  it("leaves finely built shapes as they are", () => {
    const ball = new SphereGeometry(0.2, 32, 24);
    const { place, triangles } = read(splitLongEdges(ball));
    expect(place).toEqual(Array.from(ball.attributes.position.array));
    expect(triangles.flat()).toEqual(Array.from(ball.index!.array));
  });

  it("shows a narrow beam in the middle of a sideboard as bright as a meter reads it", () => {
    const { place, normal, triangles } = read(splitLongEdges(sideboard()));
    const top = { positions: new Float32Array(place), normals: new Float32Array(normal), indices: new Uint32Array(triangles.flat()) };
    const solver = new LightSolver(buildSurfaces([{ ...top, reflectance: [0.5, 0.5, 0.5], occludes: true, receives: true }, ...boxRoom(4, 2.7, 4, 0.3, 0.5)]));
    for (let i = 0; i < 4; i += 1) solver.traceBatch();
    const light: PointLight = { id: "a", layer: 0, kind: "point", position: [0.2, 2.6, 0], axis: [0, -1, 0], front: [1, 0, 0], table: beamTable({ beamDeg: 20 }), output: 1000 };
    solver.solveLight(light);
    const { sampleCount, cellCount, blendCell, blendWeight } = solver.surfaces;
    const field = new LightField(sampleCount, cellCount, blendCell, blendWeight);
    field.setLayer(0, solver.solveLayer(0));
    const lux = new Float32Array(sampleCount * 3);
    field.compose(new Map([[0, { level: 1, color: [1, 1, 1] }]]), lux);

    const bvh = buildBvh(top.positions, top.indices);
    const across = [-0.6, -0.25, 0, 0.1, 0.17, 0.31, 0.5, 0.9];
    const right = solver.probe(new Float32Array(across.flatMap((x) => [x, 0.702, 0.03])), new Float32Array(across.flatMap(() => [0, 1, 0])), [light], 256).get(0)!;
    const brightest = Math.max(...right);
    across.forEach((x, i) => {
      expect(closestHit(bvh, x, 2, 0.03, 0, -1, 0)).toBe(true);
      const [a, b, c] = triangles[HIT.triangle];
      const drawn = lux[a * 3 + 1] * (1 - HIT.u - HIT.v) + lux[b * 3 + 1] * HIT.u + lux[c * 3 + 1] * HIT.v;
      expect(Math.abs(drawn - right[i * 3 + 1]) / brightest).toBeLessThan(0.05);
    });
  });
});
