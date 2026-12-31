/** Furniture models: loads each file once and hands out copies that carry their own light. */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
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
import { metresPerTurn, setDetails, type DetailPictures, type Structure } from "./detail";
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
  /** Lit from both sides, and some of it comes through. */
  leaves: boolean;
  /** Whether it throws calculated shadows; see `FLAT` and `fine`. */
  occludes: boolean;
};

/** What a material needs besides the pictures in the file. */
type Surface = Structure & {
  /** Factor for the roughness in the file. */
  rough?: number;
  /** The soft bloom of cloth, seen along its edges. */
  sheen?: number;
  /** Too small for calculated shadows, which are only known at corners: they would be blotches. */
  fine?: boolean;
};

/**
 * By what the materials are called in the files; the first that fits counts.
 * Small structure is chosen by eye, like that of the finishes. Pictures that
 * cover a whole piece of furniture run in all directions, so theirs has no
 * grain. Cloth and leather come out of a scanner shinier than they look in a
 * room, so theirs is taken back. Leaves come out dull.
 */
const SURFACES: Array<[RegExp, Surface]> = [
  [/glass|photo_|^tea$|wick/i, {}],
  [/twig_leaves/i, { rough: 0.72, fine: true, clouds: { tone: 0.06, rough: 0.06, wave: 0 } }],
  [/leaves/i, { rough: 0.72, clouds: { tone: 0.06, rough: 0.06, wave: 0 } }],
  [/soil/i, { micro: { kind: "pebble", slope: 0.45, rough: 0.03, tone: 0.28 }, clouds: { tone: 0.12, rough: 0.02, wave: 0.06 } }],
  [/velvet/i, { sheen: 0.8, rough: 1.15, clouds: { tone: 0.08, rough: 0.05, wave: 0 } }],
  [/boucle|wool/i, { sheen: 0.35, rough: 1.25, clouds: { tone: 0.04, rough: 0.03, wave: 0 } }],
  [/fruit/i, { rough: 1.2 }],
  [/bark|rope|shell/i, { clouds: { tone: 0.04, rough: 0.03, wave: 0 } }],
  [/canvas|artwork/i, { micro: { kind: "weave", slope: 0.09, rough: 0.03, tone: 0.03 }, clouds: { tone: 0.03, rough: 0.02, wave: 0 } }],
  [/linen|sheet|bedding|fabric|cloth/i, { sheen: 0.2, rough: 1.25, micro: { kind: "weave", slope: 0.09, rough: 0.03, tone: 0.03 }, clouds: { tone: 0.03, rough: 0.02, wave: 0 } }],
  [/lounge|ottoman/i, { rough: 1.45, micro: { kind: "pebble", slope: 0.05, rough: 0.07, tone: 0.03 }, clouds: { tone: 0.04, rough: 0.09, wave: 0.002 } }],
  [/leather|pillow|sofa|dining_chair/i, { rough: 1.2, micro: { kind: "pebble", slope: 0.05, rough: 0.07, tone: 0.03 }, clouds: { tone: 0.04, rough: 0.09, wave: 0.002 } }],
  [/walnut_(oiled|dark)|oak_oiled|board_/i, { micro: { kind: "pores", slope: 0.04, rough: 0.1, tone: 0.06 }, clouds: { tone: 0.035, rough: 0.09, wave: 0.0012 } }],
  [/brass|steel_black|metal|bronze|whale|horse|cabinet/i, { micro: { kind: "grit", slope: 0.012, rough: 0.09, tone: 0.01 }, clouds: { tone: 0.03, rough: 0.12, wave: 0.002 } }],
  [/wax|paper/i, { micro: { kind: "grit", slope: 0.01, rough: 0.05, tone: 0.012 }, clouds: { tone: 0.02, rough: 0.06, wave: 0.0012 } }],
  [/marble|stone|round|vase|bust|pot|plaster|porcelain/i, { micro: { kind: "grit", slope: 0.012, rough: 0.1, tone: 0.02 }, clouds: { tone: 0.02, rough: 0.1, wave: 0.001 } }],
  [/./, { micro: { kind: "grit", slope: 0.025, rough: 0.09, tone: 0.03 }, clouds: { tone: 0.03, rough: 0.09, wave: 0.001 } }],
];

