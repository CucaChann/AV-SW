/**
 * Follows light through a room, one ray at a time.
 *
 * The light solver already knows how much light arrives at every corner of
 * every surface, after all its bounces. What it can't show is what happens
 * between the corners: the shadow under a chair leg, light grazing a woven
 * fabric, the room mirrored in a polished floor. So every ray from the camera
 * gathers its light anew where it lands: from the lamps, the windows and the
 * sun with rays of their own, and from the rest of the room with a ray that
 * reads the solver's result where it ends.
 *
 * This runs millions of times a second. Functions leave their results in arrays
 * that are used again and again, because making new ones would take longer than
 * the calculations.
 */
import { TRANSLUCENCY } from "../light/lights";
import type { Rays } from "../rays/rays";
import { CLOUD_SIZE, CLOUD_TILE, cloudPicture, MICRO_KINDS, MICRO_MIDDLE, MICRO_SIZE, MICRO_STEP, MICRO_TILE, type MicroKind, microPicture } from "../scene/micro";
import { createBoxes } from "./boxes";
import { createGuide } from "./guide";
import { ALPHA, AT, COAT, COAT_ALPHA, createLampSet, DIFFUSE, G, GLOSS, highlight, LIT, N, P, THIN, V, type LampSet } from "./lamps";
import { KIND, TURNED_AWAY, UNLIT, type TraceLight, type TraceRoom, type TraceView } from "./room";
import { cosineDirection, facetNormal, hash, OUT, pair } from "./sampling";
import { FINE, LINEAR, PLAIN, readFine, readTexture, TEXEL, traceTexture, type TraceTexture } from "./textures";

/** Numbers kept of every pixel, added up over its samples, and their places. */
export const CHANNELS = 16;
export const FILM = {
  /** Light on matt surfaces times their color: red, green and blue. */
  matt: 0,
  /** Reflections, lenses and the outdoors. */
  shine: 3,
  /** Color of the matt surface. */
  color: 6,
  /** Direction the surface faces: x, y and z. */
  normal: 9,
  distance: 12,
  /** Brightness of the light on matt surfaces, its square, and the square for `shine`: they tell how uncertain a pixel still is. */
  light: 13,
  lightSquared: 14,
  shineSquared: 15,
} as const;

export type Tile = { x: number; y: number; width: number; height: number };

export type Tracer = {
  setLight(light: TraceLight): void;
  /** Samples `from` to `to` of every pixel of a tile, `CHANNELS` numbers for each. */
  trace(view: TraceView, tile: Tile, from: number, to: number): Float32Array;
};

/** Rays start this far off a surface, metres. */
const OFFSET = 0.0002;
/** Light found nearer than this is worked out anew: the solver's is too coarse to show a corner. */
const NEAR = 0.15;
/** Mirrors, panes and holes a ray from the camera can meet before it is given up. */
const DEEPEST = 12;
/** Gloss rougher than this is so soft that it needs fewer rays, and rougher than this none of its own. */
const SOFT_GLOSS = 0.3;
const DULL_GLOSS = 0.5;
/** Rays for every sample: to lamps, to windows, and into the rest of the room. */
const LAMP_RAYS = 2;
const SKY_RAYS = 2;
const ROOM_RAYS = 2;
const FAR = 1e4;
/** Share of light a mirror gives back. */
const MIRROR = 0.9;

/** What each random choice is for; choices that need several leave room for them. */
const PICK = { pixel: 0, lens: 1, lamps: 2, sky: 10, sun: 16, gloss: 17, lobe: 18, around: 20, near: 32 } as const;

/** Places in the numbers of a material. */
const METAL = 3;
const ROUGH = 4;
const RELIEF = 5;
const LACQUER = 6;
const SHEEN = 7;
const SHEEN_ROUGH = 10;
const MAP = 11;
const DETAIL = 12;
const CUTOUT = 13;
const UV = 14;
/** Structure: which picture (one of `MICRO_KINDS`, -1 for none), turns along u and v, and its slope, roughness and tone. */
const MICRO = 20;
/** Clouds: turns, slope, roughness and tone. No turns for none. */
const CLOUDS = 26;
/** Sharper picture: which texture (-1 for none), tone and slope. */
const SHARP = 30;
const FIELDS = 33;

/** Deviations of a structure, for each of the 256 steps. */
const DEVIATION = Float64Array.from({ length: 256 }, (_, i) => (i - MICRO_MIDDLE) * MICRO_STEP);
/** Pictures for each metre, on average over their two directions. */
const MICRO_FINENESS = MICRO_KINDS.map((kind) => 1 / Math.sqrt(MICRO_TILE[kind][0] * MICRO_TILE[kind][1]));

/** Each structure is drawn once for all rooms. */
const structures = new Map<MicroKind | "clouds", TraceTexture>();
const structure = (kind: MicroKind | "clouds") => {
  let picture = structures.get(kind);
  if (!picture) structures.set(kind, (picture = kind === "clouds" ? traceTexture(cloudPicture(), CLOUD_SIZE, CLOUD_SIZE) : traceTexture(microPicture(kind), MICRO_SIZE, MICRO_SIZE)));
  return picture;
};

const WINDOW = 1;
const MIRRORED = 3;

