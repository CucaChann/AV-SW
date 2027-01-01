/**
 * The room as a plain three.js scene: standard materials only, readable names,
 * real light values. Nothing in it depends on the app's own shaders, so it can
 * be written as glTF and opened anywhere.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  Group,
  ImageLoader,
  Matrix3,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Object3D,
  PointLight,
  RepeatWrapping,
  Scene,
  SpotLight,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  type Light,
  type Material,
} from "three";
import { isArtwork, paintArtwork } from "../engine/artwork";
import { shownFinish } from "../catalog/lamps";
import { buildFixture, buildRun, disposeVisual, partNames, runPart } from "../engine/fixtureMeshes";
import type { LightPlan, PlacedFixture, PlacedRun } from "../light/assemble";
import { cross } from "../light/lights";
import { activeScene } from "../model/operations";
import type { Element, StudioDocument, Vec3 } from "../model/types";
import { withZoneTitles } from "../model/zones";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { getFinish, TEXTURE_DATA, type Finish } from "../scene/finishes";
import { elementFrame } from "../scene/frames";
import { kindOfSurface } from "../scene/shell";
import { WORLD_FRAME, type Frame, type MeshData } from "../scene/meshBuilder";
import type { Pane, SceneGeometry } from "../scene/types";
import { cutHoles, type CeilingHole } from "./cutouts";
import { hiddenWith, lensLuminance, normalizedColor, runLumens, sceneLighting, tubeLuminance, type SurfaceLight } from "./lighting";
import { createNamer, elementGroup, EXPORT_GROUPS, FORM_NAMES, materialName, meshName, paneName, readable, type ExportGroup } from "./names";
import { separateFaces } from "./overlaps";
import { bakeRecolor, recolorFor } from "./recolor";

export type ExportSceneInput = {
  document: StudioDocument;
  geometry: SceneGeometry;
  plan: LightPlan;
  /** Address of the studio's files, ending in "/": textures are in <assetBase>textures/<id>/. */
  assetBase: string;
  /** A furniture model by id; null when it isn't there. The object is copied, never changed. */
  models: (id: string) => Promise<Object3D | null>;
  /**
   * The engine's `averages`, so that light has the white balance of the picture
   * on screen. Without them only the lamps count, and a room with oak and warm
   * walls comes out warmer than the app shows it.
   */
  averages?: SurfaceLight;
};

export type ExportScene = {
  scene: Scene;
  /** Names of furniture left out because its file couldn't be loaded. */
  missing: string[];
  dispose(): void;
};

/**
 * A downlight's lens is as bright as a car headlight. Other programs get its
 * light from a spot light, so the lens itself only has to look lit.
 */
const MAX_LENS_LUMINANCE = 5000;

type Tags = Record<string, string | number>;

