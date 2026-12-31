/** How the parts of a fixture are put together. */
import { type BufferGeometry, Float32BufferAttribute, type Group, type Material, Matrix4, Mesh, type MeshBasicMaterial, Vector3 } from "three";

export type FixtureVisual = {
  group: Group;
  /** Part that glows; its color is set by the engine each frame. */
  lens: Mesh<BufferGeometry, MeshBasicMaterial> | null;
  /** Glowing area in m2, for its real brightness. */
  lensArea: number;
  /** Glows the same from every side (shades, globes) instead of following the beam. */
  diffuse: boolean;
  /** Opening to cut in the ceiling. */
  hole: { x: number; y: number; z: number; radius: number; square: boolean; turn: number } | null;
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
