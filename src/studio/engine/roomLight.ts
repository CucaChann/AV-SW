/**
 * The light on everything that is drawn: puts what the solver found on the meshes, and tells how bright the rooms are.
 *
 * To a camera in a room, that room is what counts, with those it is open to: lamps behind closed walls don't change
 * its picture. From outside all rooms count.
 */
import type { BufferAttribute } from "three";
import type { SunLight } from "../light/lights";
import type { LayerMix, LightField } from "../light/solver";
import type { SolverMesh, Surfaces } from "../light/surfaces";
import type { Vec3 } from "../model/types";
import { luminanceOf, type Rgb } from "../photometry/color";
import { SunlitAreas, sunRelief } from "./exposure";
import { averageOf, closestSamples } from "./nearby";

export type Lit = {
  id: string;
  solver: Pick<SolverMesh, "reflectance">;
  light: BufferAttribute;
  toward: BufferAttribute;
  /** The part of the light that comes straight from the sun. */
  sun: BufferAttribute;
};

/** The ids of the rooms that a camera sees, or null for all of them, from outside. */
export type Seen = ReadonlySet<string> | null;

/** Sums over the surfaces of a room: square meters, lux, and the square root of luminance. */
type Sums = { area: number; lux: number; roots: number; sunlit: SunlitAreas };

/** How bright rooms are: average lux on their surfaces, the luminance to expose a picture for, and the stops to take off that for sun on the floor. */
export type Brightness = { lux: number; luminance: number; sunStops: number };

/** What new pieces get of the average light until their own is known. */
const LENT = 0.6;
/** Lux on everything before there is any light to go by. */
const FIRST_LUX = 20;

const valuesOf = ({ array }: BufferAttribute) => array as Float32Array;

export class RoomLight<Mesh extends Lit> {
  private field: LightField | null = null;
  private surfaces: Surfaces | null = null;
  /** What the light was calculated for, and the room of each. */
  private meshes: Mesh[] = [];
  private spaces: string[] = [];
  private byId = new Map<string, Mesh>();
  private lux = new Float32Array(0);
  private toward = new Float32Array(0);
  /** In shares of the sun's full light, which the shader knows in color. */
  private sunlight = new Float32Array(0);
  private sums = new Map<string, Sums>();
  /** Surface points that a lamp or a shade gets its light from, by the id of its light. */
  private near = new Map<string, { at: string; points: Uint32Array }>();

  /** Goes over to a new calculation. `spaceOf` tells which room a mesh is in. */
  adopt(surfaces: Surfaces, field: LightField, meshes: Mesh[], spaceOf: (mesh: Mesh) => string) {
    this.surfaces = surfaces;
    this.field = field;
    this.meshes = meshes;
    this.spaces = meshes.map(spaceOf);
    this.byId = new Map(meshes.map((mesh) => [mesh.id, mesh]));
    this.lux = new Float32Array(surfaces.sampleCount * 3);
    this.toward = new Float32Array(surfaces.sampleCount * 3);
    this.sunlight = new Float32Array(surfaces.sampleCount);
    this.near.clear();
  }

  /** What stands in the way of light, once that is known. */
  get walls() {
    return this.surfaces?.bvh ?? null;
  }

  knows(layer: number) {
    return this.field?.layer(layer) != null;
  }

  /** Lights everything with a mix of layers. What came or moved after the calculation borrows its light. */
  compose(mix: Map<number, LayerMix>, sun: { sun: SunLight; mix: LayerMix } | null, meshes: Mesh[]) {
    const { field, surfaces, lux, toward, sunlight } = this;
    if (!field || !surfaces) return;
    field.compose(mix, lux, toward);
    sunlight.fill(0);
    const straight = sun && field.layer(sun.sun.layer);
    straight?.index.forEach((i, k) => {
      sunlight[i] = straight.direct[k] / sun!.sun.output;
    });
    this.sums = new Map(this.spaces.map((space) => [space, { area: 0, lux: 0, roots: 0, sunlit: new SunlitAreas() }]));
    this.meshes.forEach((mesh, index) => {
      const offset = surfaces.meshOffset[index];
      if (offset < 0) return;
      const end = offset + mesh.light.count;
      valuesOf(mesh.light).set(lux.subarray(offset * 3, end * 3));
      valuesOf(mesh.toward).set(toward.subarray(offset * 3, end * 3));
      valuesOf(mesh.sun).set(sunlight.subarray(offset, end));
      changed(mesh);
      this.add(this.sums.get(this.spaces[index])!, luminanceOf(mesh.solver.reflectance) / Math.PI, offset, end, sun ? sun.sun.output * sun.mix.level : 0);
    });
    const solved = new Set(this.meshes);
    for (const mesh of meshes) if (!solved.has(mesh)) this.lend(mesh, this.byId.get(mesh.id));
  }

