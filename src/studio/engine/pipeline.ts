/**
 * From scene to finished picture: an HDR render, contact shadows, glare around
 * bright lights, then a film-like tone curve.
 */
import {
  AdditiveBlending,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  NoBlending,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

const VERTEX = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const LEVELS = 6;

const material = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"], extra: Partial<ShaderMaterial> = {}) => {
  const result = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
  return Object.assign(result, extra);
};

/** 13-tap downsample; the first level also tames single very bright pixels. */
const DOWN = `varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 texel;
uniform float first;
vec3 tap(vec2 o) { return min(texture2D(tInput, vUv + o * texel).rgb, vec3(4000.0)); }
float weightOf(vec3 c) { return first > 0.5 ? 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * first) : 1.0; }
void main() {
  vec3 a = tap(vec2(-2.0, 2.0)), b = tap(vec2(0.0, 2.0)), c = tap(vec2(2.0, 2.0));
  vec3 d = tap(vec2(-2.0, 0.0)), e = tap(vec2(0.0)), f = tap(vec2(2.0, 0.0));
  vec3 g = tap(vec2(-2.0, -2.0)), h = tap(vec2(0.0, -2.0)), i = tap(vec2(2.0, -2.0));
  vec3 j = tap(vec2(-1.0, 1.0)), k = tap(vec2(1.0, 1.0)), l = tap(vec2(-1.0, -1.0)), m = tap(vec2(1.0, -1.0));
  vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25;
  vec3 g4 = (j + k + l + m) * 0.25;
  float w0 = 0.125 * weightOf(g0), w1 = 0.125 * weightOf(g1), w2 = 0.125 * weightOf(g2), w3 = 0.125 * weightOf(g3), w4 = 0.5 * weightOf(g4);
  gl_FragColor = vec4((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
}`;

const UP = `varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 texel;
uniform float gain;
void main() {
  vec3 sum = vec3(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    sum += texture2D(tInput, vUv + vec2(float(x), float(y)) * texel).rgb * w;
  }
  gl_FragColor = vec4(sum / 16.0 * gain, 1.0);
}`;

/** Contact shadows where surfaces meet, finer than the baked light can resolve. */
const OCCLUSION = `varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 inverseProjection;
uniform mat4 projection;
uniform vec2 texel;
uniform float radius;
// Depth belongs to the middle of its pixel. Placed anywhere else, a flat wall
// seen at a shallow angle seems to shade itself in stripes.
vec3 viewAt(ivec2 pixel) {
  float depth = texelFetch(tDepth, pixel, 0).x;
  vec4 p = inverseProjection * vec4(vec3((vec2(pixel) + 0.5) * texel, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  // This pass has half the resolution: its pixels lie between four of the picture's.
  ivec2 own = ivec2(vUv / texel - 0.49);
  if (texelFetch(tDepth, own, 0).x >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewAt(own);
  vec3 left = p - viewAt(max(own - ivec2(1, 0), 0)), right = viewAt(own + ivec2(1, 0)) - p;
  vec3 down = p - viewAt(max(own - ivec2(0, 1), 0)), up = viewAt(own + ivec2(0, 1)) - p;
  vec3 dx = own.x > 0 && abs(left.z) < abs(right.z) ? left : right;
  vec3 dy = own.y > 0 && abs(down.z) < abs(up.z) ? down : up;
  vec3 n = normalize(cross(dx, dy));
  // Interleaved gradient noise: neighbouring pixels sample different directions.
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float perspective = abs(projection[2][3]) > 0.5 ? -p.z : 1.0;
  float reach = radius * projection[1][1] * 0.5 / perspective;
  float sum = 0.0, count = 0.0;
  const int COUNT = 14;
  for (int i = 0; i < COUNT; i++) {
    float t = (float(i) + 0.5) / float(COUNT);
    float a = float(i) * 2.3999632 + spin;
    vec2 at = vUv + vec2(cos(a) * texel.x / texel.y, sin(a)) * sqrt(t) * reach;
    // Nothing is known beyond the edge of the picture.
    if (at.x < 0.0 || at.y < 0.0 || at.x >= 1.0 || at.y >= 1.0) continue;
    count += 1.0;
    vec3 v = viewAt(ivec2(at / texel)) - p;
    float d2 = dot(v, v);
    float falloff = max(0.0, 1.0 - d2 / (radius * radius));
    sum += falloff * max(0.0, dot(v, n) / sqrt(d2 + 1e-6) - 0.12);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum * 2.1 / max(count, 1.0), 0.0, 1.0)), 1.0);
}`;

