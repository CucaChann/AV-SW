/** Hands the ray tracer what is on screen: shapes, materials, textures, lamps and the camera. */
import {
  Matrix3,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type InterleavedBufferAttribute,
  type Material,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Texture,
} from "three";
import { isTube } from "../catalog/forms";
import { openingFaces, type LightPlan, type PlacedFixture, type PlacedRun } from "../light/assemble";
import type { Light } from "../light/lights";
import type { LayerMix } from "../light/solver";
import type { SolverMesh } from "../light/surfaces";
import type { Vec3, WallId } from "../model/types";
import type { Rgb } from "../photometry/color";
import { TEXTURE_DATA } from "../scene/finishes";
import { CLOUD_TILE, MICRO_TILE } from "../scene/micro";
import type { Pane } from "../scene/types";
import { KIND, type TraceLamp, type TraceLight, type TraceMaterial, type TraceObject, type TraceOutside, type TraceRoom, type TraceView } from "../trace/room";
import { powerOfTwo, traceTexture, type TraceTexture } from "../trace/textures";
import type { Cutaway, HideGroup } from "./cutaway";
import { detailsOf, type FineLayer } from "./detail";
import { glowOf, type FixtureVisual, type RunVisual } from "./fixtureMeshes";

/** A surface or part of a piece of furniture as the engine draws it. */
export type TraceMesh = {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  solver: SolverMesh;
  /** Lux on every corner, as drawn. */
  light: BufferAttribute;
  hideBehind?: HideGroup;
  /** The ceiling that lamps are recessed in. */
  open: boolean;
  /** Shown in an even tone, whatever lights the room: that of a lamp that is off, in the light on its corners. */
  plain?: boolean;
};

/** Sharper pictures by the texture they belong to. */
export type Sharper = ReadonlyMap<string, FineLayer>;

export type TraceSource = {
  meshes: TraceMesh[];
  panes: readonly Pane[];
  fixtures: Array<{ placed: PlacedFixture; visual: FixtureVisual; wall: WallId | null }>;
  runs: Array<{ placed: PlacedRun; visual: RunVisual; wall: WallId | null }>;
  plan: LightPlan;
};

/** Half of the sun's width in the sky, radians. */
const SUN_RADIUS = 0.00465;
/** Longest side of the pictures of surfaces, pixels. */
const LARGEST = 1024;

type Channel = { texture: Texture; from: number };

/** Turns the engine's textures into plain ones, each of them once. */
export class TraceTextures {
  private readonly made = new Map<string, TraceTexture | null>();
  private readonly sharper = new WeakMap<FineLayer, TraceTexture>();
  private readonly reader = document.createElement("canvas");

  /** Pixels of a texture, first row at v = 0. Null when it can't be read. */
  private pixels(texture: Texture, width: number, height: number): Uint8ClampedArray | null {
    const image = texture.image as (CanvasImageSource & { width: number; height: number }) | null;
    if (!image || !(image.width > 0)) return null;
    const { reader } = this;
    reader.width = width;
    reader.height = height;
    const context = reader.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    // Drawn upside down where the texture has its first row at the top.
    if (texture.flipY) {
      context.translate(0, height);
      context.scale(1, -1);
    }
    try {
      context.drawImage(image, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    } catch {
      return null;
    }
  }

  private sizeOf(texture: Texture, limit: number): [number, number] {
    const { width, height } = texture.image as { width: number; height: number };
    return [Math.min(limit, powerOfTwo(width)), Math.min(limit, powerOfTwo(height))];
  }

  color(texture: Texture | null, limit = LARGEST) {
    if (!texture?.image) return null;
    const key = `color ${texture.uuid} ${texture.version} ${limit}`;
    let made = this.made.get(key);
    if (made === undefined) {
      const [width, height] = this.sizeOf(texture, limit);
      const pixels = this.pixels(texture, width, height);
      made = pixels && traceTexture(pixels, width, height);
      this.made.set(key, made);
    }
    return made;
  }

  /** Relief, roughness and metal in one picture. */
  detail(material: MeshStandardMaterial, limit: number) {
    const { normalMap, roughnessMap, metalnessMap } = material;
    const first = normalMap ?? roughnessMap ?? metalnessMap;
    if (!first?.image) return null;
    const flip = material.normalScale.y < 0;
    const key = `detail ${[normalMap, roughnessMap, metalnessMap].map((t) => (t ? `${t.uuid} ${t.version}` : "")).join("|")} ${flip} ${limit}`;
    let made = this.made.get(key);
    if (made === undefined) {
      const [width, height] = this.sizeOf(first, limit);
      const out = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < out.length; i += 4) out.set([128, 128, 255, 255], i);
      const channels: Array<{ map: Texture | null; copy: Array<[number, number]> }> = [
        { map: normalMap, copy: [[0, 0], [1, 1]] },
        { map: roughnessMap, copy: [[1, 2]] },
        { map: metalnessMap, copy: [[2, 3]] },
      ];
      for (const { map, copy } of channels) {
        const pixels = map && this.pixels(map, width, height);
        if (!pixels) continue;
        for (const [from, to] of copy) {
          const turned = flip && map === normalMap && to === 1;
          for (let i = 0; i < out.length; i += 4) out[i + to] = turned ? 255 - pixels[i + from] : pixels[i + from];
        }
      }
      made = traceTexture(out, width, height);
      this.made.set(key, made);
    }
    return made;
  }

