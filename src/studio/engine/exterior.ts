/** What shows through the windows: a soft, out-of-focus garden under the sky of the moment, and the outer walls of the home itself. */
import { BackSide, CircleGeometry, DataTexture, LinearFilter, Mesh, MeshBasicMaterial, RGBAFormat, ShaderMaterial, SphereGeometry, SRGBColorSpace } from "three";
import type { Daylight } from "../daylight/daylight";
import type { Sky } from "../daylight/sky";
import type { Rgb } from "../photometry/color";
import type { Facade } from "../scene/facade";
import type { TraceOutside } from "../trace/room";
import { traceTexture } from "../trace/textures";
import { FacadeLook } from "./facade";
import { createGarden, DEGREE, GARDEN_WIDTH, HORIZON, type GardenMaps } from "./garden";
import { columnAt, composeOutdoors, type OutdoorPicture } from "./outdoors";

/** The picture is wrapped around a sphere of this radius, its middle this high, metres. */
const RADIUS = 60;
const MIDDLE = 1.5;
/** Half of the sun's width, degrees, a little more than it is: it dazzles. The moon looks bigger than it is, too. */
const SUN_RADIUS = 0.32;
const MOON_RADIUS = 0.45;
/** How much brighter than white they are shown. Lens glare does the rest. */
const SUN_SHOWN = 24;
const MOON_SHOWN = 5;

/**
 * How bright white outside is shown against a white wall at normal exposure. As
 * in a blended interior photo, outdoors is balanced against the room: what is a
 * thousand times brighter is shown three times as bright, and what is ten times
 * darker half as bright.
 */
const BRIGHT_BALANCE = 0.21;
const DARK_BALANCE = 0.32;
const EQUAL = 1.08;

let garden: GardenMaps | null = null;

/** Brightness of white in a picture of outdoors, cd/m2, as shown next to a room at an exposure. */
function brightnessOf(picture: OutdoorPicture | null, exposure: number) {
  const real = Math.max(1e-9, (picture?.white ?? 1) * Math.max(exposure, 1e-9)) / 0.45;
  return (EQUAL * real ** (real > 1 ? BRIGHT_BALANCE : DARK_BALANCE) * 0.45) / Math.max(exposure, 1e-6);
}

export class ExteriorView {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly sun: Mesh<CircleGeometry, MeshBasicMaterial>;
  private readonly uniforms = {
    uNow: { value: null as DataTexture | null },
    uBefore: { value: null as DataTexture | null },
    /** How bright white is in each of them, and how far the change from one to the other has got. */
    uWhite: { value: 1 },
    uWhiteBefore: { value: 1 },
    uShare: { value: 1 },
  };
  private daylight: Daylight | null = null;
  private picture: OutdoorPicture | null = null;
  private before: OutdoorPicture | null = null;
  private outside: TraceOutside | null = null;
  private readonly facade = new FacadeLook();

