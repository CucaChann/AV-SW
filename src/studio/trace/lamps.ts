/**
 * Direct light for the ray tracer.
 *
 * A room can have a hundred lamps, and testing each one for shadows at every
 * sample would take forever. Instead the light each one would give without
 * obstacles is worked out for all of them, and a few are picked for shadow rays,
 * the more often the more they give. The formulas are the light solver's own, so
 * both agree on every lux.
 */
import { cross, dot, normalize, perpendicular, sunThroughGlass, TRANSLUCENCY, type SunLight, type Vec3 } from "../light/lights";
import { luminanceOf } from "../photometry/color";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { BOX, type Boxes } from "./boxes";
import type { TraceLamp } from "./room";
import { OUT, pair } from "./sampling";

/** The surface being lit. Filled by the tracer before it asks for light. */
export const AT = new Float64Array(20);
/** Places in it: position, normal of the shape, normal with its relief, direction to the eye. */
export const P = 0;
export const G = 3;
export const N = 6;
export const V = 9;
/** Average share of light given back, by the matt part and by the gloss seen head-on. */
export const DIFFUSE = 12;
export const GLOSS = 13;
/** Squared roughness of the gloss. */
export const ALPHA = 14;
/** Strength of a clear lacquer on top. */
export const COAT = 15;
/** 1 when light also comes through from behind. */
export const THIN = 16;

/**
 * Direct light found, each in red, green and blue: lux; brightness of the gloss
 * to be multiplied by its color, cd/m2; the part of it that has no color; the
 * lacquer's.
 */
export const LIT = new Float64Array(12);

/** Squared roughness of lacquer. */
export const COAT_ALPHA = 0.0064;

const STRIDE = 36;
/** Places in a lamp's numbers. */
const AXIS = 3;
const FRONT = 6;
const SIDE = 9;
const COLOR = 12;
const LUMENS = 15;
const CUTOFF = 16;
const RADIUS = 17;
const DIFFUSED = 18;
const TYPE = 19;
/** Length of a strip, size of a window or radius of a ring. */
const SIZE = 20;
/** Disc of a lamp's opening, the halves of a window, or two radii of a ring. */
const DISC = 21;
const LIMIT = 27;
/** 1 for a tube bent into a ring: c = 0 is the way it runs at each place. */
const BENT = 29;
/** The way the surface around a built-in lamp faces; zeros for all others. */
const HORIZON = 30;
/** Half the width and half the height of a window. */
const HALF = 33;

const POINT = 0;
const LINE = 1;
const AREA = 2;
const SUN = 3;
const RING = 4;

/** Places along a strip or around a ring tried at once, and further ones around where it is mirrored. */
const ALONG = 4;
const AROUND = 6;
const MIRRORED = 2;
/** Places of a ring that are looked at to find where it is mirrored. */
const LOOKS = 12;
const LEAST_DISTANCE_SQ = 0.0004;
/** Closer than this, a surface is in the plane of a window, which gives it nothing. */
const LEAST_BEFORE = 0.001;
/** Lux that isn't worth a shadow ray. */
const FAINT = 0.004;

/** A lamp that seemed hidden is still tried this often, compared to one in plain sight. */
const LEAST_CHANCE = 0.1;
/** Surfaces in a box that all lamps are looked at for, before it is clear which matter there. */
const LEARNING = 16;
/** Lamps that give more than this share of the light are looked at every time, the others now and then. */
const SHARE = 0.08;
const LEAST_LOOKS = 0.04;
/** Highlights of strips, glowing shades and fire are kept lower, as their lenses are (see `setLenses` in the engine). */
const STRIP_LIMIT = 0.5;
const SHADE_LIMIT = 0.03;

/** Whether light gets here from a place; `behind` when it comes through a thin surface. */
export type Reaches = (x: number, y: number, z: number, behind: boolean) => boolean;

/** Bright things are shown softer than they are, without ever cutting them off. */
export const soften = (value: number, limit: number) => -limit * Math.expm1(-value / limit);

/**
 * Brightness of a highlight on the surface in `AT` for each lux: facets facing
 * half way between lamp and eye (h), and not hidden by others. `facing` is how
 * much the surface faces the lamp, `normal` the place of the normal to use.
 */
export function highlight(normal: number, alpha: number, facing: number, hx: number, hy: number, hz: number) {
  const toEye = Math.max(1e-3, AT[V] * AT[normal] + AT[V + 1] * AT[normal + 1] + AT[V + 2] * AT[normal + 2]);
  const half = hx * AT[normal] + hy * AT[normal + 1] + hz * AT[normal + 2];
  if (half <= 0) return 0;
  const a2 = alpha * alpha;
  const spread = half * half * (a2 - 1) + 1;
  return ((a2 / (Math.PI * spread * spread)) * 0.5) / (facing * Math.sqrt(a2 + (1 - a2) * toEye * toEye) + toEye * Math.sqrt(a2 + (1 - a2) * facing * facing) + 1e-6);
}