  fine(layer: FineLayer) {
    let made = this.sharper.get(layer);
    if (!made) {
      made = traceTexture(layer.data, layer.size, layer.size, false, 2);
      this.sharper.set(layer, made);
    }
    return made;
  }
}

/** Grows by whole objects; copied into its final arrays at the end. */
class Shapes {
  readonly positions: Float32Array[] = [];
  readonly normals: Float32Array[] = [];
  readonly uvs: Float32Array[] = [];
  readonly indices: Uint32Array[] = [];
  readonly kinds: number[] = [];
  readonly objects: TraceObject[] = [];
  /** What each object is hidden with. */
  readonly groups: Array<HideGroup | undefined> = [];
  /** First corner of every object. */
  readonly starts: number[] = [];
  corners = 0;

  add(object: TraceObject, kind: number, group: HideGroup | undefined, positions: Float32Array, normals: Float32Array, uvs: Float32Array, indices: Uint32Array) {
    this.starts.push(this.corners);
    this.positions.push(positions);
    this.normals.push(normals);
    this.uvs.push(uvs);
    this.indices.push(indices);
    this.kinds.push(kind);
    this.objects.push(object);
    this.groups.push(group);
    this.corners += positions.length / 3;
  }

  finish() {
    const join = (parts: Float32Array[]) => {
      const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.length;
      }
      return out;
    };
    const count = this.indices.reduce((sum, part) => sum + part.length, 0);
    const indices = new Uint32Array(count);
    const kinds = new Uint16Array(count / 3);
    const objects = new Uint16Array(count / 3);
    let at = 0;
    this.indices.forEach((part, object) => {
      const start = this.starts[object];
      for (let i = 0; i < part.length; i += 1) indices[at + i] = part[i] + start;
      kinds.fill(this.kinds[object], at / 3, (at + part.length) / 3);
      objects.fill(object, at / 3, (at + part.length) / 3);
      at += part.length;
    });
    return { positions: join(this.positions), normals: join(this.normals), uvs: join(this.uvs), indices, kinds, objects };
  }
}

type Attribute = BufferAttribute | InterleavedBufferAttribute;

const numbers = (attribute: Attribute, size: 2 | 3) => {
  const out = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i += 1) {
    out[i * size] = attribute.getX(i);
    out[i * size + 1] = attribute.getY(i);
    if (size === 3) out[i * size + 2] = attribute.getZ(i);
  }
  return out;
};

const everyCorner = (count: number) => Uint32Array.from({ length: count }, (_, i) => i);

export class TraceModel {
  readonly room: TraceRoom;
  /** The engine's materials in the order the ray tracer knows them. */
  private readonly painted: MeshStandardMaterial[] = [];
  /** Corners whose light comes from a drawn mesh, in the same order. */
  private readonly lit: TraceMesh[];
  private readonly corners: number;
  private readonly groups: ReadonlyArray<HideGroup | undefined>;
  /** Lamps and windows. Suns come after them, as they move with the time. */
  private readonly lamps: Array<Omit<TraceLamp, "level" | "color">>;
  /** Corners of each fixture, by the id of its light. */
  private readonly fittings: Array<{ id: string; from: number; to: number }> = [];

