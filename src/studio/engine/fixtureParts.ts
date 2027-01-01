/** How the parts of a fixture are put together. */
import { type BufferGeometry, Float32BufferAttribute, type Group, type Material, Matrix4, Mesh, type MeshBasicMaterial, Vector3 } from "three";
import { TRACK } from "../catalog/bodies";
import { lensMaterial, partMaterial } from "./fixtureMaterials";
import { honeycomb, roundness, shape, turn } from "./fixtureShapes";

export type FixtureVisual = {
  group: Group;
  /** Part that glows; its color is set by the engine each frame. */
  lens: Mesh<BufferGeometry, MeshBasicMaterial> | null;
  /** Glowing area in m2, for its real brightness. */
  lensArea: number;
  /** Glows the same from every side (shades, globes) instead of following the beam. */
  diffuse: boolean;
  /** Opening to cut in the ceiling. `turn` is the way its front faces; `long` is how much longer it is across that, to both sides. */
  hole: { x: number; y: number; z: number; radius: number; square: boolean; turn: number; long?: number } | null;
};

/**
 * Frame whose -y axis is `down` (out of the mounting surface) and whose z axis is
 * as close as possible to `front`.
 */
export function orient(group: Group, position: readonly number[], down: Vector3, front: Vector3) {
  const y = down.clone().negate().normalize();
  const z = front.clone().addScaledVector(y, -front.dot(y));
  if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x);
  z.normalize();
  const x = new Vector3().crossVectors(y, z);
  group.matrixAutoUpdate = false;
  group.matrix.copy(new Matrix4().makeBasis(x, y, z)).setPosition(position[0], position[1], position[2]);
  group.matrixWorldNeedsUpdate = true;
}

export function add(group: Group, geometry: BufferGeometry, material: Material) {
  const mesh = new Mesh(geometry, material);
  group.add(mesh);
  return mesh;
}

/** Glowing part. The v of every corner tells which of the `shares` of the brightness it shows, from 0 to 1. */
export function glowing(geometry: BufferGeometry, material: MeshBasicMaterial, shareOf: (v: number) => number) {
  if (!geometry.hasAttribute("color")) {
    const { uv } = geometry.attributes;
    const colors = new Float32Array(uv.count * 3);
    for (let i = 0; i < uv.count; i += 1) colors.fill(shareOf(uv.getY(i)), i * 3, i * 3 + 3);
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  }
  return new Mesh<BufferGeometry, MeshBasicMaterial>(geometry, material);
}

const RINGS = [0, 0.5, 0.82, 1];
const towardRim = (t: number) => 1 - 0.32 * t ** 4;

/** Frosted lens, a little dimmer toward its rim. */
export function frostedLens(radius: number, square: boolean) {
  const geometry = shape("lens", [radius, square], (b) =>
    turn(b, RINGS.map((t): [number, number] => [radius * t, 0]), { square, segments: roundness(radius), glow: RINGS }),
  );
  return glowing(geometry, lensMaterial(), towardRim);
}

/** Round lenses side by side along x, which shine together as the one part of a light that glows. */
export function lensRow(radius: number, places: readonly number[]) {
  const geometry = shape("lens row", [radius, ...places], (b) => {
    // Tiny ones look round with few corners.
    const segments = radius < 0.006 ? 14 : roundness(radius);
    for (const x of places) turn(b.placed({ origin: [x, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }), RINGS.map((t): [number, number] => [radius * t, 0]), { segments, glow: RINGS });
  });
  return glowing(geometry, lensMaterial(), towardRim);
}

/** The same and another one `apart` above it that faces up. */
export function twoLenses(radius: number, square: boolean, apart: number) {
  const geometry = shape("two lenses", [radius, square, apart], (b) => {
    const from = { square, segments: roundness(radius) };
    turn(b, RINGS.map((t): [number, number] => [radius * t, 0]), { ...from, glow: RINGS });
    const back = [...RINGS].reverse();
    turn(b, back.map((t): [number, number] => [radius * t, apart]), { ...from, glow: back });
  });
  return glowing(geometry, lensMaterial(), towardRim).geometry;
}

/** Piece of track along x: two rails with a slot between them, an end cap, and the box where the power comes in. */
const trackShape = (length: number) =>
  shape("track", [length], (b) => {
    const { width, height } = TRACK;
    const [x, z] = [length / 2, width / 2];
    for (const [near, far] of [[0.0062, z], [-z, -0.0062]]) {
      b.box([-x, -height, near], [x, -0.0004, far], { step: 1, bevel: 0.0008, skip: ["+x", "-x"] });
    }
    for (const [from, to] of [[-x - 0.003, -x + 0.003], [x - 0.044, x + 0.003]]) {
      b.box([from, -height - 0.0006, -z - 0.0005], [to, -0.0002, z + 0.0005], { step: 1, bevel: 0.0011 });
    }
  });

/** Dark inside of the track with its two conductors. */
const slotShape = (length: number) => shape("track slot", [length], (b) => b.quad([-length / 2, -TRACK.height + 0.009, -0.0064], [length, 0, 0], [0, 0, 0.0128], { step: 1 }));

export function addRail(group: Group, length: number, body: Material) {
  add(group, trackShape(length), body);
  add(group, slotShape(length), partMaterial("hollow"));
}

/** Ring that holds the lens, leaning with it. */
export function holderShape(lens: number, square: boolean) {
  return shape("holder", [lens, square], (b) =>
    turn(b, [[lens * 0.955, 0.002], [lens * 0.955, -0.0012], [lens * 1.07, -0.0024], [lens * 1.11, -0.0016], [lens * 1.11, 0.002]], {
      square,
      segments: roundness(lens),
      glow: [0.9, 0.7, 0.16, 0.05, 0.05],
    }),
  );
}

/** The can of an aimable light with its lens deep inside, and the ring it tilts in. */
export function gimbalShape(lens: number, narrow: boolean) {
  return shape("gimbal", [lens, narrow], (b) => {
    const segments = roundness(lens);
    const long = lens * 0.55;
    const outer = lens * 1.15;
    turn(
      b,
      [[lens * 1.004, 0.0012], [lens * 1.02, -long * 0.35], [outer - 0.0014, -long + 0.0006], [outer - 0.0008, -long], [outer, -long + 0.0008], [outer, 0.012], [0, 0.013]],
      { segments, glow: [1, 0.55, 0.2, 0.06, 0.02, 0.02, 0.02] },
    );
    const ring = outer + 0.0012;
    const high = -long * 0.42;
    turn(b, [[ring, high + 0.0014], [ring, high - 0.0012], [ring + 0.0028, high - 0.0012], [ring + 0.0028, high + 0.0014], [ring, high + 0.0014]], { segments: 28, glow: [0.05, 0.05, 0.03, 0.02, 0.02] });
    if (narrow) honeycomb(b, lens * 0.99, -0.0012, -0.0012 - lens * 0.2, [0.5, 0.05]);
  });
}