export function createTracer(room: TraceRoom, rays: Rays): Tracer {
  const { positions, normals, uvs, indices, kinds, objects } = room.geometry;
  const { hit } = rays;
  const { holes, textures } = room;

  const materials = new Float64Array(Math.max(1, room.materials.length) * FIELDS);
  room.materials.forEach((m, i) => {
    const { micro, clouds, fine } = m;
    materials.set([...m.color, m.metalness, m.roughness, m.relief, m.clearcoat, ...m.sheen, m.sheenRoughness, m.map, m.detail, m.cutout, ...m.uv], i * FIELDS);
    materials.set(micro ? [MICRO_KINDS.indexOf(micro.kind), ...micro.turns, micro.slope, micro.rough, micro.tone] : [-1], i * FIELDS + MICRO);
    if (clouds) materials.set([clouds.turns, clouds.wave, clouds.rough, clouds.tone], i * FIELDS + CLOUDS);
    materials.set(fine ? [fine.texture, fine.tone, fine.slope] : [-1], i * FIELDS + SHARP);
  });
  const grain = MICRO_KINDS.map((kind) => (room.materials.some(({ micro }) => micro?.kind === kind) ? structure(kind) : null));
  const mottling = room.materials.some(({ clouds }) => clouds) ? structure("clouds") : null;
  const material = Int32Array.from(room.objects, (o) => o.material * FIELDS);
  const lampOf = Int32Array.from(room.objects, (o) => o.lamp ?? -1);
  const veil = Uint8Array.from(room.objects, (o) => (o.veil ? 1 : 0));
  const glass = Uint8Array.from(room.objects, (o) => (o.glass === "window" ? WINDOW : o.glass === "screen" ? 2 : o.glass === "mirror" ? MIRRORED : 0));
  const thin = Uint8Array.from(room.objects, (o) => (o.thin ? 1 : 0));
  const open = Uint8Array.from(room.objects, (o) => (o.open ? 1 : 0));
  /** Things with only one side: from behind, the camera doesn't see them. */
  const oneSided = Uint8Array.from(room.objects, (o) => (o.twoSided || o.thin || o.glass || (o.lamp ?? -2) !== -2 ? 0 : 1));
  const reflectance = Float64Array.from(room.objects.flatMap((o) => o.reflectance));

  const { flat, density, bounds, round } = measure(room, material, materials);
  const leaves = kinds.some((kind) => (kind & KIND.leaves) !== 0);

  let light: TraceLight = { lux: new Float32Array(positions.length), lamps: [], outside: null, plain: true };
  const boxes = createBoxes(bounds);
  let lamps: LampSet = createLampSet([], boxes, () => false);
  let guide = createGuide(boxes);
  let view: TraceView | null = null;
  let clamp = Infinity;

  /** The thing a ray met last; where on it, `hit` tells. */
  let triangle = 0;
  let object = 0;
  /** Where rays leave the surface in `AT`: in front, then behind. */
  const front = new Float64Array(6);
  /** Color of the matt part, of the gloss seen head-on, and roughness. */
  const color = new Float64Array(3);
  const shine = new Float64Array(3);
  let roughness = 1;
  /** Brightness that `glance` and the like found, and how far away. */
  const found = new Float64Array(3);
  let foundAt = 0;

  /** Whether a triangle has its back to a ray. */
  const isBack = (t: number, dx: number, dy: number, dz: number) => dx * flat[t * 3] + dy * flat[t * 3 + 1] + dz * flat[t * 3 + 2] > 0;

  /** Texture coordinates of the last hit: the object's own, and those for its material. */
  let ownU = 0;
  let ownV = 0;
  let s = 0;
  let r = 0;
  const locate = (m: number) => {
    const t = hit.triangle * 3;
    const a = indices[t] * 2;
    const b = indices[t + 1] * 2;
    const c = indices[t + 2] * 2;
    const u = hit.u;
    const v = hit.v;
    const w = 1 - u - v;
    ownU = uvs[a] * w + uvs[b] * u + uvs[c] * v;
    ownV = uvs[a + 1] * w + uvs[b + 1] * u + uvs[c + 1] * v;
    s = materials[m + UV] * ownU + materials[m + UV + 2] * ownV + materials[m + UV + 4];
    r = materials[m + UV + 1] * ownU + materials[m + UV + 3] * ownV + materials[m + UV + 5];
  };

  /** Whether a leaf has a hole where it was met. */
  const isHole = () => {
    const m = material[objects[hit.triangle]];
    if (m < 0 || materials[m + MAP] < 0) return false;
    locate(m);
    readTexture(textures[materials[m + MAP]], s, r, 0, PLAIN);
    return TEXEL[3] < materials[m + CUTOUT];
  };

  /** Whether a place on the ceiling is inside an opening for a lamp. */
  const isOpening = (x: number, y: number, z: number) => {
    for (let i = 0; i < holes.length; i += 6) {
      const dx = x - holes[i];
      const dz = z - holes[i + 2];
      const radius = Math.abs(holes[i + 3]);
      const half = radius + holes[i + 5];
      const away = dx * dx + dz * dz;
      if (away > radius * radius + half * half || Math.abs(y - holes[i + 1]) > 0.03) continue;
      if (holes[i + 3] > 0) {
        if (away < radius * radius) return true;
      } else {
        const cos = Math.cos(holes[i + 4]);
        const sin = Math.sin(holes[i + 4]);
        // Across the way it is turned, and along it.
        if (Math.abs(cos * dx - sin * dz) < half && Math.abs(sin * dx + cos * dz) < radius) return true;
      }
    }
    return false;
  };

  /**
   * Finds the first thing a ray meets. Rays pass the holes in leaves; with
   * `openings` those in the ceiling as well, and with `outer` whatever has its
   * back to them, as walls do that are seen from outside.
   */
  const meet = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, start: number, skip: number, openings: boolean, outer: boolean) => {
    let from = start;
    for (let i = 0; i < 40; i += 1) {
      if (!rays.closest(ox, oy, oz, dx, dy, dz, from, Infinity, skip)) return false;
      const t = hit.triangle;
      const o = objects[t];
      const far = hit.distance;
      const passes =
        ((kinds[t] & KIND.leaves) !== 0 && isHole()) ||
        (openings && open[o] === 1 && isOpening(ox + dx * far, oy + dy * far, oz + dz * far)) ||
        (outer && oneSided[o] === 1 && isBack(t, dx, dy, dz));
      if (!passes) {
        triangle = t;
        object = o;
        return true;
      }
      // No further on, or rays miss the trim of a recessed lamp, which starts right behind the ceiling.
      from = far + 1e-5;
    }
    return false;
  };

  /** Whether light gets from a place to the surface in `AT`. */
  const reaches = (x: number, y: number, z: number, behind: boolean) => {
    const at = behind ? 3 : 0;
    const ox = front[at];
    const oy = front[at + 1];
    const oz = front[at + 2];
    let dx = x - ox;
    let dy = y - oy;
    let dz = z - oz;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < 1e-4) return true;
    dx /= distance;
    dy /= distance;
    dz /= distance;
    if (rays.blocked(ox, oy, oz, dx, dy, dz, 0, distance, KIND.glass | KIND.fitting | KIND.leaves)) return false;
    if (!leaves) return true;
    let from = 0;
    for (let i = 0; i < 40; i += 1) {
      if (!rays.closest(ox, oy, oz, dx, dy, dz, from, distance, KIND.glass | KIND.fitting | KIND.solid)) return true;
      if (!isHole()) return false;
      from = hit.distance + 1e-4;
    }
    return false;
  };

  /** Puts the place just met into `AT`, with the direction its shape faces. The side that is seen is the front. */
  const place = (dx: number, dy: number, dz: number) => {
    const t = triangle * 3;
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const u = hit.u;
    const v = hit.v;
    const w = 1 - u - v;
    const x = positions[a] * w + positions[b] * u + positions[c] * v;
    const y = positions[a + 1] * w + positions[b + 1] * u + positions[c + 1] * v;
    const z = positions[a + 2] * w + positions[b + 2] * u + positions[c + 2] * v;
    const flip = isBack(triangle, dx, dy, dz) ? -1 : 1;
    const gx = flat[t] * flip;
    const gy = flat[t + 1] * flip;
    const gz = flat[t + 2] * flip;
    let nx = gx;
    let ny = gy;
    let nz = gz;
    let px = x;
    let py = y;
    let pz = z;
    if (round[triangle] === 1) {
      nx = (normals[a] * w + normals[b] * u + normals[c] * v) * flip;
      ny = (normals[a + 1] * w + normals[b + 1] * u + normals[c + 1] * v) * flip;
      nz = (normals[a + 2] * w + normals[b + 2] * u + normals[c + 2] * v) * flip;
      let length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      // Near the outline of something round, its smooth normal can point away from the eye.
      const toward = -(nx * dx + ny * dy + nz * dz);
      if (toward < 0.02) {
        nx -= dx * (0.02 - toward);
        ny -= dy * (0.02 - toward);
        nz -= dz * (0.02 - toward);
        length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
      }
      // Round things are made of flat pieces, and those shade each other where light grazes them. Rays that
      // start on the round shape don't notice (Hanika, "Hacking the Shadow Terminator", 2021).
      for (let k = 0; k < 3; k += 1) {
        const at = k === 0 ? a : k === 1 ? b : c;
        const part = k === 0 ? w : k === 1 ? u : v;
        const below = (x - positions[at]) * normals[at] + (y - positions[at + 1]) * normals[at + 1] + (z - positions[at + 2]) * normals[at + 2];
        if (below * flip >= 0) continue;
        px -= part * below * normals[at];
        py -= part * below * normals[at + 1];
        pz -= part * below * normals[at + 2];
      }
    }
    front[0] = px + gx * OFFSET;
    front[1] = py + gy * OFFSET;
    front[2] = pz + gz * OFFSET;
    front[3] = x - gx * OFFSET;
    front[4] = y - gy * OFFSET;
    front[5] = z - gz * OFFSET;
    AT[P] = x;
    AT[P + 1] = y;
    AT[P + 2] = z;
    AT[G] = nx;
    AT[G + 1] = ny;
    AT[G + 2] = nz;
    AT[N] = nx;
    AT[N + 1] = ny;
    AT[N + 2] = nz;
    AT[V] = -dx;
    AT[V + 1] = -dy;
    AT[V + 2] = -dz;
    AT[THIN] = thin[object];
  };

  /** How far the surface just painted leans against its shape: what its normal has along u and v for 1 straight up. The lacquer on it only follows the small structure. */
  let leanU = 0;
  let leanV = 0;
  let coatU = 0;
  let coatV = 0;

  /**
   * Color, gloss, roughness and relief of the place just met. `spread` is the
   * width of the ray there, metres. The smallest structure only shows when the
   * camera looks straight at it (`close`), not in reflections.
   */
  const paint = (m: number, spread: number, dx: number, dy: number, dz: number, close: boolean) => {
    leanU = 0;
    leanV = 0;
    coatU = 0;
    coatV = 0;
    color[0] = materials[m];
    color[1] = materials[m + 1];
    color[2] = materials[m + 2];
    let metal = materials[m + METAL];
    roughness = materials[m + ROUGH];
    const map = materials[m + MAP];
    const detail = materials[m + DETAIL];
    const micro = close ? materials[m + MICRO] : -1;
    const clouds = close ? materials[m + CLOUDS] : 0;
    if (map >= 0 || detail >= 0 || micro >= 0 || clouds > 0) {
      locate(m);
      // Seen at a slant, a pixel covers more of the surface.
      const t = triangle * 3;
      const wide = spread / Math.sqrt(Math.max(0.1, Math.abs(dx * flat[t] + dy * flat[t + 1] + dz * flat[t + 2])));
      const covered = wide * density[triangle];
      if (map >= 0) {
        readTexture(textures[map], s, r, covered, LINEAR);
        color[0] *= TEXEL[0];
        color[1] *= TEXEL[1];
        color[2] *= TEXEL[2];
      }
      if (detail >= 0) {
        readTexture(textures[detail], s, r, covered, PLAIN);
        roughness *= TEXEL[2];
        metal *= TEXEL[3];
        const relief = materials[m + RELIEF];
        if (close && relief > 0) {
          const x = TEXEL[0] * 2 - 1;
          const y = TEXEL[1] * 2 - 1;
          const steep = relief / Math.sqrt(Math.max(0.01, 1 - x * x - y * y));
          leanU = x * steep;
          leanV = y * steep;
        }
      }
      let tone = 1;
      if (close && materials[m + SHARP] >= 0) {
        readFine(textures[materials[m + SHARP]], s, r, covered);
        tone += FINE[0] * materials[m + SHARP + 1];
        leanU -= FINE[1] * materials[m + SHARP + 2];
        leanV -= FINE[2] * materials[m + SHARP + 2];
      }
      if (micro >= 0 || clouds > 0) {
        let rough = 1;
        let shade = 1;
        if (micro >= 0) {
          readTexture(grain[micro]!, ownU * materials[m + MICRO + 1], ownV * materials[m + MICRO + 2], wide * MICRO_FINENESS[micro], DEVIATION);
          coatU -= TEXEL[0] * materials[m + MICRO + 3];
          coatV -= TEXEL[1] * materials[m + MICRO + 3];
          rough += TEXEL[2] * materials[m + MICRO + 4];
          shade += (TEXEL[3] * 255 - MICRO_MIDDLE) * MICRO_STEP * materials[m + MICRO + 5];
        }
        if (clouds > 0) {
          readTexture(mottling!, ownU * clouds, ownV * clouds, wide / CLOUD_TILE, DEVIATION);
          coatU -= TEXEL[0] * materials[m + CLOUDS + 1];
          coatV -= TEXEL[1] * materials[m + CLOUDS + 1];
          rough += TEXEL[2] * materials[m + CLOUDS + 2];
          shade += (TEXEL[3] * 255 - MICRO_MIDDLE) * MICRO_STEP * materials[m + CLOUDS + 3];
        }
        leanU += coatU;
        leanV += coatV;
        roughness *= rough;
        tone *= Math.max(0, shade);
      }
      for (let k = 0; k < 3; k += 1) color[k] *= tone;
    }
    roughness = Math.min(1, Math.max(0.045, roughness));
    for (let k = 0; k < 3; k += 1) {
      shine[k] = 0.04 * (1 - metal) + color[k] * metal;
      color[k] *= 1 - metal;
    }
  };

  /** Leans the normal in `AT` the way `paint` found. */
  const lean = (m: number) => {
    const t = triangle * 3;
    const i = indices[t];
    const j = indices[t + 1];
    const k = indices[t + 2];
    const e1x = positions[j * 3] - positions[i * 3];
    const e1y = positions[j * 3 + 1] - positions[i * 3 + 1];
    const e1z = positions[j * 3 + 2] - positions[i * 3 + 2];
    const e2x = positions[k * 3] - positions[i * 3];
    const e2y = positions[k * 3 + 1] - positions[i * 3 + 1];
    const e2z = positions[k * 3 + 2] - positions[i * 3 + 2];
    const u1 = uvs[j * 2] - uvs[i * 2];
    const v1 = uvs[j * 2 + 1] - uvs[i * 2 + 1];
    const u2 = uvs[k * 2] - uvs[i * 2];
    const v2 = uvs[k * 2 + 1] - uvs[i * 2 + 1];
    const du1 = materials[m + UV] * u1 + materials[m + UV + 2] * v1;
    const dv1 = materials[m + UV + 1] * u1 + materials[m + UV + 3] * v1;
    const du2 = materials[m + UV] * u2 + materials[m + UV + 2] * v2;
    const dv2 = materials[m + UV + 1] * u2 + materials[m + UV + 3] * v2;
    // Directions along the surface in which the texture's u and v grow. Seen from behind, both turn around with the normal.
    const back = isBack(triangle, -AT[V], -AT[V + 1], -AT[V + 2]) ? -1 : 1;
    const nx = AT[N] * back;
    const ny = AT[N + 1] * back;
    const nz = AT[N + 2] * back;
    const c1x = e2y * nz - e2z * ny;
    const c1y = e2z * nx - e2x * nz;
    const c1z = e2x * ny - e2y * nx;
    const c2x = ny * e1z - nz * e1y;
    const c2y = nz * e1x - nx * e1z;
    const c2z = nx * e1y - ny * e1x;
    const tx = c1x * du1 + c2x * du2;
    const ty = c1y * du1 + c2y * du2;
    const tz = c1z * du1 + c2z * du2;
    const qx = c1x * dv1 + c2x * dv2;
    const qy = c1y * dv1 + c2y * dv2;
    const qz = c1z * dv1 + c2z * dv2;
    const scale = 1 / Math.sqrt(Math.max(1e-20, tx * tx + ty * ty + tz * tz, qx * qx + qy * qy + qz * qz));
    let lx = (nx + (tx * leanU + qx * leanV) * scale) * back;
    let ly = (ny + (ty * leanU + qy * leanV) * scale) * back;
    let lz = (nz + (tz * leanU + qz * leanV) * scale) * back;
    let length = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
    // Never so far that the eye would see its back.
    const facing = lx * AT[V] + ly * AT[V + 1] + lz * AT[V + 2];
    if (facing < 0.02 * length) {
      const more = 0.02 * length - facing;
      lx += AT[V] * more;
      ly += AT[V + 1] * more;
      lz += AT[V + 2] * more;
      length = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
    }
    AT[N] = lx / length;
    AT[N + 1] = ly / length;
    AT[N + 2] = lz / length;
    if (materials[m + LACQUER] === 0 || (coatU === 0 && coatV === 0)) return;
    const gx = AT[G] + (tx * coatU + qx * coatV) * scale * back;
    const gy = AT[G + 1] + (ty * coatU + qy * coatV) * scale * back;
    const gz = AT[G + 2] + (tz * coatU + qz * coatV) * scale * back;
    const shape = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    AT[G] = gx / shape;
    AT[G + 1] = gy / shape;
    AT[G + 2] = gz / shape;
  };

  /** The solver's light on the place just met, as brightness of a white surface. */
  const solved = () => {
    const t = triangle * 3;
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const u = hit.u / Math.PI;
    const v = hit.v / Math.PI;
    const w = 1 / Math.PI - u - v;
    const lux = light.lux;
    found[0] = lux[a] * w + lux[b] * u + lux[c] * v;
    found[1] = lux[a + 1] * w + lux[b + 1] * u + lux[c + 1] * v;
    found[2] = lux[a + 2] * w + lux[b + 2] * u + lux[c + 2] * v;
  };

  const nothing = () => {
    found[0] = 0;
    found[1] = 0;
    found[2] = 0;
  };

  /** What a ray that leaves the room sees. */
  const outdoors = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, spread: number) => {
    const outside = light.outside;
    if (!outside || !view) return nothing();
    // Where it meets the sphere the outdoors is painted on.
    const y = oy - outside.height;
    const b = ox * dx + y * dy + oz * dz;
    const far = -b + Math.sqrt(Math.max(0, b * b - (ox * ox + y * y + oz * oz) + outside.radius * outside.radius));
    const up = Math.min(1, Math.max(-1, (y + dy * far) / outside.radius));
    const turn = Math.atan2(oz + dz * far, -(ox + dx * far)) / (2 * Math.PI);
    readTexture(outside.picture, turn, 1 - Math.acos(up) / Math.PI, spread / (2 * Math.PI), LINEAR);
    found[0] = TEXEL[0] * view.outside;
    found[1] = TEXEL[1] * view.outside;
    found[2] = TEXEL[2] * view.outside;
  };

  /** Brightness of the lens or shade just met by a ray. With `alpha`, only when gloss that fine shows it. */
  const glowing = (dx: number, dy: number, dz: number, alpha: number) => {
    const lamp = lampOf[object];
    if (lamp >= 0 && alpha > 0 && !lamps.mirrored(lamp, alpha)) return nothing();
    // The lens itself in the light around it.
    solved();
    // Fire that is out is gone, and the inside of a lamp is drawn like other things.
    const unlit = lamp >= 0 && light.lamps[lamp].diffuse ? UNLIT.shade : UNLIT.lens;
    const white = veil[object] === 1 || material[object] >= 0 ? 0 : unlit;
    for (let k = 0; k < 3; k += 1) found[k] *= white;
    if (lamp < 0) return;
    const t = triangle * 3;
    let share = uvs[indices[t] * 2] * (1 - hit.u - hit.v) + uvs[indices[t + 1] * 2] * hit.u + uvs[indices[t + 2] * 2] * hit.v;
    const value = lamps.glow(lamp, -dx, -dy, -dz);
    const tint = light.lamps[lamp].color;
    const [i, j, l] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    if (veil[object] === 1) {
      for (let k = 0; k < 3; k += 1) found[k] = tint[k] * value * (normals[i + k] * (1 - hit.u - hit.v) + normals[j + k] * hit.u + normals[l + k] * hit.v);
      return;
    }
    if (light.lamps[lamp].diffuse) {
      const facing = [0, 1, 2].map((k) => normals[i + k] * (1 - hit.u - hit.v) + normals[j + k] * hit.u + normals[l + k] * hit.v);
      share *= 1 - TURNED_AWAY + TURNED_AWAY * Math.abs(facing[0] * dx + facing[1] * dy + facing[2] * dz);
    }
    for (let k = 0; k < 3; k += 1) found[k] = (tint[k] * value + found[k]) * share;
    // The inside of a lamp gives the light its own color: a gold reflector glows gold.
    const m = material[object];
    if (m < 0) return;
    const most = Math.max(materials[m], materials[m + 1], materials[m + 2], 1e-6);
    for (let k = 0; k < 3; k += 1) found[k] *= materials[m + k] / most;
  };

  /**
   * Brightness along a ray as the solver knows it, into `found`. For light that
   * bounces, things have their average color, and lamps and sky are dark
   * because their light is counted elsewhere. In a reflection everything looks
   * as it does, but lenses only where the gloss is fine enough (`alpha`).
   */
  const glance = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, spread: number, reflected: boolean, alpha: number, openings: boolean) => {
    let share = 1;
    let gone = 0;
    foundAt = FAR;
    for (let bounce = 0; ; bounce += 1) {
      if (!meet(ox, oy, oz, dx, dy, dz, 0, KIND.glass, openings, false)) {
        if (reflected) outdoors(ox, oy, oz, dx, dy, dz, spread);
        else nothing();
        break;
      }
      const distance = hit.distance;
      gone += distance;
      if (glass[object] === MIRRORED && bounce < 4) {
        const t = triangle * 3;
        const against = dx * flat[t] + dy * flat[t + 1] + dz * flat[t + 2];
        if (against >= 0) {
          nothing();
          break;
        }
        ox += dx * distance;
        oy += dy * distance;
        oz += dz * distance;
        dx -= 2 * against * flat[t];
        dy -= 2 * against * flat[t + 1];
        dz -= 2 * against * flat[t + 2];
        ox += dx * OFFSET;
        oy += dy * OFFSET;
        oz += dz * OFFSET;
        share *= MIRROR;
        continue;
      }
      if (lampOf[object] !== -1 && material[object] < 0) {
        if (reflected) glowing(dx, dy, dz, alpha);
        else nothing();
        break;
      }
      const m = material[object];
      if (m < 0 || (oneSided[object] === 1 && isBack(triangle, dx, dy, dz))) {
        nothing();
        break;
      }
      solved();
      if (reflected) {
        paint(m, spread * gone, dx, dy, dz, false);
        for (let k = 0; k < 3; k += 1) found[k] *= color[k] + shine[k];
      } else {
        for (let k = 0; k < 3; k += 1) found[k] *= reflectance[object * 3 + k];
        if (bounce === 0) foundAt = distance;
      }
      break;
    }
    if (share < 1) for (let k = 0; k < 3; k += 1) found[k] *= share;
  };

  /** Start and direction of the last ray sent `around`. */
  const start = new Float64Array(3);
  const direction = new Float64Array(3);
  /** Brightness the rest of the room sends to the surface in `AT`, on average. */
  const around = new Float64Array(3);
  /** What dull gloss shows of it: red, green and blue to be multiplied by the gloss's color, then the part without color. */
  const dim = new Float64Array(6);
  /** The solver's light on the surface itself, for rooms without lamps. */
  const even = new Float64Array(3);
  const keptAt = new Float64Array(AT.length);
  const keptLit = new Float64Array(LIT.length);
  const keptFront = new Float64Array(front.length);
  const keptAround = new Float64Array(3);
  const keptDirection = new Float64Array(3);

  /** Sends one ray into the room from the surface in `AT`. Returns how much the light it finds counts. */
  const sendAround = (index: number, pixel: number, decision: number, openings: boolean) => {
    pair(index, pixel, decision + PICK.around);
    let a = OUT[0];
    let b = OUT[1];
    let side = 1;
    let counts = 1;
    const guided = AT[THIN] === 0;
    if (guided) {
      const likely = guide.aim(boxes.sideOf(AT[P], AT[P + 1], AT[P + 2], AT[G], AT[G + 1], AT[G + 2]), a, b);
      a = OUT[0];
      b = OUT[1];
      counts = 1 / likely;
    } else {
      // Leaves and drapery also pass light from behind.
      counts = 1 + TRANSLUCENCY;
      a *= counts;
      if (a >= 1) {
        a = Math.min(0.999999, (a - 1) / TRANSLUCENCY);
        side = -1;
      }
    }
    cosineDirection(AT[N] * side, AT[N + 1] * side, AT[N + 2] * side, a, b);
    let dx = OUT[0];
    let dy = OUT[1];
    let dz = OUT[2];
    // Relief can lean a direction into the surface.
    const under = dx * AT[G] + dy * AT[G + 1] + dz * AT[G + 2];
    if (under * side < 0) {
      dx -= 2 * under * AT[G];
      dy -= 2 * under * AT[G + 1];
      dz -= 2 * under * AT[G + 2];
    }
    const at = side > 0 ? 0 : 3;
    start[0] = front[at];
    start[1] = front[at + 1];
    start[2] = front[at + 2];
    direction[0] = dx;
    direction[1] = dy;
    direction[2] = dz;
    glance(start[0], start[1], start[2], dx, dy, dz, 0, false, 0, openings);
    if (guided) guide.learn(luminance(found));
    return counts;
  };

  /**
   * Light on the surface in `AT`: straight from lamps, windows and sun into
   * `LIT`, from the rest of the room into `around`, and with `dull` also what
   * its gloss shows of the room, into `dim`.
   */
  const gather = (lampRays: number, skyRays: number, roomRays: number, index: number, pixel: number, decision: number, openings: boolean, dull: boolean) => {
    LIT.fill(0);
    around.fill(0);
    if (light.plain) {
      // The solver's even light, darker in corners and under things.
      sendAround(index, pixel, decision, openings);
      const free = 0.35 + 0.65 * Math.min(1, foundAt / 1.2);
      for (let k = 0; k < 3; k += 1) around[k] = even[k] * free;
      return;
    }
    if (lamps.hasLamps) lamps.add(false, lampRays, index, pixel, decision + PICK.lamps);
    if (lamps.hasSky) lamps.add(true, skyRays, index, pixel, decision + PICK.sky);
    if (lamps.hasSun) lamps.addSun(index, pixel, decision + PICK.sun);
    if (AT[DIFFUSE] <= 0 && !dull) return;

    for (let ray = 0; ray < roomRays; ray += 1) {
      const counts = sendAround(index, pixel, decision + ray, openings) / roomRays;
      if (decision === 0 && foundAt < NEAR) {
        // So close that the solver's light is too coarse: work out the light on that place as well.
        keptAt.set(AT);
        keptLit.set(LIT);
        keptFront.set(front);
        keptAround.set(around);
        keptDirection.set(direction);
        const tint = object * 3;
        place(direction[0], direction[1], direction[2]);
        AT[DIFFUSE] = 0.5;
        AT[GLOSS] = 0;
        AT[COAT] = 0;
        gather(1, 1, 1, index, pixel, PICK.near * (ray + 1), false, false);
        for (let k = 0; k < 3; k += 1) found[k] = (LIT[k] / Math.PI + around[k]) * reflectance[tint + k];
        AT.set(keptAt);
        LIT.set(keptLit);
        front.set(keptFront);
        around.set(keptAround);
        direction.set(keptDirection);
      }
      limited(found, clamp);
      for (let k = 0; k < 3; k += 1) around[k] += found[k] * counts;
      if (!dull) continue;
      const facing = direction[0] * AT[N] + direction[1] * AT[N + 1] + direction[2] * AT[N + 2];
      if (facing <= 0) continue;
      let hx = AT[V] + direction[0];
      let hy = AT[V + 1] + direction[1];
      let hz = AT[V + 2] + direction[2];
      const length = 1 / Math.sqrt(Math.max(1e-12, hx * hx + hy * hy + hz * hz));
      hx *= length;
      hy *= length;
      hz *= length;
      const rim = (1 - Math.min(1, Math.max(0, hx * AT[V] + hy * AT[V + 1] + hz * AT[V + 2]))) ** 5;
      // The ray stands for all that a matt surface would see: pi times its brightness, in lux.
      const share = highlight(N, AT[ALPHA], facing, hx, hy, hz) * Math.PI * counts;
      for (let k = 0; k < 3; k += 1) {
        dim[k] += found[k] * share * (1 - rim);
        dim[3 + k] += found[k] * share * rim;
      }
    }
  };

  /** One sample: light on the matt part, everything else, the matt color, and where that was. */
  const mattLight = new Float64Array(3);
  const other = new Float64Array(3);
  const matt = new Float64Array(3);
  const shown = new Float64Array(4);

  /** Adds what the surface just met sends back. `through` is what panes and mirrors on the way leave of it. */
  const shade = (dx: number, dy: number, dz: number, spread: number, through: number, index: number, pixel: number) => {
    const m = material[object];
    const isFitting = (kinds[triangle] & KIND.fitting) !== 0;
    place(dx, dy, dz);
    paint(m, spread, dx, dy, dz, true);
    if (leanU !== 0 || leanV !== 0) lean(m);
    if (light.plain) {
      solved();
      even.set(found);
    }

    const alpha = roughness * roughness;
    const rough = roughness;
    const facing = Math.max(1e-3, AT[V] * AT[N] + AT[V + 1] * AT[N + 1] + AT[V + 2] * AT[N + 2]);
    const shape = Math.max(1e-3, AT[V] * AT[G] + AT[V + 1] * AT[G + 1] + AT[V + 2] * AT[G + 2]);
    // How much of the light the gloss gives back, and what is left for the matt part beneath, as in the live picture.
    averageGloss(rough, facing);
    const a = GLOSS_SHARE[0];
    const b = GLOSS_SHARE[1];
    const lost = Math.max(0, 1 - a - b);
    const dull = 0.04 * a + b;
    const beneath = 1 - dull - (dull * 0.0857 * lost) / (1 - lost * 0.0857);
    const lacquer = materials[m + LACQUER];
    const coat = lacquer > 0 ? lacquer * (0.04 + 0.96 * (1 - shape) ** 5) : 0;
    const sheen = Math.max(materials[m + SHEEN], materials[m + SHEEN + 1], materials[m + SHEEN + 2]);
    const soft = sheen > 0 ? sheenShare(facing, materials[m + SHEEN_ROUGH]) : 0;
    const left = (1 - sheen * soft) * (1 - coat);
    for (let k = 0; k < 3; k += 1) matt[k] = color[k] * beneath * left + materials[m + SHEEN + k] * soft * (1 - coat);
    const f0 = shine[0];
    const f1 = shine[1];
    const f2 = shine[2];

    AT[DIFFUSE] = (matt[0] + matt[1] + matt[2]) / 3;
    AT[GLOSS] = ((f0 + f1 + f2) / 3) * left;
    AT[ALPHA] = alpha;
    AT[COAT] = lacquer;
    // The rays into the room show dull gloss well enough; it needs none of its own.
    const isDull = rough > DULL_GLOSS && lacquer === 0 && thin[object] === 0 && !light.plain;
    dim.fill(0);
    gather(LAMP_RAYS, SKY_RAYS, ROOM_RAYS, index, pixel, 0, isFitting, isDull);
    for (let k = 0; k < 3; k += 1) {
      mattLight[k] = (LIT[k] / Math.PI + around[k]) * through;
      const f = k === 0 ? f0 : k === 1 ? f1 : f2;
      other[k] += ((LIT[3 + k] * f + LIT[6 + k]) * left + LIT[9 + k]) * through;
      if (isDull) other[k] += (dim[k] * f + dim[3 + k]) * bouncedAgain(f, lost) * left * through;
    }
    if (isDull) return;

    // One reflected ray, off the lacquer or off the surface beneath it.
    pair(index, pixel, PICK.lobe);
    const own = AT[GLOSS] * a + b * left;
    const onCoat = coat / Math.max(1e-6, coat + own);
    const isCoat = OUT[0] < onCoat;
    const often = !isCoat && rough > SOFT_GLOSS && own < 0.2 ? Math.min(1, 0.25 + own * 3) : 1;
    if (OUT[1] >= often) return;
    const chance = (isCoat ? onCoat : 1 - onCoat) * often;
    const at = isCoat ? G : N;
    const fine = isCoat ? COAT_ALPHA : alpha;
    pair(index, pixel, PICK.gloss);
    facetNormal(AT[at], AT[at + 1], AT[at + 2], -dx, -dy, -dz, fine, OUT[0], OUT[1]);
    const across = -(dx * OUT[0] + dy * OUT[1] + dz * OUT[2]);
    if (across <= 0) return;
    const rx = dx + 2 * across * OUT[0];
    const ry = dy + 2 * across * OUT[1];
    const rz = dz + 2 * across * OUT[2];
    const leaving = rx * AT[at] + ry * AT[at + 1] + rz * AT[at + 2];
    if (leaving <= 0 || rx * AT[G] + ry * AT[G + 1] + rz * AT[G + 2] <= 0) return;
    // Facets hidden from the light, on top of those hidden from the eye.
    const a2 = fine * fine;
    const toEye = isCoat ? shape : facing;
    const eyeSide = Math.sqrt(a2 + (1 - a2) * toEye * toEye);
    const lightSide = Math.sqrt(a2 + (1 - a2) * leaving * leaving);
    const visible = (leaving * (toEye + eyeSide)) / (toEye * lightSide + leaving * eyeSide);
    const rim = (1 - across) ** 5;
    glance(front[0], front[1], front[2], rx, ry, rz, 0.002 + fine * 0.5, true, fine, isFitting);
    limited(found, clamp);
    for (let k = 0; k < 3; k += 1) {
      if (isCoat) {
        other[k] += ((found[k] * (0.04 + 0.96 * rim) * visible * lacquer) / chance) * through;
        continue;
      }
      const f = k === 0 ? f0 : k === 1 ? f1 : f2;
      other[k] += ((found[k] * (f + (1 - f) * rim) * visible * bouncedAgain(f, lost) * left) / chance) * through;
    }
  };

  const mirrors = new Float64Array(DEEPEST * 3);
  /** Width of a pixel one metre away, and of the lens in pixels. Half a pixel, because many samples share it. */
  let pixelWidth = 0;
  let lensAcross = 0;
  let lensDown = 0;

  /** One sample of one pixel. */
  const sample = (v: TraceView, px: number, py: number, index: number, pixel: number) => {
    pair(index, pixel, PICK.pixel);
    const x = px + OUT[0];
    const y = py + OUT[1];
    let ox = v.eye[0];
    let oy = v.eye[1];
    let oz = v.eye[2];
    let dx = v.corner[0] + v.right[0] * x + v.down[0] * y;
    let dy = v.corner[1] + v.right[1] * x + v.down[1] * y;
    let dz = v.corner[2] + v.right[2] * x + v.down[2] * y;
    let spread = pixelWidth;
    if (v.flat) {
      ox = dx;
      oy = dy;
      oz = dz;
      dx = v.flat[0];
      dy = v.flat[1];
      dz = v.flat[2];
    } else {
      let ahead = 1;
      if (v.lens > 0) {
        // Rays through every part of the lens meet again where it is sharp.
        pair(index, pixel, PICK.lens);
        const radius = Math.sqrt(OUT[0]) * v.lens;
        const right = radius * Math.cos(OUT[1] * 2 * Math.PI) * lensAcross;
        const down = radius * Math.sin(OUT[1] * 2 * Math.PI) * lensDown;
        const mx = v.right[0] * right + v.down[0] * down;
        const my = v.right[1] * right + v.down[1] * down;
        const mz = v.right[2] * right + v.down[2] * down;
        ahead = v.focus;
        dx = dx * ahead - mx;
        dy = dy * ahead - my;
        dz = dz * ahead - mz;
        ox += mx;
        oy += my;
        oz += mz;
      }
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      dx /= length;
      dy /= length;
      dz /= length;
      spread *= ahead / length;
    }
    mattLight.fill(0);
    other.fill(0);
    matt.fill(0);
    shown.fill(0);
    shown[3] = FAR;
    let through = 1;
    let from = v.near;
    let gone = 0;
    let turned = 0;
    for (let i = 0; i < DEEPEST; i += 1) {
      if (!meet(ox, oy, oz, dx, dy, dz, from, turned > 0 ? 0 : KIND.hidden, true, true)) {
        if (v.backdrop && turned === 0) found.set(v.backdrop);
        else outdoors(ox, oy, oz, dx, dy, dz, v.flat ? 0 : spread);
        for (let k = 0; k < 3; k += 1) other[k] += found[k] * through;
        return;
      }
      const distance = hit.distance;
      const pane = glass[object];
      if (pane > 0) {
        const mx = flat[triangle * 3];
        const my = flat[triangle * 3 + 1];
        const mz = flat[triangle * 3 + 2];
        const against = dx * mx + dy * my + dz * mz;
        from = distance + 1e-4;
        if (pane === MIRRORED) {
          if (against > 0) continue;
          ox += dx * distance;
          oy += dy * distance;
          oz += dz * distance;
          dx -= 2 * against * mx;
          dy -= 2 * against * my;
          dz -= 2 * against * mz;
          through *= MIRROR;
          gone += distance;
          from = 1e-4;
          mirrors[turned * 3] = mx;
          mirrors[turned * 3 + 1] = my;
          mirrors[turned * 3 + 2] = mz;
          turned += 1;
        } else if (pane !== WINDOW || against < 0) {
          // Both faces of the glass reflect.
          const f = 0.04 + 0.96 * (1 - Math.abs(against)) ** 5;
          const strength = (2 * f) / (1 + f);
          const side = against < 0 ? 1e-4 : -1e-4;
          glance(ox + dx * distance + mx * side, oy + dy * distance + my * side, oz + dz * distance + mz * side, dx - 2 * against * mx, dy - 2 * against * my, dz - 2 * against * mz, spread, true, 0, true);
          for (let k = 0; k < 3; k += 1) other[k] += found[k] * strength * through;
          through *= 1 - strength;
        }
        continue;
      }
      shown[3] = gone + distance;
      if (lampOf[object] !== -1) {
        glowing(dx, dy, dz, 0);
        for (let k = 0; k < 3; k += 1) other[k] += found[k] * through;
        if (veil[object] === 1) {
          from = distance + 1e-4;
          // However many tongues of fire there are, there is always something behind them.
          i -= 1;
          continue;
        }
        if (material[object] < 0) return;
      }
      shade(dx, dy, dz, v.flat ? spread : spread * (gone + distance), through, index, pixel);
      let nx = AT[N];
      let ny = AT[N + 1];
      let nz = AT[N + 2];
      // Behind a mirror the whole room is turned around, and what faces where as well.
      for (let k = (turned - 1) * 3; k >= 0; k -= 3) {
        const along = 2 * (nx * mirrors[k] + ny * mirrors[k + 1] + nz * mirrors[k + 2]);
        nx -= along * mirrors[k];
        ny -= along * mirrors[k + 1];
        nz -= along * mirrors[k + 2];
      }
      shown[0] = nx;
      shown[1] = ny;
      shown[2] = nz;
      return;
    }
  };

  return {
    setLight(next) {
      light = next;
      lamps = createLampSet(next.lamps, boxes, reaches);
      guide = createGuide(boxes);
    },

    trace(next, tile, from, to) {
      view = next;
      clamp = next.clamp;
      lamps.limitGlow(next.glowLimit);
      pixelWidth = Math.hypot(...next.right) * 0.5;
      lensAcross = 1 / Math.max(1e-9, Math.hypot(...next.right));
      lensDown = 1 / Math.max(1e-9, Math.hypot(...next.down));
      const film = new Float32Array(tile.width * tile.height * CHANNELS);
      for (let y = 0; y < tile.height; y += 1) {
        for (let x = 0; x < tile.width; x += 1) {
          const o = (y * tile.width + x) * CHANNELS;
          const pixel = hash(tile.x + x, tile.y + y);
          for (let index = from; index < to; index += 1) {
            sample(next, tile.x + x, tile.y + y, index, pixel);
            const lightThere = luminance(mattLight);
            const shineThere = luminance(other);
            if (!(lightThere + shineThere < Infinity)) continue;
            for (let k = 0; k < 3; k += 1) {
              film[o + FILM.matt + k] += mattLight[k] * matt[k];
              film[o + FILM.shine + k] += other[k];
              film[o + FILM.color + k] += matt[k];
              film[o + FILM.normal + k] += shown[k];
            }
            film[o + FILM.distance] += shown[3];
            film[o + FILM.light] += lightThere;
            film[o + FILM.lightSquared] += lightThere * lightThere;
            film[o + FILM.shineSquared] += shineThere * shineThere;
          }
        }
      }
      return film;
    },
  };
}

