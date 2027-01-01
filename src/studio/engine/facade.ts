/** How bright the outer walls of a home are at a moment, for the view from one of its rooms to another. */
import { MeshStandardMaterial } from "three";
import type { Daylight } from "../daylight/daylight";
import { BANDS } from "../daylight/sky";
import type { Rgb } from "../photometry/color";
import { placeOn, seesSun, type Facade } from "../scene/facade";
import { headingOf } from "../scene/frames";
import { outdoorTones } from "./outdoors";

/** Share of light that plaster gives back, and bronze on doors and the edge of the roof. */
const PLASTER: Rgb = [0.62, 0.59, 0.54];
const BRONZE: Rgb = [0.06, 0.055, 0.05];
/** Inside an opening less of the sky is to be seen. */
const IN_REVEAL = 0.6;
/** What hides the sky from a wall is another one, about this bright against the sky. */
const WALL_FOR_SKY = 0.45;
/** The edge of a shadow is the average of this many places each way, over this distance from a corner, metres. */
const PLACES = [-0.75, -0.25, 0.25, 0.75];
const AROUND = 0.075;

/** Shows the color of every corner as it is, whatever lights the room. */
export function tonedMaterial(brightness: number) {
  const material = new MeshStandardMaterial({ color: "black", roughness: 1, envMapIntensity: 0, emissive: "white", emissiveIntensity: brightness, vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= vColor.rgb;");
  };
  return material;
}

/** Red, green and blue for every corner, as shares of white in the picture outdoors. */
export function facadeTones({ positions, parts, open }: Facade, { sky, onGlass }: Daylight): Float32Array {
  const { beam } = sky;
  const toneOf = outdoorTones(sky);
  const tones = new Float32Array(positions.length);
  let corner = 0;
  for (const part of parts) {
    const { face, kind, to } = part;
    const { normal, length } = face;
    const bands = onGlass(Math.round(headingOf([normal[0], 0, normal[1]])) % 360);
    const skylight = [0, 1, 2].map((k) => BANDS.reduce((sum, band) => sum + bands[band].lux * bands[band].color[k], 0) * (kind === "reveal" ? IN_REVEAL : 1));
    const facing = beam && kind !== "reveal" ? Math.max(0, beam.toward[0] * normal[0] + beam.toward[2] * normal[1]) : 0;
    const sunlight = [0, 1, 2].map((k) => (beam ? beam.lux * beam.color[k] * facing : 0));
    for (; corner < to; corner += 1) {
      const [along, height] = placeOn(face, positions, corner);
      const isLit = (u: number, v: number) => seesSun(part, Math.min(length - 0.01, Math.max(0.01, along + u * AROUND)), height + v * AROUND, beam!.toward);
      let share = 0;
      if (facing > 0) {
        const [first, ...others] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => isLit(u, v));
        if (others.every((lit) => lit === first)) share = first ? 1 : 0;
        else share = PLACES.reduce((sum, u) => sum + PLACES.filter((v) => isLit(u, v)).length, 0) / PLACES.length ** 2;
      }
      const around = open[corner] + (1 - open[corner]) * WALL_FOR_SKY;
      tones.set(toneOf(kind === "trim" ? BRONZE : PLASTER, skylight.map((lux, k) => lux * around + sunlight[k] * share) as Rgb), corner * 3);
    }
  }
  return tones;
}

const NO_TONES: Float32Array = new Float32Array(0);

/** The outer walls in the light of the moment, and in that of the one before while the view outside goes over from one to the other. */
export class FacadeLook {
  private shape: Facade | null = null;
  private daylight: Daylight | null = null;
  private tones = NO_TONES;
  private before = NO_TONES;

  private tonesNow() {
    return this.shape && this.daylight ? facadeTones(this.shape, this.daylight) : NO_TONES;
  }

  build(shape: Facade | null) {
    this.shape = shape;
    this.tones = this.before = this.tonesNow();
  }

  /** With `smooth` the last look is kept, to go over from. */
  show(daylight: Daylight, smooth: boolean) {
    const first = this.daylight === null;
    this.daylight = daylight;
    const last = this.tones;
    this.tones = this.tonesNow();
    this.before = smooth && !first ? last : this.tones;
  }

  /** Puts the brightness of every corner into `out`, with this much for white now and for white before. */
  paint(out: Float32Array, white: number, whiteBefore: number) {
    const { tones, before } = this;
    for (let i = 0; i < tones.length; i += 1) out[i] = tones[i] * white + before[i] * whiteBefore;
  }
}
