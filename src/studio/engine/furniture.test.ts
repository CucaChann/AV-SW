import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BufferAttribute, BufferGeometry, DoubleSide, FrontSide, MeshPhysicalMaterial, MeshStandardMaterial, SphereGeometry, Texture } from "three";
import { describe, expect, it } from "vitest";
import { buildBvh, closestHit, HIT } from "../light/bvh";
import type { PointLight } from "../light/lights";
import { LightField, LightSolver } from "../light/solver";
import { buildSurfaces } from "../light/surfaces";
import { boxRoom } from "../light/testScene";
import { beamTable } from "../photometry/distribution";
import { MeshBuilder, type MeshData } from "../scene/meshBuilder";
import { ownMaterial, splitLongEdges, surfaceOf } from "./furniture";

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

const MODELS = resolve(__dirname, "../../../public/studio/models");
const { models } = JSON.parse(readFileSync(`${MODELS}/manifest.json`, "utf8")) as {
  models: Array<{ id: string; size: [number, number, number]; triangles: number; bytes: number }>;
};

type GltfFile = {
  accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number }>;
  bufferViews: Array<{ byteOffset?: number; byteStride?: number }>;
  materials: Array<{ name: string }>;
  meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number; material: number }> }>;
};

/** The shapes in a model's file. They lie there in metres, with nothing to turn or move. */
function shapesOf(id: string) {
  const file = readFileSync(`${MODELS}/${id}.glb`);
  const length = file.readUInt32LE(12);
  const gltf = JSON.parse(file.toString("utf8", 20, 20 + length)) as GltfFile;
  const numbers = (index: number, width: number) => {
    const { bufferView, byteOffset = 0, componentType, count } = gltf.accessors[index];
    const { byteOffset: viewStart = 0, byteStride } = gltf.bufferViews[bufferView];
    const [bytes, read] = componentType === 5126 ? ([4, "readFloatLE"] as const) : componentType === 5125 ? ([4, "readUInt32LE"] as const) : ([2, "readUInt16LE"] as const);
    const step = byteStride ?? width * bytes;
    return Array.from({ length: count * width }, (_, i) => file[read](28 + length + viewStart + byteOffset + Math.floor(i / width) * step + (i % width) * bytes));
  };
  return gltf.meshes.flatMap(({ primitives }) =>
    primitives.map(({ attributes, indices, material }) => ({
      material: gltf.materials[material].name,
      shaded: attributes.COLOR_0 !== undefined,
      place: numbers(attributes.POSITION, 3),
      normal: numbers(attributes.NORMAL, 3),
      uv: numbers(attributes.TEXCOORD_0, 2),
      indices: numbers(indices, 1),
    })),
  );
}

/** Small things for tables, shelves and corners. */
const SMALL = [
  "bowl-lemons", "stand-pomegranates", "vase-branches", "candlesticks-brass", "tray-candle", "book-open", "picture-frames", "tea-set",
  "kitchen-boards", "throw-folded", "clock-table", "sculpture-links", "basket-throws", "plant-olive", "plant-calathea", "pouf-boucle",
];

describe("the files of the furniture", () => {
  it.each(models.map((model) => [model.id, model] as const))("%s has its size, stands on the floor and faces outward", (id, { size, triangles }) => {
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    let [count, backward] = [0, 0];
    for (const { place, normal, uv, indices } of shapesOf(id)) {
      expect([...place, ...normal, ...uv].every(Number.isFinite)).toBe(true);
      place.forEach((value, i) => {
        low[i % 3] = Math.min(low[i % 3], value);
        high[i % 3] = Math.max(high[i % 3], value);
      });
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = indices.slice(t, t + 3).map((i) => place.slice(i * 3, i * 3 + 3));
        const [u, v] = [b, c].map((end) => end.map((value, k) => value - a[k]));
        const out = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const shaded = [0, 1, 2].map((k) => indices.slice(t, t + 3).reduce((sum, i) => sum + normal[i * 3 + k], 0));
        count += 1;
        if (out.reduce((sum, value, k) => sum + value * shaded[k], 0) < 0) backward += 1;
      }
    }
    expect(count).toBe(triangles);
    // Scanned leaves and folds of cloth have a few that turn away from their neighbours.
    expect(backward / count).toBeLessThan(0.03);
    expect(low[1]).toBeCloseTo(0, 2);
    high.forEach((value, k) => expect(value - low[k]).toBeCloseTo(size[k], 2));
    for (const k of [0, 2]) expect(low[k] + high[k]).toBeCloseTo(0, 2);
  });

  it("keeps the small things light: every corner is lit on its own, and every file is waited for", () => {
    const known = new Map(models.map((model) => [model.id, model]));
    let total = 0;
    for (const id of SMALL) {
      const { bytes } = known.get(id)!;
      const shapes = shapesOf(id);
      const corners = shapes.reduce((sum, { place, normal, uv, indices }) => {
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(new Float32Array(place), 3));
        geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
        geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
        geometry.setIndex(indices);
        return sum + splitLongEdges(geometry).attributes.position.count;
      }, 0);
      expect(corners, id).toBeLessThan(12000);
      expect(shapes.length, id).toBeLessThanOrEqual(8);
      expect(bytes, id).toBeLessThan(450_000);
      total += bytes;
    }
    expect(total).toBeLessThan(4.2e6);
  });
});