  constructor(
    { meshes, panes, fixtures, runs, plan }: TraceSource,
    private readonly textures: TraceTextures,
    sharper: Sharper,
  ) {
    const shapes = new Shapes();
    const numbersOf = new Map<string, number>();
    const materialOf = (material: MeshStandardMaterial) => {
      let number = numbersOf.get(material.uuid);
      if (number === undefined) {
        number = this.painted.push(material) - 1;
        numbersOf.set(material.uuid, number);
      }
      return number;
    };

    this.lit = meshes;
    for (const { mesh, solver, hideBehind, open, plain } of meshes) {
      const { material, geometry } = mesh;
      if (plain) {
        const none = new Float32Array((solver.positions.length / 3) * 2);
        shapes.add({ material: -1, lamp: -2, reflectance: [0, 0, 0] }, KIND.fitting, hideBehind, solver.positions, solver.normals, none, solver.indices);
        continue;
      }
      const channel = material.map?.channel ?? material.normalMap?.channel ?? 0;
      const uv = (geometry.attributes[channel === 0 ? "uv" : `uv${channel}`] ?? geometry.attributes.uv) as Attribute | undefined;
      const cutout = material.alphaTest > 0 && material.map !== null;
      shapes.add(
        { material: materialOf(material), twoSided: material.side !== 0, thin: solver.twoSided === true, open, reflectance: solver.reflectance },
        cutout ? KIND.leaves : KIND.solid,
        hideBehind,
        solver.positions,
        solver.normals,
        uv ? numbers(uv, 2) : new Float32Array((solver.positions.length / 3) * 2),
        solver.indices,
      );
    }

    for (const { corners, kind, hideBehind } of panes) {
      const [a, b, , d] = corners;
      const normal = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize();
      shapes.add(
        { material: -1, glass: kind === "glass" ? "screen" : kind, reflectance: [0, 0, 0] },
        kind === "mirror" ? KIND.solid : KIND.glass,
        hideBehind,
        Float32Array.from(corners.flat()),
        Float32Array.from([normal, normal, normal, normal].flatMap((n) => n.toArray())),
        new Float32Array(8),
        Uint32Array.from([0, 1, 2, 0, 2, 3]),
      );
    }

    const lights = plan.lights.filter(({ kind }) => kind !== "sun");
    const lampAt = new Map(lights.map((light, index) => [light.id, index]));
    const visuals = [
      ...fixtures.map(({ placed, visual, wall }) => ({ id: `fixture/${placed.fixture.id}`, group: visual.group, lens: visual.lens as Mesh | null, behind: wall ?? undefined })),
      ...runs.map(({ placed, visual, wall }) => ({ id: `run/${placed.run.id}`, group: visual.group, lens: visual.lens as Mesh | null, behind: wall ?? undefined })),
    ];
    for (const { id, group, lens, behind } of visuals) {
      const from = shapes.corners;
      group.updateWorldMatrix(true, true);
      group.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        const geometry = part.geometry as BufferGeometry;
        const { positions, normals } = placed(geometry, part.matrixWorld);
        const count = positions.length / 3;
        const indices = geometry.index ? Uint32Array.from(geometry.index.array) : everyCorner(count);
        // In a mirrored frame the corners go around the other way, and the outside would count as the inside.
        if (part.matrixWorld.determinant() < 0) for (let i = 0; i < indices.length; i += 3) indices.subarray(i + 1, i + 3).reverse();
        const uvs = new Float32Array(count * 2);
        if (part === lens) {
          const { color } = geometry.attributes;
          for (let i = 0; i < count; i += 1) uvs[i * 2] = color ? color.getX(i) : 1;
          const veil = (part.material as Material).transparent;
          // Reflections and light that bounces don't see fire: it would end their rays.
          const kind = veil ? KIND.fitting | KIND.glass : KIND.fitting;
          shapes.add({ material: -1, lamp: lampAt.get(id) ?? -2, veil, twoSided: true, reflectance: [0, 0, 0] }, kind, behind, positions, veil ? Float32Array.from(color.array) : normals, uvs, indices);
          return;
        }
        const material = part.material as MeshStandardMaterial;
        // Inside a lamp its own light shows as well.
        const { uv } = geometry.attributes;
        const lit = glowOf(material, 1) > 0;
        if (lit) for (let i = 0; i < count; i += 1) uvs[i * 2] = glowOf(material, uv.getY(i));
        else if (uv) uvs.set(uv.array);
        const { r, g, b } = material.color;
        const dull = 1 - material.metalness * 0.65;
        shapes.add({ material: materialOf(material), ...(lit ? { lamp: lampAt.get(id) ?? -2 } : {}), twoSided: true, reflectance: [r * dull, g * dull, b * dull] }, KIND.fitting, behind, positions, normals, uvs, indices);
      });
      this.fittings.push({ id, from, to: shapes.corners });
    }
    this.corners = shapes.corners;
    this.groups = shapes.groups;

    this.lamps = lights.map((light) => {
      if (light.kind === "area") return { light, radius: 0, lensArea: 0, diffuse: false };
      const run = runs.find(({ placed: { run: { id } } }) => light.id === `run/${id}`);
      if (run) {
        const { lensWidth, glowWidth } = run.visual;
        return { light, radius: lensWidth / 2, lensArea: glowWidth ? glowWidth * run.placed.litLength : lensWidth, diffuse: glowWidth !== undefined };
      }
      const fixture = fixtures.find(({ placed: { fixture: { id } } }) => light.id === `fixture/${id}`);
      if (!fixture) return { light, radius: 0, lensArea: 0, diffuse: false };
      const { placed, visual } = fixture;
      if (light.kind === "line") {
        const [[ax, ay, az], [bx, by, bz]] = [light.start, light.end];
        const width = visual.lensArea / Math.hypot(bx - ax, by - ay, bz - az);
        // All around a tube is pi times as much as is seen of it.
        if (visual.diffuse) return { light, radius: width / (2 * Math.PI), lensArea: visual.lensArea, diffuse: true };
        return { light, radius: width / 2, lensArea: width, diffuse: false };
      }
      if (light.kind === "ring") {
        const width = visual.lensArea / (2 * Math.PI * Math.hypot(...light.halfU));
        const { option } = placed.product;
        // Half of what is seen of it: a tube glows all around, a ring that hangs on both of its flat sides, one in the ceiling on the lower.
        const sides = isTube(option) ? Math.PI : option.form === "ceiling-ring" ? 1 : 2;
        return { light, radius: width / sides / 2, lensArea: visual.lensArea, diffuse: visual.diffuse };
      }
      // Half the width of a disc, or of a globe or shade as it is seen from the side.
      const radius = Math.sqrt(visual.lensArea) * (visual.diffuse ? 0.3 : 0.564);
      return { light, radius, lensArea: visual.lensArea, diffuse: visual.diffuse, ...(visual.diffuse ? {} : { facing: openingFaces(placed) }) };
    });

    const holes = fixtures.flatMap(({ visual: { hole } }) => (hole ? [hole.x, hole.y, hole.z, hole.square ? -hole.radius : hole.radius, hole.turn, hole.long ?? 0] : []));
    this.room = { geometry: shapes.finish(), objects: shapes.objects, holes: Float32Array.from(holes), ...this.look(sharper) };
  }

  /** What the camera looks past, as the ray tracer wants to know it. */
  hiddenBy({ outside, hides }: Cutaway): Uint8Array | null {
    return outside ? Uint8Array.from(this.groups, (group) => (hides(group) ? 1 : 0)) : null;
  }

  /** The room's materials with these sharper pictures. */
  look(sharper: Sharper): Pick<TraceRoom, "materials" | "textures"> {
    const textures: TraceTexture[] = [];
    const place = (picture: TraceTexture | null) => {
      if (!picture) return -1;
      const at = textures.indexOf(picture);
      return at >= 0 ? at : textures.push(picture) - 1;
    };
    return { materials: this.painted.map((material) => this.describe(material, sharper, place)), textures };
  }

  private describe(material: MeshStandardMaterial, sharper: Sharper, place: (picture: TraceTexture | null) => number): TraceMaterial {
    const layered = material instanceof MeshPhysicalMaterial ? material : null;
    const picture = material.map ?? material.normalMap ?? material.roughnessMap;
    if (picture) picture.updateMatrix();
    const m = picture?.matrix.elements;
    const { r, g, b } = material.color;
    const sheen = layered ? layered.sheen : 0;
    const relief = material.normalMap ? Math.abs(material.normalScale.x) : 0;
    const { micro, clouds, texture, metres } = detailsOf(material) ?? { metres: 1 };
    const layer = texture === undefined ? undefined : sharper.get(texture);
    return {
      color: [r, g, b],
      metalness: material.metalness,
      roughness: material.roughness,
      relief,
      clearcoat: layered?.clearcoat ?? 0,
      sheen: layered && sheen > 0 ? [layered.sheenColor.r * sheen, layered.sheenColor.g * sheen, layered.sheenColor.b * sheen] : [0, 0, 0],
      sheenRoughness: layered?.sheenRoughness ?? 1,
      map: place(this.textures.color(material.map)),
      // The sharper picture only has what this one lacks at its full size.
      detail: place(this.textures.detail(material, layer ? LARGEST : LARGEST / 2)),
      cutout: material.alphaTest,
      uv: m ? [m[0], m[1], m[3], m[4], m[6], m[7]] : [1, 0, 0, 1, 0, 0],
      ...(micro ? { micro: { ...micro, turns: [metres / MICRO_TILE[micro.kind][0], metres / MICRO_TILE[micro.kind][1]] } } : {}),
      ...(clouds ? { clouds: { ...clouds, turns: metres / CLOUD_TILE } } : {}),
      ...(layer ? { fine: { texture: place(this.textures.fine(layer)), tone: TEXTURE_DATA[texture!].fine.tone, slope: TEXTURE_DATA[texture!].fine.height * relief } } : {}),
    };
  }

  /** The light as it is on screen now. Fixtures aren't part of the solution: `around` has the light for each of them, by the id of its lamp. */
  light(lights: readonly Light[], mix: ReadonlyMap<number, LayerMix>, around: ReadonlyMap<string, Rgb>, outside: TraceOutside | null, plain: boolean): TraceLight {
    const lux = new Float32Array(this.corners * 3);
    let at = 0;
    for (const { light } of this.lit) {
      lux.set(light.array as Float32Array, at);
      at += light.array.length;
    }
    for (const { id, from, to } of this.fittings) {
      const own = around.get(id) ?? [0, 0, 0];
      for (let i = from * 3; i < to * 3; i += 1) lux[i] = own[i % 3];
    }
    const suns = lights.filter(({ kind }) => kind === "sun").map((light) => ({ light, radius: SUN_RADIUS, lensArea: 0, diffuse: false }));
    return {
      lux,
      lamps: [...this.lamps, ...suns].map((lamp) => {
        const { level, color } = mix.get(lamp.light.layer) ?? { level: 0, color: [1, 1, 1] as Rgb };
        return { ...lamp, level, color };
      }),
      outside,
      plain,
    };
  }
}