export async function buildExportScene(input: ExportSceneInput): Promise<ExportScene> {
  const { document, geometry, plan } = input;
  const lighting = sceneLighting(document, plan, activeScene(document), input.averages);
  const elements = new Map(document.elements.map((element) => [element.id, element]));
  const zones = new Map(withZoneTitles(document).zones.map((zone) => [zone.id, zone.name]));
  const made = new Made();
  const surfaces = new SurfaceMaterials(input.assetBase, made);
  const unique = createNamer();

  const scene = new Scene();
  scene.name = document.name;
  const groups = new Map<ExportGroup, Group>();
  for (const name of EXPORT_GROUPS) {
    const group = new Group();
    group.name = name;
    group.userData = { studio_group: name };
    groups.set(name, group);
    scene.add(group);
  }

  // Fixture bodies first: they say where the ceiling needs an opening.
  const visuals = plan.fixtures.map((placed) => ({ placed, visual: buildFixture(placed) }));
  const holes = visuals.flatMap(({ visual }): CeilingHole[] => (visual.hole ? [visual.hole] : []));

  // Room surfaces and everything built from dimensions, one object per finish.
  const folders = new Map<string, { frame: Frame; group: Group }>();
  const partsOf = new Map<string, number>();
  for (const { owner } of geometry.meshes) if (owner.kind === "element") partsOf.set(owner.id, (partsOf.get(owner.id) ?? 0) + 1);
  for (const { ownerId } of geometry.panes) partsOf.set(ownerId, (partsOf.get(ownerId) ?? 0) + 1);

  /** Where an element's pieces go: a folder with its pivot where the element stands. */
  const folderFor = (elementId: string) => {
    let folder = folders.get(elementId);
    if (!folder) {
      const element = elements.get(elementId);
      const frame = element ? elementFrame(document.room, element) : WORLD_FRAME;
      const group = new Group();
      group.name = unique(element?.name ?? "Object");
      placeAt(group, frame);
      groups.get(element ? elementGroup(element) : "Millwork")?.add(group);
      folder = { frame, group };
      folders.set(elementId, folder);
    }
    return folder;
  };

  const finishes = await Promise.all(geometry.meshes.map((mesh) => surfaces.get(getFinish(mesh.finish), mesh.twoSided === true)));
  geometry.meshes.forEach((source, i) => {
    const { owner } = source;
    const element = owner.kind === "element" ? elements.get(owner.id) : undefined;
    const folder = owner.kind === "element" ? folderFor(owner.id) : { frame: WORLD_FRAME, group: groups.get("Room") as Group };
    const cut = owner.kind === "surface" && kindOfSurface(owner.id) === "ceiling" ? cutHoles(source, holes) : source;
    const mesh = new Mesh(made.keep(localGeometry(cut, folder.frame, textureScale(getFinish(source.finish)))), finishes[i]);
    mesh.name = owner.kind === "surface" ? unique(meshName(source, element, document.room)) : meshName(source, element, document.room);
    mesh.userData = tags({ studio_kind: source.plain ? "cut" : "surface", studio_hide: source.hideBehind });
    folder.group.add(mesh);
  });

  for (const pane of geometry.panes) {
    const { frame, group } = folderFor(pane.ownerId);
    const mesh = new Mesh(made.keep(paneGeometry(pane, frame)), surfaces.pane(pane.kind));
    mesh.name = paneName(pane, elements.get(pane.ownerId));
    mesh.userData = tags({ studio_kind: pane.kind === "mirror" ? "mirror" : "glass", studio_hide: pane.hideBehind });
    group.add(mesh);
  }
  tidyFolders(folders, partsOf, unique);

  const missing = await addModels(input, elements, groups.get("Furniture") as Group, made, unique);

  const glow = new GlowMaterials(made);
  const bodies = new BodyMaterials(made);
  for (const { placed, visual } of visuals) {
    const { fixture, product, layer } = placed;
    const { level, color } = lighting.layer(layer);
    const label = `${fixture.tag} ${FORM_NAMES[product.option.form]}`.trim();
    const group = new Group();
    group.name = unique(label);
    group.position.set(...fixture.position);
    group.userData = tags({ studio_kind: "fixture", studio_id: `fixture/${fixture.id}`, studio_tag: fixture.tag });
    const about = { studio_id: `fixture/${fixture.id}`, studio_tag: fixture.tag, studio_hide: hiddenWith(placed, document.room) };
    const short = fixture.tag || label;

    visual.group.updateMatrixWorld(true);
    for (const { material, geometry: body } of bodyParts(visual.group, visual.lens, group.position)) {
      const mesh = new Mesh(made.keep(body), bodies.get(material, shownFinish(fixture.product)));
      mesh.name = `${short} ${partNames(material, "").part}`;
      mesh.userData = tags({ studio_kind: "body", ...about });
      group.add(mesh);
    }
    if (visual.lens) {
      const luminance = lensLuminance(placed, visual);
      const lens = new Mesh(
        made.keep(movedGeometry([visual.lens], group.position, true)),
        glow.get(zones.get(fixture.zoneId), color, (visual.diffuse ? luminance : Math.min(MAX_LENS_LUMINANCE, luminance)) * level, visual.lens.geometry),
      );
      lens.name = `${short} lens`;
      lens.userData = tags({ studio_kind: "lens", ...about });
      group.add(lens);
    }
    if (product.lumens > 0) {
      const bothWays = product.option.bothWays && !product.measured;
      const cones: Array<{ at: Vec3; end?: "down" | "up" }> = bothWays
        ? [{ at: placed.position, end: "down" }, { at: placed.position, end: "up" }]
        : alongBar(placed).map((at) => ({ at }));
      for (const [i, { at, end }] of cones.entries()) {
        // Each half of an up-and-down light already counts its own lumens.
        const light = fixtureLight(placed, color, end ? level : level / cones.length, end);
        light.name = `${short} light${end ? ` ${end}` : cones.length > 1 ? ` ${i + 1}` : ""}`;
        light.position.set(...at).sub(group.position);
        light.userData = tags({ studio_kind: "light", ...about, studio_lumens: round(product.lumens / cones.length, 1), studio_level: round(level, 3) });
        group.add(light);
      }
    }
    groups.get("Fixtures")?.add(group);
    disposeVisual(visual.group);
  }

  for (const placed of plan.runs) {
    if (!(placed.length > 0)) continue;
    const { run, layer } = placed;
    const { level, color } = lighting.layer(layer);
    const visual = buildRun(placed);
    visual.group.updateMatrixWorld(true);
    const group = new Group();
    group.name = unique(`${run.tag} ${FORM_NAMES.linear}`.trim());
    group.position.set(
      (placed.start[0] + placed.end[0]) / 2,
      (placed.start[1] + placed.end[1]) / 2,
      (placed.start[2] + placed.end[2]) / 2,
    );
    const about = { studio_id: `run/${run.id}`, studio_tag: run.tag, studio_hide: runHiddenWith(placed.slot?.ownerId, elements) };
    group.userData = tags({ studio_kind: "run", studio_id: about.studio_id, studio_tag: run.tag });
    const short = run.tag || "Linear";
    for (const { material, geometry: body } of bodyParts(visual.group, visual.lens, group.position)) {
      const mesh = new Mesh(made.keep(body), bodies.get(material, run.product.finish || "aluminum"));
      mesh.name = `${short} ${runPart(material)}`;
      mesh.userData = tags({ studio_kind: "body", ...about });
      group.add(mesh);
    }
    // No spot light can stand in for a strip or a tube, so its lens carries the real brightness.
    const tube = tubeLuminance(placed, visual);
    const luminance = tube ?? runLumens(placed) / (Math.PI * visual.lensWidth * placed.litLength);
    const shape = tube === null ? lensStrip(placed, visual.lensWidth, group.position) : movedGeometry([visual.lens], group.position, true);
    const lens = new Mesh(made.keep(shape), glow.get(zones.get(run.zoneId), color, luminance * level, tube === null ? undefined : visual.lens.geometry));
    lens.name = `${short} lens`;
    lens.userData = tags({ studio_kind: "lens", ...about, studio_lumens: round(runLumens(placed), 1), studio_level: round(level, 3) });
    group.add(lens);
    groups.get("Linear")?.add(group);
    disposeVisual(visual.group);
  }

  for (const light of plan.lights) {
    if (light.kind !== "sun" || light.later) continue;
    const { level, color } = lighting.layer(light.layer);
    if (!(level > 0)) continue;
    const sun = new DirectionalLight();
    dress(sun, color, light.output * level);
    aim(sun, new Vector3(...light.axis));
    sun.name = "Sun";
    sun.userData = { studio_kind: "light" };
    scene.add(sun);
  }

  scene.updateMatrixWorld(true);
  const solid: Mesh[] = [];
  scene.traverse((object) => {
    if (object instanceof Mesh && ["surface", "body"].includes(String(object.userData.studio_kind))) solid.push(object);
  });
  separateFaces(solid);
  return { scene, missing, dispose: () => made.dispose() };
}

