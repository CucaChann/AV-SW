/**
 * What materials show from close by: the small structure the app draws itself
 * (scene/micro.ts), and sharper pictures of surfaces that the usual texture is
 * too coarse for. Those are large, so only what the camera is close to has one.
 *
 * Both hold deviations from what is there already. Seen from afar they average
 * out to nothing, so a surface doesn't change when they come or go.
 */
import {
  DataTexture,
  ImageLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Vector3,
  type Camera,
  type Material,
  type PixelFormat,
} from "three";
import { TEXTURE_DATA } from "../scene/finishes";
import {
  CLOUD_SIZE,
  CLOUD_TILE,
  cloudPicture,
  type Clouds,
  type Micro,
  MICRO_MIDDLE,
  MICRO_SIZE,
  MICRO_STEP,
  MICRO_TILE,
  type MicroKind,
  microPicture,
} from "../scene/micro";

/** Structure of a material that its textures don't have. */
export type Structure = { micro?: Micro; clouds?: Clouds };

/** All that a material shows from close by. Its shader has this as uniforms, but the ray tracer asks for it. */
export type MaterialDetails = Structure & {
  /** How far one unit of the texture coordinates goes. */
  metres: number;
  /** Texture that has a sharper picture. */
  texture?: string;
};

const known = new WeakMap<Material, MaterialDetails>();

export const setDetails = (material: Material, details: MaterialDetails) => known.set(material, details);
export const detailsOf = (material: Material) => known.get(material);

/** The byte that stands for nothing in the sharper pictures, and the largest step away from it. */
export const FINE_MIDDLE = 128;
export const FINE_REACH = 127;