/** Light that a rough surface reflects only after it has met several of its facets, `lost` when they are counted once. */
function bouncedAgain(color: number, lost: number) {
  const average = color + (1 - color) * 0.047619;
  return 1 + (average * lost) / (1 - lost * average);
}

const luminance = (c: Float64Array) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function limited(value: Float64Array, limit: number) {
  const bright = luminance(value);
  if (bright <= limit) return;
  const scale = limit / bright;
  value[0] *= scale;
  value[1] *= scale;
  value[2] *= scale;
}

/** What doesn't change with the light: where triangles face, whether they are part of something round, and how finely they are textured. */
function measure({ geometry }: TraceRoom, material: Int32Array, materials: Float64Array) {
  const { positions, normals, uvs, indices, objects } = geometry;
  const count = indices.length / 3;
  const flat = new Float32Array(count * 3);
  const round = new Uint8Array(count);
  /** Turns of the texture for each metre. */
  const density = new Float32Array(count);
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count; t += 1) {
    const i = indices[t * 3];
    const j = indices[t * 3 + 1];
    const k = indices[t * 3 + 2];
    const e1x = positions[j * 3] - positions[i * 3];
    const e1y = positions[j * 3 + 1] - positions[i * 3 + 1];
    const e1z = positions[j * 3 + 2] - positions[i * 3 + 2];
    const e2x = positions[k * 3] - positions[i * 3];
    const e2y = positions[k * 3 + 1] - positions[i * 3 + 1];
    const e2z = positions[k * 3 + 2] - positions[i * 3 + 2];
    const x = e1y * e2z - e1z * e2y;
    const y = e1z * e2x - e1x * e2z;
    const z = e1x * e2y - e1y * e2x;
    const length = Math.sqrt(x * x + y * y + z * z);
    if (length > 0) {
      flat[t * 3] = x / length;
      flat[t * 3 + 1] = y / length;
      flat[t * 3 + 2] = z / length;
    }
    for (const corner of [i, j, k]) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = positions[corner * 3 + axis];
        if (value < bounds[axis]) bounds[axis] = value;
        if (value > bounds[axis + 3]) bounds[axis + 3] = value;
      }
      const same = normals[corner * 3] * flat[t * 3] + normals[corner * 3 + 1] * flat[t * 3 + 1] + normals[corner * 3 + 2] * flat[t * 3 + 2];
      if (same < 0.9998) round[t] = 1;
    }
    const m = material[objects[t]];
    if (m < 0 || length === 0) continue;
    const turns = (uvs[j * 2] - uvs[i * 2]) * (uvs[k * 2 + 1] - uvs[i * 2 + 1]) - (uvs[j * 2 + 1] - uvs[i * 2 + 1]) * (uvs[k * 2] - uvs[i * 2]);
    const scale = materials[m + UV] * materials[m + UV + 3] - materials[m + UV + 1] * materials[m + UV + 2];
    density[t] = Math.sqrt(Math.abs(turns * scale) / length);
  }
  return { flat, round, density, bounds };
}