export type LampSet = {
  hasLamps: boolean;
  hasSky: boolean;
  hasSun: boolean;
  /** Adds the light of lamps (or of windows, with `sky`) on the surface in `AT` to `LIT`, with this many shadow rays. */
  add(sky: boolean, rays: number, index: number, pixel: number, decision: number): void;
  addSun(index: number, pixel: number, decision: number): void;
  /** Highlights of the lamps are never brighter than this. */
  limitGlow(limit: number): void;
  /** Whether gloss this fine shows the lamp's lens as a picture, so that reflected rays have to find it. */
  mirrored(lamp: number, alpha: number): boolean;
  /** Brightness of a lens seen along a direction, cd/m2 before its color. */
  glow(lamp: number, dx: number, dy: number, dz: number): number;
};

/** What has been learned about the light on surfaces that face the same way in one box. */
type Spot = {
  /** Lamps that can matter here. */
  lamps: Int32Array;
  /** For each of them: shadow rays sent, those that arrived, and light it would have given, added up. */
  sent: Float32Array;
  arrived: Float32Array;
  given: Float32Array;
  /** Surfaces lit so far, and the number of them at which to think again. */
  points: number;
  next: number;
  /** How often each lamp is looked at. */
  often: Float32Array;
  /** Places of the lamps: first those that always are, `sure` of them, then the others with their turns added up. */
  order: Int32Array;
  sure: number;
  turns: Float32Array;
};

