/**
 * Materials for everything the light solver lights.
 *
 * Diffuse light comes from the solver, stored per vertex: `aLight` is lux (RGB),
 * `aToward` is the direction-weighted direct light, `aSun` the part of it that is
 * straight from the sun, which is replaced by sunlight with sharp edges.
 * Reflections come from a picture of the room itself, corrected for where in the
 * room the surface is.
 */
import {
  CanvasTexture,
  Color,
  DoubleSide,
  FrontSide,
  Matrix4,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  Vector4,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { TRANSLUCENCY } from "../light/lights";
import { getFinish, TEXTURE_DATA, type Finish } from "../scene/finishes";
import { isArtwork, paintArtwork } from "./artwork";
import { DETAIL_COLOR, DETAIL_NORMAL, DETAIL_PARS, DETAIL_ROUGHNESS, setDetails, type DetailPictures, type DetailUniforms, type FineLayers, type FineUniforms } from "./detail";
import { createSunUniforms, SUN_GLSL, type SunUniforms } from "./sunlight";

export const MAX_HOLES = 96;

/** Values shared by every material; the engine updates them in place. */
export type SharedUniforms = {
  uBoxMin: { value: Vector3 };
  uBoxMax: { value: Vector3 };
  uProbe: { value: Vector3 };
  /** Average lux in the room, to dim reflections in dark corners. */
  uMeanLux: { value: number };
  /** Brightness of the room now against when the picture for its reflections was made. */
  uRoomLevel: { value: number };
  /** 0 = normal picture, 1 = false-color lux. */
  uHeat: { value: number };
  /** Lux at the top of the false-color scale. */
  uHeatMax: { value: number };
  /** Undoes exposure for the false-color view. */
  uHeatGain: { value: number };
  /** Openings for recessed fixtures: x, y, z, and radius (negative = square). */
  uHoles: { value: Vector4[] };
  /** How each is turned, and how much longer than wide it is to both sides. */
  uHoleTurn: { value: Vector2[] };
  uHoleCount: { value: number };
  uMirror: { value: Texture | null };
  uMirrorMatrix: { value: Matrix4 };
  uMirrorOn: { value: number };
  uMirrorLevels: { value: number };
} & SunUniforms;

export function createSharedUniforms(): SharedUniforms {
  return {
    uBoxMin: { value: new Vector3(-3, 0, -3) },
    uBoxMax: { value: new Vector3(3, 2.7, 3) },
    uProbe: { value: new Vector3(0, 1.4, 0) },
    uMeanLux: { value: 100 },
    uRoomLevel: { value: 1 },
    uHeat: { value: 0 },
    uHeatMax: { value: 500 },
    uHeatGain: { value: 1 },
    uHoles: { value: Array.from({ length: MAX_HOLES }, () => new Vector4()) },
    uHoleTurn: { value: Array.from({ length: MAX_HOLES }, () => new Vector2()) },
    uHoleCount: { value: 0 },
    uMirror: { value: null },
    uMirrorMatrix: { value: new Matrix4() },
    uMirrorOn: { value: 0 },
    uMirrorLevels: { value: 1 },
    ...createSunUniforms(),
  };
}

/** Where a light level falls on the false-color scale, 0 to 1. A log scale: the eye, and the useful range, both span decades. */
export const heatPosition = (lux: number, topLux: number) => Math.min(1, Math.log2(1 + Math.max(0, lux)) / Math.log2(1 + topLux));

/** False-color scale from dark blue through green to white-hot. Also drawn in the legend. */
export const HEAT_STOPS: Array<[number, string]> = [
  [0, "#10103a"],
  [0.12, "#24409a"],
  [0.28, "#1f8fa8"],
  [0.45, "#35b56a"],
  [0.62, "#d9d13c"],
  [0.8, "#ee8a2a"],
  [0.94, "#d8342c"],
  [1, "#fff3e6"],
];

const heatGlsl = (() => {
  const lines = HEAT_STOPS.map(([, hex]) => {
    const color = new Color(hex);
    return `vec3(${color.r.toFixed(5)}, ${color.g.toFixed(5)}, ${color.b.toFixed(5)})`;
  });
  let body = `vec3 color = ${lines[0]};\n`;
  for (let i = 1; i < HEAT_STOPS.length; i += 1) {
    const from = HEAT_STOPS[i - 1][0].toFixed(3);
    const to = HEAT_STOPS[i][0].toFixed(3);
    body += `  color = mix(color, ${lines[i]}, smoothstep(${from}, ${to}, t));\n`;
  }
  return `vec3 studioHeat(float t) {\n  ${body}  return color;\n}\n`;
})();

export type PatchOptions = {
  /** Cut openings for recessed fixtures. */
  holes?: boolean;
  /** Use the live floor reflection. */
  mirror?: boolean;
  /** Thin enough for light to come through from behind. */
  thin?: boolean;
  /** Small structure, and the sharper picture of its texture. */
  detail?: DetailUniforms;
  fine?: FineUniforms;
};

/**
 * Teaches a standard material to use the solver's light and the room's reflections.
 * The light is `centroid`: on an eased edge narrower than a pixel it would otherwise
 * be carried on past the edge, which shows as bright specks.
 */
export function patchMaterial(material: MeshStandardMaterial, shared: SharedUniforms, options: PatchOptions = {}) {
  if (options.thin) material.defines = { ...material.defines, STUDIO_THIN: TRANSLUCENCY.toFixed(3) };
  if (options.detail) material.defines = { ...material.defines, USE_UV: "", STUDIO_DETAIL: "" };
  if (options.fine) material.defines = { ...material.defines, STUDIO_FINE: "" };
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, shared, options.detail, options.fine);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec3 aLight;
attribute vec3 aToward;
attribute float aSun;
centroid varying vec3 vLux;
centroid varying vec3 vToward;
centroid varying float vSun;
varying vec3 vRoom;
${options.mirror ? "uniform mat4 uMirrorMatrix;\nvarying vec4 vMirror;" : ""}`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vLux = aLight;
vToward = aToward;
vSun = aSun;
vRoom = (modelMatrix * vec4(transformed, 1.0)).xyz;
${options.mirror ? "vMirror = uMirrorMatrix * vec4(vRoom, 1.0);" : ""}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
centroid varying vec3 vLux;
centroid varying vec3 vToward;
centroid varying float vSun;
varying vec3 vRoom;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform vec3 uProbe;
uniform float uMeanLux;
uniform float uRoomLevel;
uniform float uHeat;
uniform float uHeatMax;
uniform float uHeatGain;
${options.holes ? `uniform vec4 uHoles[${MAX_HOLES}];\nuniform vec2 uHoleTurn[${MAX_HOLES}];\nuniform int uHoleCount;` : ""}
${options.mirror ? "uniform sampler2D uMirror;\nuniform float uMirrorOn;\nuniform float uMirrorLevels;\nvarying vec4 vMirror;" : ""}
${SUN_GLSL}
${heatGlsl}
const vec3 STUDIO_LUMA = vec3(0.2126, 0.7152, 0.0722);
${DETAIL_PARS}`,
      )
      .replace("#include <map_fragment>", `#include <map_fragment>${DETAIL_COLOR}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>${DETAIL_ROUGHNESS}`)
      .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>${DETAIL_NORMAL}`)
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
${
  options.holes
    ? `for (int i = 0; i < ${MAX_HOLES}; i++) {
  if (i >= uHoleCount) break;
  vec4 hole = uHoles[i];
  vec3 away = vRoom - hole.xyz;
  if (abs(away.y) > 0.03) continue;
  float turn = uHoleTurn[i].x;
  // Across the way it is turned, and along it.
  vec2 flat2 = abs(vec2(cos(turn) * away.x - sin(turn) * away.z, sin(turn) * away.x + cos(turn) * away.z));
  float reach = hole.w < 0.0 ? max(flat2.x - uHoleTurn[i].y, flat2.y) : length(flat2);
  if (reach < abs(hole.w)) discard;
}`
    : ""
}`,
      )
      // Reflection direction corrected for the surface's place in the room.
      .replace(
        "#include <envmap_physical_pars_fragment>",
        `#include <envmap_physical_pars_fragment>
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
vec3 studioRoomRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness) {
  vec3 ray = reflect(-viewDir, normal);
  ray = normalize(mix(ray, normal, pow4(roughness)));
  ray = transformDirectionByInverseViewMatrix(ray, viewMatrix);
  vec3 inside = clamp(vRoom, uBoxMin + 0.01, uBoxMax - 0.01);
  vec3 inverse = 1.0 / (ray + vec3(equal(ray, vec3(0.0))) * 1e-5);
  vec3 reach = max((uBoxMin - inside) * inverse, (uBoxMax - inside) * inverse);
  float hit = min(min(reach.x, reach.y), reach.z);
  vec3 fixedRay = inside + ray * hit - uProbe;
  return textureLod(envMap, envMapRotation * fixedRay, roughnessToMip(roughness)).rgb * envMapIntensity * uRoomLevel;
}
#endif`,
      )
      .replace(
        "#include <lights_fragment_maps>",
        `
vec3 studioLux = vLux;
vec3 studioToward = vToward;
if (uSunOn > 0.5) {
  vec3 straight = transformDirectionByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
  float facing = dot(straight, uSunToward);
  float sun = 0.0;
#ifdef STUDIO_THIN
  // Leaves and drapery glow when the sun is behind them.
  if (facing < 0.0) {
    straight = -straight;
    facing *= -STUDIO_THIN;
  }
#endif
  if (facing > 0.0) sun = facing * studioSunSeen(straight, facing) * studioSunGlass();
  // The solver's own idea of the sun goes, and this one takes its place.
  float white = dot(uSunLux, STUDIO_LUMA);
  studioLux += uSunLux * (sun - vSun);
  studioToward += uSunToward * (white * (sun - vSun));
}
studioLux = max(studioLux, vec3(0.0));
float studioTotal = dot(studioLux, STUDIO_LUMA);
float studioDirect = length(studioToward);
float studioShare = clamp(studioDirect / max(studioTotal, 1e-4), 0.0, 1.0);
vec3 studioLight = studioToward / max(studioDirect, 1e-5);
vec3 studioView = normalize((viewMatrix * vec4(studioLight, 0.0)).xyz);
float studioFlat = max(dot(nonPerturbedNormal, studioView), 0.06);
float studioBump = max(dot(geometryNormal, studioView), 0.0);
// Relief: tilt of the detailed surface against the light, relative to the flat one.
float studioRelief = mix(1.0, clamp(studioBump / studioFlat, 0.3, 1.9), studioShare);
irradiance += studioLux * studioRelief;
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  // Corners that receive little light don't reflect the bright middle of the room.
  float studioOpen = clamp(studioTotal / max(uMeanLux, 1e-3) * 1.6 + 0.08, 0.0, 1.0);
  float studioGloss = smoothstep(0.75, 0.15, material.roughness);
  studioOpen = mix(studioOpen, 1.0, studioGloss * 0.75);
  vec3 studioRadiance = studioRoomRadiance(geometryViewDir, geometryNormal, material.roughness) * studioOpen;
${
  options.mirror
    ? `  if (uMirrorOn > 0.5) {
    vec2 mirrorAt = vMirror.xy / vMirror.w;
    vec3 tilt = transformDirectionByInverseViewMatrix(geometryNormal, viewMatrix) - transformDirectionByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
    mirrorAt += tilt.xz * 0.05;
    vec4 mirrored = textureLod(uMirror, clamp(mirrorAt, 0.002, 0.998), uMirrorLevels * pow(material.roughness, 0.75));
    // Beside the floor the picture is empty: only what is seen in the floor counts.
    float seen = clamp(mirrored.a, 0.0, 1.0);
    studioRadiance = mix(studioRadiance, mirrored.rgb / max(seen, 1e-3), smoothstep(0.0, 0.1, seen) * (1.0 - smoothstep(0.45, 0.75, material.roughness)));
  }`
    : ""
}
  radiance += studioRadiance;
  #ifdef USE_CLEARCOAT
    clearcoatRadiance += studioRoomRadiance(geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness) * studioOpen;
  #endif
#endif
// Soft highlight from the main light; sharp ones come from the room's reflection.
{
  float soft = smoothstep(0.3, 0.55, material.roughness) * studioShare;
  vec3 facing = studioLux * studioShare * (studioBump / studioFlat);
  reflectedLight.directSpecular += min(facing, studioLux * 3.0) * BRDF_GGX(studioView, geometryViewDir, geometryNormal, material) * soft;
}`,
      )
      .replace(
        "#include <opaque_fragment>",
        `if (uHeat > 0.5) {
  float heatLux = studioTotal;
  // Same as heatPosition().
  float t = clamp(log2(1.0 + heatLux) / log2(1.0 + uHeatMax), 0.0, 1.0);
  float edge = 0.88 + 0.12 * abs(dot(normalize(nonPerturbedNormal), geometryViewDir));
  outgoingLight = studioHeat(t) * uHeatGain * edge;
}
#include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `studio-${options.holes ? "h" : ""}${options.mirror ? "m" : ""}${options.thin ? "t" : ""}${options.detail ? "d" : ""}${options.fine ? "f" : ""}`;
  return material;
}

type TextureSet = { color: Texture; normal: Texture; rough: Texture };

export class MaterialLibrary {
  private loader = new TextureLoader();
  private sets = new Map<string, Promise<TextureSet>>();
  private materials = new Map<string, MeshStandardMaterial>();
  private disposed = false;

  constructor(
    private readonly base: string,
    readonly shared: SharedUniforms,
    private readonly anisotropy: number,
    /** Called when a texture arrives and the picture should be redrawn. */
    private readonly onChange: () => void,
    /** Where the smallest details come from; without them surfaces are only as sharp as their textures. */
    private readonly details: { pictures: DetailPictures; fine: FineLayers } | null = null,
  ) {}

  /** Shared material for a finish. `use` picks the variant with ceiling holes or floor reflections. */
  get(finishId: string, use: "plain" | "ceiling" | "floor" = "plain", twoSided = false): MeshStandardMaterial {
    const key = `${finishId}|${use}|${twoSided}`;
    let material = this.materials.get(key);
    if (!material) {
      material = this.create(getFinish(finishId), use, twoSided);
      this.materials.set(key, material);
    }
    return material;
  }

  all() {
    return [...this.materials.values()];
  }

  private create(finish: Finish, use: "plain" | "ceiling" | "floor", twoSided: boolean) {
    const layered = finish.clearcoat !== undefined || finish.sheen !== undefined;
    const material = layered ? new MeshPhysicalMaterial() : new MeshStandardMaterial();
    material.name = finish.id;
    material.roughness = finish.roughness;
    material.metalness = finish.metalness;
    material.color.set(finish.color);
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
    const { details } = this;
    const { micro, clouds, texture } = finish;
    patchMaterial(material, this.shared, {
      holes: use === "ceiling",
      mirror: use === "floor",
      thin: twoSided,
      detail: micro || clouds ? details?.pictures.uniforms(finish) : undefined,
      fine: texture ? details?.fine.uniforms(texture, finish.relief) : undefined,
    });
    if (details) setDetails(material, { micro, clouds, texture, metres: 1 });

    if (isArtwork(finish.id)) {
      const texture = new CanvasTexture(paintArtwork(finish.id));
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = this.anisotropy;
      material.color.setRGB(1, 1, 1);
      material.map = texture;
    } else if (finish.texture) {
      void this.applyTexture(material, finish, finish.texture);
    }
    return material;
  }

  private async applyTexture(material: MeshStandardMaterial, finish: Finish, textureId: string) {
    try {
      const { color, normal, rough } = await this.load(textureId);
      if (this.disposed) return;
      const { mean } = TEXTURE_DATA[textureId];
      // Bring the texture to the finish's own average color.
      material.color.setRGB(finish.reflectance[0] / mean[0], finish.reflectance[1] / mean[1], finish.reflectance[2] / mean[2]);
      material.map = color;
      material.normalMap = normal;
      material.normalScale = new Vector2(finish.relief, finish.relief);
      material.roughnessMap = rough;
      material.needsUpdate = true;
      this.onChange();
    } catch {
      // A missing texture leaves the plain color, which is still the right shade.
    }
  }

  load(textureId: string): Promise<TextureSet> {
    let set = this.sets.get(textureId);
    if (!set) {
      const { tileMeters } = TEXTURE_DATA[textureId];
      const one = async (name: string, color: boolean) => {
        const texture = await this.loader.loadAsync(`${this.base}textures/${textureId}/${name}.webp`);
        texture.wrapS = texture.wrapT = RepeatWrapping;
        texture.repeat.set(1 / tileMeters, 1 / tileMeters);
        texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
        texture.anisotropy = this.anisotropy;
        return texture;
      };
      set = Promise.all([one("color", true), one("normal", false), one("rough", false)]).then(([color, normal, rough]) => ({
        color,
        normal,
        rough,
      }));
      this.sets.set(textureId, set);
    }
    return set;
  }

  setEnvironment(texture: Texture | null) {
    for (const material of this.materials.values()) {
      if (material.envMap === texture) continue;
      const first = material.envMap === null || texture === null;
      material.envMap = texture;
      if (first) material.needsUpdate = true;
    }
  }

  dispose() {
    this.disposed = true;
    for (const material of this.materials.values()) {
      if (material.map instanceof CanvasTexture) material.map.dispose();
      material.dispose();
    }
    this.materials.clear();
    for (const set of this.sets.values()) {
      void set.then(({ color, normal, rough }) => {
        color.dispose();
        normal.dispose();
        rough.dispose();
      }, () => {});
    }
    this.sets.clear();
  }
}