  constructor() {
    garden ??= createGarden();
    this.mesh = new Mesh(
      new SphereGeometry(RADIUS, 48, 24),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
        fragmentShader: `
varying vec2 vUv;
uniform sampler2D uNow;
uniform sampler2D uBefore;
uniform float uWhite;
uniform float uWhiteBefore;
uniform float uShare;
void main() {
  vec3 seen = texture2D(uNow, vUv).rgb * uWhite;
  if (uShare < 1.0) seen = mix(texture2D(uBefore, vUv).rgb * uWhiteBefore, seen, uShare);
  gl_FragColor = vec4(seen, 1.0);
}`,
      }),
    );
    this.mesh.name = "exterior";
    this.mesh.renderOrder = -10;
    this.mesh.position.y = MIDDLE;
    this.sun = new Mesh(new CircleGeometry(RADIUS * 0.98 * Math.tan(Math.PI / 180), 32), new MeshBasicMaterial({ depthWrite: false }));
    this.sun.name = "sun";
    this.sun.renderOrder = -9;
    this.sun.visible = false;
    this.mesh.add(this.sun);
  }

  /**
   * `quick` makes a coarser picture for while the time is being changed; call again
   * without it when that has settled. With `smooth` the old view stays until `fade` takes it away.
   */
  set(daylight: Daylight, { quick = false, smooth = false } = {}) {
    const { uniforms } = this;
    const { sky } = daylight;
    if (this.daylight === daylight && (quick || this.picture?.width === GARDEN_WIDTH)) return;
    const sharper = this.daylight === daylight;
    this.daylight = daylight;
    this.outside = null;
    if (smooth && this.picture) {
      uniforms.uBefore.value?.dispose();
      uniforms.uBefore.value = uniforms.uNow.value;
      uniforms.uNow.value = null;
      uniforms.uShare.value = 0;
      this.before = this.picture;
    } else if (!sharper) {
      uniforms.uShare.value = 1;
    }
    if (!sharper) this.facade.show(daylight, smooth);
    this.picture = composeOutdoors(garden!, sky, quick ? 4 : 1);
    const { width, height, pixels } = this.picture;
    const old = uniforms.uNow.value;
    if (old && old.image.width === width) {
      old.image.data = pixels;
      old.needsUpdate = true;
    } else {
      old?.dispose();
      const texture = new DataTexture(pixels, width, height, RGBAFormat);
      texture.colorSpace = SRGBColorSpace;
      texture.magFilter = LinearFilter;
      texture.minFilter = LinearFilter;
      texture.needsUpdate = true;
      uniforms.uNow.value = texture;
    }
    this.placeSun(sky);
  }

  /** How far the change to the latest sky has got, 0 to 1. */
  fade(share: number) {
    const { uniforms } = this;
    uniforms.uShare.value = share;
    if (share < 1 || !uniforms.uBefore.value) return;
    uniforms.uBefore.value.dispose();
    uniforms.uBefore.value = null;
    this.before = null;
  }

  /** The outer walls that the windows of the home look at. */
  setFacade(shape: Facade | null) {
    this.facade.build(shape);
  }

  /** Puts the brightness of every corner of them, cd/m2, as shown next to a room at this exposure, into `out`, times `scale`. */
  paintFacade(out: Float32Array, exposure: number, scale: number) {
    const share = this.uniforms.uShare.value;
    this.facade.paint(out, this.brightness(exposure) * share * scale, brightnessOf(this.before, exposure) * (1 - share) * scale);
  }

  /** The sun as a disc of its own, or else the moon: they are far brighter than a picture can be. */
  private placeSun({ beam, moon, cover }: Sky) {
    this.sun.visible = false;
    const toward = beam && !beam.moon ? beam.toward : moon;
    if (!toward || cover === 1 || toward[1] < 0) return;
    // Not in front of the trees.
    const heading = (Math.atan2(toward[0], -toward[2]) * 180) / Math.PI;
    const x = Math.floor(columnAt(heading, GARDEN_WIDTH)) % GARDEN_WIDTH;
    const y = Math.max(0, Math.round(HORIZON - ((Math.asin(toward[1]) * 180) / Math.PI) * DEGREE));
    if (garden!.sky[(y * GARDEN_WIDTH + x) * 4 + 3] > 100) return;
    this.sun.position.set(...toward).multiplyScalar(RADIUS * 0.98);
    this.sun.lookAt(0, MIDDLE, 0);
    this.sun.scale.setScalar(toward === moon ? MOON_RADIUS : SUN_RADIUS);
    this.sun.visible = true;
  }

  /** Brightness of white in the picture, cd/m2, as shown next to a room at this exposure. */
  brightness(exposure: number) {
    return brightnessOf(this.picture, exposure);
  }

  setExposure(exposure: number) {
    const { uniforms } = this;
    const white = this.brightness(exposure);
    uniforms.uWhite.value = white;
    uniforms.uWhiteBefore.value = brightnessOf(this.before, exposure);
    const { beam, moon } = this.daylight?.sky ?? {};
    if (beam && !beam.moon) this.sun.material.color.setRGB(...beam.color).multiplyScalar(white * SUN_SHOWN * uniforms.uShare.value);
    else if (moon) this.sun.material.color.setRGB(1, 0.98, 0.9).multiplyScalar(white * MOON_SHOWN * uniforms.uShare.value);
  }

  /** The same picture for the ray tracer. */
  surroundings(): TraceOutside | null {
    const { picture } = this;
    if (!picture) return null;
    this.outside ??= { picture: traceTexture(picture.pixels, picture.width, picture.height), radius: RADIUS, height: MIDDLE };
    return this.outside;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.uniforms.uNow.value?.dispose();
    this.uniforms.uBefore.value?.dispose();
    this.sun.geometry.dispose();
    this.sun.material.dispose();
  }
}

/** The view as a picture file's canvas, first row at the top, with what its white stands for (cd/m2) and its average color. */
export function outdoorCanvas(sky: Sky): { canvas: HTMLCanvasElement; white: number; average: Rgb } | null {
  garden ??= createGarden();
  const { width, height, pixels, white } = composeOutdoors(garden, sky);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;
  canvas.width = width;
  canvas.height = height;
  const turned = new ImageData(width, height);
  const row = width * 4;
  for (let y = 0; y < height; y += 1) turned.data.set(pixels.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  context.putImageData(turned, 0, 0);
  const sum: Rgb = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 64) for (let k = 0; k < 3; k += 1) sum[k] += (pixels[i + k] / 255) ** 2.2 / (pixels.length / 64);
  return { canvas, white, average: sum };
}
