/**
 * Takes the grain out of a ray-traced picture.
 *
 * Every pixel is averaged with others around it that lie on the same surface
 * and whose light is about the same, given how uncertain it still is
 * (Dammertz and others, "Edge-Avoiding À-Trous Wavelet Transform", 2010, with
 * the variance of Schied and others, 2017). Light is averaged without the color
 * of the surface, so textures stay as sharp as they were. The more samples a
 * picture has, the less there is to average, and in the end it is what was
 * traced and nothing else.
 */
import { GLSL3, HalfFloatType, NearestFilter, NoBlending, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, LinearFilter, type Texture, type WebGLRenderer } from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { TraceView } from "../trace/room";

/** Rounds of averaging; each reaches twice as far as the one before. */
const PASSES = 5;

const VERTEX = `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const COMMON = `precision highp float;
precision highp sampler2D;
uniform sampler2D tFacing;
uniform ivec2 size;
// Direction through the bottom left of the picture, and the steps for each pixel.
uniform vec3 corner, right, up;
// For plans: the one direction all rays go.
uniform vec3 flatWay;
uniform float isFlat;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 placeOf(ivec2 at, float away) {
  vec3 way = corner + right * (float(at.x) + 0.5) + up * (float(at.y) + 0.5);
  return isFlat > 0.5 ? way + flatWay * away : normalize(way) * away;
}
// How likely two pixels show the same surface, from 0 to 1.
float together(vec4 here, vec3 place, vec4 there, ivec2 at, float reach) {
  float a = dot(here.xyz, here.xyz), b = dot(there.xyz, there.xyz);
  if (a < 1e-4 || b < 1e-4) return a < 1e-4 && b < 1e-4 ? 1.0 : 0.0;
  float along = dot(here.xyz, there.xyz) / sqrt(a * b);
  if (along <= 0.0) return 0.0;
  float off = abs(dot(placeOf(at, there.w) - place, here.xyz)) / sqrt(a);
  return pow(along, 64.0) * exp(-off / reach);
}`;

/** Splits light from color. After few samples, how uncertain a pixel is shows best in how much it differs from its neighbours. */
const PREPARE = `${COMMON}
uniform sampler2D tMatt, tShine, tColor;
uniform float pixel;
layout(location = 0) out vec4 outMatt;
layout(location = 1) out vec4 outShine;
const float DARK = 0.02;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 color = texelFetch(tColor, at, 0);
  vec4 matt = texelFetch(tMatt, at, 0);
  vec4 shine = texelFetch(tShine, at, 0);
  matt.rgb /= color.rgb + DARK;
  if (color.a < 7.5) {
    vec4 here = texelFetch(tFacing, at, 0);
    vec3 place = placeOf(at, here.w);
    float reach = 3.0 * pixel * (isFlat > 0.5 ? 1.0 : here.w) + 1e-4;
    vec2 sum = vec2(0.0), squares = vec2(0.0);
    float total = 0.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      ivec2 other = clamp(at + ivec2(x, y), ivec2(0), size - 1);
      float w = together(here, place, texelFetch(tFacing, other, 0), other, reach);
      vec2 light = vec2(dot(texelFetch(tMatt, other, 0).rgb / (texelFetch(tColor, other, 0).rgb + DARK), LUMA), dot(texelFetch(tShine, other, 0).rgb, LUMA));
      sum += light * w;
      squares += light * light * w;
      total += w;
    }
    vec2 spread = sqrt(max(squares / total - sum * sum / (total * total), 0.0) / (color.a < 1.5 ? 1.0 : color.a));
    matt.a = max(matt.a, spread.x);
    shine.a = max(shine.a, spread.y);
  }
  // The sun in metal is brighter than the half floats of the next steps can hold: one such pixel would spread as black.
  outMatt = clamp(vec4(matt.rgb, matt.a), 0.0, 3e4);
  outShine = clamp(vec4(shine.rgb, shine.a), 0.0, 3e4);
}`;

const AVERAGE = `${COMMON}
uniform sampler2D tMatt, tShine;
uniform int stride;
uniform float pixel;
layout(location = 0) out vec4 outMatt;
layout(location = 1) out vec4 outShine;
// How much light may differ, in times its uncertainty.
const vec2 TOLERANCE = vec2(4.0, 2.0);
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 here = texelFetch(tFacing, at, 0);
  vec3 place = placeOf(at, here.w);
  float reach = 1.5 * pixel * (isFlat > 0.5 ? 1.0 : here.w) * float(stride) + 1e-4;
  vec4 matt = texelFetch(tMatt, at, 0), shine = texelFetch(tShine, at, 0);
  // Its uncertainty is uncertain too: ask the neighbours.
  vec2 spread = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 other = clamp(at + ivec2(x, y), ivec2(0), size - 1);
    vec2 s = vec2(texelFetch(tMatt, other, 0).a, texelFetch(tShine, other, 0).a);
    spread += s * s * (x == 0 ? 0.5 : 0.25) * (y == 0 ? 0.5 : 0.25);
  }
  vec2 narrow = 1.0 / (TOLERANCE * sqrt(spread) + 1e-3);
  vec2 light = vec2(dot(matt.rgb, LUMA), dot(shine.rgb, LUMA));
  const float KERNEL[3] = float[3](0.375, 0.25, 0.0625);
  vec2 total = vec2(KERNEL[0] * KERNEL[0]);
  vec3 sumMatt = matt.rgb * total.x, sumShine = shine.rgb * total.y;
  vec2 squares = vec2(matt.a * matt.a, shine.a * shine.a) * total * total;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 other = at + ivec2(x, y) * stride;
    if ((x == 0 && y == 0) || any(lessThan(other, ivec2(0))) || any(greaterThanEqual(other, size))) continue;
    float w = KERNEL[abs(x)] * KERNEL[abs(y)] * together(here, place, texelFetch(tFacing, other, 0), other, reach);
    if (w < 1e-5) continue;
    vec4 m = texelFetch(tMatt, other, 0), s = texelFetch(tShine, other, 0);
    vec2 both = w * exp(-abs(vec2(dot(m.rgb, LUMA), dot(s.rgb, LUMA)) - light) * narrow);
    sumMatt += m.rgb * both.x;
    sumShine += s.rgb * both.y;
    squares += vec2(m.a * m.a, s.a * s.a) * both * both;
    total += both;
  }
  outMatt = vec4(sumMatt / total.x, sqrt(squares.x) / total.x);
  outShine = vec4(sumShine / total.y, sqrt(squares.y) / total.y);
}`;

const JOIN = `precision highp float;
precision highp sampler2D;
uniform sampler2D tMatt, tShine, tColor;
uniform ivec2 offset;
out vec4 picture;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy) - offset;
  picture = vec4(texelFetch(tMatt, at, 0).rgb * (texelFetch(tColor, at, 0).rgb + 0.02) + texelFetch(tShine, at, 0).rgb, 1.0);
}`;

/** The four layers of a `TraceFilm` on the graphics card. */
export type FilmLayers = { matt: Texture; shine: Texture; color: Texture; facing: Texture };

/** Where the finished picture goes: a target, and the place in it for the bottom left. */
export type DenoiseTarget = { target: WebGLRenderTarget; x: number; y: number; width: number; height: number; fromX: number; fromY: number };

export class Denoiser {
  private a: WebGLRenderTarget;
  private b: WebGLRenderTarget;
  private readonly quad = new FullScreenQuad();
  private readonly view = {
    tFacing: { value: null as Texture | null },
    size: { value: new Vector2() },
    corner: { value: new Vector3() },
    right: { value: new Vector3() },
    up: { value: new Vector3() },
    flatWay: { value: new Vector3() },
    isFlat: { value: 0 },
    pixel: { value: 0 },
  };
  private readonly prepare: ShaderMaterial;
  private readonly average: ShaderMaterial;
  private readonly join: ShaderMaterial;

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly width: number,
    readonly height: number,
  ) {
    const options = { count: 2, type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter } as const;
    this.a = new WebGLRenderTarget(width, height, options);
    this.b = new WebGLRenderTarget(width, height, options);
    const shader = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"]) =>
      new ShaderMaterial({ glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
    this.prepare = shader(PREPARE, { ...this.view, tMatt: { value: null }, tShine: { value: null }, tColor: { value: null } });
    this.average = shader(AVERAGE, { ...this.view, tMatt: { value: null }, tShine: { value: null }, stride: { value: 1 } });
    this.join = shader(JOIN, { tMatt: { value: null }, tShine: { value: null }, tColor: { value: null }, offset: { value: new Vector2() } });
  }

  private pass(material: ShaderMaterial, target: WebGLRenderTarget) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  /** Cleans the film of a view and draws it, or a part of it, into a target. */
  run(film: FilmLayers, view: TraceView, { target, x, y, width, height, fromX, fromY }: DenoiseTarget) {
    const { renderer, view: u, prepare, average, join } = this;
    u.tFacing.value = film.facing;
    u.size.value.set(view.width, view.height);
    u.right.value.fromArray(view.right);
    u.up.value.fromArray(view.down).negate();
    u.corner.value.fromArray(view.corner).addScaledVector(u.up.value, -view.height);
    u.isFlat.value = view.flat ? 1 : 0;
    if (view.flat) u.flatWay.value.fromArray(view.flat);
    u.pixel.value = Math.hypot(...view.right);

    const { autoClear } = renderer;
    renderer.autoClear = false;
    prepare.uniforms.tMatt.value = film.matt;
    prepare.uniforms.tShine.value = film.shine;
    prepare.uniforms.tColor.value = film.color;
    this.pass(prepare, this.a);
    let [from, to] = [this.a, this.b];
    for (let i = 0; i < PASSES; i += 1) {
      average.uniforms.tMatt.value = from.textures[0];
      average.uniforms.tShine.value = from.textures[1];
      average.uniforms.stride.value = 1 << i;
      this.pass(average, to);
      [from, to] = [to, from];
    }
    join.uniforms.tMatt.value = from.textures[0];
    join.uniforms.tShine.value = from.textures[1];
    join.uniforms.tColor.value = film.color;
    join.uniforms.offset.value.set(x - fromX, y - fromY);
    target.viewport.set(x, y, width, height);
    target.scissor.set(x, y, width, height);
    target.scissorTest = true;
    this.pass(join, target);
    target.viewport.set(0, 0, target.width, target.height);
    target.scissor.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.a.dispose();
    this.b.dispose();
    for (const material of [this.prepare, this.average, this.join]) material.dispose();
    this.quad.dispose();
  }
}

/** A target for finished pictures before the tone curve. */
export const pictureTarget = (width: number, height: number) =>
  new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