/** Everything created for one export, so it can be let go together. */
class Made {
  private items = new Set<{ dispose(): void }>();

  keep<T extends { dispose(): void }>(item: T): T {
    this.items.add(item);
    return item;
  }

  dispose() {
    for (const item of this.items) item.dispose();
    this.items.clear();
  }
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Drops empty entries; what is left becomes custom properties in Blender. */
function tags(values: Record<string, string | number | undefined>): Tags {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== ""));
}

function placeAt(object: Object3D, frame: Frame) {
  new Matrix4()
    .makeBasis(new Vector3(...frame.x), new Vector3(...frame.y), new Vector3(...frame.z))
    .setPosition(...frame.origin)
    .decompose(object.position, object.quaternion, object.scale);
}

/** Linear light in millwork disappears together with the wall that millwork stands on. */
function runHiddenWith(ownerId: string | undefined, elements: Map<string, Element>) {
  if (ownerId === "room") return "ceiling";
  return (ownerId && elements.get(ownerId)?.wall) || undefined;
}

/** A folder around a single object only adds a click, so the object takes its place. */
function tidyFolders(folders: Map<string, { group: Group }>, partsOf: Map<string, number>, unique: (name: string) => string) {
  for (const [id, { group }] of folders) {
    const [only] = group.children;
    if (partsOf.get(id) === 1 && only) {
      only.position.copy(group.position);
      only.quaternion.copy(group.quaternion);
      only.name = group.name;
      group.parent?.add(only);
      group.removeFromParent();
    } else {
      for (const child of group.children) child.name = unique(child.name);
    }
  }
}

