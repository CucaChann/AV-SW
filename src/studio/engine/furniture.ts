/** Furniture models: loads each file once and hands out copies that carry their own light. */
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix3,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  TextureLoader,
  Vector3,
  type Object3D,
  type Texture,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { ModelPlacement } from "../scene/types";
import { patchMaterial, type SharedUniforms } from "./materials";

/** One material's worth of a model, in the model's own coordinates. */
export type ModelPart = {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
  /** Average diffuse color for bounced light. */
  reflectance: [number, number, number];
  leaves: boolean;
};

export type Model = { parts: ModelPart[]; size: Vector3 };

export type ModelEntry = {
  id: string;
  name: string;
  category: string;
  authors: string[];
  url: string;
  size: [number, number, number];
};

export class FurnitureLibrary {
  private loader = new GLTFLoader();
  private models = new Map<string, Promise<Model | null>>();
  private ready = new Map<string, Model>();
  /** Files that are missing or damaged; asking again wouldn't help. */
  readonly failed = new Set<string>();

  constructor(
    private readonly base: string,
    private readonly shared: SharedUniforms,
    private readonly anisotropy: number,
  ) {
    // Pictures inside the files load as plain images. By default the loader fetches them from memory,
    // which pages with a strict content policy refuse.
    this.loader.register((parser) => {
      parser.textureLoader = new TextureLoader(parser.options.manager);
      return { name: "plain-images" };
    });
  }

  /** The model if it has already been loaded. */
  peek(id: string) {
    return this.ready.get(id) ?? null;
  }

  /** Null when the file is missing or damaged; the room is still usable without it. */
  load(id: string): Promise<Model | null> {
    let model = this.models.get(id);
    if (!model) {
      model = this.read(id).then(
        (value) => {
          this.ready.set(id, value);
          return value;
        },
        () => {
          this.failed.add(id);
          return null;
        },
      );
      this.models.set(id, model);
    }
    return model;
  }

  private async read(id: string): Promise<Model> {
    const gltf = await this.loader.loadAsync(`${this.base}models/${encodeURIComponent(id)}.glb`);
    gltf.scene.updateMatrixWorld(true);
    const parts: ModelPart[] = [];
    gltf.scene.traverse((object: Object3D) => {
      if (object instanceof Mesh) parts.push(this.part(object as Mesh<BufferGeometry, MeshStandardMaterial>));
    });
    if (parts.length === 0) throw new Error(`${id} has no meshes`);
    const size = new Vector3();
    for (const part of parts) {
      for (let i = 0; i < part.positions.length; i += 3) {
        size.x = Math.max(size.x, Math.abs(part.positions[i]) * 2);
        size.y = Math.max(size.y, part.positions[i + 1]);
        size.z = Math.max(size.z, Math.abs(part.positions[i + 2]) * 2);
      }
    }
    return { parts, size };
  }

  private part(mesh: Mesh<BufferGeometry, MeshStandardMaterial>): ModelPart {
    const { geometry } = mesh;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    geometry.applyMatrix4(mesh.matrixWorld);
    const count = geometry.attributes.position.count;
    // Copies, because glTF attributes may be interleaved or quantized.
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = geometry.attributes.position.getX(i);
      positions[i * 3 + 1] = geometry.attributes.position.getY(i);
      positions[i * 3 + 2] = geometry.attributes.position.getZ(i);
      normals[i * 3] = geometry.attributes.normal.getX(i);
      normals[i * 3 + 1] = geometry.attributes.normal.getY(i);
      normals[i * 3 + 2] = geometry.attributes.normal.getZ(i);
    }
    const indices = geometry.index ? new Uint32Array(geometry.index.array) : Uint32Array.from({ length: count }, (_, i) => i);

    const source = mesh.material;
    const material = source instanceof MeshPhysicalMaterial ? new MeshPhysicalMaterial() : new MeshStandardMaterial();
    material.copy(source);
    material.envMap = null;
    // Blended transparency can't be lit per surface; leaves and lace look right as cut-outs.
    const leaves = source.alphaTest > 0 || source.transparent;
    material.transparent = false;
    material.alphaTest = leaves ? 0.45 : 0;
    if (leaves) material.side = DoubleSide;
    for (const texture of [material.map, material.normalMap, material.roughnessMap]) if (texture) texture.anisotropy = this.anisotropy;
    patchMaterial(material, this.shared, { thin: leaves });

    const mean = source.map ? averageColor(source.map) : null;
    const metal = source.metalnessMap ? 0 : source.metalness;
    const reflectance = [source.color.r, source.color.g, source.color.b].map((value, index) =>
      Math.min(0.9, value * (mean ? mean[index] : 1) * (1 - metal * 0.65)),
    ) as [number, number, number];
    return { positions, normals, indices, geometry, material, reflectance, leaves };
  }

  materials() {
    return [...this.ready.values()].flatMap((model) => model.parts.map((part) => part.material));
  }

  dispose() {
    for (const model of this.ready.values()) {
      for (const part of model.parts) {
        for (const texture of [part.material.map, part.material.normalMap, part.material.roughnessMap, part.material.metalnessMap, part.material.aoMap]) texture?.dispose();
        part.material.dispose();
        part.geometry.dispose();
      }
    }
    this.ready.clear();
    this.models.clear();
  }
}

/** Average linear color of a texture's opaque pixels. */
function averageColor(texture: Texture): [number, number, number] | null {
  const image = texture.image as CanvasImageSource | undefined;
  if (!image) return null;
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  const sum = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    for (let k = 0; k < 3; k += 1) sum[k] += (data[i + k] / 255) ** 2.2 * alpha;
    weight += alpha;
  }
  return weight > 0 ? [sum[0] / weight, sum[1] / weight, sum[2] / weight] : null;
}

const UP = new Vector3(0, 1, 0);

/** A model's part moved to its place in the room, ready for the solver and the renderer. */
export function placePart(part: ModelPart, placement: ModelPlacement) {
  const matrix = new Matrix4()
    .makeRotationAxis(UP, (placement.rotation * Math.PI) / 180)
    .scale(new Vector3(placement.scale, placement.scale, placement.scale))
    .setPosition(...placement.position);
  const turn = new Matrix3().getNormalMatrix(matrix);
  const count = part.positions.length / 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const v = new Vector3();
  for (let i = 0; i < count; i += 1) {
    v.fromArray(part.positions, i * 3).applyMatrix4(matrix).toArray(positions, i * 3);
    v.fromArray(part.normals, i * 3).applyMatrix3(turn).normalize().toArray(normals, i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  for (const name of ["uv", "uv1", "uv2", "color"]) {
    const attribute = part.geometry.attributes[name];
    if (attribute) geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  return { positions, normals, indices: part.indices, geometry };
}