/** `lamps` keep their place in the list; those that are off give nothing. */
export function createLampSet(lamps: TraceLamp[], boxes: Boxes, reaches: Reaches): LampSet {
  const data = new Float64Array(Math.max(1, lamps.length) * STRIDE);
  const tables: DistributionTable[] = [];
  const groups: [number[], number[], number[]] = [[], [], []];
  lamps.forEach(({ light, color, level, radius, diffuse, facing, lensArea }, i) => {
    const o = i * STRIDE;
    const put = (at: number, ...values: number[]) => data.set(values, o + at);
    const output = light.output * level;
    put(COLOR, color[0] * output, color[1] * output, color[2] * output, luminanceOf(color) * output);
    put(RADIUS, radius, diffuse ? 1 : 0);
    put(LIMIT + 1, lensArea);
    const table: DistributionTable = light.kind === "sun" ? EVEN : light.table;
    tables.push(table);
    // A little to spare: straight behind a lamp that shines all around, rounding would leave a dark point.
    put(CUTOFF, Math.cos(table.cutoff) - 1e-6);
    if (light.horizon) put(HORIZON, ...light.horizon);
    if (output > 0) groups[light.kind === "sun" ? 2 : light.kind === "area" ? 1 : 0].push(i);
    if (light.kind === "point") {
      put(0, ...light.position, ...light.axis, ...light.front, ...cross(light.axis, light.front));
      const across = perpendicular(facing ?? light.axis, light.front);
      put(TYPE, POINT, 0, ...scaled(across, radius), ...scaled(cross(facing ?? light.axis, across), radius));
      put(LIMIT, diffuse ? SHADE_LIMIT : 1);
    } else if (light.kind === "line") {
      const run: Vec3 = [light.end[0] - light.start[0], light.end[1] - light.start[1], light.end[2] - light.start[2]];
      const along = normalize(run);
      put(0, ...light.start, ...light.axis, ...along, ...cross(light.axis, along));
      put(TYPE, LINE, Math.max(1e-6, Math.hypot(...run)));
      put(LIMIT, diffuse ? SHADE_LIMIT : STRIP_LIMIT);
    } else if (light.kind === "area") {
      const front = normalize(light.halfU);
      put(0, ...light.center, ...light.axis, ...front, ...cross(light.axis, front));
      const half = [Math.hypot(...light.halfU), Math.hypot(...light.halfV)];
      put(TYPE, AREA, Math.max(...half), ...light.halfU, ...light.halfV);
      put(HALF, ...half);
    } else if (light.kind === "ring") {
      const front = light.front ?? normalize(light.halfV);
      put(0, ...light.center, ...light.axis, ...front, ...cross(light.axis, front));
      put(TYPE, RING, Math.max(1e-6, Math.hypot(...light.halfU)), ...light.halfU, ...light.halfV);
      put(LIMIT, diffuse ? SHADE_LIMIT : STRIP_LIMIT);
      put(BENT, light.front ? 0 : 1);
    } else {
      const across = perpendicular(light.axis, [0, 1, 0]);
      put(0, 0, 0, 0, ...light.axis, ...across, ...cross(light.axis, across));
      put(TYPE, SUN, 0, ...scaled(across, radius), ...scaled(cross(light.axis, across), radius));
      put(LIMIT, 1);
    }
  });
  let glowLimit = Infinity;

  const matters = (lamp: number, cx: number, cy: number, cz: number) => {
    const o = lamp * STRIDE;
    const reach = BOX * 0.87;
    const from: Vec3 = [cx - data[o], cy - data[o + 1], cz - data[o + 2]];
    const axis: Vec3 = [data[o + AXIS], data[o + AXIS + 1], data[o + AXIS + 2]];
    const table = tables[lamp];
    const ahead = dot(from, axis);
    const ring = data[o + TYPE] === RING ? data[o + SIZE] : 0;
    if (table.cutoff <= Math.PI / 2 + 0.01 && ahead < -reach - ring) return false;
    if (data[o + TYPE] === AREA) return true;
    let away = Math.hypot(...from);
    if (ring > 0) {
      away = Math.max(0, away - ring);
    } else if (data[o + TYPE] === LINE) {
      const along: Vec3 = [data[o + FRONT], data[o + FRONT + 1], data[o + FRONT + 2]];
      const t = Math.min(data[o + SIZE], Math.max(0, dot(from, along)));
      away = Math.hypot(from[0] - along[0] * t, from[1] - along[1] * t, from[2] - along[2] * t);
    } else if (away > reach && Math.acos(Math.min(1, Math.max(-1, ahead / away))) - Math.asin(reach / away) > table.cutoff) return false;
    return table.peak * data[o + LUMENS] >= FAINT * Math.max(LEAST_DISTANCE_SQ, away - reach) ** 2;
  };

  /** Filled when they are first needed: a room has more boxes than surfaces. */
  const spots: [Array<Spot | undefined>, Array<Spot | undefined>] = [new Array(boxes.sides), new Array(boxes.sides)];
  const spotOf = (sky: boolean) => {
    const side = boxes.sideOf(AT[P], AT[P + 1], AT[P + 2], AT[G], AT[G + 1], AT[G + 2]);
    const all = spots[sky ? 1 : 0];
    let spot = all[side];
    if (!spot) {
      const [x, y, z] = boxes.middleOf(side);
      const list = Int32Array.from(groups[sky ? 1 : 0].filter((lamp) => matters(lamp, x, y, z)));
      const { length } = list;
      spot = {
        lamps: list,
        sent: new Float32Array(length),
        arrived: new Float32Array(length),
        given: new Float32Array(length),
        points: 0,
        next: LEARNING,
        often: new Float32Array(length).fill(1),
        order: Int32Array.from(list.keys()),
        sure: length,
        turns: new Float32Array(length),
      };
      all[side] = spot;
    }
    return spot;
  };
  /** Decides from the light so far which lamps are looked at how often. */
  const conclude = (spot: Spot) => {
    const { given, often, order, turns } = spot;
    const { length } = given;
    let total = 0;
    for (let i = 0; i < length; i += 1) total += given[i];
    let sure = 0;
    let rest = length;
    for (let i = 0; i < length; i += 1) {
      const looks = total > 0 ? Math.min(1, Math.max(LEAST_LOOKS, given[i] / (total * SHARE))) : 1;
      often[i] = looks;
      if (looks === 1) {
        order[sure] = i;
        sure += 1;
      } else {
        rest -= 1;
        order[rest] = i;
      }
      // What was learned first counts less from now on.
      given[i] *= 0.25;
    }
    let sum = 0;
    for (let k = sure; k < length; k += 1) {
      sum += often[order[k]];
      turns[k] = sum;
    }
    spot.sure = sure;
  };

  /** Places light could come from: weight, lux, gloss, share without color, lacquer, target and the lamp's place in the list. */
  const FIELDS = 9;
  let space = 256;
  let tries = new Float64Array(space * FIELDS);
  let count = 0;
  /** Whether the lamp being tried shows on the gloss and on the lacquer as a soft highlight. */
  let shines = false;
  let coated = false;
  /** Places closer than this count as being this far, or those of a small lamp could be bright without end. */
  let leastSquared = LEAST_DISTANCE_SQ;

  /**
   * Notes the light of one place on a lamp. `scale` turns candela for each lumen
   * into lux for each lumen at one metre; a place that stands for others too
   * counts for more.
   */
  const consider = (place: number, o: number, tx: number, ty: number, tz: number, scale: number, chance: number) => {
    let dx = AT[P] - tx;
    let dy = AT[P + 1] - ty;
    let dz = AT[P + 2] - tz;
    if (dx * data[o + HORIZON] + dy * data[o + HORIZON + 1] + dz * data[o + HORIZON + 2] < 0) return;
    const d2 = Math.max(leastSquared, dx * dx + dy * dy + dz * dz);
    const inverse = 1 / Math.sqrt(d2);
    dx *= inverse;
    dy *= inverse;
    dz *= inverse;
    let facing = -(dx * AT[N] + dy * AT[N + 1] + dz * AT[N + 2]);
    const shape = -(dx * AT[G] + dy * AT[G + 1] + dz * AT[G + 2]);
    let front = true;
    if (shape <= 0) {
      if (AT[THIN] === 0) return;
      facing = -facing * TRANSLUCENCY;
      front = false;
    }
    if (facing <= 0) return;
    const cosGamma = dx * data[o + AXIS] + dy * data[o + AXIS + 1] + dz * data[o + AXIS + 2];
    if (cosGamma <= data[o + CUTOFF]) return;
    const table = tables[o / STRIDE];
    const c =
      table.cPlanes === 1
        ? 0
        : Math.atan2(dx * data[o + SIDE] + dy * data[o + SIDE + 1] + dz * data[o + SIDE + 2], dx * data[o + FRONT] + dy * data[o + FRONT + 1] + dz * data[o + FRONT + 2]);
    const lux = (sampleTable(table, Math.acos(Math.max(-1, Math.min(1, cosGamma))), c) * scale * facing) / d2;
    if (lux * data[o + LUMENS] < FAINT) return;

    let gloss = 0;
    let rim = 0;
    let coat = 0;
    if (front && (shines || coated)) {
      let hx = AT[V] - dx;
      let hy = AT[V + 1] - dy;
      let hz = AT[V + 2] - dz;
      const length = 1 / Math.sqrt(Math.max(1e-12, hx * hx + hy * hy + hz * hz));
      hx *= length;
      hy *= length;
      hz *= length;
      const away = 1 - Math.min(1, Math.max(0, hx * AT[V] + hy * AT[V + 1] + hz * AT[V + 2]));
      rim = away * away * away * away * away;
      // The size of the lamp widens the highlight; its light stays the same.
      const widened = data[o + RADIUS] * inverse * 0.5;
      if (shines) gloss = lux * highlight(N, Math.min(1, AT[ALPHA] + widened), facing, hx, hy, hz);
      if (coated) coat = lux * (shape / facing) * highlight(G, Math.min(1, COAT_ALPHA + widened), shape, hx, hy, hz) * (0.04 + 0.96 * rim) * AT[COAT];
    }
    if (count === space) {
      space *= 2;
      const larger = new Float64Array(space * FIELDS);
      larger.set(tries);
      tries = larger;
    }
    const at = count * FIELDS;
    tries[at] = chance;
    tries[at + 1] = lux;
    tries[at + 2] = gloss;
    tries[at + 3] = rim;
    tries[at + 4] = coat;
    tries[at + 5] = tx;
    tries[at + 6] = ty;
    tries[at + 7] = tz;
    tries[at + 8] = place;
    count += 1;
  };

  /**
   * Limits the highlight of the lamp whose places start at `first`, and weighs
   * them. Returns their weight. A lamp that is looked at half the time counts twice.
   */
  const weigh = (o: number, first: number, looks: number) => {
    const lumens = data[o + LUMENS];
    let gloss = 0;
    let coat = 0;
    if (shines || coated) {
      for (let i = first; i < count; i += 1) {
        gloss += tries[i * FIELDS + 2];
        coat += tries[i * FIELDS + 4];
      }
      const limit = glowLimit * data[o + LIMIT];
      const keepGloss = gloss * lumens > limit * 0.05 ? soften(gloss * lumens, limit) / (gloss * lumens) : 1;
      const coatLimit = limit * 0.04 * Math.max(AT[COAT], 1e-3);
      const keepCoat = coat * lumens > coatLimit * 0.05 ? soften(coat * lumens, coatLimit) / (coat * lumens) : 1;
      if (keepGloss < 1 || keepCoat < 1) {
        for (let i = first; i < count; i += 1) {
          tries[i * FIELDS + 2] *= keepGloss;
          tries[i * FIELDS + 4] *= keepCoat;
        }
      }
    }
    let total = 0;
    const matt = AT[DIFFUSE] / Math.PI;
    for (let i = first; i < count; i += 1) {
      const at = i * FIELDS;
      const color = AT[GLOSS] + (1 - AT[GLOSS]) * tries[at + 3];
      const weight = (tries[at] * lumens * (tries[at + 1] * matt + tries[at + 2] * color + tries[at + 4])) / looks;
      tries[at] = weight;
      total += weight;
      if (looks === 1) continue;
      tries[at + 1] /= looks;
      tries[at + 2] /= looks;
      tries[at + 4] /= looks;
    }
    return total;
  };

  const distanceTo = (o: number) => {
    let x = AT[P] - data[o];
    let y = AT[P + 1] - data[o + 1];
    let z = AT[P + 2] - data[o + 2];
    if (data[o + TYPE] === LINE) {
      const t = Math.min(data[o + SIZE], Math.max(0, x * data[o + FRONT] + y * data[o + FRONT + 1] + z * data[o + FRONT + 2]));
      x -= data[o + FRONT] * t;
      y -= data[o + FRONT + 1] * t;
      z -= data[o + FRONT + 2] * t;
    }
    const squared = x * x + y * y + z * z;
    if (data[o + TYPE] !== RING) return Math.sqrt(squared);
    const u = x * data[o + DISC] + y * data[o + DISC + 1] + z * data[o + DISC + 2];
    const v = x * data[o + DISC + 3] + y * data[o + DISC + 4] + z * data[o + DISC + 5];
    const radius = data[o + SIZE];
    return Math.sqrt(Math.max(0, squared + radius * radius - 2 * Math.hypot(u, v)));
  };
  const mirrored = (lamp: number, alpha: number) => {
    const o = lamp * STRIDE;
    return data[o + TYPE] !== SUN && 2 * alpha * distanceTo(o) < data[o + RADIUS];
  };

  const considerLine = (place: number, o: number, chance: number, random: number) => {
    const length = data[o + SIZE];
    const ux = data[o + FRONT];
    const uy = data[o + FRONT + 1];
    const uz = data[o + FRONT + 2];
    const x = AT[P] - data[o];
    const y = AT[P + 1] - data[o + 1];
    const z = AT[P + 2] - data[o + 2];
    // Nearest place on the line through the strip, and how far away that is.
    const middle = x * ux + y * uy + z * uz;
    const away = Math.sqrt(Math.max(1e-4, x * x + y * y + z * z - middle * middle));
    const first = Math.atan(-middle / away);
    const angle = Math.atan((length - middle) / away) - first;
    // Gloss: also around the place where the strip's mirror image is.
    let extra = 0;
    let center = 0;
    let width = 0;
    let start = 0;
    let turn = 0;
    if ((shines && AT[ALPHA] < 0.36) || coated) {
      const normal = shines && AT[ALPHA] < 0.36 ? N : G;
      const along = 2 * (AT[V] * AT[normal] + AT[V + 1] * AT[normal + 1] + AT[V + 2] * AT[normal + 2]);
      const rx = along * AT[normal] - AT[V];
      const ry = along * AT[normal + 1] - AT[V + 1];
      const rz = along * AT[normal + 2] - AT[V + 2];
      // Where the reflected ray comes closest to the strip.
      const b = rx * ux + ry * uy + rz * uz;
      const apart = 1 - b * b;
      const far = apart > 1e-4 ? (b * middle - (x * rx + y * ry + z * rz)) / apart : 0;
      if (far > 0.02) {
        extra = MIRRORED;
        center = Math.min(length, Math.max(0, middle + far * b));
        width = Math.max(0.01, (normal === N ? AT[ALPHA] : COAT_ALPHA) * far * 1.5);
        start = Math.atan(-center / width);
        turn = Math.atan((length - center) / width) - start;
      }
    }
    for (let k = 0; k < ALONG + extra; k += 1) {
      // Neighbours are shifted in opposite directions, so that what one overrates the other underrates.
      const shift = k % 2 === 0 ? random : 1 - random;
      const t = k < ALONG ? middle + away * Math.tan(first + ((k + shift) / ALONG) * angle) : center + width * Math.tan(start + ((k - ALONG + shift) / extra) * turn);
      if (!(t >= 0 && t <= length)) continue;
      // How densely places are tried here, by both ways of choosing them.
      let density = (ALONG * away) / ((away * away + (t - middle) * (t - middle)) * angle);
      if (extra > 0) density += (extra * width) / ((width * width + (t - center) * (t - center)) * turn);
      consider(place, o, data[o] + ux * t, data[o + 1] + uy * t, data[o + 2] + uz * t, 1 / (density * length), chance);
    }
  };

  /** Where a ring shows in the gloss: its place as an angle, and how far that is from the surface; 0 when it doesn't. */
  let shownAt = 0;
  let shownFar = 0;
  const findMirrored = (o: number, normal: number) => {
    const along = 2 * (AT[V] * AT[normal] + AT[V + 1] * AT[normal + 1] + AT[V + 2] * AT[normal + 2]);
    const rx = along * AT[normal] - AT[V];
    const ry = along * AT[normal + 1] - AT[V + 1];
    const rz = along * AT[normal + 2] - AT[V + 2];
    // How close to the reflected ray the place at an angle is, as the cosine between them.
    const closeness = (angle: number) => {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const x = data[o] + data[o + DISC] * c + data[o + DISC + 3] * s - AT[P];
      const y = data[o + 1] + data[o + DISC + 1] * c + data[o + DISC + 4] * s - AT[P + 1];
      const z = data[o + 2] + data[o + DISC + 2] * c + data[o + DISC + 5] * s - AT[P + 2];
      shownFar = Math.sqrt(x * x + y * y + z * z);
      return (x * rx + y * ry + z * rz) / Math.max(1e-6, shownFar);
    };
    let best = -2;
    let step = (2 * Math.PI) / LOOKS;
    for (let k = 0; k < LOOKS; k += 1) {
      const value = closeness(k * step);
      if (value <= best) continue;
      best = value;
      shownAt = k * step;
    }
    // Closer in from there, halving the step each time.
    for (let round = 0; round < 5; round += 1) {
      step /= 2;
      const middle = shownAt;
      for (const side of [-1, 1]) {
        const value = closeness(middle + side * step);
        if (value <= best) continue;
        best = value;
        shownAt = middle + side * step;
      }
    }
    closeness(shownAt);
    if (best <= 0.2) shownFar = 0;
  };

  const considerRing = (place: number, o: number, chance: number, random: number) => {
    const radius = data[o + SIZE];
    const x = AT[P] - data[o];
    const y = AT[P + 1] - data[o + 1];
    const z = AT[P + 2] - data[o + 2];
    const u = (x * data[o + DISC] + y * data[o + DISC + 1] + z * data[o + DISC + 2]) / radius;
    const v = (x * data[o + DISC + 3] + y * data[o + DISC + 4] + z * data[o + DISC + 5]) / radius;
    const beside = Math.hypot(u, v);
    const above = Math.max(1e-4, x * x + y * y + z * z - beside * beside);
    // Places are chosen as often as one over their distance squared asks for.
    const middle = Math.atan2(v, u);
    const close = Math.sqrt(((beside - radius) ** 2 + above) / ((beside + radius) ** 2 + above));
    let extra = 0;
    let sharp = 1;
    if ((shines && AT[ALPHA] < 0.36) || coated) {
      const normal = shines && AT[ALPHA] < 0.36 ? N : G;
      findMirrored(o, normal);
      if (shownFar > 0.02) {
        extra = MIRRORED;
        sharp = Math.min(1, Math.max(0.01, (normal === N ? AT[ALPHA] : COAT_ALPHA) * shownFar * 0.75) / radius);
      }
    }
    for (let k = 0; k < AROUND + extra; k += 1) {
      const shift = k % 2 === 0 ? random : 1 - random;
      const angle = k < AROUND ? gathered(middle, close, (k + shift) / AROUND) : gathered(shownAt, sharp, (k - AROUND + shift) / extra);
      const density = AROUND * gathering(close, angle - middle) + (extra > 0 ? extra * gathering(sharp, angle - shownAt) : 0);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      if (data[o + BENT] === 1) {
        // The tube runs another way at each place.
        for (let i = 0; i < 3; i += 1) data[o + FRONT + i] = (data[o + DISC + 3 + i] * c - data[o + DISC + i] * s) / radius;
        for (let i = 0; i < 3; i += 1) data[o + SIDE + i] = -(data[o + DISC + i] * c + data[o + DISC + 3 + i] * s) / radius;
      }
      consider(
        place,
        o,
        data[o] + data[o + DISC] * c + data[o + DISC + 3] * s,
        data[o + 1] + data[o + DISC + 1] * c + data[o + DISC + 4] * s,
        data[o + 2] + data[o + DISC + 2] * c + data[o + DISC + 5] * s,
        1 / density,
        chance,
      );
    }
  };

  /**
   * Places on a window are chosen by how much of the view from here they fill:
   * next to one, a hand's breadth of it gives most of the light. The formulas are
   * those of Ureña, Fajardo and King, "An Area-Preserving Parametrization for
   * Spherical Rectangles" (2013).
   */
  const considerWindow = (place: number, o: number, chance: number, a: number, b: number) => {
    const x = AT[P] - data[o];
    const y = AT[P + 1] - data[o + 1];
    const z = AT[P + 2] - data[o + 2];
    const before = x * data[o + AXIS] + y * data[o + AXIS + 1] + z * data[o + AXIS + 2];
    if (before < LEAST_BEFORE) return;
    const halfU = data[o + HALF];
    const halfV = data[o + HALF + 1];
    /** Where the surface is across the window and up it, from its middle, and its edges from there. */
    const across = x * data[o + FRONT] + y * data[o + FRONT + 1] + z * data[o + FRONT + 2];
    const up = x * data[o + SIDE] + y * data[o + SIDE + 1] + z * data[o + SIDE + 2];
    const u0 = -halfU - across;
    const u1 = halfU - across;
    const v0 = -halfV - up;
    const v1 = halfV - up;
    const squared = before * before;
    const left = u0 / Math.sqrt(u0 * u0 + squared);
    const right = u1 / Math.sqrt(u1 * u1 + squared);
    const low = v0 / Math.sqrt(v0 * v0 + squared);
    const high = v1 / Math.sqrt(v1 * v1 + squared);
    /** The view it fills, in steradians: what the corners of its outline on a sphere have more than those of a flat one. */
    const first = 2 * Math.PI - Math.acos(high * left) - Math.acos(-left * low);
    const view = Math.acos(low * right) + Math.acos(-right * high) - first;
    if (!(view > 1e-9)) return;
    // Close to a window its parts are too different to stand for each other.
    const parts = x * x + y * y + z * z < 9 * data[o + SIZE] * data[o + SIZE] ? 3 : 2;
    const share = view / (4 * halfU * halfV * before * parts * parts);
    leastSquared = 0;
    for (let i = 0; i < parts; i += 1) {
      const angle = first + ((i + a) / parts) * view;
      const slope = (high + low * Math.cos(angle)) / -Math.sin(angle);
      const cos = Math.min(1, Math.max(-1, (slope > 0 ? 1 : -1) / Math.sqrt(slope * slope + low * low)));
      const u = Math.min(u1, Math.max(u0, (cos * before) / Math.sqrt(1 - cos * cos)));
      const aside = Math.sqrt(u * u + squared);
      const from = v0 / Math.sqrt(v0 * v0 + aside * aside);
      const to = v1 / Math.sqrt(v1 * v1 + aside * aside);
      for (let k = 0; k < parts; k += 1) {
        const sin = from + ((k + b) / parts) * (to - from);
        const v = Math.min(v1, Math.max(v0, (sin * aside) / Math.sqrt(1 - sin * sin)));
        const du = u + across;
        const dv = v + up;
        consider(
          place,
          o,
          data[o] + data[o + FRONT] * du + data[o + SIDE] * dv,
          data[o + 1] + data[o + FRONT + 1] * du + data[o + SIDE + 1] * dv,
          data[o + 2] + data[o + FRONT + 2] * du + data[o + SIDE + 2] * dv,
          share * (u * u + v * v + squared) ** 1.5,
          chance,
        );
      }
    }
    leastSquared = LEAST_DISTANCE_SQ;
  };

  /** Adds what was found at a place in `tries`, `share` times. */
  const take = (o: number, at: number, share: number) => {
    const lux = tries[at + 1] * share;
    const gloss = tries[at + 2] * share;
    const rim = tries[at + 3];
    const coat = tries[at + 4] * share;
    for (let k = 0; k < 3; k += 1) {
      const color = data[o + COLOR + k];
      LIT[k] += color * lux;
      LIT[3 + k] += color * gloss * (1 - rim);
      LIT[6 + k] += color * gloss * rim;
      LIT[9 + k] += color * coat;
    }
  };

  /** From which side light from a place comes. */
  const behind = (x: number, y: number, z: number) => (x - AT[P]) * AT[G] + (y - AT[P + 1]) * AT[G + 1] + (z - AT[P + 2]) * AT[G + 2] < 0;

  return {
    hasLamps: groups[0].length > 0,
    hasSky: groups[1].length > 0,
    hasSun: groups[2].length > 0,
    limitGlow: (limit) => {
      glowLimit = limit;
    },
    mirrored,

    add(sky, rays, index, pixel, decision) {
      const spot = spotOf(sky);
      const { lamps: list, sent, arrived, given, order, turns, sure } = spot;
      if (list.length === 0) return;
      count = 0;
      let total = 0;
      pair(index, pixel, decision);
      const a = OUT[0];
      const b = OUT[1];
      /** Lamps that don't always matter take turns: every whole step along their added turns meets one. */
      let step = b;
      for (let k = 0; k < list.length; k += 1) {
        const i = order[k];
        let looks = 1;
        if (k >= sure) {
          if (turns[k] <= step) continue;
          step += 1;
          looks = spot.often[i];
        }
        const lamp = list[i];
        const o = lamp * STRIDE;
        const chance = Math.max(LEAST_CHANCE, (arrived[i] + 0.5) / (sent[i] + 0.5));
        const from = count;
        if (sky) {
          shines = false;
          coated = false;
          considerWindow(i, o, chance, a, b);
        } else {
          shines = AT[GLOSS] > 0 && !mirrored(lamp, AT[ALPHA]);
          coated = AT[COAT] > 0 && !mirrored(lamp, COAT_ALPHA);
          if (data[o + TYPE] === LINE) considerLine(i, o, chance, a);
          else if (data[o + TYPE] === RING) considerRing(i, o, chance, a);
          else consider(i, o, data[o], data[o + 1], data[o + 2], 1, chance);
        }
        if (count === from) continue;
        const weight = weigh(o, from, looks);
        given[i] += weight;
        total += weight;
      }
      spot.points += 1;
      if (spot.points >= spot.next) {
        spot.next *= 4;
        conclude(spot);
      }
      if (!(total > 0)) return;

      // Evenly spaced picks from all places laid end to end, each as long as its weight.
      pair(index, pixel, decision + 1);
      const shift = OUT[0];
      let at = 0;
      let passed = tries[0];
      for (let ray = 0; ray < rays; ray += 1) {
        const goal = ((ray + shift) / rays) * total;
        while (passed <= goal && at < (count - 1) * FIELDS) {
          at += FIELDS;
          passed += tries[at];
        }
        if (!(tries[at] > 0)) continue;
        const i = tries[at + 8];
        const o = list[i] * STRIDE;
        let tx = tries[at + 5];
        let ty = tries[at + 6];
        let tz = tries[at + 7];
        const radius = data[o + RADIUS];
        if (data[o + TYPE] === POINT && radius > 0) {
          // The lamp's size counts for shadows only: some place in its opening, or on the side of a globe that faces here.
          pair(index, pixel, decision + 2 + ray);
          const r = Math.sqrt(OUT[0]);
          const angle = OUT[1] * 2 * Math.PI;
          const u = Math.cos(angle) * r;
          const v = Math.sin(angle) * r;
          if (data[o + DIFFUSED] === 1) {
            const toward = normalize([AT[P] - tx, AT[P + 1] - ty, AT[P + 2] - tz]);
            const across = perpendicular(toward, [0, 1, 0]);
            const up = cross(toward, across);
            tx += (across[0] * u + up[0] * v) * radius;
            ty += (across[1] * u + up[1] * v) * radius;
            tz += (across[2] * u + up[2] * v) * radius;
          } else {
            tx += data[o + DISC] * u + data[o + DISC + 3] * v;
            ty += data[o + DISC + 1] * u + data[o + DISC + 4] * v;
            tz += data[o + DISC + 2] * u + data[o + DISC + 5] * v;
          }
        } else {
          // Just in front of the lens or the glass, so that the shelf or channel behind can't block it.
          tx += data[o + AXIS] * 0.003;
          ty += data[o + AXIS + 1] * 0.003;
          tz += data[o + AXIS + 2] * 0.003;
        }
        const open = reaches(tx, ty, tz, behind(tries[at + 5], tries[at + 6], tries[at + 7]));
        sent[i] += 1;
        if (!open) continue;
        arrived[i] += 1;
        take(o, at, total / (rays * tries[at]));
      }
    },

    addSun(index, pixel, decision) {
      for (const lamp of groups[2]) {
        const o = lamp * STRIDE;
        // Some place on its disc, half a degree wide, 100 metres away.
        pair(index, pixel, decision);
        const r = Math.sqrt(OUT[0]) * 100;
        const angle = OUT[1] * 2 * Math.PI;
        const u = Math.cos(angle) * r;
        const v = Math.sin(angle) * r;
        const x = AT[P] - data[o + AXIS] * 100 + data[o + DISC] * u + data[o + DISC + 3] * v;
        const y = AT[P + 1] - data[o + AXIS + 1] * 100 + data[o + DISC + 1] * u + data[o + DISC + 4] * v;
        const z = AT[P + 2] - data[o + AXIS + 2] * 100 + data[o + DISC + 2] * u + data[o + DISC + 5] * v;
        count = 0;
        shines = AT[GLOSS] > 0;
        coated = AT[COAT] > 0;
        const glass = sunThroughGlass(lamps[lamp].light as SunLight, AT[P], AT[P + 1], AT[P + 2]);
        consider(lamp, o, x, y, z, 10000 * glass * (1 + data[o + RADIUS] ** 2 * OUT[0]), 1);
        if (count > 0 && weigh(o, 0, 1) > 0 && reaches(x, y, z, behind(x, y, z))) take(o, 0, 1);
      }
    },

    glow(lamp, dx, dy, dz) {
      const o = lamp * STRIDE;
      const lumens = data[o + LUMENS];
      const area = data[o + LIMIT + 1];
      if (!(lumens > 0) || !(area > 0)) return 0;
      const limit = glowLimit * data[o + LIMIT];
      if (data[o + DIFFUSED] === 1) return soften(lumens / (Math.PI * area), limit);
      const cos = dx * data[o + AXIS] + dy * data[o + AXIS + 1] + dz * data[o + AXIS + 2];
      const c = Math.atan2(dx * data[o + SIDE] + dy * data[o + SIDE + 1] + dz * data[o + SIDE + 2], dx * data[o + FRONT] + dy * data[o + FRONT + 1] + dz * data[o + FRONT + 2]);
      const candela = sampleTable(tables[lamp], Math.acos(Math.min(1, Math.max(-1, cos))), c) * lumens;
      const glowing = data[o + TYPE] === LINE ? area * data[o + SIZE] : area;
      return soften(candela / (glowing * Math.max(cos, 0.2)), limit);
    },
  };
}

/**
 * Angles around a ring that gather at one of them: the `share` from 0 to 1 is
 * spread evenly, `width` is 1 for no gathering at all and close to 0 for a lot.
 */
const gathered = (middle: number, width: number, share: number) => middle + 2 * Math.atan(width * Math.tan(Math.PI * (share - 0.5)));
/** How many times more often than on average an angle this far from the middle comes up. */
const gathering = (width: number, angle: number) => (2 * width) / (1 + width * width - (1 - width * width) * Math.cos(angle));

const scaled = ([x, y, z]: Vec3, by: number): Vec3 => [x * by, y * by, z * by];

/** The sun shines alike from everywhere on its disc. */
const EVEN: DistributionTable = { gammaSteps: 1, cPlanes: 1, cdPerLumen: new Float32Array([1, 1]), peak: 1, cutoff: Math.PI };