// Geometry

/** Texture repeats every `tileMeters`; mesh coordinates are in metres. Art fills its canvas once. */
const textureScale = (finish: Finish) => (finish.texture && !isArtwork(finish.id) ? 1 / TEXTURE_DATA[finish.texture].tileMeters : 1);

const along = (axis: readonly number[], x: number, y: number, z: number) => axis[0] * x + axis[1] * y + axis[2] * z;

function localGeometry(mesh: MeshData, frame: Frame, uvScale: number) {
  const positions = new Float32Array(mesh.positions.length);
  const normals = new Float32Array(mesh.normals.length);
  const { origin: o } = frame;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [mesh.positions[i] - o[0], mesh.positions[i + 1] - o[1], mesh.positions[i + 2] - o[2]];
    const [nx, ny, nz] = [mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]];
    [frame.x, frame.y, frame.z].forEach((axis, k) => {
      positions[i + k] = along(axis, x, y, z);
      normals[i + k] = along(axis, nx, ny, nz);
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvScale === 1 ? mesh.uvs : mesh.uvs.map((value) => value * uvScale), 2));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  return geometry;
}

function paneGeometry(pane: Pane, frame: Frame) {
  const [a, b, , d] = pane.corners;
  const right = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as [number, number, number];
  const up = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as [number, number, number];
  const n = cross(right, up);
  const l = Math.hypot(...n) || 1;
  return localGeometry(
    {
      positions: new Float32Array(pane.corners.flat()),
      normals: new Float32Array(Array.from({ length: 4 }, () => [n[0] / l, n[1] / l, n[2] / l]).flat()),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    },
    frame,
    1,
  );
}

/** Joins meshes into one, in world directions around `pivot`. */
function movedGeometry(meshes: Mesh[], pivot: Vector3, withUv: boolean) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const v = new Vector3();
  for (const mesh of meshes) {
    const { position, normal, uv } = mesh.geometry.attributes;
    const first = positions.length / 3;
    const turn = new Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < position.count; i += 1) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).sub(pivot);
      positions.push(v.x, v.y, v.z);
      v.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
      normals.push(v.x, v.y, v.z);
      if (withUv) uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    const { index } = mesh.geometry;
    const count = index ? index.count : position.count;
    const at = (i: number) => first + (index ? index.getX(i) : i);
    // A mirrored matrix turns triangles inside out; swapping two corners turns them back.
    const mirrored = mesh.matrixWorld.determinant() < 0;
    for (let i = 0; i + 2 < count; i += 3) indices.push(at(i), at(mirrored ? i + 2 : i + 1), at(mirrored ? i + 1 : i + 2));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  if (withUv) geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
}

/** Lens of a run as a plain rectangle; the app draws its own with a shader that keeps thin lines whole. */
function lensStrip({ litStart: a, litEnd: b, axis }: PlacedRun, width: number, pivot: Vector3) {
  const n = new Vector3(...axis).normalize();
  const side = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().cross(n).multiplyScalar(width / 2);
  // Just in front of the channel, so the two never flicker through each other.
  const corners = [[a, -1], [b, -1], [b, 1], [a, 1]] as const;
  const positions = corners.flatMap(([end, sign]) => new Vector3(...end).addScaledVector(side, -sign).addScaledVector(n, 0.0004).sub(pivot).toArray());
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(corners.flatMap(() => n.toArray())), 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array([0, 1, 2, 0, 2, 3]), 1));
  return geometry;
}

/** A fixture's body, one piece per material. */
function bodyParts(group: Object3D, lens: Object3D | null, pivot: Vector3) {
  const byMaterial = new Map<Material, Mesh[]>();
  group.traverse((object) => {
    if (!(object instanceof Mesh) || object === lens) return;
    const material = object.material as Material;
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), object]);
  });
  return [...byMaterial].map(([material, meshes]) => ({ material, geometry: movedGeometry(meshes, pivot, false) }));
}