  /** `white` is the luminance that a surface gets from one lux. */
  private add(sums: Sums, white: number, from: number, to: number, sunLux: number) {
    const { lux, sunlight } = this;
    const { area } = this.surfaces!;
    for (let i = from; i < to; i += 1) {
      const value = luminance(lux, i);
      sums.area += area[i];
      sums.lux += value * area[i];
      // Average of square roots: a few bright scallops don't darken the picture.
      sums.roots += Math.sqrt(value * white) * area[i];
      if (sunlight[i] > 0) sums.sunlit.add(area[i], sunlight[i] * sunLux * white);
    }
  }

  /** Something plausible for a mesh until the solver answers: the light it had before, or the average. */
  lend(mesh: Mesh, before: Mesh | undefined) {
    if (before && before.light.count === mesh.light.count) {
      for (const name of ["light", "toward", "sun"] as const) valuesOf(mesh[name]).set(valuesOf(before[name]));
    } else {
      const lux = valuesOf(mesh.light);
      const mean = this.brightness(null);
      const average = before && before.light.count > 0 ? averageOf(valuesOf(before.light), Uint32Array.from({ length: before.light.count }, (_, i) => i)) : Array(3).fill(mean ? mean.lux * LENT : FIRST_LUX);
      for (let i = 0; i < lux.length; i += 1) lux[i] = average[i % 3];
    }
    changed(mesh);
  }

  /** Null while nothing is known about these rooms. */
  brightness(rooms: Seen): Brightness | null {
    const sums = [...this.sums].flatMap(([space, one]) => (rooms === null || rooms.has(space) ? [one] : []));
    const area = total(sums, (one) => one.area);
    if (area === 0) return null;
    // From outside the brightest rooms count most, or the only one that is lit in a dark home would burn out.
    const roots = rooms ? total(sums, (one) => one.roots) / area : total(sums, (one) => one.roots ** 2 / Math.max(1e-9, one.area)) / Math.max(1e-9, total(sums, (one) => one.roots));
    const sunlit = new SunlitAreas();
    for (const one of sums) sunlit.join(one.sunlit);
    return { lux: total(sums, (one) => one.lux) / area, luminance: roots ** 2, sunStops: sunRelief(sunlit, roots ** 2, area) };
  }

  /** What each layer adds to the light in these rooms at full output, for the white balance. */
  averages(rooms: Seen): Map<number, Rgb> {
    const { field, surfaces } = this;
    if (!field || !surfaces) return new Map();
    const weights = new Float32Array(surfaces.sampleCount);
    let sum = 0;
    this.meshes.forEach(({ light, solver }, index) => {
      const offset = surfaces.meshOffset[index];
      if (offset < 0 || (rooms && !rooms.has(this.spaces[index]))) return;
      const white = Math.sqrt(luminanceOf(solver.reflectance));
      for (let i = offset; i < offset + light.count; i += 1) {
        weights[i] = surfaces.area[i] * white;
        sum += surfaces.area[i];
      }
    });
    for (let i = 0; i < weights.length; i += 1) weights[i] /= sum || 1;
    return field.averages(weights);
  }

  /** Light around a fixture, by the id of its light and the place it is at. */
  around(id: string, at: Vec3): Rgb {
    const key = at.join();
    let near = this.near.get(id);
    if (near?.at !== key) this.near.set(id, (near = { at: key, points: closestSamples(this.surfaces!.samples, at) }));
    return averageOf(this.lux, near.points);
  }
}

const total = <T>(items: T[], numberOf: (item: T) => number) => items.reduce((sum, item) => sum + numberOf(item), 0);

const luminance = (values: Float32Array, i: number) => 0.2126 * values[i * 3] + 0.7152 * values[i * 3 + 1] + 0.0722 * values[i * 3 + 2];

function changed({ light, toward, sun }: Lit) {
  light.needsUpdate = true;
  toward.needsUpdate = true;
  sun.needsUpdate = true;
}