export const surfaceOf = (materialName: string): Surface => SURFACES.find(([name]) => name.test(materialName))![1];

/** What a corner carries besides its place and direction. */
const EXTRAS = ["uv", "uv1", "uv2", "color"];

/**
 * Light is only calculated at the corners of triangles, so they can't be far
 * apart, metres. Tops get light straight on, with the sharp edges of beams. On
 * sides it changes slowly.
 */
const LONGEST_ON_TOP = 0.1;
const LONGEST_ELSEWHERE = 0.25;
/** Faces smaller than this that look up are rounded edges and trim, m2. */
const SMALL_TOP = 0.001;
/**
 * The shadow of something this flat, metres, falls between the corners of the
 * table it lies on and would be a blotch. The picture's own contact shadows
 * and the ray tracer do it better.
 */
const FLAT = 0.08;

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
    /** Where the small structure comes from; without it there is none. */
    private readonly details: DetailPictures | null = null,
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
    for (const part of parts) part.occludes &&= size.y > FLAT;
    return { parts, size };
  }

  private part(mesh: Mesh<BufferGeometry, MeshStandardMaterial>): ModelPart {
    if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
    const geometry = splitLongEdges(mesh.geometry.applyMatrix4(mesh.matrixWorld));
    const positions = geometry.attributes.position.array as Float32Array;
    const normals = geometry.attributes.normal.array as Float32Array;
    const indices = geometry.index!.array as Uint32Array;

    const source = mesh.material;
    const mean = source.map ? averageColor(source.map) : null;
    const metal = source.metalnessMap ? 0 : source.metalness;
    const reflectance = [source.color.r, source.color.g, source.color.b].map((value, index) =>
      Math.min(0.9, value * (mean ? mean[index] : 1) * (1 - metal * 0.65)),
    ) as [number, number, number];

    const { material, leaves } = ownMaterial(source, reflectance);
    for (const texture of [material.map, material.normalMap, material.roughnessMap]) if (texture) texture.anisotropy = this.anisotropy;
    const { micro, clouds, fine } = surfaceOf(source.name);
    const { uv } = geometry.attributes;
    if (this.details && uv && (micro || clouds)) {
      const metres = metresPerTurn(positions, uv.array, indices);
      patchMaterial(material, this.shared, { thin: leaves, detail: this.details.uniforms({ micro, clouds }, metres) });
      setDetails(material, { micro, clouds, metres });
    } else {
      patchMaterial(material, this.shared, { thin: leaves });
    }
    return { positions, normals, indices, geometry, material, reflectance, leaves, occludes: !fine };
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

/** The material of a file the way the rooms show it, and whether it is that of leaves. */
export function ownMaterial(source: MeshStandardMaterial, reflectance: [number, number, number]) {
  const { rough = 1, sheen = 0 } = surfaceOf(source.name);
  const material = sheen > 0 ? new MeshPhysicalMaterial() : new MeshStandardMaterial();
  const { defines } = material;
  // The physical one's own copy asks for coats and the like, which the files don't have.
  MeshStandardMaterial.prototype.copy.call(material, source);
  material.defines = defines;
  material.envMap = null;
  material.roughness *= rough;
  // Blended transparency can't be lit per surface; lace and leaves painted on cards look right as cut-outs.
  const cutOut = source.alphaTest > 0 || source.transparent;
  const leaves = cutOut || /leaves/i.test(source.name);
  material.transparent = false;
  material.alphaTest = cutOut ? 0.45 : 0;
  if (leaves) material.side = DoubleSide;
  if (material instanceof MeshPhysicalMaterial) {
    material.sheen = sheen;
    material.sheenRoughness = 0.5;
    material.sheenColor.setRGB(...reflectance).lerp(new Color(1, 1, 1), 0.3);
  }
  return { material, leaves };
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

/**
 * Puts more corners into large triangles by halving their long edges. Shape,
 * texture and smooth shading stay as they are. Triangles that share an edge
 * halve it at the same places, so no cracks open.
 */
export function splitLongEdges(source: BufferGeometry): BufferGeometry {
  // Copies, because glTF attributes may be interleaved or quantized.
  const attributes = ["position", "normal", ...EXTRAS].flatMap((name) => {
    const attribute = source.attributes[name];
    if (!attribute) return [];
    const size = attribute.itemSize;
    return [{ name, size, values: Array.from({ length: attribute.count * size }, (_, i) => attribute.getComponent(Math.floor(i / size), i % size)) }];
  });
  const place = attributes[0].values;
  const indices = source.index ? Array.from(source.index.array) : Array.from({ length: place.length / 3 }, (_, i) => i);
  const longest = longestEdges(place, indices);
  const middles = new Map<number, number>();
  const middle = (a: number, b: number) => {
    const edge = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
    let corner = middles.get(edge);
    if (corner === undefined) {
      corner = longest.length;
      middles.set(edge, corner);
      longest.push(Math.max(longest[a], longest[b]));
      for (const { name, size, values } of attributes) {
        const mean = Array.from({ length: size }, (_, k) => (values[a * size + k] + values[b * size + k]) / 2);
        const length = name === "normal" ? Math.hypot(...mean) || 1 : 1;
        for (const value of mean) values.push(value / length);
      }
    }
    return corner;
  };
  /** Length of an edge against what it may have. */
  const stretch = (a: number, b: number) =>
    Math.hypot(place[a * 3] - place[b * 3], place[a * 3 + 1] - place[b * 3 + 1], place[a * 3 + 2] - place[b * 3 + 2]) / Math.max(longest[a], longest[b]);

  const triangles: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const waiting = [indices.slice(t, t + 3)];
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const [a, b, c] = next;
      const edges = [stretch(a, b), stretch(b, c), stretch(c, a)];
      const most = Math.max(...edges);
      if (most <= 1) {
        triangles.push(a, b, c);
        continue;
      }
      // Turned so that the edge to halve comes first. The order of the corners, and with it the front, stays.
      const [p, q, r] = most === edges[0] ? [a, b, c] : most === edges[1] ? [b, c, a] : [c, a, b];
      const m = middle(p, q);
      waiting.push([p, m, r], [m, q, r]);
    }
  }

  const result = new BufferGeometry();
  for (const { name, size, values } of attributes) result.setAttribute(name, new BufferAttribute(new Float32Array(values), size));
  result.setIndex(new BufferAttribute(new Uint32Array(triangles), 1));
  return result;
}

/** The longest edge each corner allows. An edge takes the larger value of its two ends, so it is short only along a top. */
function longestEdges(place: number[], indices: number[]): number[] {
  // By place: at a hard edge the top and the side have corners of their own in the same spot.
  const spot = (i: number) => place.slice(i * 3, i * 3 + 3).join();
  const tops = new Set<string>();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let t = 0; t < indices.length; t += 3) {
    const corners = indices.slice(t, t + 3);
    [a, b, c].forEach((corner, k) => corner.fromArray(place, corners[k] * 3));
    // Points out of the face, twice as long as its area.
    const out = b.sub(a).cross(c.sub(a));
    const area = out.length() / 2;
    if (area > SMALL_TOP && out.normalize().y > 0.5) for (const i of corners) tops.add(spot(i));
  }
  return Array.from({ length: place.length / 3 }, (_, i) => (tops.has(spot(i)) ? LONGEST_ON_TOP : LONGEST_ELSEWHERE));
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
  for (const name of EXTRAS) {
    const attribute = part.geometry.attributes[name];
    if (attribute) geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  return { positions, normals, indices: part.indices, geometry };
}