const SOFTEN = `varying vec2 vUv;
uniform sampler2D tInput;
uniform sampler2D tDepth;
uniform vec2 direction;
uniform vec2 range;
float linearDepth(vec2 uv) { float z = texture2D(tDepth, uv).x; return range.x * range.y / (range.y - z * (range.y - range.x)); }
void main() {
  float own = linearDepth(vUv);
  float sum = 0.0, total = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUv + direction * float(i);
    float w = exp(-float(i * i) / 6.0) * max(0.0, 1.0 - abs(linearDepth(uv) - own) / (0.02 * own + 0.02));
    sum += texture2D(tInput, uv).r * w;
    total += w;
  }
  gl_FragColor = vec4(vec3(total > 0.0 ? sum / total : 1.0), 1.0);
}`;

const FINISH = `varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tGlare;
uniform sampler2D tShade;
uniform sampler2D tTraced;
uniform float traced;
uniform float exposure;
uniform float glare;
uniform float shade;
uniform float flatColor;
uniform float vignette;
uniform float aspect;
uniform float contrast;
uniform float saturation;
#include <common>

// AgX (Troy Sobotka) with the "medium high contrast" look; matrices for linear sRGB input.
vec3 agxCurve(vec3 x) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 color) {
  const mat3 inset = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 outset = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  color = inset * max(color, vec3(1e-10));
  color = clamp((log2(max(color, vec3(1e-10))) + 12.47393) / 16.5, 0.0, 1.0);
  color = agxCurve(color);
  color = pow(max(color, vec3(0.0)), vec3(contrast));
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = luma + (color - luma) * saturation;
  return clamp(outset * color, 0.0, 1.0);
}
void main() {
  vec3 color = texture2D(tScene, vUv).rgb;
  if (flatColor > 0.5) {
    // False-color readings must keep their exact legend colors.
    gl_FragColor = vec4(mix(1.055 * pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.4)) - 0.055, clamp(color, 0.0, 1.0) * 12.92, step(color, vec3(0.0031308))), 1.0);
    return;
  }
  color *= mix(1.0, texture2D(tShade, vUv).r, shade);
  if (traced > 0.0) color = mix(color, texture2D(tTraced, vUv).rgb, traced);
  color = mix(color, texture2D(tGlare, vUv).rgb, glare);
  vec2 q = (vUv - 0.5) * vec2(min(aspect, 1.6), 1.0);
  color *= 1.0 - vignette * smoothstep(0.2, 1.1, dot(q, q) * 1.8);
  vec3 display = agx(color * exposure);
  // A little noise hides banding in smooth ceilings.
  display += (rand(vUv * 431.7) - 0.5) / 255.0;
  gl_FragColor = vec4(display, 1.0);
}`;

export type PipelineSettings = {
  exposure: number;
  /** Share of light scattered by the lens. */
  glare: number;
  contactShadows: boolean;
  /** Skip the photographic look (false-color view). */
  flat: boolean;
};

