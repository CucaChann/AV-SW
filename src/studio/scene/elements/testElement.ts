/** One element in an empty room, and what every element has to get right. For tests. */
import { BufferAttribute, BufferGeometry, Mesh } from "three";
import { sharedFaces } from "../../export/overlaps";
import { buildBvh, closestHit, HIT } from "../../light/bvh";
import { elementSize } from "../../model/placement";
import type { Element, Room } from "../../model/types";
import { buildScene } from "../build";
import { elementFrame } from "../frames";
import type { SceneMesh } from "../types";

export const TEST_ROOM: Room = {
  width: 11,
  depth: 7,
  height: 2.85,
  ceiling: { type: "flat" },
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
};

export const testElement = (kind: string, params: Record<string, number> = {}, extra: Partial<Element> = {}): Element => ({
  id: "el1",
  kind,
  name: kind,
  wall: null,
  along: 0,
  x: 0,
  z: 0,
  rotation: 0,
  elevation: 0,
  params,
  finishes: {},
  ...extra,
});

/** Its meshes and light slots, without the room around it. */
export function buildElement(element: Element, room = TEST_ROOM) {
  const scene = buildScene({ room, elements: [element] });
  return { ...scene, meshes: scene.meshes.filter(({ owner }) => owner.kind === "element") };
}

export const cornersOf = (meshes: SceneMesh[]) => meshes.reduce((sum, { positions }) => sum + positions.length / 3, 0);

/** Triangles that face the other way than their corners, or have no size. */
export function wrongTriangles({ positions: p, normals: n, indices }: SceneMesh) {
  let wrong = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const facing = x * (n[a] + n[b] + n[c]) + y * (n[a + 1] + n[b + 1] + n[c + 1]) + z * (n[a + 2] + n[b + 2] + n[c + 2]);
    if (!(facing > 0) || Math.hypot(x, y, z) < 1e-10) wrong += 1;
  }
  return wrong;
}

/** Corners outside the size an element claims, and those that are no numbers. For one that isn't turned. */
export function cornersOutside(element: Element, { positions: p }: SceneMesh, room = TEST_ROOM) {
  const { width, height, depth } = elementSize(element, room);
  const [ox, oy, oz] = elementFrame(room, element).origin;
  const back = element.wall ? 0 : -depth / 2;
  const slack = 1e-4;
  let outside = 0;
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i] - ox, p[i + 1] - oy, p[i + 2] - oz];
    const inside = Math.abs(x) < width / 2 + slack && y > -slack && y < height + slack && z > back - slack && z < back + depth + slack;
    if (!inside) outside += 1;
  }
  return outside;
}

/** Faces that lie in the same plane and over each other, which flicker. */
export function flickering(meshes: SceneMesh[]) {
  return sharedFaces(
    meshes.map(({ id, positions, indices }) => {
      const mesh = new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(indices, 1)));
      mesh.name = id;
      return mesh;
    }),
  );
}

/** Shares of looks at the element, from all over the room, that end on the back of a face: one is missing there. */
export function insidesSeen(element: Element, room = TEST_ROOM, looks = 20000) {
  const { meshes } = buildScene({ room, elements: [element] });
  const own = meshes.filter(({ owner }) => owner.kind === "element");
  const bvhs = meshes.map(({ positions, indices }) => buildBvh(positions, indices));
  const corner = ({ positions, indices }: SceneMesh, triangle: number, which: number, k: number) => positions[indices[triangle * 3 + which] * 3 + k];
  const { width, height, depth } = elementSize(element, room);
  const { origin } = elementFrame(room, element);
  const seen: string[] = [];
  let looked = 0;
  for (let i = 0; i < looks; i += 1) {
    // Eyes at every height up to 2 m in front of it and beside it, looking at evenly spread points of its parts.
    const share = (step: number) => (i * step) % 1;
    const eye = [origin[0] + (share(0.7549) - 0.5) * (width + 2), 0.05 + share(0.5698) * 2, origin[2] + (element.wall ? depth + 0.05 + share(0.8191) * 1.5 : (share(0.8191) - 0.5) * (depth + 3))];
    if (!element.wall && Math.abs(eye[0] - origin[0]) < width / 2 + 0.05 && Math.abs(eye[2] - origin[2]) < depth / 2 + 0.05 && eye[1] < height + 0.05) continue;
    const part = own[i % own.length];
    const target = Math.floor(share(0.6180339) * (part.indices.length / 3));
    const d = [0, 1, 2].map((k) => (corner(part, target, 0, k) + corner(part, target, 1, k) + corner(part, target, 2, k)) / 3 - eye[k]);
    const l = Math.hypot(...d);
    let [nearest, mesh, triangle] = [Infinity, -1, -1];
    bvhs.forEach((bvh, m) => {
      if (closestHit(bvh, eye[0], eye[1], eye[2], d[0] / l, d[1] / l, d[2] / l, nearest)) [nearest, mesh, triangle] = [HIT.distance, m, HIT.triangle];
    });
    if (mesh < 0 || meshes[mesh].owner.kind !== "element") continue;
    looked += 1;
    const [u, v] = [1, 2].map((which) => [0, 1, 2].map((k) => corner(meshes[mesh], triangle, which, k) - corner(meshes[mesh], triangle, 0, k)));
    const facing = (u[1] * v[2] - u[2] * v[1]) * d[0] + (u[2] * v[0] - u[0] * v[2]) * d[1] + (u[0] * v[1] - u[1] * v[0]) * d[2];
    if (facing > 0) seen.push(`${meshes[mesh].id} at ${[0, 1, 2].map((k) => (eye[k] + (d[k] / l) * nearest - origin[k]).toFixed(3)).join(", ")}`);
  }
  return { seen, share: seen.length / Math.max(1, looked) };
}