function detailTexture(data: Uint8Array, size: number, format: PixelFormat, anisotropy: number) {
  const texture = new DataTexture(data, size, size, format);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

export type DetailUniforms = {
  uMicro: { value: DataTexture };
  uClouds: { value: DataTexture };
  /** Turns for each unit of the texture coordinates: of the structure along u and v, and of the clouds. */
  uDetailTurns: { value: Vector3 };
  /** Slope, roughness and tone. */
  uMicroAmount: { value: Vector3 };
  uCloudAmount: { value: Vector3 };
};

/** The drawn structures, each made when the first material needs it. */
export class DetailPictures {
  private readonly made = new Map<MicroKind | "clouds", DataTexture>();
  private readonly none = detailTexture(new Uint8Array(4).fill(MICRO_MIDDLE), 1, RGBAFormat, 1);

  constructor(private readonly anisotropy: number) {}

  private get(kind: MicroKind | "clouds") {
    let texture = this.made.get(kind);
    if (!texture) {
      texture = kind === "clouds" ? detailTexture(cloudPicture(), CLOUD_SIZE, RGBAFormat, this.anisotropy) : detailTexture(microPicture(kind), MICRO_SIZE, RGBAFormat, this.anisotropy);
      this.made.set(kind, texture);
    }
    return texture;
  }

  /** What a material's shader needs. `metres` is how far one unit of its texture coordinates goes. */
  uniforms({ micro, clouds }: Structure, metres = 1): DetailUniforms {
    const [across, along] = micro ? MICRO_TILE[micro.kind] : [1, 1];
    return {
      uMicro: { value: micro ? this.get(micro.kind) : this.none },
      uClouds: { value: clouds ? this.get("clouds") : this.none },
      uDetailTurns: { value: new Vector3(metres / across, metres / along, metres / CLOUD_TILE) },
      uMicroAmount: { value: micro ? new Vector3(micro.slope, micro.rough, micro.tone) : new Vector3() },
      uCloudAmount: { value: clouds ? new Vector3(clouds.wave, clouds.rough, clouds.tone) : new Vector3() },
    };
  }

  dispose() {
    for (const texture of this.made.values()) texture.dispose();
    this.made.clear();
    this.none.dispose();
  }
}

export type FineUniforms = {
  uFine: { value: DataTexture };
  /** Largest tone, largest height as a slope, and the size of a pixel. */
  uFineAmount: { value: Vector3 };
};

/** A sharper picture: tone and height for each pixel, the first row at v = 0. */
export type FineLayer = { size: number; data: Uint8Array };

type Entry = {
  state: "loading" | "ready" | "failed";
  layer?: FineLayer;
  texture?: DataTexture;
  /** When it was last asked for, and how much it mattered then: 0 the most. */
  wanted: number;
  rank: number;
};

/** The most important first. */
const byNeed = ([, a]: [string, Entry], [, b]: [string, Entry]) => b.wanted - a.wanted || a.rank - b.rank;

/** Most sharper pictures at a time; each takes 11 MB on the graphics card. */
const MOST_LAYERS = 5;

export class FineLayers {
  private readonly entries = new Map<string, Entry>();
  private readonly users = new Map<string, Set<FineUniforms>>();
  private readonly none = detailTexture(new Uint8Array(2).fill(FINE_MIDDLE), 1, RGFormat, 1);
  private turn = 0;
  private waiting: Array<() => void> = [];
  private disposed = false;

  constructor(
    private readonly base: string,
    private readonly anisotropy: number,
    /** A sharper picture has arrived, or turned out to be missing. */
    private readonly onChange: () => void,
    private readonly read: (url: string, size: number) => Promise<Uint8Array> = readLayer,
  ) {}

  /** What the shader of a material with this texture needs. Changes by itself as the picture comes and goes. */
  uniforms(textureId: string, relief: number): FineUniforms {
    const { size, tone, height } = TEXTURE_DATA[textureId].fine;
    const uniforms: FineUniforms = {
      uFine: { value: this.entries.get(textureId)?.texture ?? this.none },
      uFineAmount: { value: new Vector3(tone, height * relief, 1 / size) },
    };
    let users = this.users.get(textureId);
    if (!users) this.users.set(textureId, (users = new Set()));
    users.add(uniforms);
    return uniforms;
  }

  /** Textures to sharpen, the most important first. The others stay sharp as long as there is room. */
  want(ids: readonly string[]) {
    this.turn += 1;
    ids.slice(0, MOST_LAYERS).forEach((id, rank) => {
      const entry = this.entries.get(id);
      if (entry) Object.assign(entry, { wanted: this.turn, rank });
      else this.load(id, rank);
    });
    const kept = [...this.entries].filter(([, { state }]) => state !== "failed").sort(byNeed);
    for (const [id] of kept.slice(MOST_LAYERS)) this.drop(id);
  }

  private load(id: string, rank: number) {
    const entry: Entry = { state: "loading", wanted: this.turn, rank };
    this.entries.set(id, entry);
    const { size } = TEXTURE_DATA[id].fine;
    this.read(`${this.base}textures/${id}/fine.webp`, size).then(
      (data) => {
        // Given up in the meantime.
        if (this.disposed || this.entries.get(id) !== entry) return;
        entry.state = "ready";
        entry.layer = { size, data };
        entry.texture = detailTexture(data, size, RGFormat, this.anisotropy);
        this.show(id, entry.texture);
        this.settle();
        this.onChange();
      },
      () => {
        if (this.disposed) return;
        // The usual texture is still there.
        entry.state = "failed";
        this.settle();
        this.onChange();
      },
    );
  }

  private show(id: string, texture: DataTexture) {
    for (const { uFine } of this.users.get(id) ?? []) uFine.value = texture;
  }

  private drop(id: string) {
    this.entries.get(id)?.texture?.dispose();
    this.entries.delete(id);
    this.show(id, this.none);
    this.settle();
  }

  get busy() {
    return [...this.entries.values()].some(({ state }) => state === "loading");
  }

  private settle() {
    if (this.busy) return;
    for (const resolve of this.waiting) resolve();
    this.waiting = [];
  }

  /** Resolves when nothing is on its way any more. */
  whenReady(): Promise<void> {
    return this.busy ? new Promise((resolve) => this.waiting.push(resolve)) : Promise.resolve();
  }

  /** The sharper pictures that matter most in the view they were last asked for. */
  sharpest(count: number): Map<string, FineLayer> {
    const ready = [...this.entries].sort(byNeed).flatMap(([id, { layer }]): Array<[string, FineLayer]> => (layer ? [[id, layer]] : []));
    return new Map(ready.slice(0, count));
  }

  dispose() {
    this.disposed = true;
    for (const { texture } of this.entries.values()) texture?.dispose();
    this.entries.clear();
    this.users.clear();
    this.none.dispose();
    this.settle();
  }
}

/** The file is one gray picture: tone above, height below. */
async function readLayer(url: string, size: number): Promise<Uint8Array> {
  const image = await new ImageLoader().loadAsync(url);
  // Unpacks it without holding up the page.
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size * 2;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("There is no canvas to read the picture with");
  context.drawImage(image, 0, 0);
  return packLayer(context.getImageData(0, 0, size, size * 2).data, size);
}

/** Two numbers for each pixel, with the rows from the bottom up, from four for each pixel of both halves. */
export function packLayer(pixels: Uint8ClampedArray, size: number): Uint8Array {
  const data = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y += 1) {
    const tone = y * size * 4;
    const height = tone + size * size * 4;
    const to = (size - 1 - y) * size * 2;
    for (let x = 0; x < size; x += 1) {
      data[to + x * 2] = pixels[tone + x * 4];
      data[to + x * 2 + 1] = pixels[height + x * 4];
    }
  }
  return data;
}