// Materials

const canPaint = () => typeof document !== "undefined";

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return context ? { canvas, context } : null;
}

/** WebP inside glTF is not read by Unity or older Blender, so pictures leave as JPEG or PNG. */
function asPicture<T extends Texture>(texture: T, name: string, options: { color: boolean; alpha?: boolean }): T {
  texture.name = name;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = options.color ? SRGBColorSpace : NoColorSpace;
  texture.userData.mimeType = options.alpha ? "image/png" : "image/jpeg";
  texture.needsUpdate = true;
  return texture;
}

class SurfaceMaterials {
  private loader = new ImageLoader();
  private images = new Map<string, Promise<HTMLImageElement | null>>();
  private textures = new Map<string, Promise<Texture | null>>();
  private materials = new Map<string, Promise<MeshStandardMaterial>>();
  private panes = new Map<Pane["kind"], MeshStandardMaterial>();

  constructor(
    private readonly base: string,
    private readonly made: Made,
  ) {}

  get(finish: Finish, twoSided: boolean): Promise<MeshStandardMaterial> {
    const key = `${finish.id}|${twoSided}`;
    let material = this.materials.get(key);
    if (!material) {
      material = this.create(finish, twoSided);
      this.materials.set(key, material);
    }
    return material;
  }

  private async create(finish: Finish, twoSided: boolean) {
    const layered = finish.clearcoat !== undefined || finish.sheen !== undefined;
    const material = this.made.keep(layered ? new MeshPhysicalMaterial() : new MeshStandardMaterial());
    material.name = materialName(finish.id);
    material.color.set(finish.color);
    material.roughness = finish.roughness;
    material.metalness = finish.metalness;
    material.side = twoSided ? DoubleSide : FrontSide;
    if (material instanceof MeshPhysicalMaterial) {
      if (finish.clearcoat) {
        material.clearcoat = finish.clearcoat;
        material.clearcoatRoughness = 0.08;
      }
      if (finish.sheen) {
        material.sheen = finish.sheen;
        material.sheenRoughness = 0.5;
        material.sheenColor.setRGB(...finish.reflectance).lerp(new Color(1, 1, 1), 0.3);
      }
    }
    if (isArtwork(finish.id)) {
      if (!canPaint()) return material;
      material.map = this.made.keep(asPicture(new CanvasTexture(paintArtwork(finish.id)), finish.label, { color: true }));
      material.color.setRGB(1, 1, 1);
      return material;
    }
    if (finish.texture) await this.applyTexture(material, finish, finish.texture);
    return material;
  }

  private async applyTexture(material: MeshStandardMaterial, finish: Finish, id: string) {
    const { factor, bake } = recolorFor(finish);
    const [color, normal, rough] = await Promise.all([
      this.texture(id, "color", bake ? finish : null),
      this.texture(id, "normal", null),
      this.texture(id, "rough", null),
    ]);
    // Without its picture the finish keeps its plain color, which is the right shade.
    if (color) {
      material.map = color;
      material.color.setRGB(...factor);
    }
    if (normal) {
      material.normalMap = normal;
      material.normalScale = new Vector2(finish.relief, finish.relief);
    }
    if (rough) {
      material.roughnessMap = rough;
      // glTF keeps metal and roughness in one picture. With metalness 0 its metal channel has no effect.
      if (finish.metalness === 0) material.metalnessMap = rough;
    }
  }

  private texture(id: string, part: "color" | "normal" | "rough", bakeFor: Finish | null): Promise<Texture | null> {
    const key = `${id}/${part}${bakeFor ? `/${bakeFor.id}` : ""}`;
    let texture = this.textures.get(key);
    if (!texture) {
      texture = this.load(id, part, bakeFor);
      this.textures.set(key, texture);
    }
    return texture;
  }

  private async load(id: string, part: "color" | "normal" | "rough", bakeFor: Finish | null) {
    const image = await this.image(`${this.base}textures/${id}/${part}.webp`);
    if (!image) return null;
    const name = `${bakeFor ? bakeFor.id : id} ${part}`;
    const bake = bakeFor && recolorFor(bakeFor).bake;
    const surface = bake && canvasOf(image.naturalWidth, image.naturalHeight);
    if (bake && surface) {
      const { canvas, context } = surface;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      bakeRecolor(pixels.data, bake);
      context.putImageData(pixels, 0, 0);
      return this.made.keep(asPicture(new CanvasTexture(canvas), name, { color: true }));
    }
    return this.made.keep(asPicture(new Texture(image), name, { color: part === "color" }));
  }

