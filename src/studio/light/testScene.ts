/** Small shapes for the solver tests. */
import type { SolverMesh } from "./surfaces";
import type { Vec3 } from "./lights";

/** A flat rectangle split into a grid, facing `u x v`. */
export function patch(origin: Vec3, u: Vec3, v: Vec3, step: number, reflectance = 0.5, extra: Partial<SolverMesh> = {}): SolverMesh {
  const lu = Math.hypot(...u);
  const lv = Math.hypot(...v);
  const nu = Math.max(1, Math.round(lu / step));
  const nv = Math.max(1, Math.round(lv / step));
  const normal: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const ln = Math.hypot(...normal);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= nv; j += 1) {
    for (let i = 0; i <= nu; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        positions.push(origin[k] + (u[k] * i) / nu + (v[k] * j) / nv);
        normals.push(normal[k] / ln);
      }
    }
  }
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      const a = j * (nu + 1) + i;
      indices.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    reflectance: [reflectance, reflectance, reflectance],
    occludes: true,
    receives: true,
    ...extra,
  };
}

/** Several patches as one mesh, the way a piece of furniture comes. */
export function join(parts: SolverMesh[]): SolverMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const first = positions.length / 3;
    positions.push(...part.positions);
    normals.push(...part.normals);
    for (const index of part.indices) indices.push(first + index);
  }
  return { ...parts[0], positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

/** The same mesh somewhere else. */
export const moved = (mesh: SolverMesh, by: Vec3): SolverMesh => ({ ...mesh, positions: mesh.positions.map((value, i) => value + by[i % 3]) });

/** Closed box room, floor at y = 0, centred on x and z, all faces looking inward. */
export function boxRoom(width: number, height: number, depth: number, step: number, reflectance: number): SolverMesh[] {
  const x = width / 2;
  const z = depth / 2;
  return [
    patch([-x, 0, z], [width, 0, 0], [0, 0, -depth], step, reflectance),
    patch([-x, height, -z], [width, 0, 0], [0, 0, depth], step, reflectance),
    patch([-x, 0, -z], [width, 0, 0], [0, height, 0], step, reflectance),
    patch([x, 0, z], [-width, 0, 0], [0, height, 0], step, reflectance),
    patch([-x, 0, z], [0, 0, -depth], [0, height, 0], step, reflectance),
    patch([x, 0, -z], [0, 0, depth], [0, height, 0], step, reflectance),
  ];
}