describe("the materials of the furniture", () => {
  const plain = surfaceOf("something nobody named");

  it("know what each thing is made of", () => {
    const structure = (name: string) => surfaceOf(name).micro?.kind ?? null;
    expect(["dining_chair_02", "sofa_02", "Ottoman_01", "mid_century_lounge_chair"].map(structure)).toEqual(Array(4).fill("pebble"));
    expect(["linen_oat", "sheet_white", "bedding_white", "pillow_fabric", "cloth_cover"].map(structure)).toEqual(Array(5).fill("weave"));
    expect(["walnut_oiled", "walnut_dark", "oak_oiled", "board_oak"].map(structure)).toEqual(Array(4).fill("pores"));
    // Anything that has a picture of its own surface, or none that would show.
    expect(["leaves", "opal_glass", "boucle_ivory", "fruit_lemon", "photo_canal", "tea", "rope_jute"].map(structure)).toEqual(Array(7).fill(null));
    for (const { material } of SMALL.flatMap(shapesOf)) if (!/spoon|frame/.test(material)) expect(surfaceOf(material), material).not.toBe(plain);
  });

  const grey: [number, number, number] = [0.2, 0.2, 0.2];
  const source = (name: string, change: Partial<MeshStandardMaterial> = {}) => Object.assign(new MeshStandardMaterial({ roughness: 0.8, map: new Texture() }), { name }, change);

  it("gives cloth a bloom and keeps what the file has", () => {
    const from = source("wool_throw", { normalMap: new Texture() });
    const { material, leaves } = ownMaterial(from, grey);
    expect(leaves).toBe(false);
    expect(material).toBeInstanceOf(MeshPhysicalMaterial);
    expect(material).toMatchObject({ name: "wool_throw", map: from.map, normalMap: from.normalMap, side: FrontSide, sheenRoughness: 0.5 });
    // Without this the shader leaves the bloom out.
    expect(material.defines).toHaveProperty("PHYSICAL");
    expect((material as MeshPhysicalMaterial).sheen).toBeGreaterThan(0.1);
    expect(material.roughness).toBeGreaterThan(from.roughness);
    expect(from.roughness).toBe(0.8);
    expect(ownMaterial(source("sofa_02"), grey).material).not.toBeInstanceOf(MeshPhysicalMaterial);
  });

  it("lights leaves from both sides, and cuts out only those painted on cards", () => {
    const shapes = ownMaterial(source("potted_plant_leaves"), grey);
    expect(shapes.leaves).toBe(true);
    expect(shapes.material).toMatchObject({ side: DoubleSide, alphaTest: 0 });
    const cards = ownMaterial(source("fern", { transparent: true }), grey);
    expect(cards.leaves).toBe(true);
    expect(cards.material).toMatchObject({ side: DoubleSide, alphaTest: 0.45, transparent: false });
  });

  it("leaves out calculated shadows of twigs in a vase, but not those of a tree", () => {
    expect(surfaceOf("twig_leaves").fine).toBe(true);
    expect(ownMaterial(source("twig_leaves"), grey).leaves).toBe(true);
    expect(surfaceOf("leaves").fine).toBeUndefined();
    const twigs = ["vase-branches", "tray-candle"].flatMap(shapesOf).filter(({ material }) => surfaceOf(material).fine);
    expect(twigs).toHaveLength(2);
    // Without shadows the large bunch would look flat, so its file has the shade in it.
    expect(shapesOf("vase-branches").every(({ shaded }) => shaded)).toBe(true);
  });
});
