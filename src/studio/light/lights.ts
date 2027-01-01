/** Light sources as the solver sees them, and the direct light each one gives. */
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { isBlocked, type Walls } from "./walls";

export type Vec3 = [number, number, number];

type LightBase = {
  id: string;
  /** Lights in one layer share a dimmer and a color, so they are solved together. */
  layer: number;
  /** Delivered lumens; for the sun, lux on a surface facing it, before the glass takes more at a slant. */
  output: number;
  /** Not in the picture on screen, so it is solved after everything that is. */
  later?: boolean;
  /** For a light that is built in: the way the surface around it faces. That surface and all behind it get none of its light, however a lamp leans in there. */
  horizon?: Vec3;
};

/** Whether a place, seen from a light, is behind the surface that the light is built into. */
const isBehind = (horizon: Vec3 | undefined, dx: number, dy: number, dz: number) => horizon !== undefined && dx * horizon[0] + dy * horizon[1] + dz * horizon[2] <= 0;

export type PointLight = LightBase & {
  kind: "point";
  position: Vec3;
  /** Unit aim direction. */
  axis: Vec3;
  /** Unit vector for c = 0, perpendicular to the axis. */
  front: Vec3;
  table: DistributionTable;
};

export type LineLight = LightBase & {
  kind: "line";
  start: Vec3;
  end: Vec3;
  /** Unit direction the lens faces. */
  axis: Vec3;
  table: DistributionTable;
};

/** A ring that shines from all around, or a glowing tube bent into one. */
export type RingLight = LightBase & {
  kind: "ring";
  center: Vec3;
  /** Two of its radii, at a right angle to each other. */
  halfU: Vec3;
  halfV: Vec3;
  /** Unit direction the table counts from. For a bent tube it is at a right angle to the plane of the ring. */
  axis: Vec3;
  /** Unit vector for c = 0; null for a bent tube, where that is the way it runs at each place. */
  front: Vec3 | null;
  /** How every piece of it shines. */
  table: DistributionTable;
};

export type AreaLight = LightBase & {
  kind: "area";
  center: Vec3;
  /** Half-extent vectors of the rectangle. */
  halfU: Vec3;
  halfV: Vec3;
  axis: Vec3;
  table: DistributionTable;
};

export type SunLight = LightBase & {
  kind: "sun";
  /** Unit direction the light travels. */
  axis: Vec3;
  /** The windows on its side of the building. */
  panes: SunPane[];
};

/** A window as sunlight meets it. */
export type SunPane = {
  /** Its middle, in the plane of the wall. */
  center: Vec3;
  /** Along the wall, to the right as seen from inside: x and z. */
  right: [number, number];
  /** Half its width and half its height. */
  half: [number, number];
  /** Share of the light that the glass lets in at the angle it comes from. */
  glass: number;
};

/** How far behind the plane of a wall its windows can be, metres: things on the sill get sun, too. */
export const REVEAL = 0.35;

/** How far beside a window the light may meet the wall, metres, and still count as coming through it: the sun is a disc, not a point. */
const BESIDE_WINDOW = 0.1;

/**
 * Share of the sun's light that the glass on its way to a place lets in, and 0
 * where no window is on that way. Whether anything stands in the way is for shadow
 * rays to say, but they start in front of the walls: what is mounted in one is
 * already behind its face, with nothing between it and the sun.
 */
export function sunThroughGlass({ axis, panes }: SunLight, x: number, y: number, z: number) {
  let glass = 0;
  let least = BESIDE_WINDOW;
  for (const { center, right, half, glass: share } of panes) {
    const away = (center[0] - x) * right[1] - (center[2] - z) * right[0];
    if (away < -REVEAL) continue;
    const t = Math.max(0, away) / Math.max(1e-6, axis[2] * right[0] - axis[0] * right[1]);
    const beside = Math.abs((x - axis[0] * t - center[0]) * right[0] + (z - axis[2] * t - center[2]) * right[1]) - half[0];
    const missed = Math.max(beside, Math.abs(y - axis[1] * t - center[1]) - half[1]);
    if (missed <= least) [glass, least] = [share, missed];
    if (missed <= 0) break;
  }
  return glass;
}

export type Light = PointLight | LineLight | RingLight | AreaLight | SunLight;