export class Pipeline {
  readonly settings: PipelineSettings = { exposure: 1, glare: 0.02, contactShadows: true, flat: false };
  private main: WebGLRenderTarget;
  private levels: WebGLRenderTarget[] = [];
  private shadeA: WebGLRenderTarget;
  private shadeB: WebGLRenderTarget;
  private quad = new FullScreenQuad();
  private down = material(DOWN, { tInput: { value: null }, texel: { value: new Vector2() }, first: { value: 0 } });
  private up = material(UP, { tInput: { value: null }, texel: { value: new Vector2() }, gain: { value: 1 } }, { blending: AdditiveBlending, transparent: true });
  private occlusion = material(OCCLUSION, {
    tDepth: { value: null },
    inverseProjection: { value: new Matrix4() },
    projection: { value: new Matrix4() },
    texel: { value: new Vector2() },
    radius: { value: 0.16 },
  });
  private soften = material(SOFTEN, { tInput: { value: null }, tDepth: { value: null }, direction: { value: new Vector2() }, range: { value: new Vector2() } });
  private finish = material(FINISH, {
    tScene: { value: null },
    tGlare: { value: null },
    tShade: { value: null },
    tTraced: { value: null },
    traced: { value: 0 },
    exposure: { value: 1 },
    glare: { value: 0 },
    shade: { value: 1 },
    flatColor: { value: 0 },
    vignette: { value: 0.18 },
    aspect: { value: 1 },
    contrast: { value: 1.32 },
    saturation: { value: 1.2 },
  });
  private width = 1;
  private height = 1;
  private shaded = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    samples: number,
  ) {
    const depthTexture = new DepthTexture(1, 1, UnsignedIntType);
    this.main = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples, depthTexture, minFilter: LinearFilter, magFilter: LinearFilter });
    for (let i = 0; i < LEVELS; i += 1) this.levels.push(new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }));
    this.shadeA = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.shadeB = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    depthTexture.minFilter = NearestFilter;
    depthTexture.magFilter = NearestFilter;
  }

  setSize(width: number, height: number) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.main.setSize(w, h);
    this.levels.forEach((level, index) => level.setSize(Math.max(1, w >> (index + 1)), Math.max(1, h >> (index + 1))));
    this.shadeA.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.shadeB.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
  }

  private pass(shader: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = shader;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  /** Renders to `target`, or to the screen. */
  render(scene: Scene, camera: Camera, target: WebGLRenderTarget | null = null) {
    const { renderer, settings } = this;
    renderer.setRenderTarget(this.main);
    renderer.clear();
    renderer.render(scene, camera);

    this.shaded = settings.contactShadows && !settings.flat && (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera);
    if (this.shaded) this.renderShade(camera as PerspectiveCamera | OrthographicCamera);
    if (!settings.flat && settings.glare > 0) this.renderGlare(this.main.texture, this.width, this.height);
    this.develop(null, 0, target);
  }

  /**
   * Finishes a ray-traced picture the same way. With a `share` below 1, the last
   * picture that was rendered still shows through.
   */
  renderTraced(picture: Texture, width: number, height: number, share: number, target: WebGLRenderTarget | null = null) {
    if (this.settings.glare > 0) this.renderGlare(picture, width, height);
    this.develop(picture, share, target);
  }

  private develop(traced: Texture | null, share: number, target: WebGLRenderTarget | null) {
    const { settings } = this;
    const u = this.finish.uniforms;
    u.tScene.value = this.main.texture;
    u.tGlare.value = this.levels[0].texture;
    u.tShade.value = this.shadeA.texture;
    u.tTraced.value = traced;
    u.traced.value = share;
    u.exposure.value = settings.exposure;
    u.glare.value = settings.glare;
    u.shade.value = this.shaded ? 0.85 : 0;
    u.flatColor.value = settings.flat ? 1 : 0;
    u.aspect.value = this.width / this.height;
    this.pass(this.finish, target);
    this.renderer.setRenderTarget(null);
  }

  private renderShade(camera: PerspectiveCamera | OrthographicCamera) {
    const depth = this.main.depthTexture;
    const u = this.occlusion.uniforms;
    u.tDepth.value = depth;
    (u.inverseProjection.value as Matrix4).copy(camera.projectionMatrixInverse);
    (u.projection.value as Matrix4).copy(camera.projectionMatrix);
    (u.texel.value as Vector2).set(1 / this.width, 1 / this.height);
    this.pass(this.occlusion, this.shadeA);
    const s = this.soften.uniforms;
    s.tDepth.value = depth;
    (s.range.value as Vector2).set(camera.near, camera.far);
    s.tInput.value = this.shadeA.texture;
    (s.direction.value as Vector2).set(2 / this.width, 0);
    this.pass(this.soften, this.shadeB);
    s.tInput.value = this.shadeB.texture;
    (s.direction.value as Vector2).set(0, 2 / this.height);
    this.pass(this.soften, this.shadeA);
  }

  /** Spreads bright light the way a lens and the eye do: wide, faint and without a threshold. */
  private renderGlare(picture: Texture, width: number, height: number) {
    let source = picture;
    let w = width;
    let h = height;
    this.levels.forEach((level, index) => {
      const u = this.down.uniforms;
      u.tInput.value = source;
      (u.texel.value as Vector2).set(1 / w, 1 / h);
      u.first.value = index === 0 ? this.settings.exposure * 0.05 : 0;
      this.pass(this.down, level);
      source = level.texture;
      w = level.width;
      h = level.height;
    });
    const { autoClear } = this.renderer;
    this.renderer.autoClear = false;
    for (let i = LEVELS - 1; i > 0; i -= 1) {
      const u = this.up.uniforms;
      u.tInput.value = this.levels[i].texture;
      (u.texel.value as Vector2).set(1 / this.levels[i].width, 1 / this.levels[i].height);
      u.gain.value = 1;
      this.pass(this.up, this.levels[i - 1]);
    }
    this.renderer.autoClear = autoClear;
  }

  dispose() {
    this.main.depthTexture?.dispose();
    for (const target of [this.main, ...this.levels, this.shadeA, this.shadeB]) target.dispose();
    for (const shader of [this.down, this.up, this.occlusion, this.soften, this.finish]) shader.dispose();
    this.quad.dispose();
  }
}