/** Corners of a geometry where it stands in the room. */
function placed(geometry: BufferGeometry, matrix: Matrix4) {
  const positions = numbers(geometry.attributes.position as Attribute, 3);
  const { across, side, normal } = geometry.attributes;
  // The lens of a strip is a line that is widened when it is drawn.
  if (across && side) {
    for (let i = 0; i < side.count; i += 1) {
      const by = side.getX(i);
      positions[i * 3] += across.getX(i) * by;
      positions[i * 3 + 1] += across.getY(i) * by;
      positions[i * 3 + 2] += across.getZ(i) * by;
    }
  }
  const normals = normal ? numbers(normal as Attribute, 3) : new Float32Array(positions.length);
  const turn = new Matrix3().getNormalMatrix(matrix);
  const v = new Vector3();
  for (let i = 0; i < positions.length; i += 3) {
    v.fromArray(positions, i).applyMatrix4(matrix).toArray(positions, i);
    if (normal) v.fromArray(normals, i).applyMatrix3(turn).normalize().toArray(normals, i);
  }
  return { positions, normals };
}

type Frame = Pick<TraceView, "width" | "height" | "eye" | "corner" | "right" | "down" | "flat" | "near">;

/** The camera's view as steps from pixel to pixel. */
export function frameOf(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): Frame {
  camera.updateMatrixWorld();
  const m = camera.matrixWorld.elements;
  const p = camera.projectionMatrix.elements;
  const across: Vec3 = [m[0], m[1], m[2]];
  const up: Vec3 = [m[4], m[5], m[6]];
  const back: Vec3 = [m[8], m[9], m[10]];
  const eye: Vec3 = [m[12], m[13], m[14]];
  const right = across.map((value) => (value * 2) / (p[0] * width)) as Vec3;
  const down = up.map((value) => (-value * 2) / (p[5] * height)) as Vec3;
  if ("isOrthographicCamera" in camera) {
    const x = (-1 - p[12]) / p[0];
    const y = (1 - p[13]) / p[5];
    return { width, height, eye, corner: eye.map((value, k) => value + across[k] * x + up[k] * y) as Vec3, right, down, flat: back.map((value) => -value) as Vec3, near: camera.near };
  }
  const x = (-1 + p[8]) / p[0];
  const y = (1 + p[9]) / p[5];
  return { width, height, eye, corner: back.map((value, k) => across[k] * x + up[k] * y - value) as Vec3, right, down, flat: null, near: camera.near };
}
