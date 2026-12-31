/** Averages many slightly different pictures into one clean photo: smooth edges and, with a wide lens opening, soft focus. */
import {
  AdditiveBlending,
  HalfFloatType,
  LinearFilter,
  NoBlending,
  ShaderMaterial,
  UnsignedByteType,
  WebGLRenderTarget,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

const VERTEX = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const ADD = `varying vec2 vUv;
uniform sampler2D tInput;
uniform float share;
void main() { gl_FragColor = vec4(texture2D(tInput, vUv).rgb * share, 1.0); }`;

/**
 * Turned upright for the canvas, with a trace of grain. It hides steps in
 * smooth walls, and a picture without any looks drawn: every camera has some,
 * most of it in the darker parts.
 */
const READ = `varying vec2 vUv;
uniform sampler2D tInput;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main() {
  vec3 color = texture2D(tInput, vec2(vUv.x, 1.0 - vUv.y)).rgb;
  vec2 at = gl_FragCoord.xy;
  // Close to a bell curve, with a deviation of 1.
  float grain = (hash(at) + hash(at + 71.7) + hash(at + 193.3) + hash(at + 311.1) - 2.0) * 1.7320508;
  float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(color + grain * mix(1.5, 0.4, smoothstep(0.1, 0.9, light)) / 255.0, 1.0);
}`;

/** Even spread of numbers between 0 and 1 in any order of use. */
export function halton(index: number, base: number) {
  let result = 0;
  let share = 1;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    share /= base;
    result += share * (i % base);
  }
  return result;
}

export type Shot = {
  /** Shift of the picture in pixels, right and down. */
  shift: [number, number];
  /** Position on the lens, metres right and up from its middle. */
  lens: [number, number];
};

/** Where to take each picture from: around the pixel, and around the lens opening. */
export function shotAt(index: number, lensRadius: number): Shot {
  const [a, b, c, d] = [2, 3, 5, 7].map((base) => halton(index + 1, base));
  const r = Math.sqrt(c) * lensRadius;
  const angle = d * Math.PI * 2;
  // Slightly wider than a pixel, which softens edges the way a real lens does.
  return { shift: [(a - 0.5) * 1.3, (b - 0.5) * 1.3], lens: [Math.cos(angle) * r, Math.sin(angle) * r] };
}

/** Frames one shot; `focus` is the distance that stays sharp. Returns a function that puts the camera back. */
export function frameShot(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number, { shift, lens }: Shot, focus: number) {
  const position = camera.position.clone();
  const { elements: m } = camera.matrixWorld;
  const { elements: p } = camera.projectionMatrix;
  let [x, y] = shift;
  if (lens[0] !== 0 || lens[1] !== 0) {
    camera.position.set(
      position.x + m[0] * lens[0] + m[4] * lens[1],
      position.y + m[1] * lens[0] + m[5] * lens[1],
      position.z + m[2] * lens[0] + m[6] * lens[1],
    );
    // Slide the picture back so whatever is in focus stays where it was.
    x -= ((lens[0] * p[0]) / focus) * (width / 2);
    y += ((lens[1] * p[5]) / focus) * (height / 2);
  }
  camera.setViewOffset(width, height, x, y, width, height);
  return () => {
    camera.clearViewOffset();
    camera.position.copy(position);
    camera.updateMatrixWorld();
  };
}

export class PhotoFilm {
  readonly frame: WebGLRenderTarget;
  private readonly sum: WebGLRenderTarget;
  private readonly quad = new FullScreenQuad();
  private readonly add: ShaderMaterial;
  private readonly read: ShaderMaterial;
  private started = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly width: number,
    readonly height: number,
  ) {
    const options = { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter } as const;
    this.frame = new WebGLRenderTarget(width, height, options);
    this.sum = new WebGLRenderTarget(width, height, options);
    const base = { vertexShader: VERTEX, depthTest: false, depthWrite: false };
    this.add = new ShaderMaterial({ ...base, fragmentShader: ADD, uniforms: { tInput: { value: null }, share: { value: 1 } }, blending: AdditiveBlending, premultipliedAlpha: true });
    this.read = new ShaderMaterial({ ...base, fragmentShader: READ, uniforms: { tInput: { value: null } }, blending: NoBlending });
  }

  private pass(shader: ShaderMaterial, input: Texture, target: WebGLRenderTarget) {
    const { renderer } = this;
    shader.uniforms.tInput.value = input;
    this.quad.material = shader;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  /** Adds what was just drawn into `frame`, as one of `count` pictures. */
  expose(count: number) {
    if (!this.started) {
      const alpha = this.renderer.getClearAlpha();
      this.renderer.setRenderTarget(this.sum);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      this.renderer.setClearAlpha(alpha);
      this.started = true;
    }
    this.add.uniforms.share.value = 1 / count;
    this.pass(this.add, this.frame.texture, this.sum);
  }

  async develop(): Promise<HTMLCanvasElement> {
    const { width, height, renderer } = this;
    const target = new WebGLRenderTarget(width, height, { type: UnsignedByteType, depthBuffer: false });
    try {
      this.pass(this.read, this.sum.texture, target);
      const pixels = new Uint8ClampedArray(width * height * 4);
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
      return canvas;
    } finally {
      target.dispose();
    }
  }

  dispose() {
    this.frame.dispose();
    this.sum.dispose();
    this.add.dispose();
    this.read.dispose();
    this.quad.dispose();
  }
}