/** Share of light that thin two-sided surfaces (leaves, drapery) pass from behind. */
export const TRANSLUCENCY = 0.45;
const MIN_DISTANCE_SQ = 0.0004;

export type Receivers = {
  samples: Float32Array;
  normals: Float32Array;
  twoSided?: Uint8Array;
  /** Surface around each point, m2. */
  area?: Float32Array;
  /** Which points lie next to each other. With it, the edges of shadows come out smooth. */
  net?: Net;
};

export type Net = {
  /** The points at the three corners of each triangle. */
  corners: Uint32Array;
  /** The lowest and the highest point in every run of NET_RUN triangles. */
  spans: Uint32Array;
};
export const NET_RUN = 64;

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-9 ? [v[0] / length, v[1] / length, v[2] / length] : [0, -1, 0];
}

/** A unit vector perpendicular to `axis`, as close as possible to `hint`. */
export function perpendicular(axis: Vec3, hint: Vec3): Vec3 {
  const along = dot(axis, hint);
  const flat: Vec3 = [hint[0] - axis[0] * along, hint[1] - axis[1] * along, hint[2] - axis[2] * along];
  if (Math.hypot(...flat) > 1e-4) return normalize(flat);
  return normalize(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]));
}

/** Lights with the same key are one opening seen in several ways, and can share their shadow rays. */
export const openingKey = (light: Light) => (light.kind === "area" ? [...light.center, ...light.halfU, ...light.halfV, ...light.axis].map((value) => value.toFixed(4)).join() : light.id);

/** The same as `directLight` for lights of one opening: their results follow each other in `out`. */
export function directLights(bvh: Walls, receivers: Receivers, lights: Light[], from: number, to: number, out: Float32Array) {
  if (lights.length > 1 && lights.every(isArea)) {
    out.fill(0, 0, (to - from) * lights.length);
    areaDirect(bvh, receivers, lights, from, to, out);
    return;
  }
  lights.forEach((light, k) => directLight(bvh, receivers, light, from, to, out.subarray(k * (to - from), (k + 1) * (to - from))));
}

const isArea = (light: Light): light is AreaLight => light.kind === "area";

/** Contributions under 0.01 lux are invisible; no shadow rays are spent on them. */
const thresholdOf = (light: Light) => 0.01 / Math.max(1e-6, light.output);

/**
 * Lux at receivers `from`..`to` from one light at an output of 1 (1 lumen, or
 * 1 lux of sun). Written into `out` starting at index 0.
 */
export function directLight(bvh: Walls, receivers: Receivers, light: Light, from: number, to: number, out: Float32Array) {
  out.fill(0, 0, to - from);
  const threshold = thresholdOf(light);
  switch (light.kind) {
    case "point":
      return pointDirect(bvh, receivers, light, from, to, out, threshold);
    case "line":
      return lineDirect(bvh, receivers, light, from, to, out, threshold);
    case "ring":
      return ringDirect(bvh, receivers, light, from, to, out, threshold);
    case "area":
      return areaDirect(bvh, receivers, [light], from, to, out);
    case "sun":
      return sunDirect(bvh, receivers, light, from, to, out);
  }
}

function pointDirect(bvh: Walls, receivers: Receivers, light: PointLight, from: number, to: number, out: Float32Array, threshold: number) {
  const { samples, net } = receivers;
  const [lx, ly, lz] = light.position;
  const luxAt = pointLux(receivers, light, threshold);
  const open = (x: number, y: number, z: number) => !isBlocked(bvh, x, y, z, lx, ly, lz);
  /** 1 in the light, -1 in shadow, 0 where this light doesn't reach. */
  const state = new Int8Array(to - from);
  for (let i = from; i < to; i += 1) {
    const lux = luxAt(i);
    if (lux === 0) continue;
    const o = i * 3;
    state[i - from] = open(samples[o], samples[o + 1], samples[o + 2]) ? 1 : -1;
    if (state[i - from] === 1) out[i - from] = lux;
  }
  if (!net) return;
  const beyond = new Map<number, number>();
  const stateOf = (i: number) => {
    if (i >= from && i < to) return state[i - from];
    let known = beyond.get(i);
    if (known === undefined) {
      const o = i * 3;
      known = luxAt(i) === 0 ? 0 : open(samples[o], samples[o + 1], samples[o + 2]) ? 1 : -1;
      beyond.set(i, known);
    }
    return known;
  };
  for (const i of shadowEdges(net, stateOf, from, to)) out[i - from] = luxAt(i) * openShare(bvh, receivers, i, open);
}

