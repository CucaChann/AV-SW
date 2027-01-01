/** Levels, colors and lamp sizes that the 3D file and the light list share. */
import type { Mesh } from "three";
import type { FixtureVisual } from "../engine/fixtureMeshes";
import { isFire, type RunVisual } from "../engine/linearMeshes";
import { daylightOf } from "../daylight/daylight";
import {
  automaticWhiteBalance,
  layerCct,
  layerMix,
  type LayerInfo,
  type LightPlan,
  type PlacedFixture,
  type PlacedRun,
} from "../light/assemble";
import type { LayerMix } from "../light/solver";
import type { HideGroup } from "../engine/cutaway";
import { glowsEvenly } from "../catalog/forms";
import type { LightingScene, Room, StudioDocument, Vec3 } from "../model/types";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import type { Rgb } from "../photometry/color";
import { wallBehind } from "../scene/frames";

/** One lighting scene, worked out for every layer of the plan. */
export type SceneLighting = {
  whiteBalanceK: number;
  /** Output (0 to 1), tint (luminance 1) and color temperature of a layer. */
  layer(index: number): { level: number; color: Rgb; cctK: number };
};

/**
 * What the light of every layer adds up to on the room's surfaces, bounces and
 * wall colors included. The engine works it out once it has solved the room.
 */
export type SurfaceLight = Map<number, Rgb>;

export function sceneLighting(document: StudioDocument, plan: LightPlan, scene: LightingScene, averages?: SurfaceLight): SceneLighting {
  const { whiteBalanceK } = document.view;
  const daylight = daylightOf(document, scene);
  const balance = whiteBalanceK ?? automaticWhiteBalance(plan.layers, scene, daylight, averages);
  const mix: Map<number, LayerMix> = layerMix(plan.layers, scene, daylight, balance);
  const infos = new Map<number, LayerInfo>(plan.layers.map((info) => [info.index, info]));
  return {
    whiteBalanceK: balance,
    layer(index) {
      const info = infos.get(index);
      const { level, color } = mix.get(index) ?? { level: 0, color: [1, 1, 1] };
      return { level, color, cctK: info ? layerCct(info, scene, daylight) : balance };
    },
  };
}

/** Splits a tint into a color no brighter than 1 and the rest as a plain multiplier, as glTF wants. */
export function normalizedColor(color: Rgb): { color: Rgb; gain: number } {
  const gain = Math.max(...color, 1e-6);
  return { color: [color[0] / gain, color[1] / gain, color[2] / gain], gain };
}

/** Lumens of a run at full output. */
export const runLumens = (run: PlacedRun) => run.product.lumensPerMeter * run.litLength;

/** True when light spreads as it does from plain frosted glass, which every program knows without a file. */
export function isDiffuse({ cPlanes, gammaSteps, cdPerLumen }: DistributionTable) {
  if (cPlanes !== 1) return false;
  for (let g = 0; g <= gammaSteps; g += 1) {
    const frosted = Math.max(0, Math.cos((g / gammaSteps) * Math.PI)) / Math.PI;
    if (Math.abs(cdPerLumen[g] - frosted) > 0.005) return false;
  }
  return true;
}

/** How much brighter a shade is next to its bulb than on average; 1 for even lenses. */
export function glowPeak(lens: Pick<Mesh, "geometry">) {
  const color = lens.geometry.getAttribute("color");
  let peak = 0;
  for (let i = 0; i < (color?.count ?? 0); i += 1) peak = Math.max(peak, color.getX(i));
  return peak || 1;
}

/** An up-and-down light has a lens at each end, and the lens area is that of one. */
const lensesOf = ({ option }: PlacedFixture["product"]) => (option.form === "wall-up-down" ? 2 : 1);

/**
 * Brightness of a glowing part at full output, cd/m2, where it is brightest. A
 * lens spreads its lumens over pi times its area. A shade also lets light out
 * at the top and bottom, so its fabric is judged by what it sends sideways.
 */
export function lensLuminance({ product }: PlacedFixture, { lens, lensArea }: Pick<FixtureVisual, "lens" | "lensArea">) {
  if (!lens || !(lensArea > 0)) return 0;
  const average =
    product.option.distribution === "shade"
      ? (product.lumens * sampleTable(product.table, Math.PI / 2, 0) * Math.PI) / lensArea
      : product.lumens / lensesOf(product) / (Math.PI * lensArea);
  return average * glowPeak(lens);
}

/** Brightness of a glowing tube at full output where it is brightest, cd/m2; null for linear light with a lens, and for fire. */
export function tubeLuminance(placed: PlacedRun, { lens, glowWidth }: Pick<RunVisual, "lens" | "glowWidth">): number | null {
  if (!glowWidth || isFire(placed)) return null;
  return (runLumens(placed) / (Math.PI * glowWidth * placed.litLength)) * glowPeak(lens);
}

/** The same for a pendant that is a tube, and for a ring in the ceiling. With an IES file they shine as the file says, from lamps. */
export const evenLuminance = (placed: PlacedFixture, visual: Pick<FixtureVisual, "lens" | "lensArea">): number | null =>
  glowsEvenly(placed.product.option) && !placed.product.measured && placed.product.lumens > 0 ? lensLuminance(placed, visual) : null;

/**
 * Where the lamps of a fixture go that stand in for its light, each with the
 * same share of it: one in its middle, or some along a bar or around a ring.
 */
export function lampPlaces({ position, ends, ring }: PlacedFixture, apart = 0.35): Vec3[] {
  if (ends) {
    const [from, to] = ends;
    const count = Math.max(1, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / apart));
    return Array.from({ length: count }, (_, i): Vec3 => {
      const t = (i + 0.5) / count;
      return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
    });
  }
  if (ring) {
    const [u, v] = ring;
    const count = Math.min(16, Math.max(6, Math.round((2 * Math.PI * Math.hypot(...u)) / apart)));
    return Array.from({ length: count }, (_, i): Vec3 => {
      const [c, s] = [Math.cos((i / count) * 2 * Math.PI), Math.sin((i / count) * 2 * Math.PI)];
      return [position[0] + u[0] * c + v[0] * s, position[1] + u[1] * c + v[1] * s, position[2] + u[2] * c + v[2] * s];
    });
  }
  return [position];
}

/** Room surface a fixture is hidden with when the camera looks in from outside. */
export function hiddenWith({ fixture }: PlacedFixture, room: Room): HideGroup | undefined {
  if (fixture.mount === "ceiling") return "ceiling";
  return (fixture.mount === "wall" && wallBehind(room, fixture.position, fixture.normal)) || undefined;
}