  private image(url: string) {
    let image = this.images.get(url);
    if (!image) {
      // A missing picture is normal here; the finish falls back to its plain color.
      image = canPaint() ? this.loader.loadAsync(url).catch(() => null) : Promise.resolve(null);
      this.images.set(url, image);
    }
    return image;
  }

  /** Glass that reads as glass in every program, without refraction tricks; and a true mirror. */
  pane(kind: Pane["kind"]) {
    let material = this.panes.get(kind);
    if (!material) {
      material = this.made.keep(
        kind === "mirror"
          ? new MeshStandardMaterial({ color: getFinish("mirror").color, metalness: 1, roughness: 0.02 })
          : new MeshStandardMaterial({ color: "#dfe8e6", metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12, depthWrite: false, side: DoubleSide }),
      );
      material.name = kind === "mirror" ? "Mirror" : kind === "window" ? "Window glass" : "Glass";
      this.panes.set(kind, material);
    }
    return material;
  }
}

/** The app's own trim and channel materials, copied and named for someone who has to find them in a list. */
class BodyMaterials {
  private copies = new Map<Material, Material>();

  constructor(private readonly made: Made) {}

  get(source: Material, finish: string) {
    let copy = this.copies.get(source);
    if (!copy) {
      const standard = this.made.keep(source instanceof MeshStandardMaterial ? source.clone() : plainColor(source));
      standard.envMap = null;
      standard.name = partNames(source, finish).material;
      copy = standard;
      this.copies.set(source, copy);
    }
    return copy;
  }
}

/** Lit lenses and shades: white diffusers that shine with the light's tint, in cd/m2. */
class GlowMaterials {
  private materials = new Map<string, MeshStandardMaterial>();
  private fades = new Map<string, Texture | null>();

  constructor(private readonly made: Made) {}

  get(zone: string | undefined, tint: [number, number, number], luminance: number, geometry?: BufferGeometry) {
    const { color, gain } = normalizedColor(tint);
    const fade = geometry ? this.fade(geometry) : null;
    const key = [zone, ...color.map((value) => value.toFixed(3)), (luminance * gain).toPrecision(4), fade?.uuid].join("|");
    let material = this.materials.get(key);
    if (!material) {
      material = this.made.keep(new MeshStandardMaterial({ color: "#d9d6cf", roughness: 0.6, side: DoubleSide }));
      material.name = zone ? `Glow, ${zone}` : "Glow";
      material.emissive.setRGB(...color);
      material.emissiveIntensity = luminance * gain;
      material.emissiveMap = fade;
      this.materials.set(key, material);
    }
    return material;
  }

  /** Shades are brightest around the bulb. The app keeps that per vertex; glTF needs a picture. */
  private fade(geometry: BufferGeometry): Texture | null {
    const { color, uv } = geometry.attributes;
    if (!color || !uv || !canPaint()) return null;
    const rows = new Map<number, number>();
    for (let i = 0; i < uv.count; i += 1) rows.set(uv.getY(i), color.getX(i));
    const stops = [...rows].sort((a, b) => a[0] - b[0]);
    const key = stops.map(([v, value]) => `${v.toFixed(3)}:${value.toFixed(3)}`).join();
    const known = this.fades.get(key);
    if (known !== undefined) return known;
    const surface = canvasOf(4, 64);
    let texture: Texture | null = null;
    if (surface) {
      const top = Math.max(...stops.map(([, value]) => value));
      const gradient = surface.context.createLinearGradient(0, 64, 0, 0);
      for (const [v, value] of stops) {
        const shade = Math.round(255 * (value / top) ** (1 / 2.2));
        gradient.addColorStop(Math.min(1, Math.max(0, v)), `rgb(${shade},${shade},${shade})`);
      }
      surface.context.fillStyle = gradient;
      surface.context.fillRect(0, 0, 4, 64);
      texture = this.made.keep(asPicture(new CanvasTexture(surface.canvas), "Shade glow", { color: true, alpha: true }));
    }
    this.fades.set(key, texture);
    return texture;
  }
}

// Lights