/** A surface and the texture on it. */
export type Textured = { positions: Float32Array; texture: string };

/** Every so many corners are enough to tell what is close. */
const STRIDE = 5;
/** A texture is sharpened when its pixels look larger than this on screen. */
const ENLARGED = 0.8;
/** Corners it takes: a sliver at the edge of the picture isn't worth it. */
const FEWEST = 3;

/** Textures too coarse for a view that is `height` pixels tall, those that fill most of it first. */
export function coarseTextures(surfaces: Iterable<Textured>, camera: Camera, height: number): string[] {
  camera.updateMatrixWorld();
  const m = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const scale = (camera.projectionMatrix.elements[5] * height) / 2;
  const found = new Map<string, { corners: number; area: number }>();
  for (const { positions, texture } of surfaces) {
    const { tileMeters, fine } = TEXTURE_DATA[texture];
    const pixel = tileMeters / (fine.size / 2);
    let corners = 0;
    let area = 0;
    for (let i = 0; i < positions.length; i += 3 * STRIDE) {
      const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0.02 || Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w) continue;
      const perMeter = scale / w;
      if (perMeter * pixel < ENLARGED) continue;
      corners += 1;
      area += perMeter ** 2;
    }
    if (corners === 0) continue;
    const entry = found.get(texture) ?? { corners: 0, area: 0 };
    found.set(texture, { corners: entry.corners + corners, area: entry.area + area });
  }
  return [...found].filter(([, { corners }]) => corners >= FEWEST).sort(([, a], [, b]) => b.area - a.area).map(([texture]) => texture);
}

/** Metres that one unit of the texture coordinates covers on a shape, on average. */
export function metresPerTurn(positions: ArrayLike<number>, uvs: ArrayLike<number>, indices: ArrayLike<number>): number {
  let surface = 0;
  let picture = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [i, j, k] = [indices[t], indices[t + 1], indices[t + 2]];
    const e = [0, 1, 2].map((axis) => positions[j * 3 + axis] - positions[i * 3 + axis]);
    const f = [0, 1, 2].map((axis) => positions[k * 3 + axis] - positions[i * 3 + axis]);
    surface += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]);
    picture += Math.abs((uvs[j * 2] - uvs[i * 2]) * (uvs[k * 2 + 1] - uvs[i * 2 + 1]) - (uvs[j * 2 + 1] - uvs[i * 2 + 1]) * (uvs[k * 2] - uvs[i * 2]));
  }
  return picture > 0 ? Math.sqrt(surface / picture) : 1;
}