/** Where `averageGloss` leaves its result. */
export const GLOSS_SHARE = new Float64Array(2);

const GLOSS_STEPS = 24;
/** The two shares for every roughness and angle, worked out once. */
let glossTable: Float64Array | null = null;

function makeGlossTable() {
  const table = new Float64Array(GLOSS_STEPS * GLOSS_STEPS * 2);
  const samples = 64;
  for (let i = 0; i < GLOSS_STEPS; i += 1) {
    const alpha = Math.max(0.045, i / (GLOSS_STEPS - 1)) ** 2;
    const a2 = alpha * alpha;
    for (let j = 0; j < GLOSS_STEPS; j += 1) {
      const facing = Math.max(0.01, j / (GLOSS_STEPS - 1));
      const vx = Math.sqrt(1 - facing * facing);
      for (let k = 0; k < samples; k += 1) {
        pair(k, 1, 0);
        facetNormal(0, 0, 1, vx, 0, facing, alpha, OUT[0], OUT[1]);
        const across = vx * OUT[0] + facing * OUT[2];
        const leaving = 2 * across * OUT[2] - facing;
        if (across <= 0 || leaving <= 0) continue;
        const eyeSide = Math.sqrt(a2 + (1 - a2) * facing * facing);
        const lightSide = Math.sqrt(a2 + (1 - a2) * leaving * leaving);
        const visible = (leaving * (facing + eyeSide)) / (facing * lightSide + leaving * eyeSide) / samples;
        const rim = (1 - across) ** 5;
        table[(i * GLOSS_STEPS + j) * 2] += visible * (1 - rim);
        table[(i * GLOSS_STEPS + j) * 2 + 1] += visible * rim;
      }
    }
  }
  return table;
}