/** Lux that a point gets from a light when nothing is in the way, or 0 where that isn't worth a shadow ray. */
function pointLux({ samples, normals, twoSided }: Receivers, light: PointLight, threshold: number) {
  const [lx, ly, lz] = light.position;
  const [ax, ay, az] = light.axis;
  const [fx, fy, fz] = light.front;
  const [sx, sy, sz] = cross(light.axis, light.front);
  const { table, horizon } = light;
  // A hair less, or a point right behind a light that shines all around would stay dark.
  const cosCutoff = Math.cos(table.cutoff) - 1e-9;
  const symmetric = table.cPlanes === 1;
  return (i: number) => {
    const o = i * 3;
    const dx = samples[o] - lx;
    const dy = samples[o + 1] - ly;
    const dz = samples[o + 2] - lz;
    if (isBehind(horizon, dx, dy, dz)) return 0;
    const distanceSq = Math.max(MIN_DISTANCE_SQ, dx * dx + dy * dy + dz * dz);
    if (table.peak < threshold * distanceSq) return 0;
    const inverse = 1 / Math.sqrt(distanceSq);
    let facing = -(dx * normals[o] + dy * normals[o + 1] + dz * normals[o + 2]) * inverse;
    if (facing <= 0) {
      if (!twoSided || twoSided[i] === 0) return 0;
      facing *= -TRANSLUCENCY;
    }
    const cosGamma = (dx * ax + dy * ay + dz * az) * inverse;
    if (cosGamma <= cosCutoff) return 0;
    const gamma = Math.acos(Math.min(1, Math.max(-1, cosGamma)));
    const c = symmetric ? 0 : Math.atan2(dx * sx + dy * sy + dz * sz, dx * fx + dy * fy + dz * fz);
    const lux = (sampleTable(table, gamma, c) * facing) / distanceSq;
    return lux < threshold ? 0 : lux;
  };
}

/** The points from `from` to `to` that have a neighbor on the other side of a shadow's edge. */
function shadowEdges({ corners, spans }: Net, stateOf: (i: number) => number, from: number, to: number) {
  const found = new Set<number>();
  for (let run = 0; run < spans.length / 2; run += 1) {
    if (spans[run * 2] >= to || spans[run * 2 + 1] < from) continue;
    const end = Math.min(corners.length, (run + 1) * NET_RUN * 3);
    for (let t = run * NET_RUN * 3; t < end; t += 3) {
      const a = corners[t];
      const b = corners[t + 1];
      const c = corners[t + 2];
      if (Math.max(a, b, c) < from || Math.min(a, b, c) >= to) continue;
      const [sa, sb, sc] = [stateOf(a), stateOf(b), stateOf(c)];
      if (Math.max(sa, sb, sc) < 1 || Math.min(sa, sb, sc) > -1) continue;
      if (sa !== 0 && a >= from && a < to) found.add(a);
      if (sb !== 0 && b >= from && b < to) found.add(b);
      if (sc !== 0 && c >= from && c < to) found.add(c);
    }
  }
  return found;
}

/** Side of the square around a point that light at the edge of a shadow is averaged over, as a multiple of the distance between points. */
const EDGE_BLUR = 2.2;
/** Where in an 8 by 8 square the rays start, one in each column and each row: an edge that crosses it in any direction meets them one by one. */
const EDGE_RAYS = [3, 6, 2, 7, 1, 4, 0, 5].map((row, column) => [(column + 0.5) / 8 - 0.5, (row + 0.5) / 8 - 0.5]);

/** Share of the surface around a point that a light reaches. One ray for each point would give shadows the outline of the triangles. */
function openShare(bvh: Walls, { samples, normals, area }: Receivers, i: number, open: (x: number, y: number, z: number) => boolean) {
  const o = i * 3;
  const [x, y, z] = [samples[o], samples[o + 1], samples[o + 2]];
  const normal: Vec3 = [normals[o], normals[o + 1], normals[o + 2]];
  const u = perpendicular(normal, [1, 0, 0]);
  const v = cross(normal, u);
  const side = Math.sqrt(area?.[i] ?? 0) * EDGE_BLUR;
  let reached = 0;
  let count = 0;
  for (const [a, b] of EDGE_RAYS) {
    const [s, t] = [a * side, b * side];
    const [px, py, pz] = [x + u[0] * s + v[0] * t, y + u[1] * s + v[1] * t, z + u[2] * s + v[2] * t];
    // Beside a wall or a table leg the square reaches into it, and what is there doesn't count.
    if (isBlocked(bvh, x, y, z, px, py, pz)) continue;
    count += 1;
    if (open(px, py, pz)) reached += 1;
  }
  return count > 0 ? reached / count : 0;
}