const float = (value: number) => value.toFixed(6);

/** Declarations for the fragment shader. */
export const DETAIL_PARS = `
#ifdef STUDIO_DETAIL
uniform sampler2D uMicro;
uniform sampler2D uClouds;
uniform vec3 uDetailTurns;
uniform vec3 uMicroAmount;
uniform vec3 uCloudAmount;
vec4 studioMicro;
vec4 studioClouds;
vec4 studioDetail(vec4 stored) { return (stored * 255.0 - ${float(MICRO_MIDDLE)}) * ${float(MICRO_STEP)}; }
// Directions along the surface in which u and v grow.
mat2x3 studioAxes(vec3 at, vec3 up, vec2 turn) {
  vec3 q0 = dFdx(at), q1 = dFdy(at);
  vec2 s0 = dFdx(turn), s1 = dFdy(turn);
  vec3 a = cross(q1, up), b = cross(up, q0);
  vec3 alongU = a * s0.x + b * s1.x, alongV = a * s0.y + b * s1.y;
  float most = max(dot(alongU, alongU), dot(alongV, alongV));
  float scale = most > 0.0 ? inversesqrt(most) : 0.0;
  return mat2x3(alongU * scale, alongV * scale);
}
#endif
#if defined( STUDIO_FINE ) && defined( USE_MAP ) && defined( USE_NORMALMAP_TANGENTSPACE )
#define STUDIO_SHARP
uniform sampler2D uFine;
uniform vec3 uFineAmount;
vec2 studioFine(vec2 at) { return (texture2D(uFine, at).rg * 255.0 - ${float(FINE_MIDDLE)}) * ${float(1 / FINE_REACH)}; }
vec2 studioFineHere;
#endif`;

/** Follows `#include <map_fragment>`. */
export const DETAIL_COLOR = `
#ifdef STUDIO_DETAIL
studioMicro = studioDetail(texture2D(uMicro, vUv * uDetailTurns.xy));
studioClouds = studioDetail(texture2D(uClouds, vUv * uDetailTurns.z));
diffuseColor.rgb *= max(0.0, 1.0 + uMicroAmount.z * studioMicro.a + uCloudAmount.z * studioClouds.a);
#endif
#ifdef STUDIO_SHARP
studioFineHere = studioFine(vMapUv);
diffuseColor.rgb *= 1.0 + uFineAmount.x * studioFineHere.r;
#endif`;

/** Follows `#include <roughnessmap_fragment>`. */
export const DETAIL_ROUGHNESS = `
#ifdef STUDIO_DETAIL
roughnessFactor = clamp(roughnessFactor * (1.0 + uMicroAmount.y * studioMicro.b + uCloudAmount.y * studioClouds.b), 0.0, 1.0);
#endif`;

/** Follows `#include <clearcoat_normal_fragment_maps>`. */
export const DETAIL_NORMAL = `
#ifdef STUDIO_SHARP
{
  // From one pixel of the sharper picture to the next.
  vec2 rise = vec2(studioFine(vMapUv + vec2(uFineAmount.z, 0.0)).g, studioFine(vMapUv + vec2(0.0, uFineAmount.z)).g) - studioFineHere.g;
  normal = normalize(normal - (tbn[0] * rise.x + tbn[1] * rise.y) * uFineAmount.y);
}
#endif
#ifdef STUDIO_DETAIL
{
  mat2x3 axes = studioAxes(-vViewPosition, nonPerturbedNormal, vUv);
  vec3 wave = axes * (studioClouds.rg * uCloudAmount.x);
  vec3 grain = axes * (studioMicro.rg * uMicroAmount.x);
  normal = normalize(normal - wave - grain);
  #ifdef USE_CLEARCOAT
    clearcoatNormal = normalize(clearcoatNormal - wave - grain);
  #endif
}
#endif`;
