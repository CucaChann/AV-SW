/** Small rooms for tests, made of flat pieces. */
import { buildBvh } from "../light/bvh";
import { createRays } from "../rays/rays";
import { buildRayTree } from "../rays/tree";
import type { Vec3 } from "../light/lights";
import { KIND, type TraceLight, type TraceMaterial, type TraceObject, type TraceRoom, type TraceView } from "./room";
import type { TraceTexture } from "./textures";
import { CHANNELS, createTracer, FILM } from "./tracer";

export type Piece = Partial<Omit<TraceObject, "material">> & {
  /** Corners in the order that makes the front face the reader, counterclockwise. */
  corners: [Vec3, Vec3, Vec3, Vec3];
  material?: Partial<TraceMaterial>;
  kind?: number;
  /** Solver's light on it, lux. */
  lux?: number;
};

export const matt: TraceMaterial = {
  color: [0.5, 0.5, 0.5],
  metalness: 0,
  roughness: 1,
  relief: 0,
  clearcoat: 0,
  sheen: [0, 0, 0],
  sheenRoughness: 0.5,
  map: -1,
  detail: -1,
  cutout: 0,
  uv: [1, 0, 0, 1, 0, 0],
};

/** A flat piece facing up at the given height, as wide and deep as given. */
export const floor = (y: number, half: number): Piece["corners"] => [[-half, y, half], [half, y, half], [half, y, -half], [-half, y, -half]];

/** Six sides facing inwards. */
export function box([w, h, d]: Vec3, piece: Omit<Piece, "corners">): Piece[] {
  const [x, z] = [w / 2, d / 2];
  const sides: Piece["corners"][] = [
    [[-x, 0, z], [x, 0, z], [x, 0, -z], [-x, 0, -z]],
    [[-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z]],
    [[-x, 0, -z], [x, 0, -z], [x, h, -z], [-x, h, -z]],
    [[x, 0, z], [-x, 0, z], [-x, h, z], [x, h, z]],
    [[-x, 0, z], [-x, 0, -z], [-x, h, -z], [-x, h, z]],
    [[x, 0, -z], [x, 0, z], [x, h, z], [x, h, -z]],
  ];
  return sides.map((corners) => ({ ...piece, corners }));
}

export function makeRoom(pieces: Piece[], textures: TraceTexture[] = [], holes: number[] = []): { room: TraceRoom; lux: Float32Array } {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const kinds: number[] = [];
  const objects: number[] = [];
  const lux: number[] = [];
  const materials: TraceMaterial[] = [];
  const list: TraceObject[] = pieces.map((piece, i) => {
    const [a, b, , d] = piece.corners;
    const u = [0, 1, 2].map((k) => b[k] - a[k]);
    const v = [0, 1, 2].map((k) => d[k] - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n);
    const first = positions.length / 3;
    piece.corners.forEach((corner, k) => {
      positions.push(...corner);
      normals.push(...n.map((value) => value / length));
      uvs.push(...[[0, 0], [1, 0], [1, 1], [0, 1]][k]);
      lux.push(...Array<number>(3).fill(piece.lux ?? 0));
    });
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    kinds.push(piece.kind ?? KIND.solid, piece.kind ?? KIND.solid);
    objects.push(i, i);
    const plain = piece.glass !== undefined || piece.lamp !== undefined;
    if (!plain) materials.push({ ...matt, ...piece.material });
    return { reflectance: piece.material?.color ?? matt.color, ...piece, material: plain ? -1 : materials.length - 1 };
  });
  return {
    room: {
      geometry: {
        positions: Float32Array.from(positions),
        normals: Float32Array.from(normals),
        uvs: Float32Array.from(uvs),
        indices: Uint32Array.from(indices),
        kinds: Uint16Array.from(kinds),
        objects: Uint16Array.from(objects),
      },
      objects: list,
      materials,
      textures,
      holes: Float32Array.from(holes),
    },
    lux: Float32Array.from(lux),
  };
}

export const bvhOf = ({ geometry }: TraceRoom) => buildBvh(geometry.positions, geometry.indices);

/** A camera that looks from one place to another through one pixel, so narrow that it sees a single spot. */
export function lookAt(eye: Vec3, target: Vec3, more: Partial<TraceView> = {}): TraceView {
  const d = [0, 1, 2].map((k) => target[k] - eye[k]);
  const length = Math.hypot(...d);
  const corner = d.map((value) => value / length) as Vec3;
  const side: Vec3 = Math.abs(corner[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const narrow = 1e-5;
  return {
    width: 1,
    height: 1,
    eye,
    corner,
    right: side.map((value) => value * narrow) as Vec3,
    down: [side[1] * narrow, side[2] * narrow, side[0] * narrow],
    flat: null,
    lens: 0,
    focus: 1,
    near: 0,
    hidden: 0,
    backdrop: null,
    outside: 0,
    glowLimit: 1e12,
    glowLeast: 0,
    clamp: Infinity,
    ...more,
  };
}

export const darkness: TraceLight = { lux: new Float32Array(0), lamps: [], outside: null, plain: false };

/** Average of many samples of what a camera sees. */
export function seen(room: TraceRoom, light: TraceLight, view: TraceView, samples: number) {
  const { positions, indices, kinds } = room.geometry;
  const tracer = createTracer(room, createRays(buildRayTree(positions, indices, kinds)));
  tracer.setLight(light);
  const film = tracer.trace(view, { x: 0, y: 0, width: 1, height: 1 }, 0, samples);
  const average = (at: number) => [0, 1, 2].map((k) => film[at + k] / samples);
  const light0 = film[FILM.light] / samples;
  return {
    matt: average(FILM.matt),
    shine: average(FILM.shine),
    color: average(FILM.color),
    normal: average(FILM.normal),
    distance: film[FILM.distance] / samples,
    /** Lux on the surface seen, counting everything that arrives. */
    lux: light0 * Math.PI,
    /** How far single samples are from the average, lux. */
    noise: Math.sqrt(Math.max(0, film[FILM.lightSquared] / samples - light0 * light0)) * Math.PI,
    film: film.subarray(0, CHANNELS),
  };
}
