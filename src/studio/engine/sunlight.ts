/**
 * Sharp sunlight for the live picture.
 *
 * The light solver knows sunlight only at the corners of surfaces. Here the room
 * is drawn as the sun sees it, by distance, so that every pixel can tell whether
 * something is in the way. The farther that is, the softer the edge, because the
 * sun is not a point.
 */
import {
  DepthTexture,
  DoubleSide,
  FloatType,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  RedFormat,
  Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";
import { REVEAL, type SunPane } from "../light/lights";
import type { Vec3 } from "../model/types";

export type SunUniforms = {
  /** 1 while the sun or the moon shines into the room. */
  uSunOn: { value: number };
  /** Lux on a surface facing it, in color, before the glass takes more at a slant. */
  uSunLux: { value: Vector3 };
  /** Direction to it. */
  uSunToward: { value: Vector3 };
  /** The windows on the sunny side: the middle of each, x and z, and the direction along its wall. */
  uSunWindows: { value: Vector4[] };
  /** Bottom and top of each, half its width, and the share of light its glass lets in. */
  uSunGlass: { value: Vector4[] };
  /** How many there are. None means that anything goes, with the share that comes first. */
  uSunWindowCount: { value: number };
  /** From a place in the room to the sun's picture: across, up, and metres from its camera. */
  uSunMatrix: { value: Matrix4 };
  /** Size of a metre in the picture, and of the picture's depth in metres. */
  uSunScale: { value: Vector3 };
  /** Distance to what the sun sees, metres; 0 for nothing. */
  uSunNear: { value: Texture | null };
  /** The same for quick comparisons. */
  uSunShade: { value: Texture | null };
};

/** More than this many on one side of a home are rare, and are all treated alike. */
const MAX_WINDOWS = 40;

export const createSunUniforms = (): SunUniforms => ({
  uSunOn: { value: 0 },
  uSunLux: { value: new Vector3() },
  uSunToward: { value: new Vector3(0, 1, 0) },
  uSunWindows: { value: Array.from({ length: MAX_WINDOWS }, () => new Vector4()) },
  uSunGlass: { value: Array.from({ length: MAX_WINDOWS }, () => new Vector4()) },
  uSunWindowCount: { value: 0 },
  uSunMatrix: { value: new Matrix4() },
  uSunScale: { value: new Vector3(1, 1, 1) },
  uSunNear: { value: null },
  uSunShade: { value: null },
});

/** Half of the sun's width in the sky, as a slope. The moon's is the same. */
const SUN_SLOPE = "0.00465";

/** For fragment shaders of surfaces in the room; `vRoom` is where they are. */
export const SUN_GLSL = /* glsl */ `
uniform float uSunOn;
uniform vec3 uSunLux;
uniform vec3 uSunToward;
uniform vec4 uSunWindows[${MAX_WINDOWS}];
uniform vec4 uSunGlass[${MAX_WINDOWS}];
uniform float uSunWindowCount;
uniform mat4 uSunMatrix;
uniform vec3 uSunScale;
uniform highp sampler2D uSunNear;
uniform highp sampler2DShadow uSunShade;

/** How much of the sun is seen from here, 0 to 1. */
float studioSunSeen(vec3 normal, float facing) {
  // Looked up a little in front of the surface, so that it doesn't shade itself.
  vec3 at = (uSunMatrix * vec4(vRoom + normal * (0.004 + 0.012 * (1.0 - facing)), 1.0)).xyz;
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return 0.0;
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float apart = 0.0;
  float found = 0.0;
  for (int i = 0; i < 8; i++) {
    float r = sqrt((float(i) + 0.5) / 8.0) * 0.04;
    float a = turn + float(i) * 2.39996;
    float near = textureLod(uSunNear, at.xy + vec2(cos(a), sin(a)) * r * uSunScale.xy, 0.0).r;
    if (near > 0.0 && near < at.z) {
      apart += at.z - near;
      found += 1.0;
    }
  }
  if (found < 0.5) return 1.0;
  if (found > 7.5) return 0.0;
  float r1 = max(apart / found * ${SUN_SLOPE}, 0.0035);
  float seen = 0.0;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0) * r1;
    float a = turn + float(i) * 2.39996;
    seen += texture(uSunShade, vec3(at.xy + vec2(cos(a), sin(a)) * r * uSunScale.xy, at.z * uSunScale.z));
  }
  return seen / 16.0;
}

/**
 * Share that gets through the glass on the way from the sun; none where the way
 * leads through a wall. The picture alone would let light in at the seams between
 * walls and ceiling, which are finer than its dots.
 */
float studioSunGlass() {
  if (uSunWindowCount < 0.5) return uSunGlass[0].w;
  for (int i = 0; i < ${MAX_WINDOWS}; i++) {
    if (float(i) >= uSunWindowCount) break;
    vec4 window = uSunWindows[i];
    vec4 glass = uSunGlass[i];
    vec2 outward = vec2(window.w, -window.z);
    float away = dot(window.xy - vRoom.xz, outward);
    if (away < -${REVEAL.toFixed(2)}) continue;
    vec3 at = vRoom + uSunToward * max(0.0, away) / dot(uSunToward.xz, outward);
    if (abs(dot(at.xz - window.xy, window.zw)) < glass.z && at.y > glass.x && at.y < glass.y) return glass.w;
  }
  return 0.0;
}
`;

const VERTEX = /* glsl */ `
varying vec2 vAt;
varying float vAway;
#ifdef CUTOUT
uniform mat3 uTurn;
#endif
void main() {
  vec4 at = modelViewMatrix * vec4(position, 1.0);
  vAway = -at.z;
#ifdef CUTOUT
  vAt = (uTurn * vec3(uv, 1.0)).xy;
#else
  vAt = vec2(0.0);
#endif
  gl_Position = projectionMatrix * at;
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying float vAway;
#ifdef CUTOUT
uniform sampler2D uMap;
uniform float uLeast;
#endif
void main() {
#ifdef CUTOUT
  if (texture2D(uMap, vAt).a < uLeast) discard;
#endif
  gl_FragColor = vec4(vAway, 0.0, 0.0, 1.0);
}`;

/** Tells the shaders where sunlight comes in. */
export function placeSunWindows({ uSunWindows, uSunGlass, uSunWindowCount }: SunUniforms, panes: SunPane[]) {
  const spare = 0.02;
  if (panes.length > MAX_WINDOWS) {
    uSunWindowCount.value = 0;
    uSunGlass.value[0].w = panes.reduce((sum, { glass }) => sum + glass, 0) / panes.length;
    return;
  }
  uSunWindowCount.value = panes.length;
  panes.forEach(({ center: [x, y, z], right, half: [across, up], glass }, i) => {
    uSunWindows.value[i].set(x, z, right[0], right[1]);
    uSunGlass.value[i].set(y - up - spare, y + up + spare, across + spare, glass);
  });
}

export type SunBlocker = { geometry: BufferGeometry; material: MeshStandardMaterial };

export class SunPicture {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly target: WebGLRenderTarget;
  private readonly solid = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, side: DoubleSide });
  /** Leaves and lace: pictures with holes. */
  private readonly cutouts = new Map<string, ShaderMaterial>();
  private readonly corners: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]];
  private due = true;

  constructor(private readonly size: number) {
    const shade = new DepthTexture(size, size, UnsignedIntType);
    shade.compareFunction = LessEqualCompare;
    shade.minFilter = LinearFilter;
    shade.magFilter = LinearFilter;
    this.target = new WebGLRenderTarget(size, size, { format: RedFormat, type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: shade, generateMipmaps: false });
    this.scene.matrixWorldAutoUpdate = false;
  }

  /** What can be in the way, and the box around it. */
  setRoom(blockers: SunBlocker[], from: Vec3, to: Vec3) {
    this.scene.clear();
    for (const { geometry, material } of blockers) {
      const mesh = new Mesh(geometry, this.materialFor(material));
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    this.corners[0] = from;
    this.corners[1] = to;
    this.due = true;
  }

  private materialFor(material: MeshStandardMaterial) {
    const { map, alphaTest } = material;
    if (!map || !(alphaTest > 0)) return this.solid;
    let cutout = this.cutouts.get(material.uuid);
    if (!cutout) {
      map.updateMatrix();
      cutout = new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: DoubleSide,
        defines: { CUTOUT: "" },
        uniforms: { uMap: { value: map }, uTurn: { value: map.matrix }, uLeast: { value: alphaTest } },
      });
      this.cutouts.set(material.uuid, cutout);
    }
    return cutout;
  }

  /** Points the sun's camera. The picture is made by `render`, before the next one of the room. */
  aim(uniforms: SunUniforms, toward: Vec3) {
    const { camera, corners: [from, to] } = this;
    const direction = new Vector3(...toward).normalize();
    if (!this.due && uniforms.uSunToward.value.distanceToSquared(direction) < 1e-12) return;
    uniforms.uSunToward.value.copy(direction);
    const middle = new Vector3(...from).add(new Vector3(...to)).multiplyScalar(0.5);
    camera.up.set(0, Math.abs(direction.y) > 0.99 ? 0 : 1, Math.abs(direction.y) > 0.99 ? 1 : 0);
    camera.position.copy(middle).add(direction);
    camera.lookAt(middle);
    camera.updateMatrixWorld(true);
    // Just wide enough for the room.
    const least = new Vector3(Infinity, Infinity, Infinity);
    const most = new Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < 8; i += 1) {
      const corner = new Vector3(i & 1 ? to[0] : from[0], i & 2 ? to[1] : from[1], i & 4 ? to[2] : from[2]).applyMatrix4(camera.matrixWorldInverse);
      least.min(corner);
      most.max(corner);
    }
    const spare = 0.05;
    camera.left = least.x - spare;
    camera.right = most.x + spare;
    camera.bottom = least.y - spare;
    camera.top = most.y + spare;
    camera.near = -most.z - spare;
    camera.far = -least.z + spare;
    // Distances are counted from the near side of the room, so they are never negative.
    camera.translateZ(-camera.near);
    camera.far -= camera.near;
    camera.near = 0;
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const width = camera.right - camera.left;
    const height = camera.top - camera.bottom;
    uniforms.uSunMatrix.value
      .set(1 / width, 0, 0, -camera.left / width, 0, 1 / height, 0, -camera.bottom / height, 0, 0, -1, 0, 0, 0, 0, 1)
      .multiply(camera.matrixWorldInverse);
    uniforms.uSunScale.value.set(1 / width, 1 / height, 1 / camera.far);
    uniforms.uSunNear.value = this.target.texture;
    uniforms.uSunShade.value = this.target.depthTexture;
    this.due = true;
  }

  /** Brings the picture up to date. The renderer's clear color is black afterwards. */
  render(renderer: WebGLRenderer) {
    if (!this.due) return;
    this.due = false;
    const before = renderer.getRenderTarget();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.solid.dispose();
    for (const material of this.cutouts.values()) material.dispose();
  }
}