/**
 * Average share of light a glossy surface gives back: a part that takes its
 * color, and a part toward the rim that doesn't.
 */
export function averageGloss(roughness: number, facing: number) {
  glossTable ??= makeGlossTable();
  const x = Math.min(1, Math.max(0, roughness)) * (GLOSS_STEPS - 1);
  const y = Math.min(1, Math.max(0, facing)) * (GLOSS_STEPS - 1);
  const x0 = Math.min(GLOSS_STEPS - 2, Math.floor(x));
  const y0 = Math.min(GLOSS_STEPS - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  const at = (x0 * GLOSS_STEPS + y0) * 2;
  const next = at + GLOSS_STEPS * 2;
  for (let k = 0; k < 2; k += 1) {
    GLOSS_SHARE[k] = (glossTable[at + k] * (1 - fy) + glossTable[at + 2 + k] * fy) * (1 - fx) + (glossTable[next + k] * (1 - fy) + glossTable[next + 2 + k] * fy) * fx;
  }
}

/** Share of light the fine fibers of a fabric give back (the fit three.js uses). */
export function sheenShare(facing: number, roughness: number) {
  const steep = 1 / (roughness + 0.1);
  const a = -1.9362 + 1.0678 * roughness + 0.4573 * roughness * roughness - 0.8469 * steep;
  const b = -0.6014 + 0.5538 * roughness - 0.467 * roughness * roughness - 0.1255 * steep;
  return Math.min(1, Math.max(0, Math.exp(a * facing + b)));
}