/** Fewest pieces of a run: the shadow of something in front of it fades in at least this many steps. */
const MIN_PIECES = 8;
const MAX_PIECES = 96;
/** Lux above which a run's light is checked for shadows in four stretches; fainter light gets one. */
const CLOSE_LOOK_LUX = 8;

function lineDirect(
  bvh: Walls,
  { samples, normals, twoSided }: Receivers,
  light: LineLight,
  from: number,
  to: number,
  out: Float32Array,
  threshold: number,
) {
  const [x0, y0, z0] = light.start;
  const vx = light.end[0] - x0;
  const vy = light.end[1] - y0;
  const vz = light.end[2] - z0;
  const length = Math.hypot(vx, vy, vz);
  if (length < 1e-6) return;
  const along: Vec3 = [vx / length, vy / length, vz / length];
  const [ax, ay, az] = light.axis;
  const [sx, sy, sz] = cross(light.axis, along);
  const { table } = light;
  const symmetric = table.cPlanes === 1;
  const closeLook = CLOSE_LOOK_LUX / Math.max(1e-6, light.output);
  const value = new Float64Array(MAX_PIECES);

  for (let i = from; i < to; i += 1) {
    const o = i * 3;
    const px = samples[o];
    const py = samples[o + 1];
    const pz = samples[o + 2];
    const nx = normals[o];
    const ny = normals[o + 1];
    const nz = normals[o + 2];
    if (isBehind(light.horizon, px - x0, py - y0, pz - z0)) continue;

    const t = Math.min(1, Math.max(0, ((px - x0) * vx + (py - y0) * vy + (pz - z0) * vz) / (length * length)));
    const nearest = Math.max(0.01, Math.hypot(px - x0 - vx * t, py - y0 - vy * t, pz - z0 - vz * t));
    if (table.peak < threshold * nearest * nearest) continue;
    // Pieces short enough, seen from here, to act as points.
    const pieces = Math.min(MAX_PIECES, Math.max(MIN_PIECES, Math.ceil(length / (nearest * 0.45))));
    let sum = 0;
    for (let k = 0; k < pieces; k += 1) {
      value[k] = 0;
      const at = (k + 0.5) / pieces;
      const dx = px - (x0 + vx * at);
      const dy = py - (y0 + vy * at);
      const dz = pz - (z0 + vz * at);
      const distanceSq = Math.max(MIN_DISTANCE_SQ, dx * dx + dy * dy + dz * dz);
      const inverse = 1 / Math.sqrt(distanceSq);
      let facing = -(dx * nx + dy * ny + dz * nz) * inverse;
      if (facing <= 0) {
        if (!twoSided || twoSided[i] === 0) continue;
        facing *= -TRANSLUCENCY;
      }
      const cosGamma = (dx * ax + dy * ay + dz * az) * inverse;
      if (cosGamma <= 0 && table.cutoff <= Math.PI / 2 + 0.01) continue;
      const gamma = Math.acos(Math.min(1, Math.max(-1, cosGamma)));
      const c = symmetric
        ? 0
        : Math.atan2(dx * sx + dy * sy + dz * sz, dx * along[0] + dy * along[1] + dz * along[2]);
      value[k] = (sampleTable(table, gamma, c) * facing) / distanceSq;
      sum += value[k];
    }
    if (sum / pieces < threshold) continue;

    const seen = (k: number) => {
      const at = (k + 0.5) / pieces;
      // Aim just in front of the lens, so the shelf or channel can't block it.
      return !isBlocked(bvh, px, py, pz, x0 + vx * at + ax * 0.003, y0 + vy * at + ay * 0.003, z0 + vz * at + az * 0.003);
    };
    const lux = visibleSum(value, pieces, sum, sum / pieces < closeLook ? 1 : 4, seen) / pieces;
    if (lux >= threshold) out[i - from] = lux;
  }
}