function dress(light: Light, tint: [number, number, number], strength: number) {
  const { color, gain } = normalizedColor(tint);
  light.color.setRGB(...color);
  light.intensity = strength * gain;
}

/** glTF lights shine along their own -z axis. */
function aim(light: SpotLight | DirectionalLight, direction: Vector3) {
  light.position.set(0, 0, 0);
  light.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), direction.normalize());
  light.target.position.set(0, 0, -1);
  // The writer wants the target here, but nobody needs to see it in their list.
  light.target.visible = false;
  light.add(light.target);
}

/** Brightest direction of a beam in the fixture's own angles; the axis itself for round beams. */
function brightest(table: DistributionTable) {
  if (table.cPlanes === 1) return { gamma: 0, c: 0 };
  let best = { gamma: 0, c: 0 };
  let top = 0;
  for (let c = 0; c < table.cPlanes; c += 1) {
    for (let g = 0; g <= table.gammaSteps; g += 1) {
      const value = table.cdPerLumen[c * (table.gammaSteps + 1) + g];
      if (value > top) {
        top = value;
        best = { gamma: (g / table.gammaSteps) * Math.PI, c: (c / table.cPlanes) * 2 * Math.PI };
      }
    }
  }
  return best;
}

/**
 * Cone with the beam's own center candela and lumens. glTF spot lights fade as
 * the square of a line in cos(angle), so a cone from `inner` to `outer` gives
 * 2 pi x candela x ((1 - cos inner) + (cos inner - cos outer) / 3) lumens.
 */
export function spotCone(candelaPerLumen: number): { inner: number; outer: number } {
  const share = 1 / (2 * Math.PI * candelaPerLumen);
  if (3 * share <= 1) return { inner: 0, outer: Math.acos(1 - 3 * share) };
  return { inner: Math.acos(Math.min(1, Math.max(0, 1.5 * (1 - share)))), outer: Math.PI / 2 };
}

/** Where the lights of a fixture go: one in its middle, or a row of them in a long bar. */
function alongBar({ position, ends }: PlacedFixture): Vec3[] {
  if (!ends) return [position];
  const [from, to] = ends;
  const count = Math.max(1, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 0.35));
  return Array.from({ length: count }, (_, i): Vec3 => {
    const t = (i + 0.5) / count;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
  });
}

/** `end` is for a light that shines both ways: glTF needs a cone for each. */
export function fixtureLight(placed: PlacedFixture, tint: [number, number, number], level: number, end?: "down" | "up"): SpotLight | PointLight {
  const { product, axis, front } = placed;
  const { table, lumens } = product;
  if (end) {
    const peak = sampleTable(table, 0, 0);
    const light = new SpotLight();
    // Half of the lumens in each cone, so it is as wide as one with twice the candela for all of them.
    const { inner, outer } = spotCone(peak * 2);
    light.angle = outer;
    light.penumbra = 1 - inner / outer;
    dress(light, tint, peak * lumens * level);
    aim(light, new Vector3(...axis).multiplyScalar(end === "up" ? -1 : 1));
    return light;
  }
  if (table.cutoff > (100 * Math.PI) / 180) {
    const light = new PointLight();
    dress(light, tint, (lumens * level) / (4 * Math.PI));
    return light;
  }
  const { gamma, c } = brightest(table);
  const side = cross(axis, front);
  const [ca, cf, cs] = [Math.cos(gamma), Math.sin(gamma) * Math.cos(c), Math.sin(gamma) * Math.sin(c)];
  const peak = sampleTable(table, gamma, c);
  const { inner, outer } = spotCone(peak);
  const light = new SpotLight();
  light.angle = outer;
  light.penumbra = 1 - inner / outer;
  dress(light, tint, peak * lumens * level);
  aim(light, new Vector3(
    axis[0] * ca + front[0] * cf + side[0] * cs,
    axis[1] * ca + front[1] * cf + side[1] * cs,
    axis[2] * ca + front[2] * cf + side[2] * cs,
  ));
  return light;
}

// Furniture