/** Into how many pieces a ring is cut: more the closer it is. */
const RING_PIECES = [16, 24, 32, 48, 64, 96, 128];
/** Numbers for each of them: where it is, its c = 0, and the direction at c = 90 degrees. */
const PIECE = 9;

function ringPieces({ center, halfU, halfV, axis, front }: RingLight, count: number) {
  const pieces = new Float64Array(count * PIECE);
  for (let k = 0; k < count; k += 1) {
    const angle = ((k + 0.5) / count) * 2 * Math.PI;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const along = front ?? normalize([halfV[0] * c - halfU[0] * s, halfV[1] * c - halfU[1] * s, halfV[2] * c - halfU[2] * s]);
    pieces.set([...center.map((value, i) => value + halfU[i] * c + halfV[i] * s), ...along, ...cross(axis, along)], k * PIECE);
  }
  return pieces;
}

function ringDirect(
  bvh: Walls,
  { samples, normals, twoSided }: Receivers,
  light: RingLight,
  from: number,
  to: number,
  out: Float32Array,
  threshold: number,
) {
  const [cx, cy, cz] = light.center;
  const [ax, ay, az] = light.axis;
  const radius = Math.hypot(...light.halfU);
  const plane = normalize(cross(light.halfU, light.halfV));
  const { table } = light;
  const symmetric = table.cPlanes === 1;
  const closeLook = CLOSE_LOOK_LUX / Math.max(1e-6, light.output);
  const cuts = new Map<number, Float64Array>();
  const value = new Float64Array(RING_PIECES[RING_PIECES.length - 1]);

  for (let i = from; i < to; i += 1) {
    const o = i * 3;
    const px = samples[o];
    const py = samples[o + 1];
    const pz = samples[o + 2];
    const nx = normals[o];
    const ny = normals[o + 1];
    const nz = normals[o + 2];
    if (isBehind(light.horizon, px - cx, py - cy, pz - cz)) continue;

    const above = (px - cx) * plane[0] + (py - cy) * plane[1] + (pz - cz) * plane[2];
    const beside = Math.sqrt(Math.max(0, (px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2 - above * above));
    const nearest = Math.max(0.01, Math.hypot(beside - radius, above));
    if (table.peak < threshold * nearest * nearest) continue;
    const wanted = (2 * Math.PI * radius) / (nearest * 0.45);
    const pieces = RING_PIECES.find((count) => count >= wanted) ?? RING_PIECES[RING_PIECES.length - 1];
    let cut = cuts.get(pieces);
    if (!cut) cuts.set(pieces, (cut = ringPieces(light, pieces)));
    let sum = 0;
    for (let k = 0; k < pieces; k += 1) {
      value[k] = 0;
      const at = k * PIECE;
      const dx = px - cut[at];
      const dy = py - cut[at + 1];
      const dz = pz - cut[at + 2];
      const distanceSq = Math.max(MIN_DISTANCE_SQ, dx * dx + dy * dy + dz * dz);
      const inverse = 1 / Math.sqrt(distanceSq);
      let facing = -(dx * nx + dy * ny + dz * nz) * inverse;
      if (facing <= 0) {
        if (!twoSided || twoSided[i] === 0) continue;
        facing *= -TRANSLUCENCY;
      }
      const cosGamma = (dx * ax + dy * ay + dz * az) * inverse;
      if (cosGamma <= 0 && table.cutoff <= Math.PI / 2 + 0.01) continue;
      const gamma = Math.acos(Math.min(1, Math.max(-1, cosGamma)));
      const c = symmetric
        ? 0
        : Math.atan2(dx * cut[at + 6] + dy * cut[at + 7] + dz * cut[at + 8], dx * cut[at + 3] + dy * cut[at + 4] + dz * cut[at + 5]);
      value[k] = (sampleTable(table, gamma, c) * facing) / distanceSq;
      sum += value[k];
    }
    if (sum / pieces < threshold) continue;

    const ring = cut;
    const seen = (k: number) => !isBlocked(bvh, px, py, pz, ring[k * PIECE], ring[k * PIECE + 1], ring[k * PIECE + 2]);
    // More looks than at a strip: it is as wide as it is deep, so something small can hide a part in the middle of its light.
    const lux = visibleSum(value, pieces, sum, sum / pieces < closeLook ? 4 : 8, seen) / pieces;
    if (lux >= threshold) out[i - from] = lux;
  }
}

/**
 * Adds up the pieces of a run that can be seen. The run is split into stretches that give equal light, so
 * shadow rays go where the light comes from. A stretch counts whole when both of its ends are open and not
 * at all when both are blocked. In between, halving finds the edge of the shadow.
 */
function visibleSum(value: Float64Array, pieces: number, sum: number, stretches: number, seen: (piece: number) => boolean) {
  let from = 0;
  while (value[from] === 0) from += 1;
  let end = pieces - 1;
  while (value[end] === 0) end -= 1;

  let open = seen(from);
  let total = open ? value[from] : 0;
  let passed = value[from];
  let stretch = 0;
  let goal = sum / stretches;
  for (let k = from + 1; k <= end; k += 1) {
    stretch += value[k];
    passed += value[k];
    if (k < end && passed < goal) continue;
    const openHere = seen(k);
    if (openHere !== open) {
      let a = from;
      let b = k;
      while (b - a > 1) {
        const middle = (a + b) >> 1;
        if (seen(middle) === open) a = middle;
        else b = middle;
      }
      if (open) for (let j = from + 1; j <= a; j += 1) total += value[j];
      else for (let j = b; j <= k; j += 1) total += value[j];
    } else if (open) total += stretch;
    from = k;
    open = openHere;
    stretch = 0;
    while (goal <= passed) goal += sum / stretches;
  }
  return total;
}

/** Pieces along each side of a window: more where it fills more of the view, and most right next to it. */
const LEAST_PANES = 3;
const MOST_PANES = 8;
const CLOSE_PANES = 14;

function areaDirect(bvh: Walls, { samples, normals, twoSided }: Receivers, lights: AreaLight[], from: number, to: number, out: Float32Array) {
  const [{ center, halfU, halfV, axis }] = lights;
  const [cx, cy, cz] = center;
  const [ux, uy, uz] = halfU;
  const [wx, wy, wz] = halfV;
  const [ax, ay, az] = axis;
  const [fx, fy, fz] = normalize(halfU);
  const [sx, sy, sz] = cross(axis, [fx, fy, fz]);
  const sizeU = Math.hypot(ux, uy, uz) * 2;
  const sizeV = Math.hypot(wx, wy, wz) * 2;
  const count = to - from;
  const threshold = Math.min(...lights.map(thresholdOf));
  const plain = lights.every(({ table }) => table.cPlanes === 1);
  const values = new Float64Array(lights.length);
  // In a wall the view changes at the horizon, from the ground to a sky many times as bright. Pieces of
  // the window that reach across it would draw steps of light on the walls, so none of them do.
  const upright = Math.abs(wy) * 2 > sizeV * 0.999;

  for (let i = from; i < to; i += 1) {
    const o = i * 3;
    const px = samples[o];
    const py = samples[o + 1];
    const pz = samples[o + 2];
    // Entirely behind the emitter.
    if ((px - cx) * ax + (py - cy) * ay + (pz - cz) * az < 0.001) continue;
    const distance = Math.max(0.05, Math.hypot(px - cx, py - cy, pz - cz) - Math.max(sizeU, sizeV) / 2);
    const away = (px - cx) * ax + (py - cy) * ay + (pz - cz) * az;
    const besideU = Math.max(0, Math.abs((px - cx) * fx + (py - cy) * fy + (pz - cz) * fz) - sizeU / 2);
    const besideV = Math.max(0, Math.abs((px - cx) * sx + (py - cy) * sy + (pz - cz) * sz) - sizeV / 2);
    const nearest = Math.hypot(away, besideU, besideV);
    const piecesOf = (size: number) =>
      Math.max(LEAST_PANES, Math.min(MOST_PANES, Math.ceil(size / (distance * 0.7))), Math.min(CLOSE_PANES, Math.ceil((size * 1.4) / nearest)));
    const nu = piecesOf(sizeU);
    const nv = piecesOf(sizeV);
    // Where the horizon crosses the window, from -1 at one edge to 1 at the other, and the rows on its first side.
    const crossing = upright ? (py - cy) / wy : -1;
    const horizon = crossing > -1 && crossing < 1 ? crossing : -1;
    const under = horizon > -1 ? Math.min(nv - 1, Math.max(1, Math.round((nv * (horizon + 1)) / 2))) : 0;
    for (let iu = 0; iu < nu; iu += 1) {
      const u = ((iu + 0.5) / nu) * 2 - 1;
      for (let iv = 0; iv < nv; iv += 1) {
        // Half the height of the row, and its middle.
        const half = iv < under ? (horizon + 1) / 2 / under : (1 - horizon) / 2 / (nv - under);
        const v = iv < under ? -1 + (2 * iv + 1) * half : horizon + (2 * (iv - under) + 1) * half;
        const lx = cx + ux * u + wx * v;
        const ly = cy + uy * u + wy * v;
        const lz = cz + uz * u + wz * v;
        const dx = px - lx;
        const dy = py - ly;
        const dz = pz - lz;
        const distanceSq = Math.max(MIN_DISTANCE_SQ * 4, dx * dx + dy * dy + dz * dz);
        const inverse = 1 / Math.sqrt(distanceSq);
        let facing = -(dx * normals[o] + dy * normals[o + 1] + dz * normals[o + 2]) * inverse;
        if (facing <= 0) {
          if (!twoSided || twoSided[i] === 0) continue;
          facing *= -TRANSLUCENCY;
        }
        const cosGamma = (dx * ax + dy * ay + dz * az) * inverse;
        if (cosGamma <= 0) continue;
        const gamma = Math.acos(Math.min(1, cosGamma));
        const c = plain ? 0 : Math.atan2(dx * sx + dy * sy + dz * sz, dx * fx + dy * fy + dz * fz);
        let any = 0;
        for (let k = 0; k < values.length; k += 1) {
          values[k] = (sampleTable(lights[k].table, gamma, c) * facing) / distanceSq;
          any += values[k];
        }
        if (any < threshold * 0.2) continue;
        if (isBlocked(bvh, px, py, pz, lx + ax * 0.004, ly + ay * 0.004, lz + az * 0.004)) continue;
        for (let k = 0; k < values.length; k += 1) out[k * count + i - from] += (values[k] * half) / nu;
      }
    }
    for (let k = 0; k < values.length; k += 1) if (out[k * count + i - from] < threshold) out[k * count + i - from] = 0;
  }
}

/** Rays along each side of the square around a point that sunlight is averaged over. */
const SUN_RAYS = 4;
/** Side of that square, as a multiple of the distance between points. */
const SUN_BLUR = 2.2;

function sunDirect(
  bvh: Walls,
  { samples, normals, twoSided, area }: Receivers,
  light: SunLight,
  from: number,
  to: number,
  out: Float32Array,
) {
  const [ax, ay, az] = light.axis;
  for (let i = from; i < to; i += 1) {
    const o = i * 3;
    let facing = -(normals[o] * ax + normals[o + 1] * ay + normals[o + 2] * az);
    if (facing <= 0) {
      if (!twoSided || twoSided[i] === 0) continue;
      facing *= -TRANSLUCENCY;
    }
    // Sun patches have sharp edges. With one ray for each point they would come out as saw teeth.
    const side = area ? Math.sqrt(area[i]) * SUN_BLUR : 0;
    const rays = side > 0 ? SUN_RAYS : 1;
    const normal: Vec3 = [normals[o], normals[o + 1], normals[o + 2]];
    const u = perpendicular(normal, [1, 0, 0]);
    const v = cross(normal, u);
    let through = 0;
    let outside = 0;
    for (let a = 0; a < rays; a += 1) {
      for (let b = 0; b < rays; b += 1) {
        const s = ((a + 0.5) / rays - 0.5) * side;
        const t = ((b + 0.5) / rays - 0.5) * side;
        const px = samples[o] + u[0] * s + v[0] * t;
        const py = samples[o + 1] + u[1] * s + v[1] * t;
        const pz = samples[o + 2] + u[2] * s + v[2] * t;
        if (isBlocked(bvh, px, py, pz, px - ax * 60, py - ay * 60, pz - az * 60)) continue;
        // Next to a corner the square reaches through the wall, where the sun always shines.
        if (rays > 1 && isBlocked(bvh, samples[o], samples[o + 1], samples[o + 2], px, py, pz)) outside += 1;
        else through += sunThroughGlass(light, px, py, pz);
      }
    }
    if (through > 0) out[i - from] = (facing * through) / (rays * rays - outside);
  }
}