/** Places furniture; returns the names of pieces whose file couldn't be loaded. */
async function addModels(
  { geometry, models }: ExportSceneInput,
  elements: Map<string, Element>,
  parent: Group,
  made: Made,
  unique: (name: string) => string,
) {
  const ids = [...new Set(geometry.models.map((placement) => placement.modelId))];
  const loaded = new Map(await Promise.all(ids.map(async (id) => [id, await models(id).catch(() => null)] as const)));
  const copies = new ModelCopies(made);
  const missing = new Set<string>();
  for (const { elementId, modelId, position, rotation, scale, hideBehind } of geometry.models) {
    const name = elements.get(elementId)?.name.trim() || readable(modelId);
    const source = loaded.get(modelId);
    if (!source) {
      missing.add(name);
      continue;
    }
    const holder = new Group();
    holder.name = unique(name);
    holder.position.set(...position);
    holder.rotation.y = (rotation * Math.PI) / 180;
    holder.scale.setScalar(scale);
    holder.updateMatrix();
    // Only the shapes matter; the folders inside a furniture file say nothing to anyone else.
    const parts = copies.of(source);
    for (const [i, part] of parts.entries()) {
      part.userData = tags({ studio_kind: "model", studio_hide: hideBehind });
      if (parts.length === 1) {
        part.name = holder.name;
        part.applyMatrix4(holder.matrix);
        parent.add(part);
      } else {
        part.name = unique(`${holder.name} part ${i + 1}`);
        holder.add(part);
      }
    }
    if (parts.length > 1) parent.add(holder);
  }
  return [...missing];
}

/** Clean copies of furniture: shared shapes stay shared, app-only data and shaders stay behind. */
class ModelCopies {
  private geometries = new Map<BufferGeometry, BufferGeometry>();
  private materials = new Map<Material, Material>();
  private textures = new Map<Texture, Texture>();

  constructor(private readonly made: Made) {}

  /** Every mesh of a model, placed the way the model has it. */
  of(source: Object3D): Mesh[] {
    source.updateWorldMatrix(true, true);
    const fromSource = source.matrixWorld.clone().invert();
    const parts: Mesh[] = [];
    source.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const material = object.material as Material | Material[];
      const part = new Mesh(
        this.geometry(object.geometry as BufferGeometry),
        Array.isArray(material) ? material.map((item) => this.material(item)) : this.material(material),
      );
      part.applyMatrix4(new Matrix4().multiplyMatrices(source.matrix, fromSource).multiply(object.matrixWorld));
      parts.push(part);
    });
    return parts;
  }

  private geometry(source: BufferGeometry) {
    let copy = this.geometries.get(source);
    if (!copy) {
      copy = this.made.keep(new BufferGeometry());
      for (const name of ["position", "normal", "tangent", "uv", "uv1", "color"]) {
        const attribute = source.attributes[name];
        if (attribute) copy.setAttribute(name, attribute);
      }
      copy.setIndex(source.index);
      for (const { start, count, materialIndex } of source.groups) copy.addGroup(start, count, materialIndex);
      if (!copy.attributes.normal) copy.computeVertexNormals();
      this.geometries.set(source, copy);
    }
    return copy;
  }

  private material(source: Material) {
    let copy = this.materials.get(source);
    if (!copy) {
      const standard = source instanceof MeshStandardMaterial ? source.clone() : plainColor(source);
      const seeThrough = standard.transparent || standard.alphaTest > 0;
      standard.envMap = null;
      standard.map = this.texture(standard.map, true, seeThrough);
      standard.emissiveMap = this.texture(standard.emissiveMap, true);
      standard.normalMap = this.texture(standard.normalMap, false);
      standard.roughnessMap = this.texture(standard.roughnessMap, false);
      standard.metalnessMap = this.texture(standard.metalnessMap, false);
      standard.aoMap = this.texture(standard.aoMap, false);
      standard.name = readable(source.name);
      copy = this.made.keep(standard);
      this.materials.set(source, copy);
    }
    return copy;
  }

  private texture(source: Texture | null, color: boolean, alpha = false) {
    if (!source) return null;
    let copy = this.textures.get(source);
    if (!copy) {
      const { wrapS, wrapT } = source;
      copy = this.made.keep(asPicture(source.clone(), source.name, { color, alpha }));
      copy.wrapS = wrapS;
      copy.wrapT = wrapT;
      this.textures.set(source, copy);
    }
    return copy;
  }
}

function plainColor(source: Material) {
  const material = new MeshStandardMaterial({ roughness: 0.7 });
  material.name = source.name;
  if ("color" in source && source.color instanceof Color) material.color.copy(source.color);
  if ("map" in source && source.map instanceof Texture) material.map = source.map;
  return material;
}
